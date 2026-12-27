// Boot, motion, pressure, servo and timing, with the shipped ELF.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from '../../server/fat32.js';
import { buildId } from '../../server/builder.js';
import { Bench, ELF, near } from '../helper.js';

let b;
before(async () => { b = await Bench.create(); });
after(() => b?.close());

test('T01 the ELF boots at 80 MHz and prints its own build ID', async () => {
  await b.fly(1);
  const boot = b.lines.find((l) => l.startsWith('[BOOT]'));
  assert.match(boot, new RegExp(`NUCLEO-L476RG, build ${buildId(ELF).slice(0, 12)}, 80 MHz`));
  assert.equal(b.states.at(-1).clock.sysclk, 80e6);
  // SysTick drives HAL_GetTick: telemetry every 100 ms means the clock tree and SysTick agree.
  const gaps = b.data.slice(1).map((d, i) => d.t - b.data[i].t);
  assert.ok(gaps.every((g) => g >= 99 && g <= 101), `telemetry gaps: ${gaps}`);
  assert.deepEqual(b.diagnostics, []);
});

test('T02 firmware compensates raw BMP280 counts: Bosch datasheet example', async () => {
  await b.fly(1, { 'bmp280.raw_override': 1 });             // adc_T 519888, adc_P 415148
  const d = b.data.at(-1);
  near(d.temp, 25.08, 0.005, 'temperature');
  near(d.p, 100653.27, 0.3, 'pressure');
});

test('T02 pressure falls with altitude as in the ISA table', async () => {
  // US Standard Atmosphere 1976, geopotential altitude: published table values.
  for (const [z, pascal] of [[0, 101325], [100, 100129], [1000, 89875], [2000, 79495]]) {
    await b.fly(0.8, { 'pose.z': z });
    const d = b.data.at(-1);
    near(d.p, pascal, 6, `pressure at ${z} m`);
    near(d.alt, z, 1, `altitude at ${z} m`);
  }
});

test('T03 a still IMU reads gravity, and tilt moves it between axes', async () => {
  await b.fly(1.5);
  const row = () => readFile(b.sd, 'FLT00000.CSV').toString().trim().split('\r\n').at(-1).split(',').map(Number);
  let [, , , , ax, ay, az, gx, gy, gz] = row();
  for (const [v, e] of [[ax, 0], [ay, 0], [az, 1], [gx, 0], [gy, 0], [gz, 0]]) near(v, e, 0.001);
  await b.fly(2.2, { 'pose.pitch': 30 });
  [, , , , ax, ay, az] = row();
  near(ax, 0, 0.001); near(ay, 0.5, 0.001); near(az, 0.8660, 0.001);
  await b.fly(2.2, { 'pose.roll': 90 });
  [, , , , ax, ay, az] = row();
  near(ax, -1, 0.001); near(ay, 0, 0.001); near(az, 0, 0.001);
});

test('T03 rotation shows on the gyro and returns to zero when it stops', async () => {
  await b.fly(6, {}, [[2, { 'pose.pitch': 60 }]]);
  const rows = readFile(b.sd, 'FLT00000.CSV').toString().trim().split('\r\n').slice(1).map((l) => l.split(',').map(Number));
  const during = rows.filter((r) => r[0] >= 2000 && r[0] < 3500);
  near(Math.max(...during.map((r) => r[7])), 90, 2, 'peak pitch rate');
  // Integrating the measured rate must give the angle that was turned.
  const turned = during.slice(1).reduce((sum, r, i) => sum + (r[7] + during[i][7]) / 2 * (r[0] - during[i][0]) / 1000, 0);
  near(turned, 60, 3, 'integrated rate');
  for (const r of rows.filter((x) => x[0] > 4500)) for (const i of [7, 8, 9]) near(r[i], 0, 0.05, 'rate after stopping');
  near(b.data.at(-1).pitch, 60, 0.3, 'estimated pitch');
});

test('T03 combined yaw, pitch and roll are estimated correctly', async () => {
  await b.fly(6, {}, [[1, { 'pose.yaw': 40, 'pose.pitch': 20, 'pose.roll': -30 }]]);
  const d = b.data.at(-1);
  near(d.pitch, 20, 0.5); near(d.roll, -30, 0.5); near(d.yaw, 40, 1.5);
});

test('T07 the servo follows measured PWM, at a limited speed, within its limits', async () => {
  await b.fly(5, {}, [[2, { 'pose.pitch': 25 }]]);
  const s = b.states.at(-1).servo;
  near(s.period_us, 20000, 0.5); near(s.commanded, 65, 0.6); near(s.shaft, 65, 0.6);
  near(s.pulse_us, 500 + 2000 * 65 / 180, 8);

  // Firmware clamps at 10 degrees: 611 us. A servo that needs 1000 us for 0 degrees hits its stop.
  await b.fly(4, { 'servo.min_us': 1000 }, [[1, { 'pose.pitch': 88 }]]);
  const limit = b.states.at(-1).servo;
  near(limit.pulse_us, 611, 1); assert.equal(limit.commanded, 0); assert.equal(limit.shaft, 0); assert.equal(limit.saturated, true);

  await b.fly(5, { 'servo.speed': 20 }, [[2, { 'pose.pitch': 60 }]]);
  const slow = b.statesBetween(2.5, 4.5).map((x) => x.servo.shaft);
  near((slow.at(-1) - slow[0]) / 2, -20, 0.6, 'shaft speed');
});

test('T07 without 5 V the shaft stays where it was while PWM continues in firmware', async () => {
  await b.fly(4, {}, [[1, { 'servo.power': 0 }], [1.5, { 'pose.pitch': 40 }]]);
  assert.equal(b.states.at(-1).servo.shaft, 90);
  near(b.data.at(-1).servo, 50, 1, 'firmware command');
});

test('T11 pause freezes simulated time and output', async () => {
  await b.fly(1);
  const [t, n] = [b.now, b.text.length];
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(b.now, t); assert.equal(b.text.length, n);
  await b.runFor(0.5);
  assert.ok(b.now >= t + 0.5 && b.data.at(-1).t > 1000);
});

test('T11 MCU reset restarts firmware but keeps time, pose, sensors and card', async () => {
  await b.fly(3, {}, [[1, { 'pose.z': 10 }]]);
  const t = b.now;
  await b.engine.reset('mcu');
  await b.runFor(1.5);
  assert.equal(b.lines.filter((l) => l.startsWith('[BOOT]')).length, 2);
  assert.ok(b.now > t);
  near(b.states.at(-1).position[2], 10, 0.01);
  near(b.data.at(-1).alt, 10, 0.3);
  assert.ok(b.data.at(-1).t < 2000, 'firmware tick restarted');
  assert.ok(readFile(b.sd, 'FLT00000.CSV') && readFile(b.sd, 'FLT00001.CSV'), 'both logs are on the card');
});

test('T11 power cycle returns to t = 0; scene reset only moves the platform', async () => {
  await b.fly(2, { 'pose.pitch': 20 });
  await b.engine.reset('scene');
  await b.runFor(2);
  near(b.data.at(-1).pitch, 0, 0.5);
  assert.equal(b.lines.filter((l) => l.startsWith('[BOOT]')).length, 1);
  await b.engine.reset('power');
  assert.equal(b.now, 0);
});

test('T13 a seeded, noisy scenario repeats bit for bit', async () => {
  const run = async (seed) => {
    await b.fly(4, { 'noise.enabled': 1, 'noise.seed': seed }, [[1, { 'pose.pitch': 20, 'pose.z': 15 }], [2.5, { 'pose.roll': -10 }]]);
    return { uart: b.data.filter((d) => d.t < 3900).map((d) => JSON.stringify(d)), csv: readFile(b.sd, 'FLT00000.CSV').toString().split('\r\n').slice(0, 30) };
  };
  const [first, second, other] = [await run(7), await run(7), await run(8)];
  assert.ok(first.uart.length > 30);
  assert.deepEqual(first, second);
  assert.notDeepEqual(first.csv, other.csv);
});

test('noise has the configured size', async () => {
  await b.fly(6, { 'noise.enabled': 1 });
  const rows = readFile(b.sd, 'FLT00000.CSV').toString().trim().split('\r\n').slice(1, -1).map((l) => l.split(',').map(Number));
  const deviation = (i) => { const v = rows.map((r) => r[i]); const m = v.reduce((a, x) => a + x) / v.length; return Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / v.length); };
  near(deviation(4), 0.004, 0.002, 'accelerometer noise'); near(deviation(7), 0.05, 0.025, 'gyro noise');
});
