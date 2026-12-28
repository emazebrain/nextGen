/** Small sums the Challenge Games' reports share. Pure. */
export function median(a: readonly number[]): number {
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
/** Standard deviation; needs two values. */
export function spread(a: readonly number[]): number {
  const mean = a.reduce((x, y) => x + y, 0) / a.length;
  return Math.sqrt(a.reduce((x, y) => x + (y - mean) ** 2, 0) / (a.length - 1));
}
/** How many of `of` two visits can differ by through chance alone, for someone who gets this many. */
export function chanceGap(n: number, of: number): number {
  const p = (n + 2) / (of + 4); // kept away from 0 and 1, where a few answers say little
  return Math.floor(1.96 * Math.sqrt(2 * of * p * (1 - p)));
}

export type Outcome = "right" | "wrong" | "none" | "not_counted";
/** The time is shown only when at least this share of the answers is right: quick guessing is not quick switching. */
export const RIGHT_ENOUGH = 0.8;
export interface Group {
  judged: number;
  right: number;
  /** Of the right answers. Null when fewer than 80% were right. */
  median_ms: number | null;
  spread_ms: number | null;
}
/** Right answers and their time. With `times` false no time is given, whatever this group alone would allow. */
export function groupOf(answers: ReadonlyArray<{ is: Outcome; ms: number | null }>, times = true): Group {
  const judged = answers.filter((a) => a.is !== "not_counted"), ms = judged.filter((a) => a.is === "right").map((a) => a.ms!), ok = times && ms.length >= 2 && ms.length >= RIGHT_ENOUGH * judged.length;
  return { judged: judged.length, right: ms.length, median_ms: ok ? median(ms) : null, spread_ms: ok ? spread(ms) : null };
}
