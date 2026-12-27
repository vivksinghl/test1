// Compiles a firmware project with the real ARM toolchain.
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { tools } from './paths.js';

const TIMEOUT_MS = 180_000;

/** Reads the GNU build ID that the linker wrote into the ELF. */
export function buildId(elf) {
  const b = fs.readFileSync(elf);
  if (b.readUInt32BE(0) !== 0x7f454c46 || b[4] !== 1) throw new Error('Not a 32-bit ELF file');
  if (b.readUInt16LE(18) !== 40) throw new Error('Not an ARM ELF file');
  const table = b.readUInt32LE(28);
  const size = b.readUInt16LE(42);
  for (let i = 0; i < b.readUInt16LE(44); i++) {
    const o = table + i * size;
    // The note is inside a loadable segment, so scan the segment for the GNU build-id note header.
    if (b.readUInt32LE(o) !== 1 && b.readUInt32LE(o) !== 4) continue;
    const start = b.readUInt32LE(o + 4);
    const at = b.subarray(start, start + b.readUInt32LE(o + 16)).indexOf(Buffer.from([4, 0, 0, 0, 20, 0, 0, 0, 3, 0, 0, 0, 0x47, 0x4e, 0x55, 0]));
    if (at >= 0) return b.toString('hex', start + at + 16, start + at + 36);
  }
  throw new Error('The ELF has no build ID');
}

export const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

export class Builder {
  constructor(buildDir) { this.buildDir = buildDir; this.child = null; }

  /** Resolves to { ok, exitCode, diagnostics, elf?, bin?, ... }. Never throws for compiler errors. */
  async build(sourceDir, onLine, { configureOnly = false } = {}) {
    if (this.child) throw new Error('A build is already running');
    const t = tools();
    const started = Date.now();
    const diagnostics = [];
    this.cancelled = false;
    const env = { ...process.env, PATH: `${t.ninja}${path.delimiter}${process.env.PATH}` };
    const line = (text) => {
      // Compiler messages carry absolute paths. Show and link them relative to the project.
      const shown = text.replaceAll(`${sourceDir}/`, '');
      const m = /^(.+?):(\d+):(?:(\d+):)? (fatal error|error|warning): (.*)$/.exec(shown);
      if (m && !path.isAbsolute(m[1])) {
        diagnostics.push({ file: m[1], line: +m[2], column: +(m[3] ?? 1), severity: m[4] === 'warning' ? 'warning' : 'error', message: m[5] });
      }
      onLine(shown);
    };
    const run = (args) => new Promise((resolve) => {
      const child = spawn(t.cmake, args, { env, cwd: sourceDir, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      this.child = child;
      const timer = setTimeout(() => { line('Build stopped: it took longer than 3 minutes'); this.cancel(); }, TIMEOUT_MS);
      let code = -1;
      let open = 3;
      const done = () => { if (--open === 0) { clearTimeout(timer); this.child = null; resolve(code); } };
      for (const s of [child.stdout, child.stderr]) readline.createInterface({ input: s }).on('line', line).on('close', done);
      child.on('error', (e) => { line(`Cannot start CMake: ${e.message}`); done(); });
      child.on('exit', (c) => { code = c ?? -1; done(); });
    });

    const elf = path.join(this.buildDir, 'flight_computer.elf');
    const bin = path.join(this.buildDir, 'flight_computer.bin');
    fs.mkdirSync(this.buildDir, { recursive: true });
    let exitCode = await run(['-S', sourceDir, '-B', this.buildDir, '-G', 'Ninja', '--no-warn-unused-cli',
      `-DCMAKE_TOOLCHAIN_FILE=${path.join(sourceDir, 'cmake', 'arm-none-eabi.cmake')}`, `-DARM_TOOLCHAIN_BIN=${t.gcc}`]);
    if (configureOnly) return { ok: exitCode === 0 };
    if (exitCode === 0 && !this.cancelled) exitCode = await run(['--build', this.buildDir]);
    if (this.cancelled && exitCode === 0) exitCode = -1;
    const result = { ok: exitCode === 0, exitCode, cancelled: this.cancelled, diagnostics, seconds: (Date.now() - started) / 1000 };
    if (result.ok) {
      if (!fs.existsSync(elf) || !fs.existsSync(bin)) return { ...result, ok: false, exitCode: -1, diagnostics: [...diagnostics, { file: 'CMakeLists.txt', line: 1, column: 1, severity: 'error', message: 'The build did not produce flight_computer.elf' }] };
      Object.assign(result, { elf, bin, buildId: buildId(elf), sha256: sha256(elf), binSha256: sha256(bin), flags: this.flags() });
    }
    return result;
  }

  flags() {
    try {
      const commands = JSON.parse(fs.readFileSync(path.join(this.buildDir, 'compile_commands.json'), 'utf8'));
      const main = commands.find((c) => c.file.endsWith('src/main.cpp')) ?? commands[0];
      return main.command.split(' ').filter((x) => /^-(D|m|O|g|f(?!file)|std|W)/.test(x)).join(' ');
    } catch { return ''; }
  }

  cancel() {
    this.cancelled = true;
    if (this.child) { try { process.kill(-this.child.pid, 'SIGKILL'); } catch { /* already gone */ } }
  }
}
