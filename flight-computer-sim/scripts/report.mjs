// Runs every suite and writes docs/TEST_REPORT.md from the results. Nothing in the report is typed by hand.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../server/paths.js';

const REQUIREMENTS = [
  ['T01', 'Compiled ELF boots', 'Unique UART marker carrying the ELF\'s own build ID'],
  ['T02', 'BMP280 values reach compiled code', 'Bosch datasheet example gives 25.08 °C and 100653.27 Pa; pressure follows the 1976 standard atmosphere table to 6 Pa'],
  ['T03', 'IMU gravity, tilt and gyro', 'Gravity moves between axes; integrated rate equals the angle turned; rate returns to zero'],
  ['T04', 'Address strap matters', 'Old address NACKs; firmware rebuilt for the new address finds the sensor'],
  ['T05', 'GPS fix and loss', 'Valid checksums and coordinates; loss, recovery, silence and wrong baud rate all visible in firmware'],
  ['T06', 'SD write, read back, export', 'Known CSV matches byte for byte; log rows equal the UART rows'],
  ['T07', 'Servo follows measured PWM', 'Angle follows pulse width at limited speed, within end stops'],
  ['T08', 'Camera is independent of physics', 'Orbiting changes no pose, sensor or servo value'],
  ['T09', 'Editing C++ changes behaviour', 'New ELF hash and a different servo response'],
  ['T10', 'Syntax error blocks launch', 'Nothing runs; the message leads to the source line'],
  ['T11', 'Pause, stop and resets', 'Pause freezes time; each reset touches only what it says'],
  ['T12', 'Disconnected parts are visible', 'Firmware reports the failure and recovers'],
  ['T13', 'Seeded run repeats', 'Identical UART and SD output for the same seed'],
  ['T14', 'Project and settings persist', 'Same files, settings and ELF after a restart'],
  ['T15', 'Scenario save and replay', 'Same settings and same telemetry on two replays'],
  ['T16', 'Deploy to the board', 'A stand-in board receives the simulated file byte for byte; success is claimed only when the board prints that build ID'],
];
const SUITES = [['Unit', 'test:unit', 'tests/unit'], ['Engine', 'test:engine', 'tests/engine'], ['Server', 'test:server', 'tests/server'], ['Browser', 'test:browser', 'tests/browser']];

const run = ([name, script, folder]) => new Promise((resolve) => {
  let out = '';
  const started = Date.now();
  const p = spawn('npm', ['run', '-s', script], { cwd: ROOT, env: { ...process.env, FORCE_COLOR: '0' } });
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
  p.on('exit', (code) => {
    const tests = [];
    for (const l of out.split('\n')) {
      const tap = /^(not ok|ok) \d+ - (.*?)( # SKIP.*)?$/.exec(l);
      const spec = /^[✔✖﹣] (.*?) \([\d.]+ms\)/.exec(l);
      const web = /^\s+([✓✘-])\s+\d+ .*? › (.*?)(?: \([\d.]+m?s\))?$/.exec(l);
      if (tap) tests.push({ name: tap[2], status: tap[3] ? 'not run' : tap[1] === 'ok' ? 'pass' : 'fail' });
      else if (spec) tests.push({ name: spec[1], status: l[0] === '✔' ? 'pass' : l[0] === '✖' ? 'fail' : 'not run' });
      else if (web) tests.push({ name: web[2], status: web[1] === '✓' ? 'pass' : web[1] === '✘' ? 'fail' : 'not run' });
    }
    const unique = [...new Map(tests.map((t) => [t.name, t])).values()];
    resolve({ name, script, folder, code, tests: unique, seconds: Math.round((Date.now() - started) / 1000), out });
  });
});

// Browser tests need the CPU to themselves; the rest share it.
const results = [...await Promise.all(SUITES.slice(0, 3).map(run)), await run(SUITES[3])];
const all = results.flatMap((r) => r.tests.map((t) => ({ ...t, suite: r })));
const matrix = REQUIREMENTS.map(([id, what, expected]) => {
  const mine = all.filter((t) => t.name.startsWith(id));
  const status = !mine.length ? 'not run' : mine.some((t) => t.status === 'fail') ? 'fail' : mine.every((t) => t.status === 'pass') ? 'pass' : 'not run';
  return { id, what, expected, status, actual: `${mine.filter((t) => t.status === 'pass').length} of ${mine.length} checks passed`, where: [...new Set(mine.map((t) => `\`npm run ${t.suite.script}\``))].join(', ') };
});
const passed = matrix.filter((m) => m.status === 'pass').length;
const git = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
const text = `# Test report

Written by \`npm run report\` on ${new Date().toISOString().slice(0, 10)}, on ${os.type()} ${os.arch()} with Node ${process.version}, on top of commit ${git || 'unknown'}.

**${passed} of ${matrix.length} requirements pass** (${Math.round((passed / matrix.length) * 100)}%). Failed, blocked and unrun requirements count against the total. This measures the simulator against datasheets, published tables and itself. No physical board was involved.

## Requirements

| ID | Requirement | Expected | Actual | Status | Command |
|---|---|---|---|---|---|
${matrix.map((m) => `| ${m.id} | ${m.what} | ${m.expected} | ${m.actual} | ${m.status} | ${m.where} |`).join('\n')}

## Every check

${results.map((r) => `### ${r.name}: ${r.tests.filter((t) => t.status === 'pass').length} of ${r.tests.length} passed in ${r.seconds} s\n\nSource: \`${r.folder}\`\n\n${r.tests.map((t) => `- ${t.status}: ${t.name}`).join('\n')}`).join('\n\n')}
`;
fs.writeFileSync(path.join(ROOT, 'docs/TEST_REPORT.md'), text);
for (const r of results) { console.log(`${r.name}: ${r.tests.filter((t) => t.status === 'pass').length}/${r.tests.length}, ${r.seconds} s`); if (r.code !== 0) console.log(r.out.slice(-3000)); }
console.log(`${passed}/${matrix.length} requirements pass`);
process.exit(results.every((r) => r.code === 0) ? 0 : 1);
