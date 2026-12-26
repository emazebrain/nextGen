/**
 * What a clinic sees of its own billing (billing design document, "What the clinic sees"; migration 0054).
 *
 * For the clinic's managers and organisation admins only, and only once the platform admin has switched billing on
 * for the clinic; everyone else gets `{ visible: false }` and nothing else. Who may see what is decided in the
 * database (app.can_see_clinic_billing and row-level security): the `clinic` parameter only says which clinic is
 * asked about. The clinic reads; the one thing it may change is who receives its billing emails.
 */
import { Hono, type Context } from "hono";
import type pg from "pg";
import { z } from "zod";
import { withUser, type Env } from "../../context.ts";
import { therapistsOf } from "../patients/therapists.ts";
import { CLINIC_SQL, UUID, monthFor, monthStart, type ClinicRow } from "./routes.ts";
import { CREDIT_COLS, LINE_COLS, PAYMENT_COLS, STATEMENT_COLS, STATEMENT_MONEY, loadPlan } from "./statements.ts";

type C = Context<Env>;
const contactBody = z
  .object({
    contact_name: z.string().trim().max(120),
    contact_email: z.union([z.literal(""), z.string().trim().email().max(200)]),
    contact_phone: z.string().trim().max(40),
  })
  .strict();

export function billingClinicRoutes(pool: pg.Pool) {
  const r = new Hono<Env>();
  const run = <T>(c: C, fn: (db: pg.PoolClient) => Promise<T>) => withUser(pool, c.get("user").id, c.get("requestId"), fn);
  const canSee = async (db: pg.PoolClient, clinic: string) => (await db.query<{ ok: boolean }>(`SELECT app.can_see_clinic_billing($1) AS ok`, [clinic])).rows[0]!.ok;
  // The pages that name patients: the clinic's own managers only, never the platform admin (ADR 0046).
  const canSeePatients = async (db: pg.PoolClient, clinic: string) =>
    (await canSee(db, clinic)) &&
    (await db.query<{ ok: boolean }>(`SELECT app.has_clinic_role($1, ARRAY['clinic_manager', 'org_admin']::app.member_role[]) AS ok`, [clinic])).rows[0]!.ok;
  const clinicOf = (c: C) => {
    const id = c.req.query("clinic") ?? "";
    return UUID.test(id) ? id : null;
  };

  // The Billing section: this month so far, the package, the statements, what was paid, and who gets the emails.
  r.get("/", async (c) => {
    const clinic = clinicOf(c);
    if (!clinic) return c.json({ error: "invalid" }, 400);
    const out = await run(c, async (db) => {
      if (!(await canSee(db, clinic))) return null;
      const row = (await db.query<ClinicRow>(`${CLINIC_SQL} WHERE c.id = $1`, [clinic])).rows[0];
      if (!row) return null;
      const today = (await db.query<{ m: string }>(`SELECT to_char(date_trunc('month', now() AT TIME ZONE c.timezone), 'YYYY-MM-DD') AS m FROM app.clinic c WHERE c.id = $1`, [clinic])).rows[0]!.m;
      const month = await monthFor(db, row, today, "0000-00");
      const statements = (
        await db.query(`SELECT ${STATEMENT_COLS} FROM app.billing_statement s ${STATEMENT_MONEY} WHERE s.clinic_id = $1 AND s.state <> 'draft' ORDER BY s.month DESC, s.issued_at DESC`, [clinic])
      ).rows;
      const payments = (await db.query(`SELECT ${PAYMENT_COLS}, s.number FROM app.billing_payment p JOIN app.billing_statement s ON s.id = p.statement_id WHERE p.clinic_id = $1 ORDER BY p.created_at DESC`, [clinic])).rows;
      const credits = (await db.query(`SELECT ${CREDIT_COLS}, s.number FROM app.billing_credit k JOIN app.billing_statement s ON s.id = k.statement_id WHERE k.clinic_id = $1 ORDER BY k.created_at DESC`, [clinic])).rows;
      const instructions = (await db.query<{ t: string | null }>(`SELECT app.billing_payment_instructions($1) AS t`, [clinic])).rows[0]?.t ?? "";
      // New prices that are already set for one of the next six months (a new package, or new prices in this one).
      let upcoming: { month: string; package: NonNullable<typeof month.package> } | null = null;
      const nowKey = JSON.stringify(month.package && [month.package.name, month.package.price, month.package.terms_days]);
      for (let i = 1; i <= 6 && !upcoming; i++) {
        const at = (await db.query<{ m: string }>(`SELECT to_char($1::date + make_interval(months => $2), 'YYYY-MM-DD') AS m`, [today, i])).rows[0]!.m;
        const then = (await monthFor(db, row, at, "0000-00")).package;
        if (then && JSON.stringify([then.name, then.price, then.terms_days]) !== nowKey) upcoming = { month: at.slice(0, 7), package: then };
      }
      return {
        upcoming_prices: upcoming,
        clinic_name: row.clinic_name,
        not_billed: row.not_billed,
        vat_number: row.vat_number,
        contact: { name: row.contact_name, email: row.contact_email, phone: row.contact_phone },
        // An estimate: the month is not over.
        month: { month: month.month, package: month.package, usage: month.usage, lines: month.lines, total_cents: month.total_cents, step: month.step },
        statements,
        payments,
        credits,
        payment_instructions: instructions,
      };
    });
    return c.json(out ? { visible: true, ...out } : { visible: false });
  });

  // One statement, down to the session and the patient: every number on the bill is the clinic's own data.
  r.get("/statements/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const out = await run(c, async (db) => {
      // Row-level security answers nothing for a draft, another clinic's statement, or a clinic not shown billing.
      const st = (
        await db.query<{ clinic_id: string }>(`SELECT ${STATEMENT_COLS}, cl.name AS clinic_name FROM app.billing_statement s ${STATEMENT_MONEY} JOIN app.clinic cl ON cl.id = s.clinic_id WHERE s.id = $1 AND s.state <> 'draft'`, [id])
      ).rows[0];
      if (!st || !(await canSeePatients(db, st.clinic_id))) return null;
      const lines = (await db.query(`SELECT ${LINE_COLS} FROM app.billing_statement_line WHERE statement_id = $1 ORDER BY position, id`, [id])).rows;
      const therapists = (await db.query(`SELECT user_id, full_name, to_char(day, 'YYYY-MM-DD') AS first_day FROM app.billing_statement_detail WHERE statement_id = $1 AND kind = 'therapist' ORDER BY full_name`, [id])).rows;
      const sessions = (
        await db.query(
          `SELECT d.id, d.patient_id, p.given_name, p.family_name, to_char(d.day, 'YYYY-MM-DD') AS day, d.play_seconds, d.minutes
             FROM app.billing_statement_detail d LEFT JOIN app.patient p ON p.id = d.patient_id
            WHERE d.statement_id = $1 AND d.kind = 'session' ORDER BY d.day, p.family_name, p.given_name`,
          [id],
        )
      ).rows;
      const home = (
        await db.query(
          `SELECT d.id, d.patient_id, p.given_name, p.family_name, ${therapistsOf("d.patient_id")} AS therapists, a.name AS protocol_name, a.setting,
                  to_char(d.day, 'YYYY-MM-DD') AS from_day, to_char(d.to_day, 'YYYY-MM-DD') AS to_day
             FROM app.billing_statement_detail d LEFT JOIN app.patient p ON p.id = d.patient_id LEFT JOIN app.protocol_assignment a ON a.id = d.assignment_id
            WHERE d.statement_id = $1 AND d.kind = 'home' ORDER BY p.family_name, p.given_name`,
          [id],
        )
      ).rows;
      const payments = (await db.query(`SELECT ${PAYMENT_COLS} FROM app.billing_payment p WHERE p.statement_id = $1 ORDER BY p.created_at`, [id])).rows;
      const credits = (await db.query(`SELECT ${CREDIT_COLS} FROM app.billing_credit k WHERE k.statement_id = $1 ORDER BY k.created_at`, [id])).rows;
      const instructions = (await db.query<{ t: string | null }>(`SELECT app.billing_payment_instructions($1) AS t`, [st.clinic_id])).rows[0]?.t ?? "";
      // More time given on this statement, with the reason.
      const extensions = (await db.query(`SELECT to_char(e.due_date, 'YYYY-MM-DD') AS due_date, e.reason, e.created_at FROM app.billing_due_extension e WHERE e.statement_id = $1 ORDER BY e.created_at`, [id])).rows;
      return { ...st, lines, therapists, sessions, home, payments, credits, extensions, plan: await loadPlan(db, id), payment_instructions: instructions };
    });
    return out ? c.json({ statement: out }) : c.json({ error: "not_found" }, 404);
  });

  // The at-home accounts of a month (default: this month, as it stands), so the clinic knows which patients it is
  // charged for.
  r.get("/home-accounts", async (c) => {
    const clinic = clinicOf(c);
    const m = monthStart(c.req.query("month"));
    if (!clinic) return c.json({ error: "invalid" }, 400);
    if (!m) return c.json({ error: "invalid_month" }, 400);
    const out = await run(c, async (db) => {
      if (!(await canSeePatients(db, clinic))) return null;
      const fee = (await db.query<{ home_cents: number }>(`SELECT home_cents FROM app.billing_price_for($1, $2::date)`, [clinic, m])).rows[0]?.home_cents ?? null;
      const accounts = (
        await db.query(
          `SELECT h.patient_id, p.given_name, p.family_name, ${therapistsOf("h.patient_id")} AS therapists, a.name AS protocol_name, a.setting,
                  to_char(h.from_day, 'YYYY-MM-DD') AS from_day, to_char(h.to_day, 'YYYY-MM-DD') AS to_day,
                  (a.status = 'active' AND a.setting IN ('home', 'mixed')) AS active
             FROM app.billing_month_home($1, $2::date) h
             LEFT JOIN app.patient p ON p.id = h.patient_id LEFT JOIN app.protocol_assignment a ON a.id = h.assignment_id
            ORDER BY p.family_name, p.given_name`,
          [clinic, m],
        )
      ).rows;
      return { month: m.slice(0, 7), fee_cents: fee, accounts };
    });
    return out ? c.json(out) : c.json({ error: "not_found" }, 404);
  });

  // Who receives the clinic's billing emails.
  r.put("/contact", async (c) => {
    const clinic = clinicOf(c);
    const parsed = contactBody.safeParse(await c.req.json().catch(() => null));
    if (!clinic || !parsed.success) return c.json({ error: "invalid" }, 400);
    const b = parsed.data;
    const ok = await run(c, async (db) => {
      const done = (await db.query<{ ok: boolean }>(`SELECT app.set_billing_contact($1, $2, $3, $4) AS ok`, [clinic, b.contact_name || null, b.contact_email || null, b.contact_phone || null])).rows[0]!.ok;
      if (done) await db.query(`SELECT app.record_audit('update', 'clinic_billing', $1, NULL, $1)`, [clinic]);
      return done;
    });
    return ok ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
  });

  // What is paused at this clinic, for its own staff: "active", "restricted" (no new patients or protocols) or
  // "suspended" (no sessions either). The state only; why is for the managers' Billing section.
  r.get("/account", async (c) => {
    const clinic = clinicOf(c);
    if (!clinic) return c.json({ error: "invalid" }, 400);
    const state = await run(c, async (db) => {
      const member = (await db.query<{ ok: boolean }>(`SELECT app.has_clinic_role($1, ARRAY['therapist','assistant','clinic_manager','org_admin']::app.member_role[]) AS ok`, [clinic])).rows[0]!.ok;
      return member ? (await db.query<{ s: string }>(`SELECT app.clinic_account_state($1) AS s`, [clinic])).rows[0]!.s : "active";
    });
    return c.json({ state });
  });

  // For the protocol form: would home use add an at-home account to this month's bill? No prices.
  r.get("/home-notice", async (c) => {
    const patient = c.req.query("patient") ?? "";
    if (!UUID.test(patient)) return c.json({ error: "invalid" }, 400);
    const adds = await run(c, async (db) => (await db.query<{ adds: boolean }>(`SELECT app.home_account_would_be_new($1) AS adds`, [patient])).rows[0]!.adds);
    return c.json({ adds });
  });

  return r;
}
