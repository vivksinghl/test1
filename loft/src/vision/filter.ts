import type { Vec } from "./types";

/**
 * Speed-adaptive joint filter (after the One Euro filter, Casiez et al. 2012) plus forward
 * prediction. A still hand is smoothed hard (jitter is what you notice); a fast hand is
 * barely smoothed (lag is what you notice).
 *
 * Units are torso lengths and seconds, so the tuning is the same for a toddler far from
 * the camera and an adult close to it.
 */
export interface FilterTuning {
  minCutoff: number; // Hz at rest
  beta: number;      // extra Hz per torso/s of speed
  dCutoff: number;   // Hz for the velocity estimate
  tau: number;       // s; how quickly a prediction stops trusting the current velocity
}
// Chosen by scripts/tune-filter.ts: waving-hand error vs still-hand jitter vs overshoot.
export const TUNING: FilterTuning = { minCutoff: 1.5, beta: 2, dCutoff: 10, tau: 0.12 };
/** Below this speed (torso/s) apparent motion is landmark noise, so don't extrapolate it. */
const STILL = 0.7, MOVING = 2.2;

/** Prediction further ahead than this is mostly guesswork: it overshoots when a hand stops. */
export const MAX_PREDICT = 0.13;
const MAX_SPEED = 28; // torso/s; faster than this is a mis-detection, not a person

const alpha = (cutoff: number, dt: number) => {
  const r = 2 * Math.PI * cutoff * dt;
  return r / (r + 1);
};

export class JointFilter {
  pos: Vec = { x: 0, y: 0 };
  vel: Vec = { x: 0, y: 0 };
  private rawPrev: Vec = { x: 0, y: 0 };
  private t = -1;
  private rejected = false;
  private confidence = 0; // 0..1: is this real motion worth extrapolating?
  private ownLag = 0;     // s; delay added by the smoothing itself

  constructor(private tuning = TUNING) {}

  reset() { this.t = -1; }

  /** @param conf landmark visibility 0..1 @param unit torso length in the units of `p` */
  update(p: Vec, conf: number, t: number, unit: number) {
    if (this.t < 0 || t - this.t > 0.5) {
      this.pos = { ...p }; this.rawPrev = { ...p }; this.vel = { x: 0, y: 0 };
      this.t = t; this.rejected = false;
      return;
    }
    const dt = t - this.t;
    if (dt <= 0) return;

    // One wild frame is dropped. Two in a row means the hand really is over there.
    const jump = Math.hypot(p.x - this.pos.x, p.y - this.pos.y) / unit;
    if (jump / dt > MAX_SPEED && !this.rejected) { this.rejected = true; return; }
    this.rejected = false;
    this.t = t;

    // Fast hands blur and lose confidence exactly when they matter, so low confidence
    // reduces trust but never to zero.
    const trust = 0.35 + 0.65 * Math.min(1, Math.max(0, conf) / 0.6);
    const av = alpha(this.tuning.dCutoff, dt) * trust;
    this.vel.x += ((p.x - this.rawPrev.x) / dt - this.vel.x) * av;
    this.vel.y += ((p.y - this.rawPrev.y) / dt - this.vel.y) * av;
    this.rawPrev = { ...p };

    const speed = Math.hypot(this.vel.x, this.vel.y) / unit;
    const cutoff = this.tuning.minCutoff + this.tuning.beta * Math.max(0, speed - STILL);
    this.confidence = Math.min(1, Math.max(0, (speed - STILL) / (MOVING - STILL)));
    this.ownLag = 1 / (2 * Math.PI * cutoff);
    const a = alpha(cutoff, dt) * trust;
    this.pos.x += (p.x - this.pos.x) * a;
    this.pos.y += (p.y - this.pos.y) * a;
  }

  /** Where the joint should be `lead` seconds after its last sample. Velocity decays with
   *  distance, so a wrong guess stays small. */
  predict(lead: number): Vec {
    if (lead <= 0) return { ...this.pos };
    const { tau } = this.tuning;
    const h = Math.min(MAX_PREDICT, lead) + Math.min(0.03, this.ownLag);
    const k = tau * (1 - Math.exp(-h / tau)) * this.confidence;
    return { x: this.pos.x + this.vel.x * k, y: this.pos.y + this.vel.y * k };
  }
}
