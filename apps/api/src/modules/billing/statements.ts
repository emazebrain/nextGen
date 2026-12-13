/**
 * Statements, payments and credits for the platform admin (billing design document, "Monthly cycle"; migration 0054).
 *
 * A draft is calculated from the month's counts and the clinic's prices and can be recalculated; issuing fixes it,
 * numbers it and sets the due date. Payments are made offline and recorded here. "Partly paid", "overdue" and "paid"
 * are worked out from the due date and what has been recorded.
 *
 * The platform admin never gets patient names: the items behind a statement are returned as therapist names,
 * per-day totals and a count of at-home accounts.
 */
import type { Context, Hono } from "hono";
import type pg from "pg";
import { z } from "zod";
import type { Env } from "../../context.ts";
import type { Mailer } from "../../email.ts";
import { CLINIC_SQL, firstBilledMonth, monthFor, monthStart, type ClinicRow } from "./routes.ts";
import { followUpRoutes, sendStatementEmail } from "./follow-up.ts";

// Not imported from routes.ts: that module imports this one, and the schemas below are built as this module loads.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type C = Context<Env>;
type Run = <T>(c: C, fn: (db: pg.PoolClient) => Promise<T>) => Promise<T>;

/**
 * A statement with what has been paid and credited and where it stands. `s` is app.billing_statement.
 * status: draft · issued · partly_paid · overdue · paid · void. Always used together with STATEMENT_MONEY (alias m).
 */
export const STATEMENT_COLS = `s.id, s.clinic_id, to_char(s.month, 'YYYY-MM') AS month, s.state, s.number, s.package_name, s.price, s.terms_days, s.counts, s.total_cents,
       s.vat_number, s.calculated_at, s.issued_at, to_char(m.due, 'YYYY-MM-DD') AS due_date, to_char(s.due_date, 'YYYY-MM-DD') AS first_due_date, s.voided_at, s.void_reason,
       m.on_plan, m.paid_cents, m.credit_cents, (s.total_cents - m.paid_cents - m.credit_cents) AS balance_cents,
       CASE WHEN s.state <> 'issued' THEN s.state
            WHEN s.total_cents - m.paid_cents - m.credit_cents <= 0 THEN 'paid'
            WHEN m.due < current_date THEN 'overdue'
            WHEN m.paid_cents + m.credit_cents > 0 THEN 'partly_paid'
            ELSE 'issued' END AS status,
       CASE WHEN s.state = 'issued' AND s.total_cents - m.paid_cents - m.credit_cents > 0 AND m.due < current_date THEN current_date - m.due ELSE 0 END AS days_overdue`;
export const STATEMENT_MONEY = `CROSS JOIN LATERAL (
         SELECT COALESCE((SELECT sum(p.amount_cents) FROM app.billing_payment p WHERE p.statement_id = s.id), 0)::int AS paid_cents,
                COALESCE((SELECT sum(k.amount_cents) FROM app.billing_credit k WHERE k.statement_id = s.id), 0)::int AS credit_cents,
                -- The due date that counts: the next unpaid instalment of a payment plan, else the newest "more time"
                -- given, else the statement's own (app.statement_due, migration 0057).
                app.statement_due(s.id) AS due,
                EXISTS (SELECT 1 FROM app.billing_plan pl WHERE pl.statement_id = s.id AND pl.ended_at IS NULL) AS on_plan) m`;

/** The live payment plan of a statement, with which instalments the payments so far cover. Null when there is none. */
export async function loadPlan(db: pg.PoolClient, statementId: string) {
  const plan = (await db.query<{ id: string; created_at: string; paid_since: number }>(
    `SELECT pl.id, pl.created_at,
            (COALESCE((SELECT sum(p.amount_cents) FROM app.billing_payment p WHERE p.statement_id = pl.statement_id), 0)
           + COALESCE((SELECT sum(k.amount_cents) FROM app.billing_credit k WHERE k.statement_id = pl.statement_id), 0) - pl.paid_before_cents)::int AS paid_since
       FROM app.billing_plan pl WHERE pl.statement_id = $1 AND pl.ended_at IS NULL`,
    [statementId],
  )).rows[0];
  if (!plan) return null;
  const rows = (await db.query<{ due_date: string; amount_cents: number; late: boolean }>(
    `SELECT to_char(due_date, 'YYYY-MM-DD') AS due_date, amount_cents, due_date < current_date AS late FROM app.billing_plan_instalment WHERE plan_id = $1 ORDER BY due_date`,
    [plan.id],
  )).rows;
  let covered = 0;
  const instalments = rows.map((x) => {
    covered += x.amount_cents;
    const paid = plan.paid_since >= covered;
    return { due_date: x.due_date, amount_cents: x.amount_cents, paid, late: !paid && x.late };
  });
  return { id: plan.id, created_at: plan.created_at, instalments };
}

export const LINE_COLS = `id, kind, description, quantity, unit, from_minute, to_minute, amount_cents, discount`;
export const PAYMENT_COLS = `p.id, p.statement_id, to_char(p.paid_on, 'YYYY-MM-DD') AS paid_on, p.amount_cents, p.method, p.reference, p.note, p.reverses, p.created_at,
       EXISTS (SELECT 1 FROM app.billing_payment x WHERE x.reverses = p.id) AS reversed`;
export const CREDIT_COLS = `k.id, k.statement_id, k.amount_cents, k.reason, k.created_at`;

const MANUAL = ["credit", "charge", "note"] as const;
const newLine = z
  .object({ kind: z.enum(MANUAL), description: z.string().trim().min(1).max(300), amount_cents: z.number().int().min(0).max(100_000_000).default(0) })
  .strict();
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const newPayment = z
  .object({
    paid_on: z.string().regex(DAY),
    amount_cents: z.number().int().min(1).max(1_000_000_000),
    method: z.enum(["bank_transfer", "card", "cheque", "cash", "other"]),
    reference: z.string().trim().max(120).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
const newCredit = z.object({ amount_cents: z.number().int().min(1).max(1_000_000_000), reason: z.string().trim().min(1).max(500) }).strict();
const voidBody = z.object({ reason: z.string().trim().min(1).max(500) }).strict();
const issueBody = z.object({ ids: z.array(z.string().regex(UUID)).min(1).max(500) }).strict();
const draftsBody = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), clinic_id: z.string().regex(UUID).optional() }).strict();

/** Writes a draft's calculated lines and the items behind them from the month as it stands now; manual lines stay. */
export async function calculate(db: pg.PoolClient, statementId: string, clinic: ClinicRow, monthIso: string): Promise<"ok" | "no_package"> {
  const m = await monthFor(db, clinic, monthIso, "0000-00");
  if (!m.package) return "no_package";
  await db.query(`DELETE FROM app.billing_statement_line WHERE statement_id = $1 AND kind NOT IN ('credit', 'charge', 'note')`, [statementId]);
  await db.query(`DELETE FROM app.billing_statement_detail WHERE statement_id = $1`, [statementId]);
  let position = 0;
  for (const l of m.lines) {
    await db.query(
      // quantity is a whole number in the table; a discount's exact value is kept in its own copy.
      `INSERT INTO app.billing_statement_line (statement_id, position, kind, quantity, unit, from_minute, to_minute, amount_cents, discount) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
      [statementId, position++, l.kind, Math.round(l.quantity), l.unit ?? null, l.from_minute ?? null, l.to_minute ?? null, l.amount_cents, l.discount ? JSON.stringify(l.discount) : null],
    );
  }
  await db.query(
    `INSERT INTO app.billing_statement_detail (statement_id, kind, user_id, full_name, day)
     SELECT $1, 'therapist', t.user_id, t.full_name, t.first_day FROM app.billing_month_therapists($2, $3::date) t`,
    [statementId, clinic.clinic_id, monthIso],
  );
  await db.query(
    `INSERT INTO app.billing_statement_detail (statement_id, kind, patient_id, planned_session_id, day, play_seconds, minutes)
     SELECT $1, 'session', x.patient_id, x.planned_session_id, x.day, x.play_seconds, x.minutes FROM app.billing_month_sessions($2, $3::date) x`,
    [statementId, clinic.clinic_id, monthIso],
  );
  await db.query(
    `INSERT INTO app.billing_statement_detail (statement_id, kind, patient_id, assignment_id, day, to_day)
     SELECT $1, 'home', h.patient_id, h.assignment_id, h.from_day, h.to_day FROM app.billing_month_home($2, $3::date) h`,
    [statementId, clinic.clinic_id, monthIso],
  );
  await db.query(
    `UPDATE app.billing_statement s
        SET package_name = $2, price = $3::jsonb, terms_days = $4, counts = $5::jsonb, calculated_at = now(),
            total_cents = COALESCE((SELECT sum(l.amount_cents) FROM app.billing_statement_line l WHERE l.statement_id = s.id), 0)
      WHERE s.id = $1`,
    [statementId, m.package.name, JSON.stringify(m.package.price), m.package.terms_days, JSON.stringify(m.usage)],
  );
  return "ok";
}

const retotal = (db: pg.PoolClient, id: string) =>
  db.query(`UPDATE app.billing_statement s SET total_cents = COALESCE((SELECT sum(l.amount_cents) FROM app.billing_statement_line l WHERE l.statement_id = s.id), 0) WHERE s.id = $1`, [id]);

/**
 * Creates the drafts of a month that has ended: one per billed clinic. Safe to run again: with `recalculate` a clinic
 * with a draft is recalculated (the admin's button), without it the draft is left as it is (the job); a clinic whose
 * statement is already issued is always left alone. "month_open" while the month is not over everywhere.
 */
export async function createDrafts(db: pg.PoolClient, month: string, opts: { clinicId: string | null; recalculate: boolean }) {
  const monthIso = `${month}-01`;
  // The month must be over everywhere: a clinic's month is cut in its own time zone.
  const open = (await db.query<{ open: boolean }>(`SELECT ($1::date + interval '1 month') > (now() - interval '14 hours') AS open`, [monthIso])).rows[0]!.open;
  if (open) return "month_open" as const;
  const first = await firstBilledMonth(db);
  const { rows } = await db.query<ClinicRow>(`${CLINIC_SQL} WHERE c.status = 'active' AND c.deleted_at IS NULL AND ($1::uuid IS NULL OR c.id = $1) ORDER BY lower(o.name), lower(c.name)`, [opts.clinicId]);
  const result = { created: 0, recalculated: 0, skipped: 0 };
  for (const clinic of rows) {
    const billed = !clinic.not_billed && month >= first && (!clinic.billing_start || month >= clinic.billing_start);
    const live = (await db.query<{ id: string; state: string }>(`SELECT id, state FROM app.billing_statement WHERE clinic_id = $1 AND month = $2::date AND state <> 'void'`, [clinic.clinic_id, monthIso])).rows[0];
    if (!billed || live?.state === "issued" || (live && !opts.recalculate)) {
      result.skipped++;
      continue;
    }
    let id = live?.id;
    if (!id) {
      id = (
        await db.query<{ id: string }>(
          `INSERT INTO app.billing_statement (clinic_id, month, package_name, price, terms_days, counts, total_cents) VALUES ($1, $2::date, '', '{}'::jsonb, 14, '{}'::jsonb, 0) RETURNING id`,
          [clinic.clinic_id, monthIso],
        )
      ).rows[0]!.id;
    }
    if ((await calculate(db, id, clinic, monthIso)) === "no_package") {
      // No price list to calculate with: leave no half-made draft behind.
      await db.query(`DELETE FROM app.billing_statement_line WHERE statement_id = $1`, [id]);
      await db.query(`DELETE FROM app.billing_statement WHERE id = $1`, [id]);
      result.skipped++;
    } else if (live) result.recalculated++;
    else result.created++;
  }
  if (result.created || result.recalculated) await db.query(`SELECT app.record_audit('create', 'billing_statement', NULL)`);
  return result;
}

export function statementAdminRoutes(r: Hono<Env>, run: Run, mailer: Mailer | undefined, publicAppUrl: string | undefined) {
  const appUrl = publicAppUrl ?? "https://app.emazebrain.com";

  // Create (or recalculate) the drafts of a month that has ended: one per billed clinic. Safe to run again: a
  // clinic with a draft is recalculated, a clinic whose statement is already issued is left alone.
  r.post("/drafts", async (c) => {
    const parsed = draftsBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const monthIso = `${parsed.data.month}-01`;
    const out = await run(c, (db) => createDrafts(db, parsed.data.month, { clinicId: parsed.data.clinic_id ?? null, recalculate: true }));
    if (out === "month_open") return c.json({ error: "month_open" }, 409);
    return c.json(out);
  });

  // Statements of a month (all clinics) or of one clinic (all months), newest first.
  r.get("/statements", async (c) => {
    const clinic = c.req.query("clinic");
    const m = c.req.query("month") !== undefined ? monthStart(c.req.query("month")) : null;
    if (clinic !== undefined && !UUID.test(clinic)) return c.json({ error: "invalid" }, 400);
    if (c.req.query("month") !== undefined && !m) return c.json({ error: "invalid_month" }, 400);
    const rows = await run(c, async (db) =>
      (
        await db.query(
          `SELECT ${STATEMENT_COLS}, cl.name AS clinic_name, o.name AS organization_name,
                  -- The live statement of the month before, to show an unusual change.
                  (SELECT x.total_cents FROM app.billing_statement x WHERE x.clinic_id = s.clinic_id AND x.month = (s.month - interval '1 month')::date AND x.state <> 'void') AS previous_total_cents
             FROM app.billing_statement s ${STATEMENT_MONEY}
             JOIN app.clinic cl ON cl.id = s.clinic_id JOIN app.organization o ON o.id = cl.organization_id
            WHERE ($1::uuid IS NULL OR s.clinic_id = $1) AND ($2::date IS NULL OR s.month = $2::date)
            ORDER BY s.month DESC, lower(o.name), lower(cl.name), s.created_at DESC`,
          [clinic ?? null, m],
        )
      ).rows,
    );
    return c.json({ statements: rows });
  });

  // What is owed across all clinics, by how late it is.
  r.get("/receivables", async (c) => {
    const out = await run(c, async (db) => {
      const { rows } = await db.query<{ clinic_id: string; clinic_name: string; organization_name: string; balance_cents: number; overdue_cents: number; days_overdue: number; statements: number }>(
        `SELECT cl.id AS clinic_id, cl.name AS clinic_name, o.name AS organization_name,
                sum(q.balance_cents)::int AS balance_cents, sum(CASE WHEN q.days_overdue > 0 THEN q.balance_cents ELSE 0 END)::int AS overdue_cents,
                max(q.days_overdue)::int AS days_overdue, count(*)::int AS statements
           FROM (SELECT ${STATEMENT_COLS} FROM app.billing_statement s ${STATEMENT_MONEY} WHERE s.state = 'issued') q
           JOIN app.clinic cl ON cl.id = q.clinic_id JOIN app.organization o ON o.id = cl.organization_id
          WHERE q.balance_cents > 0
          GROUP BY cl.id, cl.name, o.name
          ORDER BY max(q.days_overdue) DESC, sum(q.balance_cents) DESC`,
      );
      // The standard ageing groups (design document, "Seeing who has missed payments").
      const buckets = (
        await db.query<{ not_due: number; d1_30: number; d31_60: number; d61: number }>(
          `SELECT COALESCE(sum(q.balance_cents) FILTER (WHERE q.days_overdue = 0), 0)::int AS not_due,
                  COALESCE(sum(q.balance_cents) FILTER (WHERE q.days_overdue BETWEEN 1 AND 30), 0)::int AS d1_30,
                  COALESCE(sum(q.balance_cents) FILTER (WHERE q.days_overdue BETWEEN 31 AND 60), 0)::int AS d31_60,
                  COALESCE(sum(q.balance_cents) FILTER (WHERE q.days_overdue > 60), 0)::int AS d61
             FROM (SELECT ${STATEMENT_COLS} FROM app.billing_statement s ${STATEMENT_MONEY} WHERE s.state = 'issued') q
            WHERE q.balance_cents > 0`,
        )
      ).rows[0]!;
      return { clinics: rows, buckets, outstanding_cents: rows.reduce((n, x) => n + x.balance_cents, 0), overdue_cents: rows.reduce((n, x) => n + x.overdue_cents, 0) };
    });
    return c.json(out);
  });

  async function load(db: pg.PoolClient, id: string) {
    const st = (
      await db.query(
        `SELECT ${STATEMENT_COLS}, cl.name AS clinic_name, o.name AS organization_name
           FROM app.billing_statement s ${STATEMENT_MONEY}
           JOIN app.clinic cl ON cl.id = s.clinic_id JOIN app.organization o ON o.id = cl.organization_id
          WHERE s.id = $1`,
        [id],
      )
    ).rows[0];
    if (!st) return null;
    const lines = (await db.query(`SELECT ${LINE_COLS} FROM app.billing_statement_line WHERE statement_id = $1 ORDER BY position, id`, [id])).rows;
    const therapists = (await db.query(`SELECT user_id, full_name, to_char(day, 'YYYY-MM-DD') AS first_day FROM app.billing_statement_detail WHERE statement_id = $1 AND kind = 'therapist' ORDER BY full_name`, [id])).rows;
    // Per day only: the platform admin does not need to see which patient played.
    const days = (
      await db.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, count(*)::int AS sessions, sum(minutes)::int AS minutes FROM app.billing_statement_detail WHERE statement_id = $1 AND kind = 'session' GROUP BY day ORDER BY day`, [id])
    ).rows;
    const payments = (await db.query(`SELECT ${PAYMENT_COLS}, u.full_name AS recorded_by FROM app.billing_payment p LEFT JOIN app.app_user u ON u.id = p.recorded_by WHERE p.statement_id = $1 ORDER BY p.created_at`, [id])).rows;
    const credits = (await db.query(`SELECT ${CREDIT_COLS}, u.full_name AS created_by FROM app.billing_credit k LEFT JOIN app.app_user u ON u.id = k.created_by WHERE k.statement_id = $1 ORDER BY k.created_at`, [id])).rows;
    const notices = (await db.query(`SELECT kind, to_email, delivered, created_at FROM app.billing_notice WHERE statement_id = $1 ORDER BY created_at`, [id])).rows;
    const extensions = (await db.query(`SELECT to_char(e.due_date, 'YYYY-MM-DD') AS due_date, e.reason, e.created_at FROM app.billing_due_extension e WHERE e.statement_id = $1 ORDER BY e.created_at`, [id])).rows;
    return { ...st, lines, therapists, days, payments, credits, notices, extensions, plan: await loadPlan(db, id) };
  }

  r.get("/statements/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const st = await run(c, (db) => load(db, id));
    return st ? c.json({ statement: st }) : c.json({ error: "not_found" }, 404);
  });

  /** Runs `fn` on a statement in the given state; "not_found" / "not_draft" / "not_issued" otherwise. */
  async function onStatement<T>(c: C, state: "draft" | "issued", fn: (db: pg.PoolClient, s: { id: string; clinic_id: string; month: string }) => Promise<T>) {
    const id = c.req.param("id") ?? "";
    if (!UUID.test(id)) return "not_found" as const;
    return run(c, async (db) => {
      const s = (await db.query<{ id: string; clinic_id: string; month: string; state: string }>(`SELECT id, clinic_id, to_char(month, 'YYYY-MM-DD') AS month, state FROM app.billing_statement WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!s) return "not_found" as const;
      if (s.state !== state) return state === "draft" ? ("not_draft" as const) : ("not_issued" as const);
      return fn(db, s);
    });
  }
  const refuse = (c: C, code: "not_found" | "not_draft" | "not_issued") => c.json({ error: code }, code === "not_found" ? 404 : 409);
  const refused = (v: unknown): v is "not_found" | "not_draft" | "not_issued" => v === "not_found" || v === "not_draft" || v === "not_issued";

  r.post("/statements/:id/recalculate", async (c) => {
    const out = await onStatement(c, "draft", async (db, s) => {
      const clinic = (await db.query<ClinicRow>(`${CLINIC_SQL} WHERE c.id = $1`, [s.clinic_id])).rows[0]!;
      return calculate(db, s.id, clinic, s.month);
    });
    if (refused(out)) return refuse(c, out);
    if (out === "no_package") return c.json({ error: "no_package" }, 409);
    return c.json({ ok: true });
  });

  // A credit, a one-off charge or a note on a draft, before it is issued.
  r.post("/statements/:id/lines", async (c) => {
    const parsed = newLine.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const { kind, description } = parsed.data;
    const amount = kind === "note" ? 0 : kind === "credit" ? -parsed.data.amount_cents : parsed.data.amount_cents;
    if (kind !== "note" && amount === 0) return c.json({ error: "invalid" }, 400);
    const out = await onStatement(c, "draft", async (db, s) => {
      const line = (
        await db.query<{ id: string }>(
          `INSERT INTO app.billing_statement_line (statement_id, position, kind, description, amount_cents)
           VALUES ($1, 1000 + (SELECT count(*) FROM app.billing_statement_line WHERE statement_id = $1), $2, $3, $4) RETURNING id`,
          [s.id, kind, description, amount],
        )
      ).rows[0]!.id;
      await retotal(db, s.id);
      return { id: line };
    });
    if (refused(out)) return refuse(c, out);
    return c.json(out, 201);
  });

  r.delete("/statements/:id/lines/:line", async (c) => {
    const line = c.req.param("line");
    if (!UUID.test(line)) return c.json({ error: "not_found" }, 404);
    const out = await onStatement(c, "draft", async (db, s) => {
      const gone = await db.query(`DELETE FROM app.billing_statement_line WHERE id = $1 AND statement_id = $2 AND kind IN ('credit', 'charge', 'note')`, [line, s.id]);
      await retotal(db, s.id);
      return gone.rowCount ? ("ok" as const) : ("not_found" as const);
    });
    if (refused(out)) return refuse(c, out);
    return c.json({ ok: true });
  });

  r.delete("/statements/:id", async (c) => {
    const out = await onStatement(c, "draft", async (db, s) => {
      await db.query(`DELETE FROM app.billing_statement_line WHERE statement_id = $1`, [s.id]);
      await db.query(`DELETE FROM app.billing_statement_detail WHERE statement_id = $1`, [s.id]);
      await db.query(`DELETE FROM app.billing_statement WHERE id = $1`, [s.id]);
      await db.query(`SELECT app.record_audit('delete', 'billing_statement', $1, NULL, $2)`, [s.id, s.clinic_id]);
      return "ok" as const;
    });
    if (refused(out)) return refuse(c, out);
    return c.json({ ok: true });
  });

  // Issue: the amounts are fixed from here, the statement gets its number and its due date, and the clinic is told
  // (only when billing is switched on for the clinic and it has a billing contact).
  r.post("/statements/issue", async (c) => {
    const parsed = issueBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    interface Issued {
      id: string;
      clinic_id: string;
      clinic_name: string;
      number: string;
      month: string;
      total_cents: number;
      due_date: string;
      email: string | null;
      locale: string;
    }
    const issued = await run(c, async (db) => {
      const done: Issued[] = [];
      for (const id of parsed.data.ids) {
        const row = (
          await db.query<Issued>(
            `UPDATE app.billing_statement s
                SET state = 'issued',
                    number = 'EMB-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('app.billing_statement_seq')::text, 5, '0'),
                    issued_at = now(), issued_by = app.current_user_id(),
                    due_date = (now() AT TIME ZONE cl.timezone)::date + s.terms_days,
                    vat_number = (SELECT b.vat_number FROM app.clinic_billing b WHERE b.clinic_id = s.clinic_id)
               FROM app.clinic cl JOIN app.organization o ON o.id = cl.organization_id
              WHERE s.id = $1 AND s.state = 'draft' AND cl.id = s.clinic_id
          RETURNING s.id, s.clinic_id, cl.name AS clinic_name, s.number, to_char(s.month, 'YYYY-MM') AS month, s.total_cents, to_char(s.due_date, 'YYYY-MM-DD') AS due_date,
                    app.billing_contact_email(s.clinic_id) AS email, o.default_locale::text AS locale`,
            [id],
          )
        ).rows[0];
        if (!row) continue;
        await db.query(`SELECT app.record_audit('update', 'billing_statement', $1, NULL, $2)`, [row.id, row.clinic_id]);
        done.push(row);
      }
      return done;
    });
    // Email after the statements are safely issued; a failed email never undoes an issue.
    let emailed = 0;
    for (const s of issued) {
      if (!s.email) continue;
      const sent = await sendStatementEmail((fn) => run(c, fn), mailer, appUrl, { kind: "issued", ref: "", statementId: s.id, clinicId: s.clinic_id, to: s.email, clinicName: s.clinic_name, month: s.month, number: s.number, totalCents: s.total_cents, dueDate: s.due_date, locale: s.locale });
      if (sent) emailed++;
    }
    return c.json({ issued: issued.map((s) => ({ id: s.id, number: s.number })), emailed });
  });

  r.post("/statements/:id/void", async (c) => {
    const parsed = voidBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const out = await onStatement(c, "issued", async (db, s) => {
      // Money already recorded would be left hanging on a cancelled statement: take the payment back first.
      const held = (await db.query<{ n: number }>(`SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM app.billing_payment WHERE statement_id = $1`, [s.id])).rows[0]!.n;
      if (held !== 0) return "has_payments" as const;
      await db.query(`UPDATE app.billing_statement SET state = 'void', voided_at = now(), voided_by = app.current_user_id(), void_reason = $2 WHERE id = $1`, [s.id, parsed.data.reason]);
      await db.query(`SELECT app.record_audit('update', 'billing_statement', $1, NULL, $2)`, [s.id, s.clinic_id]);
      return "ok" as const;
    });
    if (refused(out)) return refuse(c, out);
    if (out === "has_payments") return c.json({ error: "has_payments" }, 409);
    return c.json({ ok: true });
  });

  r.post("/statements/:id/payments", async (c) => {
    const parsed = newPayment.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const b = parsed.data;
    const out = await onStatement(c, "issued", async (db, s) => {
      const id = (
        await db.query<{ id: string }>(
          `INSERT INTO app.billing_payment (clinic_id, statement_id, paid_on, amount_cents, method, reference, note, recorded_by)
           VALUES ($1, $2, $3::date, $4, $5, $6, $7, app.current_user_id()) RETURNING id`,
          [s.clinic_id, s.id, b.paid_on, b.amount_cents, b.method, b.reference || null, b.note || null],
        )
      ).rows[0]!.id;
      await db.query(`SELECT app.record_audit('create', 'billing_payment', $1, NULL, $2)`, [id, s.clinic_id]);
      // For the receipt: who gets the clinic's billing emails (only where billing is shown), and what is left.
      const r = (
        await db.query<{ email: string | null; clinic_name: string; month: string; number: string; total_cents: number; balance_cents: number; due_date: string; locale: string }>(
          `SELECT app.billing_contact_email(s.clinic_id) AS email, cl.name AS clinic_name,
                  to_char(s.month, 'YYYY-MM') AS month, s.number, s.total_cents, (s.total_cents - m.paid_cents - m.credit_cents) AS balance_cents, to_char(m.due, 'YYYY-MM-DD') AS due_date, o.default_locale::text AS locale
             FROM app.billing_statement s ${STATEMENT_MONEY} JOIN app.clinic cl ON cl.id = s.clinic_id JOIN app.organization o ON o.id = cl.organization_id WHERE s.id = $1`,
          [s.id],
        )
      ).rows[0]!;
      return { id, receipt: { ...r, clinic_id: s.clinic_id, statement_id: s.id } };
    });
    if (refused(out)) return refuse(c, out);
    const { receipt } = out;
    if (receipt.email)
      await sendStatementEmail((fn) => run(c, fn), mailer, appUrl, {
        kind: "receipt", ref: out.id, statementId: receipt.statement_id, clinicId: receipt.clinic_id, to: receipt.email, clinicName: receipt.clinic_name, month: receipt.month, number: receipt.number,
        totalCents: receipt.total_cents, dueDate: receipt.due_date, locale: receipt.locale, paidCents: b.amount_cents, balanceCents: receipt.balance_cents,
      });
    return c.json({ id: out.id }, 201);
  });

  // A payment recorded by mistake is never edited or removed: an opposite entry takes it back.
  r.post("/payments/:id/reverse", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const out = await run(c, async (db) => {
      const p = (await db.query<{ clinic_id: string; statement_id: string; amount_cents: number; method: string; reverses: string | null; state: string }>(
        `SELECT p.clinic_id, p.statement_id, p.amount_cents, p.method, p.reverses, s.state FROM app.billing_payment p JOIN app.billing_statement s ON s.id = p.statement_id WHERE p.id = $1`,
        [id],
      )).rows[0];
      if (!p) return "not_found" as const;
      if (p.reverses || p.state !== "issued") return "cannot_reverse" as const;
      if ((await db.query(`SELECT 1 FROM app.billing_payment WHERE reverses = $1`, [id])).rows.length) return "cannot_reverse" as const;
      // "reverses" is unique: two people taking the same payment back at once end with one entry.
      const made = await db.query(
        `INSERT INTO app.billing_payment (clinic_id, statement_id, paid_on, amount_cents, method, reverses, recorded_by) VALUES ($1, $2, current_date, $3, $4, $5, app.current_user_id())
         ON CONFLICT (reverses) DO NOTHING`,
        [p.clinic_id, p.statement_id, -p.amount_cents, p.method, id],
      );
      if (!made.rowCount) return "cannot_reverse" as const;
      await db.query(`SELECT app.record_audit('update', 'billing_payment', $1, NULL, $2)`, [id, p.clinic_id]);
      return "ok" as const;
    });
    if (out === "not_found") return c.json({ error: "not_found" }, 404);
    if (out === "cannot_reverse") return c.json({ error: "cannot_reverse" }, 409);
    return c.json({ ok: true });
  });

  // A credit on an issued statement, with a reason the clinic can read.
  r.post("/statements/:id/credits", async (c) => {
    const parsed = newCredit.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const out = await onStatement(c, "issued", async (db, s) => {
      const id = (
        await db.query<{ id: string }>(`INSERT INTO app.billing_credit (clinic_id, statement_id, amount_cents, reason, created_by) VALUES ($1, $2, $3, $4, app.current_user_id()) RETURNING id`, [
          s.clinic_id,
          s.id,
          parsed.data.amount_cents,
          parsed.data.reason,
        ])
      ).rows[0]!.id;
      await db.query(`SELECT app.record_audit('create', 'billing_credit', $1, NULL, $2)`, [id, s.clinic_id]);
      return { id };
    });
    if (refused(out)) return refuse(c, out);
    return c.json(out, 201);
  });

  followUpRoutes(r, run, mailer, appUrl);
}
