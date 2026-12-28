/** Where the line runs and which gate comes when (ADR 0054). Pure and fixed: the same for every player and every visit. */
import { seeded } from "@emb/game-sdk/random";
import { spaced } from "@emb/game-sdk/rules";
import { gameFacts, PRACTICE, RULE_S, START_S, type OnTimeSettings } from "./settings.ts";

/** How far the line swings to each side of the middle, as a share of the width. */
export const REACH = 0.36;
/** The line leaves the middle slowly, so that everyone can find it. */
const EASE_S = 3;
/** The line's place `s` seconds into its part, from 0 at the left edge to 1 at the right one: a slow wide swing with a smaller one on it. */
export function lineAt(s: number, swing_s: number): number {
  const a = (2 * Math.PI * s) / swing_s;
  return 0.5 + REACH * Math.min(1, Math.max(0, s / EASE_S)) * (0.78 * Math.sin(a) + 0.22 * Math.sin(a * 2.3 + 1));
}

export interface PlannedGate {
  closed: boolean;
  half: 1 | 2;
  /** When it opens or closes, and when the ship arrives, in milliseconds. */
  tell: number;
  due: number;
}
export interface Plan {
  /** When the player follows the line, and when the gates begin and end. */
  line: { from: number; to: number };
  gates_from: number;
  gates: PlannedGate[];
  ends: number;
}

/** Fewest and most open gates between two closed ones: 1 to 6 in the plan. */
export const openBetween = (open: number, closed: number): [number, number] => [1, Math.floor((2 * open) / closed)];

const SEED = 5431;
function planOf(s: OnTimeSettings, intro_s: number, line_s: number, rule_s: number, halves: boolean[][]): Plan {
  const from = intro_s * 1000, to = from + line_s * 1000, gates_from = to + rule_s * 1000, every = Math.round(s.every_s * 1000);
  const gates = halves.flatMap((h, k) => h.map((closed) => ({ closed, half: (k + 1) as 1 | 2 }))).map((g, i) => {
    const due = gates_from + every * (i + 1);
    return { ...g, due, tell: due - Math.round(s.tell_s * 1000) };
  });
  return { line: { from, to }, gates_from, gates, ends: gates.at(-1)!.due };
}

export function gamePlan(s: OnTimeSettings): Plan {
  const rnd = seeded(SEED), { open, closed } = gameFacts(s), between = openBetween(open, closed);
  const first = spaced(open / 2, closed / 2, between, 0, rnd), since = first.length - 1 - first.lastIndexOf(true);
  return planOf(s, START_S, s.line_s, RULE_S, [first, spaced(open / 2, closed / 2, between, since, rnd)]);
}
/** Ten seconds of the line, then ten gates. */
export const practicePlan = (s: OnTimeSettings, round: number): Plan => planOf(s, 3, PRACTICE.line_s, 4, [spaced(PRACTICE.open, PRACTICE.closed, [1, 3], 0, seeded(SEED + 1 + round))]);
