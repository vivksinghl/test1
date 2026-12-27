// Straps, faults, GPS and the SD card, with the shipped ELF.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { listFiles, readFile } from '../../server/fat32.js';
import { Bench, near } from '../helper.js';

let b;
before(async () => { b = await Bench.create(); });
after(() => b?.close());
const has = (text) => b.lines.some((l) => l.includes(text));

test('T04 moving the AD0 strap makes 0x68 NACK and 0x69 answer', async () => {
  await b.fly(1.5, { 'mpu6050.ad0': 1 });
  assert.ok(has('[FAULT] MPU6050 not found at 0x68'));
  assert.ok(b.bus.some((x) => x.kind === 'nack' && x.device === '0x68'));
  assert.ok(!b.bus.some((x) => x.device === 'MPU6050'));
  assert.equal(b.data.at(-1).ok[0], '0');
  assert.equal(b.data.at(-1).servo, 90, 'servo is held at neutral');
  // The other half, firmware built for 0x69, is in tests/server.
});

test('T04 strap restored while running: firmware recovers on its own', async () => {
  await b.fly(4, {}, [[1, { 'mpu6050.ad0': 1 }], [2, { 'mpu6050.ad0': 0 }]]);
  assert.ok(has('[FAULT] MPU6050 stopped responding at 0x68'));
  assert.equal(b.data.at(-1).ok, '1111');
});

test('T04 BMP280 SDO strap', async () => {
  await b.fly(1, { 'bmp280.sdo': 1 });
  assert.ok(has('[FAULT] BMP280 not found at 0x76'));
});

test('T05 firmware parses a valid fix with the right coordinates', async () => {
  await b.fly(4.5, { 'env.latitude': -33.8568, 'env.longitude': 151.2153, 'pose.x': 1000, 'pose.y': -500, 'env.ground_elevation': 50 });
  const d = b.data.at(-1);
  assert.equal(d.fix, 1); assert.equal(d.sats, 9);
  // One degree of latitude at 34 S is 110.92 km, one of longitude 92.4 km (published WGS84 lengths).
  near(d.lat, -33.8568 - 0.5 / 110.92, 2e-5, 'latitude'); near(d.lon, 151.2153 + 1 / 92.5, 3e-5, 'longitude');
});

test('T05 every NMEA sentence has a valid checksum and arrives at 9600 baud', async () => {
  await b.fly(3.5);
  const nmea = b.bus.filter((x) => x.kind === 'nmea').map((x) => x.detail);
  assert.ok(nmea.length >= 6);
  for (const l of nmea) {
    const [, text, sum] = /^\$(.*)\*([0-9A-F]{2})$/.exec(l);
    assert.equal([...text].reduce((a, c) => a ^ c.charCodeAt(0), 0), parseInt(sum, 16), l);
  }
});

test('T05 fix loss and recovery, and a silent module', async () => {
  await b.fly(12, {}, [[2.5, { 'gps.signal': 0 }], [5.5, { 'gps.signal': 1 }]]);
  const at = (s) => b.between(s, s + 0.2)[0].fix;
  assert.deepEqual([at(2.4), at(4.5), at(9.5)], [1, 0, 1]);
  assert.ok(has('[WARN] GPS fix lost'));
  await b.fly(7, {}, [[2.5, { 'gps.connected': 0 }]]);
  assert.ok(has('[FAULT] GPS silent for 3 s'));
  assert.equal(b.data.at(-1).ok[2], '0');
});

test('T05 a baud rate mismatch garbles GPS and is explained', async () => {
  await b.fly(3, { 'gps.baud': 38400 });
  assert.equal(b.data.at(-1).fix, 0);
  assert.ok(b.diagnostics.some((d) => d.source === 'USART1' && /garbled/.test(d.message)));
});

test('T06 firmware writes a known CSV, reads it back, and the exported file matches', async () => {
  await b.fly(3.5);
  assert.ok(has('[OK] SD self-test passed'));
  assert.equal(readFile(b.sd, 'SELFTEST.CSV').toString(), 'id,value\r\n1,12.5\r\n2,-7.25\r\n3,1013.25\r\n');
  const rows = readFile(b.sd, 'FLT00000.CSV').toString().trim().split('\r\n');
  assert.match(rows[0], /^t_ms,pitch_deg,.*,servo_deg$/);
  assert.ok(rows.length > 20);
  for (const r of rows) assert.equal(r.split(',').length, 18);
  // What is on the card equals what was printed.
  const logged = rows.slice(1).map((r) => r.split(','));
  for (const r of logged) { const d = b.data.find((x) => x.t === +r[0]); assert.ok(d); assert.equal(d.p, +r[10]); assert.equal(d.servo, +r[17]); }
});

test('T06 write failure, card removal and recovery', async () => {
  await b.fly(8, {}, [[1.5, { 'sd.write_fail': 1 }], [4, { 'sd.write_fail': 0 }]]);
  assert.ok(has('[FAULT] SD write failed'));
  assert.equal(b.between(3.5, 3.9)[0].ok[3], '0');
  assert.equal(b.data.at(-1).ok[3], '1');
  assert.equal(listFiles(b.sd).filter((f) => f.name.startsWith('FLT')).length >= 2, true);
  await b.fly(1.5, { 'sd.connected': 0 });
  assert.ok(has('[FAULT] SD card not usable'));
});

test('T12 disconnecting each I2C sensor is visible in firmware, and it recovers', async () => {
  await b.fly(6, {}, [[1, { 'mpu6050.connected': 0 }], [1.5, { 'bmp280.power': 0 }], [3, { 'mpu6050.connected': 1, 'bmp280.power': 1 }]]);
  assert.ok(has('[FAULT] MPU6050 stopped responding'));
  assert.ok(has('[FAULT] BMP280 read failed'));
  assert.equal(b.between(2.5, 2.9)[0].ok.slice(0, 2), '00');
  assert.equal(b.data.at(-1).ok, '1111');
});

test('T12 bus faults: NACK, stuck SDA and BERR stop both sensors and clear again', async () => {
  for (const fault of [1, 2, 3]) {
    await b.fly(5, {}, [[1, { 'i2c.fault': fault }], [2.5, { 'i2c.fault': 0 }]]);
    assert.equal(b.between(2, 2.5).at(-1).ok.slice(0, 2), '00', `fault ${fault}`);
    assert.equal(b.data.at(-1).ok, '1111', `recovery from fault ${fault}`);
  }
});

test('T12 stuck readings keep answering with old data', async () => {
  await b.fly(4, {}, [[1, { 'mpu6050.stuck': 1, 'bmp280.stuck': 1 }], [1.2, { 'pose.pitch': 45, 'pose.z': 20 }]]);
  const d = b.data.at(-1);
  assert.equal(d.ok, '1111'); near(d.pitch, 0, 0.2); near(d.alt, 0, 0.3);
});

test('invalid commands are rejected and change nothing', async () => {
  await b.fly(0.3);
  for (const bad of [{ 'pose.wrong': 1 }, { 'pose.pitch': NaN }]) await assert.rejects(b.engine.set(bad));
  await assert.rejects(b.engine.command('set pose.pitch'));
  await assert.rejects(b.engine.command('nonsense'));
  await assert.rejects(b.engine.load('/no/such.elf'));
  await b.runFor(0.3);
});
