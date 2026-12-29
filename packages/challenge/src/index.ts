/**
 * Challenge Games (ADR 0047): which games exist, the clinical rules the clinical lead approves, their starting
 * values, and the check a draft has to pass. Pure. The API checks with it and the settings page shows its messages.
 *
 * Rules are kept by subject: "set" (which games, in what order, when to warn about a repeat), "results" (what the
 * results screen shows first), and one subject per game with that game's own settings.
 */
import { DEFAULT_SETTINGS as RIDER, checkSettings as checkRider } from "@emb/game-rider-on-a-storm/settings";
import { DEFAULT_SETTINGS as ROCK, checkSettings as checkRock } from "@emb/game-rock-or-rocket/settings";
import { DEFAULT_SETTINGS as SIGNAL, checkSettings as checkSignal } from "@emb/game-signal-keeper/settings";
import { DEFAULT_SETTINGS as SWITCH, checkSettings as checkSwitch } from "@emb/game-switch-station/settings";
import { BEFORE as CROWDED_BEFORE, DEFAULT_SETTINGS as CROWDED, checkSettings as checkCrowded } from "@emb/game-crowded-sky/settings";
import { DEFAULT_SETTINGS as ONTIME, checkSettings as checkOnTime } from "@emb/game-right-on-time/settings";
import { DEFAULT_SETTINGS as STAR, checkSettings as checkStar } from "@emb/game-star-route/settings";

export const CHALLENGE_GAMES = ["rider-on-a-storm", "rock-or-rocket", "signal-keeper", "switch-station", "crowded-sky", "right-on-time", "star-route"] as const;
export type ChallengeGameId = (typeof CHALLENGE_GAMES)[number];
export const isChallengeGame = (id: string): id is ChallengeGameId => (CHALLENGE_GAMES as readonly string[]).includes(id);

export const SUBJECTS = ["set", "results", ...CHALLENGE_GAMES] as const;
export type Subject = (typeof SUBJECTS)[number];
export const isSubject = (s: string): s is Subject => (SUBJECTS as readonly string[]).includes(s);

/** The clinical rules of the set as a whole. */
export interface SetRules {
  /** The games in playing order; only the included ones are played. A game that is missing here is not in the set. */
  games: Array<{ id: ChallengeGameId; included: boolean }>;
  /** Repeating the set sooner than this many months after the last one gives a warning; 0 = never. */
  repeat_warning_months: number;
}

/** Parts of Rider on a Storm's results. The rest stays one step away, under "All measures". */
export const MEASURES = ["line", "reaction", "obstacles", "counting", "tokens", "sides", "load", "sprints", "object_kinds", "first_last", "speed", "eyes"] as const;
export type Measure = (typeof MEASURES)[number];
export interface ResultRules {
  first: Measure[];
}

export const STARTING_RULES = {
  set: { games: CHALLENGE_GAMES.map((id) => ({ id, included: id === "rider-on-a-storm" })), repeat_warning_months: 3 } satisfies SetRules,
  results: { first: ["line", "reaction", "obstacles", "counting", "tokens", "sides", "load", "sprints"] } satisfies ResultRules,
  "rider-on-a-storm": RIDER,
  "rock-or-rocket": ROCK,
  "signal-keeper": SIGNAL,
  "switch-station": SWITCH,
  "crowded-sky": CROWDED,
  "right-on-time": ONTIME,
  "star-route": STAR,
} as const;

/** Each game checks its own settings. */
const GAME_CHECKS: Record<ChallengeGameId, (body: unknown) => RuleCheck> = { "rider-on-a-storm": checkRider, "rock-or-rocket": checkRock, "signal-keeper": checkSignal, "switch-station": checkSwitch, "crowded-sky": checkCrowded, "right-on-time": checkOnTime, "star-route": checkStar };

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
    if (!Array.isArray(games) || new Set(games.map((g) => g?.id)).size !== games.length || !games.every((g) => isObject(g) && onlyKeys(g, ["id", "included"]) && isChallengeGame(String(g.id)) && typeof g.included === "boolean")) return fail("not_a_choice", "games");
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
  return GAME_CHECKS[subject](body);
}

/** What a set was played with, kept with the set: each rule and its approved version (null = not approved yet). */
export type PlayedRules = Record<string, { version: number | null; body: Record<string, unknown> }>;

/** The same list with every newer game added at the end, not included: approved rules stay as they were approved. */
export function withAllGames(set: SetRules): SetRules {
  return { ...set, games: [...set.games, ...CHALLENGE_GAMES.filter((id) => !set.games.some((g) => g.id === id)).map((id) => ({ id, included: false }))] };
}

export const gamesOf = (set: SetRules): ChallengeGameId[] => set.games.filter((g) => g.included).map((g) => g.id);

/** The same list with one game in it, to try that game alone (ADR 0057). */
export function onlyGame(set: SetRules, id: ChallengeGameId): SetRules {
  const all = withAllGames(set);
  return { ...all, games: all.games.map((g) => ({ ...g, included: g.id === id })) };
}

/** Two results of one game are compared only when they were played with the same settings. */
export function sameSettings(a: PlayedRules, b: PlayedRules, game: string): boolean {
  return a[game] !== undefined && b[game] !== undefined && canonical(sinceThen(game, a[game].body)) === canonical(sinceThen(game, b[game].body));
}
/**
 * Settings from before a number existed, with what they mean now. Rock or Rocket was played one rocket at a time
 * (ADR 0059), except that with fewer than two rocks to a rocket they could already follow each other: those games stay
 * apart. Crowded Sky had round and star only, and no sign for dots (ADR 0060, 0061).
 */
function sinceThen(game: string, body: Record<string, unknown>): Record<string, unknown> {
  if (game === "rock-or-rocket" && Number(body.rocks_q) >= 2 * Number(body.rockets_q)) return { rockets_row: 1, ...body };
  return game === "crowded-sky" ? { ...CROWDED_BEFORE, ...body } : body;
}
/** Text that does not depend on the order of the keys (the database does not keep it). */
export function canonical(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canonical).join(",")}]`;
  if (isObject(x)) return `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canonical(x[k])}`).join(",")}}`;
  return JSON.stringify(x);
}
