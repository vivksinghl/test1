import { useEffect, useRef, useState } from 'react';
import { Scene } from './scene.js';
import { change, control, live, set, useStore } from './store.js';

const f1 = (v, unit, digits = 1) => (Number.isFinite(v) ? `${v.toFixed(digits)}${unit}` : 'None');

function Readouts() {
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 100); return () => clearInterval(id); }, []);
  const s = live.frame;
  const d = live.telemetry.at(-1);
  const imu = d?.ok?.[0] === '1';
  const baro = d?.ok?.[1] === '1';
  const rows = [
    ['Pitch', f1(s?.pitch, '°'), imu ? f1(d?.pitch, '°') : 'No data'],
    ['Roll', f1(s?.roll, '°'), imu ? f1(d?.roll, '°') : 'No data'],
    ['Altitude', f1(s?.position[2], ' m'), baro ? f1(d?.alt, ' m') : 'No data'],
    ['Pressure', f1(s && s.pressure / 100, ' hPa'), baro ? f1(d.p / 100, ' hPa') : 'No data'],
    ['Servo', s?.servo ? f1(s.servo.shaft, '°') : 'None', f1(d?.servo, '°')],
  ];
  return (
    <table className="readouts" aria-label="Bench and firmware values">
      <thead><tr><th />{rows.map(([n]) => <th key={n} scope="col">{n}</th>)}</tr></thead>
      <tbody>
        <tr><th scope="row" title="What is physically true on the virtual bench">Bench</th>{rows.map(([n, a]) => <td key={n}>{a}</td>)}</tr>
        <tr><th scope="row" title="What your code measured and reported over UART">Firmware</th>{rows.map(([n, , b]) => <td key={n}>{b}</td>)}</tr>
      </tbody>
    </table>
  );
}

const MODES = [['orbit', 'Orbit', 'Drag to turn the camera. Right-drag to pan, scroll to zoom.'], ['move', 'Move', 'Drag an arrow to move the bench.'], ['rotate', 'Rotate', 'Drag a ring to tilt the bench.']];

export default function Viewport() {
  const host = useRef(null);
  const scene = useRef(null);
  const [mode, setMode] = useState('orbit');
  const [failed, setFailed] = useState(false);
  const selected = useStore((s) => s.selected);
  const settings = useStore((s) => s.settings);

  useEffect(() => {
    let sc;
    try {
      sc = new Scene(host.current, {
        select: (id) => set({ selected: id, inspectorTab: 'hardware' }),
        move: ({ x, y, z }) => change({ 'pose.x': x, 'pose.y': y, 'pose.z': Math.min(9000, Math.max(-500, z)) }),
        rotate: ({ yaw, pitch, roll }) => change({ 'pose.yaw': yaw, 'pose.pitch': pitch, 'pose.roll': roll }),
      });
    } catch { setFailed(true); return undefined; }
    scene.current = sc;
    window.labScene = sc;
    let frame;
    const loop = () => { sc.setFrame(live.frame); frame = requestAnimationFrame(loop); };
    loop();
    return () => { cancelAnimationFrame(frame); sc.dispose(); scene.current = null; };
  }, []);
  useEffect(() => { scene.current?.setMode(mode); }, [mode]);
  useEffect(() => { scene.current?.select(selected); }, [selected]);
  useEffect(() => {
    const sc = scene.current;
    if (!sc || settings['pose.x'] === undefined) return;
    sc.setTarget(settings);
    for (const id of ['mpu6050', 'bmp280', 'gps', 'sd', 'servo']) sc.setAlive(id, !!(settings[`${id}.power`] && settings[`${id}.connected`]));
    sc.setCard(!!settings['sd.connected']);
  }, [settings]);

  return (
    <section className="viewport" aria-label="Virtual hardware">
      <div className="viewport-bar">
        <div className="segmented" role="group" aria-label="Mouse mode">
          {MODES.map(([id, label, hint]) => <button key={id} aria-pressed={mode === id} title={hint} onClick={() => setMode(id)}>{label}</button>)}
        </div>
        <span className="spacer" />
        <button className="quiet" onClick={() => scene.current?.resetCamera()}>Reset camera</button>
        <button className="quiet" onClick={() => control('reset-scene')}>Level bench</button>
      </div>
      <div className="canvas" ref={host} />
      {failed && <p className="empty">This browser cannot show 3D graphics (WebGL is off). Everything else works; set the pose in the inspector.</p>}
      <Readouts />
    </section>
  );
}
