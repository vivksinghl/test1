import type { PoseFrame, RawPose } from "./types";

/** A synthetic person. Drives tests, and `?sim` play without a camera. */
export interface Puppet {
  x: number;       // 0..1 across the image, already mirrored (0 = left of screen)
  feet: number;    // image y of the floor line
  torso: number;   // image-height units
  lift: number;    // jump height, torso lengths
  handL: [number, number]; // relative to hips, torso lengths, y up
  handR: [number, number];
  color?: [number, number, number];
}

export const puppet = (o: Partial<Puppet> = {}): Puppet => ({
  x: 0.5, feet: 0.92, torso: 0.2, lift: 0, handL: [-0.75, 0.1], handR: [0.75, 0.1], ...o,
});

export function render(p: Puppet, aspect: number, noise = 0, rnd = Math.random): RawPose {
  const lm = new Float32Array(33 * 3);
  const hipY = p.feet - (1.65 + p.lift) * p.torso, cx = p.x * aspect;
  const n = () => noise ? (rnd() + rnd() + rnd() - 1.5) * noise * p.torso : 0;
  const put = (i: number, x: number, y: number) => {
    lm[i * 3] = 1 - (cx + x * p.torso + n()) / aspect;
    lm[i * 3 + 1] = hipY - y * p.torso + n();
    lm[i * 3 + 2] = 0.95;
  };
  for (let i = 0; i < 33; i++) put(i, 0, 1.5);
  put(0, 0, 1.5); put(7, -0.13, 1.52); put(8, 0.13, 1.52);
  put(11, -0.34, 1); put(12, 0.34, 1);
  for (const [s, e, w, f, h, side] of [[11, 13, 15, 19, p.handL, -1], [12, 14, 16, 20, p.handR, 1]] as const) {
    void s;
    put(e, side * 0.34 + (h[0] - side * 0.34) * 0.5 + side * 0.1, 1 + (h[1] - 1) * 0.5 - 0.08);
    put(w, h[0], h[1]); put(f, h[0], h[1]);
  }
  put(23, -0.18, 0); put(24, 0.18, 0); put(25, -0.2, -0.8); put(26, 0.2, -0.8);
  put(27, -0.22, -1.6); put(28, 0.22, -1.6);
  return { lm, color: p.color };
}

/** Plays back puppet motion as a camera would report it: late, noisy and at camera rate. */
export class SimSource {
  puppets: Puppet[] = [];
  fps = 30;
  delay = 0.09;
  noise = 0.015;
  private queue: PoseFrame[] = [];
  private next = 0;

  poll(now: number): PoseFrame[] {
    if (now >= this.next) {
      this.next = now + 1 / this.fps - 0.004;
      this.queue.push({
        arrival: now + this.delay, inferMs: 8, aspect: 16 / 9, luma: 0.5,
        poses: this.puppets.map((p) => render(p, 16 / 9, this.noise)),
      });
    }
    const out: PoseFrame[] = [];
    while (this.queue.length && this.queue[0].arrival <= now) out.push(this.queue.shift()!);
    return out;
  }
}
