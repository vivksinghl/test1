import type { Roster, Slot } from "../vision/roster";
import type { Sound } from "./audio";
import { CAST } from "./character";
import { KINDS, World, type Balloon, type Hit, type Kind } from "./physics";
import type { Stage } from "./scene";

export type Mode = "garden" | "hedge";
export type Phase = "lobby" | "count" | "play" | "over";
export interface Hud {
  pop(text: string, x: number, y: number, color?: string, big?: boolean): void;
  banner(title: string, sub?: string): void;
}

/** Lantern layouts, one per night. Later nights reuse the last with more wind. */
const NIGHTS: { x: number; y: number }[][] = [
  [{ x: -1.6, y: 2.9 }, { x: 0, y: 3.15 }, { x: 1.6, y: 2.9 }],
  [{ x: -2.5, y: 2.5 }, { x: -0.8, y: 3.1 }, { x: 0.8, y: 3.1 }, { x: 2.5, y: 2.5 }],
  [{ x: -2.7, y: 3 }, { x: -1.4, y: 2.45 }, { x: 0, y: 3.2 }, { x: 1.4, y: 2.45 }, { x: 2.7, y: 3 }],
  [{ x: -2.8, y: 2.1 }, { x: -1.8, y: 3.1 }, { x: -0.6, y: 2.7 }, { x: 0.6, y: 2.7 }, { x: 1.8, y: 3.1 }, { x: 2.8, y: 2.1 }],
];
const WIN_POINTS = 7;

export class Game {
  phase: Phase = "lobby";
  mode: Mode = "garden";
  world = new World();
  score = 0; hearts = 3; night = 1; combo = 0; bestCombo = 0; saves = 0;
  points: [number, number] = [0, 0];
  best = Number(localStorage.getItem("loft.best") ?? 0);
  newBest = false;
  countdown = 0;
  /** True while everyone has wandered off. The balloons wait for them. */
  paused = false;
  private time = 0; private nextGold = 18; private spawns: { at: number; kind: Kind; x: number }[] = [];
  private serve = 0; private absent = 0; private lastCount = 0; private nightDone = 0;

  constructor(private roster: Roster, private stage: Stage, private sound: Sound, private hud: Hud) {
    this.world.onHit = (h) => this.hit(h);
    this.world.onPop = (b) => this.popped(b);
  }

  get multiplier() { return Math.min(5, 1 + Math.floor(this.combo / 6)); }

  toLobby() {
    this.phase = "lobby"; this.roster.open = true; this.world.clear(); this.world.hedge = 0; this.world.wind = 0;
    this.stage.showHedge(false); this.stage.setLanterns([]); this.sound.tempo = 84;
    for (const s of this.roster.slots) s.rig.limits = [-99, 99];
  }

  begin(mode: Mode) {
    this.mode = mode; this.phase = "count"; this.countdown = 3.2; this.lastCount = 4;
    this.roster.open = false;
    this.score = 0; this.hearts = 3; this.night = 1; this.combo = 0; this.bestCombo = 0; this.saves = 0;
    this.points = [0, 0]; this.newBest = false; this.time = 0; this.nextGold = 18; this.absent = 0; this.nightDone = 0;
    this.spawns = []; this.serve = Math.random() < 0.5 ? 0 : 1;
    this.world.clear(); this.world.wind = 0;
    const hedge = mode === "hedge";
    this.world.hedge = hedge ? 1.05 : 0; this.stage.showHedge(hedge);
    this.stage.setLanterns(hedge ? [] : NIGHTS[0]);
    const order = [...this.roster.slots].sort((a, b) => a.rig.sample[0].x - b.rig.sample[0].x);
    order.forEach((s, i) => { s.rig.limits = !hedge ? [-99, 99] : i < order.length / 2 ? [-3.2, -0.45] : [0.45, 3.2]; });
    this.hud.banner(hedge ? "Over the hedge" : "Night 1", hedge ? `First to ${WIN_POINTS}` : "Bop balloons into the lanterns");
  }

  update(dt: number, now: number) {
    const slots = this.roster.slots;
    const players = slots.map((s) => ({ index: s.index, rig: s.rig, present: !this.roster.isLost(s, now) }));
    if (this.phase === "count") {
      this.countdown -= dt;
      const n = Math.ceil(this.countdown);
      if (n !== this.lastCount && n > 0 && n < 4) { this.lastCount = n; this.sound.tick(); this.hud.pop(String(n), 0, 2, "#fff", true); }
      if (this.countdown <= 0) {
        this.phase = "play"; this.sound.tick(true); this.hud.pop("Go!", 0, 2, "#ffd166", true);
        this.world.spawn("plain", this.mode === "hedge" ? (this.serve ? 1.6 : -1.6) : (slots[0]?.rig.sample[0].x ?? 0) * 0.5);
      }
    }
    if (this.phase !== "play") { this.paused = false; return; }

    this.absent = players.some((p) => p.present) ? 0 : this.absent + dt;
    this.paused = this.absent > 0.8;
    if (this.paused) return;

    this.time += dt;
    this.world.step(dt, now, players);
    for (const s of [...this.spawns]) if (this.time >= s.at) {
      this.spawns.splice(this.spawns.indexOf(s), 1);
      this.world.spawn(s.kind, s.x);
    }
    if (this.mode === "garden") this.garden();
  }

  private garden() {
    if (this.night >= 3) this.world.wind = Math.sin(this.time * 0.35) * Math.min(0.9, 0.3 + this.night * 0.08);
    for (const b of this.world.balloons) for (const l of this.stage.lanterns) {
      const d = Math.hypot(b.x - l.x, b.y - l.y);
      if (d > b.r + 0.26) continue;
      l.swing = Math.min(1, l.swing + 0.3);
      if (l.lit || b.hits === 0) continue; // only balloons you have batted can light one
      l.lit = true;
      const gain = 10 * this.multiplier; this.score += gain;
      this.sound.lantern(this.stage.lanterns.filter((o) => o.lit).length);
      this.stage.burst(l.x, l.y, 0xffb347, 30, 3);
      this.hud.pop(`+${gain}`, l.x, l.y, "#ffc46b", true);
    }
    if (this.time > this.nextGold) {
      this.nextGold = this.time + 22; this.spawns.push({ at: this.time, kind: "gold", x: (Math.random() - 0.5) * 4 });
    }
    if (!this.nightDone && this.stage.lanterns.every((l) => l.lit)) {
      this.nightDone = this.time + 2; this.sound.cheer();
      for (let i = 0; i < 4; i++) this.stage.burst((i - 1.5) * 1.6, 2.8, [0xff8d70, 0x5fd6cd, 0xffd166, 0xc39bf5][i], 24, 4);
    }
    if (this.nightDone && this.time > this.nightDone) {
      this.nightDone = 0; this.night++; this.hearts = Math.min(5, this.hearts + 1);
      this.stage.setLanterns(NIGHTS[Math.min(NIGHTS.length, this.night) - 1]);
      this.sound.tempo = Math.min(128, 84 + this.night * 7);
      this.hud.banner(`Night ${this.night}`, ["", "", "Two balloons now", "The wind is picking up", "Watch the melons"][this.night] ?? "Keep them up");
      if (this.regulars() < this.quota()) this.spawns.push({ at: this.time + 0.6, kind: this.pick(), x: (Math.random() - 0.5) * 3 });
    }
  }

  private quota() {
    const base = this.night < 2 ? 1 : this.night < 5 ? 2 : 3;
    return Math.max(base, Math.min(3, this.roster.slots.length - 1));
  }
  private regulars() { return this.world.balloons.filter((b) => b.kind !== "gold").length + this.spawns.filter((s) => s.kind !== "gold").length; }
  private pick(): Kind {
    const r = Math.random();
    return this.night >= 4 && r < 0.35 ? "heavy" : this.night >= 3 && r > 0.75 ? "tiny" : "plain";
  }

  private hit(h: Hit) {
    const b = h.balloon;
    this.sound.bop(this.combo, h.active);
    if (!h.active) return;
    const css = CAST[h.player % CAST.length].css;
    this.stage.burst(h.at.x, h.at.y, parseInt(css.slice(1), 16), 10, 2.2);
    this.combo++; this.bestCombo = Math.max(this.bestCombo, this.combo);
    if (this.mode !== "garden") return;
    const gain = KINDS[b.kind].points * this.multiplier + (h.save ? 5 : 0);
    this.score += gain;
    if (h.save) { this.saves++; this.hud.pop("Saved!", b.x, b.y + 0.4, "#9dffb0", true); }
    else this.hud.pop({ hand: `+${gain}`, head: `Header +${gain}`, foot: `Kick +${gain}`, body: `+${gain}` }[h.part], b.x, b.y + 0.3, css);
  }

  private popped(b: Balloon) {
    this.sound.pop(); this.stage.bump(0.05); this.stage.burst(b.x, 0.3, this.stage.balloonColor(b), 40, 4);
    this.combo = 0;
    if (this.mode === "hedge") {
      const winner = b.x < 0 ? 1 : 0;
      this.points[winner]++; this.serve = 1 - winner;
      this.hud.pop("Point!", winner ? 1.7 : -1.7, 2.4, "#ffd166", true);
      if (this.points[winner] >= WIN_POINTS) return this.finish();
      this.spawns.push({ at: this.time + 1.1, kind: "plain", x: this.serve ? 1.6 : -1.6 });
      return;
    }
    if (b.kind === "gold") return; // a bonus missed, not a mistake
    this.hearts--;
    if (this.hearts <= 0) return this.finish();
    if (this.regulars() < this.quota()) this.spawns.push({ at: this.time + 1, kind: this.pick(), x: Math.max(-2, Math.min(2, -b.x)) });
  }

  private finish() {
    this.phase = "over"; this.world.clear(); this.spawns = [];
    if (this.mode === "garden" && this.score > this.best) {
      this.best = this.score; this.newBest = true; localStorage.setItem("loft.best", String(this.best));
    }
    if (this.newBest || this.mode === "hedge") this.sound.cheer(); else this.sound.sad();
  }

  /** Who won the hedge game, left team first. */
  winners(): Slot[] {
    const right = this.points[1] > this.points[0];
    return this.roster.slots.filter((s) => (s.rig.limits[0] > 0) === right);
  }
}
