/**
 * The whole page in Chromium with a drawn face in place of the camera, so no person is filmed. The drawn eyes do what
 * the page asks (mode "good") or never move (mode "frozen"); the page's verdicts are then checked.
 * node test/browser-check.cjs good|frozen [folder for screenshots]
 */
const http = require("http"), fs = require("fs"), path = require("path"), { chromium } = require("playwright");
const mode = process.argv[2] || "good", shots = process.argv[3];
const root = path.join(__dirname, "../page");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm" };

function fakeCamera(mode) {
  const c = document.createElement("canvas"); c.width = 640; c.height = 480;
  const g = c.getContext("2d"), history = []; let drift = 0, last = performance.now(), jump = 0;
  function paint() {
    const now = performance.now(), dt = (now - last) / 1000, e = window.eyeTest ?? { target: 0.5, phase: "idle", drift: 0 };
    last = now;
    history.push({ t: now, x: e.target }); while (history.length > 2 && history[1].t < now - 220) history.shift();
    // Drift with the stripes at 80% of their speed, and jump back every 330 ms.
    if (e.drift) { drift += e.drift * 0.8 * dt; if (now - jump > 330) { drift = -e.drift * 0.8 * 0.165; jump = now; } } else drift = 0;
    const gaze = mode === "frozen" && e.phase !== "dot" ? 0.5 : history[0].x + drift;
    const blinking = e.phase === "blink" && now - (paint.blinkFrom ??= now) < 5000 && (now - paint.blinkFrom) % 1000 > 400 && (now - paint.blinkFrom) % 1000 < 650;
    drawFace(g, { gaze, blinking, away: e.phase === "away" });
    requestAnimationFrame(paint);
  }
  paint();
  navigator.mediaDevices.getUserMedia = async () => c.captureStream(30);
  // Tap targets like a person would: 350 ms after the eyes arrive.
  let phase = "";
  setInterval(() => {
    const e = window.eyeTest; if (!e || e.phase === phase) return; phase = e.phase;
    if (phase === "look") setTimeout(() => document.getElementById("draw").dispatchEvent(new PointerEvent("pointerdown", { clientX: innerWidth * e.target, clientY: innerHeight / 2 })), 570);
  }, 5);
}

(async () => {
  const server = http.createServer((q, s) => {
    const f = path.join(root, path.normalize(q.url === "/" ? "/index.html" : q.url.split("?")[0]));
    if (!f.startsWith(root) || !fs.existsSync(f)) { s.writeHead(404); return s.end(); }
    s.writeHead(200, { "content-type": types[path.extname(f)] || "text/plain" }); fs.createReadStream(f).pipe(s);
  }).listen(0);
  const origin = `http://localhost:${server.address().port}`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
  const outside = [], errors = [];
  page.on("request", (r) => { if (/^http/.test(r.url()) && !r.url().startsWith(origin)) outside.push(r.url()); });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(/fonts\.googleapis/, (r) => r.abort());
  await page.addInitScript({ content: fs.readFileSync(path.join(__dirname, "drawn-face.js"), "utf8") + "\nglobalThis.drawFace = drawFace;" });
  await page.addInitScript(fakeCamera, mode);
  const shot = async (n) => { if (shots) await page.screenshot({ path: path.join(shots, `${mode}-${n}.png`), fullPage: n === "results" }); };
  await page.goto(origin); await shot("intro");
  await page.click("#on");
  await page.waitForFunction(() => window.eyeTest?.ready, null, { timeout: 90000 }).catch(async (e) => { console.log(await page.textContent("#status"), await page.textContent("#error"), errors); await shot("stuck"); throw e; });
  await shot("ready");
  await page.click("#go");
  const seen = new Set(), began = Date.now();
  while (Date.now() - began < 280000) {
    const st = await page.evaluate(() => ({ phase: window.eyeTest.phase, done: !!window.eyeTest.summary }));
    if (st.done) break;
    if (!seen.has(st.phase)) { seen.add(st.phase); await shot(st.phase); }
    if (st.phase === "card") await page.click("#next");
    await page.waitForTimeout(150);
  }
  await shot("results");
  const s = await page.evaluate(() => window.eyeTest.summary);
  console.log(await page.inputValue("#text"));
  await browser.close(); server.close();
  const bad = [], want = (ok, what) => { if (!ok) bad.push(what); };
  // This computer may be too slow for the stripes; the page must then say so. reader-check.cjs covers full speed.
  const slow = s.camera.perSecond < 21, following = slow ? ["unknown", "follows"] : ["follows"], still = slow ? ["unknown", "still"] : ["still"];
  const verdict = (id) => s.opk.find((o) => o.id === id)?.verdict;
  want(!errors.length, "page errors: " + errors); want(outside.every((u) => /fonts\.googleapis/.test(u)), "requests outside: " + outside);
  want(s.calibration?.ok, "calibration"); want(s.stay?.right === 8, "stay"); want(still.includes(verdict("still")), "still stripes");
  want(still.includes(verdict("right-target")) && still.includes(verdict("left-target")), "eyes on the target");
  if (mode === "good") { want(s.look?.right >= 15, "look"); want(following.includes(verdict("right")) && following.includes(verdict("left")), "following"); want(s.blinks?.counted === 5, "blinks"); want(s.facing?.towards > 0.9 && s.facing?.away < 0.1, "facing"); }
  else { want(s.look?.right === 0, "no looks"); want(still.includes(verdict("right")) && still.includes(verdict("left")), "nothing followed"); }
  console.log(bad.length ? "FAIL: " + bad.join("; ") : "PASS " + mode);
  process.exit(bad.length ? 1 : 0);
})();
