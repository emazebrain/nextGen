/**
 * The numbers of Right on Time that the clinical lead can change on the Clinical Rules page (ADR 0054), with the
 * starting values from the approved plan. Pure: the API checks a draft with it, the page shows its messages, and the
 * game reads its settings through `onTimeSettings`.
 */
export interface OnTimeSettings {
  /** How long the player follows the line, and how long one slow swing from side to side and back takes, in seconds. */
  line_s: number;
  swing_s: number;
  gates_n: number;
  /** Time from one gate to the next, in seconds. */
  every_s: number;
  /** How many of 100 gates close. */
  closed_pct: number;
  /** A gate opens or closes this long before the ship arrives, in seconds. */
  tell_s: number;
  /** The practice has 7 open and 3 closed gates; this many have to be caught and left alone. */
  pass_open: number;
  pass_closed: number;
}

export const DEFAULT_SETTINGS: OnTimeSettings = { line_s: 45, swing_s: 9, gates_n: 120, every_s: 1.5, closed_pct: 25, tell_s: 0.7, pass_open: 5, pass_closed: 2 };

/** Lowest and highest accepted value, and the step the page moves in. */
export const LIMITS = {
  line_s: [30, 60, 5],
  swing_s: [6, 14, 1],
  gates_n: [80, 160, 4],
  every_s: [1.3, 2.5, 0.1],
  closed_pct: [15, 35, 5],
  tell_s: [0.5, 1, 0.05],
  pass_open: [0, 7, 1],
  pass_closed: [0, 3, 1],
} as const satisfies Record<keyof OnTimeSettings, readonly [number, number, number]>;

export const MAX_GAME_S = 240;
export const START_S = 5;
export const RULE_S = 5;
export const ENDING_S = 5;
/** A press this long after the ship arrived is still an answer to the gate; later ones are not. */
export const LATE_S = 0.4;
/** The time for that must be over before the next gate changes. */
export const LEAST_REST_S = 0.4;
export const PRACTICE = { line_s: 10, open: 7, closed: 3 };

export type ProblemCode = "out_of_range" | "not_a_choice" | "not_by_four" | "too_close" | "game_too_long";
export interface Issue {
  code: ProblemCode;
  field: string;
  n?: number;
}

export interface GameFacts {
  total_s: number;
  gates_s: number;
  closed: number;
  open: number;
}
export function gameFacts(s: OnTimeSettings): GameFacts {
  const round = (x: number) => Math.round(x * 1000) / 1000, gates_s = round(s.gates_n * s.every_s), closed = 2 * Math.round((s.gates_n * s.closed_pct) / 200);
  return { gates_s, total_s: round(START_S + s.line_s + RULE_S + gates_s + ENDING_S), closed, open: s.gates_n - closed };
}

/** Why settings can't be used. */
export function checkSettings(input: unknown): { errors: Issue[]; warnings: Issue[] } {
  const errors: Issue[] = [], s = input as OnTimeSettings;
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { errors: [{ code: "not_a_choice", field: "settings" }], warnings: [] };
  for (const k of Object.keys(input)) if (!(k in LIMITS)) errors.push({ code: "not_a_choice", field: k });
  for (const [k, [min, max, step]] of Object.entries(LIMITS)) {
    const v = s[k as keyof OnTimeSettings];
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (step >= 1 && !Number.isInteger(v))) errors.push({ code: "out_of_range", field: k });
  }
  if (errors.length) return { errors, warnings: [] };
  if (s.gates_n % 4) errors.push({ code: "not_by_four", field: "gates_n" });
  if (s.every_s - s.tell_s < LEAST_REST_S - 1e-9) errors.push({ code: "too_close", field: "tell_s" });
  const over = gameFacts(s).total_s - MAX_GAME_S;
  if (over > 0) errors.push({ code: "game_too_long", field: "game", n: Math.ceil(over) });
  return { errors, warnings: [] };
}

/** The settings of a game. Anything that doesn't pass the check falls back to the starting values as a whole. */
export function onTimeSettings(input: unknown): OnTimeSettings {
  return input !== undefined && checkSettings(input).errors.length === 0 ? (input as OnTimeSettings) : DEFAULT_SETTINGS;
}
