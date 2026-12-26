import test from "node:test";
import assert from "node:assert/strict";
import { calibrate, countBlinks, facingShare, median, readFace, readOpk, readTrial } from "../page/analysis.js";

/** Repeatable noise. */
const rng = (seed) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const gauss = (r) => Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(2 * Math.PI * r());
/** Samples of eyes at screen place x(t), 0.2 of an eye width across the whole screen. */
const eyes = (x, from, to, { fps = 30, noise = 0.004, seed = 7, yaw = 0 } = {}) => {
  const r = rng(seed), out = [];
  for (let t = from; t < to; t += 1000 / fps) out.push({ t, face: true, yaw, blink: 0, h: (x(t) - 0.5) * 0.2 + noise * gauss(r) });
  return out;
};
const cal = calibrate([0.1, 0.3, 0.5, 0.7, 0.9].map((x) => ({ x, samples: eyes(() => x, 0, 800) })));

test("calibration finds the line and refuses eyes that did not move", () => {
  assert.ok(cal.ok);
  assert.ok(Math.abs(cal.slope - 0.2) < 0.02);
  assert.ok(cal.error < 0.03);
  assert.equal(calibrate([0.1, 0.3, 0.5, 0.7, 0.9].map((x, i) => ({ x, samples: eyes(() => 0.5, 0, 800, { seed: i + 1 }) }))).ok, false);
  assert.equal(calibrate([]).ok, false);
});

test("a look to a target is seen, with its side and time", () => {
  for (const side of [-1, 1]) {
    const s = eyes((t) => (t < 1250 ? 0.5 : 0.5 + side * 0.36), 0, 2500);
    const r = readTrial(cal, s, { on: 1000, off: 2500, side, offset: 0.36 });
    assert.equal(r.seen, side > 0 ? "right" : "left");
    assert.ok(Math.abs(r.lookMs - 250) <= 35, String(r.lookMs));
  }
});

test("staying on the centre is not a look, and a lost face is unknown, never 'did not look'", () => {
  assert.equal(readTrial(cal, eyes(() => 0.5, 0, 2500), { on: 1000, off: 2500, side: 1, offset: 0.36 }).seen, "center");
  const lost = eyes(() => 0.5, 0, 2500).map((s) => (s.t > 1100 ? { ...s, face: false } : s));
  assert.equal(readTrial(cal, lost, { on: 1000, off: 2500, side: 1, offset: 0.36 }).seen, "unknown");
});

test("following a moving picture is told from still eyes, both ways, at 30 and 60 pictures a second", () => {
  // Drift at 80% of the picture's speed for 400 ms, then a jump back.
  const saw = (speed) => (t) => 0.5 + speed * 0.8 * (((t % 400) - 200) / 1000);
  for (const fps of [30, 60]) for (const noise of [0.002, 0.004]) for (const speed of [-0.4, 0.4]) {
    const o = { from: 0, to: 10000, speed };
    const f = readOpk(cal, eyes(saw(speed), 0, 10000, { fps, noise }), o);
    assert.equal(f.verdict, "follows", `${fps} ${noise} ${speed} ${JSON.stringify(f)}`);
    assert.equal(readOpk(cal, eyes(() => 0.5, 0, 10000, { fps, noise }), o).verdict, "still");
  }
  assert.equal(readOpk(cal, eyes(() => 0.5, 0, 10000).map((s) => ({ ...s, face: false })), { from: 0, to: 10000, speed: 0.4 }).verdict, "unknown");
});

test("still eyes are rarely called following", () => {
  let wrong = 0;
  for (let seed = 1; seed <= 60; seed++) if (readOpk(cal, eyes(() => 0.5, 0, 10000, { noise: 0.006, seed: seed * 7919 }), { from: 0, to: 10000, speed: 0.4 }).verdict === "follows") wrong++;
  assert.ok(wrong <= 2, `${wrong} of 60`);
});

test("blinks and facing", () => {
  const s = [0, 0.7, 0.6, 0.4, 0.1, 0.8, 0.2].map((blink, i) => ({ t: i * 33, face: true, blink, yaw: 0, h: 0 }));
  assert.equal(countBlinks(s), 2);
  assert.equal(facingShare([{ face: true, yaw: 2 }, { face: true, yaw: 40 }, { face: false, yaw: 0 }, { face: true, yaw: -5 }], 0), 0.5);
});

test("an iris nearer the picture's left corner reads as looking to the viewer's right", () => {
  const p = Array.from({ length: 478 }, () => ({ x: 0, y: 0 }));
  Object.assign(p, { 33: { x: 0.3, y: 0.4 }, 133: { x: 0.4, y: 0.4 }, 362: { x: 0.6, y: 0.4 }, 263: { x: 0.7, y: 0.4 }, 468: { x: 0.33, y: 0.4 }, 473: { x: 0.63, y: 0.4 } });
  assert.ok(Math.abs(readFace(p, null, 0, 1.6).h - 0.2) < 1e-9);
  assert.equal(median([3, 1, 2]), 2);
});
