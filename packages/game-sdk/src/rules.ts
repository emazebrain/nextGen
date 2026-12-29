/** Orders the Challenge Games share: rounds in which a sign keeps changing (ADR 0052, 0053), and rare things among common ones. Pure. */
import { shuffle } from "./random.ts";

export type Side = "left" | "right";
export interface RuleRound<R> {
  rule: R;
  /** Whether the rule differs from the round before. */
  changed: boolean;
  side: Side;
}

const longestRun = (a: readonly unknown[]) => a.reduce<[number, number]>(([best, now], x, i) => ((now = i && a[i - 1] === x ? now + 1 : 1), [Math.max(best, now), now]), [0, 0])[0];
/** Left and right equally often, never more than four in a row. */
export function sidesOf(n: number, rnd: () => number): Side[] {
  for (;;) {
    const s = shuffle(Array.from({ length: n }, (_, i): Side => (i % 2 ? "left" : "right")), rnd);
    if (longestRun(s) <= 4) return s;
  }
}

/** Exactly `changes` changes, all rules (two or three) and both sides as equally often as the numbers allow, also among the changes. `rules[0]` is the one that was shown before. */
export function mixedRules<R>(n: number, changes: number, rules: readonly [R, R] | readonly [R, R, R], rnd: () => number): Array<RuleRound<R>> {
  // The rarer kind of round decides how long the other one may go on: 5 in a row at half and half.
  const run = Math.round(3 / (Math.min(changes, n - changes) / n)) - 1;
  for (let round = 0; round < 200_000; round++) {
    const flags = shuffle(Array.from({ length: n }, (_, i) => i < changes), rnd);
    if (longestRun(flags) > run) continue;
    let at = 0;
    const k = rules.length, which = flags.map((c) => (at = !c ? at : k === 2 ? 1 - at : (at + 1 + Math.floor(rnd() * (k - 1))) % k));
    const times = rules.map((_, r) => which.filter((x) => x === r).length);
    if (times.some((x) => Math.abs(x - n / k) >= 1)) continue;
    const sides = sidesOf(n, rnd), left = (test: (i: number) => boolean) => sides.filter((s, i) => s === "left" && test(i)).length;
    if (Math.abs(left((i) => flags[i]!) - changes / 2) > 0.5 || times.some((x, r) => Math.abs(left((i) => which[i] === r) - x / 2) > 1)) continue;
    return flags.map((changed, i) => ({ rule: rules[which[i]!]!, changed, side: sides[i]! }));
  }
  throw new Error("no order found");
}

/**
 * `rare` things (true) among `common` ones, with at least `least` and at most `most` common ones between two of them.
 * `since` is how many common ones came after the last rare one before this part.
 */
export function spaced(common: number, rare: number, [least, most]: readonly [number, number], since: number, rnd: () => number): boolean[] {
  const gaps = Array.from({ length: rare + 1 }, (_, i) => (i === 0 ? Math.max(0, least - since) : i === rare ? 0 : least));
  const room = (i: number) => (i === 0 ? most - since : most) - gaps[i]!;
  for (let left = common - gaps.reduce((a, b) => a + b, 0); left > 0; left--) {
    const open = gaps.map((_, i) => i).filter((i) => room(i) > 0);
    gaps[open[Math.floor(rnd() * open.length)]!]! += 1;
  }
  return gaps.flatMap((n, i) => [...Array<boolean>(n).fill(false), ...(i < rare ? [true] : [])]);
}
