// The user's firmware project: a private copy of the starter in the workspace.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { STARTER } from './paths.js';

const SKIP = new Set(['build', '.cache', '.DS_Store', '.git']);
const MAX_FILE = 2 * 1024 * 1024;

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export class Project {
  constructor(workspace) {
    this.dir = path.join(workspace, 'project');
    this.backups = path.join(workspace, 'backups');
    if (!fs.existsSync(this.dir)) this.#copyStarter();
  }

  #copyStarter() {
    fs.cpSync(STARTER, this.dir, { recursive: true, filter: (p) => !SKIP.has(path.basename(p)) });
  }

  /** Resolves a project-relative path and refuses anything outside the project. */
  resolve(relative) {
    if (typeof relative !== 'string' || !relative || relative.length > 300 || relative.includes('\0') || relative.includes('\\') || path.isAbsolute(relative)) {
      throw new HttpError(400, 'Invalid file path');
    }
    const full = path.resolve(this.dir, relative);
    if (!full.startsWith(this.dir + path.sep)) throw new HttpError(400, 'The path is outside the project');
    // A symlink inside the project must not lead out of it either.
    let existing = full;
    while (!fs.existsSync(existing)) existing = path.dirname(existing);
    const real = fs.realpathSync(existing);
    const root = fs.realpathSync(this.dir);
    if (real !== root && !real.startsWith(root + path.sep)) throw new HttpError(400, 'The path is outside the project');
    return full;
  }

  list() {
    const files = [];
    const walk = (dir, prefix) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (SKIP.has(e.name)) continue;
        if (e.isDirectory()) walk(path.join(dir, e.name), `${prefix}${e.name}/`);
        else if (e.isFile()) files.push(prefix + e.name);
      }
    };
    walk(this.dir, '');
    return files;
  }

  read(relative) {
    const full = this.resolve(relative);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new HttpError(404, `No such file: ${relative}`);
    if (fs.statSync(full).size > MAX_FILE) throw new HttpError(413, 'The file is too large for the editor');
    return fs.readFileSync(full, 'utf8');
  }

  write(relative, text, { create = false } = {}) {
    if (typeof text !== 'string' || text.length > MAX_FILE) throw new HttpError(400, 'Invalid file contents');
    const full = this.resolve(relative);
    if (create && fs.existsSync(full)) throw new HttpError(409, `${relative} already exists`);
    if (fs.existsSync(full) && !fs.statSync(full).isFile()) throw new HttpError(409, `${relative} is a folder`);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const temporary = `${full}.saving`;
    fs.writeFileSync(temporary, text);
    fs.renameSync(temporary, full);      // never leaves a half-written file
  }

  rename(from, to) {
    const a = this.resolve(from);
    const b = this.resolve(to);
    if (!fs.existsSync(a)) throw new HttpError(404, `No such file: ${from}`);
    if (fs.existsSync(b)) throw new HttpError(409, `${to} already exists`);
    fs.mkdirSync(path.dirname(b), { recursive: true });
    fs.renameSync(a, b);
  }

  remove(relative) {
    const full = this.resolve(relative);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new HttpError(404, `No such file: ${relative}`);
    fs.rmSync(full);
  }

  /** Puts the starter code back. The current project is moved to backups/, never deleted. */
  restoreStarter() {
    fs.mkdirSync(this.backups, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backup = path.join(this.backups, `project-${stamp}`);
    fs.renameSync(this.dir, backup);
    this.#copyStarter();
    return path.relative(path.dirname(this.backups), backup);
  }

  /** Identifies the exact contents of every source file. */
  hash(dir = this.dir) { return hashProject(dir); }
}

export function hashProject(dir) {
  const h = crypto.createHash('sha256');
  const walk = (d, prefix) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (SKIP.has(e.name)) continue;
      if (e.isDirectory()) walk(path.join(d, e.name), `${prefix}${e.name}/`);
      else if (e.isFile()) h.update(`${prefix}${e.name}\0`).update(fs.readFileSync(path.join(d, e.name))).update('\0');
    }
  };
  walk(dir, '');
  return h.digest('hex');
}
