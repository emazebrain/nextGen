/**
 * Challenge Games (ADR 0047): which games exist, the clinical rules the clinical lead approves, their starting
 * values, and the check a draft has to pass. Pure. The API checks with it and the settings page shows its messages.
 *
 * Rules are kept by subject: "set" (which games, in what order, when to warn about a repeat), "results" (what the
 * results screen shows first), and one subject per game with that game's own settings.
 */
import { DEFAULT_SETTINGS, checkSettings } from "@emb/game-rider-on-a-storm/settings";

export const CHALLENGE_GAMES = ["rider-on-a-storm"] as const;
export type ChallengeGameId = (typeof CHALLENGE_GAMES)[number];
export const isChallengeGame = (id: string): id is ChallengeGameId => (CHALLENGE_GAMES as readonly string[]).includes(id);

export const SUBJECTS = ["set", "results", ...CHALLENGE_GAMES] as const;
export type Subject = (typeof SUBJECTS)[number];
export const isSubject = (s: string): s is Subject => (SUBJECTS as readonly string[]).includes(s);

/** The clinical rules of the set as a whole. */
export interface SetRules {
  /** Every game there is, in playing order; only the included ones are played. */
  games: Array<{ id: ChallengeGameId; included: boolean }>;
  /** Repeating the set sooner than this many months after the last one gives a warning; 0 = never. */
  repeat_warning_months: number;
}

/** Parts of the results screen. The rest stays one step away, under "All measures". */
export const MEASURES = ["line", "reaction", "obstacles", "counting", "tokens", "sides", "load", "sprints", "object_kinds", "first_last", "speed", "eyes"] as const;
export type Measure = (typeof MEASURES)[number];
export interface ResultRules {
  first: Measure[];
}

export const STARTING_RULES = {
  set: { games: CHALLENGE_GAMES.map((id) => ({ id, included: true })), repeat_warning_months: 3 } satisfies SetRules,
  results: { first: ["line", "reaction", "obstacles", "counting", "tokens", "sides", "load", "sprints"] } satisfies ResultRules,
  "rider-on-a-storm": DEFAULT_SETTINGS,
} as const;

export interface RuleIssue {
  code: string;
  field: string;
  sprint?: number;
  n?: number;
}
export interface RuleCheck {
  errors: RuleIssue[];
  warnings: RuleIssue[];
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const onlyKeys = (x: Record<string, unknown>, keys: string[]) => Object.keys(x).every((k) => keys.includes(k));

/** Why a draft can't be saved, and what is worth a second look. */
export function checkRules(subject: Subject, body: unknown): RuleCheck {
  const fail = (code: string, field: string): RuleCheck => ({ errors: [{ code, field }], warnings: [] });
  if (!isObject(body)) return fail("not_a_choice", subject);
  if (subject === "set") {
    if (!onlyKeys(body, ["games", "repeat_warning_months"])) return fail("not_a_choice", "set");
    const { games, repeat_warning_months: months } = body as unknown as SetRules;
    if (!Array.isArray(games) || games.length !== CHALLENGE_GAMES.length || new Set(games.map((g) => g?.id)).size !== games.length || !games.every((g) => isObject(g) && onlyKeys(g, ["id", "included"]) && isChallengeGame(String(g.id)) && typeof g.included === "boolean")) return fail("not_a_choice", "games");
    if (!games.some((g) => g.included)) return fail("no_games", "games");
    if (!Number.isInteger(months) || months < 0 || months > 24) return fail("out_of_range", "repeat_warning_months");
    return { errors: [], warnings: [] };
  }
  if (subject === "results") {
    if (!onlyKeys(body, ["first"])) return fail("not_a_choice", "results");
    const { first } = body as unknown as ResultRules;
    if (!Array.isArray(first) || new Set(first).size !== first.length || !first.every((m) => (MEASURES as readonly string[]).includes(m))) return fail("not_a_choice", "first");
    if (!first.length) return fail("no_measures", "first");
    return { errors: [], warnings: [] };
  }
  return checkSettings(body);
}

/** What a set was played with, kept with the set: each rule and its approved version (null = not approved yet). */
export type PlayedRules = Record<string, { version: number | null; body: Record<string, unknown> }>;

export const gamesOf = (set: SetRules): ChallengeGameId[] => set.games.filter((g) => g.included).map((g) => g.id);

/** Two results of one game are compared only when they were played with the same settings. */
export function sameSettings(a: PlayedRules, b: PlayedRules, game: string): boolean {
  return a[game] !== undefined && b[game] !== undefined && canonical(a[game].body) === canonical(b[game].body);
}
/** Text that does not depend on the order of the keys (the database does not keep it). */
export function canonical(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canonical).join(",")}]`;
  if (isObject(x)) return `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canonical(x[k])}`).join(",")}}`;
  return JSON.stringify(x);
}
