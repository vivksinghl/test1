import * as THREE from "three";
import type { PlayerRig } from "../vision/player";
import { J, type Vec } from "../vision/types";

/** The Seedlings: acorn-capped garden sprites with leaf capes, one colour per player slot. */
export const CAST = [
  { name: "Ember", body: 0xf5dcc0, suit: 0xe2583c, cap: 0x7a3b2e, leaf: 0xf5a43a, css: "#ff8d70" },
  { name: "Brook", body: 0xd9ecd0, suit: 0x1f8f94, cap: 0x24485e, leaf: 0x8fdc8b, css: "#5fd6cd" },
  { name: "Quince", body: 0xf7e3ae, suit: 0xd99a1c, cap: 0x6b4a24, leaf: 0xf0708f, css: "#ffd166" },
  { name: "Plum", body: 0xe6d3f2, suit: 0x7d4fc0, cap: 0x43285f, leaf: 0x6fd0b0, css: "#c39bf5" },
];

const ball = new THREE.SphereGeometry(1, 28, 20);
const dome = new THREE.SphereGeometry(1, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2);
const pear = new THREE.LatheGeometry(Array.from({ length: 25 }, (_, i) => {
  const a = (i / 24) * Math.PI, y = -Math.cos(a);
  return new THREE.Vector2(Math.max(0.001, Math.sin(a) * (1 - 0.28 * y)), y);
}), 28);
const tube = new THREE.CylinderGeometry(1, 1, 1, 14, 1, true);
const leafShape = new THREE.Shape();
leafShape.moveTo(0, 0);
leafShape.bezierCurveTo(0.16, 0.1, 0.14, 0.32, 0, 0.44);
leafShape.bezierCurveTo(-0.14, 0.32, -0.16, 0.1, 0, 0);
const leafGeo = new THREE.ShapeGeometry(leafShape, 10);
const UP = new THREE.Vector3(0, 1, 0);

export class Character {
  group = new THREE.Group();
  private mats: THREE.MeshStandardMaterial[] = [];
  private torso: THREE.Mesh; private cape = new THREE.Group(); private head = new THREE.Group();
  private hands: THREE.Mesh[] = []; private feet: THREE.Mesh[] = [];
  private bones: { m: THREE.Mesh; a: number; b: number }[] = [];
  private knobs: { m: THREE.Mesh; j: number }[] = [];
  private eyes: THREE.Mesh[] = []; private leaves = new THREE.Group();
  private sway = 0; private swayV = 0; private lastX = 0; private blink = 2;
  private d = new THREE.Vector3();
  private shown = 0;

  constructor(slot: number) {
    const c = CAST[slot % CAST.length];
    const mat = (color: number, rough = 0.75) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: rough, transparent: true });
      this.mats.push(m); return m;
    };
    const body = mat(c.body), suit = mat(c.suit), cap = mat(c.cap, 0.9), dark = mat(0x2a1b33, 0.3), leaf = mat(c.leaf);
    leaf.side = THREE.DoubleSide;
    const add = (g: THREE.BufferGeometry, m: THREE.Material, to: THREE.Object3D = this.group) => {
      const o = new THREE.Mesh(g, m); to.add(o); return o;
    };
    this.torso = add(pear, suit);
    // A collar of overlapping leaves, pointing down from the neck.
    for (let i = -3; i <= 3; i++) {
      const l = add(leafGeo, leaf, this.cape);
      l.rotation.set(0.25, 0, Math.PI + i * 0.36); l.position.set(i * 0.055, 0, 0.27 - Math.abs(i) * 0.03); l.scale.setScalar(0.72);
    }
    this.group.add(this.cape);
    for (const [a, b, r] of [[J.shL, J.elL, 0.085], [J.elL, J.haL, 0.08], [J.shR, J.elR, 0.085], [J.elR, J.haR, 0.08],
      [J.hipL, J.knL, 0.11], [J.knL, J.anL, 0.09], [J.hipR, J.knR, 0.11], [J.knR, J.anR, 0.09]]) {
      const m = add(tube, a <= J.elR ? body : suit); m.scale.set(r, 1, r); this.bones.push({ m, a, b });
    }
    for (const [j, r] of [[J.shL, 0.1], [J.shR, 0.1], [J.elL, 0.084], [J.elR, 0.084], [J.knL, 0.105], [J.knR, 0.105]]) {
      const m = add(ball, j <= J.elR ? body : suit); m.scale.setScalar(r); this.knobs.push({ m, j });
    }
    for (let i = 0; i < 2; i++) {
      const h = add(ball, suit); h.scale.set(0.18, 0.18, 0.13); this.hands.push(h);
      const f = add(ball, cap); f.scale.set(0.16, 0.09, 0.2); this.feet.push(f);
    }
    const skull = add(ball, body, this.head); skull.scale.set(0.33, 0.34, 0.31);
    const lid = add(dome, cap, this.head); lid.scale.set(0.385, 0.27, 0.36); lid.position.y = 0.09;
    const brim = add(new THREE.TorusGeometry(0.365, 0.04, 10, 36), cap, this.head); brim.rotation.x = Math.PI / 2; brim.scale.y = 0.94; brim.position.y = 0.09;
    const stalk = add(new THREE.CylinderGeometry(0.022, 0.035, 0.16, 10), cap, this.head); stalk.position.y = 0.41; stalk.rotation.z = 0.2;
    for (const s of [-1, 1]) {
      const e = add(ball, dark, this.head); e.scale.set(0.042, 0.058, 0.03); e.position.set(s * 0.12, -0.05, 0.285);
      this.eyes.push(e);
      const g = add(ball, mat(0xffffff), this.head); g.scale.setScalar(0.014); g.position.set(s * 0.12 + 0.014, -0.028, 0.314);
      const k = add(ball, leaf, this.head); k.scale.set(0.04, 0.026, 0.015); k.position.set(s * 0.2, -0.13, 0.235);
    }
    const mouth = add(new THREE.TorusGeometry(0.05, 0.012, 8, 14, Math.PI), dark, this.head);
    mouth.rotation.z = Math.PI; mouth.position.set(0, -0.14, 0.283);
    for (const [r, s] of [[0.9, 0.6], [-0.75, 0.75]]) {
      const l = add(leafGeo, leaf, this.leaves); l.rotation.z = r; l.scale.setScalar(s);
    }
    this.leaves.position.y = 0.42; this.head.add(this.leaves);
    this.group.add(this.head);
    this.group.visible = false;
  }

  update(rig: PlayerRig, present: boolean, dt: number) {
    const p = rig.joints;
    this.shown += ((present ? 1 : 0.25) - this.shown) * Math.min(1, dt * 8);
    this.group.visible = true;
    for (const m of this.mats) m.opacity = this.shown;

    const put = (o: THREE.Object3D, v: Vec, z = 0) => o.position.set(v.x, v.y, z);
    const sh = { x: (p[J.shL].x + p[J.shR].x) / 2, y: (p[J.shL].y + p[J.shR].y) / 2 };
    const hip = { x: (p[J.hipL].x + p[J.hipR].x) / 2, y: (p[J.hipL].y + p[J.hipR].y) / 2 };
    const len = Math.max(0.25, Math.hypot(sh.x - hip.x, sh.y - hip.y));
    const lean = Math.atan2(-(sh.x - hip.x), sh.y - hip.y);
    this.torso.position.set((sh.x + hip.x) / 2, (sh.y + hip.y) / 2 + 0.02, 0);
    this.torso.rotation.z = lean; this.torso.scale.set(0.3, len * 0.64, 0.25);
    this.cape.position.set(sh.x, sh.y + 0.06, 0); this.cape.rotation.z = lean;
    for (const { m, a, b } of this.bones) {
      const z = a <= J.elR ? 0.12 : 0;
      this.d.set(p[b].x - p[a].x, p[b].y - p[a].y, 0);
      const l = Math.max(1e-3, this.d.length());
      m.position.set((p[a].x + p[b].x) / 2, (p[a].y + p[b].y) / 2, z);
      m.quaternion.setFromUnitVectors(UP, this.d.divideScalar(l));
      m.scale.y = l;
    }
    for (const { m, j } of this.knobs) put(m, p[j], j <= J.elR ? 0.12 : 0);
    put(this.hands[0], p[J.haL], 0.16); put(this.hands[1], p[J.haR], 0.16);
    put(this.feet[0], { x: p[J.anL].x, y: Math.max(0.08, p[J.anL].y) }, 0.06);
    put(this.feet[1], { x: p[J.anR].x, y: Math.max(0.08, p[J.anR].y) }, 0.06);

    put(this.head, p[J.head], 0.05);
    this.head.rotation.z = Math.max(-0.5, Math.min(0.5, Math.atan2(-(p[J.head].x - sh.x), Math.max(0.2, p[J.head].y - sh.y)))) * 0.8;
    // Leaves trail behind the head on a loose spring.
    const vx = (p[J.head].x - this.lastX) / Math.max(dt, 1e-3); this.lastX = p[J.head].x;
    this.swayV += ((Math.max(-6, Math.min(6, vx)) * 0.16 - this.sway) * 110 - this.swayV * 9) * Math.min(dt, 0.033);
    this.sway += this.swayV * Math.min(dt, 0.033);
    this.leaves.rotation.z = this.sway;
    this.blink -= dt;
    if (this.blink < -0.12) this.blink = 1.5 + Math.random() * 3.5;
    for (const e of this.eyes) e.scale.y = this.blink < 0 ? 0.008 : 0.058;
  }

  dispose() { this.group.removeFromParent(); this.mats.forEach((m) => m.dispose()); }
}
