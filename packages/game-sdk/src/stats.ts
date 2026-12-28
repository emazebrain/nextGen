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
