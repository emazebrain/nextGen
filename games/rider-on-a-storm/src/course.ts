/**
 * The whole ride laid out in advance from the settings and a seed: turns, obstacles, tokens, helpers and the things in
 * the background. Pure. Everything is placed in "course time": seconds of riding, which stand still during a pit stop.
 * So the ride is the same for everyone and at every speed; speed changes only how soon things come into view.
 */
import { OBSTACLE_LEAD_S, OBSTACLE_TAIL_S, obstaclesPerStretch, slotsPerSprint, type ObstacleType, type RiderSettings, type Thing, OBSTACLES } from "./settings.ts";

export type Side = -1 | 1; // left, right: physical, never mirrored
export type PathPart = "left" | "right" | "straight";

/** Half the width of the path, in metres, normally and when it is narrow. */
export const HALF_WIDTH = 4.2;
export const NARROW_HALF_WIDTH = 2.4;
/** The path is wider while there is a line to follow, and the line comes this far from the middle. */
export const LINE_HALF_WIDTH = 6.4;
export const LINE_REACH = 5.6;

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
  /** Metres from the middle of the path; negative is left. Where it is planned; the tokens lead the rider there. */
  x: number;
  part: PathPart;
  /** In the extra sprint, which not every ride reaches. */
  extra: boolean;
}
export interface Token {
  at: number;
  /** When it comes into view: never before the last obstacle is passed, so it can't lead the rider around that one. */
  from: number;
  x: number;
  part: PathPart;
}
export type HelperType = "ramp" | "pack" | "jet";
export interface Helper {
  at: number;
  from: number;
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
  /** line: following the line. free: the ride without counting. */
  kind: "line" | "free" | "sprint" | "extra";
  /** Sprint number from 1; 0 before the first sprint. */
  n: number;
  /** Which row of the sprint table it uses. */
  row: number;
  from: number;
  to: number;
  /** A pit stop with a counting question follows. */
  question: boolean;
  items: Item[];
}
/** The line to follow in the opening. */
export interface Line {
  to: number;
  cross_s: number;
  scale: number;
}
export interface Course {
  line: Line | null;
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

const sway = (at: number, cross: number) => Math.sin((Math.PI * at) / cross) + 0.35 * Math.sin((1.7 * Math.PI * at) / cross);
/** The line's way across: never the same swing twice, starting in the middle, and touching its widest place at least once. */
function lineFor(s: RiderSettings): Line | null {
  if (!s.line_s) return null;
  let most = 0;
  for (let at = 0; at <= s.line_s; at += 0.05) most = Math.max(most, Math.abs(sway(at, s.line_cross_s)));
  return { to: s.line_s, cross_s: s.line_cross_s, scale: LINE_REACH / most };
}
/** Metres from the middle of the path; negative is left. */
export const lineX = (l: Line, at: number): number => sway(Math.max(0, Math.min(l.to, at)), l.cross_s) * l.scale;

/** Sides for the obstacles: half and half in every stretch, and as even as can be on each kind of path. */
function sidesFor(parts: PathPart[][], rng: () => number): Side[][] {
  const cost = (sides: Side[][]) => {
    const flat = sides.flat(), where = parts.flat();
    let runs = 0;
    for (let i = 3; i < flat.length; i++) if (flat[i] === flat[i - 1] && flat[i] === flat[i - 2] && flat[i] === flat[i - 3]) runs++;
    return (["left", "right", "straight"] as const).reduce((n, p) => n + Math.abs(flat.reduce<number>((m, x, i) => m + (where[i] === p ? x : 0), 0)), runs);
  };
  let best: Side[][] = [], least = Infinity;
  for (let i = 0; i < 300; i++) {
    let first: Side = 1;
    const sides = parts.map((p) => {
      const row = shuffle(p.map((_, k): Side => (k % 2 ? (-first as Side) : first)), rng);
      if (p.length % 2) first = -first as Side; // an odd one out goes to the other side next time
      return row;
    });
    const c = cost(sides);
    if (c < least) [best, least] = [sides, c];
  }
  return best;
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
    const seg: Segment = { kind, n, row, from: at, to: at + length, question, items: kind === "free" || kind === "line" ? [] : itemsFor(s, row, at, rng) };
    segments.push(seg);
    at += length;
  };
  if (s.line_s > 0) add("line", 0, 0, s.line_s, false);
  if (s.free_ride_s > 0) add("free", 0, 0, s.free_ride_s, false);
  s.sprints.forEach((_, i) => add("sprint", i + 1, i, s.sprint_s, true));
  // Enough extra sprints for a rider who answers every question at once.
  if (s.extra_sprint) for (let i = 0; at < s.game_s + s.sprint_s; i++) add("extra", s.sprints.length + 1 + i, i % s.sprints.length, s.sprint_s, s.extra_question);

  const turns: Turn[] = [], obstacles: Obstacle[] = [], tokens: Token[] = [], helpers: Helper[] = [];
  const nextType = bag(OBSTACLES.filter((o) => s.obstacles[o]), rng);
  const nextDistance = bag([0.8, 1.2, 1.6, 2], rng);
  // The line runs on a straight path: a turn would move the picture under it.
  const ways = segments.filter((x) => x.kind !== "line").map((seg, k) => ({ seg, turns: turnsFor(seg.from, seg.to, k % 2 ? 1 : -1, rng) }));
  for (const w of ways) turns.push(...w.turns);
  const planned = obstaclesPerStretch(s), inSprint = planned.at(-1) ?? 0;
  const times = ways.map(({ seg }, k) => {
    const n = planned[k] ?? inSprint, first = seg.from + s.warn_s + OBSTACLE_LEAD_S, every = n > 1 ? (seg.to - OBSTACLE_TAIL_S - first) / (n - 1) : 0;
    // Not to a beat, so that the next one can't be timed.
    return Array.from({ length: n }, (_, i) => first + i * every + (i && i < n - 1 ? (rng() - 0.5) * 0.4 : 0));
  });
  const parts = times.map((ts) => ts.map((t) => partAt(turns, t)));
  const main = ways.filter((w) => w.seg.kind !== "extra").length;
  const sides = [...sidesFor(parts.slice(0, main), rng), ...sidesFor(parts.slice(main), rng)];
  ways.forEach(({ seg }, k) =>
    times[k]!.forEach((t, i) => {
      const id = obstacles.length, x = sides[k]![i]! * nextDistance();
      obstacles.push({ id, at: t, type: nextType(), x, part: parts[k]![i]!, extra: seg.kind === "extra" });
    }),
  );
  /**
   * Between passing one obstacle and seeing the next, tokens lead from the free side to where the next one is planned,
   * and then run straight, so that the rider is at rest when it appears. While an obstacle is in view there are none.
   */
  obstacles.forEach((o, i) => {
    const next = obstacles[i + 1], seg = segments.find((x) => o.at >= x.from && o.at < x.to)!;
    const until = next && next.at < seg.to ? next.at - s.warn_s - 0.1 : seg.to - 0.1, from = o.at + 0.35, room = until - from;
    if (room < 0.4) return;
    const past = o.x > 0 ? o.x - 1.9 : o.x + 1.9, to = next?.x ?? 0;
    const xAt = (k: number) => past + (to - past) * ease(Math.min(1, k / 0.55));
    for (let j = 0; j < 7; j++) tokens.push({ at: from + (room * j) / 6, from: o.at, x: xAt(j / 6), part: partAt(turns, from + (room * j) / 6) });
    // A ramp jumps over the gap, not over an obstacle: every obstacle has to be steered around.
    const type: HelperType | null = o.id % 8 === 3 ? "ramp" : o.id % 4 === 1 ? "pack" : o.id % 8 === 6 ? "jet" : null, k = type === "ramp" ? 0.05 : 0.65;
    if (type) helpers.push({ at: from + room * k, from: o.at, x: xAt(k), type, part: partAt(turns, from + room * k) });
  });
  tokens.sort((a, b) => a.at - b.at);
  helpers.sort((a, b) => a.at - b.at);
  return { line: lineFor(s), segments, turns, obstacles, tokens, helpers };
}
