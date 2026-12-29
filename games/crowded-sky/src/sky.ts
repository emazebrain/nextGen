/**
 * Which satellite is where (ADR 0053). Pure and drawn from a fixed seed: the same skies for every player and every
 * visit. A target needs two features together, striped and round, and every other satellite of a sky shares one of them.
 */
import { seeded, shuffle } from "@emb/game-sdk/random";
import type { Placed } from "@emb/game-sdk/places";
import { mixedRules, sidesOf, type Side } from "@emb/game-sdk/rules";
import type { Pattern, Shape } from "@emb/game-sdk/shapes";
import { gameFacts, MARK_S, PRACTICE, ROUND_ITEMS, RULE_S, SIGN_S, START_S, type CrowdedSettings } from "./settings.ts";

export type { Side };
/** Shapes that are never a target and that no sign asks for (ADR 0060). */
const MORE: readonly Shape[] = ["triangle", "square", "heart", "diamond"];
/** What a satellite looks like, by its number. The numbers are kept in results, so they never change. */
export const THINGS: ReadonlyArray<{ shape: Shape; pattern: Pattern }> = [
  { shape: "round", pattern: "stripes" },
  { shape: "star", pattern: "stripes" },
  { shape: "round", pattern: "dots" },
  { shape: "star", pattern: "dots" },
  ...MORE.map((shape) => ({ shape, pattern: "stripes" as const })),
  ...MORE.map((shape) => ({ shape, pattern: "dots" as const })),
  ...(["star", "round", ...MORE] as const).map((shape) => ({ shape, pattern: "blank" as const })),
];
export const [TARGET, SAME_PATTERN, SAME_SHAPE, STAR] = [0, 1, 2, 3];
const FIRST = 4, BLANK_STAR = FIRST + 2 * MORE.length;
/** What shares the target's pattern: a star, or one of the added shapes. */
const striped = (shapes_n: number) => [SAME_PATTERN!, ...MORE.slice(0, shapes_n - 2).map((_, i) => FIRST + i)];
/** What no sign asks for: a round one, or one of the added shapes. They have dots, unless a sign asks for dots: then they are blank. */
const plain = (shapes_n: number, signs_n: number) => {
  const [round, more] = signs_n === 3 ? [BLANK_STAR + 1, BLANK_STAR + 2] : [SAME_SHAPE!, FIRST + MORE.length];
  return [round, ...MORE.slice(0, shapes_n - 2).map((_, i) => more + i)];
};
/** Striped, but no target. */
export const sharesPattern = (kind: number) => kind !== TARGET && THINGS[kind]!.pattern === "stripes";

/** What the sign of the second part asks for. */
export type Rule = "striped" | "star" | "dotted";
export const rulesOf = (signs_n: number) => (signs_n === 3 ? (["striped", "star", "dotted"] as const) : (["striped", "star"] as const));
/** The satellite each sign asks for: in every round there is one of each among plain ones. */
export const wantedOf = (signs_n: number): Record<Rule, number> => ({ striped: TARGET!, star: signs_n === 3 ? BLANK_STAR : STAR!, dotted: SAME_SHAPE! });
/** Whether a satellite is what a sign asks for. */
export const fits = (kind: number, rule: Rule) => (rule === "star" ? THINGS[kind]!.shape === "star" : THINGS[kind]!.pattern === (rule === "striped" ? "stripes" : "dots"));

export type Item = Placed;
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
function skyOf(n: number, targets: number, shapes_n: number, at: number, rnd: () => number): Layout {
  // The shapes take turns, on from where the sky before stopped, so that each appears about equally often.
  const looks = striped(shapes_n);
  let next = at * ((n - targets) / 2);
  const side = (): number[] => {
    const half = n / 4, rest = shuffle(Array.from({ length: (n - targets) / 2 }, (_, i) => (i % 2 ? looks[next++ % looks.length]! : SAME_SHAPE!)), rnd);
    return [0, 1].flatMap((h) => shuffle([...Array(targets / 4).fill(TARGET), ...rest.slice(h * (half - targets / 4), (h + 1) * (half - targets / 4))], rnd));
  };
  return { sides: { left: side(), right: side() }, off: jitter(n, rnd) };
}
const jitter = (n: number, rnd: () => number) => Array.from({ length: 2 * n }, () => rnd() * 2 - 1);

function roundsOf(n: number, changes: number, { shapes_n, signs_n }: Pick<CrowdedSettings, "shapes_n" | "signs_n">, rnd: () => number): PlannedRound[] {
  // The other sign's satellite is on either side equally often, whatever side the wanted one is on.
  const others = sidesOf(n, rnd), half = ROUND_ITEMS / 2, looks = plain(shapes_n, signs_n), rules = rulesOf(signs_n), wanted = wantedOf(signs_n);
  return mixedRules<Rule>(n, changes, rules, rnd).map((r, i) => {
    const all = Array.from({ length: ROUND_ITEMS }, (_, k) => looks[(i + k) % looks.length]!), mixed = looks.length > 1 ? shuffle(all, rnd) : all;
    const sides: Record<Side, number[]> = { left: mixed.slice(0, half), right: mixed.slice(half) };
    if (signs_n === 3) {
      // What the two other signs ask for: one on each side.
      const free = { left: shuffle([...Array(half).keys()], rnd), right: shuffle([...Array(half).keys()], rnd) }, put = (side: Side, rule: Rule) => (sides[side][free[side].pop()!] = wanted[rule]);
      const [a, b] = rules.filter((x) => x !== r.rule);
      put(r.side, r.rule);
      put(others[i]!, a!);
      put(others[i] === "left" ? "right" : "left", b!);
      return { ...r, sides, off: jitter(ROUND_ITEMS, rnd) };
    }
    const a = Math.floor(rnd() * half);
    sides[r.side][a] = wanted[r.rule];
    const same = others[i] === r.side;
    sides[others[i]!][same ? (a + 1 + Math.floor(rnd() * (half - 1))) % half : Math.floor(rnd() * half)] = wanted[r.rule === "star" ? "striped" : "star"];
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
  const rnd = seeded(SEED), skies = Array.from({ length: s.sky_n }, (_, at) => skyOf(s.items_n, s.targets_n, s.shapes_n, at, rnd)), rounds = roundsOf(s.rounds_n, gameFacts(s).changes, s, rnd);
  return { skies, rounds, practice: false, segments: lay([{ type: "intro", part: 1, s: START_S }, ...skyParts(s.sky_n, s.sky_s), { type: "intro", part: 2, s: RULE_S }, ...roundParts(s.rounds_n, s.round_s)]) };
}
/** One small sky, then six rounds. */
export function practicePlan(s: CrowdedSettings, round: number): Plan {
  const rnd = seeded(SEED + 1 + round);
  return {
    skies: [skyOf(PRACTICE.items, PRACTICE.targets, s.shapes_n, round, rnd)],
    rounds: roundsOf(PRACTICE.rounds, 3, s, rnd),
    practice: true,
    segments: lay([{ type: "intro", part: 1, s: 3 }, ...skyParts(1, PRACTICE.sky_s), { type: "intro", part: 2, s: 4 }, ...roundParts(PRACTICE.rounds, Math.max(s.round_s, 3))]),
  };
}
export const SIGN_MS = SIGN_S * 1000;
