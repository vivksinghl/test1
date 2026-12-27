import * as THREE from "three";
import { STAGE, type Balloon, type Kind } from "./physics";

const BALLOON_COLORS: Record<Kind, number[]> = {
  plain: [0xff5d73, 0x4fb8e8, 0xffa94d, 0x8fd16a], heavy: [0x3f8f5b], tiny: [0xf78fd0], gold: [0xffd23f],
};

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const glowTexture = canvasTexture(128, 128, (g) => {
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.25, "rgba(255,255,255,.45)"); r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
});
const shadowTexture = canvasTexture(64, 64, (g) => {
  const r = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  r.addColorStop(0, "rgba(8,6,24,.75)"); r.addColorStop(1, "rgba(8,6,24,0)");
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
});
function glow(color: number, size: number, opacity = 1) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture, color, opacity, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  s.scale.setScalar(size); return s;
}

// A balloon outline spun around its axis: full on top, drawn in toward the knot.
const balloonGeo = (() => {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 28; i++) {
    const a = (i / 28) * Math.PI, y = -Math.cos(a);
    const taper = y < 0 ? 1 - 0.16 * y * y : 1;
    pts.push(new THREE.Vector2(Math.max(0.001, Math.sin(a) * taper), y < 0 ? y * 1.12 : y));
  }
  return new THREE.LatheGeometry(pts, 36);
})();
const knotGeo = new THREE.ConeGeometry(0.1, 0.13, 12);
const lanternGeo = (() => {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 40; i++) {
    const a = (i / 40) * Math.PI;
    pts.push(new THREE.Vector2(0.06 + Math.sin(a) * 0.2 + Math.cos(i * Math.PI / 2) * 0.007, -Math.cos(a) * 0.23));
  }
  return new THREE.LatheGeometry(pts, 24);
})();

export interface Lantern { x: number; y: number; lit: boolean; glowAmount: number; group: THREE.Group; paper: THREE.MeshStandardMaterial; halo: THREE.Sprite; swing: number }

export class Stage {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(25, 16 / 9, 0.1, 80);
  lanterns: Lantern[] = [];
  private balloons = new Map<number, { g: THREE.Group; body: THREE.Mesh; shadow: THREE.Mesh; string: THREE.Line; mat: THREE.MeshStandardMaterial; color: number; sway: number[] }>();
  private shadows: THREE.Mesh[] = [];
  private bits: { pos: Float32Array; vel: Float32Array; life: Float32Array; col: Float32Array; next: number; points: THREE.Points };
  private flies: { s: THREE.Sprite; p: number; x: number; y: number; z: number }[] = [];
  private hedge: THREE.Group;
  private warm = new THREE.PointLight(0xffb05c, 0, 12, 1.4);
  private shake = 0;
  private slow = 0;
  private quality = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.scene.fog = new THREE.Fog(0x3b2a63, 14, 34);
    this.scene.add(new THREE.HemisphereLight(0xb9b6ff, 0x5a5a3c, 1.5));
    const key = new THREE.DirectionalLight(0xffd9b0, 2.4); key.position.set(-4, 6, 7); this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x7fa0ff, 2.2); rim.position.set(5, 5, -6); this.scene.add(rim);
    this.warm.position.set(0, 2.8, 1.5); this.scene.add(this.warm);
    this.buildGarden();
    this.hedge = this.buildHedge(); this.scene.add(this.hedge);

    const N = 500;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3).fill(-99), col = new Float32Array(N * 3);
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const points = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.1, vertexColors: true, map: glowTexture, transparent: true, depthWrite: false }));
    points.frustumCulled = false; this.scene.add(points);
    this.bits = { pos, vel: new Float32Array(N * 3), life: new Float32Array(N), col, next: 0, points };
    this.resize(); addEventListener("resize", () => this.resize());
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5) * this.quality);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Always show the full width of the play area and the full height of a throw.
    const need = Math.max(4.35, 7.3 / this.camera.aspect);
    this.camera.fov = (2 * Math.atan(need / 2 / 10) * 180) / Math.PI;
    this.camera.updateProjectionMatrix();
  }

  private buildGarden() {
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(70, 34), new THREE.MeshBasicMaterial({
      fog: false, toneMapped: false, map: canvasTexture(1024, 512, (g) => {
        const l = g.createLinearGradient(0, 0, 0, 512);
        l.addColorStop(0, "#15153f"); l.addColorStop(0.38, "#3a2c74"); l.addColorStop(0.58, "#8a4a86"); l.addColorStop(0.7, "#e98a74"); l.addColorStop(0.78, "#ffc98a");
        g.fillStyle = l; g.fillRect(0, 0, 1024, 512);
        for (let i = 0; i < 260; i++) {
          g.fillStyle = `rgba(255,245,225,${Math.random() * 0.8})`;
          const s = Math.random() * 1.6; g.fillRect(Math.random() * 1024, Math.random() ** 1.6 * 290, s, s);
        }
      }),
    }));
    sky.position.set(0, 7.5, -26); this.scene.add(sky);
    const moon = new THREE.Mesh(new THREE.CircleGeometry(1.15, 48), new THREE.MeshBasicMaterial({ color: 0xfff1cf, fog: false, toneMapped: false }));
    moon.position.set(-9.6, 5.6, -25); this.scene.add(moon);
    const halo = glow(0xffc890, 7, 0.4); halo.position.set(-9.6, 5.6, -24.9); (halo.material as THREE.SpriteMaterial).fog = false; this.scene.add(halo);

    [[-20, 0x5a3a78, 2.6, 0.5], [-14, 0x3d2f66, 1.7, 1.9], [-9, 0x27304f, 0.95, 4.2]].forEach(([z, color, h, seed]) => {
      const s = new THREE.Shape(); s.moveTo(-26, -2);
      for (let x = -26; x <= 26; x += 0.5) s.lineTo(x, h + Math.sin(x * 0.32 + seed) * h * 0.4 + Math.sin(x * 0.9 + seed * 3) * h * 0.13);
      s.lineTo(26, -2);
      const m = new THREE.Mesh(new THREE.ShapeGeometry(s), new THREE.MeshBasicMaterial({ color, fog: false }));
      m.position.z = z; this.scene.add(m);
    });

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 22), new THREE.MeshStandardMaterial({ color: 0x3d7a3f, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(0, -0.02, -4); this.scene.add(ground);
    const clearing = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.MeshStandardMaterial({ color: 0x86b84e, roughness: 1 }));
    clearing.rotation.x = -Math.PI / 2; clearing.scale.set(4.3, 1.5, 1); clearing.position.y = -0.01; this.scene.add(clearing);

    const blades = new THREE.InstancedMesh(new THREE.ConeGeometry(0.03, 0.34, 4), new THREE.MeshStandardMaterial({ roughness: 1 }), 900);
    const o = new THREE.Object3D(), c = new THREE.Color();
    for (let i = 0; i < 900; i++) {
      let x = 0, z = 0;
      do { x = (Math.random() - 0.5) * 17; z = -7 + Math.random() * 9; } while ((x / 4.3) ** 2 + (z / 1.5) ** 2 < 1);
      o.position.set(x, 0.1, z); o.rotation.set((Math.random() - 0.5) * 0.5, 0, (Math.random() - 0.5) * 0.6);
      o.scale.setScalar(0.6 + Math.random() * 0.9); o.updateMatrix(); blades.setMatrixAt(i, o.matrix);
      blades.setColorAt(i, c.setHSL(0.27 + Math.random() * 0.08, 0.5, 0.22 + Math.random() * 0.16));
    }
    this.scene.add(blades);

    const stem = new THREE.MeshStandardMaterial({ color: 0xf1e3cf, roughness: 0.9 });
    for (const [x, z, s, color] of [[-4.0, -1.4, 1.3, 0xd9577a], [-3.55, -1.9, 0.8, 0xe88f5b], [3.9, -1.6, 1.1, 0x6f7fe0], [4.4, -1.1, 0.7, 0xd9577a], [2.6, -3.2, 0.9, 0xe88f5b], [-2.2, -3.6, 1, 0x6f7fe0]]) {
      const g = new THREE.Group();
      const st = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 0.55, 12), stem); st.position.y = 0.27;
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.36, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
      cap.position.y = 0.48; cap.scale.y = 0.8; g.add(st, cap); g.position.set(x, 0, z); g.scale.setScalar(s); this.scene.add(g);
    }
    for (let i = 0; i < 22; i++) {
      const s = glow(0xfff0a0, 0.16); const f = { s, p: Math.random() * 9, x: (Math.random() - 0.5) * 10, y: 0.4 + Math.random() * 3, z: -4 + Math.random() * 3.4 };
      this.flies.push(f); this.scene.add(s);
    }
  }

  private buildHedge() {
    const g = new THREE.Group(), leaf = new THREE.SphereGeometry(0.17, 10, 8);
    for (let i = 0; i < 46; i++) {
      const m = new THREE.Mesh(leaf, new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(0.36, 0.42, 0.24 + Math.random() * 0.14), roughness: 1 }));
      m.position.set((Math.random() - 0.5) * 0.16, 0.05 + Math.random() * 1.1, (Math.random() - 0.5) * 0.9); g.add(m);
    }
    g.visible = false; return g;
  }
  showHedge(on: boolean) { this.hedge.visible = on; }

  setLanterns(at: { x: number; y: number }[]) {
    for (const l of this.lanterns) l.group.removeFromParent();
    this.lanterns = at.map(({ x, y }) => {
      const group = new THREE.Group(); group.position.set(x, STAGE.top + 1.5, 0);
      const paper = new THREE.MeshStandardMaterial({ color: 0xb9a5c8, roughness: 0.9, emissive: 0xff7a1a, emissiveIntensity: 0, side: THREE.DoubleSide });
      const drop = STAGE.top + 1.5 - y;
      const body = new THREE.Mesh(lanternGeo, paper); body.position.y = -drop;
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, drop - 0.22), new THREE.MeshBasicMaterial({ color: 0x241a3d })); cord.position.y = -(drop - 0.22) / 2;
      const halo = glow(0xff8a2a, 1.9, 0); halo.position.set(0, -drop, 0.05);
      group.add(body, cord, halo); this.scene.add(group);
      return { x, y, lit: false, glowAmount: 0, group, paper, halo, swing: 0 };
    });
  }

  burst(x: number, y: number, color: number, n: number, speed: number) {
    const b = this.bits, c = new THREE.Color(color);
    for (let i = 0; i < n; i++) {
      const k = b.next = (b.next + 1) % b.life.length, a = Math.random() * Math.PI * 2, v = speed * (0.3 + Math.random() * 0.7);
      b.pos.set([x, y, 0.4], k * 3); b.vel.set([Math.cos(a) * v, Math.sin(a) * v + speed * 0.3, (Math.random() - 0.5) * v], k * 3);
      b.life[k] = 0.4 + Math.random() * 0.5;
      const w = Math.random() * 0.4; b.col.set([c.r + (1 - c.r) * w, c.g + (1 - c.g) * w, c.b + (1 - c.b) * w], k * 3);
    }
  }
  bump(v: number) { this.shake = Math.max(this.shake, v); }
  balloonColor(b: Balloon) { return this.balloons.get(b.id)?.color ?? 0xffffff; }

  /** World point to CSS pixels, for the hand cursor and score pop-ups. */
  project(x: number, y: number) {
    const v = new THREE.Vector3(x, y, 0).project(this.camera);
    return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight };
  }

  render(dt: number, now: number, balloons: Balloon[], feet: { x: number; y: number }[]) {
    const seen = new Set<number>();
    for (const b of balloons) {
      seen.add(b.id);
      let v = this.balloons.get(b.id);
      if (!v) { v = this.makeBalloon(b); this.balloons.set(b.id, v); }
      const wob = b.squash * Math.cos((now - b.lastHit) * 26) * 0.5;
      const flat = b.floor > 0 ? 0.1 : 0;
      v.g.position.set(b.x, b.y - flat * b.r, 0.05);
      v.g.rotation.z = b.tilt;
      v.body.scale.set(b.r * (1 + wob + flat), b.r * (1 - wob - flat), b.r * (1 + wob + flat));
      v.mat.emissiveIntensity = b.kind === "gold" ? 0.35 + Math.sin(now * 6) * 0.15 : b.floor > 0 ? 0.6 : 0.08;
      const line = v.string.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < v.sway.length; i++) {
        const lead = i ? v.sway[i - 1] : 0;
        v.sway[i] += (lead - b.vx * 0.035 * i - v.sway[i]) * Math.min(1, dt * 9);
        line.setXY(i, v.sway[i] + Math.sin(now * 2.4 + i * 0.8 + b.id) * 0.012 * i, -b.r * 1.2 - i * 0.075);
      }
      line.needsUpdate = true;
      // The shadow is how you judge where a balloon will land, so it tightens as it falls.
      const high = Math.min(1, b.y / STAGE.top);
      v.shadow.position.set(b.x, 0.012, 0); v.shadow.scale.setScalar(b.r * (2.2 + high * 1.6));
      (v.shadow.material as THREE.MeshBasicMaterial).opacity = 0.95 - high * 0.55;
    }
    for (const [id, v] of this.balloons) if (!seen.has(id)) {
      v.g.removeFromParent(); v.shadow.removeFromParent(); v.mat.dispose(); v.string.geometry.dispose(); this.balloons.delete(id);
    }

    while (this.shadows.length < feet.length) { const s = this.makeShadow(); this.shadows.push(s); this.scene.add(s); }
    this.shadows.forEach((s, i) => {
      s.visible = i < feet.length; if (!s.visible) return;
      s.position.set(feet[i].x, 0.01, 0); s.scale.setScalar(Math.max(0.5, 1.15 - feet[i].y));
    });

    let lit = 0;
    for (const l of this.lanterns) {
      l.glowAmount += ((l.lit ? 1 : 0) - l.glowAmount) * Math.min(1, dt * 5); lit += l.glowAmount;
      l.swing *= Math.exp(-dt * 0.9);
      l.group.rotation.z = Math.sin(now * 1.1 + l.x) * 0.012 + Math.sin(now * 5) * l.swing * 0.09;
      l.paper.emissiveIntensity = l.glowAmount * 0.85 + (l.lit ? Math.sin(now * 9 + l.x * 5) * 0.08 : 0);
      (l.halo.material as THREE.SpriteMaterial).opacity = l.glowAmount * 0.75 + (l.lit ? 0 : 0.1 + Math.sin(now * 3) * 0.06);
    }
    this.warm.intensity = this.lanterns.length ? (lit / this.lanterns.length) * 16 : 0;

    for (const f of this.flies) {
      f.s.position.set(f.x + Math.sin(now * 0.4 + f.p) * 0.7, f.y + Math.sin(now * 0.7 + f.p * 2) * 0.3, f.z);
      (f.s.material as THREE.SpriteMaterial).opacity = Math.max(0, Math.sin(now * 1.7 + f.p * 3)) * 0.9;
    }
    const { pos, vel, life } = this.bits;
    for (let i = 0; i < life.length; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt; const k = i * 3, drag = Math.exp(-dt * 2.4);
      vel[k] *= drag; vel[k + 1] = vel[k + 1] * drag - 3 * dt; vel[k + 2] *= drag;
      for (let n = 0; n < 3; n++) pos[k + n] += vel[k + n] * dt;
      if (life[i] <= 0) pos[k + 1] = -99;
    }
    const at = this.bits.points.geometry.attributes; at.position.needsUpdate = at.color.needsUpdate = true;

    this.shake *= Math.exp(-dt * 7);
    this.camera.position.set(Math.sin(now * 47) * this.shake, 1.86 + Math.cos(now * 53) * this.shake, 10);
    this.camera.lookAt(this.camera.position.x * 0.5, 1.86, 0);
    this.renderer.render(this.scene, this.camera);

    // The GPU is shared with body tracking. If frames run late, draw fewer pixels.
    this.slow += ((dt > 0.021 ? 1 : 0) - this.slow) * 0.01;
    if (this.slow > 0.5 && this.quality > 0.55) { this.quality -= 0.15; this.slow = 0; this.resize(); }
  }

  private makeShadow() {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.42), new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false }));
    s.rotation.x = -Math.PI / 2; return s;
  }
  private makeBalloon(b: Balloon) {
    const color = BALLOON_COLORS[b.kind][b.id % BALLOON_COLORS[b.kind].length];
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.22, metalness: 0.02, emissive: color, emissiveIntensity: 0.08 });
    const g = new THREE.Group(), body = new THREE.Mesh(balloonGeo, mat), knot = new THREE.Mesh(knotGeo, mat);
    knot.position.y = -b.r * 1.15; g.add(body, knot);
    const shine = new THREE.Mesh(new THREE.CircleGeometry(1, 20), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 }));
    shine.scale.set(0.1 * b.r, 0.2 * b.r, 1); shine.rotation.z = -0.6; shine.position.set(-b.r * 0.42, b.r * 0.45, b.r * 0.86); g.add(shine);
    if (b.kind === "heavy") for (let i = 0; i < 8; i++) { // melon stripes
      const s = new THREE.Mesh(new THREE.TorusGeometry(1.004, 0.035, 6, 30, Math.PI), new THREE.MeshStandardMaterial({ color: 0x1f5b3a, roughness: 0.4 }));
      const h = new THREE.Group(); s.rotation.z = -Math.PI / 2; h.rotation.y = (i / 8) * Math.PI * 2; h.add(s); body.add(h);
    }
    const sway = new Array(9).fill(0);
    const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(27), 3));
    const string = new THREE.Line(sg, new THREE.LineBasicMaterial({ color: 0xf5e9ff, transparent: true, opacity: 0.6 })); string.frustumCulled = false;
    g.add(string);
    const shadow = this.makeShadow(); this.scene.add(g, shadow);
    return { g, body, shadow, string, mat, color, sway };
  }
}
