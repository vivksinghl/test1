import { J, JOINTS, type Body, type RawPose, type Vec } from "./types";

const mid = (a: Vec, b: Vec): Vec => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** 33 landmarks -> 13 game joints, mirrored so the screen behaves like a mirror. */
export function toBody(raw: RawPose, aspect: number): Body | null {
  const p = (i: number): Vec => ({ x: (1 - raw.lm[i * 3]) * aspect, y: raw.lm[i * 3 + 1] });
  const v = (i: number) => raw.lm[i * 3 + 2];
  const joints: Vec[] = new Array(JOINTS);
  const vis: number[] = new Array(JOINTS);

  // Ears sit nearer the middle of the head than the nose, and move less when it turns.
  const ears = mid(p(7), p(8));
  joints[J.head] = { x: (ears.x * 2 + p(0).x) / 3, y: (ears.y * 2 + p(0).y) / 3 };
  vis[J.head] = Math.max(v(0), v(7), v(8));

  // Mirroring swaps sides: the player's left hand appears on the left of the screen.
  const map: [number, number][] = [
    [J.shL, 11], [J.shR, 12], [J.elL, 13], [J.elR, 14],
    [J.hipL, 23], [J.hipR, 24], [J.knL, 25], [J.knR, 26], [J.anL, 27], [J.anR, 28],
  ];
  for (const [j, i] of map) { joints[j] = p(i); vis[j] = v(i); }

  // The wrist is the stable landmark; push it out toward the knuckles for a palm position.
  for (const [j, w, f] of [[J.haL, 15, 19], [J.haR, 16, 20]]) {
    const a = p(w), b = p(f);
    joints[j] = { x: a.x + (b.x - a.x) * 0.6, y: a.y + (b.y - a.y) * 0.6 };
    vis[j] = v(w);
  }

  const hip = mid(joints[J.hipL], joints[J.hipR]);
  const sh = mid(joints[J.shL], joints[J.shR]);
  const torso = Math.hypot(sh.x - hip.x, sh.y - hip.y);
  if (!(torso > 0.03) || (vis[J.shL] + vis[J.shR]) / 2 < 0.3) return null;
  return { joints, vis, center: hip, torso, color: raw.color };
}

export const handsUp = (b: Body) =>
  b.vis[J.haL] > 0.4 && b.vis[J.haR] > 0.4 &&
  b.joints[J.haL].y < b.joints[J.head].y - b.torso * 0.15 &&
  b.joints[J.haR].y < b.joints[J.head].y - b.torso * 0.15;

export const anyHandUp = (b: Body) =>
  (b.vis[J.haL] > 0.4 && b.joints[J.haL].y < b.joints[J.head].y - b.torso * 0.15) ||
  (b.vis[J.haR] > 0.4 && b.joints[J.haR].y < b.joints[J.head].y - b.torso * 0.15);
