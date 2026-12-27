// The backend as the browser uses it: build lifecycle, files, persistence and safety.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { serve } from '../../server/index.js';
import { parseData, temporary } from '../helper.js';

const workspace = temporary('server');
let app, ws, messages;

async function open() {
  app = await serve({ port: 0, workspace, fast: true });
  messages = [];
  ws = new WebSocket(`${app.url.replace('http', 'ws')}/ws`);
  ws.on('message', (m) => messages.push(JSON.parse(m)));
  await app.ready;
}
const call = async (method, url, body) => {
  const r = await fetch(`${app.url}/api${url}`, { method, body: body && JSON.stringify(body) });
  const json = await r.json();
  if (!r.ok) throw Object.assign(new Error(json.error), { status: r.status });
  return json;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** UART text since the last power-on, once simulated time has reached the given second. */
async function uart(seconds) {
  for (let i = 0; i < 300; i++) {
    const from = messages.findLastIndex((m) => m.type === 'power-cycle');
    const recent = messages.slice(from);
    if (recent.some((m) => m.type === 'state' && m.t >= seconds)) return recent.filter((m) => m.type === 'uart').map((m) => m.text).join('');
    await sleep(50);
  }
  throw new Error('No output');
}
const last = (text) => text.split('\r\n').map(parseData).filter(Boolean).at(-1);
const edit = async (file, from, to) => {
  const { text } = await call('GET', `/file?path=${file}`);
  assert.ok(text.includes(from), `${from} not in ${file}`);
  await call('PUT', '/file', { path: file, text: text.replace(from, to) });
};

before(open);
after(async () => { ws?.close(); await app?.close(); fs.rmSync(workspace, { recursive: true, force: true }); });

test('first start: known-good firmware runs without any action', async () => {
  const text = await uart(3);
  assert.match(text, /\[BOOT\]/); assert.match(text, /\[OK\] MPU6050/); assert.match(text, /\[OK\] SD self-test/);
  const { status } = await call('GET', '/bootstrap');
  assert.equal(status.firmware.origin, 'known-good'); assert.equal(status.dirty, false); assert.equal(status.running, true);
  assert.ok((await call('GET', '/sd')).some((f) => f.name === 'FLT00000.CSV' && f.size > 500));
});

test('T11 stop goes back to t = 0 and stays there until run', async () => {
  const s = await call('POST', '/control', { action: 'stop' });
  assert.equal(s.running, false);
  const count = messages.length;
  await sleep(300);
  assert.ok(!messages.slice(count).some((m) => m.type === 'uart'));
  await call('POST', '/control', { action: 'run' });
  assert.match(await uart(0.5), /\[BOOT\]/);
});

test('T09 editing C++ gives a new ELF and changed behaviour', async () => {
  const before = (await call('GET', '/bootstrap')).status.firmware;
  await edit('include/app_config.h', '#define SERVO_GAIN            1.0f', '#define SERVO_GAIN            -2.0f');
  assert.equal((await call('GET', '/bootstrap')).status.dirty, true);
  const b = await call('POST', '/build', {});
  assert.equal(b.ok, true); assert.notEqual(b.sha256, before.sha256); assert.notEqual(b.buildId, before.buildId);
  assert.match(await uart(0.5), new RegExp(`build ${b.buildId.slice(0, 12)}`));
  await call('PUT', '/settings', { 'pose.pitch': 20 });
  await sleep(600);
  const d = last(await uart(4));
  assert.ok(Math.abs(d.servo - 130) < 1, `servo ${d.servo}`);        // 90 + 2 * 20
  const { status } = await call('GET', '/bootstrap');
  assert.equal(status.dirty, false); assert.equal(status.firmware.origin, 'project');
});

test('T10 a syntax error blocks launch and points at the source line', async () => {
  const running = (await call('GET', '/bootstrap')).status.firmware.sha256;
  const { text } = await call('GET', '/file?path=src/main.cpp');
  const line = text.split('\n').findIndex((l) => l.includes('servo.begin();')) + 1;
  await edit('src/main.cpp', 'servo.begin();', 'servo.begin()');
  const count = messages.length;
  const b = await call('POST', '/build', {});
  assert.equal(b.ok, false); assert.notEqual(b.exitCode, 0);
  const e = b.diagnostics.find((d) => d.severity === 'error');
  assert.equal(e.file, 'src/main.cpp'); assert.ok(Math.abs(e.line - line) <= 1, `${e.line} vs ${line}`);
  await sleep(300);
  const { status } = await call('GET', '/bootstrap');
  assert.equal(status.running, false, 'nothing runs after a failed build');
  assert.equal(status.buildFailed, true); assert.equal(status.firmware.sha256, running);
  assert.ok(!messages.slice(count).some((m) => m.type === 'power-cycle'));
  await call('PUT', '/file', { path: 'src/main.cpp', text });
});

test('T04 rebuilding for 0x69 finds the sensor after moving the strap', async () => {
  await edit('include/board_config.h', '#define MPU6050_ADDRESS     0x68', '#define MPU6050_ADDRESS     0x69');
  await call('PUT', '/settings', { 'pose.pitch': 0, 'mpu6050.ad0': 1 });
  assert.equal((await call('POST', '/build', {})).ok, true);
  assert.match(await uart(1), /\[OK\] MPU6050 at 0x69, WHO_AM_I=0x68/);
});

test('peripherals that are not simulated are reported, not faked', async () => {
  await edit('src/main.cpp', '  servo.begin();', '  __HAL_RCC_TIM1_CLK_ENABLE(); TIM1->CR1 = 1;\n  RCC->APB1ENR1 &= ~RCC_APB1ENR1_TIM4EN; TIM4->PSC = 5;\n  servo.begin();');
  assert.equal((await call('POST', '/build', {})).ok, true);
  await uart(0.5);
  const d = messages.filter((m) => m.type === 'diagnostic').map((m) => m.message).join('\n');
  assert.match(d, /TIM1 is not simulated/);
  assert.match(d, /TIM4 before enabling its clock/);
});

test('T14 project, settings and firmware survive a restart', async () => {
  await call('PUT', '/settings', { 'env.temperature': 31, 'pose.pitch': 5 });
  const sha = (await call('GET', '/bootstrap')).status.firmware.sha256;
  ws.close(); await app.close();
  await open();
  const b = await call('GET', '/bootstrap');
  assert.equal(b.settings['env.temperature'], 31); assert.equal(b.settings['mpu6050.ad0'], 1);
  assert.equal(b.status.firmware.sha256, sha); assert.equal(b.status.dirty, false);
  assert.match((await call('GET', '/file?path=include/board_config.h')).text, /MPU6050_ADDRESS     0x69/);
  const d = last(await uart(1.5));
  assert.ok(Math.abs(d.temp - 31) < 0.02); assert.ok(Math.abs(d.pitch - 5) < 0.2);
});

test('restore starter code keeps the edited project as a backup', async () => {
  const { backup } = await call('POST', '/restore-starter');
  assert.match(fs.readFileSync(path.join(workspace, backup, 'include/board_config.h'), 'utf8'), /MPU6050_ADDRESS     0x69/);
  assert.match((await call('GET', '/file?path=include/board_config.h')).text, /MPU6050_ADDRESS     0x68/);
  await call('POST', '/control', { action: 'defaults' });
  await call('POST', '/control', { action: 'known-good' });
  assert.equal(last(await uart(1.5)).ok.slice(0, 2), '11');
});

test('T15 a recorded scenario replays with the same settings and firmware output', async () => {
  await call('POST', '/sd/format');
  await call('PUT', '/settings', { 'env.temperature': 12, 'mpu6050.gyro_bias_x': 0 });
  await call('POST', '/control', { action: 'reset-power' });
  await uart(1); await call('PUT', '/settings', { 'pose.pitch': 15 });
  await uart(messages.at(-1).t ?? 3); await sleep(300);
  await call('PUT', '/settings', { 'bmp280.connected': 0 });
  await sleep(300);
  await call('POST', '/control', { action: 'pause' });
  const saved = await call('POST', '/scenario/save', { name: 'My test' });
  assert.equal(saved.steps.length, 2); assert.equal(saved.settings['env.temperature'], 12);
  const end = saved.steps.at(-1).t + 2;
  const replay = async () => {
    await call('POST', '/control', { action: 'defaults' });
    await call('POST', '/sd/format');                     // same card contents, so the same file names and timing
    await call('POST', '/scenario/run', { id: saved.id });
    const text = await uart(end + 0.2);
    assert.equal((await call('GET', '/bootstrap')).settings['env.temperature'], 12);
    return text.split('\r\n').filter((l) => { const d = parseData(l); return d ? d.t < end * 1000 : /BOOT|OK|FAULT/.test(l) && !/GPS silent/.test(l); }).filter((l) => parseData(l));
  };
  const first = await replay();
  assert.ok(first.length > 20); assert.match(first.at(-1), /ok=101/); assert.ok(first.some((l) => /pitch=1[45]\./.test(l)));
  assert.deepEqual(await replay(), first);
  await call('DELETE', `/scenario?id=${saved.id}`);
});

test('exported ELF and BIN are the files that run', async () => {
  const { status } = await call('GET', '/bootstrap');
  for (const [kind, sum] of [['elf', status.firmware.sha256], ['bin', status.firmware.binSha256]]) {
    const data = Buffer.from(await (await fetch(`${app.url}/api/firmware/${kind}`)).arrayBuffer());
    const { createHash } = await import('node:crypto');
    assert.equal(createHash('sha256').update(data).digest('hex'), sum);
  }
});

test('bad requests are refused', async () => {
  for (const [m, u, b, s] of [['PUT', '/settings', { 'pose.pitch': 500 }, 400], ['PUT', '/settings', { nope: 1 }, 400], ['GET', '/file?path=../../etc/passwd', undefined, 400],
    ['PUT', '/file', { path: '/tmp/x', text: '' }, 400], ['POST', '/control', { action: 'x' }, 400], ['POST', '/scenario/run', { id: 'x' }, 404], ['GET', '/nothing', undefined, 404]]) {
    await assert.rejects(call(m, u, b), (e) => e.status === s, `${m} ${u}`);
  }
  assert.equal(app.server.address().address, '127.0.0.1');
  const raw = (headers) => new Promise((r) => http.get({ port: app.server.address().port, path: '/api/health', headers }, (x) => { x.resume(); r(x.statusCode); }));
  assert.equal(await raw({ host: 'evil.example' }), 403);
  assert.equal(await raw({ origin: 'http://evil.example' }), 403);
});

test('a build can be cancelled', async () => {
  await edit('src/main.cpp', 'int main() {', 'int main() { /* cancelled */');
  for (const f of ['src/imu.cpp', 'src/gps.cpp', 'src/board.cpp']) await edit(f, '#include "board.h"', '#include "board.h"\n// touched');
  const pending = call('POST', '/build', {});
  await sleep(250);
  await call('POST', '/build/cancel');
  assert.equal((await pending).ok, false);
});

test('a crashed emulator is reported and can be restarted', async () => {
  app.lab.engine.process.kill('SIGKILL');
  await sleep(500);
  assert.equal((await call('GET', '/health')).engine, 'failed');
  await assert.rejects(call('POST', '/control', { action: 'run' }), (e) => e.status === 503);
  await call('POST', '/control', { action: 'restart-engine' });
  assert.match(await uart(0.5), /\[BOOT\]/);
});
