import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TOOLS = process.env.FCS_TOOLS ? path.resolve(process.env.FCS_TOOLS) : path.join(ROOT, '.tools');
export const STARTER = path.join(ROOT, 'firmware');
export const PREBUILT = path.join(ROOT, 'prebuilt');

const first = (...candidates) => candidates.find((p) => fs.existsSync(p)) ?? candidates[0];

/** Locations of the tools that scripts/install.mjs downloads. */
export const tools = () => ({
  renode: first(path.join(TOOLS, 'renode', 'renode'), path.join(TOOLS, 'renode', 'Renode.app', 'Contents', 'MacOS', 'renode')),
  gcc: path.join(TOOLS, 'gcc', 'bin'),
  cmake: path.join(TOOLS, 'cmake', 'bin', 'cmake'),
  ninja: path.join(TOOLS, 'ninja', 'bin'),
  clangd: path.join(TOOLS, 'clangd', 'bin', 'clangd'),
});

export function missingTools() {
  const t = tools();
  const need = { Renode: t.renode, 'ARM GCC': path.join(t.gcc, 'arm-none-eabi-gcc'), CMake: t.cmake, Ninja: path.join(t.ninja, 'ninja') };
  return Object.entries(need).filter(([, p]) => !fs.existsSync(p)).map(([name]) => name);
}
