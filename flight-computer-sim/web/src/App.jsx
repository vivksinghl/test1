import { useEffect, useRef, useState } from 'react';
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';
import { api, download } from './api.js';
import Console from './Console.jsx';
import Deploy from './Deploy.jsx';
import Editor, { forget, saveAll } from './Editor.jsx';
import Explorer from './Explorer.jsx';
import Inspector, { useTick } from './Inspector.jsx';
import { attempt, change, control, get, live, notify, openFile, refreshFiles, set, useStore } from './store.js';
import Viewport from './Viewport.jsx';

async function build() {
  if (get().status?.building) return;
  await attempt(async () => { await saveAll(); await api('POST', '/build', {}); });
}

function Menu({ label, items, disabled }) {
  const ref = useRef(null);
  useEffect(() => {
    const close = (e) => { if (!ref.current?.contains(e.target) || e.key === 'Escape') ref.current?.removeAttribute('open'); };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', (e) => e.key === 'Escape' && close(e));
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  return (
    <details className="menu" ref={ref}>
      <summary>{label}</summary>
      <div>{items.map(([title, hint, act]) => <button key={title} disabled={disabled} onClick={() => { ref.current.removeAttribute('open'); act(); }}><strong>{title}</strong><span>{hint}</span></button>)}</div>
    </details>
  );
}

function Clock() { useTick(100); return <span className="clock" title="Simulated time since power-on">{(live.frame?.t ?? 0).toFixed(1)} s</span>; }

const restore = () => window.confirm('Put the starter code back? Your current files are kept in a backup folder.') && attempt(async () => {
  const { backup } = await api('POST', '/restore-starter');
  forget();
  await refreshFiles();
  set({ tabs: ['src/main.cpp', 'include/app_config.h'], active: 'include/app_config.h' });
  notify(`Starter code restored. Your files are in workspace/${backup}.`, 'ok');
});

function statusText(s, unsaved) {
  if (!s) return ['Connecting', ''];
  if (s.engine === 'failed') return ['Emulator stopped', 'bad'];
  if (s.engine !== 'ready') return ['Emulator starting', ''];
  if (s.building) return ['Building', ''];
  if (s.buildFailed) return ['Build failed, nothing running', 'bad'];
  const state = s.running ? 'Running' : 'Paused';
  if (unsaved || s.dirty) return [`${state}, code changed since this build`, 'warn'];
  return [state, s.running ? 'good' : ''];
}

function TopBar() {
  const status = useStore((s) => s.status);
  const unsaved = useStore((s) => Object.values(s.unsaved).some(Boolean));
  const connected = useStore((s) => s.connected);
  const ready = connected && status?.engine === 'ready';
  const [text, tone] = statusText(status, unsaved);
  const fw = status?.firmware;
  return (
    <header className="topbar">
      <h1>Flight Computer Lab</h1>
      {status?.building
        ? <button className="primary" onClick={() => attempt(() => api('POST', '/build/cancel'))}>Stop build</button>
        : <button className="primary" disabled={!ready} onClick={build} title="Ctrl or ⌘ + Enter in the editor">Build & Run</button>}
      <div className="segmented">
        <button disabled={!ready || status.running || status.buildFailed || status.building} onClick={() => control('run')}>Run</button>
        <button disabled={!ready || !status.running} onClick={() => control('pause')}>Pause</button>
        <button disabled={!ready || status.building} onClick={() => control('stop')} title="Switch the power off and go back to 0 s">Stop</button>
      </div>
      <Menu label="Reset" disabled={!ready || status?.building} items={[
        ['Reset board', 'Restarts the firmware. Time, pose and sensors carry on.', () => control('reset-mcu')],
        ['Power cycle', 'Everything starts again at 0 s.', () => control('reset-power')],
        ['Default settings', 'Level, sea level, no faults, then a power cycle.', () => control('defaults')],
        ['Known-good firmware', 'Runs the supplied build. Your code is not changed.', () => control('known-good')],
        ['Starter code', 'Puts the original files back and keeps a backup of yours.', restore],
      ]} />
      <button disabled={!connected} onClick={() => set({ deployOpen: true })}>Deploy</button>
      <Menu label="Export" disabled={!fw} items={[['ELF', 'For a debugger or STM32CubeProgrammer', () => download('/firmware/elf')], ['BIN', 'To copy onto the NUCLEO drive', () => download('/firmware/bin')]]} />
      <span className="spacer" />
      <span className={`state ${tone}`} role="status">{connected ? text : 'Disconnected'}</span>
      <Clock />
      {fw && <span className="build-id" title={`Build ID ${fw.buildId}\nSHA-256 ${fw.sha256}`}>{fw.origin === 'known-good' ? 'Known-good' : 'Your build'} {fw.buildId.slice(0, 7)}</span>}
    </header>
  );
}

const STEPS = [
  ['Tilt the bench', 'The servo turns the other way, so its pointer stays level.', 'Tilt 25°', () => change({ 'pose.pitch': 25 })],
  ['Climb', 'Pressure falls and the firmware works out the altitude from it.', 'Go to 50 m', () => { change({ 'pose.pitch': 0, 'pose.z': 50 }); set({ consoleTab: 'telemetry' }); }],
  ['Move a jumper', 'The MPU6050 changes address, the firmware loses it, and holds the servo at neutral. Set it back to Low afterwards.', 'Show the AD0 strap', () => set({ selected: 'mpu6050', inspectorTab: 'hardware', mobile: 'inspector' })],
  ['Change the code', 'Set SERVO_GAIN to 2.0f and press Build & Run.', 'Open app_config.h', () => openFile('include/app_config.h', 6)],
  ['See the difference', 'The servo now turns twice as far as the bench.', 'Tilt 25°', () => change({ 'pose.pitch': 25 })],
];
function QuickStart() {
  const [step, setStep] = useState(() => Number(localStorage.getItem('fcs.quickstart') ?? 0));
  const go = (n) => { localStorage.setItem('fcs.quickstart', n); setStep(n); };
  if (step >= STEPS.length) return null;
  const [title, text, action, act] = STEPS[step];
  return (
    <div className="quickstart" role="region" aria-label="Quick start">
      <span className="count-of">{step + 1} of {STEPS.length}</span><p><strong>{title}.</strong> {text}</p>
      <button onClick={act}>{action}</button><button className="quiet" onClick={() => go(step + 1)}>{step + 1 === STEPS.length ? 'Done' : 'Next'}</button>
      <button className="close" aria-label="Close quick start" onClick={() => go(STEPS.length)}>×</button>
    </div>
  );
}

function Problems() {
  const loaded = useStore((s) => s.loaded);
  const connected = useStore((s) => s.connected);
  const status = useStore((s) => s.status);
  if (loaded && !connected) return <div className="banner bad" role="alert">The lab server stopped responding. What you see is the last state it sent. Trying to reconnect. If this stays, run ./start.sh again.</div>;
  if (status?.engine === 'failed') return <div className="banner bad" role="alert">The emulator stopped: {status.engineError} <button onClick={() => control('restart-engine')}>Restart emulator</button></div>;
  return null;
}

function Notice() {
  const notice = useStore((s) => s.notice);
  useEffect(() => { if (!notice) return undefined; const id = setTimeout(() => set({ notice: null }), 7000); return () => clearTimeout(id); }, [notice]);
  return <div aria-live="polite">{notice && <div className={`notice ${notice.kind}`}><span>{notice.text}</span><button className="close" aria-label="Dismiss" onClick={() => set({ notice: null })}>×</button></div>}</div>;
}

const useSmall = () => {
  const q = '(max-width: 1023px)';
  const [small, setSmall] = useState(() => matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q); const f = () => setSmall(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  return small;
};

function Desktop() {
  const main = useDefaultLayout({ id: 'fcs.main', storage: localStorage });
  const rows = useDefaultLayout({ id: 'fcs.rows', storage: localStorage });
  return (
    <Group className="workspace" orientation="vertical" defaultLayout={rows.defaultLayout} onLayoutChanged={rows.onLayoutChanged}>
      <Panel id="top" defaultSize="70" minSize="30">
        <Group orientation="horizontal" defaultLayout={main.defaultLayout} onLayoutChanged={main.onLayoutChanged}>
          <Panel id="files" defaultSize="12" minSize={130}><Explorer /></Panel><Separator className="sep v" />
          <Panel id="code" defaultSize="31" minSize={240}><Editor onBuild={build} /></Panel><Separator className="sep v" />
          <Panel id="bench" defaultSize="35" minSize={280}><Viewport /></Panel><Separator className="sep v" />
          <Panel id="inspector" defaultSize="22" minSize={250}><Inspector /></Panel>
        </Group>
      </Panel>
      <Separator className="sep h" />
      <Panel id="console" defaultSize="30" minSize={110}><Console /></Panel>
    </Group>
  );
}

const VIEWS = [['bench', 'Bench'], ['code', 'Code'], ['inspector', 'Inspector'], ['console', 'Console']];
function Small() {
  const view = useStore((s) => s.mobile ?? 'bench');
  return (
    <>
      <div className="tabs views" role="tablist" aria-label="View">{VIEWS.map(([id, label]) => <button key={id} role="tab" aria-selected={view === id} onClick={() => set({ mobile: id })}>{label}</button>)}</div>
      <div className="workspace small">
        {view === 'bench' && <Viewport />}
        {view === 'code' && <div className="small-code"><Explorer /><Editor onBuild={build} /></div>}
        {view === 'inspector' && <Inspector />}
        {view === 'console' && <Console />}
      </div>
    </>
  );
}

export default function App() {
  const loaded = useStore((s) => s.loaded);
  const small = useSmall();
  return (
    <div className="app">
      <TopBar />
      <Problems />
      {loaded ? <><QuickStart />{small ? <Small /> : <Desktop />}</> : <p className="empty">Connecting to the lab server on this computer.</p>}
      <Deploy onBuild={build} />
      <Notice />
    </div>
  );
}
