import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { buildId, sha256 } from '../../server/builder.js';
import { formatCard, listFiles, readFile } from '../../server/fat32.js';
import { checkManifest } from '../../server/manifest.js';
import { PREBUILT, ROOT, STARTER } from '../../server/paths.js';
import { Project, hashProject } from '../../server/project.js';
import { DEFAULTS, SCENARIOS, validate } from '../../server/settings.js';
import { temporary } from '../helper.js';

const found = (tool) => !spawnSync(tool, ['--help']).error;

test('the browser schema and the emulator have the same settings and defaults', () => {
  const source = fs.readFileSync(path.join(ROOT, 'engine/models/00_World.cs'), 'utf8');
  const engine = Object.fromEntries([...source.matchAll(/\{"([a-z0-9_]+\.[a-z0-9_]+)", (-?[\d.]+)\}/g)].map((m) => [m[1], +m[2]]));
  assert.deepEqual(engine, DEFAULTS);
});

test('settings validation', () => {
  assert.deepEqual(validate({ 'pose.pitch': 5 }), { 'pose.pitch': 5 });
  for (const bad of [{ x: 1 }, { 'pose.pitch': 91 }, { 'pose.pitch': '5' }, { 'pose.pitch': NaN }, { 'gps.baud': 9601 }, { 'mpu6050.ad0': 0.5 }, null, []]) assert.throws(() => validate(bad));
  for (const s of SCENARIOS) { validate(s.settings); for (const step of s.steps) validate(step.set); }
});

test('the virtual card is a valid FAT32 card according to dosfstools and mtools', { skip: !(found('fsck.fat') && found('mcopy')) && 'needs dosfstools and mtools' }, () => {
  const dir = temporary('fat');
  const card = path.join(dir, 'card.img');
  formatCard(card, 256 * 1024 * 1024 * 16);
  assert.ok(fs.statSync(card).blocks * 512 < 1e6, 'the image is sparse');
  assert.deepEqual(listFiles(card), []);
  const text = Buffer.from('a,b\r\n1,2\r\n'.repeat(9000));        // spans several clusters
  fs.writeFileSync(path.join(dir, 'BIG.CSV'), text);
  assert.equal(spawnSync('mcopy', ['-i', `${card}@@4M`, path.join(dir, 'BIG.CSV'), '::']).status, 0);
  assert.deepEqual(readFile(card, 'BIG.CSV'), text);
  assert.equal(readFile(card, 'NONE.CSV'), null);
  assert.equal(spawnSync('dd', [`if=${card}`, `of=${dir}/part`, 'bs=4M', 'skip=1', 'conv=sparse']).status, 0);
  const check = spawnSync('fsck.fat', ['-n', `${dir}/part`], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stdout);
  fs.rmSync(dir, { recursive: true });
});

test('hardware.yaml is consistent, and mistakes in it are found', () => {
  const text = fs.readFileSync(path.join(STARTER, 'hardware.yaml'), 'utf8');
  assert.deepEqual(checkManifest(text), []);
  const broken = (from, to) => checkManifest(text.replace(from, to)).join('\n');
  assert.match(broken('SCK: { mcu: PB13, af: 5', 'SCK: { mcu: PA5, af: 5'), /already used by board LD2/);
  assert.match(broken('address: 0x76', 'address: 0x68'), /already used by mpu6050/);
  assert.match(broken('address: 0x76', 'address: 0x99'), /not a valid 7-bit/);
  assert.match(broken('mcu: PC7, af: 2', 'mcu: PC7, af: 3'), /not TIM3_CH2/);
  assert.match(checkManifest('a: [').join(), /not valid YAML/);
});

test('the manifest and board_config.h agree on addresses', () => {
  const header = fs.readFileSync(path.join(STARTER, 'include/board_config.h'), 'utf8');
  const yaml = fs.readFileSync(path.join(STARTER, 'hardware.yaml'), 'utf8');
  for (const [name, id] of [['MPU6050', 'mpu6050'], ['BMP280', 'bmp280']]) {
    const a = new RegExp(`${name}_ADDRESS\\s+(0x\\w+)`).exec(header)[1];
    assert.ok(new RegExp(`id: ${id}[\\s\\S]*?address: ${a}`).test(yaml));
  }
});

test('the shipped ELF was built from the shipped source', () => {
  const info = JSON.parse(fs.readFileSync(path.join(PREBUILT, 'build.json'), 'utf8'));
  assert.equal(info.sourceHash, hashProject(STARTER), 'run: npm run firmware');
  assert.equal(info.sha256, sha256(path.join(PREBUILT, 'flight_computer.elf')));
  assert.equal(info.binSha256, sha256(path.join(PREBUILT, 'flight_computer.bin')));
  assert.equal(info.buildId, buildId(path.join(PREBUILT, 'flight_computer.elf')));
});

test('firmware sources contain nothing about simulation', () => {
  for (const d of ['src', 'include', 'cmake', 'startup']) for (const f of fs.readdirSync(path.join(STARTER, d))) {
    assert.doesNotMatch(fs.readFileSync(path.join(STARTER, d, f), 'utf8'), /simulat|renode|emulat(?!e EEPROM)/i, `${d}/${f}`);
  }
});

test('project files cannot escape the workspace', () => {
  const ws = temporary('project');
  const p = new Project(ws);
  for (const bad of ['../x', '/etc/passwd', 'src/../../x', '', 'a\0b', 'a\\b', null]) assert.throws(() => p.read(bad), /path|Invalid/i);
  fs.symlinkSync('/etc', path.join(p.dir, 'link'));
  assert.throws(() => p.read('link/passwd'), /outside/);
  p.write('src/new.cpp', 'int x;', { create: true });
  assert.throws(() => p.write('src/new.cpp', '', { create: true }), /exists/);
  p.rename('src/new.cpp', 'src/other.cpp');
  assert.equal(p.read('src/other.cpp'), 'int x;');
  p.remove('src/other.cpp');
  p.write('src/main.cpp', 'changed');
  const backup = p.restoreStarter();
  assert.equal(fs.readFileSync(path.join(ws, backup, 'src/main.cpp'), 'utf8'), 'changed');
  assert.notEqual(p.read('src/main.cpp'), 'changed');
  fs.rmSync(ws, { recursive: true });
});

test('the lockfile includes build binaries for Apple Silicon as well as Linux', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  for (const p of ['darwin-arm64', 'linux-x64-gnu']) for (const n of ['@rolldown/binding', 'lightningcss']) assert.ok(lock.packages[`node_modules/${n}-${p}`], `${n}-${p}`);
});
