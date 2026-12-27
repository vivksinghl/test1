// The 3D bench. It draws the pose, servo shaft and LED reported by the emulator,
// and turns gizmo drags into requested poses. One unit is one metre of travel;
// the board itself is drawn enlarged so that it stays readable.
//
// Simulator axes (X right/east, Y forward/north, Z up) map to three.js as (x, z, -y).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';

const STAND = 1.5;                       // height of the bench above the ground grid
const VIEW = [2.0, 3.0, 4.0];             // camera, relative to the platform
const DEG = Math.PI / 180;
const material = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05, ...extra });
const metal = () => material(0xc3cad2, { roughness: 0.35, metalness: 0.7 });
const black = () => material(0x1a1d21);

// Box in body coordinates: size and centre as (right, forward, up).
function box(w, d, h, x, y, z, mat) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, z, -y);
  m.castShadow = m.receiveShadow = true;
  return m;
}
function cylinder(r, h, x, y, z, mat) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 24), mat);
  m.position.set(x, z, -y);
  m.castShadow = true;
  return m;
}
const header = (group, x, y, n, vertical = true) => {
  const length = n * 0.045;
  group.add(box(vertical ? 0.06 : length, vertical ? length : 0.06, 0.1, x, y, 0.1, black()));
};

function nucleo() {
  const g = new THREE.Group();
  g.add(box(1.16, 1.4, 0.05, 0, -0.1, 0.05, material(0x2a7d5a)));
  g.add(box(0.86, 0.42, 0.05, 0, 0.84, 0.05, material(0x2a7d5a)));             // ST-LINK section
  g.add(box(0.2, 0.2, 0.12, 0, 1.0, 0.13, metal()));                             // Mini-USB
  g.add(box(0.16, 0.16, 0.03, 0.18, 0.72, 0.09, black()));
  g.add(box(0.3, 0.3, 0.04, 0, -0.1, 0.095, black()));                           // STM32L476
  g.add(cylinder(0.014, 0.005, -0.11, 0.01, 0.118, material(0x9aa4b0)));
  for (const x of [-0.52, -0.4, 0.4, 0.52]) header(g, x, -0.12, x === -0.4 || x === 0.4 ? 21 : 26);
  g.add(box(0.1, 0.1, 0.05, -0.2, 0.46, 0.1, metal()), cylinder(0.035, 0.05, -0.2, 0.46, 0.135, material(0x2f6fd0)));   // B1
  g.add(box(0.1, 0.1, 0.05, 0.2, 0.46, 0.1, metal()), cylinder(0.035, 0.05, 0.2, 0.46, 0.135, black()));                  // B2
  const led = box(0.05, 0.03, 0.025, -0.02, 0.46, 0.09, material(0x274034, { emissive: 0x39ff8f, emissiveIntensity: 0 }));
  g.add(led);
  g.userData.led = led;
  return g;
}
function gy521() {
  const g = new THREE.Group();
  g.add(box(0.52, 0.4, 0.04, 0, 0, 0.05, material(0x2c62b8)), box(0.12, 0.12, 0.03, 0.02, 0.02, 0.085, black()), box(0.06, 0.1, 0.03, -0.15, 0.05, 0.085, black()));
  header(g, 0, -0.16, 8, false);
  return g;
}
function bmp280() {
  const g = new THREE.Group();
  g.add(box(0.42, 0.34, 0.04, 0, 0, 0.05, material(0x7a4fae)), box(0.1, 0.09, 0.035, 0, 0.05, 0.088, metal()), cylinder(0.01, 0.002, 0.02, 0.07, 0.107, black()));
  header(g, 0, -0.12, 6, false);
  return g;
}
function gpsModule() {
  const g = new THREE.Group();
  g.add(box(0.5, 0.42, 0.04, 0, 0, 0.05, material(0x24677f)), box(0.3, 0.26, 0.05, 0.03, 0.04, 0.095, metal()));
  g.add(cylinder(0.025, 0.03, -0.18, 0.1, 0.085, material(0xd2a44a, { metalness: 0.7, roughness: 0.35 })));
  header(g, 0, -0.17, 5, false);
  return g;
}
function sdModule() {
  const g = new THREE.Group();
  g.add(box(0.5, 0.62, 0.04, 0, 0, 0.05, material(0xa93a42)), box(0.34, 0.34, 0.05, 0, 0.11, 0.095, metal()));
  const card = box(0.24, 0.2, 0.02, 0, 0.32, 0.09, black());
  g.add(card);
  header(g, 0, -0.26, 6, false);
  g.userData.card = card;
  return g;
}
// The servo lies on its side: its shaft points right, along the pitch axis,
// so a pointer driven to 90 - pitch stays level while the bench tilts.
function servo() {
  const g = new THREE.Group();
  const blue = material(0x2f7fd0, { transparent: true, opacity: 0.94 });
  g.add(box(0.5, 0.48, 0.26, 0, 0, 0.16, blue), box(0.04, 0.68, 0.26, 0.12, 0, 0.16, blue));
  const turret = cylinder(0.12, 0.09, 0.29, 0.1, 0.16, blue);
  turret.rotation.z = Math.PI / 2;
  g.add(turret);
  const horn = new THREE.Group();
  horn.position.set(0.37, 0.16, -0.1);
  const hub = cylinder(0.05, 0.07, 0, 0, 0, material(0xf2f4f6));
  hub.rotation.z = Math.PI / 2;
  horn.add(hub, box(0.03, 1.1, 0.1, 0.04, 0.12, 0, material(0xe3bf85, { roughness: 0.85 })), box(0.032, 0.1, 0.102, 0.04, 0.62, 0, material(0xe2574c)));
  g.add(horn);
  g.userData.horn = horn;
  return g;
}

const LAYOUT = {
  stm32: { make: nucleo, at: [-0.72, 0], label: 'STM32', lift: 0.3, labelAt: [0, -0.55] },
  mpu6050: { make: gy521, at: [0.3, 0.72], label: 'MPU6050' },
  bmp280: { make: bmp280, at: [0.98, 0.72], label: 'BMP280' },
  sd: { make: sdModule, at: [0.3, 0.02], label: 'microSD' },
  gps: { make: gpsModule, at: [0.98, 0.1], label: 'GPS' },
  servo: { make: servo, at: [1.0, -0.68], label: 'SG90', lift: 0.45 },
};

export class Scene {
  /** callbacks: select(id), move({x,y,z}), rotate({yaw,pitch,roll}) */
  constructor(host, callbacks) {
    this.host = host;
    this.callbacks = callbacks;
    const renderer = this.renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'scene-labels';
    host.append(renderer.domElement, this.labels.domElement);

    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color(0x182331);
    scene.fog = new THREE.Fog(0x182331, 60, 420);
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.05, 1500);
    this.camera.position.set(...VIEW.map((v, i) => v + (i === 1 ? STAND : 0)));
    scene.add(new THREE.HemisphereLight(0xdfeaff, 0x3a4656, 1.6));
    const sun = this.sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 1, far: 20 });
    sun.shadow.bias = -0.0005;
    scene.add(sun, sun.target);

    const fine = new THREE.GridHelper(40, 40, 0x3d5068, 0x2b3a4d);
    const coarse = new THREE.GridHelper(2000, 100, 0x34465b, 0x2a394b);
    coarse.position.y = -0.02;
    this.grids = [fine, coarse];
    scene.add(fine, coarse);
    this.#altitudePole();

    const platform = this.platform = new THREE.Group();
    platform.position.y = STAND;
    platform.add(box(2.86, 2.36, 0.08, 0, 0.1, -0.02, material(0x6d7a8a, { metalness: 0.3 })));
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.16, 3), material(0x7ddba3));
    arrow.position.set(-0.05, 0.03, -1.12); arrow.rotation.x = -Math.PI / 2;
    platform.add(arrow);
    this.parts = {};
    for (const [id, p] of Object.entries(LAYOUT)) {
      const g = p.make();
      g.position.set(p.at[0], 0, -p.at[1]);
      g.traverse((o) => { o.userData.component = id; });
      const div = document.createElement('div');
      div.className = 'scene-label';
      div.textContent = p.label;
      const label = new CSS2DObject(div);
      label.position.set(p.labelAt?.[0] ?? 0, p.lift ?? 0.25, -(p.labelAt?.[1] ?? 0));
      g.add(label);
      const outline = new THREE.Box3Helper(new THREE.Box3().setFromObject(g.clone()).translate(g.position.clone().negate()), 0x8fe3b4);
      outline.visible = false;
      g.add(outline);
      this.parts[id] = { group: g, label: div, outline };
      platform.add(g);
    }
    scene.add(platform);

    this.orbit = new OrbitControls(this.camera, renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.minDistance = 1.5;
    this.orbit.maxDistance = 200;
    this.orbit.target.set(0, STAND, 0);
    this.orbit.addEventListener('change', () => { this.dirty = true; });

    // The gizmo moves an invisible handle; only the emulator moves the platform.
    this.handle = new THREE.Object3D();
    this.handle.position.y = STAND;
    scene.add(this.handle);
    this.gizmo = new TransformControls(this.camera, renderer.domElement);
    this.gizmo.setSize(0.85);
    this.gizmo.attach(this.handle);
    scene.add(this.gizmo.getHelper());
    this.gizmo.addEventListener('change', () => { this.dirty = true; });
    this.gizmo.addEventListener('dragging-changed', (e) => { this.dragging = e.value; this.orbit.enabled = !e.value; });
    this.gizmo.addEventListener('objectChange', () => this.#dragged());
    this.setMode('orbit');

    let down = null;
    this.onDown = (e) => { down = [e.clientX, e.clientY]; };
    this.onUp = (e) => {
      if (this.dragging || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
      const id = this.pick(e.clientX, e.clientY);
      if (id) callbacks.select(id);
    };
    renderer.domElement.addEventListener('pointerdown', this.onDown);
    renderer.domElement.addEventListener('pointerup', this.onUp);
    this.resizer = new ResizeObserver(() => this.#resize());
    this.resizer.observe(host);
    this.#resize();
    renderer.setAnimationLoop(() => this.#render());
  }

  #altitudePole() {
    this.pole = new THREE.Group();
    const line = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1000, 6), new THREE.MeshBasicMaterial({ color: 0x44586f }));
    line.position.y = 500;
    this.pole.add(line);
    this.ticks = [];
    for (let i = 0; i < 9; i++) {
      const tick = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.02, 0.02), new THREE.MeshBasicMaterial({ color: 0x7389a3 }));
      const div = document.createElement('div');
      div.className = 'scene-altitude';
      const label = new CSS2DObject(div);
      label.position.x = -0.35;
      tick.add(label);
      this.pole.add(tick);
      this.ticks.push({ tick, div });
    }
    this.scene.add(this.pole);
  }

  pick(clientX, clientY) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), this.camera);
    return ray.intersectObject(this.platform, true).find((h) => h.object.isMesh)?.object.userData.component ?? null;
  }

  /** Where a component is on screen, for tests and keyboard users. */
  screenPosition(id) {
    const v = new THREE.Vector3(0, 0.1, 0);
    this.parts[id].group.localToWorld(v).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }

  setMode(mode) {
    this.mode = mode;
    this.dirty = true;
    const active = mode !== 'orbit';
    this.gizmo.enabled = active;
    this.gizmo.getHelper().visible = active;
    if (active) { this.gizmo.setMode(mode === 'move' ? 'translate' : 'rotate'); this.gizmo.setSpace(mode === 'move' ? 'world' : 'local'); }
  }

  select(id) { this.dirty = true; for (const [k, p] of Object.entries(this.parts)) { p.outline.visible = k === id; p.label.classList.toggle('selected', k === id); } }

  /** The requested pose, so that the gizmo sits where the platform is heading. */
  setTarget(s) {
    if (this.dragging) return;
    this.dirty = true;
    this.handle.position.set(s['pose.x'], s['pose.z'] + STAND, -s['pose.y']);
    // R = Rz(yaw) Rx(pitch) Ry(roll) in simulator axes is Y, X, -Z in three.js axes.
    this.handle.rotation.set(s['pose.pitch'] * DEG, s['pose.yaw'] * DEG, -s['pose.roll'] * DEG, 'YXZ');
  }

  setAlive(id, alive) { this.dirty = true; this.parts[id].label.classList.toggle('off', !alive); }

  /** Drawing happens only when something visible changed, which leaves the machine idle otherwise. */
  setFrame(f) {
    if (!f || f === this.frame) return;
    this.frame = f;
    const key = [...f.position.map((v) => v.toFixed(3)), ...f.quaternion.map((v) => v.toFixed(5)), f.servo?.shaft?.toFixed(1), f.led].join();
    if (key !== this.drawn) { this.drawn = key; this.dirty = true; }
  }

  #dragged() {
    const round = (v, n = 100) => Math.round(v * n) / n;
    if (this.mode === 'move') {
      const p = this.handle.position;
      this.callbacks.move({ x: round(p.x), y: round(-p.z), z: round(p.y - STAND) });
    } else {
      const e = new THREE.Euler().setFromQuaternion(this.handle.quaternion, 'YXZ');
      this.callbacks.rotate({ yaw: round(e.y / DEG, 10), pitch: round(e.x / DEG, 10), roll: round(-e.z / DEG, 10) });
    }
  }

  resetCamera() {
    const p = this.platform.position;
    this.orbit.target.copy(p);
    this.camera.position.set(p.x + VIEW[0], p.y + VIEW[1], p.z + VIEW[2]);
  }

  #resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  #render() {
    this.orbit.update();
    if (!this.dirty) return;
    this.dirty = false;
    const f = this.frame;
    if (f) {
      const p = this.platform;
      const before = p.position.clone();
      p.position.set(f.position[0], f.position[2] + STAND, -f.position[1]);
      const [w, x, y, z] = f.quaternion;
      p.quaternion.set(x, z, -y, w);
      // The camera rides along, which changes the view but never the pose.
      const moved = p.position.clone().sub(before);
      this.camera.position.add(moved);
      this.orbit.target.add(moved);
      this.parts.servo.group.userData.horn.rotation.x = ((f.servo?.shaft ?? 90) - 90) * DEG;
      this.parts.stm32.group.userData.led.material.emissiveIntensity = f.led ? 3 : 0;
      this.sun.target.position.copy(p.position);
      this.sun.position.copy(p.position).add(new THREE.Vector3(-3, 7, 4));
      this.grids[0].position.set(Math.round(p.position.x), 0, Math.round(p.position.z));
      this.grids[1].position.set(Math.round(p.position.x / 20) * 20, -0.02, Math.round(p.position.z / 20) * 20);
      this.pole.position.set(p.position.x - 2.4, STAND, p.position.z - 1.6);
      const middle = Math.round(f.position[2]);
      this.ticks.forEach(({ tick, div }, i) => {
        const m = middle + i - 4;
        tick.position.y = m;
        tick.visible = m >= -1;
        const t = `${m} m`;
        if (div.textContent !== t) div.textContent = t;
      });
    }
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }

  setCard(inserted) { this.dirty = true; this.parts.sd.group.userData.card.visible = inserted; }

  dispose() {
    this.renderer.setAnimationLoop(null);
    this.resizer.disconnect();
    this.gizmo.dispose();
    this.orbit.dispose();
    this.renderer.dispose();
    this.host.replaceChildren();
  }
}
