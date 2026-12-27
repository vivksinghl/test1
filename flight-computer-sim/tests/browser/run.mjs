// Runs the browser tests in two halves at once. Each half has its own server, emulator and workspace.
import { spawn } from 'node:child_process';
const run = (n) => new Promise((resolve) => {
  spawn('npx', ['playwright', 'test', '--config', 'tests/browser/playwright.config.js', `--shard=${n}/2`, ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, FCS_TEST_PORT: String(4790 + n) } }).on('exit', resolve);
});
const codes = await Promise.all([run(1), run(2)]);
process.exit(codes.some((c) => c !== 0) ? 1 : 0);
