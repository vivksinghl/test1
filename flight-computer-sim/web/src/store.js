// Client state. Everything about the simulation comes from the backend; nothing is computed here.
import { useSyncExternalStore } from 'react';
import { api } from './api.js';

const listeners = new Set();
let state = {
  loaded: false, connected: false, status: null, settings: {}, schema: [], scenarios: [], files: [], clangd: false,
  selected: 'stm32', inspectorTab: 'environment', consoleTab: 'serial', notice: null,
  build: { lines: [], diagnostics: [], state: 'none' }, diagnostics: [],
  tabs: ['src/main.cpp', 'include/app_config.h'], active: 'include/app_config.h', unsaved: {}, reveal: null, filesVersion: 0,
};

export const get = () => state;
export function set(patch) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  for (const l of listeners) l();
}
export function useStore(selector) {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => selector(state));
}

// High-rate data lives outside React. Views read it once per animation frame.
export const live = { frame: null, serial: [], serialVersion: 0, telemetry: [], bus: [], busCounts: {}, version: 0, partial: '' };
const SERIAL_LIMIT = 2000;

export function notify(text, kind = 'error') { set({ notice: { text, kind, id: Date.now() } }); }
export async function attempt(work) {
  try { return await work(); } catch (e) { notify(e.message); return undefined; }
}

function parseTelemetry(line) {
  if (!line.startsWith('[DATA] ')) return null;
  const d = {};
  for (const p of line.slice(7).split(' ')) { const i = p.indexOf('='); if (i > 0) d[p.slice(0, i)] = p.slice(0, i) === 'ok' ? p.slice(i + 1) : Number(p.slice(i + 1)); }
  return Number.isFinite(d.t) ? d : null;
}

function clearRun() {
  Object.assign(live, { serial: [], telemetry: [], bus: [], busCounts: {}, partial: '' });
  live.serialVersion++; live.version++;
  set({ diagnostics: [] });
}

function receive(m) {
  switch (m.type) {
    case 'state': live.frame = m; live.version++; break;
    case 'uart': {
      const parts = (live.partial + m.text).split('\r\n');
      live.partial = parts.pop();
      for (const line of parts) {
        if (!line) continue;
        live.serial.push({ t: m.t, line });
        const d = parseTelemetry(line);
        if (d) {
          if (live.telemetry.length && d.t < live.telemetry.at(-1).t) live.telemetry = [];      // MCU was reset
          d.shaft = live.frame?.servo?.shaft;            // measured on the bench, not reported by firmware
          live.telemetry.push(d);
          if (live.telemetry.length > 600) live.telemetry.splice(0, 100);
        }
      }
      if (live.serial.length > SERIAL_LIMIT) live.serial.splice(0, live.serial.length - SERIAL_LIMIT);
      live.serialVersion++;
      break;
    }
    case 'bus':
      live.bus.push(...m.items);
      if (live.bus.length > 400) live.bus.splice(0, live.bus.length - 400);
      live.busCounts = m.counts;
      break;
    case 'status': set({ status: m }); break;
    case 'settings': set((s) => ({ settings: { ...s.settings, ...m.values } })); break;
    case 'setting': set((s) => ({ settings: { ...s.settings, [m.key]: m.value } })); break;
    case 'deploy': set({ deployStep: m.text }); break;
    case 'scenarios': set({ scenarios: m.list }); break;
    case 'diagnostic': set((s) => ({ diagnostics: [...s.diagnostics, m].slice(-100) })); break;
    case 'power-cycle': clearRun(); break;
    case 'build-start': set({ build: { lines: [], diagnostics: [], state: 'running' }, consoleTab: 'build' }); break;
    case 'build-line': set((s) => ({ build: { ...s.build, lines: [...s.build.lines, m.text].slice(-2000) } })); break;
    case 'build-end':
      set((s) => ({ build: { ...s.build, state: m.ok ? 'ok' : 'failed', diagnostics: m.diagnostics }, consoleTab: m.ok ? 'serial' : 'build' }));
      if (!m.ok) { const e = m.diagnostics.find((d) => d.severity === 'error'); if (e) openFile(e.file, e.line, e.column); }
      break;
  }
}

async function bootstrap() {
  const b = await api('GET', '/bootstrap');
  set((s) => {
    const tabs = s.tabs.filter((t) => b.files.includes(t));
    return { loaded: true, status: b.status, settings: b.settings, schema: b.schema, scenarios: b.scenarios, files: b.files, clangd: b.clangd,
      tabs, active: tabs.includes(s.active) ? s.active : tabs[0] ?? null };
  });
}

let retry = 500;
export function connect() {
  const ws = new WebSocket(`ws://${location.host}/ws`);
  window.labSocket = ws;
  ws.onopen = async () => {
    retry = 500;
    try { await bootstrap(); set({ connected: true }); } catch { ws.close(); }
  };
  ws.onmessage = (e) => receive(JSON.parse(e.data));
  ws.onclose = () => { set({ connected: false }); setTimeout(connect, retry); retry = Math.min(retry * 1.6, 5000); };
}

export function openFile(path, line, column = 1) {
  if (!state.files.includes(path)) return;
  set((s) => ({ tabs: s.tabs.includes(path) ? s.tabs : [...s.tabs, path], active: path, reveal: line ? { path, line, column, id: Date.now() } : null, mobile: 'code' }));
}
export const refreshFiles = async () => set({ files: await api('GET', '/files') });

// Settings go out at most every 60 ms while dragging, newest value wins.
let pending = null;
let sending = false;
export function change(values) {
  pending = { ...pending, ...values };
  set((s) => ({ settings: { ...s.settings, ...values } }));
  if (!sending) flush();
}
async function flush() {
  sending = true;
  while (pending) {
    const values = pending;
    pending = null;
    try { await api('PUT', '/settings', values); } catch (e) { notify(e.message); await bootstrap().catch(() => {}); }
    await new Promise((r) => setTimeout(r, 60));
  }
  sending = false;
}
export const control = (action) => attempt(() => api('POST', '/control', { action }));
