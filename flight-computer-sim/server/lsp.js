// Connects the editor to clangd: one JSON message per WebSocket frame.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tools } from './paths.js';

export const clangdAvailable = () => fs.existsSync(tools().clangd);

export function attachClangd(ws, { projectDir, buildDir }) {
  ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'lab/root', params: { root: projectDir } }));
  const t = tools();
  const child = spawn(t.clangd, [
    `--compile-commands-dir=${buildDir}`, `--query-driver=${path.join(t.gcc, 'arm-none-eabi-*')}`,
    '--background-index=false', '--clang-tidy=false', '--header-insertion=never', '--log=error', '-j=2', '--pch-storage=memory',
  ], { cwd: projectDir, stdio: ['pipe', 'pipe', 'ignore'] });
  let buffer = Buffer.alloc(0);
  child.stdout.on('data', (d) => {
    buffer = Buffer.concat([buffer, d]);
    for (;;) {
      const end = buffer.indexOf('\r\n\r\n');
      if (end < 0) return;
      const length = +/Content-Length: (\d+)/i.exec(buffer.toString('latin1', 0, end))[1];
      if (buffer.length < end + 4 + length) return;
      ws.send(buffer.toString('utf8', end + 4, end + 4 + length));
      buffer = buffer.subarray(end + 4 + length);
    }
  });
  child.stdin.on('error', () => {});
  child.on('error', () => ws.close());
  child.on('exit', () => ws.close());
  ws.on('message', (m) => { child.stdin.write(`Content-Length: ${m.length}\r\n\r\n`); child.stdin.write(m); });
  ws.on('close', () => child.kill());
}
