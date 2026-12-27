import { useEffect, useRef, useState } from 'react';
import { api, download } from './api.js';
import Charts from './Charts.jsx';
import { attempt, live, openFile, set, useStore } from './store.js';
import { useTick } from './Inspector.jsx';

function useFollow(dep) {
  const ref = useRef(null);
  const stick = useRef(true);
  useEffect(() => { if (stick.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, [dep]);
  return [ref, () => { const e = ref.current; stick.current = e.scrollHeight - e.scrollTop - e.clientHeight < 30; }];
}

const kind = (l) => (/^\[(FAULT)/.test(l) ? 'bad' : /^\[WARN/.test(l) ? 'warn' : /^\[(OK|BOOT)/.test(l) ? 'good' : '');
function Serial() {
  useTick(100);
  const [events, setEvents] = useState(false);
  const diagnostics = useStore((s) => s.diagnostics);
  const lines = events ? live.serial.filter((x) => !x.line.startsWith('[DATA]')) : live.serial;
  const [ref, onScroll] = useFollow(live.serialVersion);
  return (
    <div className="pane">
      {diagnostics.length > 0 && <div className="diagnostics" role="status">{diagnostics.slice(-3).map((d, i) => <p key={i}><strong>Simulator, {d.source}:</strong> {d.message}</p>)}</div>}
      <div className="log" ref={ref} onScroll={onScroll} tabIndex={0} aria-label="Serial output">
        {lines.length === 0 ? <p className="note">No output yet. The firmware prints here through USART2 at 115200 baud.</p>
          : lines.slice(-500).map((x, i) => <div key={i} className={kind(x.line)}>{x.line}</div>)}
      </div>
      <div className="pane-actions"><label><input type="checkbox" checked={events} onChange={(e) => setEvents(e.target.checked)} /> Hide telemetry lines</label></div>
    </div>
  );
}

function Build() {
  const build = useStore((s) => s.build);
  const [ref, onScroll] = useFollow(build.lines.length);
  const text = { none: 'Nothing built in this session yet. Press Build & Run.', running: 'Building…', ok: 'Build finished.', failed: 'Build failed. Nothing is running.' }[build.state];
  return (
    <div className="pane">
      <p className={`build-state ${build.state}`} role="status">{text}</p>
      {build.diagnostics.length > 0 && (
        <ul className="problems">{build.diagnostics.map((d, i) => (
          <li key={i}><button onClick={() => openFile(d.file, d.line, d.column)}><span className={d.severity === 'error' ? 'bad' : 'warn'}>{d.severity === 'error' ? 'Error' : 'Warning'}</span> {d.file}:{d.line} <span>{d.message}</span></button></li>
        ))}</ul>
      )}
      <div className="log" ref={ref} onScroll={onScroll} tabIndex={0} aria-label="Build output">{build.lines.map((l, i) => <div key={i}>{l}</div>)}</div>
    </div>
  );
}

function SdFiles() {
  const [files, setFiles] = useState(null);
  const [open, setOpen] = useState(null);
  const inserted = useStore((s) => !!s.settings['sd.connected']);
  const load = () => attempt(async () => setFiles(await api('GET', '/sd')));
  useEffect(() => { load(); const id = setInterval(() => api('GET', '/sd').then(setFiles).catch(() => {}), 2000); return () => clearInterval(id); }, []);
  const preview = (name) => attempt(async () => {
    const r = await fetch(`/api/sd/file?name=${encodeURIComponent(name)}`);
    if (!r.ok) throw new Error((await r.json()).error);
    setOpen({ name, text: (await r.text()).slice(0, 20000) });
  });
  const format = () => window.confirm('Erase every file on the virtual card? The simulation restarts from power-on.') && attempt(async () => { await api('POST', '/sd/format'); setOpen(null); await load(); });
  return (
    <div className="pane sd">
      <div className="sd-list">
        {!inserted && <p className="note">The card is removed from the module. These are the files on it.</p>}
        {files?.length === 0 && <p className="note">The card is empty. The firmware creates files when it starts.</p>}
        <table><tbody>{files?.map((f) => (
          <tr key={f.name}><td><button className="link" onClick={() => preview(f.name)}>{f.name}</button></td><td className="right">{f.size.toLocaleString()} B</td>
            <td className="right"><button className="link" aria-label={`Download ${f.name}`} onClick={() => download(`/sd/file?name=${encodeURIComponent(f.name)}`)}>Download</button></td></tr>
        ))}</tbody></table>
        <button className="quiet" onClick={format}>Format card</button>
      </div>
      <pre className="log" tabIndex={0} aria-label="File contents">{open ? open.text : 'Pick a file to read it.'}</pre>
    </div>
  );
}

const TABS = [['build', 'Build output', Build], ['serial', 'Serial monitor', Serial], ['telemetry', 'Telemetry', Charts], ['sd', 'SD files', SdFiles]];
export default function Console() {
  const tab = useStore((s) => s.consoleTab);
  const View = TABS.find(([id]) => id === tab)[2];
  return (
    <section className="console" aria-label="Console">
      <div className="tabs" role="tablist" aria-label="Console">{TABS.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => set({ consoleTab: id })}>{label}</button>)}</div>
      <div className="console-body" role="tabpanel"><View /></div>
    </section>
  );
}
