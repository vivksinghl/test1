import type { Body, Vec } from "./types";

/**
 * Keeps identities stable. MediaPipe returns poses in no fixed order and has no ids, so
 * without this, two players crossing would swap characters.
 */
export interface Track {
  id: number;
  body: Body;
  vel: Vec;
  color?: [number, number, number];
  firstSeen: number;
  lastSeen: number;
}

const FORGET = 4;        // seconds a vanished person is remembered
const GATE = 2.2;        // max cost for a match (roughly torso lengths)

export function colorDistance(a?: number[], b?: number[]): number {
  if (!a || !b) return 0;
  // Compare mostly hue-ish chroma; brightness shifts as people move around a room.
  const la = (a[0] + a[1] + a[2]) / 3, lb = (b[0] + b[1] + b[2]) / 3;
  const c = Math.hypot(a[0] - la - b[0] + lb, a[1] - la - b[1] + lb, a[2] - la - b[2] + lb);
  return Math.min(1, c * 2.5 + Math.abs(la - lb) * 0.8);
}

/** The detector sometimes reports one person twice. Keep the more confident copy. */
export function dedupe(bodies: Body[]): Body[] {
  const conf = (b: Body) => b.vis.reduce((s, v) => s + v, 0);
  const out: Body[] = [];
  for (const b of [...bodies].sort((p, q) => conf(q) - conf(p))) {
    const same = out.some((o) => {
      const u = Math.min(o.torso, b.torso);
      return Math.hypot(o.center.x - b.center.x, o.center.y - b.center.y) < 0.3 * u &&
        Math.hypot(o.joints[0].x - b.joints[0].x, o.joints[0].y - b.joints[0].y) < 0.4 * u;
    });
    if (!same) out.push(b);
  }
  return out;
}

export class Tracker {
  tracks: Track[] = [];
  private nextId = 1;

  update(input: Body[], t: number): Track[] {
    const bodies = dedupe(input);
    this.tracks = this.tracks.filter((k) => t - k.lastSeen < FORGET);

    const cost = this.tracks.map((k) => {
      const gap = t - k.lastSeen;
      const ahead = Math.min(gap, 0.25);
      return bodies.map((b) => {
        const px = k.body.center.x + k.vel.x * ahead, py = k.body.center.y + k.vel.y * ahead;
        const d = Math.hypot(b.center.x - px, b.center.y - py) / k.body.torso;
        const shirt = colorDistance(k.color, b.color);
        // After a gap, position alone proves nothing: a stranger may be standing there now.
        if (gap > 0.3 && shirt > 0.35) return Infinity;
        const c = d / (1 + gap * 2) + Math.abs(Math.log(b.torso / k.body.torso)) * 0.8 +
          shirt * 1.6;
        return c < GATE ? c : Infinity;
      });
    });

    const match = assign(cost, bodies.length);
    const used = new Set<number>();
    this.tracks.forEach((k, i) => {
      const bi = match[i];
      if (bi < 0) return;
      used.add(bi);
      const b = bodies[bi];
      const dt = Math.max(1e-3, t - k.lastSeen);
      const a = dt > 0.3 ? 1 : 0.4;
      k.vel = dt > 0.3 ? { x: 0, y: 0 } : {
        x: k.vel.x + ((b.center.x - k.body.center.x) / dt - k.vel.x) * a,
        y: k.vel.y + ((b.center.y - k.body.center.y) / dt - k.vel.y) * a,
      };
      if (b.color) {
        k.color = k.color
          ? [0, 1, 2].map((n) => k.color![n] + (b.color![n] - k.color![n]) * 0.04) as [number, number, number]
          : [...b.color];
      }
      k.body = b;
      k.lastSeen = t;
    });
    bodies.forEach((b, i) => {
      if (used.has(i)) return;
      this.tracks.push({
        id: this.nextId++, body: b, vel: { x: 0, y: 0 }, color: b.color && [...b.color],
        firstSeen: t, lastSeen: t,
      });
    });
    return this.tracks;
  }
}

/** Cheapest overall matching, by exhaustive search. There are never more than a handful of
 *  people, and unlike greedy matching it can't steal one player's body for another. */
export function assign(cost: number[][], cols: number): number[] {
  const MISS = GATE;
  let best = Infinity;
  let bestPick: number[] = cost.map(() => -1);
  const pick: number[] = [];
  const used = new Array(cols).fill(false);
  const go = (row: number, sum: number) => {
    if (sum >= best) return;
    if (row === cost.length) { best = sum; bestPick = [...pick]; return; }
    for (let c = 0; c < cols; c++) {
      if (used[c] || cost[row][c] === Infinity) continue;
      used[c] = true; pick.push(c);
      go(row + 1, sum + cost[row][c]);
      used[c] = false; pick.pop();
    }
    pick.push(-1); go(row + 1, sum + MISS); pick.pop();
  };
  go(0, 0);
  return bestPick;
}
