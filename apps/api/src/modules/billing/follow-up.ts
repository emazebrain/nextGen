/**
 * What follows an unpaid statement (billing design document, "Missed payments"; migration 0055): the reminders that
 * are due, the clinics to call, the contact log, and more time on a statement. For the platform admin only.
 *
 * Nothing is sent by a clock: the reminders that are due are listed, and go out when the platform admin sends them
 * (ADR 0027). An email goes only to the billing contact of a clinic that is shown billing, never while reminders are
 * paused for the clinic or a promised payment date is still ahead, and never twice for the same stage and due date.
 */
import type { Context, Hono } from "hono";
import type pg from "pg";
import { z } from "zod";
import type { Env } from "../../context.ts";
import { billingNote, type Mailer, type StatementEmail } from "../../email.ts";
import { STATEMENT_COLS, STATEMENT_MONEY } from "./statements.ts";

type C = Context<Env>;
type Run = <T>(c: C, fn: (db: pg.PoolClient) => Promise<T>) => Promise<T>;
/** Runs a piece of database work as the acting user (the signed-in admin, or the billing job's system user). */
export type Runner = <T>(fn: (db: pg.PoolClient) => Promise<T>) => Promise<T>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const contactBody = z
  .object({
    contacted_on: z.string().regex(DAY),
    channel: z.enum(["call", "email", "message", "other"]),
    person: z.string().trim().max(120).optional(),
    outcome: z.enum(["no_answer", "promised", "disputes", "plan_requested", "paid", "other"]),
    promised_date: z.string().regex(DAY).optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .strict()
  .refine((b) => (b.outcome === "promised") === (b.promised_date !== undefined));
const accountBody = z.object({ state: z.enum(["active", "restricted", "suspended"]), reason: z.string().trim().min(1).max(500) }).strict();
const planBody = z
  .object({ instalments: z.array(z.object({ due_date: z.string().regex(DAY), amount_cents: z.number().int().min(1).max(1_000_000_000) }).strict()).min(2).max(24) })
  .strict();
const endPlanBody = z.object({ reason: z.string().trim().min(1).max(500) }).strict();
const extendBody = z.object({ due_date: z.string().regex(DAY), reason: z.string().trim().min(1).max(500) }).strict();

export interface NoticeInput extends Omit<StatementEmail, "url"> {
  kind: NonNullable<StatementEmail["kind"]>;
  /** What makes this notice unique beside the statement and the kind: the due date it is about, or the payment. */
  ref: string;
  statementId: string;
  clinicId: string;
  to: string;
}

/** Sends one billing email and records it, unless the same one was recorded before. True when it was delivered. */
export async function sendStatementEmail(run: Runner, mailer: Mailer | undefined, appUrl: string, n: NoticeInput): Promise<boolean> {
  if (!mailer?.sendStatementReady) return false;
  const already = await run(async (db) => (await db.query(`SELECT 1 FROM app.billing_notice WHERE statement_id = $1 AND kind = $2 AND ref = $3`, [n.statementId, n.kind, n.ref])).rows.length > 0);
  if (already) return false;
  const { ref: _ref, statementId, clinicId, to, ...info } = n;
  const delivered = await mailer.sendStatementReady(to, { ...info, url: `${appUrl}/billing/statements/${statementId}` }).catch(() => false);
  await run((db) =>
    db.query(`INSERT INTO app.billing_notice (clinic_id, statement_id, kind, to_email, delivered, ref) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`, [clinicId, statementId, n.kind, to, delivered, n.ref]),
  );
  return delivered;
}

interface DueNotice {
  statement_id: string;
  clinic_id: string;
  clinic_name: string;
  kind: "reminder" | "overdue" | "final";
  number: string;
  month: string;
  total_cents: number;
  balance_cents: number;
  due_date: string;
  days_overdue: number;
  restrict_date: string;
  contact_email: string;
  locale: string;
}

/**
 * The reminders that should go out today and have not: one per statement, the furthest stage it has reached.
 * `officeHours`: only clinics where it is now between 9:00 and 17:00 (the job does not email at night).
 */
export async function dueNotices(db: pg.PoolClient, officeHours = false): Promise<DueNotice[]> {
  const { rows } = await db.query<DueNotice>(
    `WITH q AS (
       SELECT ${STATEMENT_COLS}, m.due AS due_on, cl.name AS clinic_name, o.default_locale::text AS locale,
              -- The billing contact, or the clinic's manager when none is set (migration 0058).
              app.billing_contact_email(s.clinic_id) AS contact_email,
              -- The clinic's own day counts where it has them, else the platform's.
              COALESCE(b.remind_before_days, g.remind_before_days) AS remind_before_days, COALESCE(b.overdue_after_days, g.overdue_after_days) AS overdue_after_days,
              COALESCE(b.final_notice_days, g.final_notice_days) AS final_notice_days, COALESCE(b.restrict_days, g.restrict_days) AS restrict_days
         FROM app.billing_statement s ${STATEMENT_MONEY}
         JOIN app.clinic cl ON cl.id = s.clinic_id JOIN app.organization o ON o.id = cl.organization_id
         JOIN app.clinic_billing b ON b.clinic_id = s.clinic_id AND b.visible_to_clinic
         CROSS JOIN app.billing_settings g
        WHERE s.state = 'issued'
          AND (NOT $1::boolean OR extract(hour FROM now() AT TIME ZONE cl.timezone) BETWEEN 9 AND 16)
          AND (b.reminders_paused_until IS NULL OR b.reminders_paused_until < current_date)
          -- A promised payment date still ahead pauses the reminders.
          AND NOT COALESCE((SELECT k.outcome = 'promised' AND k.promised_date >= current_date FROM app.billing_contact_log k WHERE k.clinic_id = s.clinic_id ORDER BY k.created_at DESC LIMIT 1), false)
     ), staged AS (
       SELECT q.id AS statement_id, q.clinic_id, q.clinic_name, q.number, q.month, q.total_cents, q.balance_cents, q.due_date, q.days_overdue, q.contact_email, q.locale,
              to_char(q.due_on + q.restrict_days, 'YYYY-MM-DD') AS restrict_date,
              CASE WHEN q.days_overdue >= q.final_notice_days THEN 'final'
                   WHEN q.days_overdue >= q.overdue_after_days THEN 'overdue'
                   WHEN q.days_overdue = 0 AND current_date >= q.due_on - q.remind_before_days THEN 'reminder' END AS kind
         FROM q
        WHERE q.balance_cents > 0 AND q.contact_email IS NOT NULL
     )
     SELECT * FROM staged t
      WHERE t.kind IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM app.billing_notice n WHERE n.statement_id = t.statement_id AND n.kind = t.kind AND n.ref = t.due_date)
      ORDER BY t.days_overdue DESC, t.clinic_name`,
    [officeHours],
  );
  return rows;
}

/** Sends every reminder in the list; each is recorded and never sent twice. Returns how many were delivered. */
export async function sendDueNotices(run: Runner, mailer: Mailer | undefined, appUrl: string, due: DueNotice[]): Promise<number> {
  let sent = 0;
  for (const n of due) {
    const ok = await sendStatementEmail(run, mailer, appUrl, {
      kind: n.kind, ref: n.due_date, statementId: n.statement_id, clinicId: n.clinic_id, to: n.contact_email, clinicName: n.clinic_name, month: n.month, number: n.number,
      totalCents: n.total_cents, balanceCents: n.balance_cents, dueDate: n.due_date, locale: n.locale, ...(n.kind === "final" ? { restrictDate: n.restrict_date } : {}),
    });
    if (ok) sent++;
  }
  return sent;
}

export function followUpRoutes(r: Hono<Env>, run: Run, mailer: Mailer | undefined, appUrl: string) {
  // What needs the platform admin today: reminders to send, clinics to call, and clinics awaiting a decision.
  r.get("/follow-up", async (c) => {
    const out = await run(c, async (db) => {
      const reminders = (await dueNotices(db)).map((n) => ({ statement_id: n.statement_id, clinic_id: n.clinic_id, clinic_name: n.clinic_name, kind: n.kind, month: n.month, balance_cents: n.balance_cents, days_overdue: n.days_overdue }));
      const { rows } = await db.query<{
        clinic_id: string; clinic_name: string; organization_name: string; contact_name: string | null; contact_phone: string | null;
        balance_cents: number; overdue_cents: number; days_overdue: number; overdue_statements: number; oldest_due: string;
        last_on: string | null; last_outcome: string | null; last_promised: string | null; promise_ahead: boolean; settled: boolean; account_state: string; follow_days: number; restrict_days: number;
      }>(
        `SELECT cl.id AS clinic_id, cl.name AS clinic_name, o.name AS organization_name, b.contact_name, b.contact_phone, COALESCE(b.account_state, 'active') AS account_state,
                a.balance_cents, a.overdue_cents, a.days_overdue, a.overdue_statements, to_char(a.oldest_due, 'YYYY-MM-DD') AS oldest_due,
                to_char(k.contacted_on, 'YYYY-MM-DD') AS last_on, k.outcome AS last_outcome, to_char(k.promised_date, 'YYYY-MM-DD') AS last_promised,
                COALESCE(k.outcome = 'promised' AND k.promised_date >= current_date, false) AS promise_ahead,
                -- Dealt with for now: someone was reached after the follow-up day, and no promised date has passed.
                d.follow_days, d.restrict_days,
                COALESCE(k.outcome <> 'no_answer' AND k.contacted_on >= a.oldest_due + d.follow_days AND (k.outcome <> 'promised' OR k.promised_date >= current_date), false) AS settled
           FROM (SELECT q.clinic_id, sum(q.balance_cents)::int AS balance_cents, sum(q.balance_cents) FILTER (WHERE q.days_overdue > 0)::int AS overdue_cents,
                        max(q.days_overdue)::int AS days_overdue, count(*) FILTER (WHERE q.days_overdue > 0)::int AS overdue_statements, min(q.due_on) FILTER (WHERE q.days_overdue > 0) AS oldest_due
                   FROM (SELECT ${STATEMENT_COLS}, m.due AS due_on FROM app.billing_statement s ${STATEMENT_MONEY} WHERE s.state = 'issued') q
                  WHERE q.balance_cents > 0 GROUP BY q.clinic_id) a
           JOIN app.clinic cl ON cl.id = a.clinic_id JOIN app.organization o ON o.id = cl.organization_id
           LEFT JOIN app.clinic_billing b ON b.clinic_id = a.clinic_id
           CROSS JOIN app.billing_settings g
           -- The clinic's own day counts where it has them, else the platform's.
           CROSS JOIN LATERAL (SELECT COALESCE(b.follow_up_days, g.follow_up_days) AS follow_days, COALESCE(b.restrict_days, g.restrict_days) AS restrict_days) d
           LEFT JOIN LATERAL (SELECT x.contacted_on, x.outcome, x.promised_date FROM app.billing_contact_log x WHERE x.clinic_id = a.clinic_id ORDER BY x.created_at DESC LIMIT 1) k ON true
          WHERE a.days_overdue >= LEAST(d.follow_days, d.restrict_days)
          ORDER BY (a.overdue_statements >= 2) DESC, a.days_overdue DESC, a.overdue_cents DESC`,
      );
      const view = (x: (typeof rows)[number]) => ({
        clinic_id: x.clinic_id, clinic_name: x.clinic_name, organization_name: x.organization_name, contact_name: x.contact_name, contact_phone: x.contact_phone,
        balance_cents: x.balance_cents, overdue_cents: x.overdue_cents, days_overdue: x.days_overdue, repeated: x.overdue_statements >= 2, account_state: x.account_state,
        last_contact: x.last_on ? { contacted_on: x.last_on, outcome: x.last_outcome, promised_date: x.last_promised } : null,
      });
      // Restricted or suspended, with nothing overdue any more: offered for reactivation, never done automatically.
      const clear = (
        await db.query(
          `SELECT cl.id AS clinic_id, cl.name AS clinic_name, b.account_state
             FROM app.clinic_billing b JOIN app.clinic cl ON cl.id = b.clinic_id
            WHERE b.account_state <> 'active'
              AND NOT EXISTS (SELECT 1 FROM app.billing_statement s ${STATEMENT_MONEY} WHERE s.clinic_id = b.clinic_id AND s.state = 'issued' AND s.total_cents - m.paid_cents - m.credit_cents > 0 AND m.due < current_date)
            ORDER BY lower(cl.name)`,
        )
      ).rows;
      return {
        reminders,
        can_reactivate: clear,
        to_call: rows.filter((x) => !x.settled && x.days_overdue >= x.follow_days && x.days_overdue < x.restrict_days).map(view),
        // Past the last stage: restrict, give more time, or agree a plan. Never automatic.
        awaiting_decision: rows.filter((x) => x.days_overdue >= x.restrict_days && !x.promise_ahead).map(view),
      };
    });
    return c.json(out);
  });

  r.post("/follow-up/send", async (c) => {
    const due = await run(c, (db) => dueNotices(db));
    const sent = await sendDueNotices((fn) => run(c, fn), mailer, appUrl, due);
    return c.json({ due: due.length, sent });
  });

  // The contact log of a clinic: calls and messages about its bill. Never shown to the clinic.
  r.get("/clinics/:id/contacts", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const contacts = await run(c, async (db) =>
      (
        await db.query(
          `SELECT k.id, to_char(k.contacted_on, 'YYYY-MM-DD') AS contacted_on, k.channel, k.person, k.outcome, to_char(k.promised_date, 'YYYY-MM-DD') AS promised_date, k.note, k.created_at, u.full_name AS created_by
             FROM app.billing_contact_log k LEFT JOIN app.app_user u ON u.id = k.created_by WHERE k.clinic_id = $1 ORDER BY k.created_at DESC`,
          [id],
        )
      ).rows,
    );
    return c.json({ contacts });
  });

  r.post("/clinics/:id/contacts", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const parsed = contactBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const b = parsed.data;
    const out = await run(c, async (db) => {
      if (!(await db.query(`SELECT 1 FROM app.clinic WHERE id = $1`, [id])).rows.length) return null;
      const row = (
        await db.query<{ id: string }>(
          `INSERT INTO app.billing_contact_log (clinic_id, contacted_on, channel, person, outcome, promised_date, note, created_by)
           VALUES ($1, $2::date, $3, $4, $5, $6::date, $7, app.current_user_id()) RETURNING id`,
          [id, b.contacted_on, b.channel, b.person || null, b.outcome, b.promised_date ?? null, b.note || null],
        )
      ).rows[0]!;
      await db.query(`SELECT app.record_audit('create', 'billing_contact_log', $1, NULL, $2)`, [row.id, id]);
      return row;
    });
    return out ? c.json(out, 201) : c.json({ error: "not_found" }, 404);
  });

  // Restrict, suspend or reactivate a clinic: the platform admin's decision, with a reason, effective at once.
  r.post("/clinics/:id/account", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const parsed = accountBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const out = await run(c, async (db) => {
      if (!(await db.query(`SELECT 1 FROM app.clinic WHERE id = $1`, [id])).rows.length) return "not_found" as const;
      const now = (await db.query<{ s: string }>(`SELECT app.clinic_account_state($1) AS s`, [id])).rows[0]!.s;
      if (now === parsed.data.state) return "unchanged" as const;
      await db.query(
        `INSERT INTO app.clinic_billing (clinic_id, account_state) VALUES ($1, $2) ON CONFLICT (clinic_id) DO UPDATE SET account_state = EXCLUDED.account_state, updated_at = now()`,
        [id, parsed.data.state],
      );
      await db.query(`INSERT INTO app.billing_account_event (clinic_id, state, reason, created_by) VALUES ($1, $2, $3, app.current_user_id())`, [id, parsed.data.state, parsed.data.reason]);
      await db.query(`SELECT app.record_audit('update', 'clinic_account', $1, NULL, $1)`, [id]);
      // Who to tell: the billing contact (or the manager), only where billing is shown to the clinic.
      return (await db.query<{ email: string | null; clinic_name: string; locale: string }>(
        `SELECT app.billing_contact_email(cl.id) AS email, cl.name AS clinic_name, o.default_locale::text AS locale FROM app.clinic cl JOIN app.organization o ON o.id = cl.organization_id WHERE cl.id = $1`,
        [id],
      )).rows[0]!;
    });
    if (out === "not_found") return c.json({ error: "not_found" }, 404);
    if (out === "unchanged") return c.json({ error: "unchanged" }, 409);
    // What changed and how to resolve it. The reason typed by the admin is not sent.
    const emailed = out.email && mailer?.sendBillingNote
      ? await mailer.sendBillingNote(out.email, billingNote({ kind: "account", clinicName: out.clinic_name, state: parsed.data.state, url: `${appUrl}/billing`, locale: out.locale })).catch(() => false)
      : false;
    return c.json({ ok: true, emailed });
  });

  r.get("/clinics/:id/account", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const out = await run(c, async (db) => ({
      state: (await db.query<{ s: string }>(`SELECT app.clinic_account_state($1) AS s`, [id])).rows[0]!.s,
      events: (
        await db.query(`SELECT e.id, e.state, e.reason, e.created_at, u.full_name AS created_by FROM app.billing_account_event e LEFT JOIN app.app_user u ON u.id = e.created_by WHERE e.clinic_id = $1 ORDER BY e.created_at DESC`, [id])
      ).rows,
    }));
    return c.json(out);
  });

  // A payment plan: what is left to pay, split into dated instalments. Replaces a live plan, if there is one.
  r.post("/statements/:id/plan", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const parsed = planBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const items = [...parsed.data.instalments].sort((a, b) => a.due_date.localeCompare(b.due_date));
    if (new Set(items.map((x) => x.due_date)).size !== items.length) return c.json({ error: "invalid" }, 400);
    const out = await run(c, async (db) => {
      const s = (await db.query<{ clinic_id: string; state: string; balance: number; paid: number; past: boolean }>(
        `SELECT s.clinic_id, s.state, (s.total_cents - m.paid_cents - m.credit_cents) AS balance, (m.paid_cents + m.credit_cents) AS paid, $2::date < current_date AS past
           FROM app.billing_statement s ${STATEMENT_MONEY} WHERE s.id = $1 FOR UPDATE OF s`,
        [id, items[0]!.due_date],
      )).rows[0];
      if (!s) return "not_found" as const;
      if (s.state !== "issued") return "not_issued" as const;
      if (s.past) return "date_past" as const;
      // The instalments must add up to exactly what is left to pay.
      if (items.reduce((n, x) => n + x.amount_cents, 0) !== s.balance) return "wrong_total" as const;
      await db.query(`UPDATE app.billing_plan SET ended_at = now(), ended_by = app.current_user_id(), end_reason = 'Replaced by a new plan' WHERE statement_id = $1 AND ended_at IS NULL`, [id]);
      const plan = (await db.query<{ id: string }>(`INSERT INTO app.billing_plan (clinic_id, statement_id, paid_before_cents, created_by) VALUES ($1, $2, $3, app.current_user_id()) RETURNING id`, [s.clinic_id, id, Math.max(0, s.paid)])).rows[0]!.id;
      for (const x of items) await db.query(`INSERT INTO app.billing_plan_instalment (plan_id, due_date, amount_cents) VALUES ($1, $2::date, $3)`, [plan, x.due_date, x.amount_cents]);
      await db.query(`SELECT app.record_audit('create', 'billing_plan', $1, NULL, $2)`, [plan, s.clinic_id]);
      return { id: plan };
    });
    if (out === "not_found") return c.json({ error: "not_found" }, 404);
    if (typeof out === "string") return c.json({ error: out }, 409);
    return c.json(out, 201);
  });

  // End a plan (not kept to, or agreed otherwise): the statement falls back to its own due date.
  r.post("/statements/:id/plan/end", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const parsed = endPlanBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const ended = await run(c, async (db) => {
      const done = await db.query<{ id: string; clinic_id: string }>(`UPDATE app.billing_plan SET ended_at = now(), ended_by = app.current_user_id(), end_reason = $2 WHERE statement_id = $1 AND ended_at IS NULL RETURNING id, clinic_id`, [id, parsed.data.reason]);
      if (done.rows[0]) await db.query(`SELECT app.record_audit('update', 'billing_plan', $1, NULL, $2)`, [done.rows[0].id, done.rows[0].clinic_id]);
      return done.rowCount;
    });
    return ended ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
  });

  // More time: a new due date with a reason the clinic can read. The stages start again from it.
  r.post("/statements/:id/extend", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const parsed = extendBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const out = await run(c, async (db) => {
      const s = (await db.query<{ clinic_id: string; state: string; later: boolean }>(
        `SELECT s.clinic_id, s.state, $2::date > m.due AS later FROM app.billing_statement s ${STATEMENT_MONEY} WHERE s.id = $1`,
        [id, parsed.data.due_date],
      )).rows[0];
      if (!s) return "not_found" as const;
      if (s.state !== "issued") return "not_issued" as const;
      if (!s.later) return "not_later" as const;
      await db.query(`INSERT INTO app.billing_due_extension (clinic_id, statement_id, due_date, reason, created_by) VALUES ($1, $2, $3::date, $4, app.current_user_id())`, [s.clinic_id, id, parsed.data.due_date, parsed.data.reason]);
      await db.query(`SELECT app.record_audit('update', 'billing_statement', $1, NULL, $2)`, [id, s.clinic_id]);
      return "ok" as const;
    });
    if (out === "not_found") return c.json({ error: "not_found" }, 404);
    if (out !== "ok") return c.json({ error: out }, 409);
    return c.json({ ok: true });
  });
}
