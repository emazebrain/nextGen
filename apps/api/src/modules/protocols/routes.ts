/**
 * Protocol templates, assignments and Today (design doc §5.4–5.5, §4.1).
 * Templates: platform library + clinic templates (private or shared).
 * Assigning copies the steps onto the patient and lays out the schedule.
 */
import { emailChange, rebuildUnstarted, reviewEmail, sendNote, tellAdmins, templateImpact, type Recorded } from "./changes.ts";
import type { Mailer } from "../../email.ts";
import { Hono, type Context } from "hono";
import type pg from "pg";
import {
  isGameStep,
  isOpkStep,
  isVideoStep,
  assignInput,
  scheduleDates,
  templateInput,
  type AssignmentView,
  type RunningAssignments,
  type GameStepInput,
  type StepItem,
  type StepInput,
  type TemplateDetail,
  type TemplateSummary,
  type TodayItem,
} from "../../../../../packages/contracts/src/index.ts";
import { gameRegionError, sideOf } from "../../../../../packages/contracts/src/index.ts";
import { withUser, type Env } from "../../context.ts";
import { loadRegionCatalog } from "../../regions.ts";
import { checkStepAgainstGame } from "../../games.ts";
import { uuidv7 } from "../../ids.ts";
import { objectAllowed, opkSettingFor } from "@emb/opk";
import { parseBody } from "../../validate.ts";
import { UUID } from "../patients/routes.ts";
import { pick } from "../videos/routes.ts";
import { timerPositionFor, timerShown } from "@emb/session-rules";
import { therapistsOf } from "../patients/therapists.ts";

const STEP_COLUMNS = `game_id, session_mode, duration_s, lives, difficulty_start, hemisphere, timer_position, practice, trial_window_ms, game_params, progression, monochrome, lives_auto, step_type, video_id, region_id, tones_enabled`;

function stepValues(s: StepInput) {
  // A video step carries no game settings; the not-null game columns get neutral values (ADR 0018).
  if (isVideoStep(s)) return [null, null, null, null, 3, "left", "hidden", "off", null, "{}", null, false, false, "video", s.video_id, null, s.tones_enabled === true];
  // An OPK step (ADR 0044): its side, region and length are columns; what moves is kept in game_params.
  if (isOpkStep(s)) {
    const params = { "opk.object": s.object, ...(s.bg_type ? { "opk.bg_type": s.bg_type } : {}) };
    return [null, null, s.duration_s, null, 3, s.hemisphere, "hidden", "off", null, JSON.stringify(params), null, s.monochrome !== false, false, "opk", null, s.region_id, s.tones_enabled === true];
  }
  // The timer corner is derived from the hemisphere (ADR 0008); only shown or hidden comes from the client.
  return [s.game_id, s.session_mode, s.duration_s, s.lives, s.difficulty_start, s.hemisphere, timerPositionFor(s.hemisphere, timerShown(s.timer_position)), s.practice, s.trial_window_ms, JSON.stringify(s.game_params), s.progression ? JSON.stringify(s.progression) : null, s.monochrome === true, s.lives_auto === true, "game", null, s.region_id ?? null, s.tones_enabled === true];
}

/**
 * Brain-region filters (spec 2026-11-09): a game step's region must be one games can use (a lobe, sub-lobe or Brodmann
 * area with a settings row, not retired) and on the step's side. Checked here for clear errors; a trigger backs it up.
 */
async function regionIssues(db: pg.PoolClient, steps: StepInput[]) {
  if (!steps.some((s) => isGameStep(s) && (s as GameStepInput).region_id)) return [];
  const cat = await loadRegionCatalog(db);
  const issues: Array<{ path: string; code: string }> = [];
  for (const [i, s] of steps.entries()) {
    const g = s as GameStepInput;
    if (!isGameStep(s) || !g.region_id) continue;
    if (gameRegionError(cat, g.region_id)) issues.push({ path: `steps.${i}.region_id`, code: "region_not_for_games" });
    else if (sideOf(cat.byId.get(g.region_id)!) !== g.hemisphere) issues.push({ path: `steps.${i}.region_id`, code: "region_side" });
  }
  return issues;
}

/**
 * Older apps don't send region_id. When it is left out, keep the region of the earlier step at the same position with
 * the same game (editing a template, or assigning one); an explicit null clears it.
 */
async function carryRegions<T extends StepInput>(db: pg.PoolClient, table: "template_step", templateId: string | null, steps: T[]): Promise<T[]> {
  if (!templateId || !steps.some((s) => isGameStep(s) && (s as GameStepInput).region_id === undefined)) return steps;
  const { rows } = await db.query<{ ordinal: number; game_id: string | null; region_id: string | null }>(`SELECT ordinal, game_id, region_id FROM app.${table} WHERE template_id = $1`, [templateId]);
  return steps.map((s, i) => {
    const g = s as GameStepInput;
    if (!isGameStep(s) || g.region_id !== undefined) return s;
    const prev = rows.find((r) => r.ordinal === i + 1 && r.game_id === g.game_id);
    return { ...g, region_id: prev?.region_id ?? null } as T;
  });
}

function gameIssues(steps: StepInput[]) {
  return steps.flatMap((s, i) => (isGameStep(s) ? checkStepAgainstGame(s as GameStepInput, i) : []));
}

/**
 * An OPK step (ADR 0044): its region is one of the twelve sub-lobes of the OPK table, on the step's side, and its
 * object type is one offered on that side (pictures belong to one side). A trigger backs up the region.
 */
async function opkIssues(db: pg.PoolClient, steps: StepInput[]) {
  if (!steps.some(isOpkStep)) return [];
  const cat = await loadRegionCatalog(db);
  const issues: Array<{ path: string; code: string }> = [];
  for (const [i, s] of steps.entries()) {
    if (!isOpkStep(s)) continue;
    const region = cat.byId.get(s.region_id);
    if (!region || region.kind !== "sublobe" || !opkSettingFor(region.path)) issues.push({ path: `steps.${i}.region_id`, code: "region_not_for_opk" });
    else if (sideOf(region) !== s.hemisphere) issues.push({ path: `steps.${i}.region_id`, code: "region_side" });
    if (!objectAllowed(s.hemisphere, s.object)) issues.push({ path: `steps.${i}.object`, code: "object_not_for_side" });
  }
  return issues;
}

/** A video step may only use a published video, unless the protocol being edited already had it (it stays). */
async function videoIssues(db: pg.PoolClient, steps: StepInput[], keep: Set<string> = new Set()) {
  const issues: Array<{ path: string; code: string }> = [];
  for (const [i, s] of steps.entries()) {
    if (!isVideoStep(s) || keep.has(s.video_id)) continue;
    const { rows } = await db.query<{ status: string }>(`SELECT status FROM app.video WHERE id = $1`, [s.video_id]);
    if (rows[0]?.status !== "published") issues.push({ path: `steps.${i}.video_id`, code: "video_not_available" });
  }
  return issues;
}

/** One step as clients see it: a video step is just the video; a game step has no video_id. */
export function cleanStep<T extends Record<string, unknown>>(row: T): T {
  if (row.step_type === "video") {
    const out: Record<string, unknown> = { step_type: "video", video_id: row.video_id };
    for (const k of ["id", "ordinal", "current_difficulty", "sessions_completed"]) if (k in row) out[k] = row[k];
    return out as T;
  }
  if (row.step_type === "opk") {
    const params = (row.game_params ?? {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {
      step_type: "opk", hemisphere: row.hemisphere, region_id: row.region_id, duration_s: row.duration_s, object: params["opk.object"], bg_type: params["opk.bg_type"] ?? null,
      monochrome: row.monochrome, tones_enabled: row.tones_enabled,
    };
    for (const k of ["id", "ordinal", "current_difficulty", "sessions_completed"]) if (k in row) out[k] = row[k];
    return out as T;
  }
  const { video_id: _v, ...rest } = row;
  return rest as unknown as T;
}

type RawItem = { kind: "game" | "video" | "opk"; game_id: string | null; video_id: string | null; titles: Record<string, string> | null; object: string | null; region_id: string | null };
export const ITEMS_SQL = (table: "template_step" | "assignment_step", key: string, owner: string) => `
  COALESCE((SELECT json_agg(json_build_object('kind', s.step_type, 'game_id', s.game_id, 'video_id', s.video_id, 'object', s.game_params ->> 'opk.object', 'region_id', s.region_id,
                    'titles', (SELECT jsonb_object_agg(i.locale, i.title) FROM app.video_i18n i WHERE i.video_id = s.video_id)) ORDER BY s.ordinal)
              FROM app.${table} s WHERE s.${key} = ${owner}${table === "assignment_step" ? " AND s.removed_at IS NULL" : ""}), '[]') AS items`;
export function toItems(raw: RawItem[], lang: string): StepItem[] {
  return raw.map((r) =>
    r.kind === "video" ? { kind: "video", video_id: r.video_id!, title: pick(r.titles ?? {}, lang) ?? "" } : r.kind === "opk" ? { kind: "opk", object: r.object ?? "", region_id: r.region_id } : { kind: "game", game_id: r.game_id! },
  );
}
const LANGS = new Set(["en", "he", "ar", "ru", "fr", "es", "zh"]);
const langOf = (c: Context) => (LANGS.has(c.req.query("lang") ?? "") ? c.req.query("lang")! : "en");

const SUMMARY_SQL = `
  SELECT t.id, t.clinic_id, t.organization_id, t.name, t.description, t.weeks, t.sessions_per_week, t.setting, t.visibility, t.version,
         t.general_status, cl.name AS clinic_name, og.name AS organization_name,
         (t.organization_id IS NOT NULL AND app.in_organization(t.organization_id)) AS in_my_organization,
         u.full_name AS owner_name, app.can_edit_template(t.id) AS can_edit,
         COALESCE((SELECT array_agg(s.game_id ORDER BY s.ordinal) FILTER (WHERE s.step_type = 'game') FROM app.template_step s WHERE s.template_id = t.id), '{}') AS games,
         ${ITEMS_SQL("template_step", "template_id", "t.id")}
    FROM app.protocol_template t LEFT JOIN app.app_user u ON u.id = t.owner_user_id
    LEFT JOIN app.clinic cl ON cl.id = t.clinic_id LEFT JOIN app.organization og ON og.id = t.organization_id`;

async function loadTemplate(db: pg.PoolClient, id: string, lang = "en"): Promise<TemplateDetail | null> {
  const { rows } = await db.query(`${SUMMARY_SQL} WHERE t.id = $1 AND t.deleted_at IS NULL`, [id]);
  if (!rows[0]) return null;
  const steps = await db.query(`SELECT id, ordinal, ${STEP_COLUMNS} FROM app.template_step WHERE template_id = $1 ORDER BY ordinal`, [id]);
  return { ...rows[0], items: toItems(rows[0].items, lang), steps: steps.rows.map(cleanStep) };
}

/** Every running (active or paused) protocol of a patient, in the order they were assigned (ADR 0065). */
export async function loadAssignments(db: pg.PoolClient, patientId: string): Promise<AssignmentView[]> {
  const { rows } = await db.query(
    `SELECT a.id, a.patient_id, a.name, a.template_id, to_char(a.start_date, 'YYYY-MM-DD') AS start_date, a.weeks, a.sessions_per_week, a.setting, a.status,
            u.full_name AS assigned_by_name
       FROM app.protocol_assignment a LEFT JOIN app.app_user u ON u.id = a.assigned_by
      WHERE a.patient_id = $1 AND a.status IN ('active', 'paused')
      -- The two that "both" makes share a moment: the clinic's comes first.
      ORDER BY a.created_at, (a.setting = 'home'), a.id`,
    [patientId],
  );
  const out: AssignmentView[] = [];
  for (const a of rows) out.push(await withStepsAndSessions(db, a));
  return out;
}

/** The running protocols as clients get them: the list, and its first one for apps that know only one. */
const runningOf = async (db: pg.PoolClient, patientId: string): Promise<RunningAssignments> => {
  const assignments = await loadAssignments(db, patientId);
  return { assignment: assignments[0] ?? null, assignments };
};

async function withStepsAndSessions(db: pg.PoolClient, a: Omit<AssignmentView, "steps" | "sessions">): Promise<AssignmentView> {
  const [steps, sessions] = await Promise.all([
    db.query(`SELECT id, ordinal, ${STEP_COLUMNS}, current_difficulty, sessions_completed FROM app.assignment_step WHERE assignment_id = $1 AND removed_at IS NULL ORDER BY ordinal`, [a.id]).then((r) => ({ rows: r.rows.map(cleanStep) })),
    // days_late: for a finished or skipped session, how many days after its planned day that happened (the clinic's calendar).
    db.query(
      `SELECT ps.id, ps.seq, ps.week, to_char(ps.planned_date, 'YYYY-MM-DD') AS planned_date, ps.status,
              CASE WHEN ps.status IN ('done', 'skipped') AND ps.completed_at IS NOT NULL
                   THEN GREATEST(0, (ps.completed_at AT TIME ZONE cl.timezone)::date - ps.planned_date) END AS days_late
         FROM app.planned_session ps JOIN app.clinic cl ON cl.id = ps.clinic_id
        WHERE ps.assignment_id = $1 ORDER BY ps.seq`,
      [a.id],
    ),
  ]);
  return { ...a, steps: steps.rows, sessions: sessions.rows };
}


/** Templates the caller may use (their clinic's and platform ones), with steps in order. */
export async function listTemplates(db: pg.PoolClient, clinic: string | null, lang: string, isAdmin = false): Promise<TemplateSummary[]> {
  const { rows } = await db.query<TemplateSummary>(
    // Row-level security decides what is seen: the reader's organisation's templates (all its clinics), the system
    // admin's, and general ones that were approved (0065). The reader's own clinic's come first.
    isAdmin
      ? `${SUMMARY_SQL} WHERE t.deleted_at IS NULL ORDER BY (t.visibility = 'platform'), t.name`
      : `${SUMMARY_SQL} WHERE t.deleted_at IS NULL ORDER BY (t.visibility = 'platform'), (t.clinic_id IS DISTINCT FROM $1::uuid), t.name`,
    isAdmin ? [] : [clinic],
  );
  return rows.map((t) => ({ ...t, items: toItems(t.items as unknown as RawItem[], lang) }));
}

/** Today: each of the caller's patients' earliest open clinic session, planned up to today (and overdue 7 days). */
/**
 * `therapist`: whose patients — null for the signed-in user's own (the default), a user id for one therapist's, or
 * "all" for everyone the signed-in user can see. Row-level security still decides what is visible, so a therapist
 * asking for "all" or for a colleague gets no more than their own patients.
 *
 * `dropStarted` (the home page's "Next up"): a patient whose session was started today is no longer waiting, so they
 * leave the list. A session left unfinished on an earlier day stays, as something still to do.
 */
export async function todayItems(db: pg.PoolClient, clinic: string | null, date: string | null, lang: string, therapist: string | null = null, dropStarted = false): Promise<TodayItem[]> {
  const { rows } = await db.query<TodayItem & { patient_id: string }>(
    `SELECT ps.id AS planned_session_id, to_char(ps.planned_date, 'YYYY-MM-DD') AS planned_date,
            -- The time of day, when the session was given one on the calendar (migration 0027).
            to_char(ps.planned_time, 'HH24:MI') AS planned_time, ps.seq, ps.week,
            (SELECT count(*)::int FROM app.planned_session x WHERE x.assignment_id = a.id AND x.status <> 'cancelled') AS total,
            json_build_object('id', p.id, 'given_name', p.given_name, 'family_name', p.family_name,
                              'date_of_birth', to_char(p.date_of_birth, 'YYYY-MM-DD'), 'alert', p.alert,
                              'can_play', app.patient_can_play(p.id), 'therapists', ${therapistsOf("p.id")}) AS patient,
            json_build_object('id', a.id, 'name', a.name, 'weeks', a.weeks) AS assignment,
            (SELECT array_agg(s.game_id ORDER BY s.ordinal) FILTER (WHERE s.step_type = 'game') FROM app.assignment_step s WHERE s.assignment_id = a.id) AS games,
            ${ITEMS_SQL("assignment_step", "assignment_id", "a.id")}
       FROM app.planned_session ps
       JOIN app.protocol_assignment a ON a.id = ps.assignment_id AND a.status = 'active'
       JOIN app.patient p ON p.id = ps.patient_id AND p.deleted_at IS NULL
      WHERE ps.status IN ('planned', 'in_progress') AND ps.location = 'clinic'
        AND ps.planned_date BETWEEN COALESCE($2::date, current_date) - 7 AND COALESCE($2::date, current_date)
        AND ($1::uuid IS NULL OR ps.clinic_id = $1::uuid)
        AND ($3::text = 'all' OR EXISTS (SELECT 1 FROM app.patient_care_team t WHERE t.patient_id = p.id AND t.user_id = COALESCE($3::uuid, app.current_user_id()) AND t.ended_at IS NULL))
        AND NOT ($4::boolean AND ps.status = 'in_progress'
                 AND COALESCE(ps.started_at::date = COALESCE($2::date, current_date), ps.planned_date = COALESCE($2::date, current_date)))
        -- one item per running clinic protocol: its earliest open session. A patient with several has several, and the
        -- therapist chooses. Home protocols are never here (ADR 0065).
        AND ps.seq = (SELECT min(y.seq) FROM app.planned_session y WHERE y.assignment_id = a.id AND y.status IN ('planned', 'in_progress'))
      ORDER BY ps.planned_date, ps.planned_time NULLS LAST, p.family_name, p.given_name`,
    [clinic, date, therapist, dropStarted],
  );
  if (rows.length) await db.query(`SELECT app.record_audit('list', 'planned_session', NULL)`);
  return rows.map((r) => ({ ...r, games: r.games ?? [], items: toItems((r as unknown as { items: RawItem[] }).items, lang) }));
}

/** Two requests at the same moment (a double click): the database's own rule turned the second one away (0079). */
const sameTemplateTwice = (err: unknown) => {
  if ((err as { constraint?: string } | null)?.constraint === "assignment_template_place_uq") return "already_assigned" as const;
  throw err;
};

export function protocolRoutes(pool: pg.Pool, mailer?: Mailer, appUrl?: string) {
  const r = new Hono<Env>();
  const run = <T>(c: Context<Env>, fn: (db: pg.PoolClient) => Promise<T>) => withUser(pool, c.get("user").id, c.get("requestId"), fn);
  const notFound = (c: Context) => c.json({ error: "not_found" }, 404);

  // ---- Templates

  r.get("/templates", async (c) => {
    const clinic = c.req.query("clinic");
    if (clinic !== undefined && !UUID.test(clinic)) return c.json({ error: "invalid_clinic" }, 400);
    const templates = await run(c, async (db) => {
      const isAdmin = (await db.query<{ a: boolean }>(`SELECT app.is_platform_admin() AS a`)).rows[0]!.a;
      return listTemplates(db, clinic ?? null, langOf(c), isAdmin);
    });
    return c.json({ templates });
  });

  r.get("/templates/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const t = await run(c, (db) => loadTemplate(db, id, langOf(c)));
    return t ? c.json({ template: t }) : notFound(c);
  });

  r.post("/templates", async (c) => {
    const body = await parseBody(c, templateInput);
    if (!body.ok) return body.response;
    const input = body.data;
    const issues = gameIssues(input.steps);
    if (issues.length) return c.json({ error: "invalid", issues }, 400);
    const me = c.get("user").id;
    const asked: { name: string | null } = { name: null };
    const result = await run(c, async (db) => {
      const vIssues = [...(await videoIssues(db, input.steps)), ...(await regionIssues(db, input.steps)), ...(await opkIssues(db, input.steps))];
      if (vIssues.length) return { issues: vIssues };

      let orgId: string | null = null;
      if (input.clinic_id) {
        // Clinic-scoped: look up org from clinic
        const { rows } = await db.query(`SELECT organization_id FROM app.clinic WHERE id = $1`, [input.clinic_id]);
        if (!rows[0]) return null;
        orgId = rows[0].organization_id;
      } else {
        // Platform or org-wide scope — only admins
        const admin = await db.query<{ a: boolean }>(`SELECT app.is_platform_admin() AS a`);
        if (!admin.rows[0]!.a) return null; // forbidden
        orgId = input.organization_id ?? null;
        // Validate org exists if specified
        if (orgId) {
          const { rows } = await db.query(`SELECT 1 FROM app.organization WHERE id = $1 AND deleted_at IS NULL`, [orgId]);
          if (!rows[0]) return { issues: [{ path: "organization_id", code: "not_found" }] };
        }
      }

      const id = uuidv7();
      await db.query(
        `INSERT INTO app.protocol_template (id, organization_id, clinic_id, owner_user_id, name, description, weeks, sessions_per_week, setting, visibility)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [id, orgId, input.clinic_id, me, input.name, input.description ?? null, input.weeks, input.sessions_per_week, input.setting, input.visibility],
      );
      await insertTemplateSteps(db, id, input.steps);
      if (input.general && input.clinic_id) {
        await db.query(`UPDATE app.protocol_template SET general_status = 'pending', general_requested_at = now() WHERE id = $1`, [id]);
        asked.name = input.name;
      }
      return loadTemplate(db, id, langOf(c));
    });
    if (result && "issues" in result) return c.json({ error: "invalid", issues: result.issues }, 400);
    if (result && asked.name) void tellAdmins(pool, mailer, appUrl, asked.name);
    return result ? c.json({ template: result }, 201) : c.json({ error: "forbidden" }, 403);
  });

  // Saving an edited template bumps its version. Patients already on it keep their own copy of the steps.
  r.put("/templates/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const body = await parseBody(c, templateInput);
    if (!body.ok) return body.response;
    const input = body.data;
    const issues = gameIssues(input.steps);
    if (issues.length) return c.json({ error: "invalid", issues }, 400);
    const out: { changed: Recorded | null; asked: string | null } = { changed: null, asked: null };
    const result = await run(c, async (db) => {
      const had = await db.query<{ video_id: string }>(`SELECT video_id FROM app.template_step WHERE template_id = $1 AND video_id IS NOT NULL`, [id]);
      input.steps = await carryRegions(db, "template_step", id, input.steps);
      const vIssues = [...(await videoIssues(db, input.steps, new Set(had.rows.map((r) => r.video_id)))), ...(await regionIssues(db, input.steps)), ...(await opkIssues(db, input.steps))];
      if (vIssues.length) return { issues: vIssues };

      // Resolve org_id for the update
      let orgId: string | null = null;
      if (input.clinic_id) {
        const { rows } = await db.query(`SELECT organization_id FROM app.clinic WHERE id = $1`, [input.clinic_id]);
        if (!rows[0]) return { issues: [{ path: "clinic_id", code: "not_found" }] };
        orgId = rows[0].organization_id;
      } else {
        const admin = await db.query<{ a: boolean }>(`SELECT app.is_platform_admin() AS a`);
        if (!admin.rows[0]!.a) return null;
        orgId = input.organization_id ?? null;
      }

      const upd = await db.query(
        `UPDATE app.protocol_template SET organization_id = $2, clinic_id = $3, name = $4, description = $5, weeks = $6, sessions_per_week = $7, setting = $8, visibility = $9, version = version + 1
          WHERE id = $1 AND deleted_at IS NULL`,
        [id, orgId, input.clinic_id, input.name, input.description ?? null, input.weeks, input.sessions_per_week, input.setting, input.visibility],
      );
      if (upd.rowCount === 0) return null;
      // Being made general (0065). The maker puts it forward or takes it back; any edit of theirs to a template
      // that was already put forward sends it back to the system admin, because what was approved has changed.
      // The admin's own edits leave where it stands.
      const actsAsAdmin = (await db.query<{ a: boolean }>(`SELECT app.is_platform_admin() AS a`)).rows[0]!.a;
      if (!actsAsAdmin && input.clinic_id) {
        const was = (await db.query<{ general_status: string | null }>(`SELECT general_status FROM app.protocol_template WHERE id = $1`, [id])).rows[0]!.general_status;
        const want = input.general ?? was !== null;
        if (want) {
          await db.query(`UPDATE app.protocol_template SET general_status = 'pending', general_requested_at = now(), general_decided_at = NULL, general_decided_by = NULL WHERE id = $1`, [id]);
          if (was !== "pending") out.asked = input.name;
        } else if (was !== null) {
          await db.query(`UPDATE app.protocol_template SET general_status = NULL, general_requested_at = NULL, general_decided_at = NULL, general_decided_by = NULL WHERE id = $1`, [id]);
        }
      }
      await db.query(`DELETE FROM app.template_step WHERE template_id = $1`, [id]);
      await insertTemplateSteps(db, id, input.steps);

      // A system admin's edit reaches protocols already given out that nobody has started: their steps are rebuilt
      // from the template. Protocols under way keep the steps they started with. Anyone else's edit changes the
      // template only (ADR 0033).
      const isAdmin = (await db.query<{ a: boolean }>(`SELECT app.is_platform_admin() AS a`)).rows[0]!.a;
      const recorded = isAdmin ? await rebuildUnstarted(db, id) : null;
      out.changed = recorded;

      return loadTemplate(db, id, langOf(c));
    });
    if (result && "issues" in result) return c.json({ error: "invalid", issues: result.issues }, 400);
    if (!result) return notFound(c);
    // The change is saved; the emails follow only if the admin asked for them. The one-time message is always left.
    if (out.asked) void tellAdmins(pool, mailer, appUrl, out.asked);
    const changed = out.changed;
    const emailed = changed && c.req.query("notify") === "1" ? await emailChange(pool, mailer, appUrl, "template_changed", input.name, changed) : 0;
    return c.json({ template: result, change: changed ? { people: changed.recipients.length, emailed } : null });
  });

  // What saving this template would reach. Platform admin only.
  r.get("/admin/templates/:id/impact", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const impact = await run(c, (db) => templateImpact(db, id));
    return impact ? c.json({ impact }) : c.json({ error: "forbidden" }, 403);
  });

  // ---- Templates put forward to be made general: the system admin's queue, decisions and the notes on each.
  r.get("/admin/template-reviews", async (c) => {
    const list = await run(c, async (db) => {
      if (!(await db.query<{ a: boolean }>(`SELECT app.is_platform_admin() AS a`)).rows[0]!.a) return null;
      const { rows } = await db.query(`${SUMMARY_SQL} WHERE t.deleted_at IS NULL AND t.general_status = 'pending' ORDER BY t.general_requested_at`);
      return rows.map((t) => ({ ...t, items: toItems(t.items as unknown as RawItem[], langOf(c)) }));
    });
    return list ? c.json({ templates: list }) : c.json({ error: "forbidden" }, 403);
  });

  r.post("/admin/templates/:id/review", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const body = (await c.req.json().catch(() => null)) as { decision?: unknown; comment?: unknown } | null;
    const decision = body?.decision;
    if (decision !== "approved" && decision !== "changes_requested" && decision !== "declined") return c.json({ error: "invalid", issues: [{ path: "decision", code: "invalid" }] }, 400);
    const comment = typeof body?.comment === "string" ? body.comment.trim().slice(0, 2000) : "";
    // Asking for changes without saying which is no use to the maker.
    if (decision === "changes_requested" && !comment) return c.json({ error: "invalid", issues: [{ path: "comment", code: "required" }] }, 400);
    const me = c.get("user").id;
    const done = await run(c, async (db) => {
      if (!(await db.query<{ a: boolean }>(`SELECT app.is_platform_admin() AS a`)).rows[0]!.a) return "forbidden" as const;
      const t = (await db.query<{ name: string; owner_user_id: string | null; general_status: string | null }>(`SELECT name, owner_user_id, general_status FROM app.protocol_template WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id])).rows[0];
      if (!t) return "not_found" as const;
      if (t.general_status === null) return "not_asked" as const;
      await db.query(`UPDATE app.protocol_template SET general_status = $2, general_decided_at = now(), general_decided_by = $3 WHERE id = $1`, [id, decision, me]);
      await db.query(`INSERT INTO app.template_review_note (template_id, author_user_id, decision, body) VALUES ($1,$2,$3,$4)`, [id, me, decision, comment || null]);
      // The maker is told the next time they open the app (and by email, below).
      let owner: { user_id: string; email: string; locale: string } | null = null;
      if (t.owner_user_id && t.owner_user_id !== me) {
        owner = (await db.query<{ user_id: string; email: string; locale: string }>(`SELECT id AS user_id, email, preferred_locale::text AS locale FROM app.app_user WHERE id = $1 AND kind = 'staff' AND deleted_at IS NULL`, [t.owner_user_id])).rows[0] ?? null;
        if (owner) {
          const n = await db.query<{ id: string }>(`INSERT INTO app.change_notice (kind, subject, created_by) VALUES ($1,$2,$3) RETURNING id`, [`template_${decision}`, t.name.slice(0, 200), me]);
          await db.query(`INSERT INTO app.change_notice_recipient (notice_id, user_id, templates) VALUES ($1,$2,1)`, [n.rows[0]!.id, owner.user_id]);
        }
      }
      return { template: await loadTemplate(db, id, langOf(c)), owner, name: t.name };
    });
    if (done === "forbidden") return c.json({ error: "forbidden" }, 403);
    if (done === "not_found") return notFound(c);
    if (done === "not_asked") return c.json({ error: "not_asked" }, 409);
    if (done.owner) void sendNote(mailer, done.owner.email, reviewEmail(decision, done.name, comment, done.owner.locale, appUrl));
    return c.json({ template: done.template });
  });

  r.get("/templates/:id/review-notes", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const notes = await run(c, async (db) => {
      const { rows } = await db.query(
        `SELECT n.id, u.full_name AS author_name, n.decision, n.body, n.created_at,
                app.user_is_platform_admin(n.author_user_id) AS by_admin
           FROM app.template_review_note n LEFT JOIN app.app_user u ON u.id = n.author_user_id WHERE n.template_id = $1 ORDER BY n.created_at`,
        [id],
      );
      return rows;
    });
    return c.json({ notes });
  });

  // A plain comment or reply, from the maker's side or the admin's.
  r.post("/templates/:id/review-notes", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const body = (await c.req.json().catch(() => null)) as { body?: unknown } | null;
    const text = typeof body?.body === "string" ? body.body.trim().slice(0, 2000) : "";
    if (!text) return c.json({ error: "invalid", issues: [{ path: "body", code: "required" }] }, 400);
    // Row-level security refuses anyone who cannot change the template (42501 → 403).
    await run(c, (db) => db.query(`INSERT INTO app.template_review_note (template_id, author_user_id, body) VALUES ($1,$2,$3)`, [id, c.get("user").id, text]));
    return c.json({ ok: true }, 201);
  });

  // ---- One-time messages about a change that reached my protocols.
  r.get("/notices", async (c) => {
    const notices = await run(c, async (db) => {
      const { rows } = await db.query(
        `SELECT n.id, n.kind, n.subject, r.protocols, r.templates, n.created_at
           FROM app.change_notice_recipient r JOIN app.change_notice n ON n.id = r.notice_id
          WHERE r.user_id = app.current_user_id() AND r.seen_at IS NULL ORDER BY n.created_at`,
      );
      return rows;
    });
    return c.json({ notices });
  });
  r.post("/notices/seen", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { ids?: unknown } | null;
    const ids = Array.isArray(body?.ids) ? body.ids.filter((x): x is string => typeof x === "string" && UUID.test(x)) : [];
    if (ids.length) await run(c, (db) => db.query(`UPDATE app.change_notice_recipient SET seen_at = now() WHERE user_id = app.current_user_id() AND notice_id = ANY($1::uuid[]) AND seen_at IS NULL`, [ids]));
    return c.json({ ok: true });
  });

  r.delete("/templates/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const ok = await run(c, async (db) => (await db.query(`UPDATE app.protocol_template SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL`, [id])).rowCount === 1);
    return ok ? c.json({ ok: true }) : notFound(c);
  });

  // ---- Assignments

  /** All protocol assignments for a patient (active + completed + cancelled), for history. */
  r.get("/patients/:id/assignments", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const result = await run(c, async (db) => {
      const seen = await db.query(`SELECT 1 FROM app.patient WHERE id = $1`, [id]);
      if (!seen.rowCount) return undefined;
      const { rows } = await db.query<{ id: string; name: string; status: string; start_date: string; weeks: number; sessions_per_week: number; setting: string; created_at: string }>(
        `SELECT a.id, a.name, a.status, to_char(a.start_date, 'YYYY-MM-DD') AS start_date,
                a.weeks, a.sessions_per_week, a.setting, a.created_at::text
           FROM app.protocol_assignment a
          WHERE a.patient_id = $1
          ORDER BY a.created_at DESC`,
        [id],
      );
      return rows;
    });
    if (result === undefined) return notFound(c);
    return c.json({ assignments: result });
  });

  r.get("/patients/:id/assignment", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const result = await run(c, async (db) => {
      const seen = await db.query(`SELECT 1 FROM app.patient WHERE id = $1`, [id]);
      if (!seen.rowCount) return undefined;
      return runningOf(db, id);
    });
    if (result === undefined) return notFound(c);
    return c.json(result);
  });

  r.post("/patients/:id/assignment", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const body = await parseBody(c, assignInput);
    if (!body.ok) return body.response;
    const input = body.data;
    const issues = gameIssues(input.steps);
    if (issues.length) return c.json({ error: "invalid", issues }, 400);
    const me = c.get("user").id;
    const result = await run(c, async (db) => {
      const p = await db.query(`SELECT clinic_id FROM app.patient WHERE id = $1 AND deleted_at IS NULL`, [id]);
      if (!p.rows[0]) return "not_found" as const;
      // "Both" is two protocols, each with its own sessions, progress and levels (ADR 0065).
      const places = input.setting === "mixed" ? (["clinic", "home"] as const) : ([input.setting] as const);
      // Several protocols may run at once, but not the same template twice in one place (0079 enforces it too).
      if (input.template_id) {
        const running = await db.query(
          `SELECT 1 FROM app.protocol_assignment WHERE patient_id = $1 AND template_id = $2 AND status IN ('active', 'paused') AND (setting = ANY($3::text[]) OR setting = 'mixed')`,
          [id, input.template_id, [...places]],
        );
        if (running.rowCount) return "already_assigned" as const;
      }
      // A clinic whose account is restricted or suspended takes no new protocols (migration 0056).
      if ((await db.query<{ s: string }>(`SELECT app.clinic_account_state($1) AS s`, [p.rows[0].clinic_id])).rows[0]!.s !== "active") return "clinic_restricted" as const;
      // Videos the chosen template already has may stay even if archived since (same rule as editing it).
      const fromTemplate = input.template_id
        ? (await db.query<{ video_id: string }>(`SELECT video_id FROM app.template_step WHERE template_id = $1 AND video_id IS NOT NULL`, [input.template_id])).rows.map((r) => r.video_id)
        : [];
      input.steps = await carryRegions(db, "template_step", input.template_id, input.steps);
      const vIssues = [...(await videoIssues(db, input.steps, new Set(fromTemplate))), ...(await regionIssues(db, input.steps)), ...(await opkIssues(db, input.steps))];
      if (vIssues.length) return { issues: vIssues };
      let version: number | null = null;
      if (input.template_id) {
        const t = await db.query(`SELECT version FROM app.protocol_template WHERE id = $1 AND deleted_at IS NULL`, [input.template_id]);
        if (!t.rows[0]) return "template_not_found" as const;
        version = t.rows[0].version;
      }
      const clinicId = p.rows[0].clinic_id;
      const created: string[] = [];
      for (const setting of places) {
        const aid = uuidv7();
        await db.query(
          `INSERT INTO app.protocol_assignment (id, patient_id, clinic_id, template_id, template_version, assigned_by, name, start_date, weeks, sessions_per_week, setting)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [aid, id, clinicId, input.template_id, version, me, input.name, input.start_date, input.weeks, input.sessions_per_week, setting],
        );
        for (const [i, s] of input.steps.entries()) {
          await db.query(
            `INSERT INTO app.assignment_step (assignment_id, patient_id, ordinal, ${STEP_COLUMNS}, current_difficulty)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$8)`,
            [aid, id, i + 1, ...stepValues(s)],
          );
        }
        for (const s of scheduleDates(input.start_date, input.weeks, input.sessions_per_week)) {
          await db.query(
            `INSERT INTO app.planned_session (assignment_id, patient_id, clinic_id, seq, week, planned_date, location) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [aid, id, clinicId, s.seq, s.week, s.date, setting],
          );
        }
        created.push(aid);
      }
      const { assignments } = await runningOf(db, id);
      // `assignment` is the one just made (the clinic's when there are two).
      return { assignment: assignments.find((x) => x.id === created[0]) ?? null, assignments, created };
    }).catch(sameTemplateTwice);
    if (typeof result === "object" && result && "issues" in result) return c.json({ error: "invalid", issues: result.issues }, 400);
    if (result === "not_found" || result === "template_not_found") return notFound(c);
    if (result === "already_assigned" || result === "clinic_restricted") return c.json({ error: result }, 409);
    return c.json(result, 201);
  });

  // Pause, resume or stop a running protocol, or change where its remaining sessions happen.
  // Stopping cancels the sessions that haven't happened.
  r.patch("/assignments/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const body = (await c.req.json().catch(() => null)) as { status?: string; setting?: string } | null;
    const status = body?.status;
    const setting = body?.setting;
    if (setting !== undefined) {
      // Only one place or the other: a shared list for both is not made any more (ADR 0065).
      if (setting !== "clinic" && setting !== "home") return c.json({ error: "invalid", issues: [{ path: "setting", code: "invalid_value" }] }, 400);
      const moved = await run(c, async (db) => {
        const twin = await db.query(
          `SELECT 1 FROM app.protocol_assignment a JOIN app.protocol_assignment b
               ON b.patient_id = a.patient_id AND b.template_id = a.template_id AND b.id <> a.id AND b.setting IN ($2, 'mixed') AND b.status IN ('active', 'paused')
            WHERE a.id = $1`,
          [id, setting],
        );
        if (twin.rowCount) return "already_assigned" as const;
        const res = await db.query<{ patient_id: string }>(
          `UPDATE app.protocol_assignment SET setting = $2 WHERE id = $1 AND status IN ('active', 'paused') RETURNING patient_id`,
          [id, setting],
        );
        const row = res.rows[0];
        if (!row) return null;
        // Sessions still open move with the protocol; finished ones keep where they happened.
        await db.query(`UPDATE app.planned_session SET location = $2 WHERE assignment_id = $1 AND status IN ('planned', 'in_progress')`, [id, setting]);
        return { patient_id: row.patient_id, ...(await runningOf(db, row.patient_id)) };
      }).catch(sameTemplateTwice);
      if (moved === "already_assigned") return c.json({ error: moved }, 409);
      return moved ? c.json(moved) : notFound(c);
    }
    if (status !== "active" && status !== "paused" && status !== "cancelled") return c.json({ error: "invalid", issues: [{ path: "status", code: "invalid_value" }] }, 400);
    const result = await run(c, async (db) => {
      const res = await db.query<{ patient_id: string }>(
        `UPDATE app.protocol_assignment SET status = $2 WHERE id = $1 AND status IN ('active', 'paused') RETURNING patient_id`,
        [id, status],
      );
      const row = res.rows[0];
      if (!row) return null;
      if (status === "cancelled") await db.query(`UPDATE app.planned_session SET status = 'cancelled' WHERE assignment_id = $1 AND status = 'planned'`, [id]);
      return { patient_id: row.patient_id, ...(await runningOf(db, row.patient_id)) };
    });
    return result ? c.json(result) : notFound(c);
  });

  // ---- Today: planned sessions for today (and overdue in the last 7 days) for patients the user can see.
  r.get("/today", async (c) => {
    const clinic = c.req.query("clinic");
    const date = c.req.query("date");
    if (clinic !== undefined && !UUID.test(clinic)) return c.json({ error: "invalid_clinic" }, 400);
    if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return c.json({ error: "invalid_date" }, 400);
    // Whose day: the signed-in user's own (default), one therapist's, or "all" (what a clinic manager sees).
    const therapist = c.req.query("therapist") ?? null;
    if (therapist !== null && therapist !== "all" && !UUID.test(therapist)) return c.json({ error: "invalid_therapist" }, 400);
    const { items, appointments, review_count } = await run(c, async (db) => {
      const todayDate = date ?? new Date().toISOString().slice(0, 10);
      // Protocol sessions
      const sessionItems = await todayItems(db, clinic ?? null, date ?? null, langOf(c), therapist, true);

      // Calendar appointments for today (if the table exists)
      let appts: Array<{ id: string; title: string; notes: string; date: string; start_time: string | null; end_time: string | null; color: string; patient_given_name: string; patient_family_name: string; patient_id: string }> = [];
      const hasApptTable = (await db.query(`SELECT 1 FROM information_schema.tables WHERE table_schema = 'app' AND table_name = 'appointment'`)).rows.length > 0;
      if (hasApptTable) {
        const hasColor = (await db.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'appointment' AND column_name = 'color'`)).rows.length > 0;
        const { rows } = await db.query(
          `SELECT a.id, a.title, a.notes, to_char(a.date, 'YYYY-MM-DD') AS date, a.start_time::text, a.end_time::text,
                  ${hasColor ? "a.color" : "'blue' AS color"},
                  p.given_name AS patient_given_name, p.family_name AS patient_family_name, p.id AS patient_id,
                  ${therapistsOf("p.id")} AS therapists
             FROM app.appointment a
             JOIN app.patient p ON p.id = a.patient_id AND p.deleted_at IS NULL
            WHERE a.date = $1::date AND a.status = 'scheduled'
              AND ($2::uuid IS NULL OR a.clinic_id = $2::uuid)
              -- A patient whose session was started (or finished) today is no longer waiting.
              AND NOT EXISTS (SELECT 1 FROM app.planned_session x
                               WHERE x.patient_id = a.patient_id
                                 AND ((x.status = 'in_progress' AND COALESCE(x.started_at::date = $1::date, x.planned_date = $1::date))
                                   OR (x.status = 'done' AND COALESCE(x.completed_at::date, x.planned_date) = $1::date)))
              -- One therapist's day: the appointments they booked, and those of the patients on their care team.
              AND ($3::uuid IS NULL OR a.created_by = $3::uuid
                   OR EXISTS (SELECT 1 FROM app.patient_care_team t WHERE t.patient_id = a.patient_id AND t.user_id = $3::uuid AND t.ended_at IS NULL))
            ORDER BY a.start_time NULLS LAST, p.family_name`,
          [todayDate, clinic ?? null, therapist && therapist !== "all" ? therapist : null],
        );
        appts = rows;
      }

      // Flagged results waiting for review that the caller may decide on (spec §7.4).
      const reviewCount = (
        await db.query<{ n: number }>(
          `SELECT count(*) AS n FROM app.game_session_review r JOIN app.game_session g ON g.id = r.id
            WHERE r.review_reason IS NOT NULL AND r.decision IS NULL AND g.is_valid AND app.can_treat_patient(r.patient_id)`,
        )
      ).rows[0]!.n;

      return { items: sessionItems, appointments: appts, review_count: reviewCount };
    });
    return c.json({ items, appointments, review_count: Number(review_count) });
  });

  return r;
}

async function insertTemplateSteps(db: pg.PoolClient, templateId: string, steps: StepInput[]) {
  for (const [i, s] of steps.entries()) {
    await db.query(`INSERT INTO app.template_step (template_id, ordinal, ${STEP_COLUMNS}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`, [templateId, i + 1, ...stepValues(s)]);
  }
}
