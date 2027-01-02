/**
 * The numbers of Crowded Sky that the clinical lead can change on the Clinical Rules page (ADR 0053), with the starting
 * values from the approved plan. Pure: the API checks a draft with it, the page shows its messages, and the game reads
 * its settings through `crowdedSettings`.
 */
import { PICK_S } from "@emb/game-sdk/pad";

export interface CrowdedSettings {
  /** Skies in the first part, and how long each stays, in seconds. */
  sky_n: number;
  sky_s: number;
  /** Satellites in a sky, and how many of them are targets. */
  items_n: number;
  targets_n: number;
  /** Different shapes in the game: round and star, and up to four more (ADR 0060). */
  shapes_n: number;
  /** How many of those shapes can be what to look for, each with changing patterns. 1 = always the striped round one, and a plain star on the sign (ADR 0065). */
  looks_n: number;
  /** Rounds in the second part, and the time of each, in seconds. */
  rounds_n: number;
  round_s: number;
  /** What the sign can ask for: striped and star, or also dotted (ADR 0061). */
  signs_n: number;
  /** In how many of 100 rounds the sign has just changed. */
  change_pct: number;
  /** Right rounds out of 6 that pass the practice, besides finding all 4 targets of its sky. */
  pass_n: number;
}

export const DEFAULT_SETTINGS: CrowdedSettings = { sky_n: 6, sky_s: 15, items_n: 48, targets_n: 16, shapes_n: 6, looks_n: 6, rounds_n: 30, round_s: 3, signs_n: 3, change_pct: 50, pass_n: 4 };

/** Lowest and highest accepted value, and the step the page moves in. */
export const LIMITS = {
  sky_n: [4, 8, 1],
  sky_s: [10, 25, 1],
  items_n: [32, 64, 8],
  targets_n: [8, 24, 4],
  shapes_n: [2, 6, 1],
  looks_n: [1, 6, 1],
  rounds_n: [20, 40, 2],
  round_s: [2.5, 5, 0.5],
  signs_n: [2, 3, 1],
  change_pct: [25, 75, 5],
  pass_n: [0, 6, 1],
} as const satisfies Record<keyof CrowdedSettings, readonly [number, number, number]>;

export const MAX_GAME_S = 240;
export const START_S = 5;
/** Before each sky, with a mark in the middle. */
export const MARK_S = 1.5;
export const RULE_S = 6;
/** The sign shows what to find this long before the satellites of a round appear. */
export const SIGN_S = 0.5;
export const ROUND_ITEMS = 12;
export const PRACTICE = { items: 12, targets: 4, sky_s: 15, rounds: 6, pad_s: 10 };

export type ProblemCode = "out_of_range" | "not_a_choice" | "not_even" | "not_by_four" | "not_by_eight" | "too_many_targets" | "too_many_looks" | "game_too_long";
export interface Issue {
  code: ProblemCode;
  field: string;
  n?: number;
}

export interface GameFacts {
  total_s: number;
  skies_s: number;
  rounds_s: number;
  targets: number;
  changes: number;
}
export function gameFacts(s: CrowdedSettings): GameFacts {
  const skies_s = s.sky_n * (MARK_S + s.sky_s), rounds_s = s.rounds_n * s.round_s;
  return { skies_s, rounds_s, total_s: START_S + skies_s + RULE_S + rounds_s, targets: s.sky_n * s.targets_n, changes: Math.round((s.rounds_n * s.change_pct) / 100) };
}

/**
 * The same game with the time a controller needs (ADR 0076): more for each target of a sky, and for a round the one or two
 * jumps from the middle. What is in the skies and the rounds does not change.
 */
export const forController = (s: CrowdedSettings): CrowdedSettings => ({ ...s, sky_s: s.sky_s + Math.round(s.targets_n * PICK_S), round_s: s.round_s + ROUND_PICK_S });
const ROUND_PICK_S = 1;

/** What settings mean that were saved before a number existed: only round and star, always the same targets, and no sign for dots. */
export const BEFORE = { shapes_n: 2, looks_n: 1, signs_n: 2 } as const;

/** Why settings can't be used. */
export function checkSettings(input: unknown): { errors: Issue[]; warnings: Issue[] } {
  const errors: Issue[] = [];
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { errors: [{ code: "not_a_choice", field: "settings" }], warnings: [] };
  const s = { ...BEFORE, ...input } as CrowdedSettings;
  for (const k of Object.keys(input)) if (!(k in LIMITS)) errors.push({ code: "not_a_choice", field: k });
  for (const [k, [min, max, step]] of Object.entries(LIMITS)) {
    const v = s[k as keyof CrowdedSettings];
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (step >= 1 && !Number.isInteger(v))) errors.push({ code: "out_of_range", field: k });
  }
  if (errors.length) return { errors, warnings: [] };
  // The two sides, and their upper and lower halves, get equally many of everything.
  if (s.items_n % 8) errors.push({ code: "not_by_eight", field: "items_n" });
  if (s.targets_n % 4) errors.push({ code: "not_by_four", field: "targets_n" });
  if (s.targets_n > s.items_n / 2) errors.push({ code: "too_many_targets", field: "targets_n" });
  if (s.looks_n > s.shapes_n) errors.push({ code: "too_many_looks", field: "looks_n", n: s.shapes_n });
  if (s.rounds_n % 2) errors.push({ code: "not_even", field: "rounds_n" });
  const over = gameFacts(s).total_s - MAX_GAME_S;
  if (over > 0) errors.push({ code: "game_too_long", field: "game", n: Math.ceil(over) });
  return { errors, warnings: [] };
}

/** The settings of a game. Anything that doesn't pass the check falls back to the starting values as a whole. */
export function crowdedSettings(input: unknown): CrowdedSettings {
  return input !== undefined && checkSettings(input).errors.length === 0 ? ({ ...BEFORE, ...(input as object) } as CrowdedSettings) : DEFAULT_SETTINGS;
}
