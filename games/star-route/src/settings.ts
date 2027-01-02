/**
 * The numbers of Star Route that the clinical lead can change on the Clinical Rules page (ADR 0055), with the starting
 * values from the approved plan. Pure: the API checks a draft with it, the page shows its messages, and the game reads
 * its settings through `starSettings`.
 */
import { PICK_S } from "@emb/game-sdk/pad";

export interface StarSettings {
  charts_n: number;
  /** How long each chart stays, in seconds. */
  chart_s: number;
  /** Signs on a chart, in four rows, and how many of them are fuel signs. */
  signs_n: number;
  fuel_n: number;
  /** Stars in each round of the memory part. */
  round1_n: number;
  round2_n: number;
  round3_n: number;
  round4_n: number;
  /** Fuel signs out of 5 that pass the practice, besides finishing its round. */
  pass_n: number;
}

export const DEFAULT_SETTINGS: StarSettings = { charts_n: 5, chart_s: 14, signs_n: 40, fuel_n: 10, round1_n: 4, round2_n: 4, round3_n: 6, round4_n: 8, pass_n: 4 };

/** Lowest and highest accepted value, and the step the page moves in. */
export const LIMITS = {
  charts_n: [3, 7, 1],
  chart_s: [10, 25, 1],
  signs_n: [24, 48, 8],
  fuel_n: [4, 16, 2],
  round1_n: [3, 10, 1],
  round2_n: [3, 10, 1],
  round3_n: [3, 10, 1],
  round4_n: [3, 10, 1],
  pass_n: [0, 5, 1],
} as const satisfies Record<keyof StarSettings, readonly [number, number, number]>;

export const MAX_GAME_S = 235;
export const START_S = 5;
/** Before each chart, with a mark in the middle. */
export const MARK_S = 1.5;
export const RULE_S = 5;
export const ROWS = 4;
/** With less time than this for each star that has to be opened, slower players could not finish. */
export const LEAST_OPEN_S = 2.5;
export const PRACTICE = { signs: 16, fuel: 5, chart_s: 20, stars: 3, memory_s: 60, pad_s: 10 };

export type ProblemCode = "out_of_range" | "not_a_choice" | "not_even" | "not_by_eight" | "too_many_targets" | "too_little_time";
export interface Issue {
  code: ProblemCode;
  field: string;
  n?: number;
}

export const roundSizes = (s: StarSettings) => [s.round1_n, s.round2_n, s.round3_n, s.round4_n];
/** Stars somebody who never goes back opens on average in a round: half of the ones left and the one with fuel, each time. */
const opensOf = (n: number) => (n * (n + 3)) / 4;

export interface GameFacts {
  total_s: number;
  charts_s: number;
  /** The most the memory part can last; the game is over sooner when all rounds are done. */
  memory_s: number;
  fuel: number;
  opens: number;
}
/** With a controller there is more time for each sign to mark and each star to open (ADR 0076). */
export function gameFacts(s: StarSettings, pad = false): GameFacts {
  const fuel = s.charts_n * s.fuel_n, opens = Math.round(roundSizes(s).reduce((a, n) => a + opensOf(n), 0)), touch_s = s.charts_n * (MARK_S + s.chart_s);
  const charts_s = s.charts_n * (MARK_S + chartSeconds(s, pad)), memory_s = MAX_GAME_S - START_S - touch_s - RULE_S + (pad ? Math.round(opens * PICK_S) : 0);
  return { charts_s, memory_s, total_s: START_S + charts_s + RULE_S + memory_s, fuel, opens };
}
export const chartSeconds = (s: StarSettings, pad: boolean) => s.chart_s + (pad ? Math.round(s.fuel_n * PICK_S) : 0);

/** Why settings can't be used. */
export function checkSettings(input: unknown): { errors: Issue[]; warnings: Issue[] } {
  const errors: Issue[] = [], s = input as StarSettings;
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { errors: [{ code: "not_a_choice", field: "settings" }], warnings: [] };
  for (const k of Object.keys(input)) if (!(k in LIMITS)) errors.push({ code: "not_a_choice", field: k });
  for (const [k, [min, max]] of Object.entries(LIMITS)) {
    const v = s[k as keyof StarSettings];
    if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) errors.push({ code: "out_of_range", field: k });
  }
  if (errors.length) return { errors, warnings: [] };
  // Four full rows, and equally many of everything on both sides.
  if (s.signs_n % 8) errors.push({ code: "not_by_eight", field: "signs_n" });
  if (s.fuel_n % 2) errors.push({ code: "not_even", field: "fuel_n" });
  if (s.fuel_n > s.signs_n / 2) errors.push({ code: "too_many_targets", field: "fuel_n" });
  const { memory_s, opens } = gameFacts(s), short = opens * LEAST_OPEN_S - memory_s;
  if (short > 0) errors.push({ code: "too_little_time", field: "game", n: Math.ceil(short) });
  return { errors, warnings: [] };
}

/** The settings of a game. Anything that doesn't pass the check falls back to the starting values as a whole. */
export function starSettings(input: unknown): StarSettings {
  return input !== undefined && checkSettings(input).errors.length === 0 ? (input as StarSettings) : DEFAULT_SETTINGS;
}
