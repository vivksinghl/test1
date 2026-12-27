// Downloads the pinned toolchain into .tools/. Safe to run again: finished tools are skipped.
// Needs only Node, curl and tar, which macOS and Linux already have.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { TOOLS } from '../server/paths.js';

const GH = 'https://github.com';
const XPACK = `${GH}/xpack-dev-tools`;
const PLATFORM = `${process.platform}-${process.arch}`;
const TABLE = {
  'darwin-arm64': {
    renode: [`${GH}/renode/renode/releases/download/v1.16.1/renode-1.16.1-dotnet.osx-arm64-portable.dmg`, '99b8ae5897b8926ef179868d39a504fe5296555dc9c9b973718ddf3ab09175d9'],
    gcc: [`${XPACK}/arm-none-eabi-gcc-xpack/releases/download/v14.2.1-1.1/xpack-arm-none-eabi-gcc-14.2.1-1.1-darwin-arm64.tar.gz`, 'f52ea3760c53b25d726a7345be60a210736293db85f92daa39d1d22d34e2c995'],
    cmake: [`${XPACK}/cmake-xpack/releases/download/v3.31.9-1/xpack-cmake-3.31.9-1-darwin-arm64.tar.gz`, 'c9881cde73aeb457cfafc6baac483e90b5e152a38256ebd812e3373b4009e9fa'],
    ninja: [`${XPACK}/ninja-build-xpack/releases/download/v1.13.1-1/xpack-ninja-build-1.13.1-1-darwin-arm64.tar.gz`, '9a84d173c87d2666a4410fdfdd99e2ef8ea349ab036b27f9c691ce8b9273cdb8'],
    clangd: [`${GH}/clangd/clangd/releases/download/21.1.8/clangd-mac-21.1.8.zip`, 'b435e8eff9bb8db59d6f0f874b3a6b1cfaaa94980e08e38f0fa015dde185d36d'],
  },
  'linux-x64': {
    renode: [`${GH}/renode/renode/releases/download/v1.16.1/renode-1.16.1.linux-portable-dotnet.tar.gz`, '00e113cdbd0f5354cf2f64bbe3f5a070d8958409542fca66e45ac97d982938c0'],
    gcc: [`${XPACK}/arm-none-eabi-gcc-xpack/releases/download/v14.2.1-1.1/xpack-arm-none-eabi-gcc-14.2.1-1.1-linux-x64.tar.gz`, 'ed8c7d207a85d00da22b90cf80ab3b0b2c7600509afadf6b7149644e9d4790a6'],
    cmake: [`${XPACK}/cmake-xpack/releases/download/v3.31.9-1/xpack-cmake-3.31.9-1-linux-x64.tar.gz`, '76870fcbef9c618bff4d61b4b4dfffd8780aef7ea46a8478b2c81936c14106b6'],
    ninja: [`${XPACK}/ninja-build-xpack/releases/download/v1.13.1-1/xpack-ninja-build-1.13.1-1-linux-x64.tar.gz`, 'e48e5ff6e3db4844670b74a7adc1270d8bc1dc661e2a36a134daa199a9b07c10'],
    clangd: [`${GH}/clangd/clangd/releases/download/21.1.8/clangd-linux-21.1.8.zip`, 'e0b214a59906dfceef33406873c4379fb8e768fb4345d8afa7f307bd2ec899de'],
  },
};
const OPTIONAL = new Set(['clangd']);      // only adds completion and live diagnostics

function run(command, args, options = {}) {
  const r = spawnSync(command, args, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', ...options });
  if (r.error || r.status !== 0) throw new Error(`${command} failed: ${r.error?.message ?? `exit code ${r.status}`}`);
  return r.stdout;
}

const digest = (file) => {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const b = Buffer.alloc(4 << 20);
  for (let n; (n = fs.readSync(fd, b)) > 0; ) h.update(b.subarray(0, n));
  fs.closeSync(fd);
  return h.digest('hex');
};

function unpack(archive, into) {
  if (archive.endsWith('.tar.gz')) run('tar', ['xzf', archive, '-C', into, '--strip-components=1']);
  else if (archive.endsWith('.zip')) {
    const inner = `${into}.zip`;
    fs.mkdirSync(inner, { recursive: true });
    run('unzip', ['-q', archive, '-d', inner]);
    fs.rmSync(into, { recursive: true });
    fs.renameSync(path.join(inner, fs.readdirSync(inner)[0]), into);
    fs.rmSync(inner, { recursive: true });
  } else {
    const mount = fs.mkdtempSync(path.join(TOOLS, 'mount-'));
    run('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, archive]);
    try { run('cp', ['-R', path.join(mount, 'Renode.app'), into]); } finally { run('hdiutil', ['detach', mount]); fs.rmdirSync(mount); }
  }
}

const set = TABLE[PLATFORM];
if (!set) {
  console.error(`No pinned tools for ${PLATFORM}. Supported: ${Object.keys(TABLE).join(', ')}. On Windows, use WSL2 with Ubuntu.`);
  process.exit(1);
}
fs.mkdirSync(TOOLS, { recursive: true });
for (const [name, [url, sha]] of Object.entries(set)) {
  const target = path.join(TOOLS, name);
  const stamp = path.join(TOOLS, `${name}.sha256`);
  if (fs.existsSync(target) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === sha) continue;
  const archive = path.join(TOOLS, path.basename(url));
  try {
    console.log(`Installing ${name} (${path.basename(url)})`);
    if (!fs.existsSync(archive) || digest(archive) !== sha) run('curl', ['-fL', '--retry', '3', '--progress-bar', '-o', archive, url]);
    if (digest(archive) !== sha) { fs.rmSync(archive); throw new Error(`Checksum mismatch for ${path.basename(url)}. The download was deleted.`); }
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target);
    unpack(archive, target);
    fs.writeFileSync(stamp, sha);
    fs.rmSync(archive);
  } catch (e) {
    if (!OPTIONAL.has(name)) { console.error(e.message); process.exit(1); }
    fs.rmSync(target, { recursive: true, force: true });
    console.warn(`Skipped ${name}: ${e.message}. Everything works without it except code completion.`);
  }
}
console.log('Tools are ready.');
