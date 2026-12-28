/**
 * The numbers of Switch Station that the clinical lead can change on the Clinical Rules page (ADR 0052), with the
 * starting values from the approved plan. Pure: the API checks a draft with it, the page shows its messages, and the
 * game reads its settings through `switchSettings`.
 */
export interface SwitchSettings {
  /** Time from one box to the next, in seconds. */
  every_s: number;
  /** Boxes in each of the two parts with one rule. */
  one_n: number;
  /** Boxes in the part with mixed rules. */
  mixed_n: number;
  /** In how many of 100 mixed boxes the rule has just changed. */
  change_pct: number;
  /** Right answers out of 8 that pass each half of the practice. */
  pass_n: number;
}

export const DEFAULT_SETTINGS: SwitchSettings = { every_s: 2.5, one_n: 12, mixed_n: 60, change_pct: 50, pass_n: 6 };

/** Lowest and highest accepted value, and the step the page moves in. */
export const LIMITS = {
  every_s: [1.5, 4, 0.1],
  one_n: [8, 24, 2],
  mixed_n: [40, 80, 4],
  change_pct: [25, 75, 5],
  pass_n: [0, 8, 1],
} as const satisfies Record<keyof SwitchSettings, readonly [number, number, number]>;
const WHOLE: ReadonlySet<string> = new Set(["one_n", "mixed_n", "change_pct", "pass_n"]);

export const MAX_GAME_S = 240;
/** Before each part, while its rule is shown; and at the end. */
export const RULE_S = 5;
export const ENDING_S = 5;
/** The sign shows the rule this long before the box appears. */
export const SIGN_S = 0.4;
export const PRACTICE_N = 8;

export type ProblemCode = "out_of_range" | "not_a_choice" | "not_even" | "not_by_four" | "game_too_long";
export interface Issue {
  code: ProblemCode;
  field: string;
  n?: number;
}

export interface GameFacts {
  total_s: number;
  one_s: number;
  mixed_s: number;
  /** Mixed boxes for which the rule has just changed. */
  changes: number;
}
export function gameFacts(s: SwitchSettings): GameFacts {
  const round = (x: number) => Math.round(x * 1000) / 1000;
  const one_s = round(s.one_n * s.every_s), mixed_s = round(s.mixed_n * s.every_s);
  return { one_s, mixed_s, total_s: round(3 * RULE_S + 2 * one_s + mixed_s + ENDING_S), changes: 2 * Math.round((s.mixed_n * s.change_pct) / 200) };
}

/** Why settings can't be used. */
export function checkSettings(input: unknown): { errors: Issue[]; warnings: Issue[] } {
  const errors: Issue[] = [], s = input as SwitchSettings;
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { errors: [{ code: "not_a_choice", field: "settings" }], warnings: [] };
  for (const k of Object.keys(input)) if (!(k in LIMITS)) errors.push({ code: "not_a_choice", field: k });
  for (const [k, [min, max]] of Object.entries(LIMITS)) {
    const v = s[k as keyof SwitchSettings];
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (WHOLE.has(k) && !Number.isInteger(v))) errors.push({ code: "out_of_range", field: k });
  }
  if (errors.length) return { errors, warnings: [] };
  // Left and right are the right answer equally often, which needs numbers that can be shared out.
  if (s.one_n % 2) errors.push({ code: "not_even", field: "one_n" });
  if (s.mixed_n % 4) errors.push({ code: "not_by_four", field: "mixed_n" });
  const over = gameFacts(s).total_s - MAX_GAME_S;
  if (over > 0) errors.push({ code: "game_too_long", field: "game", n: Math.ceil(over) });
  return { errors, warnings: [] };
}

/** The settings of a game. Anything that doesn't pass the check falls back to the starting values as a whole. */
export function switchSettings(input: unknown): SwitchSettings {
  return input !== undefined && checkSettings(input).errors.length === 0 ? (input as SwitchSettings) : DEFAULT_SETTINGS;
}
