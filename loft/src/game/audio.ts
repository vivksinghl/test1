/** Everything you hear is synthesised here. No samples, no recordings. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode; private music!: GainNode; private noise!: AudioBuffer;
  private beat = 0; private nextAt = 0; private timer = 0;
  tempo = 84; muted = false;

  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const c = this.ctx = new AudioContext({ latencyHint: "interactive" });
    this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.7;
    const comp = c.createDynamicsCompressor(); this.master.connect(comp).connect(c.destination);
    this.music = c.createGain(); this.music.gain.value = 0.32; this.music.connect(this.master);
    this.noise = c.createBuffer(1, c.sampleRate * 0.4, c.sampleRate);
    const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.nextAt = c.currentTime + 0.1;
    this.timer = window.setInterval(() => this.schedule(), 60);
    void this.timer;
  }
  toggle() { this.muted = !this.muted; if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.7, this.ctx.currentTime, 0.03); return this.muted; }

  private tone(f: number, t: number, len: number, vol: number, type: OscillatorType = "sine", to = this.master, slide = 1) {
    const c = this.ctx!, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (slide !== 1) o.frequency.exponentialRampToValueAtTime(f * slide, t + len);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    o.connect(g).connect(to); o.start(t); o.stop(t + len + 0.02);
  }
  private hiss(t: number, len: number, vol: number, freq: number, to = this.master) {
    const c = this.ctx!, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; f.type = "bandpass"; f.frequency.value = freq; f.Q.value = 0.8;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    s.connect(f).connect(g).connect(to); s.start(t); s.stop(t + len);
  }

  /** A wandering marimba in D lydian over a soft bass: rolls new phrases as it goes. */
  private schedule() {
    const c = this.ctx!; if (c.state !== "running") return;
    if (this.nextAt < c.currentTime - 0.5) this.nextAt = c.currentTime;
    const hz = (n: number) => 146.83 * 2 ** (n / 12);
    const roots = [0, 0, 9, 9, 2, 2, 7, 7], scale = [0, 4, 6, 7, 11, 14, 16, 19];
    while (this.nextAt < c.currentTime + 0.2) {
      const step = this.beat % 8, bar = Math.floor(this.beat / 8), root = roots[bar % 8], t = this.nextAt;
      if (step === 0) this.tone(hz(root - 12), t, 1.3, 0.5, "triangle", this.music);
      if (step === 5) this.tone(hz(root - 5), t, 0.5, 0.25, "triangle", this.music);
      if (Math.random() < [0.95, 0.2, 0.6, 0.45, 0.7, 0.25, 0.6, 0.35][step]) {
        const n = hz(scale[(bar * 3 + step * 2 + Math.floor(Math.random() * 3)) % 8] + 12);
        this.tone(n, t, 0.42, 0.26, "sine", this.music); this.tone(n * 3.93, t, 0.07, 0.06, "sine", this.music);
      }
      if (step % 2) this.hiss(t, 0.04, 0.1, 7000, this.music);
      this.nextAt += 60 / this.tempo / 2; this.beat++;
    }
  }

  private play(f: (t: number) => void) { if (this.ctx?.state === "running") f(this.ctx.currentTime); }
  bop(combo: number, active: boolean) {
    this.play((t) => {
      const s = [0, 2, 4, 6, 7, 9, 11, 12, 14, 16, 18, 19], n = 293.7 * 2 ** (s[Math.min(s.length - 1, combo % 12)] / 12);
      this.tone(150, t, 0.13, active ? 0.6 : 0.2, "sine", this.master, 0.5);
      if (active) { this.tone(n, t, 0.3, 0.3, "triangle"); this.hiss(t, 0.05, 0.25, 1600); }
    });
  }
  pop() { this.play((t) => { this.hiss(t, 0.12, 1, 1400); this.tone(420, t, 0.3, 0.4, "square", this.master, 0.2); }); }
  lantern(k: number) { this.play((t) => { for (let i = 0; i < 3; i++) this.tone(587 * 2 ** ((k * 2 + i * 7) / 12), t + i * 0.06, 0.7, 0.22); }); }
  cheer() { this.play((t) => [0, 4, 7, 12, 16].forEach((n, i) => this.tone(440 * 2 ** (n / 12), t + i * 0.09, 0.6, 0.28, "triangle"))); }
  sad() { this.play((t) => [7, 4, 0].forEach((n, i) => this.tone(220 * 2 ** (n / 12), t + i * 0.2, 0.5, 0.3, "triangle"))); }
  tick(last = false) { this.play((t) => this.tone(last ? 880 : 440, t, last ? 0.4 : 0.12, 0.35, "triangle")); }
}
