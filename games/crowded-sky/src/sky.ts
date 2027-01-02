/**
 * Which satellite is where (ADR 0053). Pure and drawn from a fixed seed: the same skies for every player and every
 * visit. A target needs two features together, a pattern and a shape, and every other satellite of a sky shares one of them.
 */
import { seeded, shuffle } from "@emb/game-sdk/random";
import type { Placed } from "@emb/game-sdk/places";
import { mixedRules, sidesOf, type Side } from "@emb/game-sdk/rules";
import type { Pattern, Shape } from "@emb/game-sdk/shapes";
import { gameFacts, MARK_S, PRACTICE, ROUND_ITEMS, RULE_S, SIGN_S, START_S, type CrowdedSettings } from "./settings.ts";

export type { Side };
/** The shapes besides round and star (ADR 0060). */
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
/** All shapes, in the order in which the settings add them. */
const SHAPES: readonly Shape[] = ["round", "star", ...MORE];
const PATTERNS: readonly Pattern[] = ["stripes", "dots", "blank"];
const kindFor = (shape: Shape, pattern: Pattern) => THINGS.findIndex((x) => x.shape === shape && x.pattern === pattern);
/** The pattern of the target, but not its shape. */
export const sharesPattern = (kind: number, target: number) => THINGS[kind]!.shape !== THINGS[target]!.shape && THINGS[kind]!.pattern === THINGS[target]!.pattern;
/** The shape of the target, but not its pattern. */
export const sharesShape = (kind: number, target: number) => THINGS[kind]!.shape === THINGS[target]!.shape && THINGS[kind]!.pattern !== THINGS[target]!.pattern;

/** What the sign of the second part asks for: a pattern on any shape, or a shape with any pattern. */
export type Rule = "striped" | "dotted" | Shape;
const PATTERN_OF: Partial<Record<Rule, Pattern>> = { striped: "stripes", dotted: "dots" };
/** The kinds of sign. Where the targets change, "star" stands for a shape, and every new one asks for the next shape. */
export const rulesOf = (signs_n: number) => (signs_n === 3 ? (["striped", "star", "dotted"] as const) : (["striped", "star"] as const));
/** The satellite each sign asks for where the targets are always the same: in every round there is one of each among plain ones. */
export const wantedOf = (signs_n: number): Record<"striped" | "star" | "dotted", number> => ({ striped: TARGET!, star: signs_n === 3 ? BLANK_STAR : STAR!, dotted: SAME_SHAPE! });
/** Whether a satellite is what a sign asks for. */
export const fits = (kind: number, rule: Rule) => (PATTERN_OF[rule] ? THINGS[kind]!.pattern === PATTERN_OF[rule] : THINGS[kind]!.shape === rule);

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
export interface PlannedSky extends Layout {
  /** What to look for. */
  target: number;
}
export interface PlannedRound extends Layout {
  rule: Rule;
  /** Where the targets change: the shape that this sign, or another one, asks for. */
  shape?: Shape;
  changed: boolean;
  side: Side;
}
export interface Plan {
  segments: Segment[];
  skies: PlannedSky[];
  rounds: PlannedRound[];
  /** A practice sky is over as soon as everything is found. */
  practice: boolean;
}

/** Equally many of everything on both sides, and as many targets above the middle as below it. */
function skyOf(n: number, targets: number, target: number, shapes_n: number, looks_n: number, at: number, rnd: () => number): PlannedSky {
  // The shapes take turns, on from where the sky before stopped, so that each appears about equally often.
  const { shape, pattern } = THINGS[target]!, looks = looks_n === 1 ? striped(shapes_n) : SHAPES.slice(0, shapes_n).filter((s) => s !== shape).map((s) => kindFor(s, pattern));
  // The ones that share its shape have the two other patterns in turn.
  const same = looks_n === 1 ? [SAME_SHAPE!] : PATTERNS.filter((p) => p !== pattern).map((p) => kindFor(shape, p));
  let next = at * ((n - targets) / 2);
  const side = (): number[] => {
    const half = n / 4, rest = shuffle(Array.from({ length: (n - targets) / 2 }, (_, i) => (i % 2 ? looks[next++ % looks.length]! : same[(i >> 1) % same.length]!)), rnd);
    return [0, 1].flatMap((h) => shuffle([...Array(targets / 4).fill(target), ...rest.slice(h * (half - targets / 4), (h + 1) * (half - targets / 4))], rnd));
  };
  return { target, sides: { left: side(), right: side() }, off: jitter(n, rnd) };
}
/** What to look for, sky by sky: every shape and every pattern in turn, in a mixed order. */
function targetsOf(looks_n: number, rnd: () => number): number[] {
  if (looks_n === 1) return [TARGET!];
  const patterns = shuffle([...PATTERNS], rnd);
  return shuffle(SHAPES.slice(0, looks_n), rnd).map((shape, i) => kindFor(shape, patterns[i % patterns.length]!));
}
/** Hands out everything about equally often, in a mixed order, and never what is not allowed now. */
function dealer<T>(all: readonly T[], rnd: () => number): (not?: T) => T {
  let deck: T[] = [];
  return (not) => {
    // What was held back goes, or it would pile up and come all at once.
    if (!deck.some((x) => x !== not)) deck = shuffle([...all], rnd);
    return deck.splice(deck.findIndex((x) => x !== not), 1)[0]!;
  };
}
type Dealers = { striped: (not?: Shape) => Shape; dotted: (not?: Shape) => Shape; star: (not?: Pattern) => Pattern };
/** Where the targets change (ADR 0065): one satellite for each sign, with a shape or pattern that the sign does not name left open. */
function mixedRounds(n: number, changes: number, { shapes_n, looks_n, signs_n }: Looks, rnd: () => number): PlannedRound[] {
  const others = sidesOf(n, rnd), half = ROUND_ITEMS / 2, kinds = rulesOf(signs_n), order = shuffle(SHAPES.slice(0, looks_n), rnd);
  const shapes = SHAPES.slice(0, shapes_n), anyPlain = dealer(shapes, rnd);
  // Apart for what is asked for and for the others, so that the right ones are mixed evenly by themselves.
  const [asked, other] = [0, 1].map(() => ({ striped: dealer(shapes, rnd), dotted: dealer(shapes, rnd), star: dealer(PATTERNS, rnd) })) as [Dealers, Dealers];
  let turn = -1;
  return mixedRules(n, changes, kinds, rnd).map((r, i) => {
    // The other signs' satellites are what the signs before asked for, so the shape stays until a new one is asked for.
    if (r.rule === "star" && (r.changed || turn < 0)) turn += 1;
    const shape = order[Math.max(0, turn) % order.length]!, rule: Rule = r.rule === "star" ? shape : r.rule;
    const make = (k: (typeof kinds)[number]) => {
      const deal = k === r.rule ? asked : other;
      return k === "star" ? kindFor(shape, deal.star(PATTERN_OF[rule])) : kindFor(deal[k](shape), PATTERN_OF[k]!);
    };
    const sides: Record<Side, number[]> = { left: [], right: [] }, [a, b] = kinds.filter((k) => k !== r.rule);
    sides[r.side].push(make(r.rule));
    sides[others[i]!].push(make(a!));
    if (b) sides[others[i] === "left" ? "right" : "left"].push(make(b));
    for (const s of ["left", "right"] as const) {
      while (sides[s].length < half) sides[s].push(kindFor(anyPlain(shape), "blank"));
      sides[s] = shuffle(sides[s], rnd);
    }
    return { ...r, rule, shape, sides, off: jitter(ROUND_ITEMS, rnd) };
  });
}
type Looks = Pick<CrowdedSettings, "shapes_n" | "looks_n" | "signs_n">;
const jitter = (n: number, rnd: () => number) => Array.from({ length: 2 * n }, () => rnd() * 2 - 1);

function roundsOf(n: number, changes: number, s: Looks, rnd: () => number): PlannedRound[] {
  if (s.looks_n > 1) return mixedRounds(n, changes, s, rnd);
  const { shapes_n, signs_n } = s;
  // The other sign's satellite is on either side equally often, whatever side the wanted one is on.
  const others = sidesOf(n, rnd), half = ROUND_ITEMS / 2, looks = plain(shapes_n, signs_n), rules = rulesOf(signs_n), wanted = wantedOf(signs_n);
  return mixedRules(n, changes, rules, rnd).map((r, i) => {
    const all = Array.from({ length: ROUND_ITEMS }, (_, k) => looks[(i + k) % looks.length]!), mixed = looks.length > 1 ? shuffle(all, rnd) : all;
    const sides: Record<Side, number[]> = { left: mixed.slice(0, half), right: mixed.slice(half) };
    if (signs_n === 3) {
      // What the two other signs ask for: one on each side.
      const free = { left: shuffle([...Array(half).keys()], rnd), right: shuffle([...Array(half).keys()], rnd) }, put = (side: Side, rule: (typeof rules)[number]) => (sides[side][free[side].pop()!] = wanted[rule]);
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
  const rnd = seeded(SEED), targets = targetsOf(s.looks_n, rnd), skies = Array.from({ length: s.sky_n }, (_, at) => skyOf(s.items_n, s.targets_n, targets[at % targets.length]!, s.shapes_n, s.looks_n, at, rnd)), rounds = roundsOf(s.rounds_n, gameFacts(s).changes, s, rnd);
  return { skies, rounds, practice: false, segments: lay([{ type: "intro", part: 1, s: START_S }, ...skyParts(s.sky_n, s.sky_s), { type: "intro", part: 2, s: RULE_S }, ...roundParts(s.rounds_n, s.round_s)]) };
}
/** One small sky, then six rounds. */
export function practicePlan(s: CrowdedSettings, round: number, pad = false): Plan {
  const rnd = seeded(SEED + 1 + round), targets = targetsOf(s.looks_n, rnd);
  return {
    skies: [skyOf(PRACTICE.items, PRACTICE.targets, targets[0]!, s.shapes_n, s.looks_n, round, rnd)],
    rounds: roundsOf(PRACTICE.rounds, 3, s, rnd),
    practice: true,
    segments: lay([{ type: "intro", part: 1, s: 3 }, ...skyParts(1, PRACTICE.sky_s + (pad ? PRACTICE.pad_s : 0)), { type: "intro", part: 2, s: 4 }, ...roundParts(PRACTICE.rounds, Math.max(s.round_s, 3))]),
  };
}
export const SIGN_MS = SIGN_S * 1000;
