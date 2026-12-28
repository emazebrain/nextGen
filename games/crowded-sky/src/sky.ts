/**
 * Which satellite is where (ADR 0053). Pure and drawn from a fixed seed: the same skies for every player and every
 * visit. A target needs two features together, striped and round, and every other satellite shares one of them.
 */
import { seeded, shuffle } from "@emb/game-sdk/random";
import { mixedRules, sidesOf, type Side } from "@emb/game-sdk/rules";
import type { Pattern, Shape } from "@emb/game-sdk/shapes";
import { gameFacts, MARK_S, PRACTICE, ROUND_ITEMS, RULE_S, SIGN_S, START_S, type CrowdedSettings } from "./settings.ts";

export type { Side };
/** What a satellite looks like, by its number. */
export const THINGS: ReadonlyArray<{ shape: Shape; pattern: Pattern }> = [
  { shape: "round", pattern: "stripes" },
  { shape: "star", pattern: "stripes" },
  { shape: "round", pattern: "dots" },
  { shape: "star", pattern: "dots" },
];
export const [TARGET, SAME_PATTERN, SAME_SHAPE, STAR] = [0, 1, 2, 3];

/** What the sign of the second part asks for. */
export type Rule = "striped" | "star";
/** The satellite each sign asks for: in every round there is one of each among plain round ones with dots. */
export const WANTED: Record<Rule, number> = { striped: TARGET, star: STAR };

/** A satellite: its look, and its place in thousandths of the sky's width and height. */
export type Item = [kind: number, x: number, y: number];
export const sideOf = (i: Item): Side => (i[1] < 500 ? "left" : "right");

/** Columns and rows of a sky with `n` satellites. A tall screen gets fewer columns. */
export function gridOf(n: number, wide: boolean): { cols: number; rows: number } {
  const cols = n <= ROUND_ITEMS ? 4 : wide ? 8 : 6;
  return { cols, rows: Math.ceil(n / cols) };
}

type Seg = { from: number; to: number };
export type Segment = Seg &
  (
    | { type: "intro"; part: 1 | 2 }
    | { type: "mark" }
    /** `sides[side]` lists the looks from the top down, row by row. */
    | { type: "sky"; at: number }
    | { type: "round"; at: number }
  );
interface Layout {
  sides: Record<Side, number[]>;
  /** How far each one stands from the middle of its place, from -1 to 1. */
  off: number[];
}
export interface PlannedRound extends Layout {
  rule: Rule;
  changed: boolean;
  side: Side;
}
export interface Plan {
  segments: Segment[];
  skies: Layout[];
  rounds: PlannedRound[];
  /** A practice sky is over as soon as everything is found. */
  practice: boolean;
}

/** Equally many of everything on both sides, and as many targets above the middle as below it. */
function skyOf(n: number, targets: number, rnd: () => number): Layout {
  const side = (): number[] => {
    const half = n / 4, rest = shuffle(Array.from({ length: (n - targets) / 2 }, (_, i) => (i % 2 ? SAME_PATTERN! : SAME_SHAPE!)), rnd);
    return [0, 1].flatMap((h) => shuffle([...Array(targets / 4).fill(TARGET), ...rest.slice(h * (half - targets / 4), (h + 1) * (half - targets / 4))], rnd));
  };
  return { sides: { left: side(), right: side() }, off: jitter(n, rnd) };
}
const jitter = (n: number, rnd: () => number) => Array.from({ length: 2 * n }, () => rnd() * 2 - 1);

function roundsOf(n: number, changes: number, rnd: () => number): PlannedRound[] {
  // The other sign's satellite is on either side equally often, whatever side the wanted one is on.
  const others = sidesOf(n, rnd), half = ROUND_ITEMS / 2;
  return mixedRules<Rule>(n, changes, ["striped", "star"], rnd).map((r, i) => {
    const sides: Record<Side, number[]> = { left: Array(half).fill(SAME_SHAPE), right: Array(half).fill(SAME_SHAPE) }, a = Math.floor(rnd() * half);
    sides[r.side][a] = WANTED[r.rule];
    const same = others[i] === r.side;
    sides[others[i]!][same ? (a + 1 + Math.floor(rnd() * (half - 1))) % half : Math.floor(rnd() * half)] = WANTED[r.rule === "star" ? "striped" : "star"];
    return { ...r, sides, off: jitter(ROUND_ITEMS, rnd) };
  });
}

/** Places on a wide or a tall screen. They never touch and never reach across the middle. */
export function placesOf(l: Layout, wide: boolean): Item[] {
  const n = l.sides.left.length, { cols, rows } = gridOf(2 * n, wide), per = cols / 2, out: Item[] = [];
  (["left", "right"] as const).forEach((side, s) =>
    l.sides[side].forEach((kind, i) => {
      const k = 2 * (s * n + i), c = (i % per) + s * per, x = (c + 0.5 + l.off[k]! * JITTER) / cols, y = (Math.floor(i / per) + 0.5 + l.off[k + 1]! * JITTER) / rows;
      out.push([kind, Math.round(x * 1000), Math.round(y * 1000)]);
    }),
  );
  return out;
}
const JITTER = 0.1;
/** The width of a satellite, as a share of the smaller side of its place. */
export const SIZE = 0.7;

const SEED = 5309;
function lay(parts: Array<{ s: number } & ({ type: "intro"; part: 1 | 2 } | { type: "mark" } | { type: "sky" | "round"; at: number })>): Segment[] {
  let at = 0;
  return parts.map(({ s, ...p }) => ({ ...p, from: at, to: (at += Math.round(s * 1000)) }) as Segment);
}
const skyParts = (n: number, s: number) => Array.from({ length: n }, (_, at) => [{ type: "mark" as const, s: MARK_S }, { type: "sky" as const, at, s }]).flat();
const roundParts = (n: number, s: number) => Array.from({ length: n }, (_, at) => ({ type: "round" as const, at, s }));

export function gamePlan(s: CrowdedSettings): Plan {
  const rnd = seeded(SEED), skies = Array.from({ length: s.sky_n }, () => skyOf(s.items_n, s.targets_n, rnd)), rounds = roundsOf(s.rounds_n, gameFacts(s).changes, rnd);
  return { skies, rounds, practice: false, segments: lay([{ type: "intro", part: 1, s: START_S }, ...skyParts(s.sky_n, s.sky_s), { type: "intro", part: 2, s: RULE_S }, ...roundParts(s.rounds_n, s.round_s)]) };
}
/** One small sky, then six rounds. */
export function practicePlan(s: CrowdedSettings, round: number): Plan {
  const rnd = seeded(SEED + 1 + round);
  return {
    skies: [skyOf(PRACTICE.items, PRACTICE.targets, rnd)],
    rounds: roundsOf(PRACTICE.rounds, 3, rnd),
    practice: true,
    segments: lay([{ type: "intro", part: 1, s: 3 }, ...skyParts(1, PRACTICE.sky_s), { type: "intro", part: 2, s: 4 }, ...roundParts(PRACTICE.rounds, Math.max(s.round_s, 3))]),
  };
}
export const SIGN_MS = SIGN_S * 1000;
