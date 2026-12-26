/**
 * The whole ride laid out in advance from the settings and a seed: turns, obstacles, tokens, helpers and the things in
 * the background. Pure. Everything is placed in "course time": seconds of riding, which stand still during a pit stop.
 * So the ride is the same for everyone and at every speed; speed changes only how soon things come into view.
 */
import { slotsPerSprint, type ObstacleType, type RiderSettings, type Thing, OBSTACLES } from "./settings.ts";

export type Side = -1 | 1; // left, right: physical, never mirrored
export type PathPart = "left" | "right" | "straight";

/** Half the width of the path, in metres, normally and when it is narrow. */
export const HALF_WIDTH = 4.2;
export const NARROW_HALF_WIDTH = 2.4;

export interface Turn {
  from: number;
  to: number;
  dir: Side;
  /** Radians. */
  angle: number;
}
export interface Obstacle {
  id: number;
  at: number;
  type: ObstacleType;
  /** Metres from the middle of the path; negative is left. */
  x: number;
  part: PathPart;
}
export interface Token {
  at: number;
  x: number;
  part: PathPart;
}
export type HelperType = "ramp" | "pack" | "jet";
export interface Helper {
  at: number;
  x: number;
  type: HelperType;
  part: PathPart;
}
export interface Item {
  from: number;
  to: number;
  thing: Thing;
  counts: boolean;
  quarter: 0 | 1 | 2 | 3;
  /** Place on the screen: −1 is the left or bottom edge, 1 the right or top edge. */
  x: number;
  y: number;
}
export interface Segment {
  kind: "free" | "sprint" | "extra";
  /** Sprint number from 1; 0 for the ride without counting. */
  n: number;
  /** Which row of the sprint table it uses. */
  row: number;
  from: number;
  to: number;
  /** A pit stop with a counting question follows. */
  question: boolean;
  items: Item[];
}
export interface Course {
  segments: Segment[];
  turns: Turn[];
  obstacles: Obstacle[];
  tokens: Token[];
  helpers: Helper[];
}

export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle<T>(a: T[], rng: () => number): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
/** Draws from a set in random order and refills it when empty, so every value comes up equally often. */
function bag<T>(values: readonly T[], rng: () => number): () => T {
  let left: T[] = [];
  return () => {
    if (!left.length) left = shuffle([...values], rng);
    return left.pop()!;
  };
}

const TURNING = 0.6;
const TURN_S = 5.5;
const OBSTACLE_EVERY_S = 3;
const DEG = Math.PI / 180;

/** The turns of one stretch: 60% of its time, as many left as right, with the same angles on both sides. */
function turnsFor(from: number, to: number, first: Side, rng: () => number): Turn[] {
  const length = to - from;
  const pairs = Math.max(1, Math.round((length * TURNING) / (2 * TURN_S)));
  const turn = (length * TURNING) / (2 * pairs), straight = (length * (1 - TURNING)) / (2 * pairs + 1);
  const angles = Array.from({ length: pairs }, () => (42 + rng() * 18) * DEG);
  const left = shuffle([...angles], rng), right = shuffle([...angles], rng);
  const out: Turn[] = [];
  let at = from + straight;
  for (let i = 0; i < pairs; i++) {
    // Each pair is one of each side, in either order.
    const lead = i === 0 ? first : rng() < 0.5 ? -1 : 1;
    for (const dir of [lead, -lead] as Side[]) {
      out.push({ from: at, to: at + turn, dir, angle: (dir < 0 ? left : right)[i]! });
      at += turn + straight;
    }
  }
  return out;
}

export function partAt(turns: readonly Turn[], at: number): PathPart {
  const t = turns.find((x) => at >= x.from && at < x.to);
  return !t ? "straight" : t.dir < 0 ? "left" : "right";
}

const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * t * (t * (t * 6 - 15) + 10));
/** Which way the path points at a moment, in radians; positive is to the right. */
export function heading(turns: readonly Turn[], at: number): number {
  let h = 0;
  for (const t of turns) {
    if (at <= t.from) break;
    h += t.dir * t.angle * ease((at - t.from) / (t.to - t.from));
  }
  return h;
}

/** Where a thing in a quarter stands. The bottom quarters keep clear of the path, the top ones of the timer and tokens. */
function place(quarter: number, inner: boolean, rng: () => number): { x: number; y: number } {
  const right = quarter % 2 === 1, top = quarter < 2;
  const x = inner ? 0.42 + rng() * 0.06 : 0.62 + rng() * 0.14;
  const y = top ? 0.34 + rng() * 0.2 : -0.3 - rng() * 0.18;
  return { x: right ? x : -x, y };
}

function itemsFor(s: RiderSettings, row: number, from: number, rng: () => number): Item[] {
  const r = s.sprints[row]!;
  const list: Array<Pick<Item, "thing" | "counts" | "quarter"> | null> = [];
  r.objects.forEach((n, q) => { for (let i = 0; i < n; i++) list.push({ thing: r.object, counts: true, quarter: q as Item["quarter"] }); });
  let d = 0;
  r.decoys.forEach((n, q) => { for (let i = 0; i < n; i++) list.push({ thing: r.distractors[d++ % r.distractors.length]!, counts: false, quarter: q as Item["quarter"] }); });
  const slots = slotsPerSprint(s);
  while (list.length < slots) list.push(null);
  // Of a few random orders, the one with the shortest run of the same kind.
  const run = (a: typeof list) => { let best = 0, n = 0, prev: unknown; for (const x of a) { const k = x?.counts; n = k === prev ? n + 1 : 1; prev = k; best = Math.max(best, n); } return best; };
  const orders = Array.from({ length: 12 }, () => shuffle([...list], rng));
  const order = orders.reduce((a, b) => (run(b) < run(a) ? b : a)).slice(0, slots);
  const every = s.view_s / s.shown_at_once;
  return order.flatMap((x, i) => (x ? [{ ...x, ...place(x.quarter, s.shown_at_once > 1 && i % 2 === 1, rng), from: from + s.first_item_s + i * every, to: from + s.first_item_s + i * every + s.view_s }] : []));
}

export function buildCourse(s: RiderSettings, seed: number): Course {
  const rng = seeded(seed);
  const segments: Segment[] = [];
  let at = 0;
  const add = (kind: Segment["kind"], n: number, row: number, length: number, question: boolean) => {
    const seg: Segment = { kind, n, row, from: at, to: at + length, question, items: kind === "free" ? [] : itemsFor(s, row, at, rng) };
    segments.push(seg);
    at += length;
  };
  if (s.free_ride_s > 0) add("free", 0, 0, s.free_ride_s, false);
  s.sprints.forEach((_, i) => add("sprint", i + 1, i, s.sprint_s, true));
  // Enough extra sprints for a rider who answers every question at once.
  if (s.extra_sprint) for (let i = 0; at < s.game_s + s.sprint_s; i++) add("extra", s.sprints.length + 1 + i, i % s.sprints.length, s.sprint_s, s.extra_question);

  const turns: Turn[] = [], obstacles: Obstacle[] = [], tokens: Token[] = [], helpers: Helper[] = [];
  const nextType = bag(OBSTACLES.filter((o) => s.obstacles[o]), rng);
  const nextSide = { left: bag<Side>([-1, 1], rng), right: bag<Side>([-1, 1], rng), straight: bag<Side>([-1, 1], rng) };
  const nextDistance = bag([0.8, 1, 1.9, 2.3, 2.7], rng);
  let lane = 0;
  segments.forEach((seg, k) => {
    const mine = turnsFor(seg.from, seg.to, k % 2 ? 1 : -1, rng);
    turns.push(...mine);
    const first = seg.from + (k === 0 ? 4 : 2.8);
    for (let i = 0; first + i * OBSTACLE_EVERY_S < seg.to - 1.2; i++) {
      const t = first + i * OBSTACLE_EVERY_S + (rng() - 0.5) * 0.5;
      const part = partAt(mine, t), type = nextType();
      const x = nextSide[part]() * nextDistance();
      const id = obstacles.length;
      obstacles.push({ id, at: t, type, x, part });
      // Tokens lead towards the obstacle and then past it on the other side, so collecting needs steering.
      const past = x > 0 ? Math.max(-3.2, x - 3.6) : Math.min(3.2, x + 3.6);
      const token = (dt: number, tx: number) => { if (t + dt > seg.from + 0.8) tokens.push({ at: t + dt, x: tx, part: partAt(mine, t + dt) }); };
      const ramp = id % 8 === 3;
      for (let j = 0; j < 5; j++) token(-2.4 + j * 0.33, lane + (x * 0.9 - lane) * ((j + 1) / 5));
      token(-0.12, past);
      token(0.2, past);
      lane = past;
      if (ramp) helpers.push({ at: t - 0.75, x, type: "ramp", part: partAt(mine, t - 0.75) });
      else if (id % 4 === 1) helpers.push({ at: t + 0.55, x: past, type: "pack", part: partAt(mine, t + 0.55) });
      else if (id % 8 === 6) helpers.push({ at: t + 0.55, x: past, type: "jet", part: partAt(mine, t + 0.55) });
    }
  });
  tokens.sort((a, b) => a.at - b.at);
  helpers.sort((a, b) => a.at - b.at);
  return { segments, turns, obstacles, tokens, helpers };
}
