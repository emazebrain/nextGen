/**
 * The signs on each chart, and the stars with their hidden fuel (ADR 0055). Pure and drawn from a fixed seed: the same
 * for every player and every visit.
 */
import type { Placed } from "@emb/game-sdk/places";
import { seeded, shuffle } from "@emb/game-sdk/random";
import { chartSeconds, gameFacts, MARK_S, PRACTICE, ROWS, roundSizes, RULE_S, START_S, type StarSettings } from "./settings.ts";

/** A fuel sign is a drop with a line in it. Each of the others differs from it in one thing. */
export const [FUEL, NO_LINE, UPSIDE_DOWN, ROUND] = [0, 1, 2, 3];
const OTHERS = [NO_LINE!, UPSIDE_DOWN!, ROUND!];

export interface PlannedRound {
  /** Places in thousandths of the sky, for a wide screen. A tall one swaps the two. */
  stars: Array<[x: number, y: number]>;
  /** Which star gives fuel first, second and so on. Every star gives it once. */
  hidden: number[];
}
export type Segment = { from: number; to: number } & ({ type: "intro"; part: 1 | 2 } | { type: "mark" } | { type: "chart"; at: number });
export interface Plan {
  charts: Placed[][];
  segments: Segment[];
  rounds: PlannedRound[];
  /** The most the memory part can last, in milliseconds. */
  memory_ms: number;
  /** A practice chart is over as soon as every fuel sign is marked. */
  practice: boolean;
}

/** `kinds` holds the signs row by row. */
const chartOf = (kinds: number[]): Placed[] => {
  const cols = kinds.length / ROWS;
  return kinds.map((kind, i) => [kind, Math.round((((i % cols) + 0.5) * 1000) / cols), Math.round(((Math.floor(i / cols) + 0.5) * 1000) / ROWS)]);
};
/** Both sides get the same signs, in orders of their own. */
function balanced(signs: number, fuel: number, rnd: () => number): Placed[] {
  const half = Array.from({ length: signs / 2 }, (_, i) => (i < fuel / 2 ? FUEL! : OTHERS[(i - fuel / 2) % 3]!)), left = shuffle([...half], rnd), right = shuffle([...half], rnd), per = signs / 2 / ROWS;
  return chartOf(Array.from({ length: ROWS }, (_, r) => [...left.slice(r * per, (r + 1) * per), ...right.slice(r * per, (r + 1) * per)]).flat());
}

/** The least distance between two stars, in heights of a screen that is half as wide again as it is high. */
const APART = 0.27;
const WIDE = 1.5;
function roundOf(n: number, rnd: () => number): PlannedRound {
  const stars: PlannedRound["stars"] = [];
  for (let tries = 0; stars.length < n; tries++) {
    if (tries > 400) [stars.length, tries] = [0, 0]; // no room left: begin again
    const x = 80 + rnd() * 840, y = 110 + rnd() * 780;
    if (stars.every(([a, b]) => Math.hypot(((a - x) * WIDE) / 1000, (b - y) / 1000) >= APART)) stars.push([Math.round(x), Math.round(y)]);
  }
  return { stars, hidden: shuffle(stars.map((_, i) => i), rnd) };
}
export const placesOf = (r: PlannedRound, wide: boolean): Placed[] => r.stars.map(([x, y]) => (wide ? [0, x, y] : [0, y, x]));

function lay(parts: Array<{ s: number } & ({ type: "intro"; part: 1 | 2 } | { type: "mark" } | { type: "chart"; at: number })>): Segment[] {
  let at = 0;
  return parts.map(({ s, ...p }) => ({ ...p, from: at, to: (at += Math.round(s * 1000)) }) as Segment);
}
const chartParts = (n: number, s: number) => Array.from({ length: n }, (_, at) => [{ type: "mark" as const, s: MARK_S }, { type: "chart" as const, at, s }]).flat();

const SEED = 5501;
export function gamePlan(s: StarSettings, pad = false): Plan {
  const rnd = seeded(SEED);
  return {
    charts: Array.from({ length: s.charts_n }, () => balanced(s.signs_n, s.fuel_n, rnd)),
    segments: lay([{ type: "intro", part: 1, s: START_S }, ...chartParts(s.charts_n, chartSeconds(s, pad)), { type: "intro", part: 2, s: RULE_S }]),
    rounds: roundSizes(s).map((n) => roundOf(n, rnd)),
    memory_ms: gameFacts(s, pad).memory_s * 1000,
    practice: false,
  };
}
/** One small chart, then one round with three stars. */
export function practicePlan(round: number, pad = false): Plan {
  const rnd = seeded(SEED + 1 + round);
  return {
    charts: [chartOf(shuffle(Array.from({ length: PRACTICE.signs }, (_, i) => (i < PRACTICE.fuel ? FUEL! : OTHERS[i % 3]!)), rnd))],
    segments: lay([{ type: "intro", part: 1, s: 3 }, ...chartParts(1, PRACTICE.chart_s + (pad ? PRACTICE.pad_s : 0)), { type: "intro", part: 2, s: 5 }]),
    rounds: [roundOf(PRACTICE.stars, rnd)],
    memory_ms: PRACTICE.memory_s * 1000,
    practice: true,
  };
}
