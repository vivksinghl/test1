import { describe, expect, it } from "vitest";
import { STAGE, World } from "../src/game/physics";
import { JointFilter } from "../src/vision/filter";
import { estimateLoopLag } from "../src/vision/latency";
import { HIP_HEIGHT, PlayerRig, TORSO } from "../src/vision/player";
import { Roster } from "../src/vision/roster";
import { puppet, render, type Puppet } from "../src/vision/sim";
import { toBody } from "../src/vision/body";

const A = 16 / 9;
function seeded(seed = 7) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }
const frame = (t: number, ps: Puppet[]) => ({ arrival: t, inferMs: 5, aspect: A, poses: ps.map((p) => render(p, A)) });

describe("filter", () => {
  // A hand waving +-1 torso at 1.2 Hz, seen 90 ms late by a noisy 30 fps camera.
  const truth = (t: number) => Math.sin(t * 2 * Math.PI * 1.2);
  const lag = 0.09;
  function errors(lead: (sinceSample: number) => number) {
    const f = new JointFilter(), rnd = seeded();
    let sum = 0, n = 0, raw = 0, last = 0, lastRaw = 0;
    for (let i = 0; i < 1200; i++) {
      const t = i / 120;
      if (i % 4 === 0) { last = t; lastRaw = truth(t - lag) + (rnd() + rnd() + rnd() - 1.5) * 0.03; f.update({ x: lastRaw, y: 0 }, 1, t, 1); }
      if (t < 1) continue;
      sum += (f.predict(lead(t - last)).x - truth(t)) ** 2; raw += (lastRaw - truth(t)) ** 2; n++;
    }
    return { rms: Math.sqrt(sum / n), raw: Math.sqrt(raw / n) };
  }
  it("prediction beats showing the raw late camera data clearly", () => {
    const { rms, raw } = errors((s) => s + lag);
    const none = errors(() => 0).rms;
    console.log(`waving hand error (torsos): raw ${raw.toFixed(3)}, smoothed ${none.toFixed(3)}, predicted ${rms.toFixed(3)}`);
    expect(rms).toBeLessThan(raw * 0.72);
  });
  it("removes most jitter from a still hand", () => {
    const f = new JointFilter(), rnd = seeded();
    let a = 0, b = 0;
    for (let i = 0; i < 300; i++) {
      const p = (rnd() + rnd() + rnd() - 1.5) * 0.05;
      f.update({ x: p, y: 0 }, 1, i / 30, 1);
      if (i > 30) { a += p * p; b += f.predict(0.1).x ** 2; }
    }
    console.log(`still hand jitter kept, prediction on: ${(Math.sqrt(b / a) * 100).toFixed(0)}%`);
    expect(b).toBeLessThan(a * 0.9);
  });
  it("ignores a single wild frame but follows a real move", () => {
    const f = new JointFilter();
    for (let i = 0; i < 10; i++) f.update({ x: 0, y: 0 }, 1, i / 30, 1);
    f.update({ x: 5, y: 0 }, 1, 10 / 30, 1);
    expect(f.pos.x).toBe(0);
    for (let i = 11; i < 16; i++) f.update({ x: 5, y: 0 }, 1, i / 30, 1);
    expect(f.pos.x).toBeGreaterThan(4);
  });
});

describe("player mapping", () => {
  const settle = (r: PlayerRig, p: Puppet, t0 = 0, n = 60) => {
    for (let i = 0; i < n; i++) r.update(toBody(render(p, A), A)!, t0 + i / 30, A);
    return t0 + n / 30;
  };
  it("puts a step to the player's left on the left of the screen", () => {
    const r = new PlayerRig(STAGE.left, STAGE.right);
    settle(r, puppet({ x: 0.25 }));
    expect(r.sample[0].x).toBeLessThan(-1.5);
  });
  it("gives a small child far away the same reach as a close adult", () => {
    const kid = new PlayerRig(-3, 3), adult = new PlayerRig(-3, 3);
    settle(kid, puppet({ torso: 0.09, handL: [-0.4, 2.1] }));
    settle(adult, puppet({ torso: 0.24, handL: [-0.4, 2.1] }));
    expect(kid.sample[5].y).toBeCloseTo(adult.sample[5].y, 1);
  });
  it("sees a jump, and is not fooled by walking toward the camera", () => {
    const r = new PlayerRig(-3, 3);
    let t = settle(r, puppet());
    const stand = r.sample[0].y;
    for (let i = 0; i < 6; i++) r.update(toBody(render(puppet({ lift: 0.6 * Math.sin(i / 6 * Math.PI / 2) }), A), A)!, t += 1 / 30, A);
    expect(r.sample[0].y).toBeGreaterThan(stand + 0.3);
    t = settle(r, puppet(), t + 0.03, 90);
    let peak = 0;
    for (let i = 0; i < 90; i++) {
      r.update(toBody(render(puppet({ torso: 0.2 + i * 0.0006, feet: 0.92 + i * 0.0006 }), A), A)!, t += 1 / 30, A);
      peak = Math.max(peak, Math.abs(r.sample[0].y - stand));
    }
    expect(peak).toBeLessThan(0.2);
  });
});

describe("roster", () => {
  const RED: [number, number, number] = [0.7, 0.15, 0.1], BLUE: [number, number, number] = [0.1, 0.2, 0.7];
  const up = { handL: [-0.4, 2.2] as [number, number], handR: [0.4, 2.2] as [number, number] };
  function joined() {
    const r = new Roster(STAGE.left, STAGE.right);
    let t = 0;
    while (t < 1.2) r.ingest(frame(t += 1 / 30, [puppet({ x: 0.3, color: RED, ...up }), puppet({ x: 0.7, color: BLUE, ...up })]));
    r.open = false;
    return { r, t };
  }
  it("joins only people who raise both hands", () => {
    const r = new Roster(-3, 3);
    for (let i = 0; i < 40; i++) r.ingest(frame(i / 30, [puppet({ x: 0.3, ...up }), puppet({ x: 0.7 })]));
    expect(r.slots.length).toBe(1);
  });
  it("keeps identities when players cross and the detector shuffles its output", () => {
    const { r, t: t0 } = joined();
    expect(r.slots.length).toBe(2);
    const redSlot = r.slots.find((s) => s.rig.sample[0].x < 0)!;
    for (let i = 0; i <= 45; i++) {
      const k = i / 45;
      const red = puppet({ x: 0.3 + 0.4 * k, color: RED }), blue = puppet({ x: 0.7 - 0.4 * k, color: BLUE });
      // Mid-cross one body hides the other.
      const seen = Math.abs(red.x - blue.x) < 0.05 ? [red] : i % 2 ? [red, blue] : [blue, red];
      r.ingest(frame(t0 + (i + 1) / 30, seen));
    }
    expect(redSlot.rig.sample[0].x).toBeGreaterThan(1);
    expect(r.slots.find((s) => s !== redSlot)!.rig.sample[0].x).toBeLessThan(-1);
  });
  it("does not let a passer-by take over a player who stepped out", () => {
    const { r, t: t0 } = joined();
    const red = r.slots.find((s) => s.rig.sample[0].x < 0)!;
    let t = t0;
    for (let i = 0; i < 180; i++) r.ingest(frame(t += 1 / 30, [puppet({ x: 0.7, color: BLUE }), ...(i > 30 ? [puppet({ x: 0.1 + i * 0.002, color: [0.2, 0.6, 0.2] })] : [])]));
    expect(r.isLost(red, t)).toBe(true);
    expect(r.wantedPoses(t)).toBe(3);
    for (let i = 0; i < 30; i++) r.ingest(frame(t += 1 / 30, [puppet({ x: 0.7, color: BLUE }), puppet({ x: 0.2, color: RED })]));
    expect(r.isLost(red, t)).toBe(false);
  });
  it("counts a doubled detection once", () => {
    const r = new Roster(-3, 3);
    for (let i = 0; i < 40; i++) r.ingest(frame(i / 30, [puppet({ x: 0.5, ...up }), puppet({ x: 0.503, ...up })]));
    expect(r.slots.length).toBe(1);
  });
});

describe("world", () => {
  it("always brings a balloon back down, and pops it on the floor", () => {
    const w = new World(); let pops = 0; w.onPop = () => pops++;
    const b = w.spawn("plain", 0, 1); b.vy = 5;
    let top = 0;
    for (let i = 0; i < 60 * 12 && !pops; i++) { w.step(1 / 60, i / 60, []); top = Math.max(top, b.y); }
    expect(top).toBeGreaterThan(2.2);
    expect(pops).toBe(1);
  });

  it("does not let a balloon rest on someone who just stands there", () => {
    for (const x of [-0.3, 0, 0.02, 0.4]) {
      const w = new World(); let popped = 0; w.onPop = () => popped++;
      const rig = new PlayerRig(STAGE.left, STAGE.right);
      w.spawn("plain", x, 3);
      for (let i = 0; i < 60 * 12 && !popped; i++) {
        if (i % 2 === 0) rig.update(toBody(render(puppet({ handL: [-0.5, 1.9], handR: [0.5, 1.9] }), A), A)!, i / 60, A);
        rig.advance(1 / 60, 0.1, A);
        w.step(1 / 60, i / 60, [{ index: 0, rig, present: true }]);
      }
      expect(popped).toBe(1);
    }
  });

  // A balloon drifts past. The player jabs at where they SEE it. The camera reports that
  // jab `lag` seconds late; `assumed` is the lag the game believes it has.
  function jab(lag: number, assumed: number, vx: number) {
    let total = 0;
    const TRIALS = 40;
    for (let trial = 0; trial < TRIALS; trial++) {
      const w = new World(); w.loopLag = assumed;
      const rig = new PlayerRig(STAGE.left, STAGE.right);
      let hit = false; w.onHit = (h) => { if (h.active) hit = true; };
      const px = -2, start = 0.5 + trial * 0.007; // player on the left, balloon escaping right
      const b = w.spawn("plain", px + 0.85, 2.6);
      const cam: { t: number; p: Puppet }[] = [];
      let aim: { t: number; x: number; y: number } | null = null;
      for (let i = 0; i < 60 * 3; i++) {
        const t = i / 60;
        if (!hit) b.vx = t < start ? 0 : vx;
        // Trials start at different moments so camera frames fall differently each time.
        if (!aim && t >= start) aim = { t, x: b.x - px + vx * 0.1, y: b.y };
        const k = aim ? Math.max(0, 1 - Math.abs((t - aim.t) / 0.1 - 1)) : 0;
        const rest = [0.6, 0.0], to = aim ? [aim.x / TORSO, (aim.y - HIP_HEIGHT) / TORSO] : rest;
        if (i % 2 === 0) cam.push({ t, p: puppet({ x: 0.5 + (px / 6.6) * 0.78, handL: [-0.6, 0], handR: [rest[0] + (to[0] - rest[0]) * k, rest[1] + (to[1] - rest[1]) * k] }) });
        while (cam.length && cam[0].t + lag <= t) rig.update(toBody(render(cam.shift()!.p, A), A)!, t, A);
        if (rig.sampleTime) rig.advance(1 / 60, t - rig.sampleTime + assumed, A);
        w.step(1 / 60, t, rig.sampleTime ? [{ index: 0, rig, present: true }] : []);
        if (hit || (aim && t > aim.t + 0.2 + lag + 0.15)) break;
      }
      if (hit) total++;
    }
    return total / TRIALS;
  }
  it("credits quick jabs at a moving balloon even when the camera is late", () => {
    for (const lag of [0.05, 0.1, 0.2, 0.35]) {
      const off = jab(lag, 0, 2.5), on = jab(lag, lag, 2.5);
      console.log(`lag ${lag * 1000}ms: jabs credited without compensation ${(off * 100).toFixed(0)}%, with ${(on * 100).toFixed(0)}%`);
      expect(on).toBeGreaterThanOrEqual(0.9);
      if (lag >= 0.2) expect(off).toBeLessThan(on - 0.2);
    }
  });
  it("does not credit a jab nowhere near the balloon", () => {
    const w = new World(); w.loopLag = 0.3;
    const rig = new PlayerRig(STAGE.left, STAGE.right);
    let hits = 0; w.onHit = () => hits++;
    w.spawn("plain", -2.8, 3.2);
    for (let i = 0; i < 120; i++) {
      const t = i / 60;
      if (i % 2 === 0) rig.update(toBody(render(puppet({ x: 0.6, handR: [1, Math.sin(t * 12)] }), A), A)!, t, A);
      rig.advance(1 / 60, 0.3, A);
      w.step(1 / 60, t, [{ index: 0, rig, present: true }]);
    }
    expect(hits).toBe(0);
  });
});

describe("lag test", () => {
  it("recovers the true delay from flashes", () => {
    const flashes = Array.from({ length: 12 }, (_, i) => ({ t: 1 + i * 0.7 + (i % 3) * 0.05, on: i % 2 === 0 }));
    const samples = [];
    for (let t = 0; t < 10.5; t += 1 / 30) {
      let on = false;
      for (const f of flashes) if (f.t + 0.12 <= t) on = f.on;
      samples.push({ t, luma: on ? 0.6 : 0.2 });
    }
    const r = estimateLoopLag(flashes, samples);
    expect(r.ok && r.lag).toBeGreaterThan(0.11);
    expect(r.ok && r.lag).toBeLessThan(0.16);
    expect(estimateLoopLag(flashes, samples.map((s) => ({ ...s, luma: 0.3 }))).ok).toBe(false);
  });
});
