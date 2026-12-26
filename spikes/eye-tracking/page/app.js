/**
 * Eye camera test: a throwaway spike, for the team only (see ../README.md). The camera picture is read here, on the
 * device, by MediaPipe Face Landmarker; per picture only the numbers in `readFace` are kept, in memory.
 */
import { FaceLandmarker, FilesetResolver } from "./vendor/vision_bundle.mjs";
import { calibrate, median, readFace, summarise, gazeOf } from "./analysis.js";

const $ = (id) => document.getElementById(id);
const video = $("video"), canvas = $("draw"), ctx = canvas.getContext("2d");
const INK = "#1b1734", OFFSET = 0.36, STRIPES_ACROSS = 5, HZ = 2; // the cold rows of the OPK table, at 2 a second

/** The test reads this to know where the eyes should be (test/browser-check.cjs). Nothing in the page uses it. */
const probe = (globalThis.eyeTest = { target: 0.5, phase: "idle", drift: 0, summary: null, ready: false });

let stream = null, reader = null, running = 0, run = null, stopped = false, recent = [];
const freshRun = () => ({ samples: [], workMs: [], cal: null, trials: [], opk: [], facing: [], blinks: null, homeYaw: 0, screenPerSecond: 0, captureTime: false });
class Stopped extends Error {}

// ------------------------------------------------------------------------------------------------ camera
function say(text) { $("status").textContent = text; }
function fail(text) { $("error").textContent = text; $("error").hidden = false; }

async function loadReader() {
  if (reader) return;
  say("Loading the face reader (about 20 MB, only the first time)…");
  const { default: text } = await import("./vendor/face_landmarker.js");
  const model = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const base = new URL("vendor", document.baseURI).href;
  const files = { wasmLoaderPath: `${base}/vision_wasm_internal.js`, wasmBinaryPath: `${base}/vision_wasm_internal.wasm` };
  // IMAGE, not VIDEO: in VIDEO mode the reader smooths over time, which flattens the quick jumps of following eyes.
  const make = (delegate) => FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetBuffer: model.slice(), delegate }, runningMode: "IMAGE", numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true });
  try { reader = await make("GPU"); reader.kind = "graphics chip"; } catch { reader = await make("CPU"); reader.kind = "processor"; }
}

async function openCamera(deviceId) {
  closeCamera();
  stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: "user" }), width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } } });
  video.srcObject = stream;
  await video.play();
  $("off").hidden = true; $("live").hidden = false;
  const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
  const now = stream.getVideoTracks()[0].getSettings().deviceId;
  $("cameras").replaceChildren(...cams.map((d, i) => new Option(d.label || `Camera ${i + 1}`, d.deviceId, false, d.deviceId === now)));
  $("pick").hidden = cams.length < 2;
  const id = ++running;
  if (video.requestVideoFrameCallback) {
    const frame = (now_, meta) => { if (id !== running) return; video.requestVideoFrameCallback(frame); read(meta.captureTime ?? now_, meta.captureTime != null); };
    video.requestVideoFrameCallback(frame);
  } else {
    let last = -1;
    const tick = (now_) => { if (id !== running) return; requestAnimationFrame(tick); if (video.currentTime !== last) { last = video.currentTime; read(now_, false); } };
    requestAnimationFrame(tick);
  }
}
function closeCamera() {
  running++;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null; video.srcObject = null;
  $("off").hidden = false; $("live").hidden = true;
}

/** One camera picture: read it, keep the numbers, forget the picture. */
function read(t, exact) {
  if (!reader || video.readyState < 2) return;
  const began = performance.now();
  const r = reader.detect(video);
  const work = performance.now() - began;
  const points = r.faceLandmarks[0];
  let s = { t, face: false, h: 0, yaw: 0, blink: 0 };
  if (points) {
    const score = Object.fromEntries((r.faceBlendshapes[0]?.categories ?? []).map((c) => [c.categoryName, c.score]));
    s = { t, face: true, ...readFace(points, r.facialTransformationMatrixes[0]?.data, ((score.eyeBlinkLeft ?? 0) + (score.eyeBlinkRight ?? 0)) / 2, video.videoWidth / video.videoHeight) };
  }
  if (run) { run.samples.push(s); run.workMs.push(work); run.captureTime ||= exact; }
  else { recent.push(s); if (recent.length > 60) recent.shift(); preview(points); }
}

function preview(points) {
  const c = $("mark"), g = c.getContext("2d");
  c.width = video.videoWidth; c.height = video.videoHeight;
  if (points) {
    g.strokeStyle = "#7dffb8"; g.lineWidth = Math.max(2, c.width / 320);
    for (const [centre, edge] of [[468, 469], [473, 474]]) {
      const a = points[centre], b = points[edge];
      g.beginPath(); g.arc(a.x * c.width, a.y * c.height, Math.max(3, Math.hypot((a.x - b.x) * c.width, (a.y - b.y) * c.height)), 0, 7); g.stroke();
    }
  }
  const found = recent.filter((s) => s.face).length / recent.length;
  const ok = recent.length >= 20 && found > 0.8;
  $("go").disabled = !ok;
  say(ok ? "Both eyes found. Keep your head comfortable and fairly still." : points ? "Hold still for a moment…" : "Looking for your face. Try more light, or move closer.");
  probe.ready = ok;
}

// ------------------------------------------------------------------------------------------------ the screen during the test
let W = 0, H = 0, frames = [];
function fit() {
  const ratio = Math.min(2, devicePixelRatio || 1);
  W = innerWidth; H = innerHeight;
  canvas.width = W * ratio; canvas.height = H * ratio;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
}
addEventListener("resize", () => { if (!$("stage").hidden) { fit(); run && (run.resized = true); } });

/** Draws every screen refresh until the time is up or `until` says so. Resolves with the first and last refresh times. */
function show(ms, paint, until) {
  return new Promise((resolve, reject) => {
    let first = 0;
    const tick = (now) => {
      if (stopped) return reject(new Stopped());
      first ||= now;
      frames.push(now);
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H);
      paint((now - first) / 1000);
      if (now - first >= ms || until?.()) return resolve({ from: first, to: now });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
function card(title, text) {
  $("cardTitle").textContent = title; $("cardText").textContent = text; $("card").hidden = false;
  $("next").focus();
  probe.phase = "card";
  return new Promise((resolve, reject) => {
    const poll = setInterval(() => { if (stopped) { clearInterval(poll); reject(new Stopped()); } }, 100);
    $("next").onclick = () => { clearInterval(poll); $("card").hidden = true; resolve(); };
  });
}
const disc = (x, y, r, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); };
const unit = () => Math.min(W, H);
function cross() { ctx.fillStyle = INK; const s = unit() * 0.025; ctx.fillRect(W / 2 - s, H / 2 - s / 5, 2 * s, s * 0.4); ctx.fillRect(W / 2 - s / 5, H / 2 - s, s * 0.4, 2 * s); }
function words(text, y = 0.5) { ctx.fillStyle = INK; ctx.font = `600 ${Math.round(unit() * 0.075)}px Rubik, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(text, W / 2, H * y); }
function target(x, r) { disc(x, H / 2, r, "#e2442f"); disc(x, H / 2, r * 0.68, "#fff"); disc(x, H / 2, r * 0.36, "#e2442f"); }
function stripes(offset) {
  const p = W / STRIPES_ACROSS;
  ctx.fillStyle = "#12205c";
  for (let x = ((offset % p) + p) % p - p; x < W + p; x += p) ctx.fillRect(x, 0, p / 2, H);
}
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
let audio = null;
function beep() {
  try { const o = audio.createOscillator(), g = audio.createGain(); g.gain.value = 0.15; o.frequency.value = 660; o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.25); } catch { /* the screen still says it */ }
}

// ------------------------------------------------------------------------------------------------ the parts
async function calibration() {
  await card("Follow the dot", "Look at the dot each time it moves. Move your eyes and keep your head still.");
  for (let attempt = 0; attempt < 2; attempt++) {
    const dots = [];
    for (const x of [0.5, 0.1, 0.7, 0.3, 0.9, 0.5, 0.9, 0.3, 0.7, 0.1]) {
      probe.target = x; probe.phase = "dot";
      // The eyes get 700 ms to arrive; what follows counts.
      const { from, to } = await show(1500, (t) => { disc(W * x, H / 2, unit() * (0.03 - 0.012 * Math.min(1, t)), "#5b4bdb"); disc(W * x, H / 2, unit() * 0.006, "#fff"); });
      dots.push({ x, samples: run.samples.filter((s) => s.t >= from + 700 && s.t <= to) });
    }
    run.cal = calibrate(dots);
    run.homeYaw = median(dots.flatMap((d) => d.samples).filter((s) => s.face).map((s) => s.yaw)) || 0;
    if (run.cal.ok) return true;
    if (attempt === 0) await card("Let's try the dot once more", run.cal.reason === "face" ? "The camera kept losing your face. Try more light, or sit a little closer." : "The camera could not tell left from right yet. Sit a little closer and move only your eyes.");
  }
  return false;
}

async function looks() {
  await card("Look or stay", "When it says LOOK, look at the target and tap it. When it says STAY, keep your eyes on the cross and don't tap.");
  const list = shuffle([...Array(16).fill("look"), ...Array(8).fill("stay")].map((kind, i) => ({ kind, side: i % 2 ? 1 : -1, offset: OFFSET })));
  for (const trial of list) {
    const x = W * (0.5 + trial.side * OFFSET), r = Math.max(36, unit() * 0.08);
    probe.target = 0.5; probe.phase = "wait";
    await show(1000, () => { cross(); words(trial.kind === "look" ? "LOOK" : "STAY", 0.36); });
    await show(500 + Math.random() * 500, cross);
    trial.tap = null;
    const tap = (e) => { if (trial.kind === "look" && trial.on && Math.hypot(e.clientX - x, e.clientY - H / 2) < r * 1.4) trial.tap ??= e.timeStamp; };
    canvas.addEventListener("pointerdown", tap);
    probe.phase = trial.kind; if (trial.kind === "look") probe.target = 0.5 + trial.side * OFFSET;
    try {
      let tapped = 0;
      const { to } = await show(trial.kind === "look" ? 2500 : 1500, () => { trial.on ||= performance.now(); cross(); target(x, r); }, () => trial.tap != null && (tapped ||= performance.now()) + 250 < performance.now());
      trial.off = to;
    } finally { canvas.removeEventListener("pointerdown", tap); }
    run.trials.push(trial);
  }
}

async function opk() {
  await card("Moving stripes", "Watch the stripes as they pass and let your eyes go where they want. When there is a target in the middle, keep your eyes on it.");
  const p = 1 / STRIPES_ACROSS, speed = p * HZ;
  const parts = [["still", 0, false], ["right", 1, false], ["left", -1, false], ["right-target", 1, true], ["left-target", -1, true]];
  for (const [id, dir, fixed] of parts) {
    const label = dir === 0 ? "Look at the middle" : fixed ? "Keep your eyes on the target" : "Watch the stripes";
    probe.phase = "wait"; probe.target = 0.5; probe.drift = 0;
    await show(1600, () => words(label));
    probe.phase = "opk"; probe.drift = fixed ? 0 : dir * speed;
    const { from, to } = await show(11500, (t) => { stripes(dir * speed * W * t); if (fixed || dir === 0) target(W / 2, unit() * 0.032); });
    // The first second and a half is for the eyes to settle.
    run.opk.push({ id, expect: dir === 0 || fixed ? "still" : "follows", from: from + 1500, to, speed: (dir || 1) * speed, still: dir === 0 });
  }
  probe.drift = 0;
}

async function awayAndBlinks() {
  await card("Look away until the beep", "First look at the screen. When it says LOOK AWAY, turn your head to the side of the room, and come back when you hear the beep.");
  for (let i = 0; i < 2; i++) for (const want of ["towards", "away"]) {
    probe.phase = want; probe.target = 0.5;
    const { from, to } = await show(4500, () => { words(want === "away" ? "LOOK AWAY" : "Look here"); });
    if (want === "away") beep();
    run.facing.push({ want, from: from + 1300, to });
  }
  probe.phase = "wait";
  await show(1500, () => words("Look here"));
  await card("Blink five times", "Press Continue, then blink five times, one at a time, about once a second.");
  probe.phase = "blink";
  const { from, to } = await show(8000, (t) => { words("Blink 5 times", 0.4); words(String(Math.max(1, Math.ceil(8 - t))), 0.6); });
  run.blinks = { asked: 5, from, to };
}

async function test() {
  run = freshRun(); frames = []; stopped = false; recent = [];
  try { audio ??= new AudioContext(); audio.resume(); } catch { audio = null; }
  $("stage").hidden = false;
  document.documentElement.requestFullscreen?.().catch(() => {});
  fit();
  let finished = false;
  try {
    if (await calibration()) {
      await looks();
      if ($("stripes").checked) await opk();
    }
    await awayAndBlinks();
    finished = true;
  } catch (e) { if (!(e instanceof Stopped)) { console.error(e); fail("Something went wrong: " + e.message); } }
  const gaps = frames.slice(1).map((t, i) => t - frames[i]).filter((d) => d < 500);
  run.screenPerSecond = gaps.length ? 1000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length) : 0;
  const done = run; run = null; probe.phase = "idle";
  const settings = stream?.getVideoTracks()[0].getSettings() ?? {};
  closeCamera();
  $("stage").hidden = true;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  results(done, summarise(done), settings, finished);
}

// ------------------------------------------------------------------------------------------------ results
const pct = (v) => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : "–"), ms = (v) => (Number.isFinite(v) ? `${Math.round(v)} ms` : "–");
const NAMES = { still: "Still stripes", right: "Stripes moving right", left: "Stripes moving left", "right-target": "Moving right, eyes on the target", "left-target": "Moving left, eyes on the target" };

function results(done, sum, settings, finished) {
  probe.summary = sum;
  $("intro").hidden = true; $("results").hidden = false; scrollTo(0, 0);
  const rows = [], add = (name, value, state, meaning) => rows.push({ name, value, state, meaning });
  const { look, stay } = sum;
  if (look) {
    const share = look.right / look.total;
    add("Eyes went to the target", `${look.right} of ${look.total}`, share >= 0.9 ? "good" : "poor", `You were asked to look each time.${look.unknown ? ` ${look.unknown} could not be measured.` : ""}`);
    add("Kept eyes on the center", `${stay.right} of ${stay.total}`, stay.right / stay.total >= 0.85 ? "good" : "poor", `The camera must also notice when nobody looked.${stay.unknown ? ` ${stay.unknown} could not be measured.` : ""}`);
    add("Time to look", ms(look.lookMs), "none", "From the target appearing to the eyes moving. It includes the camera's own delay, which we don't know yet.");
    add("From look to tap", ms(look.lookToTapMs), "none", "The hand's part of the response.");
  } else if (done.cal && !done.cal.ok) add("Following the dot", "Not good enough", "poor", "The camera could not tell where on the screen you were looking, so the target and stripe checks were skipped.");
  for (const o of sum.opk) {
    const word = o.verdict === "unknown" ? "Could not measure" : o.verdict === "follows" ? "Following seen" : "No following seen";
    add(NAMES[o.id], word, o.verdict === "unknown" ? "none" : o.verdict === o.expect ? "good" : "poor", o.expect === "follows" ? "Eyes normally follow and jump back here." : "The eyes should stay still here.");
  }
  if (sum.facing) {
    add("Facing the screen, when asked to", pct(sum.facing.towards), sum.facing.towards >= 0.9 ? "good" : "poor", "Should be close to 100%.");
    add("Facing the screen, when asked to look away", pct(sum.facing.away), sum.facing.away <= 0.15 ? "good" : "poor", "Should be close to 0%.");
  }
  if (sum.blinks) add("Blinks counted", `${sum.blinks.counted} of ${sum.blinks.asked}`, Math.abs(sum.blinks.counted - sum.blinks.asked) <= 1 ? "good" : "poor", "One natural extra blink is fine.");
  const good = rows.filter((r) => r.state === "good").length, judged = rows.filter((r) => r.state !== "none").length;
  add("Camera pictures a second", sum.camera.perSecond ? sum.camera.perSecond.toFixed(0) : "–", "none", `More is better; 60 is ideal. A face was found in ${pct(sum.camera.face)} of them.`);
  add("Work for each picture", ms(sum.camera.workMs), "none", `The screen refreshed ${Math.round(sum.camera.screenPerSecond)} times a second meanwhile.`);
  $("headline").textContent = !judged ? "The test was stopped early" : good === judged ? "The camera got every check right" : `The camera got ${good} of ${judged} checks right`;
  const lost = sum.opk.filter((o) => o.verdict === "unknown").length;
  $("lead").textContent = `${lost ? "Some of the stripe checks could not be measured: they need a face in view and at least 20 camera pictures a second. " : ""}${finished ? "" : "You stopped before the end, so some checks are missing. "}This says how well the camera works on this device. It says nothing about the person.`;
  $("rows").replaceChildren(...rows.map((r) => {
    const tr = document.createElement("tr"), th = document.createElement("th"), v = document.createElement("td"), m = document.createElement("td");
    th.scope = "row"; th.textContent = r.name; v.textContent = (r.state === "good" ? "✓ " : r.state === "poor" ? "✗ " : "") + r.value; v.className = `v ${r.state}`; m.textContent = r.meaning; m.className = "soft";
    tr.append(th, v, m); return tr;
  }));
  $("linesBox").hidden = !sum.opk.length;
  $("lines").replaceChildren(...(sum.opk.length ? done.opk : []).map((o) => line(o, done)));
  $("text").value = report(done, sum, settings, finished);
  $("text").hidden = true; $("copied").textContent = "";
}

/** Eye position over time for one stripes part; the box is half a screen high. */
function line(o, done) {
  const fig = document.createElement("figure"), NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), path = document.createElementNS(NS, "path"), cap = document.createElement("figcaption");
  const s = done.samples.filter((p) => p.t >= o.from && p.t < o.to), x = (p) => gazeOf(p) / done.cal.slope;
  const mid = median(s.filter((p) => p.face && p.blink < 0.4).map(x));
  let d = "", pen = false;
  for (const p of s) {
    if (!p.face || p.blink >= 0.4) { pen = false; continue; }
    const y = Math.min(118, Math.max(2, 60 - (x(p) - mid) * 240));
    d += `${pen ? "L" : "M"}${(((p.t - o.from) / (o.to - o.from)) * 300).toFixed(1)} ${y.toFixed(1)}`; pen = true;
  }
  svg.setAttribute("viewBox", "0 0 300 120"); svg.setAttribute("preserveAspectRatio", "none"); svg.setAttribute("role", "img"); svg.setAttribute("aria-label", `Eye position over ten seconds: ${NAMES[o.id]}`);
  path.setAttribute("vector-effect", "non-scaling-stroke"); path.setAttribute("d", d); svg.append(path); cap.textContent = NAMES[o.id]; fig.append(svg, cap);
  return fig;
}

function report(done, s, settings, finished) {
  const n = (v, d = 2) => (Number.isFinite(v) ? +v.toFixed(d) : null);
  return "Eye camera test\n" + JSON.stringify({
    device: $("device").value, glasses: $("glasses").checked, finished, screen: `${innerWidth}x${innerHeight}`, resized: !!done.resized,
    camera: { size: `${settings.width}x${settings.height}`, asked_fps: settings.frameRate ?? null, fps: n(s.camera.perSecond, 1), face: n(s.camera.face), work_ms: n(s.camera.workMs, 1), screen_fps: n(s.camera.screenPerSecond, 0), reader: reader?.kind, capture_time: done.captureTime },
    dot: s.calibration && { ok: s.calibration.ok, error_share_of_screen: n(s.calibration.error, 3), fit: n(s.calibration.r2) },
    look: s.look && { right: s.look.right, of: s.look.total, unknown: s.look.unknown, look_ms: n(s.look.lookMs, 0), look_to_tap_ms: n(s.look.lookToTapMs, 0) }, stay: s.stay,
    stripes: s.opk.map((o) => ({ part: o.id, verdict: o.verdict, evidence: n(o.evidence, 0), eye_speed_vs_stripes: n(o.ratio, 1), tracked: n(o.tracked) })),
    facing: s.facing && { towards: n(s.facing.towards), away: n(s.facing.away) }, blinks: s.blinks,
  }, null, 1);
}

// ------------------------------------------------------------------------------------------------ buttons
const ua = navigator.userAgent, touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
$("device").value = /iPad/.test(ua) || touchMac ? "iPad" : /Android/.test(ua) ? "Android tablet" : /Windows/.test(ua) ? "Windows laptop" : /Macintosh/.test(ua) ? "Mac" : /CrOS/.test(ua) ? "Chromebook" : "";

async function turnOn(deviceId) {
  $("on").disabled = true; $("error").hidden = true;
  try {
    say("Waiting for the camera…");
    await openCamera(deviceId);
    await loadReader();
    recent = [];
    $("on").hidden = true; $("go").hidden = false;
  } catch (e) {
    console.error(e);
    closeCamera();
    say("The camera is off.");
    fail(e.name === "NotAllowedError" ? "The camera isn't allowed here. If you just allowed it, press the button again. In the Claude app it doesn't work: open this page in Safari or Chrome."
      : e.name === "NotFoundError" || e.name === "OverconstrainedError" ? "No camera was found on this device."
      : e.name === "NotReadableError" ? "Another app is using the camera. Close it and try again." : "The face reader could not start: " + e.message);
  }
  $("on").disabled = false;
}
$("on").onclick = () => turnOn();
$("cameras").onchange = (e) => turnOn(e.target.value);
$("go").onclick = test;
$("stop").onclick = () => { stopped = true; };
$("again").onclick = () => { $("results").hidden = true; $("intro").hidden = false; $("go").hidden = true; $("go").disabled = true; $("on").hidden = false; say("Press the button to turn the camera on again."); };
$("copy").onclick = async () => {
  try { await navigator.clipboard.writeText($("text").value); $("copied").textContent = "Copied. Paste it into the project thread."; }
  catch { $("text").hidden = false; $("text").select(); $("copied").textContent = "Select the text below and copy it."; }
};
addEventListener("pagehide", closeCamera);
