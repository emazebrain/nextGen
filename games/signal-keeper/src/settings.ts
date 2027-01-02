/**
 * The numbers of Signal Keeper that the clinical lead can change on the Clinical Rules page (ADR 0051), with the
 * starting values from the approved plan. Pure: the API checks a draft with it, the page shows its messages, and the
 * game reads its settings through `signalSettings`.
 */
import { PICK_S } from "@emb/game-sdk/pad";

export interface SignalSettings {
  /** Tries that count. */
  tries: number;
  /** Stars in the first route that counts. */
  start_n: number;
  /** How long each star is lit, and the dark time before the next one, in seconds. */
  lit_s: number;
  gap_s: number;
  /** With fewer finished tries the result is not shown. */
  least_tries: number;
}

export const DEFAULT_SETTINGS: SignalSettings = { tries: 14, start_n: 3, lit_s: 0.7, gap_s: 0.3, least_tries: 10 };

/** Lowest and highest accepted value, and the step the page moves in. */
export const LIMITS = {
  tries: [10, 20, 1],
  start_n: [2, 5, 1],
  lit_s: [0.3, 1.5, 0.05],
  gap_s: [0.1, 1, 0.05],
  least_tries: [10, 20, 1],
} as const satisfies Record<keyof SignalSettings, readonly [number, number, number]>;
const WHOLE: ReadonlySet<string> = new Set(["tries", "start_n", "least_tries"]);

export const SHORTEST = 2;
export const LONGEST = 9;
export const MAX_GAME_S = 240;
/** Someone slower than a second a tap still has this long to finish the last route (ADR 0058). */
export const LAST_ROUTE_S = 5;
/** The stars are dim for this long before the first one lights up. */
export const DIM_S = 1.5;
/** Between the last tap and the next route. */
export const REST_S = 1.2;
/** What a tap is reckoned to take when the game looks whether another try still fits. Nobody has to be this fast. */
export const TAP_S = 1;

/** How long one try takes with a route of `n` stars, at a second a tap, and longer with a controller. */
export const trySeconds = (s: SignalSettings, n: number, pad = false) => DIM_S + n * (s.lit_s + s.gap_s) + n * (TAP_S + (pad ? PICK_S : 0)) + REST_S;
/** How many tries fit in the game when every route has `n` stars. */
export const triesThatFit = (s: SignalSettings, n: number) => Math.floor((MAX_GAME_S - LAST_ROUTE_S) / trySeconds(s, n) + 1e-9);

export type ProblemCode = "out_of_range" | "not_a_choice" | "too_long" | "least_above_tries";
export interface Issue {
  code: ProblemCode;
  field: string;
  n?: number;
}
/** The length for which all tries have to fit. */
export const USUAL_N = 6;
/** When the game ends at the latest. A controller gets the time its frame needs for usual routes (ADR 0076). */
export const limitSeconds = (s: SignalSettings, pad: boolean) => MAX_GAME_S + (pad ? Math.round(s.tries * USUAL_N * PICK_S) : 0);

/** Why settings can't be used. */
export function checkSettings(input: unknown): { errors: Issue[]; warnings: Issue[] } {
  const errors: Issue[] = [], s = input as SignalSettings;
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { errors: [{ code: "not_a_choice", field: "settings" }], warnings: [] };
  for (const k of Object.keys(input)) if (!(k in LIMITS)) errors.push({ code: "not_a_choice", field: k });
  for (const [k, [min, max]] of Object.entries(LIMITS)) {
    const v = s[k as keyof SignalSettings];
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (WHOLE.has(k) && !Number.isInteger(v))) errors.push({ code: "out_of_range", field: k });
  }
  if (errors.length) return { errors, warnings: [] };
  if (triesThatFit(s, USUAL_N) < s.tries) errors.push({ code: "too_long", field: "game", n: triesThatFit(s, USUAL_N) });
  if (s.least_tries > s.tries) errors.push({ code: "least_above_tries", field: "least_tries", n: s.tries });
  return { errors, warnings: [] };
}

/** The settings of a game. Anything that doesn't pass the check falls back to the starting values as a whole. */
export function signalSettings(input: unknown): SignalSettings {
  return input !== undefined && checkSettings(input).errors.length === 0 ? (input as SignalSettings) : DEFAULT_SETTINGS;
}
