/**
 * Patients, guardians and consent (design doc §5.3, §6, §11.3).
 * Everything runs under RLS through withUser(); the database decides who may
 * see or change what, and every read of a patient is written to the audit log.
 */
import { Hono, type Context } from "hono";
import type pg from "pg";
import {
  CONSENT_POLICY_VERSION,
  CONSENT_PURPOSES,
  createPatient,
  guardianFields,
  recordConsent,
  updatePatient,
  type PatientDetail,
} from "../../../../../packages/contracts/src/index.ts";
import { withUser, type Env } from "../../context.ts";
import { uuidv7 } from "../../ids.ts";
import { speedNeedsConfirmation, speedOffered } from "@emb/opk";
import { parseBody } from "../../validate.ts";
import type { Mailer } from "../../email.ts";
import { registerConsentRequestRoutes } from "./consent-requests.ts";
import { therapistsOf } from "./therapists.ts";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MANAGERS = `ARRAY['clinic_manager','org_admin']::app.member_role[]`;

const notFound = (c: Context) => c.json({ error: "not_found" }, 404);

/** Two guardians of one child never share an email address: it is how each is asked to consent and signs in. */
const emailTaken = async (db: pg.PoolClient, patientId: string, email: string, exceptGuardian: string | null) =>
  (
    await db.query(
      `SELECT 1 FROM app.guardian g JOIN app.guardian_patient gp ON gp.guardian_id = g.id
        WHERE gp.patient_id = $1 AND g.deleted_at IS NULL AND lower(btrim(g.email)) = lower(btrim($2)) AND ($3::uuid IS NULL OR g.id <> $3::uuid) LIMIT 1`,
      [patientId, email, exceptGuardian],
    )
  ).rows.length > 0;

const selfOf = async (db: pg.PoolClient, patientId: string) =>
  (
    await db.query<{ id: string; email: string | null; user_id: string | null }>(
      `SELECT g.id, g.email, g.user_id FROM app.guardian g JOIN app.guardian_patient gp ON gp.guardian_id = g.id
        WHERE gp.patient_id = $1 AND gp.relationship = 'self' AND g.deleted_at IS NULL`,
      [patientId],
    )
  ).rows[0] ?? null;

/**
 * An adult patient who answers for themself has a record of their own among the guardians (relationship 'self'):
 * it carries the email address they are asked to consent at and sign in with (ADR 0043). Creates it, or brings its
 * name and email up to date. "taken" when another guardian of the patient already uses the address.
 */
async function saveSelf(db: pg.PoolClient, patientId: string, email: string, by: string): Promise<"ok" | "taken"> {
  const p = (await db.query<{ clinic_id: string; full_name: string; preferred_locale: string }>(`SELECT clinic_id, btrim(given_name || ' ' || family_name) AS full_name, preferred_locale FROM app.patient WHERE id = $1`, [patientId])).rows[0]!;
  const own = await selfOf(db, patientId);
  if (await emailTaken(db, patientId, email, own?.id ?? null)) return "taken";
  if (own) {
    // A new address is a new sign-in: the old account no longer opens this record.
    const moved = (own.email ?? "").trim().toLowerCase() !== email.trim().toLowerCase();
    await db.query(`UPDATE app.guardian SET full_name = $2, email = $3, preferred_locale = $4, user_id = CASE WHEN $5 THEN NULL ELSE user_id END WHERE id = $1`, [own.id, p.full_name, email, p.preferred_locale, moved]);
    if (moved) await db.query(`UPDATE app.consent_request SET status = 'cancelled', cancelled_at = now() WHERE patient_id = $1 AND guardian_id = $2 AND status = 'pending'`, [patientId, own.id]);
    return "ok";
  }
  const gid = uuidv7();
  await db.query(`INSERT INTO app.guardian (id, clinic_id, full_name, email, preferred_locale, created_by) VALUES ($1,$2,$3,$4,$5,$6)`, [gid, p.clinic_id, p.full_name, email, p.preferred_locale, by]);
  await db.query(`INSERT INTO app.guardian_patient (guardian_id, patient_id, relationship, is_legal_guardian) VALUES ($1,$2,'self',true)`, [gid, patientId]);
  return "ok";
}

/** Loads everything the patient page shows. Returns null when the user can't see the patient. */
export async function loadPatient(db: pg.PoolClient, id: string): Promise<PatientDetail | null> {
  const { rows } = await db.query(
    `SELECT id, clinic_id, given_name, family_name, to_char(date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
            preferred_locale, status, sex, handedness, alert, colour_vision_deficiency,
            tones_enabled, tone_age_group, music_enabled, consent_all_guardians, work_side,
            needs_guardian, app.is_adult(date_of_birth, clinic_id) AS is_adult,
            opk_speed_hz, opk_fixation, difficulty_level, opk_speed_confirmed_at,
            (SELECT u.full_name FROM app.app_user u WHERE u.id = patient.opk_speed_confirmed_by) AS opk_speed_confirmed_by_name,
            (SELECT g.email FROM app.guardian g JOIN app.guardian_patient gp ON gp.guardian_id = g.id
              WHERE gp.patient_id = patient.id AND gp.relationship = 'self' AND g.deleted_at IS NULL) AS email,
            deleted_at IS NOT NULL AS archived, app.patient_can_play(id) AS can_play
       FROM app.patient WHERE id = $1`,
    [id],
  );
  const p = rows[0];
  if (!p) return null;
  const [team, guardians, consents, consentReqs] = await Promise.all([
    db.query(
      `SELECT t.user_id, u.full_name, t.role
         FROM app.patient_care_team t LEFT JOIN app.app_user u ON u.id = t.user_id
        WHERE t.patient_id = $1 AND t.ended_at IS NULL
        ORDER BY t.role, u.full_name`,
      [id],
    ),
    db.query(
      `SELECT g.id, g.full_name, gp.relationship, gp.is_legal_guardian, g.email, g.phone, g.address, g.preferred_locale,
              g.user_id IS NOT NULL AS has_portal_account,
              COALESCE((SELECT c.decision = 'granted' FROM app.consent c
                         WHERE c.patient_id = gp.patient_id AND c.guardian_id = g.id AND c.purpose = 'treatment'
                         ORDER BY c.signed_at DESC, c.id DESC LIMIT 1), false) AS consented
         FROM app.guardian_patient gp JOIN app.guardian g ON g.id = gp.guardian_id
        WHERE gp.patient_id = $1 AND g.deleted_at IS NULL
        ORDER BY gp.created_at`,
      [id],
    ),
    db.query(
      `SELECT c.purpose, c.decision, c.signed_at, c.signer_name, g.full_name AS guardian_name, u.full_name AS captured_by_name
         FROM app.consent_current c
         LEFT JOIN app.guardian g ON g.id = c.guardian_id
         LEFT JOIN app.app_user u ON u.id = c.captured_by
        WHERE c.patient_id = $1`,
      [id],
    ),
    db.query(
      `SELECT cr.id, cr.guardian_id, cr.guardian_name, cr.guardian_email, cr.status, cr.sent_at, cr.completed_at
         FROM app.consent_request cr
        WHERE cr.patient_id = $1
        ORDER BY cr.created_at DESC`,
      [id],
    ),
  ]);
  return {
    ...p,
    care_team: team.rows.map((r) => ({ ...r, full_name: r.full_name ?? "" })),
    guardians: guardians.rows,
    consents: consents.rows.map((r) => ({ ...r, signed_at: (r.signed_at as Date).toISOString() })),
    consent_requests: consentReqs.rows.map((r) => ({
      ...r,
      sent_at: (r.sent_at as Date).toISOString(),
      completed_at: r.completed_at ? (r.completed_at as Date).toISOString() : null,
    })),
  };
}

export function patientRoutes(pool: pg.Pool, mailer?: Mailer, publicAppUrl?: string) {
  const r = new Hono<Env>();
  const run = <T>(c: Context<Env>, fn: (db: pg.PoolClient) => Promise<T>) => withUser(pool, c.get("user").id, c.get("requestId"), fn);

  // ?clinic=<id> narrows the list to the clinic the user is working in
  // (design doc §4.2). It is a filter only: RLS still decides what is visible,
  // so naming a clinic the user doesn't belong to returns an empty list.
  // ?archived=1 lists archived patients (only managers can see any).
  r.get("/", async (c) => {
    const clinic = c.req.query("clinic");
    if (clinic !== undefined && !UUID.test(clinic)) return c.json({ error: "invalid_clinic" }, 400);
    const archived = c.req.query("archived") === "1";
    // Optional: only the patients on one therapist's care team (a clinic manager looking at one therapist's list).
    const therapist = c.req.query("therapist");
    if (therapist !== undefined && !UUID.test(therapist)) return c.json({ error: "invalid_therapist" }, 400);
    const patients = await run(c, async (db) => {
      const { rows } = await db.query(
        `SELECT p.id, p.clinic_id, p.given_name, p.family_name, to_char(p.date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
                p.status, p.alert IS NOT NULL AND p.alert <> '' AS has_alert, p.deleted_at IS NOT NULL AS archived,
                -- Who the patient is assigned to: the current care team, the primary therapist first.
                ${therapistsOf("p.id")} AS therapists
           FROM app.patient p
          WHERE (p.deleted_at IS NOT NULL) = $2 AND ($1::uuid IS NULL OR p.clinic_id = $1::uuid)
            AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM app.patient_care_team t WHERE t.patient_id = p.id AND t.user_id = $3::uuid AND t.ended_at IS NULL))
          ORDER BY p.family_name, p.given_name
          LIMIT 1000`,
        [clinic ?? null, archived, therapist ?? null],
      );
      // The clinic is recorded only if the user belongs to it, so a made-up id can't write into another clinic's log.
      await db.query(
        `SELECT app.record_audit('list', 'patient', NULL, NULL,
                CASE WHEN app.has_clinic_role($1::uuid, enum_range(NULL::app.member_role)) THEN $1::uuid END)`,
        [clinic ?? null],
      );
      return rows;
    });
    return c.json({ patients });
  });

  r.post("/", async (c) => {
    const body = await parseBody(c, createPatient);
    if (!body.ok) return body.response;
    const input = body.data;
    const me = c.get("user").id;
    const result = await run(c, async (db) => {
      const { rows: roles } = await db.query<{ staff: boolean; manager: boolean }>(
        `SELECT app.has_clinic_role($1, ARRAY['clinic_manager','org_admin','therapist']::app.member_role[]) AS staff,
                app.has_clinic_role($1, ${MANAGERS}) AS manager`,
        [input.clinic_id],
      );
      if (!roles[0]?.staff) return { error: "forbidden" as const };
      const therapist = input.therapist_id ?? me;
      if (therapist !== me && !roles[0].manager) return { error: "forbidden" as const };
      // A clinic whose account is restricted or suspended takes no new patients (migration 0056).
      if ((await db.query<{ s: string }>(`SELECT app.clinic_account_state($1) AS s`, [input.clinic_id])).rows[0]!.s !== "active") return { error: "clinic_restricted" as const };
      if (!input.allow_duplicate) {
        const dup = await db.query<{ d: boolean }>(`SELECT app.patient_duplicate_exists($1,$2,$3,$4) AS d`, [
          input.clinic_id, input.given_name, input.family_name, input.date_of_birth,
        ]);
        if (dup.rows[0]?.d) return { error: "possible_duplicate" as const };
      }
      // Only an adult can answer for themself, and then their own email address is needed (ADR 0043).
      const ownConsent = input.needs_guardian === false;
      if (ownConsent) {
        const adult = (await db.query<{ a: boolean }>(`SELECT app.is_adult($1::date, $2) AS a`, [input.date_of_birth, input.clinic_id])).rows[0]!.a;
        if (!adult) return { error: "not_adult" as const };
        if (!input.email) return { error: "patient_email_required" as const };
      }
      const id = uuidv7();
      // No RETURNING: the creator can't see the row until the care team exists.
      await db.query(
        `INSERT INTO app.patient (id, clinic_id, given_name, family_name, date_of_birth, preferred_locale, sex, handedness, alert, colour_vision_deficiency, needs_guardian, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [id, input.clinic_id, input.given_name, input.family_name, input.date_of_birth, input.preferred_locale,
         input.sex ?? null, input.handedness ?? null, input.alert || null, input.colour_vision_deficiency ?? false, !ownConsent, me],
      );
      await db.query(`INSERT INTO app.patient_care_team (patient_id, user_id, role) VALUES ($1,$2,'primary')`, [id, therapist]);
      if (ownConsent) await saveSelf(db, id, input.email!, me);
      return { id };
    });
    if ("error" in result) return c.json({ error: result.error }, result.error === "forbidden" ? 403 : result.error === "not_adult" || result.error === "patient_email_required" ? 422 : 409);
    return c.json(result, 201);
  });

  r.get("/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const patient = await run(c, async (db) => {
      const p = await loadPatient(db, id);
      if (p) await db.query(`SELECT app.record_audit('view', 'patient', $1, $1)`, [id]);
      return p;
    });
    // Same answer for "doesn't exist" and "not yours", so ids can't be probed.
    return patient ? c.json({ patient }) : notFound(c);
  });

  r.patch("/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const body = await parseBody(c, updatePatient);
    if (!body.ok) return body.response;
    const patch: Record<string, unknown> = { ...body.data };
    // The patient's own email address is not a column: it lives on their own record among the guardians.
    const ownEmail = body.data.email;
    delete patch.email;
    // Not a column: it says the person saving chose a speed above 3 Hz knowingly (ADR 0044).
    const speedConfirmed = body.data.opk_speed_confirmed === true;
    delete patch.opk_speed_confirmed;
    const me = c.get("user").id;
    const patient = await run(c, async (db) => {
      const before = (await db.query<{ needs_guardian: boolean }>(`SELECT needs_guardian FROM app.patient WHERE id = $1 AND deleted_at IS NULL`, [id])).rows[0];
      if (!before) return null;
      const needs = body.data.needs_guardian ?? before.needs_guardian;
      const own = await selfOf(db, id);
      if (!needs) {
        // Answering for themself: only an adult (with the date of birth as it will be), and an email address is needed.
        const adult = (await db.query<{ a: boolean }>(`SELECT app.is_adult(COALESCE($2::date, date_of_birth), clinic_id) AS a FROM app.patient WHERE id = $1`, [id, body.data.date_of_birth ?? null])).rows[0]!.a;
        if (!adult) return "not_adult" as const;
        if (!(ownEmail ?? own?.email)) return "patient_email_required" as const;
        // Checked before anything is written: a refusal must leave the record as it was.
        if (await emailTaken(db, id, (ownEmail ?? own?.email)!, own?.id ?? null)) return "taken" as const;
      }
      if (patch.status === "active") {
        // "Active" only sticks with consent for clinic sessions; otherwise it waits for consent.
        const { rows } = await db.query(`SELECT app.patient_consent_ok($1) AS ok`, [id]);
        patch.status = rows[0]?.ok ? "active" : "pending_consent";
      }
      if ("alert" in patch && !patch.alert) patch.alert = null;
      if ("opk_speed_hz" in patch) {
        // A speed above 3 Hz is stored only with who confirmed it and when; any other speed carries no confirmation.
        const now = (await db.query<{ hz: number | null }>(`SELECT opk_speed_hz AS hz FROM app.patient WHERE id = $1`, [id])).rows[0]?.hz ?? null;
        const hz = (patch.opk_speed_hz as number | null) ?? null;
        // Faster speeds were offered before ADR 0071: a patient may keep one, nobody can choose one.
        if (hz !== null && hz !== now && !speedOffered(hz)) return "opk_speed_too_fast" as const;
        if (speedNeedsConfirmation(hz)) {
          // The same speed saved again (another field of the form changed) keeps its confirmation.
          if (hz === now) delete patch.opk_speed_hz;
          else if (!speedConfirmed) return "opk_speed_unconfirmed" as const;
          else Object.assign(patch, { opk_speed_confirmed_by: me, opk_speed_confirmed_at: new Date().toISOString() });
        } else Object.assign(patch, { opk_speed_confirmed_by: null, opk_speed_confirmed_at: null });
      }
      const cols = Object.keys(patch);
      if (cols.length) {
        const sets = cols.map((k, i) => `${k} = $${i + 2}`).join(", ");
        const res = await db.query(`UPDATE app.patient SET ${sets} WHERE id = $1 AND deleted_at IS NULL`, [id, ...cols.map((k) => patch[k])]);
        if (res.rowCount === 0) return null;
      }
      if (!needs) {
        // After the patient's own columns, so the record carries the name as it is now.
        if ((await saveSelf(db, id, (ownEmail ?? own?.email)!, me)) === "taken") return "taken" as const;
      } else if (own && !before.needs_guardian) {
        // A guardian is needed from now on: the patient's own sign-in no longer opens the record, and requests
        // sent to the patient are withdrawn. The record itself and what was signed stay.
        await db.query(`UPDATE app.guardian SET user_id = NULL WHERE id = $1`, [own.id]);
        await db.query(`UPDATE app.consent_request SET status = 'cancelled', cancelled_at = now() WHERE patient_id = $1 AND guardian_id = $2 AND status = 'pending'`, [id, own.id]);
      }
      return loadPatient(db, id);
    });
    if (patient === "not_adult" || patient === "patient_email_required" || patient === "opk_speed_unconfirmed" || patient === "opk_speed_too_fast") return c.json({ error: patient }, 422);
    if (patient === "taken") return c.json({ error: "guardian_email_taken" }, 409);
    return patient ? c.json({ patient }) : notFound(c);
  });

  // Archive / restore: clinic managers only (enforced by a database trigger).
  for (const [path, archived] of [["/:id/archive", true], ["/:id/restore", false]] as const) {
    r.post(path, async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return notFound(c);
      const ok = await run(c, async (db) => {
        const res = await db.query(
          `UPDATE app.patient SET deleted_at = ${archived ? "now()" : "NULL"} WHERE id = $1 AND (deleted_at IS NULL) = $2`,
          [id, archived],
        );
        return res.rowCount === 1;
      });
      return ok ? c.json({ ok: true }) : notFound(c);
    });
  }

  // ---- Deleting the record (ADR 0036). Asked from inside the child's record, confirmed with the child's full name;
  // a therapist's request waits for a manager; an approved one can be cancelled for 30 days, then it is closed for
  // good. The record is archived, never erased, except one made by mistake that holds nothing clinical.
  r.get("/:id/deletion", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const found = await run(c, async (db) => {
      const role = (await db.query<{ role: string | null }>(`SELECT app.patient_deletion_role($1) AS role`, [id])).rows[0]?.role ?? null;
      if (!role) return null;
      const impact = (await db.query(`SELECT * FROM app.patient_deletion_impact($1)`, [id])).rows[0] ?? null;
      const request = (
        await db.query(
          `SELECT d.status, d.reason, d.requested_at, d.closes_on::text AS closes_on, u.full_name AS requested_by_name, d.requested_by = app.current_user_id() AS mine,
                  (d.status = 'approved' AND d.closes_on < current_date) AS closed_for_good
             FROM app.patient_deletion d LEFT JOIN app.app_user u ON u.id = d.requested_by
            WHERE d.patient_id = $1 AND d.status IN ('requested', 'approved') LIMIT 1`,
          [id],
        )
      ).rows[0] ?? null;
      return { role, impact, request };
    });
    return found ? c.json(found) : c.json({ error: "forbidden" }, 403);
  });

  r.post("/:id/deletion", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const body = (await c.req.json().catch(() => null)) as { confirm?: unknown; reason?: unknown; mistake?: unknown } | null;
    const confirm = typeof body?.confirm === "string" ? body.confirm : "";
    if (!confirm.trim()) return c.json({ error: "confirm_required" }, 400);
    const reason = typeof body?.reason === "string" ? body.reason.slice(0, 500) : null;
    try {
      const status = await run(c, async (db) => (await db.query<{ s: string | null }>(`SELECT app.request_patient_deletion($1, $2, $3, $4) AS s`, [id, confirm, reason, body?.mistake === true])).rows[0]?.s ?? null);
      return status ? c.json({ status }) : c.json({ error: "forbidden" }, 403);
    } catch (err) {
      const e = err as { code?: string; message?: string };
      if (e.code === "22023") return c.json({ error: /mistake/.test(e.message ?? "") ? "not_empty" : "confirm_mismatch" }, 400);
      if (e.code === "23505") return c.json({ error: "already_open" }, 409);
      // Something still points at a record thought to be empty: nothing was erased.
      if (e.code === "23503") return c.json({ error: "not_empty" }, 400);
      throw err;
    }
  });

  r.post("/:id/deletion/decide", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const body = (await c.req.json().catch(() => null)) as { approve?: unknown } | null;
    if (typeof body?.approve !== "boolean") return c.json({ error: "invalid" }, 400);
    const status = await run(c, async (db) => (await db.query<{ s: string | null }>(`SELECT app.decide_patient_deletion($1, $2) AS s`, [id, body.approve])).rows[0]?.s ?? null);
    return status ? c.json({ status }) : c.json({ error: "forbidden" }, 403);
  });

  r.post("/:id/deletion/cancel", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const ok = await run(c, async (db) => (await db.query<{ ok: boolean }>(`SELECT app.cancel_patient_deletion($1) AS ok`, [id])).rows[0]?.ok ?? false);
    return ok ? c.json({ ok: true }) : c.json({ error: "forbidden" }, 403);
  });

  // ---- Guardians

  r.post("/:id/guardians", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const body = await parseBody(c, guardianFields);
    if (!body.ok) return body.response;
    const g = body.data;
    const guardianId = await run(c, async (db) => {
      const { rows } = await db.query(`SELECT clinic_id FROM app.patient WHERE id = $1 AND deleted_at IS NULL`, [id]);
      if (!rows[0]) return null;
      if (g.email && (await emailTaken(db, id, g.email, null))) return "taken" as const;
      const gid = uuidv7();
      await db.query(
        `INSERT INTO app.guardian (id, clinic_id, full_name, email, phone, address, preferred_locale, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [gid, rows[0].clinic_id, g.full_name, g.email || null, g.phone || null, g.address || null, g.preferred_locale, c.get("user").id],
      );
      await db.query(
        `INSERT INTO app.guardian_patient (guardian_id, patient_id, relationship, is_legal_guardian) VALUES ($1,$2,$3,$4)`,
        [gid, id, g.relationship, g.is_legal_guardian],
      );
      return gid;
    });
    if (guardianId === "taken") return c.json({ error: "guardian_email_taken" }, 409);
    return guardianId ? c.json({ id: guardianId }, 201) : notFound(c);
  });

  r.patch("/:id/guardians/:gid", async (c) => {
    const { id, gid } = c.req.param();
    if (!UUID.test(id) || !UUID.test(gid)) return notFound(c);
    const body = await parseBody(c, guardianFields);
    if (!body.ok) return body.response;
    const g = body.data;
    const ok = await run(c, async (db) => {
      // The patient's own record is changed through the patient, never as a guardian.
      if ((await selfOf(db, id))?.id === gid) return "self" as const;
      if (g.email && (await emailTaken(db, id, g.email, gid))) return "taken" as const;
      const link = await db.query(
        `UPDATE app.guardian_patient SET relationship = $3, is_legal_guardian = $4 WHERE guardian_id = $1 AND patient_id = $2`,
        [gid, id, g.relationship, g.is_legal_guardian],
      );
      if (link.rowCount === 0) return false;
      await db.query(`UPDATE app.guardian SET full_name = $2, email = $3, phone = $4, address = $5, preferred_locale = $6 WHERE id = $1`, [
        gid, g.full_name, g.email || null, g.phone || null, g.address || null, g.preferred_locale,
      ]);
      return true;
    });
    if (ok === "taken") return c.json({ error: "guardian_email_taken" }, 409);
    if (ok === "self") return c.json({ error: "patient_record" }, 422);
    return ok ? c.json({ ok: true }) : notFound(c);
  });

  r.delete("/:id/guardians/:gid", async (c) => {
    const { id, gid } = c.req.param();
    if (!UUID.test(id) || !UUID.test(gid)) return notFound(c);
    const ok = await run(c, async (db) => {
      if ((await selfOf(db, id))?.id === gid) return "self" as const;
      return (await db.query(`DELETE FROM app.guardian_patient WHERE guardian_id = $1 AND patient_id = $2`, [gid, id])).rowCount === 1;
    });
    if (ok === "self") return c.json({ error: "patient_record" }, 422);
    return ok ? c.json({ ok: true }) : notFound(c);
  });

  // ---- Portal invites (send a guardian a link to create a parent portal account)

  r.post("/:id/guardians/:gid/portal-invite", async (c) => {
    const { id, gid } = c.req.param();
    if (!UUID.test(id) || !UUID.test(gid)) return notFound(c);
    const result = await run(c, async (db) => {
      // Verify the guardian is linked to this patient and has an email
      const { rows } = await db.query(
        `SELECT g.id, g.email, g.full_name, g.user_id, g.clinic_id, g.preferred_locale,
                cl.name AS clinic_name
           FROM app.guardian g
           JOIN app.guardian_patient gp ON gp.guardian_id = g.id AND gp.patient_id = $1
           JOIN app.clinic cl ON cl.id = g.clinic_id
          WHERE g.id = $2 AND g.deleted_at IS NULL`,
        [id, gid],
      );
      if (!rows[0]) return { error: "not_found" as const };
      const guardian = rows[0];
      // While a guardian is needed, the patient has no sign-in of their own (ADR 0043).
      if ((await db.query(`SELECT 1 FROM app.guardian_patient gp JOIN app.patient p ON p.id = gp.patient_id WHERE gp.patient_id = $1 AND gp.guardian_id = $2 AND gp.relationship = 'self' AND p.needs_guardian`, [id, gid])).rows.length) return { error: "guardian_required" as const };
      if (guardian.user_id) return { error: "already_registered" as const };
      if (!guardian.email) return { error: "no_email" as const };

      // Check if a user with this email already exists on the platform.
      // If so, link the guardian to the existing account immediately — no invite needed.
      const { rows: existing } = await db.query(
        `SELECT id FROM app.app_user WHERE email = $1`,
        [guardian.email],
      );
      if (existing[0]) {
        await db.query(`UPDATE app.guardian SET user_id = $1 WHERE id = $2`, [existing[0].id, gid]);
        return { linked: true as const, guardian_email: guardian.email, guardian_name: guardian.full_name };
      }

      // No existing account — create an invite for the guardian to register
      await db.query(
        `UPDATE app.portal_invite SET status = 'cancelled' WHERE guardian_id = $1 AND status = 'pending'`,
        [gid],
      );

      const inviteId = uuidv7();
      const { rows: invites } = await db.query(
        `INSERT INTO app.portal_invite (id, guardian_id, clinic_id, created_by)
         VALUES ($1, $2, $3, app.current_user_id())
         RETURNING token`,
        [inviteId, gid, guardian.clinic_id],
      );

      return {
        invite_id: inviteId,
        token: invites[0].token,
        guardian_email: guardian.email,
        guardian_name: guardian.full_name,
        clinic_name: guardian.clinic_name,
      };
    });

    if ("error" in result) {
      if (result.error === "not_found") return notFound(c);
      if (result.error === "already_registered") return c.json({ error: "already_registered" }, 409);
      if (result.error === "guardian_required") return c.json({ error: "guardian_required" }, 422);
      if (result.error === "no_email") return c.json({ error: "no_email", message: "Guardian needs an email address for a portal invite" }, 422);
    }

    // Auto-linked to existing account — no email needed
    if ("linked" in result) {
      return c.json({ ok: true, linked: true, message: "Guardian already has an account and has been linked automatically." }, 200);
    }

    // New account needed — send the portal invite email
    if (mailer && "token" in result) {
      const portalUrl = `${publicAppUrl ?? "https://next-gen-cyan.vercel.app"}/parent/register/${result.token}`;
      void mailer.sendPortalInvite(result.guardian_email, result.clinic_name, portalUrl, "he");
    }

    return c.json(result, 201);
  });

  // ---- Consent (append-only; the latest row per purpose is current)

  r.get("/:id/consents", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const history = await run(c, async (db) => {
      const seen = await db.query(`SELECT 1 FROM app.patient WHERE id = $1`, [id]);
      if (!seen.rowCount) return null;
      const { rows } = await db.query(
        `SELECT c.id, c.purpose, c.decision, c.signed_at, c.signer_name, c.locale, c.method, c.policy_version,
                g.full_name AS guardian_name, u.full_name AS captured_by_name
           FROM app.consent c
           LEFT JOIN app.guardian g ON g.id = c.guardian_id
           LEFT JOIN app.app_user u ON u.id = c.captured_by
          WHERE c.patient_id = $1 ORDER BY c.signed_at DESC, c.id DESC`,
        [id],
      );
      return rows;
    });
    return history ? c.json({ consents: history }) : notFound(c);
  });

  r.post("/:id/consents", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const body = await parseBody(c, recordConsent);
    if (!body.ok) return body.response;
    const input = body.data;
    const result = await run(c, async (db) => {
      const link = await db.query(
        `SELECT gp.is_legal_guardian, gp.relationship = 'self' AS own, p.needs_guardian FROM app.guardian_patient gp JOIN app.patient p ON p.id = gp.patient_id
          WHERE gp.patient_id = $1 AND gp.guardian_id = $2 AND p.deleted_at IS NULL`,
        [id, input.guardian_id],
      );
      if (!link.rows[0]) return "not_found" as const;
      if (!link.rows[0].is_legal_guardian) return "not_legal_guardian" as const;
      // An adult who answers for themself signs for themself; a patient who needs a guardian does not (ADR 0043).
      if (link.rows[0].own && link.rows[0].needs_guardian) return "guardian_required" as const;
      if (!link.rows[0].own && !link.rows[0].needs_guardian) return "patient_signs" as const;
      for (const purpose of CONSENT_PURPOSES) {
        const decision = input.decisions[purpose];
        if (!decision) continue;
        await db.query(
          `INSERT INTO app.consent (patient_id, guardian_id, purpose, decision, policy_version, method, locale, signer_name, captured_by, record_hash)
           VALUES ($1,$2,$3,$4,$5,'in_clinic_esign',$6,$7,app.current_user_id(),'\\x')`,
          [id, input.guardian_id, purpose, decision, CONSENT_POLICY_VERSION, input.locale, input.signer_name],
        );
      }
      return loadPatient(db, id);
    });
    if (result === "not_found" || result === null) return notFound(c);
    if (result === "not_legal_guardian" || result === "guardian_required" || result === "patient_signs") return c.json({ error: result }, 422);
    return c.json({ patient: result }, 201);
  });

  // ---- Consent requests (email-based consent flow)
  if (mailer) {
    registerConsentRequestRoutes(r, pool, mailer, publicAppUrl);
  }

  return r;
}
