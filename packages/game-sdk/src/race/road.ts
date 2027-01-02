/**
 * The road: bends and straights, through a canyon or along a sea channel, that repeat after one round. Pure. The rules, the vehicles and the
 * picture all ask it where the ground is, so they always agree.
 *
 * `s` is metres along the road and never starts again: after one round the same stretch comes back, moved by `shift`.
 * `u` is metres to the right of the middle of the road.
 */
import { ImprovedNoise } from "three/addons/math/ImprovedNoise.js";

/** Which way most bends go. "right" and "left": three of four. */
export type Bends = "right" | "left" | "equal"; // physical-ok: the way the road turns

const P = new ImprovedNoise();
export const noise = (x: number, y: number, z: number): number => P.noise(x + 91.7, y + 17.3, z + 43.1);
export function fbm(x: number, y: number, z: number, octaves = 4): number {
  let a = 0.5, t = 0;
  for (let i = 0; i < octaves; i++) {
    t += a * noise(x, y, z);
    x *= 2.03;
    y *= 2.03;
    z *= 2.03;
    a *= 0.5;
  }
  return t;
}
export function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** One round is three times this: a straight, then a bend, four times over. */
const STRAIGHTS = [200, 70, 200, 70];
const BEND_M = 110, BEND_RAD = Math.PI / 3, PARTS = 3;
/** 1 = a bend to the right. Three to one closes a ring; one to one comes out further along, the same way up. */
const TURNS: Record<Bends, number[]> = { right: [1, -1, 1, 1], left: [-1, 1, -1, -1], equal: [1, -1, -1, 1] }; // physical-ok: the way the road turns
const PART_M = STRAIGHTS.reduce((a, b) => a + b, 0) + 4 * BEND_M;

export const LENGTH = PART_M * PARTS;
/** Points of one round. */
export const N = 1440;
export const STEP = LENGTH / N;
/** The low sun stands here; the road starts toward it. */
const START_HEADING = Math.atan2(-0.95, 0.3);
/** Before the end of a round the ground turns into that of the start, so there is no step. */
const BLEND_M = 120;

export interface Place {
  x: number;
  z: number;
  y: number;
  /** The way the road goes here, one metre long. Right of it is (-tz, tx). */
  tx: number;
  tz: number;
}

export class Road {
  readonly shift: { x: number; z: number };
  private readonly pts: Place[] = [];
  private readonly turn: number[] = [];

  constructor(readonly bends: Bends) {
    const turns = TURNS[bends], FINE = 8, d = STEP / FINE;
    let x = 0, z = 0, a = START_HEADING;
    for (let i = 0; i < N; i++) {
      const s = i * STEP, k = (i / N) * Math.PI * 2;
      this.turn.push(curve(s, turns));
      this.pts.push({ x, z, tx: Math.cos(a), tz: Math.sin(a), y: 3.2 * Math.sin(k * 3 + 0.6) + 1.7 * Math.sin(k * 8 + 2) + 0.5 * Math.sin(k * 21) });
      for (let j = 0; j < FINE; j++) {
        a += curve(s + (j + 0.5) * d, turns) * d;
        x += Math.cos(a) * d;
        z += Math.sin(a) * d;
      }
    }
    // A ring ends where it began, but for the smallest of sums.
    this.shift = bends === "equal" ? { x, z } : { x: 0, z: 0 };
  }

  /** The middle of the road at `s`. */
  at(s: number): Place {
    const f = s / STEP, i = Math.floor(f), k = f - i, a = this.point(i), b = this.point(i + 1), m = (u: number, w: number) => u + (w - u) * k;
    const tx = m(a.tx, b.tx), tz = m(a.tz, b.tz), l = Math.hypot(tx, tz);
    return { x: m(a.x, b.x), z: m(a.z, b.z), y: m(a.y, b.y), tx: tx / l, tz: tz / l };
  }
  /** A place beside the middle, without its height. */
  beside(s: number, u: number): { x: number; z: number } {
    const p = this.at(s);
    return { x: p.x - p.tz * u, z: p.z + p.tx * u };
  }
  private point(i: number): Place {
    const round = Math.floor(i / N), p = this.pts[i - round * N]!;
    return round ? { ...p, x: p.x + round * this.shift.x, z: p.z + round * this.shift.z } : p;
  }

  /** How sharply the road bends, per metre. Above zero: to the right. */
  curve(s: number): number {
    return this.turn[((Math.round(s / STEP) % N) + N) % N]!;
  }
  /** No bend from `s` for the next `metres`. */
  straight(s: number, metres: number): boolean {
    for (let d = 0; d <= metres; d += 6) if (Math.abs(this.curve(s + d)) > 0.0015) return false;
    return true;
  }

  /** Something that changes from place to place, the same on every round and without a step between two of them. */
  private field(s: number, u: number, f: (x: number, z: number) => number): number {
    const c = s - Math.floor(s / LENGTH) * LENGTH, { x, z } = this.beside(c, u), here = f(x, z);
    if (this.bends !== "equal" || c < LENGTH - BLEND_M) return here;
    return here + (f(x - this.shift.x, z - this.shift.z) - here) * smooth(LENGTH - BLEND_M, LENGTH, c);
  }
  /** Half the width of the canyon floor; `side` is -1 (left) or 1 (right). */
  floorWidth(s: number, side: number): number {
    return this.field(s, 0, (x, z) => 27 + 15 * (0.5 + noise(x * 0.011, side * 5, z * 0.011)) + 5 * noise(x * 0.04, side * 9, z * 0.04));
  }
  ground(s: number, u: number): number {
    const a = Math.abs(u);
    return this.at(s).y + this.field(s, u, (x, z) => 1.5 * smooth(9, 16, a) * (0.45 + fbm(x * 0.05, 3, z * 0.05, 3)) + 0.09 * smooth(30, 0, a) * noise(x * 0.35, 1, z * 0.35) + 3.4 * smooth(16, 44, a) * (0.5 + 0.7 * noise(x * 0.03, 8, z * 0.03)));
  }
  /** The nearest place on the road to (x, z), looked for near `near`. */
  locate(x: number, z: number, near: number): { s: number; u: number; tx: number; tz: number } {
    const c = Math.round(near / STEP);
    let best = c, far = Infinity;
    for (let i = c - 12; i <= c + 12; i++) {
      const p = this.point(i), d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < far) [far, best] = [d, i];
    }
    const p = this.point(best), dx = x - p.x, dz = z - p.z;
    return { s: best * STEP + dx * p.tx + dz * p.tz, u: dx * -p.tz + dz * p.tx, tx: p.tx, tz: p.tz };
  }
}

function curve(s: number, turns: readonly number[]): number {
  let r = ((s % PART_M) + PART_M) % PART_M;
  for (let i = 0; i < 4; i++) {
    r -= STRAIGHTS[i]!;
    if (r < 0) return 0;
    // Eases in and out, and turns by exactly BEND_RAD.
    if (r < BEND_M) return (turns[i]! * BEND_RAD * (1 - Math.cos((r / BEND_M) * Math.PI * 2))) / BEND_M;
    r -= BEND_M;
  }
  return 0;
}
