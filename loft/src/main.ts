import "./style.css";
import { Sound } from "./game/audio";
import { CAST, Character } from "./game/character";
import { Game, type Mode } from "./game/game";
import { DIFFICULTY, STAGE } from "./game/physics";
import { Stage } from "./game/scene";
import { openNetworkCamera, openWebcam, setSharpMotion, type Camera } from "./vision/camera";
import { estimateLoopLag, type Flash, type Sample } from "./vision/latency";
import { Pipeline, type ModelChoice } from "./vision/pipeline";
import { Roster } from "./vision/roster";
import { puppet, SimSource } from "./vision/sim";
import { J, type PoseFrame } from "./vision/types";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const clock = () => performance.now() / 1000;
const store = {
  get: (k: string, d: string) => localStorage.getItem("loft." + k) ?? d,
  set: (k: string, v: string) => localStorage.setItem("loft." + k, v),
};

const roster = new Roster(STAGE.left, STAGE.right);
const stage = new Stage($<HTMLCanvasElement>("stage"));
const sound = new Sound();
const pipeline = new Pipeline();
const cast = new Map<number, Character>();

let camera: Camera | null = null;
let last: PoseFrame | null = null;
let luma = 0.5;
let bannerTimer = 0;
const hud = {
  pop(text: string, x: number, y: number, color = "#fff", big = false) {
    const e = document.createElement("div"), p = stage.project(x, y);
    e.className = "pop" + (big ? " big" : ""); e.textContent = text;
    e.style.cssText = `left:${p.x}px;top:${p.y}px;color:${color}`;
    $("pops").append(e); setTimeout(() => e.remove(), 850);
  },
  banner(title: string, sub = "") {
    const b = $("banner"), s = document.createElement("small"); s.textContent = sub;
    b.replaceChildren(title, s); b.classList.add("on");
    clearTimeout(bannerTimer); bannerTimer = window.setTimeout(() => b.classList.remove("on"), 1900);
  },
};
const game = new Game(roster, stage, sound, hud);

// ---- Poses in -------------------------------------------------------------------------
function ingest(f: PoseFrame) {
  last = f;
  if (f.luma !== undefined) luma = f.luma;
  roster.ingest(f);
  pipeline.setPoses(roster.wantedPoses(f.arrival));
}
pipeline.onFrame = ingest;
pipeline.onStatus = (s) => { status = s; };
let status = "";
roster.onJoin = (s) => { sound.lantern(s.index); hud.pop(`${CAST[s.index].name}!`, s.rig.sample[J.head].x, s.rig.sample[J.head].y + 0.8, CAST[s.index].css, true); };

// ---- Camera ---------------------------------------------------------------------------
async function use(open: () => Promise<Camera>) {
  const next = await open();
  camera = next;
  // Every camera has its own delay, so remember each one's measurement.
  setLag(Number(store.get("lag." + next.id, next.id.startsWith("net:") ? "350" : "90")));
  pipeline.start(next, $<HTMLSelectElement>("model").value as ModelChoice);
  if ($<HTMLInputElement>("sharp").checked) void applySharp();
  const track = (next.video.srcObject as MediaStream).getVideoTracks()[0];
  track.addEventListener("ended", () => { if (camera === next) toWelcome("The camera was unplugged. Plug it back in and try again."); });
  await listCameras();
}
function toWelcome(message = "") {
  pipeline.stop(); camera = null; roster.reset(); game.toLobby();
  $("welcome").hidden = false; $("error").textContent = message;
}
function explain(e: unknown): string {
  const { name, message } = e as Error;
  if (name === "NotAllowedError") return "Camera access is blocked. Allow it from the camera icon in the address bar, then try again.";
  if (name === "NotFoundError") return "No camera found. Plug in a USB camera, or set up a Wi-Fi camera in Settings.";
  if (name === "NotReadableError") return "Another app is using the camera. Close Teams, Zoom or the Camera app, then try again.";
  return message || String(e);
}
async function startCamera() {
  const b = $<HTMLButtonElement>("start"); b.disabled = true; $("error").textContent = "";
  try {
    await use(async () => {
      const saved = store.get("cam", "");
      if (!saved) return openWebcam();
      return openWebcam(saved).catch((e) => (e as Error).name === "OverconstrainedError" ? openWebcam() : Promise.reject(e));
    });
    enter();
  } catch (e) { $("error").textContent = explain(e); } finally { b.disabled = false; }
}
function enter() { $("welcome").hidden = true; game.toLobby(); }
async function listCameras() {
  const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
  $("cam").replaceChildren(...all.map((d, i) => new Option(d.label || `Camera ${i + 1}`, d.deviceId, false, d.deviceId === camera?.id)));
}
async function applySharp() {
  if (!camera) return;
  const box = $<HTMLInputElement>("sharp");
  const ok = await setSharpMotion(camera, box.checked).catch(() => false);
  if (!ok && box.checked) { box.checked = false; $("lag-msg").textContent = "This camera doesn't let the browser control its exposure."; }
}

// ---- Lag ------------------------------------------------------------------------------
function setLag(ms: number) {
  game.world.loopLag = ms / 1000;
  $<HTMLInputElement>("lag").value = String(ms); $("lag-out").textContent = `${Math.round(ms)} ms`;
}
function saveLag(ms: number) { setLag(ms); if (camera) store.set("lag." + camera.id, String(ms)); }

async function measureLag() {
  const cam = camera, msg = $("lag-msg"), panel = $("flash"), text = panel.firstElementChild!;
  if (!cam) { msg.textContent = "Turn on a camera first."; return; }
  $<HTMLDialogElement>("settings").close();
  panel.hidden = false;
  for (let s = 8; s > 0; s--) {
    text.textContent = `Point the camera at this screen so it fills the picture. The screen will flash slowly in ${s}.`;
    await new Promise((r) => setTimeout(r, 1000));
  }
  text.textContent = "";
  const samples: Sample[] = [], flashes: Flash[] = [];
  const g = new OffscreenCanvas(16, 9).getContext("2d", { willReadFrequently: true })!;
  pipeline.onVideo = (v, t) => {
    g.drawImage(v, 0, 0, 16, 9);
    const d = g.getImageData(4, 2, 8, 5).data; let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
    samples.push({ t, luma: sum / (d.length / 4) / 765 });
  };
  // Fewer than 3 flashes a second, for photosensitive players.
  for (let i = 0; i < 14; i++) {
    await new Promise((r) => setTimeout(r, 620 + Math.random() * 200));
    await new Promise<void>((r) => requestAnimationFrame(() => { panel.classList.toggle("on", i % 2 === 0); flashes.push({ t: clock(), on: i % 2 === 0 }); r(); }));
  }
  await new Promise((r) => setTimeout(r, 1500));
  pipeline.onVideo = () => {}; panel.hidden = true; panel.classList.remove("on");
  const r = estimateLoopLag(flashes, samples);
  if (r.ok) saveLag(Math.min(450, Math.round(r.lag * 200) * 5));
  const ms = r.ok ? Math.round(r.lag * 1000) : 0;
  msg.textContent = !r.ok ? r.reason
    : ms > 450 ? `Measured ${ms} ms. That is more than the game can hide. A USB camera will feel much better.`
    : `Measured ${ms} ms and saved it for this camera. ${ms > 160 ? "Turning on your TV's Game Mode usually helps a lot." : "That's quick."}`;
  $<HTMLDialogElement>("settings").showModal();
}

// ---- Cards: chosen by holding a hand over them, or by mouse/keyboard -------------------
interface CardSpec { side: "l" | "r"; title: string; sub: string; go: () => void; disabled?: boolean }
let cardKey = "";
let hold = new Map<HTMLButtonElement, number>();
let cardsSince = 0;
function showCards(key: string, specs: CardSpec[]) {
  if (key === cardKey) return;
  cardKey = key; hold = new Map(); cardsSince = clock();
  $("cards").replaceChildren(...specs.map((c) => {
    const b = document.createElement("button"); b.className = `card ${c.side}`; b.disabled = !!c.disabled;
    const t = document.createElement("strong"), s = document.createElement("span"); t.textContent = c.title; s.textContent = c.sub;
    b.append(t, s); b.onclick = c.go; hold.set(b, 0); return b;
  }));
}
function updateCards(dt: number, now: number) {
  const hands = roster.slots.filter((s) => !roster.isLost(s, now)).flatMap((s) => [J.haL, J.haR].map((j) => stage.project(s.rig.joints[j].x, s.rig.joints[j].y)));
  for (const [b, v] of hold) {
    if (b.disabled) continue;
    const r = b.getBoundingClientRect();
    const over = now - cardsSince > 0.8 && hands.some((h) => h.x > r.left && h.x < r.right && h.y > r.top && h.y < r.bottom);
    const n = Math.max(0, Math.min(1, v + (over ? dt / 1.1 : -dt * 2)));
    hold.set(b, n); b.style.setProperty("--hold", String(n));
    if (n >= 1) { sound.tick(true); b.click(); return; }
  }
}

// ---- Screens --------------------------------------------------------------------------
const begin = (m: Mode) => { sound.start(); game.world.difficulty = DIFFICULTY[$<HTMLSelectElement>("diff").value]; game.begin(m); };
function framing(now: number): string {
  if (status) return status + "…";
  const seen = roster.tracker.tracks.filter((k) => now - k.lastSeen < 0.4);
  if (luma < 0.13) return "It's too dark. Turn on a light.";
  if (pipeline.stats.cameraFps > 2 && pipeline.stats.cameraFps < 20) return `Camera is only managing ${Math.round(pipeline.stats.cameraFps)} fps. More light usually fixes it.`;
  if (!seen.length) return "Step into view";
  if (seen.some((k) => k.body.joints[J.head].y < 0.06 || k.body.torso > 0.36)) return "Too close. Take a step back.";
  if (seen.some((k) => Math.min(k.body.vis[J.anL], k.body.vis[J.anR]) < 0.4)) return "Feet are out of view. That's OK, but no kicks.";
  if (seen.some((k) => k.body.torso < 0.07)) return "A bit far away. Come closer.";
  return "Looking good";
}
function setText(id: string, s: string) { const e = $(id); if (e.textContent !== s) e.textContent = s; }

function updateScreens(now: number) {
  const inside = $("welcome").hidden, lobby = inside && game.phase === "lobby", over = game.phase === "over";
  $("lobby").hidden = !lobby; $("over").hidden = !over; $("hud").hidden = !inside || lobby || over;
  $("preview").hidden = !inside || !(lobby || over) || !camera; $("gear").hidden = inside && !(lobby || over);
  const n = roster.slots.length;
  if (lobby) {
    setText("lobby-title", n ? "Hold a hand over a game" : "Raise both hands to join");
    setText("lobby-hint", n ? (n < roster.maxPlayers ? "Anyone else? Raise both hands." : "Everyone's in.") : `Up to ${roster.maxPlayers} ${roster.maxPlayers > 1 ? "players" : "player"}. Change this in Settings.`);
    const key = roster.slots.map((s) => s.index).join();
    if ($("cast").dataset.key !== key) {
      $("cast").dataset.key = key;
      $("cast").replaceChildren(...roster.slots.map((s) => { const li = document.createElement("li"); li.textContent = CAST[s.index].name; li.style.color = CAST[s.index].css; return li; }));
    }
    if (n) showCards("lobby" + (n > 1), [
      { side: "l", title: "Lantern Night", sub: "Together: light every lantern", go: () => begin("garden") },
      { side: "r", title: "Over the Hedge", sub: n > 1 ? "Two sides, first to 7" : "Needs two players", disabled: n < 2, go: () => begin("hedge") },
    ]); else showCards("", []);
  } else if (over) {
    if (game.mode === "garden") {
      setText("over-title", game.newBest ? `New best: ${game.score}` : `${game.score} points`);
      setText("over-sub", `Reached night ${game.night}. Longest streak ${game.bestCombo}. ${game.saves} last-second ${game.saves === 1 ? "save" : "saves"}.${game.newBest ? "" : ` Best ${game.best}.`}`);
    } else {
      const w = game.winners().map((s) => CAST[s.index].name);
      setText("over-title", `${w.join(" and ")} ${w.length > 1 ? "win" : "wins"}!`); setText("over-sub", `${game.points[0]} to ${game.points[1]}`);
    }
    showCards("over", [
      { side: "l", title: "Play again", sub: "Hold your hand here", go: () => begin(game.mode) },
      { side: "r", title: "Menu", sub: "Change game or players", go: () => { roster.reset(); game.toLobby(); } },
    ]);
  } else {
    showCards("", []);
    const garden = game.mode === "garden";
    $("score").parentElement!.style.visibility = garden ? "" : "hidden";
    setText("score", String(game.score)); setText("mult", game.multiplier > 1 ? `x${game.multiplier}` : "");
    const mid = garden ? `Night ${game.night}` : `${game.points[0]}:${game.points[1]}`;
    if ($("mid").dataset.v !== mid) {
      $("mid").dataset.v = mid;
      const b = document.createElement("b"); b.textContent = mid.replace(":", " : ");
      $("mid").replaceChildren(garden ? mid : b);
    }
    const hearts = garden ? String(game.hearts) : "-";
    if ($("hearts").dataset.v !== hearts) {
      $("hearts").dataset.v = hearts; $("hearts").ariaLabel = `${hearts} balloons left`;
      $("hearts").replaceChildren(...(garden ? Array.from({ length: Math.max(3, game.hearts) }, (_, i) => { const e = document.createElement("i"); if (i >= game.hearts) e.className = "gone"; return e; }) : []));
    }
  }
  const lost = roster.slots.filter((s) => now - s.rig.lastSeen > 1);
  setText("notice", !inside || lobby || !lost.length ? (inside && !lobby ? status : "")
    : `${lost.map((s) => CAST[s.index].name).join(" and ")}: step back in and raise a hand`);
}

const view = $("preview").querySelector("canvas")!.getContext("2d")!;
function drawPreview() {
  const w = 320, h = 180; view.save(); view.translate(w, 0); view.scale(-1, 1);
  if (camera) view.drawImage(camera.video, 0, 0, w, h);
  view.restore();
  if (!last) return;
  for (const k of roster.tracker.tracks) {
    if (k.lastSeen !== last.arrival) continue;
    const s = roster.slots.find((s) => s.trackId === k.id), joining = roster.joining.get(k.id) ?? 0;
    view.fillStyle = s ? CAST[s.index].css : "#fff";
    for (const p of k.body.joints) { view.beginPath(); view.arc((p.x / last.aspect) * w, p.y * h, 4, 0, 7); view.fill(); }
    if (joining > 0) { view.fillStyle = "#ffd166"; view.fillRect((k.body.center.x / last.aspect) * w - 25, 8, 50 * joining, 8); }
  }
}

// ---- Main loop ------------------------------------------------------------------------
let prev = clock();
let tickUi = 0;
let sim: SimSource | null = null;
function frame() {
  requestAnimationFrame(frame);
  const now = clock(), dt = Math.min(0.05, now - prev); prev = now;
  if (sim) { drive(now); for (const f of sim.poll(now)) ingest(f); }

  for (const s of roster.slots) {
    s.rig.advance(dt, now - s.rig.sampleTime + game.world.loopLag, roster.aspect);
    let c = cast.get(s.index);
    if (!c) { c = new Character(s.index); cast.set(s.index, c); stage.scene.add(c.group); }
    c.update(s.rig, !roster.isLost(s, now), dt);
  }
  for (const [i, c] of cast) if (!roster.slots.some((s) => s.index === i)) { c.dispose(); cast.delete(i); }

  game.update(dt, now);
  updateCards(dt, now);
  updateScreens(now);
  if (tickUi++ % 3 === 0 && !$("preview").hidden) { drawPreview(); setText("framing", framing(now)); }
  if ($<HTMLDialogElement>("settings").open && tickUi % 20 === 0) {
    const s = pipeline.stats;
    $("stats").textContent = `Camera ${s.cameraFps.toFixed(0)} fps, tracking ${s.poseFps.toFixed(0)} fps, ${s.inferMs.toFixed(1)} ms per frame\nEngine ${s.engine || "starting"}, ${camera ? `${camera.video.videoWidth}x${camera.video.videoHeight}` : "no camera"}, ${s.dropped} stale frames skipped`;
  }
  stage.render(dt, now, game.world.balloons, roster.slots.map((s) => ({ x: s.rig.joints[J.head].x, y: Math.min(s.rig.joints[J.anL].y, s.rig.joints[J.anR].y) })));
}

// ---- Settings -------------------------------------------------------------------------
for (const id of ["diff", "max", "model"]) {
  const e = $<HTMLSelectElement>(id); e.value = store.get(id, e.value);
  if (id === "diff") e.value = store.get(id, "easy");
  e.onchange = () => {
    store.set(id, e.value);
    if (id === "diff") game.world.difficulty = DIFFICULTY[e.value];
    if (id === "max") { roster.maxPlayers = Number(e.value); if (game.phase === "lobby") roster.reset(); }
    if (id === "model" && camera) void use(async () => openAgain());
  };
}
roster.maxPlayers = Number($<HTMLSelectElement>("max").value);
let reopen: (() => Promise<Camera>) | null = null;
const openAgain = () => reopen ? reopen() : openWebcam(camera?.id === "default" ? undefined : camera?.id);
$("cam").onchange = async () => {
  const id = $<HTMLSelectElement>("cam").value; store.set("cam", id); reopen = null;
  try { await use(() => openWebcam(id)); } catch (e) { $("lag-msg").textContent = explain(e); }
};
$("net-url").setAttribute("value", store.get("net-url", "http://127.0.0.1:1984")); $("net-name").setAttribute("value", store.get("net-name", "tapo"));
$("net-go").onclick = async () => {
  const url = $<HTMLInputElement>("net-url").value, name = $<HTMLInputElement>("net-name").value;
  store.set("net-url", url); store.set("net-name", name); $("net-msg").textContent = "Connecting…";
  try { reopen = () => openNetworkCamera(url, name); await use(reopen); enter(); $("net-msg").textContent = "Connected. Now measure the lag below."; }
  catch (e) { $("net-msg").textContent = explain(e); }
};
$("sharp").onchange = () => void applySharp();
$("lag").oninput = () => saveLag(Number($<HTMLInputElement>("lag").value));
$("lag-test").onclick = () => void measureLag();
$("gear").onclick = () => $<HTMLDialogElement>("settings").showModal();
$("start").onclick = () => { sound.start(); void startCamera(); };
setLag(90);

const keys = new Set<string>();
window.addEventListener("keydown", (e) => {
  if ($<HTMLDialogElement>("settings").open || e.target instanceof HTMLInputElement || e.repeat) return;
  const k = e.key.toLowerCase(); keys.add(k); if (sim) sound.start();
  if (k === "s" && !sim) $<HTMLDialogElement>("settings").showModal();
  if (k === "m") sound.toggle();
  if (k === "f") void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
  if (k === "escape" && $("welcome").hidden) { roster.reset(); game.toLobby(); }
});
window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));

// ---- No camera? ?sim plays with mouse and keyboard, ?sim=bot plays itself ---------------
let mouse = { x: 0, y: 2 };
let driven = 0;
function drive(now: number) {
  const dt = Math.min(0.05, now - driven); driven = now;
  sim!.puppets.forEach((p, i) => {
    const s = roster.slots.find((s) => Math.abs(s.rig.sample[J.head].x - (p.x - 0.5) / 0.78 * 6.6) < 1.5);
    if (!roster.slots.some((s) => now - s.joinedAt > 0.1 && s.index === i) && game.phase === "lobby") { p.handL = [-0.4, 2.2]; p.handR = [0.4, 2.2]; return; }
    const body = 0.98, hx = (p.x - 0.5) / 0.78 * 6.6;
    if (bot) {
      const lo = s?.rig.limits[0] ?? -99, hi = s?.rig.limits[1] ?? 99;
      const b = game.world.balloons.filter((b) => b.x > lo - 0.6 && b.x < hi + 0.6 && (sim!.puppets.length < 2 || game.mode === "hedge" || (game.world.balloons.length < 2 ? Math.abs(b.x - hx) < 9 : true)))
        .sort((a, c) => a.y - c.y)[game.mode === "garden" ? i % Math.max(1, game.world.balloons.length) : 0];
      const want = b ? Math.max(-3, Math.min(3, b.x - (i ? -0.35 : 0.35))) : hx;
      p.x += Math.max(-dt * 0.45, Math.min(dt * 0.45, ((want / 6.6) * 0.78 + 0.5 - p.x)));
      const near = b && Math.abs(b.x - hx) < 1.1 && b.y < 2.5;
      const swing = near && b.vy < 0 ? Math.min(2.1, (b.y - body) / 0.62 + 0.5) : 0.1;
      const h = i ? p.handL : p.handR, side = i ? -1 : 1;
      h[0] += ((near ? (b.x - hx) / 0.62 : side * 0.75) - h[0]) * Math.min(1, dt * 10); h[1] += (swing - h[1]) * Math.min(1, dt * 11);
      const o = i ? p.handR : p.handL; o[0] += (-side * 0.75 - o[0]) * dt * 6; o[1] += (0.1 - o[1]) * dt * 6;
    } else if (!i) {
      p.x = Math.min(0.95, Math.max(0.05, p.x + ((keys.has("d") || keys.has("arrowright") ? 1 : 0) - (keys.has("a") || keys.has("arrowleft") ? 1 : 0)) * dt * 0.5));
      p.lift += ((keys.has("w") || keys.has(" ") ? 0.8 : 0) - p.lift) * Math.min(1, dt * 9);
      const v = [(mouse.x - hx) / 0.62, (mouse.y - body) / 0.62], l = Math.max(1, Math.hypot(v[0], v[1] - 0.9) / 1.35);
      p.handR = [v[0] / l, 0.9 + (v[1] - 0.9) / l]; p.handL = [-0.75, 0.1];
    }
  });
}
const simMode = new URLSearchParams(location.search).get("sim");
const bot = simMode?.startsWith("bot");
if (simMode !== null) {
  sim = new SimSource();
  sim.puppets = simMode === "bot2" ? [puppet({ x: 0.3, color: [0.7, 0.2, 0.1] }), puppet({ x: 0.7, color: [0.1, 0.2, 0.7] })] : [puppet()];
  window.addEventListener("pointermove", (e) => { mouse = { x: (e.clientX / innerWidth - 0.5) * 7.7, y: 4.03 - (e.clientY / innerHeight) * 4.35 }; });
  $("welcome").hidden = true; game.toLobby();
} else {
  // Second visit onward: go straight in, so nobody needs the mouse.
  void navigator.permissions?.query({ name: "camera" as PermissionName }).then((p) => { if (p.state === "granted") { sound.start(); void startCamera(); } }).catch(() => {});
}
// Browsers may hold audio until a click or key press.
window.addEventListener("pointerdown", () => sound.start());
Object.assign(window, { loft: { game, roster, pipeline, stage, sim, sound } });
requestAnimationFrame(frame);
