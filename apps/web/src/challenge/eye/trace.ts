/**
 * What the eye movement charts are drawn from (ADR 0064): where the eyes were, left to right, moment by moment, beside
 * what was on the screen. Pure. Numbers only: no picture of anyone can be made from them.
 *
 * Time is play time: pauses and pit stops are taken out. A moment is `step_ms` long.
 */
export interface Trace {
  v: 1;
  step_ms: number;
  /** 0 = left edge of the screen, 100 = right edge. Null = the eyes could not be read. No list = left and right can't be told. */
  eyes: Array<number | null> | null;
  /**
   * The left and the right eye on its own (ADR 0070), packed, because a plain list for each would not fit in what the
   * database takes: one number holds both eyes for two moments. `packed` and `placesOf` turn them into each other. Then
   * `eyes` is empty.
   */
  pairs?: { n: number; list: number[] };
  /** One for each second: 2 = facing the screen, 1 = facing away, 0 = no face was found. */
  facing: number[];
  /** Single things on the screen: from and to in milliseconds, and the place from 0 to 100. */
  items: Array<[from: number, to: number, x: number]>;
  /** When many things were on the screen to search. */
  searches: Array<[from: number, to: number]>;
  /** The line to follow, one place for each moment, from the start of `line_from`. */
  line: Array<number | null>;
  line_from: number;
  /** Things to find among others, for as long as they were still to be found. */
  wanted?: Array<[from: number, to: number, x: number]>;
  /** The other things of each search, and their places. */
  others?: Array<[from: number, to: number, x: number[]]>;
  /** Taps on a thing, and its place. */
  taps?: Array<[t: number, x: number]>;
  /** Where time was taken out. */
  cuts: number[];
}

interface Span {
  from: number;
  to: number;
}
/** One camera picture, on the clock of the spans. `x` is null when the eyes could not be read. */
export interface TracePicture {
  t: number;
  x: number | null;
  /** Each eye on its own. Missing = not measured. */
  left?: number | null;
  right?: number | null;
  /** Null = no face. */
  facing: boolean | null;
}

/** 0 to 100, or -1 for "could not be read", as one number. */
const PLACES = 102, MOMENT = PLACES * PLACES;
const packed = (left: Array<number | null>, right: Array<number | null>): NonNullable<Trace["pairs"]> => {
  const one = left.map((l, i) => ((l ?? -1) + 1) * PLACES + (right[i] ?? -1) + 1);
  return { n: one.length, list: one.flatMap((p, i) => (i % 2 ? [] : [p * MOMENT + (one[i + 1] ?? 0)])) };
};
const known = (n: number) => (n ? n - 1 : null);

export type EyeKey = "both" | "left" | "right"; // physical-ok: a person's eyes
/** Where the eyes were at every moment: each eye, and both as one. An eye that was never read has no list. Null = left and right can't be told. */
export function placesOf(t: Trace): Partial<Record<EyeKey, Array<number | null>>> | null {
  if (!t.pairs) return t.eyes && { both: t.eyes };
  const one = t.pairs.list.flatMap((p) => [Math.floor(p / MOMENT), p % MOMENT]).slice(0, t.pairs.n);
  const left = one.map((p) => known(Math.floor(p / PLACES))), right = one.map((p) => known(p % PLACES));
  const both = left.map((l, i) => between(l, right[i]) ?? l ?? right[i]!), read = (list: Array<number | null>) => list.some((x) => x !== null);
  return { both, ...(read(left) ? { left } : {}), ...(read(right) ? { right } : {}) };
}

const FINEST_MS = 100;
/** Spans that follow each other this closely are one: the road only changed. */
const NO_PAUSE_MS = 500;
/** The longest game the settings allow stays well inside what the server accepts. */
export const MOST_MOMENTS = 3000;
const percent = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 100);
/** The place halfway, when both neighbours are known. */
const between = (a: number | null | undefined, b: number | null | undefined) => (typeof a === "number" && typeof b === "number" ? Math.round((a + b) / 2) : null);
const middle = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1]!;

export function traceOf(
  played: readonly Span[],
  pictures: readonly TracePicture[],
  shown: { items: ReadonlyArray<Span & { x: number }>; searches: readonly Span[]; line: ReadonlyArray<readonly [t: number, x: number]>; things?: ReadonlyArray<Span & { x: number; wanted: boolean }>; taps?: ReadonlyArray<readonly [t: number, x: number]> },
  /** Whether left and right can be told apart at all. */
  sided: boolean,
): Trace {
  const spans: Span[] = [];
  for (const p of played) {
    const last = spans.at(-1);
    if (last && p.from - last.to <= NO_PAUSE_MS) last.to = Math.max(last.to, p.to);
    else spans.push({ from: p.from, to: p.to });
  }
  // Play time at the start of every span.
  const starts: number[] = [];
  let total = 0;
  for (const s of spans) {
    starts.push(total);
    total += s.to - s.from;
  }
  const playTime = (t: number): number | null => {
    const i = spans.findIndex((s) => t >= s.from && t <= s.to);
    return i === -1 ? null : starts[i]! + t - spans[i]!.from;
  };
  /** The part of something that was on the screen while the game was played, cut at every pause. */
  const during = <T extends Span>(row: T): Array<[from: number, to: number]> =>
    spans.flatMap((s, i) => {
      const from = Math.max(row.from, s.from), to = Math.min(row.to, s.to);
      return to > from ? [[Math.round(starts[i]! + from - s.from), Math.round(starts[i]! + to - s.from)] as [number, number]] : [];
    });

  // With few pictures a moment is longer, so that most of them hold one.
  const rate = total ? (pictures.length * 1000) / total : 0, round50 = (ms: number) => Math.ceil(ms / 50) * 50;
  const step_ms = Math.max(FINEST_MS, rate ? round50(1200 / rate) : FINEST_MS, round50(total / MOST_MOMENTS));
  const each = sided && pictures.some((p) => p.left !== undefined);
  const heads: number[][] = Array.from({ length: Math.ceil(total / 1000) }, () => [0, 0, 0]);
  for (const p of pictures) {
    const t = playTime(p.t);
    if (t === null) continue;
    const second = heads[Math.floor(t / 1000)];
    if (second) second[p.facing === null ? 0 : p.facing ? 2 : 1]! += 1;
  }
  const momentsOf = (at: (p: TracePicture) => number | null) => {
    const places: number[][] = Array.from({ length: Math.ceil(total / step_ms) }, () => []), pictured = places.map(() => false);
    for (const p of pictures) {
      const t = playTime(p.t), x = at(p);
      if (t === null || !places.length) continue;
      const i = Math.min(places.length - 1, Math.floor(t / step_ms));
      pictured[i] = true;
      if (x !== null) places[i]!.push(x);
    }
    const eyes = places.map((a) => (a.length ? percent(middle(a)) : null));
    // A moment without any picture between two that were read is not a blink: the pictures only came unevenly.
    return eyes.map((x, i) => (pictured[i] ? x : between(eyes[i - 1], eyes[i + 1])));
  };
  const things = sided ? (shown.things ?? []) : [];
  const line: Array<number | null> = [], points = sided ? shown.line.flatMap(([t, x]) => ((at) => (at === null ? [] : [[at, x] as const]))(playTime(t))) : [];
  const line_from = points.length ? Math.floor(points[0]![0] / step_ms) * step_ms : 0;
  for (const [t, x] of points) line[(Math.floor(t / step_ms) * step_ms - line_from) / step_ms] = percent(x);
  return {
    v: 1,
    step_ms,
    eyes: !sided ? null : each ? [] : momentsOf((p) => p.x),
    ...(each ? { pairs: packed(momentsOf((p) => p.left ?? null), momentsOf((p) => p.right ?? null)) } : {}),
    // The most frequent of the three. A second without any picture counts as no face.
    facing: heads.map((n) => (n[2]! >= n[1]! && n[2]! >= n[0]! && n[2]! > 0 ? 2 : n[1]! >= n[0]! && n[1]! > 0 ? 1 : 0)),
    items: sided ? shown.items.flatMap((i) => during(i).map(([a, b]) => [a, b, percent(i.x)] as [number, number, number])) : [],
    searches: sided ? shown.searches.flatMap(during) : [],
    line: Array.from(line, (x, i) => x ?? between(line[i - 1], line[i + 1])),
    line_from,
    ...(things.length ? { wanted: things.filter((k) => k.wanted).flatMap((k) => during(k).map(([a, b]) => [a, b, percent(k.x)] as [number, number, number])), others: sided ? othersOf(things, shown.searches).flatMap(([s, x]) => during(s).map(([a, b]) => [a, b, x] as [number, number, number[]])) : [] } : {}),
    ...(sided && shown.taps?.length ? { taps: shown.taps.flatMap(([t, x]) => ((at) => (at === null ? [] : [[Math.round(at), percent(x)] as [number, number]]))(playTime(t))) } : {}),
    cuts: starts.slice(1).map(Math.round),
  };
}

/** What was not to be found in each search; one that was found has ended by then. In a quick round only the one to find is kept, which saves room. */
const othersOf = (things: ReadonlyArray<Span & { x: number; wanted: boolean }>, searches: readonly Span[]) =>
  searches.map((s) => [s, things.filter((k) => !k.wanted && k.from >= s.from && k.to <= s.to).map((k) => percent(k.x))] as const);

/** An odd number, so that one strip is the middle and looking straight ahead does not fall on one side of it. */
export const HEAT_COLUMNS = 21;
/**
 * The heat map: the share of the time the eyes were over each of 21 upright strips of the screen, and what it rests on.
 * In a game with searches only those count, and in one with nothing but a line only the time of the line. Null with too few moments to say anything.
 */
export function heatOf(t: Trace, eye: EyeKey = "both"): { shares: number[]; searching: boolean; following: boolean } | null {
  const eyes = placesOf(t)?.[eye];
  if (!eyes) return null;
  const searching = t.searches.length > 0, following = !searching && !t.items.length && t.line.length > 0, n = Array<number>(HEAT_COLUMNS).fill(0);
  let all = 0;
  eyes.forEach((x, i) => {
    const at = (i + 0.5) * t.step_ms;
    if (x === null || (searching && !t.searches.some(([a, b]) => at >= a && at < b)) || (following && (at < t.line_from || at >= t.line_from + t.line.length * t.step_ms))) return;
    n[Math.floor((x * HEAT_COLUMNS) / 101)]! += 1;
    all += 1;
  });
  return all >= 50 ? { shares: n.map((k) => k / all), searching, following } : null;
}

/**
 * The same strips for where the eyes should have been: the things to find for as long as they were, the single things,
 * or the line. Null = nothing on the screen said so.
 */
export function goalsOf(t: Trace): number[] | null {
  const n = Array<number>(HEAT_COLUMNS).fill(0), add = (x: number, ms: number) => void (n[Math.floor((x * HEAT_COLUMNS) / 101)]! += ms);
  const inSearch = (a: number, b: number) => t.searches.some(([from, to]) => a >= from && b <= to);
  if (t.searches.length) for (const [a, b, x] of t.wanted ?? []) inSearch(a, b) && add(x, b - a);
  else {
    for (const [a, b, x] of t.items) add(x, b - a);
    for (const x of t.line) if (x !== null) add(x, t.step_ms);
  }
  const all = n.reduce((a, b) => a + b, 0);
  return all ? n.map((k) => k / all) : null;
}

/** How near the eyes came to where they should have been, in percent of the screen's width. */
export interface Near {
  /** Moments of the line, single things, or taps. */
  n: number;
  off: number;
  /** The same for eyes that had stayed in the middle of the screen all the time. */
  still: number;
}
/** The first seconds of the line are for finding it. */
const LINE_SETTLE_MS = 3000;
/** The eyes need this long to reach a thing that appears. */
const ARRIVE_MS = 300;
/** The eyes are on a thing shortly before the finger is. */
const BEFORE_TAP_MS = 400;
/** Fewer than these say too little. */
const LEAST = { line: 80, items: 5, taps: 5 };

/** The eyes against the line, the single things, and the things that were tapped. Null = too few to say, missing = not in this game. */
export function nearOf(t: Trace, eye: EyeKey): { line?: Near | null; items?: Near | null; taps?: Near | null } {
  const eyes = placesOf(t)?.[eye];
  if (!eyes) return {};
  const during = (from: number, to: number) => {
    const a = eyes.slice(Math.max(0, Math.ceil(from / t.step_ms - 0.5)), Math.max(0, Math.ceil(to / t.step_ms - 0.5))).filter((x) => x !== null);
    return a.length >= 2 ? middle(a) : null;
  };
  const near = (pairs: Array<readonly [eyes: number | null, goal: number | null]>, least: number): Near | null => {
    const ok = pairs.filter((p): p is readonly [number, number] => p[0] !== null && p[1] !== null), mean = (f: (p: readonly [number, number]) => number) => Math.round((ok.reduce((a, p) => a + f(p), 0) / ok.length) * 10) / 10;
    return ok.length >= least ? { n: ok.length, off: mean(([e, g]) => Math.abs(e - g)), still: mean(([, g]) => Math.abs(50 - g)) } : null;
  };
  const first = Math.ceil(t.line_from / t.step_ms), settle = Math.ceil(LINE_SETTLE_MS / t.step_ms);
  return {
    ...(t.line.length ? { line: near(t.line.flatMap((x, i) => (i < settle ? [] : [[eyes[first + i] ?? null, x] as const])), LEAST.line) } : {}),
    ...(t.items.length ? { items: near(t.items.map(([a, b, x]) => [during(a + ARRIVE_MS, b), x] as const), LEAST.items) } : {}),
    ...(t.taps?.length ? { taps: near(t.taps.map(([at, x]) => [during(at - BEFORE_TAP_MS, at), x] as const), LEAST.taps) } : {}),
  };
}
