/** The road: a closed loop through a canyon. Everything asks it where the ground is, so wheels and pictures agree. */
import * as THREE from "three";
import { ImprovedNoise } from "three/examples/jsm/math/ImprovedNoise.js";

const P = new ImprovedNoise();
export const noise = (x, y, z) => P.noise(x + 91.7, y + 17.3, z + 43.1);
export const fbm = (x, y, z, oct = 4) => {
  let a = 0.5, t = 0;
  for (let i = 0; i < oct; i++) {
    t += a * noise(x, y, z);
    x *= 2.03; y *= 2.03; z *= 2.03; a *= 0.5;
  }
  return t;
};
export const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Same numbers every time, so a stretch of road always looks the same. */
export function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pts = [];
for (let i = 0; i < 40; i++) {
  const a = (-i / 40) * Math.PI * 2, r = 345 + 62 * Math.sin(2 * a + 0.5) + 30 * Math.sin(3 * a + 1.2) + 13 * Math.sin(5 * a + 2);
  pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
}
const curve = new THREE.CatmullRomCurve3(pts, true);
curve.arcLengthDivisions = 2000;
export const LENGTH = curve.getLength();
export const N = 1200;
export const STEP = LENGTH / N;
const raw = curve.getSpacedPoints(N).slice(0, N);
// Start where the road runs toward the low sun.
let first = 0, best = -9;
raw.forEach((p, i) => {
  const q = raw[(i + 30) % N], d = q.clone().sub(p).normalize(), score = d.x * 0.3 + d.z * -0.95;
  if (score > best) [best, first] = [score, i];
});
export const road = raw.map((_, i) => {
  const p = raw[(i + first) % N], a = raw[(i + first + N - 1) % N], b = raw[(i + first + 1) % N], t = b.clone().sub(a).normalize(), k = (i / N) * Math.PI * 2;
  return { x: p.x, z: p.z, tx: t.x, tz: t.z, y: 3.2 * Math.sin(k * 3 + 0.6) + 1.7 * Math.sin(k * 8 + 2) + 0.5 * Math.sin(k * 21) };
});
const wrap = (i) => ((i % N) + N) % N;
/** Centre of the road at `s` metres; `right` of it is (-tz, tx). */
export function at(s) {
  const f = s / STEP, i = Math.floor(f), k = f - i, a = road[wrap(i)], b = road[wrap(i + 1)], m = (u, w) => u + (w - u) * k;
  const tx = m(a.tx, b.tx), tz = m(a.tz, b.tz), l = Math.hypot(tx, tz);
  return { x: m(a.x, b.x), z: m(a.z, b.z), y: m(a.y, b.y), tx: tx / l, tz: tz / l };
}
/** Half the width of the canyon floor; `side` is -1 (left) or 1 (right). */
export function floorWidth(s, side) {
  const p = at(s);
  return 27 + 15 * (0.5 + noise(p.x * 0.011, side * 5, p.z * 0.011)) + 5 * noise(p.x * 0.04, side * 9, p.z * 0.04);
}
/** Height of the ground at `u` metres right of the centre. */
export function ground(s, u) {
  const p = at(s), x = p.x - p.tz * u, z = p.z + p.tx * u, a = Math.abs(u);
  return p.y + 1.5 * smooth(9, 16, a) * (0.45 + fbm(x * 0.05, 3, z * 0.05, 3)) + 0.09 * smooth(30, 0, a) * noise(x * 0.35, 1, z * 0.35) + 3.4 * smooth(16, 44, a) * (0.5 + 0.7 * noise(x * 0.03, 8, z * 0.03));
}
/** Nearest place on the road to (x, z), searching near `near`. */
export function locate(x, z, near) {
  let bi = 0, bd = 1e9;
  const c = Math.round(near / STEP);
  for (let i = c - 14; i <= c + 14; i++) {
    const r = road[wrap(i)], d = (r.x - x) ** 2 + (r.z - z) ** 2;
    if (d < bd) [bd, bi] = [d, i];
  }
  const r = road[wrap(bi)], dx = x - r.x, dz = z - r.z;
  return { s: bi * STEP + dx * r.tx + dz * r.tz, u: dx * -r.tz + dz * r.tx, tx: r.tx, tz: r.tz };
}
