/** Challenge Games in the demo (ADR 0047): the same rules and checks as the API, kept in memory until the page reloads. */
import { CHALLENGE_GAMES, STARTING_RULES, SUBJECTS, checkRules, gamesOf, isSubject, onlyGame, type ChallengeGameId, type PlayedRules, type SetRules, type Subject } from "@emb/challenge";
import type { ChallengeSet, ClinicalRules, NewResult, RuleVersion } from "../api/challenge.ts";

const ME = "Yael Bar", LEAD = "Omri Lead";
const drafts = new Map<Subject, { body: Record<string, unknown>; updated_at: string; updated_by: string }>();
const versions: RuleVersion[] = [];
const sets: ChallengeSet[] = [];
let lead: ClinicalRules["lead"] = null;

const current = (s: Subject) => {
  const v = versions.filter((x) => x.subject === s).at(-1);
  return v ? { body: v.body, version: v.version, why: v.why, approved_at: v.approved_at, approved_by: v.approved_by } : { body: STARTING_RULES[s] as unknown as Record<string, unknown>, version: null };
};

/** Answers a /v1/admin/challenge request, or null when it is not one it knows. */
export function challengeDemo(method: string, path: string, body: unknown): { status: number; body: unknown } | null {
  const rest = path.slice("/v1/admin/challenge".length), ok = (b: unknown, status = 200) => ({ status, body: b }), now = new Date().toISOString();
  if (rest === "/rules" && method === "GET")
    return ok({
      subjects: SUBJECTS.map((subject) => ({ subject, current: current(subject), draft: drafts.get(subject) ?? null })),
      lead, can_approve: false, admins: [{ id: "a-me", name: ME, me: true }, { id: "a-lead", name: LEAD, me: false }], price_cents: 200,
    } satisfies ClinicalRules);
  if (rest === "/rules/history") return ok({ versions: [...versions].reverse() });
  if (rest === "/approver" && method === "PUT") {
    lead = { user_id: "a-lead", name: LEAD, appointed_at: now };
    return ok({ ok: true });
  }
  const subject = rest.match(/^\/rules\/([^/]+)$/)?.[1];
  if (subject && isSubject(subject)) {
    if (method === "DELETE") return drafts.delete(subject), ok({ ok: true });
    const rules = (body as { body: Record<string, unknown> }).body, { errors } = checkRules(subject, rules);
    if (errors.length) return ok({ error: "invalid_rules", problems: errors }, 400);
    drafts.set(subject, { body: rules, updated_at: now, updated_by: ME });
    return ok({ updated_at: now });
  }
  if (rest.endsWith("/approve")) return ok({ error: "not_the_approver" }, 403);
  if (rest === "/sets" && method === "GET") return ok({ sets: [...sets].reverse() });
  if (rest === "/sets") {
    const b = body as { id: string; demo_patient: number; use_draft: boolean; only_game?: ChallengeGameId };
    const saved = (s: Subject) => (b.use_draft && drafts.has(s) ? { version: null, body: drafts.get(s)!.body } : { version: current(s).version, body: current(s).body });
    const rule = (s: Subject) => (s === "set" && b.only_game ? { version: null, body: { ...onlyGame(saved(s).body as unknown as SetRules, b.only_game) } } : saved(s));
    const games = gamesOf(rule("set").body as unknown as SetRules);
    const set: ChallengeSet = {
      id: b.id, demo_patient: b.demo_patient, mine: true, started_by_name: ME, started_at: now, finished_at: null, games,
      rules: Object.fromEntries((["set", ...games] as Subject[]).map((s) => [s, rule(s)])) satisfies PlayedRules, is_draft: b.only_game !== undefined || (b.use_draft && drafts.size > 0), price_cents: 200 * games.length, results: [],
    };
    sets.push(set);
    return ok({ set }, 201);
  }
  const set = sets.find((s) => rest === `/sets/${s.id}` || (rest === "/results" && s.id === (body as NewResult).set_id));
  if (!set) return ok({ error: "not_found" }, 404);
  if (rest !== "/results") return ok({ set, current_results_rules: current("results").body });
  const r = body as NewResult;
  if (!set.results.some((x) => x.id === r.session_id)) set.results.push({ id: r.session_id, game_id: r.game_id, game_version: r.game_version, status: r.status, recorded_at: now, metrics: r.metrics, eye: r.eye });
  if (CHALLENGE_GAMES.filter((g) => set.games.includes(g)).every((g) => set.results.some((x) => x.game_id === g && x.status === "completed"))) set.finished_at ??= now;
  return ok({ duplicate: false, set_finished: set.finished_at !== null }, 201);
}
