// Local backend: HTTP API, WebSocket stream and the built web app. Listens on 127.0.0.1 only.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { Lab } from './lab.js';
import { attachClangd, clangdAvailable } from './lsp.js';
import { ROOT, missingTools } from './paths.js';
import { HttpError } from './project.js';
import { SETTINGS } from './settings.js';

const WEB = path.join(ROOT, 'web', 'dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.json': 'application/json', '.map': 'application/json' };

async function body(req) {
  const parts = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 4 * 1024 * 1024) throw new HttpError(413, 'Request too large');
    parts.push(c);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON'); }
}

export async function serve({ port = 4760, workspace = path.join(ROOT, 'workspace'), fast = false } = {}) {
  const missing = missingTools();
  if (missing.length) throw new Error(`Missing tools: ${missing.join(', ')}. Run ./start.sh, which installs them.`);
  const lab = new Lab(path.resolve(workspace), { fast });

  // Only pages served from this address may talk to the API: blocks other websites and DNS rebinding.
  const trusted = (req) => {
    const hosts = [`127.0.0.1:${server.address().port}`, `localhost:${server.address().port}`];
    if (!hosts.includes(req.headers.host)) return false;
    return !req.headers.origin || hosts.some((h) => req.headers.origin === `http://${h}`);
  };

  const download = (res, name, data) => {
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': data.length, 'content-disposition': `attachment; filename="${name.replace(/[^\w.-]/g, '_')}"` });
    res.end(data);
  };

  async function api(req, res, url) {
    const route = `${req.method} ${url.pathname.slice(4)}`;
    const q = url.searchParams;
    switch (route) {
      case 'GET /health': return { ok: lab.engineState === 'ready', engine: lab.engineState, running: lab.running, t: lab.time, error: lab.engineError };
      case 'GET /bootstrap': return { v: 1, status: lab.status(), settings: lab.settings, schema: SETTINGS, scenarios: lab.scenarios(), files: lab.project.list(), clangd: clangdAvailable() };
      case 'GET /files': return lab.project.list();
      case 'GET /file': return { path: q.get('path'), text: lab.project.read(q.get('path')) };
      case 'PUT /file': { const b = await body(req); lab.project.write(b.path, b.text, { create: !!b.create }); lab.touched(); return {}; }
      case 'POST /file/rename': { const b = await body(req); lab.project.rename(b.from, b.to); lab.touched(); return {}; }
      case 'DELETE /file': lab.project.remove(q.get('path')); lab.touched(); return {};
      case 'POST /restore-starter': return { backup: await lab.restoreStarter() };
      case 'POST /build': { const { ok, exitCode, diagnostics, buildId, sha256 } = await lab.build(await body(req)); return { ok, exitCode, diagnostics, buildId, sha256 }; }
      case 'POST /build/cancel': lab.cancelBuild(); return {};
      case 'POST /control': await lab.control((await body(req)).action); return lab.status();
      case 'PUT /settings': await lab.change(await body(req)); return {};
      case 'GET /scenarios': return lab.scenarios();
      case 'POST /scenario/run': await lab.runScenario((await body(req)).id); return {};
      case 'POST /scenario/save': return lab.saveScenario((await body(req)).name);
      case 'DELETE /scenario': lab.deleteScenario(q.get('id')); return {};
      case 'GET /sd': return lab.sdFiles();
      case 'GET /sd/file': { const name = q.get('name') ?? ''; return download(res, name, await lab.sdFile(name)); }
      case 'POST /sd/format': await lab.sdFormat(); return {};
      case 'GET /deploy': return lab.deployment();
      case 'POST /deploy': return lab.deploy((await body(req)).drive);
      case 'GET /firmware/elf':
      case 'GET /firmware/bin': {
        if (!lab.firmware) throw new HttpError(404, 'No firmware has been built');
        const kind = route.slice(-3);
        return download(res, `flight_computer-${lab.firmware.buildId.slice(0, 12)}.${kind}`, fs.readFileSync(lab.firmware[kind]));
      }
      default: throw new HttpError(404, 'Not found');
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      res.setHeader('x-content-type-options', 'nosniff');
      if (!trusted(req)) throw new HttpError(403, 'Requests must come from this computer');
      if (url.pathname.startsWith('/api/')) {
        const result = await api(req, res, url);
        if (!res.headersSent) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(result ?? {})); }
        return;
      }
      const file = path.join(WEB, path.normalize(url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
      if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new HttpError(404, 'Not found');
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': file.includes(`${path.sep}assets${path.sep}`) ? 'max-age=31536000, immutable' : 'no-cache' });
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      if (!res.headersSent) res.writeHead(e.status ?? 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
  });

  const stream = new WebSocketServer({ noServer: true });
  const language = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
  server.on('upgrade', (req, socket, head) => {
    const target = trusted(req) && { '/ws': stream, '/lsp': clangdAvailable() ? language : null }[req.url];
    if (!target) { socket.destroy(); return; }
    target.handleUpgrade(req, socket, head, (ws) => target.emit('connection', ws));
  });
  stream.on('connection', (ws) => ws.send(JSON.stringify({ v: 1, ...lab.status() })));
  language.on('connection', async (ws) => {
    await lab.prepareEditor().catch(() => {});
    if (ws.readyState === 1) attachClangd(ws, { projectDir: lab.project.dir, buildDir: path.join(lab.workspace, 'build') });
  });
  lab.on('message', (m) => {
    const text = JSON.stringify(m);
    for (const ws of stream.clients) {
      // A slow browser skips pose frames instead of falling behind.
      if (ws.readyState === 1 && (m.type !== 'state' || ws.bufferedAmount < 256 * 1024)) ws.send(text);
    }
  });

  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const ready = lab.start();
  ready.catch(() => {});
  const close = async () => { await lab.stop(); for (const s of [stream, language]) for (const c of s.clients) c.terminate(); server.closeAllConnections(); await new Promise((r) => server.close(r)); };
  return { server, lab, ready, close, url: `http://127.0.0.1:${server.address().port}` };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url).pathname)) {
  const port = Number(process.env.PORT ?? 4760);
  try {
    const app = await serve({ port, workspace: process.env.FCS_WORKSPACE });
    console.log(`Flight Computer Lab: ${app.url}   (Ctrl+C stops it)`);
    const stop = () => app.close().finally(() => process.exit(0));
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    if (!process.argv.includes('--no-open')) {
      const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
      spawn(opener, [app.url], { stdio: 'ignore' }).on('error', () => {});
    }
    app.ready.then(() => console.log('Emulator ready, firmware running.'), (e) => console.error(`Emulator failed to start.\n${e.message}`));
  } catch (e) {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Close the other copy, or run: PORT=${port + 1} ./start.sh` : e.message);
    process.exit(1);
  }
}
