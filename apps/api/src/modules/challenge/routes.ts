/**
 * Challenge Games (ADR 0047; migration 0077), under /v1/admin/challenge: the clinical rules and who approves them,
 * and the platform admins' own runs with invented patients. Clinics cannot reach any of it yet, and nothing here is
 * charged: a charge needs a set that belongs to a clinic, which the database does not let the application write.
 */
import { Hono, type Context } from "hono";
import type pg from "pg";
import { z } from "zod";
import { CHALLENGE_GAMES, STARTING_RULES, SUBJECTS, checkRules, gamesOf, isSubject, onlyGame, type PlayedRules, type SetRules, type Subject } from "@emb/challenge";
import { withUser, type Env } from "../../context.ts";
import { parseBody } from "../../validate.ts";

type C = Context<Env>;
const uuid = z.string().uuid();
const uuidv7 = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, "invalid_uuidv7");
const json = z.record(z.string(), z.unknown());
const sized = (kb: number) => json.refine((v) => JSON.stringify(v).length <= kb * 1024, "too_large");
/** The eye figures: numbers, short codes and lists of them. Anything long, such as a picture, is refused. */
const eyeFigures = sized(48).refine((v) => !hasLongText(v), "invalid_eye");
function hasLongText(v: unknown): boolean {
  if (typeof v === "string") return v.length > 60;
  if (Array.isArray(v)) return v.some(hasLongText);
  return typeof v === "object" && v !== null && Object.values(v).some(hasLongText);
}

const draftBody = z.object({ body: json }).strict();
const approveBody = z.object({ why: z.string().trim().min(1).max(1000), draft_updated_at: z.string().max(40) }).strict();
const leadBody = z.object({ user_id: uuid }).strict();
const newSet = z.object({ id: uuidv7, demo_patient: z.number().int().min(1).max(6), use_draft: z.boolean().default(false), only_game: z.enum(CHALLENGE_GAMES).optional() }).strict();
const newResult = z
  .object({
    session_id: uuidv7,
    set_id: uuidv7,
    game_id: z.enum(CHALLENGE_GAMES),
    game_version: z.string().min(1).max(40),
    status: z.enum(["completed", "aborted"]),
    metrics: sized(900),
    eye: eyeFigures.nullish(),
  })
  .strict();

interface DraftRow { subject: string; body: Record<string, unknown>; updated_at: string; updated_by_name: string }
interface VersionRow { subject: string; version: number; body: Record<string, unknown>; why: string; approved_at: string; approved_by_name: string }
const DRAFTS = `SELECT d.subject, d.body, d.updated_at::text AS updated_at, u.full_name AS updated_by_name FROM app.clinical_rule_draft d JOIN app.app_user u ON u.id = d.updated_by`;
const VERSIONS = `SELECT v.subject, v.version, v.body, v.why, v.approved_at, u.full_name AS approved_by_name FROM app.clinical_rule_version v JOIN app.app_user u ON u.id = v.approved_by`;
const SETS = `SELECT s.id, s.demo_patient, s.started_by = app.current_user_id() AS mine, u.full_name AS started_by_name, s.started_at, s.finished_at, s.games, s.rules, s.is_draft, s.price_cents
                FROM app.challenge_set s JOIN app.app_user u ON u.id = s.started_by`;

export function challengeRoutes(pool: pg.Pool) {
  const r = new Hono<Env>();
  const run = <T>(c: C, fn: (db: pg.PoolClient) => Promise<T>) => withUser(pool, c.get("user").id, c.get("requestId"), fn);

  r.use("*", async (c, next) => {
    const ok = await run(c, async (db) => (await db.query<{ a: boolean }>(`SELECT app.is_platform_admin() AS a`)).rows[0]!.a);
    if (!ok) return c.json({ error: "forbidden" }, 403);
    await next();
  });

  /** The newest approved version of each rule, or its starting value, marked as not approved. */
  async function currentRules(db: pg.PoolClient) {
    const { rows } = await db.query<VersionRow>(`SELECT DISTINCT ON (x.subject) x.* FROM (${VERSIONS}) x ORDER BY x.subject, x.version DESC`);
    return Object.fromEntries(
      SUBJECTS.map((s) => {
        const v = rows.find((x) => x.subject === s);
        // An approved version that a later release can no longer read is not played: the starting value is, unapproved.
        return [s, v && checkRules(s, v.body).errors.length === 0 ? { body: v.body, version: v.version, why: v.why, approved_at: v.approved_at, approved_by: v.approved_by_name } : { body: STARTING_RULES[s] as unknown as Record<string, unknown>, version: null }];
      }),
    ) as Record<Subject, { body: Record<string, unknown>; version: number | null }>;
  }

  // ── The clinical rules ───────────────────────────────────────────────
  r.get("/rules", async (c) =>
    c.json(
      await run(c, async (db) => {
        const current = await currentRules(db);
        const drafts = (await db.query<DraftRow>(DRAFTS)).rows;
        const lead = (await db.query(`SELECT l.user_id, u.full_name AS name, l.appointed_at FROM app.clinical_lead l JOIN app.app_user u ON u.id = l.user_id`)).rows[0] ?? null;
        const can_approve = (await db.query<{ ok: boolean }>(`SELECT app.is_clinical_lead() AS ok`)).rows[0]!.ok;
        const admins = (
          await db.query<{ id: string; name: string; me: boolean }>(
            `SELECT DISTINCT u.id, u.full_name AS name, u.id = app.current_user_id() AS me FROM app.membership m JOIN app.app_user u ON u.id = m.user_id
              WHERE m.role = 'platform_admin' AND m.status = 'active' AND u.status = 'active' AND u.kind = 'staff' ORDER BY u.full_name`,
          )
        ).rows;
        const price_cents = (await db.query<{ p: number }>(`SELECT challenge_price_cents AS p FROM app.billing_settings`)).rows[0]!.p;
        return {
          subjects: SUBJECTS.map((subject) => {
            const d = drafts.find((x) => x.subject === subject);
            return { subject, current: current[subject], draft: d ? { body: d.body, updated_at: d.updated_at, updated_by: d.updated_by_name } : null };
          }),
          lead,
          can_approve,
          admins,
          price_cents,
        };
      }),
    ),
  );

  r.get("/rules/history", async (c) =>
    c.json({ versions: (await run(c, (db) => db.query<VersionRow>(`${VERSIONS} ORDER BY v.approved_at DESC, v.version DESC LIMIT 200`))).rows.map((v) => ({ subject: v.subject, version: v.version, body: v.body, why: v.why, approved_at: v.approved_at, approved_by: v.approved_by_name })) }),
  );

  r.put("/rules/:subject", async (c) => {
    const subject = c.req.param("subject");
    if (!isSubject(subject)) return c.json({ error: "not_found" }, 404);
    const parsed = await parseBody(c, draftBody);
    if (!parsed.ok) return parsed.response;
    const check = checkRules(subject, parsed.data.body);
    if (check.errors.length) return c.json({ error: "invalid_rules", problems: check.errors }, 400);
    const updated_at = await run(c, async (db) => {
      const { rows } = await db.query<{ updated_at: string }>(
        `INSERT INTO app.clinical_rule_draft (subject, body, updated_by) VALUES ($1, $2::jsonb, app.current_user_id())
         ON CONFLICT (subject) DO UPDATE SET body = EXCLUDED.body, updated_by = EXCLUDED.updated_by, updated_at = now() RETURNING updated_at::text AS updated_at`,
        [subject, JSON.stringify(parsed.data.body)],
      );
      await db.query(`SELECT app.record_audit('update', 'clinical_rule_draft', NULL)`);
      return rows[0]!.updated_at;
    });
    return c.json({ updated_at });
  });

  r.delete("/rules/:subject", async (c) => {
    const subject = c.req.param("subject");
    if (!isSubject(subject)) return c.json({ error: "not_found" }, 404);
    await run(c, async (db) => {
      const gone = await db.query(`DELETE FROM app.clinical_rule_draft WHERE subject = $1`, [subject]);
      if (gone.rowCount) await db.query(`SELECT app.record_audit('delete', 'clinical_rule_draft', NULL)`);
    });
    return c.json({ ok: true });
  });

  r.post("/rules/:subject/approve", async (c) => {
    const subject = c.req.param("subject");
    if (!isSubject(subject)) return c.json({ error: "not_found" }, 404);
    const parsed = await parseBody(c, approveBody);
    if (!parsed.ok) return parsed.response;
    const result = await run(c, async (db) => {
      if (!(await db.query<{ ok: boolean }>(`SELECT app.is_clinical_lead() AS ok`)).rows[0]!.ok) return { error: "not_the_approver" as const, status: 403 as const };
      const draft = (await db.query<DraftRow>(`${DRAFTS} WHERE d.subject = $1 FOR UPDATE OF d`, [subject])).rows[0];
      if (!draft) return { error: "no_draft" as const, status: 409 as const };
      // Exactly what the approver was looking at: a draft someone saved in the meantime has to be read first.
      if (draft.updated_at !== parsed.data.draft_updated_at) return { error: "draft_changed" as const, status: 409 as const };
      if (checkRules(subject, draft.body).errors.length) return { error: "invalid_rules" as const, status: 409 as const };
      const { rows } = await db.query<{ version: number }>(
        `INSERT INTO app.clinical_rule_version (subject, version, body, why, approved_by)
         SELECT $1, COALESCE(max(version), 0) + 1, $2::jsonb, $3, app.current_user_id() FROM app.clinical_rule_version WHERE subject = $1 RETURNING version`,
        [subject, JSON.stringify(draft.body), parsed.data.why],
      );
      await db.query(`DELETE FROM app.clinical_rule_draft WHERE subject = $1`, [subject]);
      return { version: rows[0]!.version };
    });
    if ("error" in result) return c.json({ error: result.error }, result.status);
    return c.json(result, 201);
  });

  r.put("/approver", async (c) => {
    const parsed = await parseBody(c, leadBody);
    if (!parsed.ok) return parsed.response;
    try {
      const person = await run(c, async (db) => {
        // The system's own user (automatic billing) is a platform admin too, and nobody can sign in with it.
        if (!(await db.query(`SELECT 1 FROM app.app_user WHERE id = $1 AND kind = 'staff'`, [parsed.data.user_id])).rows[0]) return false;
        await db.query(`SELECT app.appoint_clinical_lead($1)`, [parsed.data.user_id]);
        return true;
      });
      return person ? c.json({ ok: true }) : c.json({ error: "not_a_platform_admin" }, 409);
    } catch (err) {
      const why = err instanceof Error ? err.message : "";
      if (why === "cannot_appoint_self" || why === "not_a_platform_admin") return c.json({ error: why }, 409);
      throw err;
    }
  });

  // ── Sets and results ─────────────────────────────────────────────────
  const withResults = async (db: pg.PoolClient, where: string, params: unknown[]) => {
    const sets = (await db.query<{ id: string }>(`${SETS} ${where}`, params)).rows;
    const results = (await db.query<{ set_id: string }>(`SELECT id, set_id, game_id, game_version, status, recorded_at, metrics - 'screen' AS metrics, eye FROM app.challenge_result WHERE set_id = ANY ($1) ORDER BY recorded_at`, [sets.map((s) => s.id)])).rows;
    return sets.map((s) => ({ ...s, results: results.filter((x) => x.set_id === s.id) }));
  };

  r.get("/sets", async (c) => c.json({ sets: await run(c, (db) => withResults(db, `ORDER BY s.started_at DESC LIMIT 100`, [])) }));

  r.get("/sets/:id", async (c) => {
    if (!uuid.safeParse(c.req.param("id")).success) return c.json({ error: "not_found" }, 404);
    const found = await run(c, async (db) => {
      const set = (await withResults(db, `WHERE s.id = $1`, [c.req.param("id")]))[0];
      if (!set) return null;
      return { set, current_results_rules: (await currentRules(db)).results.body };
    });
    return found ? c.json(found) : c.json({ error: "not_found" }, 404);
  });

  r.post("/sets", async (c) => {
    const parsed = await parseBody(c, newSet);
    if (!parsed.ok) return parsed.response;
    const { id, demo_patient, use_draft, only_game } = parsed.data;
    const set = await run(c, async (db) => {
      const rules = await currentRules(db);
      const drafts = use_draft ? (await db.query<DraftRow>(DRAFTS)).rows.filter((d) => isSubject(d.subject) && checkRules(d.subject, d.body).errors.length === 0) : [];
      for (const d of drafts) rules[d.subject as Subject] = { body: d.body, version: null };
      // One game tried alone is not the approved set, so it is kept as a trial (ADR 0057).
      if (only_game) rules.set = { body: { ...onlyGame(rules.set.body as unknown as SetRules, only_game) }, version: null };
      const games = gamesOf(rules.set.body as unknown as SetRules);
      // The rules are copied into the set: a version approved while it is being played does not reach it.
      const played: PlayedRules = Object.fromEntries((["set", ...games] as Subject[]).map((s) => [s, { version: rules[s].version, body: rules[s].body }]));
      await db.query(
        `INSERT INTO app.challenge_set (id, demo_patient, started_by, games, rules, is_draft) VALUES ($1, $2, app.current_user_id(), $3, $4::jsonb, $5) ON CONFLICT (id) DO NOTHING`,
        [id, demo_patient, games, JSON.stringify(played), drafts.length > 0 || only_game !== undefined],
      );
      return (await withResults(db, `WHERE s.id = $1`, [id]))[0] ?? null;
    });
    return set ? c.json({ set }, 201) : c.json({ error: "conflict" }, 409);
  });

  /** One finished (or stopped) game. Sending it twice stores it once; the last game of the set finishes the set. */
  r.post("/results", async (c) => {
    const parsed = await parseBody(c, newResult);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const out = await run(c, async (db) => {
      const set = (await db.query<{ mine: boolean; games: string[]; finished_at: Date | null }>(`SELECT started_by = app.current_user_id() AS mine, games, finished_at FROM app.challenge_set WHERE id = $1`, [b.set_id])).rows[0];
      if (!set?.mine || !set.games.includes(b.game_id)) return "not_found" as const;
      const known = (await db.query<{ set_id: string }>(`SELECT set_id FROM app.challenge_result WHERE id = $1`, [b.session_id])).rows[0];
      if (known) return known.set_id === b.set_id ? { duplicate: true, set_finished: set.finished_at !== null } : ("conflict" as const);
      const done = await db.query(`SELECT 1 FROM app.challenge_result WHERE set_id = $1 AND game_id = $2 AND status = 'completed'`, [b.set_id, b.game_id]);
      if (done.rowCount) return "conflict" as const;
      await db.query(
        `INSERT INTO app.challenge_result (id, set_id, game_id, game_version, status, recorded_by, metrics, eye) VALUES ($1, $2, $3, $4, $5, app.current_user_id(), $6::jsonb, $7::jsonb) ON CONFLICT (id) DO NOTHING`,
        [b.session_id, b.set_id, b.game_id, b.game_version, b.status, JSON.stringify(b.metrics), b.eye ? JSON.stringify(b.eye) : null],
      );
      const { rowCount } = await db.query(
        `UPDATE app.challenge_set s SET finished_at = now() WHERE s.id = $1 AND s.finished_at IS NULL
            AND (SELECT count(*) FROM app.challenge_result x WHERE x.set_id = s.id AND x.status = 'completed') = cardinality(s.games)`,
        [b.set_id],
      );
      return { duplicate: false, set_finished: rowCount === 1 };
    });
    if (out === "not_found") return c.json({ error: "not_found" }, 404);
    if (out === "conflict") return c.json({ error: "conflict" }, 409);
    return c.json(out, out.duplicate ? 200 : 201);
  });

  return r;
}
