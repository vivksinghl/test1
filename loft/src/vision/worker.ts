/// <reference lib="webworker" />
import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import type { RawPose } from "./types";

export type Delegate = "GPU" | "CPU";
export type ToWorker =
  | { type: "init"; base: string; model: "lite" | "full"; delegate: Delegate; poses: number }
  | { type: "poses"; n: number }
  | { type: "frame"; frame: VideoFrame; arrival: number };
export type FromWorker =
  | { type: "ready"; model: string; delegate: string }
  | { type: "error"; message: string }
  | { type: "result"; arrival: number; inferMs: number; aspect: number; poses: RawPose[]; luma?: number };

const post = (m: FromWorker, transfer: Transferable[] = []) => self.postMessage(m, { transfer });
let landmarker: PoseLandmarker | null = null;
let files: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null = null;
let poses = 1;
let ts = 0;
let count = 0;

// A thumbnail for shirt colours and room brightness. Kept on the CPU: it is read back.
const TW = 96, TH = 54;
const thumb = new OffscreenCanvas(TW, TH).getContext("2d", { willReadFrequently: true })!;

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  try {
    if (m.type === "init") {
      landmarker?.close(); landmarker = null;
      poses = m.poses;
      files ??= await FilesetResolver.forVisionTasks(m.base + "wasm", true);
      const made = await PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${m.base}models/pose_${m.model}.task`, delegate: m.delegate },
        runningMode: "VIDEO", numPoses: poses,
        minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
      });
      landmarker = made;
      post({ type: "ready", model: m.model, delegate: m.delegate });
    } else if (m.type === "poses") {
      if (m.n !== poses) { poses = m.n; await landmarker?.setOptions({ numPoses: m.n }); }
    } else {
      run(m.frame, m.arrival);
    }
  } catch (err) {
    if (m.type === "frame") m.frame.close();
    post({ type: "error", message: String((err as Error)?.message ?? err) });
  }
};

function run(frame: VideoFrame, arrival: number) {
  const aspect = frame.displayWidth / frame.displayHeight;
  const out: RawPose[] = [];
  if (!landmarker) {
    frame.close();
    post({ type: "result", arrival, inferMs: 0, aspect, poses: out });
    return;
  }
  const start = performance.now();
  ts = Math.max(ts + 1, Math.round(start)); // MediaPipe requires strictly increasing times
  const res = landmarker.detectForVideo(frame, ts);
  const inferMs = performance.now() - start;

  let px: Uint8ClampedArray | null = null;
  let luma: number | undefined;
  const wantLuma = count++ % 30 === 0;
  if (poses > 1 || wantLuma) {
    thumb.drawImage(frame, 0, 0, TW, TH);
    px = thumb.getImageData(0, 0, TW, TH).data;
    if (wantLuma) {
      let s = 0;
      for (let i = 0; i < px.length; i += 16) s += px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11;
      luma = s / (px.length / 16) / 255;
    }
  }
  frame.close();

  for (const l of res.landmarks) {
    const lm = new Float32Array(99);
    l.forEach((p, i) => { lm[i * 3] = p.x; lm[i * 3 + 1] = p.y; lm[i * 3 + 2] = p.visibility ?? 1; });
    out.push({ lm, color: px && poses > 1 ? shirt(px, lm) : undefined });
  }
  post({ type: "result", arrival, inferMs, aspect, poses: out, luma }, out.map((p) => p.lm.buffer));
}

/** Mean colour of a grid of points inside the chest. */
function shirt(px: Uint8ClampedArray, lm: Float32Array): [number, number, number] | undefined {
  let r = 0, g = 0, b = 0, n = 0;
  for (const v of [0.2, 0.35, 0.5, 0.65]) for (const u of [0.3, 0.5, 0.7]) {
    const at = (o: number) => {
      const top = lm[11 * 3 + o] * (1 - u) + lm[12 * 3 + o] * u;
      const bot = lm[23 * 3 + o] * (1 - u) + lm[24 * 3 + o] * u;
      return top * (1 - v) + bot * v;
    };
    const x = Math.floor(at(0) * TW), y = Math.floor(at(1) * TH);
    if (x < 0 || y < 0 || x >= TW || y >= TH) continue;
    const i = (y * TW + x) * 4;
    r += px[i]; g += px[i + 1]; b += px[i + 2]; n++;
  }
  return n > 3 ? [r / n / 255, g / n / 255, b / n / 255] : undefined;
}
