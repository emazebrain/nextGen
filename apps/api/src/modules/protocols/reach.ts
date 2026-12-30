/**
 * A therapist's edit of a template reaches the protocols already given from it (ADR 0066): which patients that is,
 * and bringing a running protocol in line with the edited steps without touching what was already played.
 *
 * Everything here runs as the signed-in user: row-level security limits it to patients they treat.
 */
import type pg from "pg";
import { canonicalJson, isGameStep, isOpkStep, isVideoStep, type StepInput, type TemplateReach } from "../../../../../packages/contracts/src/index.ts";
import { therapistsOf } from "../patients/therapists.ts";
import { cleanStep, STEP_COLUMNS, stepValues } from "./steps.ts";

/** A step in use in a running protocol, with its live state. */
export type LiveStep = StepInput & { id: string; current_difficulty: number; sessions_completed: number; difficulty_set: boolean };

const START = 4; // where difficulty_start sits in stepValues

/** Everything that defines a step except the level it starts at: a patient's level is their own. */
export const signature = (s: StepInput): string =>
  canonicalJson(stepValues(s).map((v, i) => (i === START ? null : typeof v === "string" && v.startsWith("{") ? JSON.parse(v) : v)) as unknown as Record<string, unknown>);

/** The same activity, though its settings may differ: the same game on the same side, the same video, the same OPK. */
const identity = (s: StepInput): string =>
  isVideoStep(s) ? `video:${s.video_id}` : isOpkStep(s) ? `opk:${s.hemisphere}:${s.region_id}:${s.object}` : `game:${s.game_id}:${s.hemisphere}`;

export const sameSteps = (a: StepInput[], b: StepInput[]): boolean => a.length === b.length && a.every((s, i) => signature(s) === signature(b[i]!));

export interface StepPlan {
  /** For each new step, in order: the live step it keeps (nothing changed) or replaces (settings changed), or neither (new). */
  steps: Array<{ step: StepInput; keep: LiveStep | null; replaces: LiveStep | null }>;
  /** Live steps that are no longer in the protocol. */
  dropped: LiveStep[];
}

/** Pairs the edited steps with those in use: unchanged ones first, then the same activity with other settings. Pure. */
export function planSteps(live: LiveStep[], next: StepInput[]): StepPlan {
  const left = [...live];
  const take = (same: (s: LiveStep) => boolean) => {
    const i = left.findIndex(same);
    return i < 0 ? null : left.splice(i, 1)[0]!;
  };
  const kept = next.map((n) => take((s) => signature(s) === signature(n)));
  const steps = next.map((step, i) => ({ step, keep: kept[i]!, replaces: kept[i] ? null : take((s) => identity(s) === identity(step)) }));
  return { steps, dropped: left };
}

/** cleanStep leaves a video's background tones out; copying a step needs them. */
const whole = (row: Record<string, unknown>) => ({ ...cleanStep(row), tones_enabled: row.tones_enabled });

const RUNNING = `a.template_id = $1 AND a.status IN ('active', 'paused') AND p.deleted_at IS NULL AND app.can_treat_patient(a.patient_id)`;

async function liveSteps(db: pg.PoolClient, assignments: string[]): Promise<Map<string, LiveStep[]>> {
  const { rows } = await db.query(
    `SELECT assignment_id, id, ordinal, ${STEP_COLUMNS}, current_difficulty, sessions_completed, difficulty_set_at IS NOT NULL AS difficulty_set
       FROM app.assignment_step WHERE assignment_id = ANY($1::uuid[]) AND removed_at IS NULL ORDER BY assignment_id, ordinal`,
    [assignments],
  );
  const out = new Map<string, LiveStep[]>(assignments.map((a) => [a, []]));
  for (const r of rows) out.get(r.assignment_id)!.push({ ...whole(r), difficulty_set: r.difficulty_set } as unknown as LiveStep);
  return out;
}

async function templateSteps(db: pg.PoolClient, id: string): Promise<StepInput[]> {
  const { rows } = await db.query(`SELECT ${STEP_COLUMNS} FROM app.template_step WHERE template_id = $1 ORDER BY ordinal`, [id]);
  return rows.map(whole) as unknown as StepInput[];
}

/** Who has this template running: the caller's own patients by name, everyone else's as a number. Null: not theirs to edit. */
export async function templateReach(db: pg.PoolClient, id: string): Promise<TemplateReach | null> {
  if (!(await db.query<{ e: boolean }>(`SELECT app.can_edit_template($1) AS e`, [id])).rows[0]!.e) return null;
  const { rows } = await db.query(
    `SELECT a.id AS assignment_id, a.patient_id, p.given_name, p.family_name, a.setting, a.status,
            EXISTS (SELECT 1 FROM app.planned_session s WHERE s.assignment_id = a.id AND s.status = 'in_progress') AS session_open,
            ${therapistsOf("p.id")} AS therapists
       FROM app.protocol_assignment a JOIN app.patient p ON p.id = a.patient_id
      WHERE ${RUNNING} ORDER BY p.family_name, p.given_name, p.id, a.setting`,
    [id],
  );
  const steps = await templateSteps(db, id);
  const live = await liveSteps(db, rows.map((r) => r.assignment_id));
  if (rows.length) await db.query(`SELECT app.record_audit('list', 'protocol_assignment', NULL)`);
  const others = (await db.query<{ n: number }>(`SELECT app.template_reach_others($1) AS n`, [id])).rows[0]!.n;
  return { protocols: rows.map((r) => ({ ...r, differs: !sameSteps(live.get(r.assignment_id)!, steps) })), others };
}

/** The running protocols an edit would reach now, locked until the edit is saved. */
export async function lockReach(db: pg.PoolClient, id: string): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT a.id FROM app.protocol_assignment a JOIN app.patient p ON p.id = a.patient_id WHERE ${RUNNING} ORDER BY a.id FOR UPDATE OF a`,
    [id],
  );
  return rows.map((r) => r.id);
}

/**
 * Brings these running protocols in line with the template's saved steps. A step that did not change stays as it is.
 * One with new settings is replaced by a new step that carries the patient's level on. One that is gone is superseded:
 * its results stay, and a session already started still finishes with it. Dates, length and place are not touched.
 */
export async function applyEdit(db: pg.PoolClient, templateId: string, me: string, assignments: string[], was: { name: string }): Promise<void> {
  if (!assignments.length) return;
  const next = await templateSteps(db, templateId);
  const live = await liveSteps(db, assignments);
  const at = (await db.query<{ at: string }>(`SELECT clock_timestamp()::text AS at`)).rows[0]!.at;
  const t = (await db.query<{ name: string; version: number }>(`SELECT name, version FROM app.protocol_template WHERE id = $1`, [templateId])).rows[0]!;
  const info = await db.query<{ id: string; patient_id: string; level: number | null }>(
    `SELECT a.id, a.patient_id, p.difficulty_level AS level FROM app.protocol_assignment a JOIN app.patient p ON p.id = a.patient_id WHERE a.id = ANY($1::uuid[])`,
    [assignments],
  );
  const touched: string[] = [];
  for (const a of info.rows) {
    const mine = live.get(a.id)!;
    const plan = planSteps(mine, next);
    // The protocol follows the template's name unless it was given a name of its own.
    await db.query(`UPDATE app.protocol_assignment SET template_version = $2, name = CASE WHEN name = $3 THEN $4 ELSE name END WHERE id = $1`, [a.id, t.version, was.name, t.name]);
    const moved = plan.steps.some((s, i) => s.keep !== mine[i]);
    if (!moved && !plan.dropped.length) continue;

    const gone = [...plan.dropped, ...plan.steps.flatMap((s) => (s.replaces ? [s.replaces] : []))].map((s) => s.id);
    if (gone.length) await db.query(`UPDATE app.assignment_step SET removed_at = $2, superseded_at = $2 WHERE id = ANY($1::uuid[])`, [gone, at]);
    // Out of the way first: a position may be taken by a step that is itself about to move.
    await db.query(`UPDATE app.assignment_step SET ordinal = ordinal + 1000 WHERE assignment_id = $1 AND removed_at IS NULL`, [a.id]);
    for (const [i, { step, keep, replaces }] of plan.steps.entries()) {
      if (keep) {
        await db.query(`UPDATE app.assignment_step SET ordinal = $2 WHERE id = $1`, [keep.id, i + 1]);
        continue;
      }
      const values = stepValues(step);
      const start = isGameStep(step) ? (a.level ?? (values[START] as number)) : (values[START] as number);
      // The patient's level goes on once they have played it (or a therapist set it by hand); until then it is a start.
      const level = replaces && (replaces.sessions_completed > 0 || replaces.difficulty_set) ? replaces.current_difficulty : start;
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO app.assignment_step (assignment_id, patient_id, ordinal, ${STEP_COLUMNS}, current_difficulty, sessions_completed, difficulty_set_at, added_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,(SELECT o.difficulty_set_at FROM app.assignment_step o WHERE o.id = $23),$24)
         RETURNING id`,
        [a.id, a.patient_id, i + 1, ...values.map((v, k) => (k === START ? start : v)), level, replaces?.sessions_completed ?? 0, replaces?.id ?? null, at],
      );
      if (replaces) await db.query(`UPDATE app.assignment_step SET replaced_by = $2 WHERE id = $1`, [replaces.id, rows[0]!.id]);
    }
    const replaced = plan.steps.filter((s) => s.replaces).length;
    await db.query(`INSERT INTO app.protocol_change (assignment_id, patient_id, changed_by, template_version, added, changed, removed) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [
      a.id, a.patient_id, me, t.version, plan.steps.filter((s) => !s.keep && !s.replaces).length, replaced, plan.dropped.length,
    ]);
    touched.push(a.id);
  }
  if (touched.length) await db.query(`SELECT app.protocol_edited_notice($1, $2::uuid[])`, [templateId, touched]);
}
