/**
 * The numbers of Rock or Rocket that the clinical lead can change on the Clinical Rules page (ADR 0050), with the
 * starting values from the approved plan. Pure and free of the renderer: the API checks a draft with it, the page
 * shows its messages, and the game reads its settings through `rockSettings`.
 */
export interface RockSettings {
  /** Average time from one object to the next, in seconds. */
  every_s: number;
  /** How long each object stays on the screen, in seconds. */
  shown_s: number;
  /** Rocks and rockets in each quarter of the screen, in every block. */
  rocks_q: number;
  rockets_q: number;
  /** The most rockets that follow each other without a rock between them; 1 = always one at a time (ADR 0059). */
  rockets_row: number;
  blocks: number;
  /** What it takes to pass the practice. */
  pass_rocks: number;
  pass_rockets: number;
  /** With fewer objects that can be judged, the result is not shown. */
  least_rocks: number;
  least_rockets: number;
}

export const DEFAULT_SETTINGS: RockSettings = { every_s: 1.25, shown_s: 0.9, rocks_q: 9, rockets_q: 2, rockets_row: 1, blocks: 4, pass_rocks: 10, pass_rockets: 2, least_rocks: 40, least_rockets: 24 };
/** The second mix of the plan, at the same pace: more rockets, a smaller surprise. */
export const MIX_B: Pick<RockSettings, "rocks_q" | "rockets_q"> = { rocks_q: 8, rockets_q: 3 };

/** Lowest and highest accepted value, and the step the page moves in. */
export const LIMITS = {
  every_s: [1, 2, 0.05],
  shown_s: [0.3, 1.8, 0.05],
  rocks_q: [1, 20, 1],
  rockets_q: [1, 10, 1],
  rockets_row: [1, 4, 1],
  blocks: [2, 4, 1],
  pass_rocks: [0, 13, 1],
  pass_rockets: [0, 3, 1],
  least_rocks: [40, 320, 1],
  least_rockets: [24, 160, 1],
} as const satisfies Record<keyof RockSettings, readonly [number, number, number]>;
const WHOLE: ReadonlySet<string> = new Set(["rocks_q", "rockets_q", "rockets_row", "blocks", "pass_rocks", "pass_rockets", "least_rocks", "least_rockets"]);

/** The time from one object to the next is the average, or this much shorter or longer. */
export const EVERY_SPREAD_S = 0.15;
export const MAX_GAME_S = 240;
/** Before the first object of the warm-up, and after the last object that counts. */
export const LEAD_S = 2;
export const WARM_UP_N = 8;

export type ProblemCode = "out_of_range" | "not_a_choice" | "shown_too_long" | "game_too_long" | "too_few_rocks" | "too_few_rockets" | "row_too_short" | "least_above_rocks" | "least_above_rockets";
export interface Issue {
  code: ProblemCode;
  field: string;
  n?: number;
}

export interface GameFacts {
  rocks: number;
  rockets: number;
  objects: number;
  /** Share of rockets, 0 to 1. */
  rocket_share: number;
  warm_up_s: number;
  block_s: number;
  total_s: number;
}
export function gameFacts(s: RockSettings): GameFacts {
  const rocks = 4 * s.rocks_q * s.blocks, rockets = 4 * s.rockets_q * s.blocks, objects = rocks + rockets;
  const round = (x: number) => Math.round(x * 1000) / 1000;
  const warm_up_s = round(LEAD_S + WARM_UP_N * s.every_s), block_s = round(4 * (s.rocks_q + s.rockets_q) * s.every_s);
  return { rocks, rockets, objects, rocket_share: rockets / objects, warm_up_s, block_s, total_s: round(warm_up_s + s.blocks * block_s) };
}

/** Settings saved before `rockets_row` existed don't have it. They mean one rocket at a time. */
const filled = (input: object) => ({ rockets_row: 1, ...input }) as RockSettings;

/** Rockets in one block come alone or in rows: the longest allowed, one shorter and so on down to one, then again. */
export function rowsInBlock(s: Pick<RockSettings, "rockets_q" | "rockets_row">): number[] {
  const out: number[] = [];
  for (let left = 4 * s.rockets_q, next = s.rockets_row; left > 0; next = next > 1 ? next - 1 : s.rockets_row) {
    out.push(Math.min(next, left));
    left -= out.at(-1)!;
  }
  return out;
}

/**
 * The rows of every block, in no order yet. Over the whole game each length from one up to the longest comes about
 * equally often (ADR 0069). Where the rocks are too few for that many rows, every block gets the plain division above.
 */
export function rowsOfGame(s: Pick<RockSettings, "rocks_q" | "rockets_q" | "rockets_row" | "blocks">): number[][] {
  const times = Array<number>(s.rockets_row).fill(0);
  const blocks = Array.from({ length: s.blocks }, () => {
    const out: number[] = [];
    for (let left = 4 * s.rockets_q; left > 0; left -= out.at(-1)!) {
      // The length that came least often until now; of two, the longer.
      let n = Math.min(s.rockets_row, left);
      for (let k = n - 1; k > 0; k--) if (times[k - 1]! < times[n - 1]!) n = k;
      times[n - 1]! += 1;
      out.push(n);
    }
    return out;
  });
  return blocks.every((rows) => rows.length <= 4 * s.rocks_q) ? blocks : blocks.map(() => rowsInBlock(s));
}

/** Why settings can't be used. */
export function checkSettings(input: unknown): { errors: Issue[]; warnings: Issue[] } {
  const errors: Issue[] = [];
  const bad = (code: ProblemCode, field: string, n?: number) => errors.push(n === undefined ? { code, field } : { code, field, n });
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { errors: [{ code: "not_a_choice", field: "settings" }], warnings: [] };
  const s = filled(input);
  for (const k of Object.keys(input)) if (!(k in LIMITS)) bad("not_a_choice", k);
  for (const [k, [min, max]] of Object.entries(LIMITS)) {
    const v = s[k as keyof RockSettings];
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (WHOLE.has(k) && !Number.isInteger(v))) bad("out_of_range", k);
  }
  if (errors.length) return { errors, warnings: [] }; // the checks below compare values that must be sound first
  const f = gameFacts(s);
  if (s.shown_s >= s.every_s - EVERY_SPREAD_S - 1e-9) bad("shown_too_long", "shown_s", Math.round((s.every_s - EVERY_SPREAD_S) * 100) / 100);
  if (f.total_s > MAX_GAME_S) bad("game_too_long", "game", Math.ceil(f.total_s - MAX_GAME_S));
  if (f.rocks < LIMITS.least_rocks[0]) bad("too_few_rocks", "rocks_q", f.rocks);
  else if (f.rocks < s.least_rocks) bad("least_above_rocks", "least_rocks", f.rocks);
  if (f.rockets < LIMITS.least_rockets[0]) bad("too_few_rockets", "rockets_q", f.rockets);
  else if (f.rockets < s.least_rockets) bad("least_above_rockets", "least_rockets", f.rockets);
  // Without a rock for every row, more rockets than allowed would follow each other.
  if (!errors.length && "rockets_row" in input && rowsInBlock(s).length > 4 * s.rocks_q) bad("row_too_short", "rockets_row");
  return { errors, warnings: [] };
}

/** The settings of a game. Anything that doesn't pass the check falls back to the starting values as a whole. */
export function rockSettings(input: unknown): RockSettings {
  return input !== undefined && checkSettings(input).errors.length === 0 ? filled(input as object) : DEFAULT_SETTINGS;
}
