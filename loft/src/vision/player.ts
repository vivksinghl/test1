import { JointFilter } from "./filter";
import { J, JOINTS, type Body, type Vec } from "./types";

export const TORSO = 0.62;       // avatar shoulder-to-hip, world units
export const HIP_HEIGHT = 0.98;  // avatar standing hip height
const JUMP_GAIN = 1.7;
const PLAY_SPAN = 0.78;          // fraction of the camera view that maps to the whole stage

/** Turns one tracked body into a stage character. World space: x right, y up, floor at 0. */
export class PlayerRig {
  joints: Vec[] = Array.from({ length: JOINTS }, () => ({ x: 0, y: 1 }));
  /** Joints at the last camera sample, without prediction (used for lag-compensated hits). */
  sample: Vec[] = Array.from({ length: JOINTS }, () => ({ x: 0, y: 1 }));
  prevSample: Vec[] = Array.from({ length: JOINTS }, () => ({ x: 0, y: 1 }));
  /** World-space joint velocity, holding a swing's peak briefly: at full stretch a hand is
   *  momentarily still, and that is often the instant it meets the balloon. */
  velocity: Vec[] = Array.from({ length: JOINTS }, () => ({ x: 0, y: 0 }));
  sampleTime = 0;
  prevSampleTime = 0;
  lastSeen = -99;
  legsVisible = true;
  airborne = false;

  /** Keeps the hips inside this range (each side of the hedge, say). */
  limits: [number, number] = [-99, 99];

  private rel = Array.from({ length: JOINTS }, () => new JointFilter());
  private root = new JointFilter({ minCutoff: 2.5, beta: 3, dCutoff: 5, tau: 0.16 });
  private torso = 0;
  private baseHip = 0;
  private legConf = 1;
  private started = false;

  constructor(public minX: number, public maxX: number) {}

  update(b: Body, arrival: number, aspect: number) {
    const dt = Math.min(0.2, arrival - this.sampleTime);
    if (!this.started || arrival - this.lastSeen > 1) {
      this.torso = b.torso;
      this.baseHip = b.center.y;
      this.root.reset();
      this.rel.forEach((f) => f.reset());
    }

    // Body size changes slowly (walking nearer), but leaning foreshortens it quickly.
    this.torso += (b.torso - this.torso) * (1 - Math.exp(-dt / (b.torso > this.torso ? 0.5 : 2)));

    // The standing hip line follows walking toward/away from the camera, but holds still
    // during a jump, so a jump is never absorbed as "the player got taller".
    const lift = (this.baseHip - b.center.y) / this.torso;
    this.airborne = lift > 0.16;
    const tau = this.airborne ? 6 : lift < -0.3 ? 4 : 0.9;
    this.baseHip += (b.center.y - this.baseHip) * (1 - Math.exp(-dt / tau));

    this.root.update(b.center, 1, arrival, this.torso);
    for (let i = 0; i < JOINTS; i++) {
      this.rel[i].update(
        { x: b.joints[i].x - b.center.x, y: b.joints[i].y - b.center.y },
        b.vis[i], arrival, this.torso);
    }
    const legs = Math.min(b.vis[J.knL] + b.vis[J.knR], b.vis[J.anL] + b.vis[J.anR]) / 2;
    this.legConf += (legs - this.legConf) * 0.1;
    this.legsVisible = this.legConf > (this.legsVisible ? 0.35 : 0.5);

    this.prevSample = this.sample;
    this.prevSampleTime = this.sampleTime;
    this.sample = this.pose(0, aspect);
    this.sampleTime = arrival;
    const s = TORSO / this.torso, sx = (this.maxX - this.minX) / PLAY_SPAN / aspect;
    const fade = Math.exp(-dt / 0.09);
    this.velocity = this.rel.map((f, i) => {
      const v = { x: this.root.vel.x * sx + f.vel.x * s, y: -this.root.vel.y * s * JUMP_GAIN - f.vel.y * s };
      const held = { x: this.velocity[i].x * fade, y: this.velocity[i].y * fade };
      return Math.hypot(held.x, held.y) > Math.hypot(v.x, v.y) ? held : v;
    });
    if (!this.started || arrival - this.lastSeen > 0.4) {
      this.prevSample = this.sample; this.prevSampleTime = arrival;
      this.joints = this.sample.map((p) => ({ ...p }));
      this.started = true;
    }
    this.lastSeen = arrival;
  }

  /** Called every rendered frame. `lead` = seconds between the sample and what the player
   *  is doing at the moment this frame lights up on the TV. */
  advance(dt: number, lead: number, aspect: number) {
    const target = this.pose(lead, aspect);
    // Hides the small correction when a new sample disagrees with the prediction.
    const a = 1 - Math.exp(-dt / 0.014);
    for (let i = 0; i < JOINTS; i++) {
      this.joints[i].x += (target[i].x - this.joints[i].x) * a;
      this.joints[i].y += (target[i].y - this.joints[i].y) * a;
    }
  }

  private pose(lead: number, aspect: number): Vec[] {
    const r = this.root.predict(lead);
    const s = TORSO / this.torso;
    const u = (r.x / aspect - 0.5) / PLAY_SPAN + 0.5;
    const at = this.minX + Math.min(1, Math.max(0, u)) * (this.maxX - this.minX);
    const x = Math.min(this.limits[1], Math.max(this.limits[0], at));
    const y = Math.max(0.35, HIP_HEIGHT + (this.baseHip - r.y) * s * JUMP_GAIN);
    const out = this.rel.map((f) => {
      const p = f.predict(lead);
      return { x: x + p.x * s, y: Math.max(0.05, y - p.y * s) };
    });
    // Sitting on a sofa or too close: invent sensible legs instead of flailing ones.
    if (!this.legsVisible) {
      const foot = Math.max(0.06, y - HIP_HEIGHT);
      for (const [hip, kn, an, side] of [[J.hipL, J.knL, J.anL, -1], [J.hipR, J.knR, J.anR, 1]]) {
        out[an] = { x: out[hip].x + side * 0.05, y: foot };
        out[kn] = { x: out[hip].x + side * 0.07, y: (out[hip].y + foot) / 2 };
      }
    }
    return out;
  }
}
