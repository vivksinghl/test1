// Run: npx vite-node scripts/tune-filter.ts   (prints the trade-off for filter settings)
import { JointFilter, type FilterTuning } from "../src/vision/filter";

const LAG = 0.09;
const seeded = (seed = 7) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
export function score(tuning: FilterTuning, fps = 30) {
  const run = (truth: (t: number) => number, noise: number) => {
    const f = new JointFilter(tuning), rnd = seeded();
    let sum = 0, n = 0, max = 0, last = 0;
    for (let i = 0; i < 1200; i++) {
      const t = i / 120;
      if (i % (120 / fps) === 0) { last = t; f.update({ x: truth(t - LAG) + (rnd() + rnd() + rnd() - 1.5) * noise, y: 0 }, 1, t, 1); }
      if (t < 1) continue;
      const v = f.predict(t - last + LAG).x;
      sum += (v - truth(t)) ** 2; n++; max = Math.max(max, v);
    }
    return { rms: Math.sqrt(sum / n), max };
  };
  return {
    wave: run((t) => Math.sin(t * 7.54), 0.03).rms,
    still: run(() => 0, 0.05).rms / 0.025,
    // 0.2 s reach of 1.5 torsos that stops dead, once a second
    overshoot: run((t) => { const p = t % 2; const k = Math.min(1, (p % 1) / 0.2); const e = k * k * (3 - 2 * k); return 1.5 * (p < 1 ? e : 1 - e); }, 0.01).max - 1.5,
  };
}
const rows = [];
for (const minCutoff of [1.5, 2.2]) for (const beta of [2, 4, 8]) for (const dCutoff of [7, 12, 20]) for (const tau of [0.1, 0.16, 0.3])
  rows.push({ minCutoff, beta, dCutoff, tau, ...score({ minCutoff, beta, dCutoff, tau }) });
rows.sort((a, b) => (a.wave + a.overshoot * 0.4 + a.still * 0.1) - (b.wave + b.overshoot * 0.4 + b.still * 0.1));
console.table(rows.slice(0, 12).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, +v.toFixed(3)]))));
