// Deploying, with a stand-in for the board's USB drive and serial port. No real board is involved.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { boards } from '../../server/deploy.js';
import { serve } from '../../server/index.js';
import { temporary } from '../helper.js';

const dir = temporary('deploy');
const python = 'python3';
let app; let fake; let n = 0;
const call = async (method, url, body) => {
  const r = await fetch(`${app.url}/api${url}`, { method, body: body && JSON.stringify(body) });
  const json = await r.json();
  if (!r.ok) throw Object.assign(new Error(json.error), { status: r.status });
  return json;
};
async function plugIn(mode) {
  const drives = path.join(dir, `drives${++n}`);
  process.env.FCS_DRIVES = drives;
  process.env.FCS_SERIAL = path.join(dir, `serial${n}`);
  fs.mkdirSync(drives);
  fake = spawn(python, [fileURLToPath(new URL('../fake-board.py', import.meta.url)), drives, process.env.FCS_SERIAL, mode]);
  await new Promise((resolve, reject) => { fake.stdout.once('data', resolve); fake.once('exit', () => reject(new Error('stand-in board did not start'))); });
  return drives;
}
before(async () => {
  app = await serve({ port: 0, workspace: path.join(dir, 'ws'), fast: true });
  await app.ready;
  while (app.lab.time < 3) await new Promise((r) => setTimeout(r, 50));
});
afterEach(() => { fake?.kill(); fake = null; });
after(async () => { await app?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('T16 the board receives exactly the simulated file, and its build ID confirms it', async () => {
  const drives = await plugIn('good');
  const info = await call('GET', '/deploy');
  assert.equal(info.boards.length, 1); assert.equal(info.boards[0].match, true);
  assert.ok(info.checks.every((c) => c.level === 'ok'), JSON.stringify(info.checks));
  const r = await call('POST', '/deploy', { drive: info.boards[0].drive });
  assert.equal(r.result, 'confirmed', JSON.stringify(r));
  assert.deepEqual(fs.readFileSync(path.join(drives, 'received')), fs.readFileSync(app.lab.firmware.bin));
  assert.ok(r.lines.some((l) => l.includes('[FAULT] BMP280')), 'faults on the real board are passed on');
});

test('T16 a refused file is reported with the board’s own reason', async () => {
  const drives = await plugIn('reject');
  const r = await call('POST', '/deploy', { drive: path.join(drives, 'NODE_L476RG') });
  assert.equal(r.result, 'rejected'); assert.match(r.reason, /FAILED to reset/);
});

test('T16 a silent board is never called a success', async () => {
  const drives = await plugIn('silent');
  const { deploy } = await import('../../server/deploy.js');
  const r = await deploy(app.lab, path.join(drives, 'NODE_L476RG'), () => {}, { timeout: 2000 });
  assert.equal(r.result, 'copied'); assert.match(r.reason, /silent/);
});

test('T16 other boards, other drives and invented paths are refused', async () => {
  const drives = path.join(dir, 'others');
  process.env.FCS_DRIVES = drives;
  for (const name of ['NODE_F401RE', 'USB STICK']) fs.mkdirSync(path.join(drives, name), { recursive: true });
  assert.deepEqual(boards().map((b) => [b.name, b.match]), [['NODE_F401RE', false]]);
  await assert.rejects(call('POST', '/deploy', { drive: path.join(drives, 'NODE_F401RE') }), /not a NUCLEO-L476RG/);
  for (const drive of [path.join(drives, 'USB STICK'), '/tmp', undefined]) await assert.rejects(call('POST', '/deploy', { drive }), (e) => e.status === 404);
  assert.deepEqual(fs.readdirSync(path.join(drives, 'NODE_F401RE')), []);
});

test('T16 changed or broken code cannot be deployed, and settings change the wiring list', async () => {
  const drives = await plugIn('good');
  const drive = path.join(drives, 'NODE_L476RG');
  await call('PUT', '/settings', { 'mpu6050.ad0': 1 });
  assert.ok((await call('GET', '/deploy')).wiring.some((w) => w.includes('AD0 to 3V3')));
  await call('PUT', '/settings', { 'mpu6050.ad0': 0 });
  const file = 'include/app_config.h';
  const { text } = await call('GET', `/file?path=${file}`);
  await call('PUT', '/file', { path: file, text: text.replace('SERVO_GAIN            1.0f', 'SERVO_GAIN            2.0f') });
  await assert.rejects(call('POST', '/deploy', { drive }), /Build & Run/);
  await call('PUT', '/file', { path: file, text: `${text}\n#error stop` });
  assert.equal((await call('POST', '/build', {})).ok, false);
  await assert.rejects(call('POST', '/deploy', { drive }), /last build failed/);
  assert.ok(!fs.existsSync(path.join(drives, 'received')));
  await call('PUT', '/file', { path: file, text: text.replace('SERVO_GAIN            1.0f', 'SERVO_GAIN            2.0f') });
  assert.equal((await call('POST', '/build', {})).ok, true);
  while (app.lab.time < 1) await new Promise((r) => setTimeout(r, 50));
  assert.equal((await call('POST', '/deploy', { drive })).result, 'confirmed');
  assert.deepEqual(fs.readFileSync(path.join(drives, 'received')), fs.readFileSync(app.lab.firmware.bin));
});
