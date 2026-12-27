import { anyHandUp, handsUp } from "./body";
import { PlayerRig } from "./player";
import { colorDistance, type Track, Tracker } from "./tracker";
import { toBody } from "./body";
import type { PoseFrame } from "./types";

export interface Slot {
  index: number;
  rig: PlayerRig;
  trackId: number | null;
  color?: [number, number, number];
  joinedAt: number;
}

const JOIN_HOLD = 0.6;
const LOST_AFTER = 0.5;

/**
 * Who is playing. People join on purpose (both hands up) and then own a slot, so someone
 * walking behind the sofa can't take over a character mid-game.
 */
export class Roster {
  slots: Slot[] = [];
  /** 0..1 progress of the join gesture, by track id. */
  joining = new Map<number, number>();
  open = true;
  maxPlayers = 2;
  aspect = 16 / 9;
  tracker = new Tracker();
  onJoin: (s: Slot) => void = () => {};
  private last = 0;

  constructor(public left: number, public right: number) {}

  reset() { this.slots = []; this.joining.clear(); }

  isLost(s: Slot, t: number) { return t - s.rig.lastSeen > LOST_AFTER; }

  /** How many bodies to ask the detector for. MediaPipe re-runs its slow person detector on
   *  every frame while it finds fewer people than requested, so never ask for spares. */
  wantedPoses(t: number): number {
    if (this.open) return this.maxPlayers;
    const lost = this.slots.some((s) => t - s.rig.lastSeen > 0.7);
    // With someone missing, a bystander may be holding their place. Look for one more.
    return Math.max(1, Math.min(5, this.slots.length + (lost ? 1 : 0)));
  }

  ingest(f: PoseFrame) {
    const t = f.arrival;
    const dt = Math.min(0.2, t - this.last);
    this.last = t;
    this.aspect = f.aspect;
    const bodies = f.poses.map((p) => toBody(p, f.aspect)).filter((b) => b !== null);
    const live = this.tracker.update(bodies, t).filter((k) => k.lastSeen === t);

    for (const s of this.slots) {
      const k = live.find((k) => k.id === s.trackId);
      if (k) { s.rig.update(k.body, t, f.aspect); s.color = k.color; }
    }

    const free = live.filter((k) => !this.slots.some((s) => s.trackId === k.id));
    for (const k of free) {
      const lost = this.slots.filter((s) => this.isLost(s, t));
      if (lost.length) {
        // Someone came back: same shirt, or they put a hand up to say "that's me".
        const s = lost.sort((a, b) => colorDistance(a.color, k.color) - colorDistance(b.color, k.color))[0];
        const known = !!s.color && !!k.color && colorDistance(s.color, k.color) < 0.22;
        if ((known && t - k.firstSeen > 0.25) || anyHandUp(k.body)) {
          s.trackId = k.id;
          s.rig.update(k.body, t, f.aspect);
          continue;
        }
      }
      if (this.open && this.slots.length < this.maxPlayers) this.tryJoin(k, t, dt, f.aspect);
    }
    for (const id of [...this.joining.keys()]) if (!free.some((k) => k.id === id)) this.joining.delete(id);
  }

  private tryJoin(k: Track, t: number, dt: number, aspect: number) {
    const p = (this.joining.get(k.id) ?? 0) + (handsUp(k.body) ? dt / JOIN_HOLD : -dt * 2);
    if (p < 1) { this.joining.set(k.id, Math.max(0, p)); return; }
    this.join(k, t, aspect);
  }

  join(k: Track, t: number, aspect: number) {
    this.joining.delete(k.id);
    const used = new Set(this.slots.map((s) => s.index));
    let index = 0;
    while (used.has(index)) index++;
    const slot: Slot = { index, rig: new PlayerRig(this.left, this.right), trackId: k.id, color: k.color, joinedAt: t };
    slot.rig.update(k.body, t, aspect);
    this.slots.push(slot);
    this.onJoin(slot);
  }
}
