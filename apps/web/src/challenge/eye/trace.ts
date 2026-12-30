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
  /** One for each second: 2 = facing the screen, 1 = facing away, 0 = no face was found. */
  facing: number[];
  /** Single things on the screen: from and to in milliseconds, and the place from 0 to 100. */
  items: Array<[from: number, to: number, x: number]>;
  /** When many things were on the screen to search. */
  searches: Array<[from: number, to: number]>;
  /** The line to follow, one place for each moment, from the start of `line_from`. */
  line: Array<number | null>;
  line_from: number;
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
  /** Null = no face. */
  facing: boolean | null;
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
  shown: { items: ReadonlyArray<Span & { x: number }>; searches: readonly Span[]; line: ReadonlyArray<readonly [t: number, x: number]> },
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
  const places: number[][] = Array.from({ length: sided ? Math.ceil(total / step_ms) : 0 }, () => []);
  const heads: number[][] = Array.from({ length: Math.ceil(total / 1000) }, () => [0, 0, 0]);
  for (const p of pictures) {
    const t = playTime(p.t);
    if (t === null) continue;
    if (p.x !== null) places[Math.floor(t / step_ms)]?.push(p.x);
    const second = heads[Math.floor(t / 1000)];
    if (second) second[p.facing === null ? 0 : p.facing ? 2 : 1]! += 1;
  }
  // A moment without any picture between two that were read is not a blink: the pictures only came unevenly.
  const pictured = places.map((a) => a.length > 0);
  for (const p of pictures) {
    const t = p.x === null ? playTime(p.t) : null;
    if (t !== null && pictured.length) pictured[Math.min(pictured.length - 1, Math.floor(t / step_ms))] = true;
  }
  const eyes = places.map((a) => (a.length ? percent(middle(a)) : null)), line: Array<number | null> = [], points = sided ? shown.line.flatMap(([t, x]) => ((at) => (at === null ? [] : [[at, x] as const]))(playTime(t))) : [];
  const line_from = points.length ? Math.floor(points[0]![0] / step_ms) * step_ms : 0;
  for (const [t, x] of points) line[(Math.floor(t / step_ms) * step_ms - line_from) / step_ms] = percent(x);
  return {
    v: 1,
    step_ms,
    eyes: sided ? eyes.map((x, i) => (pictured[i] ? x : between(eyes[i - 1], eyes[i + 1]))) : null,
    // The most frequent of the three. A second without any picture counts as no face.
    facing: heads.map((n) => (n[2]! >= n[1]! && n[2]! >= n[0]! && n[2]! > 0 ? 2 : n[1]! >= n[0]! && n[1]! > 0 ? 1 : 0)),
    items: sided ? shown.items.flatMap((i) => during(i).map(([a, b]) => [a, b, percent(i.x)] as [number, number, number])) : [],
    searches: sided ? shown.searches.flatMap(during) : [],
    line: Array.from(line, (x, i) => x ?? between(line[i - 1], line[i + 1])),
    line_from,
    cuts: starts.slice(1).map(Math.round),
  };
}

/** An odd number, so that one strip is the middle and looking straight ahead does not fall on one side of it. */
export const HEAT_COLUMNS = 21;
/**
 * The heat map: the share of the time the eyes were over each of 21 upright strips of the screen, and what it rests on.
 * In a game with searches only those count. Null with too few moments to say anything.
 */
export function heatOf(t: Trace): { shares: number[]; searching: boolean } | null {
  if (!t.eyes) return null;
  const searching = t.searches.length > 0, n = Array<number>(HEAT_COLUMNS).fill(0);
  let all = 0;
  t.eyes.forEach((x, i) => {
    const at = (i + 0.5) * t.step_ms;
    if (x === null || (searching && !t.searches.some(([a, b]) => at >= a && at < b))) return;
    n[Math.floor((x * HEAT_COLUMNS) / 101)]! += 1;
    all += 1;
  });
  return all >= 50 ? { shares: n.map((k) => k / all), searching } : null;
}
