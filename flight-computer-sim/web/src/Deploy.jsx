// Puts the tested build on the real board. The server decides what is allowed; this only shows it.
import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { attempt, set, useStore } from './store.js';

const LEVEL = { ok: ['Ready', 'good'], warn: ['Check', 'warn'], stop: ['Not yet', 'bad'] };

function Result({ r, name }) {
  if (r.result === 'rejected') return <p role="status"><strong className="bad">The board refused the file.</strong> It reported: {r.reason}. Unplug the USB cable, plug it back in and try again.</p>;
  if (r.result === 'copied') return <p role="status"><strong className="warn">Copied, but not confirmed.</strong> {r.reason} Close any other serial monitor, then press the black reset button on the board and deploy again.</p>;
  const faults = r.lines.filter((l) => l.startsWith('[FAULT]')).length;
  return (
    <div role="status">
      <p><strong className="good">Your code is running on {name}.</strong> The board printed the same build ID as the simulator. {faults ? `It also reported ${faults === 1 ? 'a fault' : `${faults} faults`}. Check the wiring of those parts.` : ''}</p>
      <div className="log" aria-label="Board output">{r.lines.map((l, i) => <div key={i} className={l.startsWith('[FAULT]') ? 'bad' : ''}>{l}</div>)}</div>
    </div>
  );
}

export default function Deploy({ onBuild }) {
  const dialog = useRef(null);
  const open = useStore((s) => !!s.deployOpen);
  const step = useStore((s) => s.deployStep);
  const unsaved = useStore((s) => Object.values(s.unsaved).some(Boolean));
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!open) { dialog.current?.close(); return undefined; }
    dialog.current.showModal();
    setResult(null);
    const load = () => api('GET', '/deploy').then(setInfo).catch(() => {});
    load();
    const id = setInterval(load, 1500);
    return () => clearInterval(id);
  }, [open]);

  const close = () => { if (!busy) set({ deployOpen: false }); };
  const checks = info && [...(unsaved ? [{ level: 'stop', text: 'You have unsaved changes. Press Build & Run so that you deploy what you tested.' }] : []), ...info.checks];
  const board = info?.boards.find((b) => b.match);
  const other = info?.boards.find((b) => !b.match);
  const blocked = !checks || checks.some((c) => c.level === 'stop');
  const start = () => attempt(async () => {
    setBusy(true); setResult(null); set({ deployStep: 'Starting' });
    try { setResult(await api('POST', '/deploy', { drive: board.drive })); } finally { setBusy(false); }
  });

  return (
    <dialog className="deploy" ref={dialog} aria-labelledby="deploy-title" onCancel={(e) => { e.preventDefault(); close(); }}>
      <h2 id="deploy-title">Deploy to the board</h2>
      <p>The board gets the same file that runs here{info?.firmware && <>, build {info.firmware.buildId.slice(0, 12)}</>}. It replaces the program that is on the board now.</p>
      {result ? <Result r={result} name={board?.name ?? 'the board'} /> : checks && (
        <>
          <h3>Your code</h3>
          <ul className="checks">{checks.map((c) => <li key={c.text}><span className={LEVEL[c.level][1]}>{LEVEL[c.level][0]}</span>{c.text}</li>)}</ul>
          <h3>Your wiring must match the simulator</h3>
          <ul>{info.wiring.map((w) => <li key={w}>{w}</li>)}</ul>
          <h3>Board</h3>
          <p>{board ? `${board.name} is connected.` : other ? `${other.name} is connected, but it is not a NUCLEO-L476RG.` : 'No board found. Connect the NUCLEO-L476RG by USB. It appears here by itself.'}</p>
        </>
      )}
      {busy && <p role="status">{step}…</p>}
      <div className="actions">
        <button className="quiet" disabled={busy} onClick={close}>Close</button>
        {!result && blocked && <button onClick={() => { close(); onBuild(); }}>Build & Run</button>}
        <button className="primary" disabled={busy || blocked || !board} onClick={start}>{result ? 'Deploy again' : 'Deploy'}</button>
      </div>
    </dialog>
  );
}
