// Puts the firmware that ran in the simulator onto a real NUCLEO-L476RG, byte for byte.
//
// The board's ST-LINK shows up as a small USB drive that flashes any .bin copied to it, and as a
// serial port. Copying needs no driver or extra tool. Reading the serial port afterwards shows
// whether this exact build started, because the firmware prints its own build ID.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HttpError } from './project.js';

const list = (dir) => { try { return fs.readdirSync(dir).map((f) => path.join(dir, f)); } catch { return []; } };
const read = (file) => { try { return fs.readFileSync(file, 'utf8').slice(0, 20_000); } catch { return ''; } };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

const mounts = () => {
  if (process.env.FCS_DRIVES) return list(process.env.FCS_DRIVES);
  if (process.platform === 'darwin') return list('/Volumes');
  const user = os.userInfo().username;
  return [`/media/${user}`, `/run/media/${user}`].flatMap(list);
};
const ports = () => {
  if (process.env.FCS_SERIAL) return fs.existsSync(process.env.FCS_SERIAL) ? [process.env.FCS_SERIAL] : [];
  return process.platform === 'darwin' ? list('/dev').filter((f) => /\/cu\.usbmodem/.test(f)) : list('/dev').filter((f) => /\/ttyACM\d+$/.test(f));
};

/** ST-LINK drives. Only the L476RG is accepted: other boards would take the file and then not run it. */
export function boards() {
  return mounts().flatMap((drive) => {
    const name = path.basename(drive);
    const page = read(path.join(drive, 'MBED.HTM')) || read(path.join(drive, 'mbed.htm'));
    const details = read(path.join(drive, 'DETAILS.TXT'));
    const labelled = /^(NODE?|NUCLEO)_?/i.test(name);
    if (!labelled && !(page && details)) return [];
    // 0765 is the L476RG's board code in the link inside MBED.HTM.
    return [{ drive, name, match: /L476RG/i.test(name) || /code=0765/i.test(page) }];
  });
}

/** What must be true before copying. level: 'ok' | 'warn' (your call) | 'stop' (cannot deploy). */
export function checks(lab) {
  const out = [];
  const add = (level, text) => out.push({ level, text });
  const e = lab.evidence;
  if (lab.building) add('stop', 'A build is still running.');
  else if (lab.buildFailed) add('stop', 'The last build failed. Fix the error, then press Build & Run.');
  else if (!lab.firmware) add('stop', 'No firmware has been built. Press Build & Run.');
  else if (lab.dirty()) add('stop', lab.firmware.origin === 'known-good' ? 'The simulator is running the supplied firmware, not your code. Press Build & Run.' : 'The code changed after this build. Press Build & Run so that you deploy what you tested.');
  else add('ok', 'Your code is built, and this build is the one in the simulator.');
  if (!lab.firmware) return out;
  if (!e.output) add(lab.time > 0.5 ? 'warn' : 'stop', lab.time > 0.5 ? 'This build has printed nothing in the simulator since power-on.' : 'This build has not run in the simulator since power-on. Press Run and watch it for a moment.');
  else if (!e.identified) add('warn', 'The firmware does not print its build ID, so the board cannot confirm which build it runs.');
  else add('ok', 'It started in the simulator and printed its build ID.');
  if (e.parts) {
    const failed = ['MPU6050', 'BMP280', 'GPS', 'microSD'].filter((_, i) => e.parts[i] !== '1');
    if (failed.length) add('warn', `Not working in the simulator right now: ${failed.join(', ')}. Check the Faults tab.`);
    else add('ok', 'All four modules answered in the simulator.');
  }
  for (const m of e.unsupported) add('warn', `Not tested by the simulator: ${m}`);
  return out;
}

/** Simulator settings that the physical board has to match for the same code to work. */
export function wiring(s) {
  return [
    `MPU6050: AD0 to ${s['mpu6050.ad0'] ? '3V3 (address 0x69)' : 'GND (address 0x68)'}`,
    `BMP280: SDO to ${s['bmp280.sdo'] ? '3V3 (address 0x77)' : 'GND (address 0x76)'}`,
    `GPS: module set to ${s['gps.baud']} baud`,
    `Servo: ${s['servo.min_us']} to ${s['servo.max_us']} µs, on its own 5 V supply with a shared ground`,
  ];
}

export const describe = (lab) => ({ boards: boards(), checks: checks(lab), wiring: wiring(lab.settings), firmware: lab.firmware && { buildId: lab.firmware.buildId, sha256: lab.firmware.binSha256 } });

/** Collects text from the board's serial port until stopped. Survives the port vanishing for a moment. */
function listen() {
  const l = { text: '', heard: false, open: false, stopped: false };
  l.done = (async () => {
    while (!l.stopped) {
      const port = ports()[0];
      if (port) {
        let fd;
        try {
          fd = fs.openSync(port, fs.constants.O_RDWR | fs.constants.O_NOCTTY | fs.constants.O_NONBLOCK);
          // stty acts on its standard input, which is the port. Reads then wait for data for up to 0.2 s.
          const set = spawnSync('stty', ['115200', 'raw', '-echo', 'clocal', 'min', '0', 'time', '2'], { stdio: [fd, 'ignore', 'ignore'] });
          if (set.status === 0) {
            l.open = true;
            const buffer = Buffer.alloc(4096);
            while (!l.stopped) {
              let n = 0;
              try { n = fs.readSync(fd, buffer); } catch (e) { if (e.code !== 'EAGAIN') throw e; }
              if (n) { l.heard = true; l.text = (l.text + buffer.toString('latin1', 0, n)).slice(-40_000); } else await wait(30);
            }
          }
        } catch { /* unplugged or busy: try again */ } finally { if (fd !== undefined) fs.closeSync(fd); }
      }
      if (!l.stopped) await wait(200);
    }
  })();
  l.stop = () => { l.stopped = true; return l.done; };
  return l;
}

/**
 * Copies the BIN and watches what happens.
 * result: 'confirmed' - the board printed this build's ID
 *         'copied'    - accepted, but nothing on the serial port proves it runs
 *         'rejected'  - the ST-LINK reported a failure
 */
export async function deploy(lab, drive, progress = () => {}, { timeout = 25_000 } = {}) {
  const stop = checks(lab).find((c) => c.level === 'stop');
  if (stop) throw new HttpError(409, stop.text);
  const board = boards().find((b) => b.drive === drive);
  if (!board) throw new HttpError(404, 'The board is no longer connected. Plug in its USB cable and try again.');
  if (!board.match) throw new HttpError(409, `${board.name} is not a NUCLEO-L476RG, so this firmware would not run on it.`);
  const { bin, binSha256, buildId } = lab.firmware;
  const data = fs.readFileSync(bin);
  if (crypto.createHash('sha256').update(data).digest('hex') !== binSha256) throw new HttpError(500, 'The built file changed on disk. Press Build & Run again.');

  const failFile = path.join(drive, 'FAIL.TXT');
  const oldFailure = fs.existsSync(failFile) ? fs.statSync(failFile).mtimeMs + read(failFile) : null;
  const serial = listen();
  try {
    await wait(300);
    serial.text = '';                       // whatever the old firmware was printing
    progress('Copying to the board');
    let written = 0;
    const file = await fs.promises.open(path.join(drive, 'flight_computer.bin'), 'w');
    try {
      while (written < data.length) written += (await file.write(data, written)).bytesWritten;
      await file.sync();
    } catch (e) {
      // The ST-LINK may eject the drive as soon as it has the last byte.
      if (written < data.length) throw new HttpError(500, `Copying stopped after ${written} of ${data.length} bytes: ${e.message}`);
    } finally { await file.close().catch(() => {}); }

    progress('Waiting for the board to start');
    const id = buildId.slice(0, 12);
    for (const end = Date.now() + timeout; Date.now() < end; await wait(150)) {
      const failure = read(failFile);
      if (failure && fs.existsSync(failFile) && fs.statSync(failFile).mtimeMs + failure !== oldFailure) return { result: 'rejected', reason: failure.trim(), lines: [] };
      const at = serial.text.lastIndexOf(id);
      if (at < 0) continue;
      await wait(3500);                     // long enough for every module to report
      const lines = serial.text.slice(serial.text.lastIndexOf('\n', at) + 1).split(/\r?\n/);
      return { result: 'confirmed', lines: lines.filter((l) => /^\[(BOOT|OK|WARN|FAULT)\]/.test(l)).slice(0, 20) };
    }
    return { result: 'copied', lines: [], reason: serial.heard ? 'The board is printing, but not this build’s ID.' : serial.open ? 'The board’s serial port stayed silent.' : 'The board’s serial port was not found, or another program is using it.' };
  } finally { await serial.stop(); }
}
