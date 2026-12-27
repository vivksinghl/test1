/**
 * Loop lag = time from "we draw a frame" to "a camera frame showing it reaches the page".
 * It equals TV delay + camera delay, which is exactly how far behind the player our picture
 * of them is, so one number drives both prediction and hit rewinding.
 */
export interface Flash { t: number; on: boolean }
export interface Sample { t: number; luma: number }

export function estimateLoopLag(flashes: Flash[], samples: Sample[]):
  { ok: true; lag: number; spread: number; n: number } | { ok: false; reason: string } {
  if (samples.length < 20) return { ok: false, reason: "The camera sent too few frames." };
  const sorted = samples.map((s) => s.luma).sort((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length * 0.1)], hi = sorted[Math.floor(sorted.length * 0.9)];
  if (hi - lo < 0.06) return { ok: false, reason: "The camera can't see the screen flashing. Point it at the screen." };
  const th = (lo + hi) / 2;
  const lags: number[] = [];
  flashes.forEach((f, i) => {
    const end = flashes[i + 1]?.t ?? f.t + 1.5;
    // Slow feeds can report this flash after the next begins, so search a little past it.
    for (let k = 1; k < samples.length; k++) {
      const s = samples[k];
      if (s.t <= f.t || s.t > end + 0.5) continue;
      if ((s.luma > th) === f.on && (samples[k - 1].luma > th) !== f.on) { lags.push(s.t - f.t); break; }
    }
  });
  if (lags.length < 5) return { ok: false, reason: "Too few flashes were seen clearly." };
  lags.sort((a, b) => a - b);
  const q = (p: number) => lags[Math.floor((lags.length - 1) * p)];
  return { ok: true, lag: q(0.5), spread: q(0.8) - q(0.2), n: lags.length };
}
