// The authoritative simulation state. The browser only sends intents and shows what comes back.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { Builder, buildId, sha256 } from './builder.js';
import { deploy, describe } from './deploy.js';
import { Engine } from './engine.js';
import { formatCard, listFiles, readFile } from './fat32.js';
import { checkManifest } from './manifest.js';
import { PREBUILT, STARTER, tools } from './paths.js';
import { HttpError, Project, hashProject } from './project.js';
import { BY_KEY, DEFAULTS, SCENARIOS, validate } from './settings.js';

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const writeJson = (file, value) => { fs.writeFileSync(`${file}.saving`, JSON.stringify(value, null, 2)); fs.renameSync(`${file}.saving`, file); };

/** Emits 'message' with every message for the browser. */
export class Lab extends EventEmitter {
  constructor(workspace, { fast = false } = {}) {
    super();
    this.workspace = workspace;
    this.fast = fast;
    fs.mkdirSync(workspace, { recursive: true });
    this.files = Object.fromEntries(['settings.json', 'scenarios.json', 'firmware.json'].map((f) => [f.split('.')[0], path.join(workspace, f)]));
    this.sdImage = path.join(workspace, 'sdcard.img');
    if (!fs.existsSync(this.sdImage)) formatCard(this.sdImage);
    this.project = new Project(workspace);
    this.builder = new Builder(path.join(workspace, 'build'));
    this.settings = { ...DEFAULTS };
    for (const [k, v] of Object.entries(readJson(this.files.settings, {}))) {
      try { Object.assign(this.settings, validate({ [k]: v })); } catch { /* dropped or renamed setting */ }
    }
    this.saved = readJson(this.files.scenarios, []);
    this.engineState = 'starting';     // starting | ready | failed
    this.running = false;
    this.building = false;
    this.time = 0;
    this.history = [];                 // setting changes since power-on, for saving a scenario
    this.initial = { ...this.settings };
    this.scenario = null;
    this.firmware = null;
    this.#forgetEvidence();
    this.queue = Promise.resolve();
  }

  /** Runs operations one after another, so a reset can never interleave with a build. */
  #serial(work) {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }

  send(message) { this.emit('message', { v: 1, ...message }); }

  status() {
    return {
      type: 'status', engine: this.engineState, engineError: this.engineError, running: this.running, building: this.building,
      t: this.time, firmware: this.firmware, dirty: this.dirty(), scenario: this.scenario, buildFailed: !!this.buildFailed,
    };
  }
  #publish() { this.send(this.status()); }

  dirty() {
    if (!this.firmware) return true;
    try { return this.project.hash() !== this.firmware.sourceHash; } catch { return true; }
  }

  scenarios() { return [...SCENARIOS.map((s) => ({ ...s, builtIn: true })), ...this.saved]; }

  async start() {
    await this.#startEngine();
    const last = readJson(this.files.firmware, null);
    const valid = last && fs.existsSync(last.elf) && sha256(last.elf) === last.sha256;
    const known = this.knownGood();
    await this.#serial(async () => {
      await this.#load(valid ? last : known);
      await this.#run();
    });
  }

  /** clangd needs the compiler flags of every file, which CMake writes when it configures. */
  prepareEditor() {
    if (fs.existsSync(path.join(this.builder.buildDir, 'compile_commands.json'))) return Promise.resolve();
    return this.#serial(() => this.builder.build(this.project.dir, () => {}, { configureOnly: true }));
  }

  knownGood() {
    const info = readJson(path.join(PREBUILT, 'build.json'), null);
    const elf = path.join(PREBUILT, 'flight_computer.elf');
    if (!info || !fs.existsSync(elf)) throw new Error('The known-good firmware is missing from prebuilt/');
    if (sha256(elf) !== info.sha256) throw new Error('prebuilt/flight_computer.elf does not match prebuilt/build.json');
    return { ...info, elf, bin: path.join(PREBUILT, 'flight_computer.bin'), sourceHash: info.sourceHash ?? hashProject(STARTER), origin: 'known-good' };
  }

  async #startEngine() {
    this.engineState = 'starting';
    this.#publish();
    const engine = new Engine({ renode: tools().renode, runtimeDir: path.join(this.workspace, 'engine'), sdImage: this.sdImage, fast: this.fast });
    this.engine = engine;
    engine.on('message', (m) => this.#fromEngine(m));
    engine.on('exit', ({ code, signal, log }) => {
      this.engineState = 'failed';
      this.engineError = `The emulator stopped unexpectedly (${signal ?? `exit code ${code}`}).\n${log.slice(-8).join('\n')}`;
      this.running = false;
      this.#publish();
    });
    try {
      await engine.start();
      await engine.set(this.settings);
    } catch (e) {
      this.engineState = 'failed';
      this.engineError = e.message;
      this.#publish();
      throw e;
    }
    this.engineState = 'ready';
    this.engineError = undefined;
    this.#publish();
  }

  /** What the current firmware has shown since power-on. Deploying looks at this. */
  #forgetEvidence() { this.evidence = { output: false, identified: false, parts: null, unsupported: new Set(), tail: '' }; }

  #observe(m) {
    const e = this.evidence;
    if (m.type === 'diagnostic' && /not simulated|not supported/i.test(m.message)) e.unsupported.add(m.message);
    if (m.type !== 'uart') return;
    e.output = true;
    e.tail = (e.tail + m.text).slice(-2000);
    if (this.firmware && e.tail.includes(this.firmware.buildId.slice(0, 12))) e.identified = true;
    e.parts = [...e.tail.matchAll(/ ok=([01]{4})\r/g)].at(-1)?.[1] ?? e.parts;
  }

  #fromEngine(m) {
    this.#observe(m);
    if (m.type === 'state') this.time = m.t;
    if (m.type === 'setting') { this.settings[m.key] = m.value; this.#record(m.t ?? this.time, { [m.key]: m.value }); }
    if (m.type === 'scenario' && this.scenario) { this.scenario = { ...this.scenario, state: 'finished' }; this.#publish(); }
    this.send(m);
  }

  #record(t, set) { if (this.history.length < 5000) this.history.push({ t, set }); }

  #saveSettings() { writeJson(this.files.settings, this.settings); }

  async #load(firmware) {
    await this.engine.load(firmware.elf);
    this.firmware = firmware;
    this.buildFailed = false;
    if (firmware.origin !== 'known-good') writeJson(this.files.firmware, firmware);
    else fs.rmSync(this.files.firmware, { force: true });
    this.#powerCycled();
  }

  #powerCycled() {
    this.#forgetEvidence();
    this.history = [];
    this.initial = { ...this.settings };
    this.scenario = null;
    this.send({ type: 'power-cycle' });
    this.#publish();
  }

  async #run() { await this.engine.run(); this.running = true; this.#publish(); }
  async #pause() { await this.engine.pause(); this.running = false; this.#publish(); }

  control(action) {
    return this.#serial(async () => {
      if (action === 'restart-engine') {
        this.engine.stop();
        await this.#startEngine();
        await this.#load(this.firmware ?? this.knownGood());
        return this.#run();
      }
      this.#requireEngine();
      switch (action) {
        case 'run': return this.#run();
        case 'pause': return this.#pause();
        case 'stop': await this.#pause(); await this.engine.unschedule(); await this.engine.reset('power'); this.#powerCycled(); return undefined;
        case 'reset-mcu': await this.engine.reset('mcu'); this.send({ type: 'mcu-reset', t: this.time }); return undefined;
        case 'reset-power': await this.engine.unschedule(); await this.engine.reset('power'); this.#powerCycled(); return undefined;
        case 'reset-scene': {
          const pose = Object.fromEntries(Object.entries(DEFAULTS).filter(([k]) => /^(pose|velocity)\./.test(k)));
          await this.engine.reset('scene');
          Object.assign(this.settings, pose);
          this.#record(this.time, pose);
          this.#saveSettings();
          this.send({ type: 'settings', values: pose });
          return undefined;
        }
        case 'defaults': {
          await this.engine.unschedule();
          await this.engine.set(DEFAULTS);
          this.settings = { ...DEFAULTS };
          this.#saveSettings();
          await this.engine.reset('power');
          this.send({ type: 'settings', values: DEFAULTS });
          this.#powerCycled();
          return this.#run();
        }
        case 'known-good':
          await this.engine.unschedule();
          await this.#load(this.knownGood());
          return this.#run();
        default: throw new HttpError(400, `Unknown action: ${action}`);
      }
    });
  }

  #requireEngine() { if (this.engineState !== 'ready') throw new HttpError(503, 'The emulator is not running'); }

  async change(values) {
    let clean;
    try { clean = validate(values); } catch (e) { throw new HttpError(400, e.message); }
    this.#requireEngine();
    await this.engine.set(clean);
    Object.assign(this.settings, clean);
    this.#record(this.time, clean);
    this.#saveSettings();
    this.send({ type: 'settings', values: clean });
  }

  /** Compiles the project. Only a successful, brand-new ELF is ever started. */
  build({ run = true } = {}) {
    if (this.deploying) throw new HttpError(409, 'Wait until the board has been programmed');
    if (this.building) throw new HttpError(409, 'A build is already running');
    this.building = true;
    return this.#serial(async () => {
      try {
        if (run && this.engineState === 'ready' && this.running) await this.#pause();
        this.#publish();
        this.send({ type: 'build-start' });
        const line = (text) => this.send({ type: 'build-line', text });
        try {
          for (const p of checkManifest(this.project.read('hardware.yaml'))) line(`hardware.yaml: warning: ${p}`);
        } catch { line('hardware.yaml: warning: the manifest is missing'); }
        const sourceHash = this.project.hash();
        const r = await this.builder.build(this.project.dir, line);
        this.buildFailed = !r.ok;
        if (r.ok) {
          const dir = path.join(this.workspace, 'artifacts', r.buildId.slice(0, 12));
          fs.mkdirSync(dir, { recursive: true });
          for (const kind of ['elf', 'bin']) { fs.copyFileSync(r[kind], path.join(dir, `flight_computer.${kind}`)); r[kind] = path.join(dir, `flight_computer.${kind}`); }
          line(`Built ${r.buildId.slice(0, 12)}, SHA-256 ${r.sha256}`);
        } else {
          line(r.cancelled ? 'Build cancelled. Nothing was started.' : `Build failed with exit code ${r.exitCode}. Nothing was started.`);
        }
        this.send({ type: 'build-end', ok: r.ok, exitCode: r.exitCode, cancelled: r.cancelled, diagnostics: r.diagnostics, seconds: r.seconds, buildId: r.buildId });
        if (r.ok && run) {
          this.#requireEngine();
          const { elf, bin, sha256: hash, binSha256, flags } = r;
          await this.engine.unschedule();
          await this.#load({ elf, bin, buildId: r.buildId, sha256: hash, binSha256, flags, sourceHash, builtAt: new Date().toISOString(), origin: 'project' });
          await this.#run();
        }
        return r;
      } finally {
        this.building = false;
        this.#publish();
      }
    });
  }

  deployment() { return describe(this); }

  async deploy(drive) {
    if (this.deploying) throw new HttpError(409, 'Already copying to the board');
    this.deploying = true;
    try { return await deploy(this, drive, (text) => this.send({ type: 'deploy', text })); } finally { this.deploying = false; }
  }

  cancelBuild() { this.builder.cancel(); }

  runScenario(id) {
    const s = this.scenarios().find((x) => x.id === id);
    if (!s) throw new HttpError(404, 'No such scenario');
    return this.#serial(async () => {
      this.#requireEngine();
      const start = { ...DEFAULTS, ...s.settings };
      await this.engine.pause();
      await this.engine.unschedule();
      await this.engine.set(start);
      await this.engine.reset('power');
      this.settings = { ...start };
      this.#saveSettings();
      this.send({ type: 'settings', values: start });
      this.#powerCycled();
      for (const step of s.steps) await this.engine.schedule(step.t, step.set);
      this.scenario = { id: s.id, name: s.name, duration: s.duration, state: s.steps.length ? 'running' : 'finished' };
      await this.#run();
    });
  }

  /** Saves everything changed since the last power-on, with its simulated time. */
  saveScenario(name) {
    if (typeof name !== 'string' || !name.trim() || name.length > 60) throw new HttpError(400, 'Give the scenario a name of 1 to 60 characters');
    const settings = Object.fromEntries(Object.entries(this.initial).filter(([k, v]) => v !== DEFAULTS[k]));
    const s = { id: `saved-${Date.now()}`, name: name.trim(), description: `${this.history.length} recorded changes`, duration: Math.ceil(this.time), settings, steps: structuredClone(this.history) };
    this.saved.push(s);
    writeJson(this.files.scenarios, this.saved);
    this.send({ type: 'scenarios', list: this.scenarios() });
    return s;
  }

  deleteScenario(id) {
    if (!this.saved.some((s) => s.id === id)) throw new HttpError(404, 'Only saved scenarios can be deleted');
    this.saved = this.saved.filter((s) => s.id !== id);
    writeJson(this.files.scenarios, this.saved);
    this.send({ type: 'scenarios', list: this.scenarios() });
  }

  restoreStarter() {
    return this.#serial(async () => {
      const backup = this.project.restoreStarter();
      this.#publish();
      return backup;
    });
  }

  /** Holds the simulation still while the card image is read, so firmware cannot write meanwhile. */
  #withCard(work) {
    return this.#serial(async () => {
      const resume = this.running && this.engineState === 'ready';
      if (resume) await this.engine.pause();
      try { return work(); } finally { if (resume) await this.engine.run(); }
    });
  }
  sdFiles() { return this.#withCard(() => listFiles(this.sdImage)); }
  async sdFile(name) {
    const data = await this.#withCard(() => readFile(this.sdImage, name));
    if (!data) throw new HttpError(404, `No such file on the card: ${name}`);
    return data;
  }
  sdFormat() {
    return this.#serial(async () => {
      this.#requireEngine();
      await this.engine.pause();
      formatCard(this.sdImage);          // same file, so the emulated card sees the new contents
      await this.engine.unschedule();
      await this.engine.reset('power');  // firmware must mount the new filesystem
      this.#powerCycled();
      if (this.running) await this.engine.run();
    });
  }

  touched() { this.#publish(); }

  async stop() { this.builder.cancel(); this.engine?.stop(); }
}
export { BY_KEY, buildId };
