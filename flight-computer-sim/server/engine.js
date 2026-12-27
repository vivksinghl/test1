// Runs Renode as a child process and talks to the FlightLab models inside it.
// Nothing else in the backend knows which emulator is used.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ENGINE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../engine');

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quote = (p) => {
  if (/["\n\r]/.test(p)) throw new Error(`Unsupported character in path: ${p}`);
  return `"${p}"`;
};

/**
 * Events: 'message' (every JSON message from the models), 'exit' (process ended unexpectedly).
 */
export class Engine extends EventEmitter {
  constructor({ renode, runtimeDir, sdImage, fast = false }) {
    super();
    Object.assign(this, { renode, runtimeDir, sdImage, fast });
    this.nextId = 1;
    this.pending = new Map();
    this.log = [];
    this.settings = {};
  }

  async start() {
    fs.mkdirSync(this.runtimeDir, { recursive: true });
    const port = await freePort();
    const models = fs.readdirSync(path.join(ENGINE_DIR, 'models')).filter((f) => f.endsWith('.cs')).sort();
    // One compilation unit is several times faster to load than separate files.
    const combined = path.join(this.runtimeDir, 'FlightLab.cs');
    const sources = models.map((f) => fs.readFileSync(path.join(ENGINE_DIR, 'models', f), 'utf8'));
    const usings = new Set(sources.flatMap((s) => s.match(/^using [\w.]+;$/gm) ?? []));
    fs.writeFileSync(combined, [...usings].join('\n') + '\n' + sources.map((s) => s.replace(/^using [\w.]+;$/gm, '')).join('\n'));
    const script = path.join(this.runtimeDir, 'start.resc');
    fs.writeFileSync(script, [
      'using sysbus',
      `include @${combined.replaceAll(' ', '\\ ')}`,
      'mach create "nucleo-l476rg"',
      `machine LoadPlatformDescription @${path.join(ENGINE_DIR, 'nucleo-l476rg.repl').replaceAll(' ', '\\ ')}`,
      'emulation SetGlobalQuantum "0.001"',
      `emulation SetGlobalAdvanceImmediately ${this.fast}`,
      `lab Open ${port} ${quote(this.sdImage)}`,
      '',
    ].join('\n'));

    this.process = spawn(this.renode, ['--plain', '--console', '--disable-gui', '--hide-analyzers',
      '--config', path.join(this.runtimeDir, 'renode.config'), script], { stdio: ['pipe', 'pipe', 'pipe'], cwd: this.runtimeDir });
    this.process.on('error', (e) => { this.log.push(String(e)); this.exited = true; });
    this.process.on('exit', (code, signal) => this.#ended(code, signal));
    for (const s of [this.process.stdout, this.process.stderr]) {
      readline.createInterface({ input: s }).on('line', (l) => {
        this.log.push(l);
        if (this.log.length > 500) this.log.shift();
        this.emit('log', l);
      });
    }
    await this.#connect(port);
  }

  async #connect(port) {
    const deadline = Date.now() + 90_000;
    for (;;) {
      if (this.exited || this.log.some((l) => /^(Errors during|There was an error)|error CS\d+|^Error E/.test(l))) {
        await sleep(300);
        this.stop();
        throw new Error(`Renode did not start:\n${this.log.slice(-25).join('\n')}`);
      }
      if (Date.now() > deadline) { this.stop(); throw new Error(`Renode did not start within 90 s:\n${this.log.slice(-25).join('\n')}`); }
      const socket = await new Promise((resolve) => {
        const s = net.connect(port, '127.0.0.1');
        s.once('connect', () => resolve(s));
        s.once('error', () => resolve(null));
      });
      if (socket) { this.socket = socket; break; }
      await sleep(100);
    }
    this.socket.setNoDelay(true);
    this.socket.on('error', () => {});
    await new Promise((resolve) => {
      readline.createInterface({ input: this.socket }).on('line', (line) => {
        const m = JSON.parse(line);
        if (m.type === 'hello') { this.settings = m.settings; resolve(); return; }
        if (m.type === 'ack') {
          const p = this.pending.get(m.id);
          this.pending.delete(m.id);
          if (p) m.ok ? p.resolve(m) : p.reject(new Error(m.error));
          return;
        }
        if (m.type === 'setting') this.settings[m.key] = m.value;
        this.emit('message', m);
      });
    });
  }

  #ended(code, signal) {
    this.exited = true;
    for (const p of this.pending.values()) p.reject(new Error('The emulator process ended'));
    this.pending.clear();
    if (!this.stopping) this.emit('exit', { code, signal, log: this.log.slice(-25) });
  }

  command(text) {
    if (this.exited || !this.socket) return Promise.reject(new Error('The emulator is not running'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`The emulator did not answer: ${text}`)); }, 20_000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.socket.write(`${id} ${text}\n`);
    });
  }

  async set(values) {
    const pairs = Object.entries(values);
    if (!pairs.length) return;
    await this.command(`set ${pairs.map(([k, v]) => `${k} ${v}`).join(' ')}`);
    Object.assign(this.settings, values);
  }
  schedule(at, values) { return this.command(`schedule ${at} ${Object.entries(values).map(([k, v]) => `${k} ${v}`).join(' ')}`); }
  unschedule() { return this.command('unschedule'); }
  load(elf) { return this.command(`load ${elf}`); }
  run() { return this.command('run'); }
  pause() { return this.command('pause'); }
  reset(what) { return this.command(`reset ${what}`); }

  stop() {
    this.stopping = true;
    this.socket?.destroy();
    this.process?.stdin.destroy();
    const p = this.process;
    if (p && !this.exited) {
      p.kill('SIGTERM');
      setTimeout(() => { if (!this.exited) p.kill('SIGKILL'); }, 3000).unref();
    }
  }
}
