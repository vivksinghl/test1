import type { Camera } from "./camera";
import type { PoseFrame } from "./types";
import type { Delegate, FromWorker, ToWorker } from "./worker";

const RUNGS: { model: "full" | "lite"; delegate: Delegate }[] = [
  { model: "full", delegate: "GPU" }, { model: "lite", delegate: "GPU" }, { model: "lite", delegate: "CPU" },
];
export type ModelChoice = "auto" | "full" | "lite";
const base = () => new URL("./", document.baseURI).href;

/**
 * Camera -> worker -> poses, with exactly one frame in flight and only the newest one
 * waiting. Queued frames are how camera games end up half a second behind.
 */
export class Pipeline {
  onFrame: (f: PoseFrame) => void = () => {};
  onVideo: (video: HTMLVideoElement, now: number) => void = () => {};
  onStatus: (s: string) => void = () => {};
  ready = false;
  stats = { cameraFps: 0, poseFps: 0, inferMs: 0, dropped: 0, engine: "" };

  private worker: Worker | null = null;
  private camera: Camera | null = null;
  private busy = false;
  private waiting: { frame: VideoFrame; arrival: number } | null = null;
  private poses = 1;
  private rung = 0;
  private choice: ModelChoice = "auto";
  private slow: number[] = [];
  private lastVideo = 0;
  private lastPose = 0;

  start(camera: Camera, choice: ModelChoice) {
    this.camera?.stop();
    this.camera = camera;
    this.lastVideo = this.lastPose = 0;
    if (!this.worker || choice !== this.choice) {
      this.choice = choice;
      this.rung = choice === "lite" ? 1 : 0;
      this.boot();
    }
    this.watch(camera);
  }

  setPoses(n: number) {
    if (n === this.poses) return;
    this.poses = n;
    this.send({ type: "poses", n });
  }

  stop() { this.camera?.stop(); this.camera = null; }

  private send(m: ToWorker, transfer: Transferable[] = []) { this.worker?.postMessage(m, transfer); }

  private boot() {
    this.ready = false; this.busy = false; this.slow = [];
    this.waiting?.frame.close(); this.waiting = null;
    this.worker?.terminate();
    const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.worker = w;
    w.onmessage = (e: MessageEvent<FromWorker>) => w === this.worker && this.receive(e.data);
    w.onerror = (e) => { if (w === this.worker) this.fail(e.message || "The tracking worker crashed."); };
    this.onStatus("Waking up body tracking");
    this.send({ type: "init", base: base(), ...RUNGS[this.rung], poses: this.poses });
  }

  private fail(message: string) {
    console.warn("[tracking]", RUNGS[this.rung], message);
    if (this.rung < RUNGS.length - 1) { this.rung++; this.boot(); }
    else this.onStatus("Body tracking failed to start: " + message);
  }

  private receive(m: FromWorker) {
    if (m.type === "ready") {
      this.ready = true;
      this.stats.engine = `${m.model} / ${m.delegate}`;
      this.onStatus("");
      return;
    }
    if (m.type === "error") { this.fail(m.message); return; }

    this.busy = false;
    const next = this.waiting;
    if (next) { this.waiting = null; this.submit(next.frame, next.arrival); }
    if (!m.inferMs) return;

    const now = performance.now() / 1000;
    this.stats.inferMs += (m.inferMs - this.stats.inferMs) * 0.1;
    if (this.lastPose) this.stats.poseFps += (1 / Math.max(0.001, now - this.lastPose) - this.stats.poseFps) * 0.05;
    this.lastPose = now;
    this.adapt(m.inferMs);
    this.onFrame(m);
  }

  /** Step down to a lighter engine if this PC can't keep up. */
  private adapt(ms: number) {
    this.slow.push(ms);
    // The first frames include shader compilation. A hopeless engine is obvious soon after.
    const recent = this.slow.slice(4).sort((a, b) => a - b), median = recent[recent.length >> 1];
    if (this.slow.length < 50 && !(this.slow.length >= 12 && median > 90)) return;
    this.slow = [];
    const limit = this.rung === 0 ? 24 : 45;
    const pinned = this.choice === "full" ? 0 : -1;
    if (median > limit && this.rung < RUNGS.length - 1 && this.rung !== pinned) {
      console.info(`[tracking] ${this.stats.engine} takes ${median.toFixed(0)} ms, trying a lighter engine`);
      this.rung++;
      this.boot();
    }
  }

  private submit(frame: VideoFrame, arrival: number) {
    this.busy = true;
    this.send({ type: "frame", frame, arrival }, [frame]);
  }

  private watch(camera: Camera) {
    const { video } = camera;
    const tick = () => {
      if (this.camera !== camera) return;
      video.requestVideoFrameCallback(tick);
      const now = performance.now() / 1000;
      if (this.lastVideo) this.stats.cameraFps += (1 / Math.max(0.001, now - this.lastVideo) - this.stats.cameraFps) * 0.05;
      this.lastVideo = now;
      this.onVideo(video, now);
      if (!this.ready) return;
      let frame: VideoFrame;
      try { frame = new VideoFrame(video, { timestamp: now * 1e6 }); } catch { return; }
      if (!this.busy) this.submit(frame, now);
      else {
        if (this.waiting) { this.waiting.frame.close(); this.stats.dropped++; }
        this.waiting = { frame, arrival: now };
      }
    };
    video.requestVideoFrameCallback(tick);
  }
}
