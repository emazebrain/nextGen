/**
 * The nine stars and the fixed list of routes for each length (ADR 0051). Pure, and the same for every player and
 * every visit. A route never uses a star twice.
 */
import { seeded, shuffle } from "@emb/game-sdk/random";

/** Places in a square from -1 to 1, with y pointing up. Four on each side and one near the middle line. */
export const STARS: ReadonlyArray<readonly [x: number, y: number]> = [
  [-0.86, 0.48],
  [-0.46, 0.9],
  [-0.5, -0.1],
  [-0.78, -0.72],
  [-0.05, -0.9],
  [0.35, 0.5],
  [0.86, 0.8],
  [0.8, -0.05],
  [0.42, -0.62],
];
/** Left or right of the screen; the star near the middle line belongs to neither. */
export const sideOf = (star: number): "left" | "right" | null => (star < 4 ? "left" : star > 4 ? "right" : null);
export const distance = (a: number, b: number) => Math.hypot(STARS[a]![0] - STARS[b]![0], STARS[a]![1] - STARS[b]![1]);
/** A tap this near to a star counts as that star: just under half of the smallest distance between two stars. */
export const REACH = 0.26;
/** The star a tap at this place belongs to, or null when it is near none. */
export function starAt(x: number, y: number): number | null {
  const near = STARS.map(([a, b], i) => [Math.hypot(a - x, b - y), i] as const).sort((p, q) => p[0] - q[0])[0]!;
  return near[0] <= REACH ? near[1] : null;
}

/** How often the line through a route crosses itself. */
function crossings(route: readonly number[]): number {
  const p = route.map((i) => STARS[i]!), turn = (a: readonly number[], b: readonly number[], c: readonly number[]) => Math.sign((b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!));
  let n = 0;
  for (let i = 0; i + 1 < p.length; i++) for (let j = i + 2; j + 1 < p.length; j++) if (turn(p[i]!, p[i + 1]!, p[j]!) !== turn(p[i]!, p[i + 1]!, p[j + 1]!) && turn(p[j]!, p[j + 1]!, p[i]!) !== turn(p[j]!, p[j + 1]!, p[i + 1]!)) n += 1;
  return n;
}
/** Routes per length. No game has more tries than this, so none comes twice. */
export const ROUTES_PER_LENGTH = 24;
const PRACTICE_N = 9;
const lists = new Map<number, number[][]>();

/**
 * The routes of one length. Longer lines and lines that cross are harder to remember, so out of many drawn routes the
 * list keeps those nearest to the average in both: tries of one length are then about equally hard.
 */
export function routesOf(length: number): number[][] {
  const had = lists.get(length);
  if (had) return had;
  const rnd = seeded(900 + length), all = new Map<string, number[]>();
  for (let i = 0; i < 400; i++) {
    const r = shuffle(STARS.map((_, k) => k), rnd).slice(0, length);
    all.set(r.join(), r);
  }
  const drawn = [...all.values()].map((r) => ({ r, line: r.slice(1).reduce((a, s, i) => a + distance(r[i]!, s), 0) / (length - 1), cross: crossings(r) }));
  const mean = (f: (d: (typeof drawn)[number]) => number) => drawn.reduce((a, d) => a + f(d), 0) / drawn.length;
  const line = mean((d) => d.line), cross = mean((d) => d.cross);
  const far = (d: (typeof drawn)[number]) => Math.abs(d.line - line) + 0.15 * Math.abs(d.cross - cross);
  const list = shuffle(drawn.sort((a, b) => far(a) - far(b)).slice(0, ROUTES_PER_LENGTH + (length === 2 ? PRACTICE_N : 0)), rnd).map((d) => d.r);
  lists.set(length, list);
  return list;
}
/** Three routes of two stars for each round of the practice. The game itself never uses them. */
export const practiceRoutes = (round: number) => routesOf(2).slice(ROUTES_PER_LENGTH + 3 * (round % 3)).slice(0, 3);
