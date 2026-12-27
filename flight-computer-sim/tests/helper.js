// A test bench: one emulator with a fresh SD card, running at full speed in simulated time.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../server/engine.js';
import { formatCard } from '../server/fat32.js';
import { PREBUILT, tools } from '../server/paths.js';

export const ELF = path.join(PREBUILT, 'flight_computer.elf');
export const temporary = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `fcs-${name}-`));

export const parseData = (line) => {
  if (!line.startsWith('[DATA] ')) return null;
  return Object.fromEntries(line.slice(7).split(' ').map((p) => { const [k, v] = p.split('='); return [k, k === 'ok' ? v : Number(v)]; }));
};

export class Bench {
  static async create() {
    const b = new Bench();
    b.dir = temporary('bench');
    b.sd = path.join(b.dir, 'sd.img');
    formatCard(b.sd);
    b.engine = new Engine({ renode: tools().renode, runtimeDir: path.join(b.dir, 'rt'), sdImage: b.sd, fast: true });
    b.waiters = new Set();
    b.clear();
    b.engine.on('message', (m) => b.#receive(m));
    await b.engine.start();
    return b;
  }

  clear() { this.text = ''; this.lines = []; this.partial = ''; this.data = []; this.states = []; this.bus = []; this.diagnostics = []; }

  #receive(m) {
    if (m.type === 'state') this.states.push(m);
    if (m.type === 'bus') this.bus.push(...m.items);
    if (m.type === 'diagnostic') this.diagnostics.push(m);
    if (m.type === 'uart') {
      this.text += m.text;
      const parts = (this.partial + m.text).split('\r\n');
      this.partial = parts.pop();
      for (const l of parts) { this.lines.push(l); const d = parseData(l); if (d) this.data.push(d); }
    }
    for (const w of this.waiters) w();
  }

  /** Waits until check() returns something truthy. Times are wall-clock limits, only for hangs. */
  until(check, what, timeout = 30_000) {
    return new Promise((resolve, reject) => {
      const done = (f, v) => { clearTimeout(timer); this.waiters.delete(attempt); f(v); };
      const attempt = () => { const v = check(); if (v) done(resolve, v); };
      const timer = setTimeout(() => done(reject, new Error(`Timed out waiting for ${what}. Last output:\n${this.lines.slice(-8).join('\n')}\n${JSON.stringify(this.diagnostics)}`)), timeout);
      this.waiters.add(attempt);
      attempt();
    });
  }

  get now() { return this.states.at(-1)?.t ?? 0; }

  /** Power-on with the given settings and timeline, then run to a simulated time. */
  async fly(seconds, settings = {}, steps = []) {
    await this.engine.pause();
    await this.engine.unschedule();
    this.defaults ??= { ...this.engine.settings };
    await this.engine.set({ ...this.defaults, ...settings });
    formatCard(this.sd);
    this.clear();
    await this.engine.load(ELF);
    this.clear();
    for (const [t, values] of steps) await this.engine.schedule(t, values);
    await this.engine.run();
    await this.until(() => this.now >= seconds, `t = ${seconds} s`);
    await this.engine.pause();
    return this;
  }

  async runFor(seconds) {
    const end = this.now + seconds;
    await this.engine.run();
    await this.until(() => this.now >= end, `t = ${end} s`);
    await this.engine.pause();
  }

  /** Telemetry whose firmware time stamp lies in [from, to) seconds. */
  between(from, to) { return this.data.filter((d) => d.t >= from * 1000 && d.t < to * 1000); }
  statesBetween(from, to) { return this.states.filter((s) => s.t >= from && s.t < to); }

  close() { this.engine.stop(); fs.rmSync(this.dir, { recursive: true, force: true }); }
}

export const near = (actual, expected, tolerance, what = 'value') => {
  if (!(Math.abs(actual - expected) <= tolerance)) throw new Error(`${what}: expected ${expected} ± ${tolerance}, got ${actual}`);
};
