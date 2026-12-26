/**
 * The real face reader on drawn faces, picture by picture, with its own clock: this computer is too slow to read a
 * live camera at full speed, so the pictures are stepped at exactly 30 or 60 a second instead.
 * node test/reader-check.cjs 30|60 [noise of the drawn picture, 0-60]
 */
const http = require("http"), fs = require("fs"), path = require("path"), { chromium } = require("playwright");
const fps = Number(process.argv[2] || 30), noise = Number(process.argv[3] || 0);
const root = path.join(__dirname, "..");
const types = { ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm" };
(async () => {
  const server = http.createServer((q, s) => {
    if (q.url === "/") { s.writeHead(200, { "content-type": "text/html" }); return s.end('<script src="/test/drawn-face.js"></script>'); }
    const f = path.join(root, path.normalize(q.url));
    if (!f.startsWith(root) || !fs.existsSync(f)) { s.writeHead(404); return s.end(); }
    s.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(s);
  }).listen(0);
  const browser = await chromium.launch(), page = await browser.newPage();
  await page.goto(`http://localhost:${server.address().port}/`);
  const out = await page.evaluate(async ({ fps, noise }) => {
    const { FaceLandmarker } = await import("/page/vendor/vision_bundle.mjs");
    const A = await import("/page/analysis.js");
    const model = Uint8Array.from(atob((await import("/page/vendor/face_landmarker.js")).default), (c) => c.charCodeAt(0));
    const reader = await FaceLandmarker.createFromOptions({ wasmLoaderPath: "/page/vendor/vision_wasm_internal.js", wasmBinaryPath: "/page/vendor/vision_wasm_internal.wasm" }, { baseOptions: { modelAssetBuffer: model, delegate: "CPU" }, runningMode: "IMAGE", numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true });
    const c = document.createElement("canvas"); c.width = 640; c.height = 480;
    const g = c.getContext("2d", { willReadFrequently: true });
    let clock = 0;
    const film = (gaze, ms) => {
      const from = clock, s = [];
      for (; clock - from < ms; clock += 1000 / fps) {
        drawFace(g, { gaze: gaze(clock - from) });
        if (noise) { const im = g.getImageData(0, 0, 640, 480), d = im.data; for (let i = 0; i < d.length; i += 4) { const n = (Math.random() + Math.random() - 1) * noise; d[i] += n; d[i + 1] += n; d[i + 2] += n; } g.putImageData(im, 0, 0); }
        const r = reader.detect(c), p = r.faceLandmarks[0];
        s.push(p ? { t: clock, face: true, ...A.readFace(p, r.facialTransformationMatrixes[0].data, 0, 640 / 480) } : { t: clock, face: false });
      }
      return { samples: s, from, to: clock };
    };
    film(() => 0.5, 500);
    const cal = A.calibrate([0.5, 0.1, 0.7, 0.3, 0.9].map((x) => ({ x, samples: film(() => x, 900).samples.slice(fps * 0.3) })));
    const saw = (v) => (t) => 0.5 + v * 0.8 * (((t % 330) - 165) / 1000);
    const opk = {};
    for (const [id, v] of [["still", 0], ["right", 0.4], ["left", -0.4]]) { const f = film(saw(v), 7000); opk[id] = A.readOpk(cal, f.samples, { ...f, speed: v || 0.4, still: !v }); opk[id].trace = f.samples.slice(0, 24).map((s) => +((A.gazeOf(s) / cal.slope) % 10).toFixed(3)); }
    const look = [];
    for (const side of [1, -1]) { const f = film((t) => (t < 700 ? 0.5 : 0.5 + side * 0.36), 1400); look.push(A.readTrial(cal, f.samples, { on: f.from + 500, off: f.to, side, offset: 0.36 })); }
    return { cal, opk, look };
  }, { fps, noise });
  await browser.close(); server.close();
  console.log(fps, noise, JSON.stringify(out));
  const ok = out.cal.ok && out.opk.still.verdict === "still" && out.opk.right.verdict === "follows" && out.opk.left.verdict === "follows" && out.look[0].seen === "right" && out.look[1].seen === "left";
  console.log(ok ? "PASS" : "FAIL");
  process.exit(ok ? 0 : 1);
})();
