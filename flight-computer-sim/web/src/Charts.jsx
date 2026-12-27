// Three small charts of what the firmware reported. A sensor the firmware marks as failed leaves a gap.
import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import { live } from './store.js';

const BLUE = '#3987e5';
const GREEN = '#199e70';
const ok = (d, i, v) => (d.ok?.[i] === '1' ? v : null);
const CHARTS = [
  { title: 'Attitude', unit: '°', series: [['Pitch', BLUE, (d) => ok(d, 0, d.pitch)], ['Roll', GREEN, (d) => ok(d, 0, d.roll), [6, 4]]], span: 10 },
  { title: 'Altitude', unit: 'm', series: [['Altitude', BLUE, (d) => ok(d, 1, d.alt)]], span: 5 },
  { title: 'Servo', unit: '°', series: [['Firmware command', BLUE, (d) => d.servo], ['Shaft', GREEN, (d) => d.shaft ?? null, [6, 4]]], span: 20 },
];
const columns = (c) => [live.telemetry.map((d) => d.t / 1000), ...c.series.map((s) => live.telemetry.map(s[2]))];

function Chart({ chart }) {
  const host = useRef(null);
  useEffect(() => {
    const el = host.current;
    const axis = { stroke: '#a9b6c6', grid: { stroke: '#263445', width: 1 }, ticks: { show: false }, font: '11px system-ui' };
    const plot = new uPlot({
      width: el.clientWidth || 300, height: 100, padding: [8, 12, 0, 0],
      cursor: { y: false, points: { size: 8 } }, legend: { live: true },
      scales: { x: { time: false }, y: { range: (_u, lo, hi) => { const [a, b] = lo === null ? [0, 0] : [lo, hi]; const mid = (a + b) / 2; const half = Math.max((b - a) * 0.6, chart.span / 2); return [mid - half, mid + half]; } } },
      axes: [{ ...axis, size: 24, values: (_u, v) => v.map((x) => `${x} s`) }, { ...axis, size: 46, space: 28 }],
      series: [{ label: 'Time', value: (u, v) => { const x = v ?? u.data[0].at(-1); return x == null ? 'No data' : `${x.toFixed(1)} s`; } }, ...chart.series.map(([label, stroke, , dash], i) => ({ label, stroke, width: 2, dash, points: { show: false }, value: (u, v) => { const x = u.cursor.idx == null ? u.data[i + 1].at(-1) : v; return x == null ? 'No data' : `${x.toFixed(1)} ${chart.unit}`; } }))],
    }, columns(chart), el);
    const size = () => { const h = el.clientHeight - (el.querySelector('.u-legend')?.offsetHeight ?? 22); if (el.clientWidth > 40 && h > 30) plot.setSize({ width: el.clientWidth, height: h }); };
    const ro = new ResizeObserver(size);
    ro.observe(el);
    let last;
    const id = setInterval(() => { const t = live.telemetry.at(-1); if (t !== last) { last = t; plot.setData(columns(chart)); } }, 100);
    return () => { clearInterval(id); ro.disconnect(); plot.destroy(); };
  }, [chart]);
  return <figure className="chart"><figcaption>{chart.title} ({chart.unit})</figcaption><div className="plot" ref={host} /></figure>;
}

function exportCsv() {
  const keys = ['t', 'pitch', 'roll', 'yaw', 'alt', 'p', 'temp', 'fix', 'lat', 'lon', 'sats', 'servo', 'shaft', 'ok'];
  const text = [keys.join(','), ...live.telemetry.map((d) => keys.map((k) => d[k] ?? '').join(','))].join('\r\n') + '\r\n';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = 'telemetry.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export default function Charts() {
  return (
    <div className="charts-pane">
      <div className="charts">{CHARTS.map((c) => <Chart key={c.title} chart={c} />)}</div>
      <div className="pane-actions"><button className="quiet" onClick={exportCsv}>Download CSV</button></div>
    </div>
  );
}
