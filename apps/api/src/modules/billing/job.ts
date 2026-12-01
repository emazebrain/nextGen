/**
 * Billing by the clock (ADR 0029; migration 0059). Once in a while the API:
 *   - creates the drafts of last month, once that month is over everywhere (never recalculates or issues one);
 *   - sends the reminders that are due, during office hours in each clinic's time zone.
 * Each half can be switched off in Billing settings. It never issues a statement and never restricts a clinic.
 *
 * It acts as a system user that has no sign-in account. Like every request it runs inside withUser, so row-level
 * security and the audit log treat it as that user. With several API instances only the one that claims the job
 * runs it. Nothing about patients is logged or emailed.
 */
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { withUser } from "../../context.ts";
import type { Mailer } from "../../email.ts";
import { dueNotices, sendDueNotices, type Runner } from "./follow-up.ts";
import { createDrafts } from "./statements.ts";

/** The system user the job acts as. A fixed id, so every environment has the same one. */
export const BILLING_JOB_USER = "00000000-0000-7000-8000-0000b1111e00";
const JOB_EMAIL = "billing-job@system.invalid";

export interface BillingJobResult {
  ran: boolean;
  drafts: number;
  reminders: number;
}

/** Makes sure the system user exists and may act for the platform. False when there is no organisation yet. */
async function ensureJobUser(pool: pg.Pool): Promise<boolean> {
  await pool.query(
    `INSERT INTO app.app_user (id, email, full_name, kind, status) VALUES ($1, $2, 'Billing (automatic)', 'system', 'active') ON CONFLICT (id) DO NOTHING`,
    [BILLING_JOB_USER, JOB_EMAIL],
  );
  const made = await pool.query(
    `INSERT INTO app.membership (user_id, organization_id, role, status)
     SELECT $1, o.id, 'platform_admin', 'active' FROM (SELECT id FROM app.organization ORDER BY created_at LIMIT 1) o
      WHERE NOT EXISTS (SELECT 1 FROM app.membership m WHERE m.user_id = $1 AND m.role = 'platform_admin' AND m.status = 'active')
     RETURNING 1`,
    [BILLING_JOB_USER],
  );
  if (made.rowCount) return true;
  return (await pool.query(`SELECT 1 FROM app.membership WHERE user_id = $1 AND role = 'platform_admin' AND status = 'active'`, [BILLING_JOB_USER])).rows.length > 0;
}

export async function runBillingJob(pool: pg.Pool, mailer: Mailer | undefined, publicAppUrl: string | undefined): Promise<BillingJobResult> {
  const idle = { ran: false, drafts: 0, reminders: 0 };
  if (!(await ensureJobUser(pool))) return idle;
  // One request id for the whole run, so its audit entries can be read together.
  const requestId = randomUUID();
  const run: Runner = (fn) => withUser(pool, BILLING_JOB_USER, requestId, fn);
  // Claim the job: another instance that holds a fresh claim is already running it.
  const claim = await run(async (db) =>
    (await db.query<{ auto_drafts: boolean; auto_reminders: boolean; last_month: string }>(
      `UPDATE app.billing_settings SET job_claimed_until = now() + interval '15 minutes'
        WHERE job_claimed_until IS NULL OR job_claimed_until < now()
    RETURNING auto_drafts, auto_reminders, to_char(date_trunc('month', now()) - interval '1 month', 'YYYY-MM') AS last_month`,
    )).rows[0],
  );
  if (!claim) return idle;
  let drafts = 0;
  let reminders = 0;
  try {
    if (claim.auto_drafts) {
      const made = await run((db) => createDrafts(db, claim.last_month, { clinicId: null, recalculate: false }));
      if (made !== "month_open") drafts = made.created;
    }
    if (claim.auto_reminders) {
      const due = await run((db) => dueNotices(db, true));
      reminders = await sendDueNotices(run, mailer, publicAppUrl ?? "https://app.emazebrain.com", due);
    }
  } finally {
    await run((db) => db.query(`UPDATE app.billing_settings SET job_claimed_until = NULL, job_last_run_at = now(), job_last_result = $1::jsonb`, [JSON.stringify({ drafts, reminders })]));
  }
  return { ran: true, drafts, reminders };
}

/** Starts the job: a first run shortly after start-up, then every half hour. A failed run is logged and tried again. */
export function startBillingJob(pool: pg.Pool, mailer: Mailer | undefined, publicAppUrl: string | undefined): () => void {
  const tick = () =>
    runBillingJob(pool, mailer, publicAppUrl)
      .then((r) => {
        if (r.drafts || r.reminders) console.log(`[billing-job] drafts created: ${r.drafts}, reminders sent: ${r.reminders}`);
      })
      .catch((err: unknown) => console.error("[billing-job] failed:", err instanceof Error ? err.message : "unknown error"));
  const first = setTimeout(tick, 60_000);
  const every = setInterval(tick, 30 * 60_000);
  first.unref();
  every.unref();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
