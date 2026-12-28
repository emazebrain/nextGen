/** The order of rounds in which a sign keeps changing between two rules (ADR 0052, 0053). Pure. */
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

/** Exactly `changes` changes, both rules and both sides equally often, also among the changes. `rules[0]` is the one that was shown before. */
export function mixedRules<R>(n: number, changes: number, rules: readonly [R, R], rnd: () => number): Array<RuleRound<R>> {
  // The rarer kind of round decides how long the other one may go on: 5 in a row at half and half.
  const run = Math.round(3 / (Math.min(changes, n - changes) / n)) - 1;
  for (let round = 0; round < 200_000; round++) {
    const flags = shuffle(Array.from({ length: n }, (_, i) => i < changes), rnd);
    if (longestRun(flags) > run) continue;
    let at = 0;
    const which = flags.map((c) => (at = c ? 1 - at : at));
    if (which.filter((r) => r === 1).length !== n / 2) continue;
    const sides = sidesOf(n, rnd), left = (test: (i: number) => boolean) => sides.filter((s, i) => s === "left" && test(i)).length;
    if (Math.abs(left((i) => flags[i]!) - changes / 2) > 0.5 || Math.abs(left((i) => which[i] === 1) - n / 4) > 1) continue;
    return flags.map((changed, i) => ({ rule: rules[which[i]!]!, changed, side: sides[i]! }));
  }
  throw new Error("no order found");
}
