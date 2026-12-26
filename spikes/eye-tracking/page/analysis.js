/**
 * What the camera's numbers mean. Pure: no clock, no I/O, no DOM, so every rule here can be tested without a camera.
 *
 * Only left-right looking is measured. Two signals are joined into one "gaze" number per camera picture:
 *   h    where the iris sits between the corners of the eye, 0 = middle, positive = towards the viewer's right
 *   yaw  how far the head is turned, in degrees, positive = towards the viewer's right
 * gaze = h + yaw / DEG_PER_EYE_WIDTH, so turning the head while looking at the same place roughly cancels out.
 */
export const DEG_PER_EYE_WIDTH = 130;

/** Face-mesh points: the corners of each eye from left to right in the picture, and the two iris centres. */
const EYES = [[33, 133], [362, 263]];
const IRISES = [468, 473];

export const median = (a) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

/** One camera picture's landmarks (and head matrix, blink scores) to the few numbers that are kept. */
export function readFace(points, matrix, blink, aspect) {
  const P = (i) => ({ x: points[i].x * aspect, y: points[i].y });
  const h = EYES.map(([l, r]) => {
    const a = P(l), b = P(r), dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
    const near = IRISES.map(P).sort((p, q) => dist(p, a, b) - dist(q, a, b))[0];
    // The camera sees the viewer unmirrored: towards the picture's left is towards the viewer's right.
    return 0.5 - ((near.x - a.x) * dx + (near.y - a.y) * dy) / len2;
  });
  const yaw = matrix ? -Math.atan2(matrix[8], matrix[10]) * 180 / Math.PI : 0;
  return { h: (h[0] + h[1]) / 2, yaw, blink };
}
const dist = (p, a, b) => Math.hypot(p.x - (a.x + b.x) / 2, p.y - (a.y + b.y) / 2);

export const gazeOf = (s) => s.h + s.yaw / DEG_PER_EYE_WIDTH;
/** Pictures the eyes can be read from: a face was found and the lids are not closing. */
export const usable = (samples) => samples.filter((s) => s.face && s.blink < 0.4);
const between = (samples, from, to) => samples.filter((s) => s.t >= from && s.t < to);

/** Dots at known places across the screen (x from 0 to 1) to a straight line from gaze to screen place. */
export function calibrate(dots) {
  const pts = dots.map((d) => ({ x: d.x, g: median(usable(d.samples).map(gazeOf)), n: usable(d.samples).length })).filter((p) => p.n >= 5);
  if (new Set(pts.map((p) => p.x)).size < 4) return { ok: false, reason: "face" };
  const mx = mean(pts.map((p) => p.x)), mg = mean(pts.map((p) => p.g));
  const sxx = pts.reduce((s, p) => s + (p.x - mx) ** 2, 0), sxg = pts.reduce((s, p) => s + (p.x - mx) * (p.g - mg), 0);
  const slope = sxg / sxx; // gaze per screen width
  const sgg = pts.reduce((s, p) => s + (p.g - mg) ** 2, 0);
  const r2 = sgg ? sxg ** 2 / (sxx * sgg) : 0;
  const cal = { slope, g0: mg - slope * mx, r2 };
  cal.error = slope ? mean(pts.map((p) => Math.abs(screenX(cal, p.g) - p.x))) : Infinity;
  cal.ok = slope > 0 && r2 >= 0.7;
  if (!cal.ok) cal.reason = "spread";
  return cal;
}
export const screenX = (cal, g) => (g - cal.g0) / cal.slope;

/**
 * One target. The eyes are compared with where they were just before it appeared, so slow drift does not matter.
 * trial = { on, off, side: -1 | 1, offset: distance of the target from the centre in screen widths }
 */
export function readTrial(cal, samples, trial) {
  const before = usable(between(samples, trial.on - 400, trial.on));
  const all = between(samples, trial.on, trial.off), after = usable(all);
  if (before.length < 3 || after.length < 5 || after.length < all.length * 0.5) return { seen: "unknown", lookMs: null };
  const base = median(before.map(gazeOf));
  const need = cal.slope * trial.offset * 0.45;
  for (let i = 0; i + 1 < after.length; i++) {
    const a = gazeOf(after[i]) - base, b = gazeOf(after[i + 1]) - base;
    if (Math.abs(a) >= need && Math.abs(b) >= need && a * b > 0) return { seen: a > 0 ? "right" : "left", lookMs: after[i].t - trial.on };
  }
  return { seen: "center", lookMs: null };
}

/**
 * Eyes during a moving picture. While the eyes follow, they drift with it and jump back, a saw-tooth line.
 * For each possible drift speed, the drift is taken away and what is left is explained by level stretches with jumps
 * between them; the speed that leaves the least unexplained wins. "evidence" is how much better the best speed in the
 * picture's direction explains the eyes than standing still or going the other way does, in units of the noise.
 * speed = the picture's speed in screen widths a second, signed. For a still picture pass still: true and the speed
 * of the moving ones: then drifting either way counts, which shows how often the test is fooled.
 */
export const EVIDENCE_NEEDED = 20;
export function readOpk(cal, samples, { from, to, speed, still = false }) {
  const all = between(samples, from, to), ok = usable(all);
  const tracked = all.length ? ok.length / all.length : 0;
  // Under 20 pictures a second the drift between two jumps is only a few points long.
  if (all.length < (20 * (to - from)) / 1000 || tracked < 0.6) return { verdict: "unknown", tracked };
  const t = ok.map((s) => (s.t - from) / 1000), x = ok.map((s) => gazeOf(s) / cal.slope);
  const x0 = median(x);
  for (let i = 0; i < x.length; i++) x[i] -= x0;
  const unit = Math.abs(speed), drifts = Array.from({ length: 31 }, (_, i) => i - 15);
  // The noise of one picture, from differences three pictures apart (neighbouring pictures share some of their error),
  // at the drift that leaves the least of it.
  const spread = (drift) => median(x.slice(3).map((v, i) => Math.abs(v - x[i] - drift * (t[i + 3] - t[i]))));
  const variance = Math.max((Math.min(...drifts.map((k) => spread((k / 10) * unit))) / 0.6745) ** 2 / 2, 1e-7);
  const cost = new Map(drifts.map((k) => [k, unexplained(t, x, (k / 10) * unit, variance)]));
  const best = (keys) => keys.reduce((a, b) => (cost.get(b) < cost.get(a) ? b : a));
  const towards = (sign) => {
    const with_ = best(drifts.filter((k) => k * sign >= 2)), not = best(drifts.filter((k) => k * sign <= 0));
    return { ratio: (with_ * sign) / 10, evidence: (cost.get(not) - cost.get(with_)) / variance };
  };
  const r = still ? [towards(1), towards(-1)].sort((a, b) => b.evidence - a.evidence)[0] : towards(Math.sign(speed));
  return { verdict: r.evidence >= EVIDENCE_NEEDED ? "follows" : "still", tracked, ratio: r.ratio, evidence: r.evidence };
}

/** The least squared error left after taking the drift away and fitting level stretches; each jump costs 12 variances. */
function unexplained(t, x, drift, variance) {
  const n = x.length, s1 = new Float64Array(n + 1), s2 = new Float64Array(n + 1), c = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { const y = x[i] - drift * t[i]; s1[i + 1] = s1[i] + y; s2[i + 1] = s2[i] + y * y; }
  const jump = 12 * variance;
  c[0] = -jump;
  for (let i = 1; i <= n; i++) {
    let m = Infinity;
    for (let j = i - 1; j >= 0 && t[i - 1] - t[j] <= 3; j--) {
      const sum = s1[i] - s1[j], v = c[j] + jump + s2[i] - s2[j] - (sum * sum) / (i - j);
      if (v < m) m = v;
    }
    c[i] = m;
  }
  return c[n];
}

/** Blinks: the lid score rises over 0.5 and falls under 0.3 again. */
export function countBlinks(samples) {
  let shut = false, n = 0;
  for (const s of samples) {
    if (!s.face) continue;
    if (!shut && s.blink > 0.5) { shut = true; n++; } else if (shut && s.blink < 0.3) shut = false;
  }
  return n;
}

/** Share of pictures in which the viewer faces the screen. No face at all counts as not facing. */
export function facingShare(samples, homeYaw) {
  if (!samples.length) return NaN;
  return samples.filter((s) => s.face && Math.abs(s.yaw - homeYaw) < 20).length / samples.length;
}

/** Everything the results screen shows, from the raw numbers of one run. Parts that did not run are null. */
export function summarise(run) {
  const { samples } = run;
  const span = samples.length > 1 ? (samples.at(-1).t - samples[0].t) / 1000 : 0;
  const out = {
    camera: { perSecond: span ? (samples.length - 1) / span : 0, face: samples.length ? samples.filter((s) => s.face).length / samples.length : 0, workMs: median(run.workMs), screenPerSecond: run.screenPerSecond },
    calibration: run.cal ? { ok: run.cal.ok, error: run.cal.error, r2: run.cal.r2 } : null,
    look: null, stay: null, opk: [], facing: null, blinks: null,
  };
  if (run.cal?.ok && run.trials.length) {
    const read = run.trials.map((t) => ({ ...t, ...readTrial(run.cal, samples, t) }));
    const look = read.filter((t) => t.kind === "look"), stay = read.filter((t) => t.kind === "stay");
    const right = look.filter((t) => t.seen === (t.side > 0 ? "right" : "left"));
    const tapped = right.filter((t) => t.tap != null);
    out.look = { total: look.length, right: right.length, unknown: look.filter((t) => t.seen === "unknown").length, lookMs: median(right.map((t) => t.lookMs)), lookToTapMs: median(tapped.map((t) => t.tap - t.on - t.lookMs)) };
    out.stay = { total: stay.length, right: stay.filter((t) => t.seen === "center").length, unknown: stay.filter((t) => t.seen === "unknown").length };
  }
  if (run.cal?.ok) out.opk = run.opk.map((o) => ({ id: o.id, expect: o.expect, ...readOpk(run.cal, samples, o) }));
  if (run.facing.length) {
    const share = (want) => mean(run.facing.filter((f) => f.want === want).map((f) => facingShare(between(samples, f.from, f.to), run.homeYaw)));
    out.facing = { towards: share("towards"), away: share("away") };
  }
  if (run.blinks) out.blinks = { asked: run.blinks.asked, counted: countBlinks(between(samples, run.blinks.from, run.blinks.to)) };
  return out;
}
