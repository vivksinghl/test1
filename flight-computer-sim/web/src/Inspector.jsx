import { useEffect, useState } from 'react';
import { api } from './api.js';
import { COMPONENTS, UNSUPPORTED_FAULTS } from './components.js';
import { attempt, change, control, live, notify, set, useStore } from './store.js';

export function useTick(ms) {
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), ms); return () => clearInterval(id); }, [ms]);
}

function NumberField({ d, value, disabled, id, describedBy }) {
  const [draft, setDraft] = useState(null);
  const shown = draft ?? String(Math.round(value * 1e6) / 1e6);
  const commit = () => {
    if (draft === null) return;
    const v = Number(draft);
    setDraft(null);
    if (draft.trim() === '' || !Number.isFinite(v)) { notify(`${d.label} must be a number.`); return; }
    if (v < d.min || v > d.max) { notify(`${d.label} must be between ${d.min} and ${d.max}${d.unit ? ` ${d.unit}` : ''}.`); return; }
    if (v !== value) change({ [d.key]: v });
  };
  const slider = d.group === 'pose' ? { 'pose.x': [-50, 50], 'pose.y': [-50, 50], 'pose.z': [0, 200] }[d.key] ?? [d.min, d.max] : null;
  return (
    <span className="number">
      {slider && <input type="range" min={slider[0]} max={slider[1]} step={d.step} value={Math.min(slider[1], Math.max(slider[0], value))} disabled={disabled} aria-label={`${d.label} slider`} onChange={(e) => change({ [d.key]: Number(e.target.value) })} />}
      <span className="number-box">
        <input id={id} inputMode="decimal" value={shown} disabled={disabled} aria-describedby={describedBy} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setDraft(null); }} />
        {d.unit && <span className="unit">{d.unit}</span>}
      </span>
    </span>
  );
}

function Field({ d }) {
  const value = useStore((s) => s.settings[d.key]);
  const enabled = useStore((s) => !d.requires || !!s.settings[d.requires]);
  const parent = useStore((s) => s.schema.find((x) => x.key === d.requires)?.label);
  if (value === undefined) return null;
  const id = `f-${d.key}`;
  const range = d.type === 'number' ? `${d.min} to ${d.max}${d.unit ? ` ${d.unit}` : ''}, default ${d.default}` : null;
  const notes = [d.help, d.rebuild, d.effect === 'power' && 'Applies after a power cycle', !enabled && `Turn on “${parent}” first`].filter(Boolean);
  return (
    <div className={`field ${value !== d.default ? 'changed' : ''}`} title={range ?? undefined}>
      <div className="field-row">
        <label htmlFor={id}>{d.label}</label>
        {d.type === 'number'
          ? <NumberField d={d} value={value} disabled={!enabled} id={id} describedBy={notes.length ? `${id}-n` : undefined} />
          : (
            <select id={id} value={value} disabled={!enabled} aria-describedby={notes.length ? `${id}-n` : undefined} onChange={(e) => change({ [d.key]: Number(e.target.value) })}>
              {(d.values ?? d.labels).map((x, i) => <option key={x} value={d.values ? x : i}>{x}</option>)}
            </select>
          )}
      </div>
      {notes.length > 0 && <p className="note" id={`${id}-n`}>{notes.join('. ')}</p>}
    </div>
  );
}
const Fields = ({ group, filter = () => true }) => useStore((s) => s.schema).filter((d) => d.group === group && filter(d)).map((d) => <Field key={d.key} d={d} />);

function Scenarios() {
  const list = useStore((s) => s.scenarios);
  const running = useStore((s) => s.status?.scenario);
  const ready = useStore((s) => s.connected && s.status?.engine === 'ready' && !s.status.building);
  const save = () => {
    const name = window.prompt('Name for this run. It keeps the starting settings and every change you made since power-on:', 'My scenario')?.trim();
    if (name) attempt(async () => { await api('POST', '/scenario/save', { name }); notify(`Saved “${name}”.`, 'ok'); });
  };
  return (
    <section>
      <h3>Scenarios</h3>
      <ul className="scenarios">
        {list.map((s) => (
          <li key={s.id}>
            <button className="scenario" aria-pressed={running === s.id} disabled={!ready} onClick={() => attempt(() => api('POST', '/scenario/run', { id: s.id }))}>
              <strong>{s.name}</strong><span>{s.description || `${s.steps.length} recorded changes`}</span>
            </button>
            {!s.builtIn && <button className="close" aria-label={`Delete ${s.name}`} onClick={() => window.confirm(`Delete “${s.name}”?`) && attempt(() => api('DELETE', `/scenario?id=${encodeURIComponent(s.id)}`))}>×</button>}
          </li>
        ))}
      </ul>
      <button className="quiet" disabled={!ready} onClick={save}>Save this run</button>
    </section>
  );
}

const Environment = () => (
  <>
    <section><h3>Pose</h3><Fields group="pose" /><button className="quiet" onClick={() => control('reset-scene')}>Reset pose</button></section>
    <Scenarios />
    <section><h3>Surroundings</h3><Fields group="environment" /></section>
    <details><summary>Motion</summary><Fields group="motion" /></details>
  </>
);

const n = (v, digits, unit) => (Number.isFinite(v) ? `${v.toFixed(digits)} ${unit}` : 'None');
function readings(id) {
  const f = live.frame;
  const d = live.telemetry.at(-1);
  if (!f) return [];
  const ok = (i) => d?.ok?.[i] === '1';
  switch (id) {
    case 'stm32': return [['System clock', f.clock ? `${(f.clock.sysclk ?? 0) / 1e6} MHz` : 'None'], ['LD2', f.led ? 'On' : 'Off'], ['Firmware uptime', d ? n(d.t / 1000, 1, 's') : 'None']];
    case 'mpu6050': return [['Applied turn rate', f.rate.map((v) => v.toFixed(1)).join(', ') + ' °/s'], ['Applied force', f.force.map((v) => (v / 9.80665).toFixed(2)).join(', ') + ' g'], ['Firmware pitch', ok(0) ? n(d.pitch, 1, '°') : 'No data'], ['Firmware roll', ok(0) ? n(d.roll, 1, '°') : 'No data']];
    case 'bmp280': return [['Applied pressure', n(f.pressure / 100, 2, 'hPa')], ['Firmware pressure', ok(1) ? n(d.p / 100, 2, 'hPa') : 'No data'], ['Firmware temperature', ok(1) ? n(d.temp, 2, '°C') : 'No data'], ['Firmware altitude', ok(1) ? n(d.alt, 1, 'm') : 'No data']];
    case 'gps': return [['Fix', !ok(2) ? 'No data' : d.fix ? 'Yes' : 'No'], ['Satellites', ok(2) ? String(d.sats) : 'No data'], ['Position', ok(2) && d.fix ? `${d.lat}, ${d.lon}` : 'None']];
    case 'sd': return [['Firmware logging', ok(3) ? 'Yes' : 'No']];
    default: return [['Measured pulse', n(f.servo?.pulse_us, 0, 'µs')], ['Measured period', n(f.servo?.period_us / 1000, 2, 'ms')], ['Requested angle', n(f.servo?.commanded, 1, '°')], ['Shaft angle', n(f.servo?.shaft, 1, '°')], ['At end stop', f.servo?.saturated ? 'Yes' : 'No']];
  }
}

function Live({ part }) {
  useTick(200);
  const activity = live.bus.filter((b) => part.bus.some((x) => (part.id === 'stm32' ? b.device?.startsWith(x) : b.device === x))).slice(-6).reverse();
  return (
    <>
      <section><h3>Readings</h3><dl>{readings(part.id).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>
      {part.id !== 'servo' && (
        <section>
          <h3>{part.id === 'stm32' ? 'Unanswered I2C addresses' : 'Recent bus traffic'}</h3>
          {activity.length === 0 ? <p className="note">{part.id === 'stm32' ? 'None. Every address the firmware used has answered.' : 'Nothing yet.'}</p>
            : <ol className="bus">{activity.map((b, i) => <li key={`${b.t}-${i}`} className={b.ok ? '' : 'bad'}><time>{b.t.toFixed(3)}</time> {b.kind} {b.detail}</li>)}</ol>}
        </section>
      )}
    </>
  );
}

function Hardware() {
  const selected = useStore((s) => s.selected);
  const part = COMPONENTS.find((c) => c.id === selected);
  return (
    <>
      <div className="part-picker">
        <label htmlFor="part">Part</label>
        <select id="part" value={selected} onChange={(e) => set({ selected: e.target.value })}>{COMPONENTS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <p className="note">{part.role}</p>
      </div>
      <Live part={part} />
      <section><h3>Settings</h3><Fields group={part.id} filter={(d) => !d.fault} /></section>
      <section><h3>Wiring</h3><dl>{part.wiring.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl><p className="note">Proposed pins. Check them against your board before you connect anything.</p></section>
    </>
  );
}

const faultNormal = (d) => d.normal ?? 0;
function Faults() {
  const schema = useStore((s) => s.schema).filter((d) => d.fault);
  const settings = useStore((s) => s.settings);
  const active = schema.filter((d) => settings[d.key] !== faultNormal(d));
  return (
    <>
      <div className="fault-summary">
        <p>{active.length === 0 ? 'No faults are active.' : `${active.length} active: ${active.map((d) => `${COMPONENTS.find((c) => c.id === d.group).name} ${d.label.toLowerCase()}`).join(', ')}.`}</p>
        <button className="quiet" disabled={!active.length} onClick={() => change(Object.fromEntries(active.map((d) => [d.key, faultNormal(d)])))}>Clear faults</button>
      </div>
      {COMPONENTS.map((c) => <section key={c.id}><h3>{c.name}</h3>{schema.filter((d) => d.group === c.id).map((d) => <Field key={d.key} d={d} />)}</section>)}
      <section><h3>Not simulated</h3><ul className="plain">{UNSUPPORTED_FAULTS.map((x) => <li key={x}>{x}</li>)}</ul></section>
    </>
  );
}

const TABS = [['environment', 'Environment', Environment], ['hardware', 'Hardware', Hardware], ['faults', 'Faults', Faults]];
export default function Inspector() {
  const tab = useStore((s) => s.inspectorTab);
  const count = useStore((s) => s.schema.filter((d) => d.fault && s.settings[d.key] !== faultNormal(d)).length);
  const View = TABS.find(([id]) => id === tab)[2];
  return (
    <aside className="inspector" aria-label="Simulation inspector">
      <div className="tabs" role="tablist" aria-label="Inspector">
        {TABS.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => set({ inspectorTab: id })}>{label}{id === 'faults' && count > 0 && <span className="count">{count}</span>}</button>)}
      </div>
      <div className="inspector-body" role="tabpanel" key={tab}><View /></div>
    </aside>
  );
}
