import type { PlayerRig } from "../vision/player";
import { J, type Vec } from "../vision/types";

export const STAGE = { left: -3.3, right: 3.3, top: 3.75 };

export interface Balloon {
  id: number;
  kind: Kind;
  x: number; y: number; vx: number; vy: number; r: number;
  /** Seconds spent resting on the floor. It pops only once the grace period runs out. */
  floor: number;
  squash: number;
  tilt: number;
  lastHit: number;
  lastTouch: number;
  /** Passive touches since the last real bop. */
  grazes: number;
  lastPlayer: number;
  hits: number;
  history: { t: number; x: number; y: number }[];
}
export type Kind = "plain" | "heavy" | "tiny" | "gold";
export const KINDS: Record<Kind, { r: number; fall: number; points: number }> = {
  plain: { r: 0.36, fall: 1, points: 1 },
  heavy: { r: 0.45, fall: 1.4, points: 2 },
  tiny: { r: 0.25, fall: 1.1, points: 2 },
  gold: { r: 0.3, fall: 1.15, points: 5 },
};

export interface Difficulty { name: string; fall: number; reach: number }
export const DIFFICULTY: Record<string, Difficulty> = {
  little: { name: "Little ones", fall: 0.6, reach: 1.5 },
  easy: { name: "Easy", fall: 0.8, reach: 1.2 },
  wild: { name: "Wild", fall: 1.15, reach: 1 },
};

export interface Hit { balloon: Balloon; player: number; part: Part; active: boolean; save: boolean; rewound: boolean; at: Vec }
export type Part = "hand" | "head" | "foot" | "body";

interface Collider { part: Part; key: number; a: number; b: number; r: number }
const COLLIDERS: Collider[] = [
  { part: "hand", key: 0, a: J.haL, b: J.haL, r: 0.2 },
  { part: "hand", key: 1, a: J.haR, b: J.haR, r: 0.2 },
  { part: "head", key: 2, a: J.head, b: J.head, r: 0.28 },
  { part: "foot", key: 3, a: J.anL, b: J.anL, r: 0.17 },
  { part: "foot", key: 4, a: J.anR, b: J.anR, r: 0.17 },
  { part: "body", key: 5, a: J.elL, b: J.haL, r: 0.09 },
  { part: "body", key: 6, a: J.elR, b: J.haR, r: 0.09 },
  { part: "body", key: 7, a: J.shL, b: J.hipR, r: 0.16 },
  { part: "body", key: 8, a: J.knL, b: J.anL, r: 0.09 },
  { part: "body", key: 9, a: J.knR, b: J.anR, r: 0.09 },
];

const GRAVITY = 2.3;
const FALL_DRAG = 2.9;  // terminal speed about 0.9 units/s: floaty, but it does come down
const RISE_DRAG = 0.36;
const HISTORY = 1.6;
const COOLDOWN = 0.22;
/** Rewinding further than this would award hits the player can no longer connect to a swing. */
export const MAX_REWIND = 0.45;

const isActive = (part: Part, v: Vec) => part !== "body" && Math.hypot(v.x, v.y) > 0.9;

const lerp = (a: Vec, b: Vec, k: number): Vec => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
function closest(a: Vec, b: Vec, p: Vec): Vec {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  return l < 1e-9 ? a : lerp(a, b, Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)));
}

export class World {
  balloons: Balloon[] = [];
  difficulty = DIFFICULTY.easy;
  wind = 0;
  /** Versus mode: a hedge at x=0. */
  hedge = 0;
  loopLag = 0.09;
  onHit: (h: Hit) => void = () => {};
  onPop: (b: Balloon) => void = () => {};
  onBounce: (b: Balloon) => void = () => {};
  private nextId = 1;
  private prev = new Map<PlayerRig, Vec[]>();
  private lastSample = new Map<PlayerRig, number>();

  spawn(kind: Kind, x: number, y = STAGE.top - 0.3): Balloon {
    const b: Balloon = {
      id: this.nextId++, kind, x, y, vx: 0, vy: -0.2, r: KINDS[kind].r, floor: 0, squash: 0, tilt: 0,
      lastHit: -99, lastTouch: -99, grazes: 0, lastPlayer: -1, hits: 0, history: [],
    };
    this.balloons.push(b);
    return b;
  }

  clear() { this.balloons = []; this.prev.clear(); this.lastSample.clear(); }

  /** A late-arriving swing must be able to save a balloon that already touched down. */
  get floorGrace() { return Math.max(0.15, Math.min(MAX_REWIND, this.loopLag) + 0.1); }

  step(dt: number, now: number, players: { index: number; rig: PlayerRig; present: boolean }[]) {
    const STEPS = 3;
    const live = players.filter((p) => p.present);
    for (let i = 1; i <= STEPS; i++) {
      for (const b of this.balloons) this.integrate(b, dt / STEPS);
      for (const p of live) {
        const from = this.prev.get(p.rig) ?? p.rig.joints;
        const pose = p.rig.joints.map((j, n) => lerp(from[n], j, i / STEPS));
        for (const b of this.balloons) {
          this.collide(b, p.index, pose, from, p.rig.joints, p.rig.velocity, dt, now, b.x, b.y, false);
        }
      }
    }
    for (const p of players) this.prev.set(p.rig, p.rig.joints.map((j) => ({ ...j })));

    for (const p of live) this.rewind(p.index, p.rig, now);

    for (const b of [...this.balloons]) {
      b.history.push({ t: now, x: b.x, y: b.y });
      while (b.history[0].t < now - HISTORY) b.history.shift();
      if (b.floor > this.floorGrace) {
        this.balloons.splice(this.balloons.indexOf(b), 1);
        this.onPop(b);
      }
    }
  }

  private integrate(b: Balloon, dt: number) {
    const fall = this.difficulty.fall * KINDS[b.kind].fall;
    const drag = b.vy < 0 ? FALL_DRAG / (fall * fall) : RISE_DRAG;
    b.vy += (-GRAVITY - drag * b.vy * Math.abs(b.vy)) * dt;
    b.vx += (this.wind - b.vx * 0.75) * dt;
    b.x += b.vx * dt; b.y += b.vy * dt;
    b.squash *= Math.exp(-dt * 7);
    b.tilt += (-b.vx * 0.12 - b.tilt) * Math.min(1, dt * 5);

    if (b.x < STAGE.left + b.r) { b.x = STAGE.left + b.r; b.vx = Math.abs(b.vx) * 0.7 + 0.2; this.onBounce(b); }
    if (b.x > STAGE.right - b.r) { b.x = STAGE.right - b.r; b.vx = -Math.abs(b.vx) * 0.7 - 0.2; this.onBounce(b); }
    if (b.y > STAGE.top - b.r) { b.y = STAGE.top - b.r; b.vy = Math.min(0, -b.vy * 0.25); }
    if (this.hedge) {
      const c = closest({ x: 0, y: 0 }, { x: 0, y: this.hedge }, b);
      const dx = b.x - c.x, dy = b.y - c.y, d = Math.hypot(dx, dy), min = b.r + 0.14;
      if (d < min) {
        const nx = d > 1e-6 ? dx / d : 1, ny = d > 1e-6 ? dy / d : 0;
        b.x = c.x + nx * min; b.y = c.y + ny * min;
        const vn = b.vx * nx + b.vy * ny;
        if (vn < 0) { b.vx -= 1.5 * vn * nx; b.vy -= 1.5 * vn * ny; }
        b.vx += (b.x >= 0 ? 1 : -1) * dt * 1.5; // never balance on top
      }
    }
    if (b.y <= b.r) {
      if (b.floor === 0) b.squash = 0.35;
      b.y = b.r; b.vy = 0; b.vx *= Math.exp(-dt * 6); b.floor += dt;
    }
  }

  /** Tests one pose against a balloon drawn at (bx, by), which may be a past position. */
  private collide(b: Balloon, player: number, pose: Vec[], from: Vec[], to: Vec[], vel: Vec[], span: number,
    now: number, bx: number, by: number, rewound: boolean): boolean {
    if (now - b.lastHit < COOLDOWN) return false;
    let best: { c: Collider; n: Vec; v: Vec; at: Vec } | null = null, bestGap = 0;
    for (const c of COLLIDERS) {
      const at = closest(pose[c.a], pose[c.b], { x: bx, y: by });
      const dx = bx - at.x, dy = by - at.y, d = Math.hypot(dx, dy);
      const reach = (c.part === "body" ? c.r : c.r * this.difficulty.reach) + b.r;
      const gap = d - reach - (c.part === "hand" ? 0.03 : 0);
      if (gap < bestGap) {
        bestGap = gap;
        const s = Math.max(span, 1e-3);
        let v = { x: (to[c.b].x - from[c.b].x) / s, y: (to[c.b].y - from[c.b].y) / s };
        // Between camera samples a drawn hand can stall for a frame. Trust the measured swing.
        const m = vel[c.b];
        if (Math.hypot(m.x, m.y) > Math.hypot(v.x, v.y)) v = m;
        best = { c, at, v, n: d > 1e-6 ? { x: dx / d, y: dy / d } : { x: 0, y: 1 } };
      }
    }
    if (!best) return false;
    // A graze must never use up the real swing that follows it a moment later.
    const active = isActive(best.c.part, best.v);
    if (!active && (rewound || b.grazes >= 2 || now - b.lastTouch < COOLDOWN)) return false;
    this.bop(b, player, best.c.part, best.n, best.v, best.at, now, rewound);
    return true;
  }

  private bop(b: Balloon, player: number, part: Part, n: Vec, v: Vec, at: Vec, now: number, rewound: boolean) {
    const speed = Math.min(9, Math.hypot(v.x, v.y));
    const active = isActive(part, v);
    if (!active) {
      // Slide off to the side, twice at most. If it bounced, standing still (or cradling it
      // between head and hands) would keep it up forever.
      const side = Math.abs(n.x) > 0.05 ? Math.sign(n.x) : b.id % 2 ? 1 : -1;
      b.vx = side * Math.max(1.5, Math.abs(b.vx)); b.vy = Math.min(b.vy * 0.3, 0) + Math.max(0, n.y) * 0.5;
      b.squash = 0.15; b.lastTouch = now; b.grazes++;
      this.onHit({ balloon: b, player, part, active, save: false, rewound, at });
      return;
    }
    const power = Math.min(5.4, 3.1 + speed * 0.32);
    const k = Math.min(1, speed / 4) * 0.8;
    const m = Math.max(1e-6, Math.hypot(v.x, v.y));
    let dx = n.x * 0.55 + (v.x / m) * k, dy = n.y * 0.4 + Math.max(-0.1, v.y / m) * k + 0.75;
    if (this.hedge) dx += b.x < 0 ? 0.35 : -0.35;
    else if (Math.abs(b.x) > 2.2) dx -= Math.sign(b.x) * 0.3; // keep the game on the rug
    dy = Math.max(dy, Math.abs(dx) * 0.6, 0.3);
    const l = Math.hypot(dx, dy);
    const save = b.floor > 0 || b.y < b.r + 0.18;
    b.vx = (dx / l) * power; b.vy = (dy / l) * power;
    b.floor = 0; b.squash = 0.5;
    b.lastTouch = b.lastHit = now; b.grazes = 0; b.lastPlayer = player; b.hits++;
    this.onHit({ balloon: b, player, part, active, save, rewound, at });
  }

  /**
   * Lag compensation, borrowed from online shooters. A camera sample shows the player as
   * they were `loopLag` ago, swinging at the balloon as it was drawn then. If that swing
   * connected with that balloon, it counts, even though the balloon has since moved on.
   */
  private rewind(player: number, rig: PlayerRig, now: number) {
    if (this.lastSample.get(rig) === rig.sampleTime) return;
    this.lastSample.set(rig, rig.sampleTime);
    const span = rig.sampleTime - rig.prevSampleTime;
    if (span <= 0 || span > 0.2) return;
    const lag = Math.min(MAX_REWIND, this.loopLag);
    for (const b of this.balloons) {
      for (let i = 1; i <= 4; i++) {
        const seen = rig.prevSampleTime + (span * i) / 4 - lag;
        if (b.lastHit > seen - 0.05) continue; // already answered since then
        const past = at(b, seen);
        if (!past) continue;
        const pose = rig.sample.map((j, n) => lerp(rig.prevSample[n], j, i / 4));
        if (this.collide(b, player, pose, rig.prevSample, rig.sample, rig.velocity, span, now, past.x, past.y, true)) break;
      }
    }
  }
}

function at(b: Balloon, t: number): Vec | null {
  const h = b.history;
  if (!h.length || t < h[0].t || t > h[h.length - 1].t) return null;
  let i = h.length - 1;
  while (i > 0 && h[i - 1].t > t) i--;
  const a = h[Math.max(0, i - 1)], c = h[i];
  return lerp(a, c, c.t === a.t ? 0 : (t - a.t) / (c.t - a.t));
}
