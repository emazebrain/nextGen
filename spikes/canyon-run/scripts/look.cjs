// Takes still pictures of the built page: node scripts/look.cjs <folder> [level] [names]
const { chromium } = require("playwright"), path = require("path");
const SHOTS = { start: [20, 0, 1.2, {}], boost: [470, -2, 1.6, { boost: true }], turn: [900, 3, 1.1, { steer: 0.5 }], deep: [1350, 0, 1.2, {}], far: [1800, -3, 1.2, {}], car: [60, 0, 0.9, {}, [3.1, 1.7, 5.2]], front: [60, 0, 0.5, {}, [-3.6, 1.5, -4.6]] };
(async () => {
  const [out = ".", level = "3", only] = process.argv.slice(2), b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] }), p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  p.on("console", (m) => ["error", "warning"].includes(m.type()) && console.log(m.type(), m.text().slice(0, 1500)));
  p.on("pageerror", (e) => console.log("PAGE", e.stack));
  await p.goto("file://" + path.resolve(__dirname, "../dist/index.html"));
  await p.waitForFunction(() => globalThis.__look, null, { timeout: 240000 });
  await p.evaluate((l) => { __look.stop(); __look.level(l); __look.hud(); }, Number(level));
  if (!only) console.log("lap", JSON.stringify(await p.evaluate(() => __look.lap())));
  for (const [n, a] of Object.entries(SHOTS)) {
    if (only && !only.split(",").includes(n)) continue;
    console.log(n, JSON.stringify(await p.evaluate((x) => __look.shot(...x), a)));
    await p.screenshot({ path: path.join(out, n + ".png"), timeout: 120000 });
  }
  await b.close();
})();
