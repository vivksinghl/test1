// Rebuilds prebuilt/ from firmware/. Run after changing the starter firmware.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Builder } from '../server/builder.js';
import { PREBUILT, STARTER } from '../server/paths.js';
import { hashProject } from '../server/project.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fcs-'));
const r = await new Builder(dir).build(STARTER, (l) => console.log(l));
if (!r.ok) process.exit(1);
fs.mkdirSync(PREBUILT, { recursive: true });
fs.copyFileSync(r.elf, path.join(PREBUILT, 'flight_computer.elf'));
fs.copyFileSync(r.bin, path.join(PREBUILT, 'flight_computer.bin'));
const info = { buildId: r.buildId, sha256: r.sha256, binSha256: r.binSha256, sourceHash: hashProject(STARTER), compiler: 'xPack GNU Arm Embedded GCC 14.2.1-1.1', flags: r.flags };
fs.writeFileSync(path.join(PREBUILT, 'build.json'), `${JSON.stringify(info, null, 2)}\n`);
fs.rmSync(dir, { recursive: true });
console.log(info);
