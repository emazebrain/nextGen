/**
 * Which box comes when, and by which rule (ADR 0052). Pure and drawn from a fixed seed: the same for every player and
 * every visit. The two rules always send a box to different sides, so whoever ignores the sign is wrong.
 */
import { seeded, shuffle } from "@emb/game-sdk/random";
import { gameFacts, PRACTICE_N, RULE_S, SIGN_S, type SwitchSettings } from "./settings.ts";

export type Rule = "shape" | "pattern";
export type Side = "left" | "right";
/** By shape: square goes left, round goes right. By pattern: stripes go left, dots go right. */
export interface Box {
  shape: "square" | "round";
  pattern: "stripes" | "dots";
}
export const boxOf = (rule: Rule, side: Side): Box => ((rule === "shape") === (side === "left") ? { shape: "square", pattern: "dots" } : { shape: "round", pattern: "stripes" });

/** 1 and 2 have one rule each, 3 mixes them. */
export type Part = 1 | 2 | 3;
export interface Planned {
  part: Part;
  rule: Rule;
  /** Whether the rule differs from the box before. Null for the first box of the parts with one rule. */
  changed: boolean | null;
  side: Side;
  /** When the sign shows the rule, when the box appears, and when the time to answer is over, in milliseconds. */
  sign: number;
  due: number;
  ends: number;
}
export interface Plan {
  boxes: Planned[];
  /** When each part's rule is shown before its first box. */
  intros: Array<{ part: Part; from: number; to: number }>;
  ends: number;
}

const longestRun = (a: readonly unknown[]) => a.reduce<[number, number]>(([best, now], x, i) => ((now = i && a[i - 1] === x ? now + 1 : 1), [Math.max(best, now), now]), [0, 0])[0];
const sidesOf = (n: number, rnd: () => number): Side[] => {
  for (;;) {
    const s = shuffle(Array.from({ length: n }, (_, i): Side => (i % 2 ? "left" : "right")), rnd);
    if (longestRun(s) <= 4) return s;
  }
};
const other = (r: Rule): Rule => (r === "shape" ? "pattern" : "shape");

/** Mixed rules: exactly `changes` changes, both rules and both sides equally often, also among the changes. */
function mixed(n: number, changes: number, before: Rule, rnd: () => number): Array<Pick<Planned, "rule" | "changed" | "side">> {
  // The rarer kind of round decides how long the other one may go on: 5 in a row at half and half.
  const run = Math.round(3 / (Math.min(changes, n - changes) / n)) - 1;
  for (let round = 0; round < 200_000; round++) {
    const flags = shuffle(Array.from({ length: n }, (_, i) => i < changes), rnd);
    if (longestRun(flags) > run) continue;
    let rule = before;
    const rules = flags.map((c) => (rule = c ? other(rule) : rule));
    if (rules.filter((r) => r === "shape").length !== n / 2) continue;
    const sides = sidesOf(n, rnd), left = (test: (i: number) => boolean) => sides.filter((s, i) => s === "left" && test(i)).length;
    if (left((i) => flags[i]!) !== changes / 2 || Math.abs(left((i) => rules[i] === "shape") - n / 4) > 1) continue;
    return flags.map((changed, i) => ({ rule: rules[i]!, changed, side: sides[i]! }));
  }
  throw new Error("no order found");
}

const SEED = 5209;
function planOf(parts: Array<{ part: Part; boxes: Array<Pick<Planned, "rule" | "changed" | "side">> }>, every_s: number, rule_s: number): Plan {
  const boxes: Planned[] = [], intros: Plan["intros"] = [];
  let at = 0;
  for (const p of parts) {
    intros.push({ part: p.part, from: at, to: (at += rule_s * 1000) });
    for (const b of p.boxes) {
      const next = at + Math.round(every_s * 1000);
      boxes.push({ part: p.part, ...b, sign: at, due: at + SIGN_S * 1000, ends: next });
      at = next;
    }
  }
  return { boxes, intros, ends: at };
}
const one = (rule: Rule, n: number, rnd: () => number) => sidesOf(n, rnd).map((side, i) => ({ rule, changed: i ? false : null, side }));

export function gamePlan(s: SwitchSettings): Plan {
  const rnd = seeded(SEED);
  return planOf(
    [
      { part: 1, boxes: one("shape", s.one_n, rnd) },
      { part: 2, boxes: one("pattern", s.one_n, rnd) },
      { part: 3, boxes: mixed(s.mixed_n, gameFacts(s).changes, "pattern", rnd) },
    ],
    s.every_s,
    RULE_S,
  );
}
/** Eight boxes with one rule, then eight with mixed rules. */
export function practicePlan(s: SwitchSettings, round: number): Plan {
  const rnd = seeded(SEED + 1 + round);
  return planOf([{ part: 1, boxes: one(round % 2 ? "pattern" : "shape", PRACTICE_N, rnd) }, { part: 3, boxes: mixed(PRACTICE_N, 4, round % 2 ? "pattern" : "shape", rnd) }], s.every_s, 3);
}
