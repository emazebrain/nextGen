/**
 * Clinic discounts for the platform admin (clinic discounts design, 2026-12-13; migration 0073; ADR 0042).
 *
 * A discount belongs to one clinic and applies to one charge (therapist licences, minutes, at-home accounts or the
 * whole statement) for one month, a number of months, or until stopped. It is never edited: it is stopped (given an
 * earlier last month) or, before any issued statement used it, removed. The arithmetic is in @emb/billing; the
 * month's discounts reach it through app.billing_discounts_for (see monthFor in routes.ts).
 *
 * Nothing here carries patient data. The internal reason never leaves these admin routes.
 */
import type { Context, Hono } from "hono";
import type pg from "pg";
import { z } from "zod";
import { discountErrors } from "@emb/billing";
import type { Env } from "../../context.ts";
import { CLINIC_SQL, type ClinicRow } from "./routes.ts";
import { calculate } from "./statements.ts";

// Not imported from routes.ts: that module imports this one, and the schemas below are built as this module loads.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

type C = Context<Env>;
type Run = <T>(c: C, fn: (db: pg.PoolClient) => Promise<T>) => Promise<T>;

export interface DiscountRow {
  id: string;
  clinic_id: string;
  applies_to: "licence" | "minutes" | "home" | "total";
  form: "percent" | "amount" | "free_units";
  value: number;
  first_month: string;
  last_month: string | null;
  /** How many months it runs, when it has a last month. */
  month_count: number | null;
  label: string;
  reason: string;
  created_at: string;
  created_by_name: string | null;
  stopped_at: string | null;
  stopped_by_name: string | null;
  removed_at: string | null;
  removed_by_name: string | null;
  /** What it has taken off issued statements so far, and on how many. */
  saved_cents: number;
  statements: number;
}

const ROW_SQL = `SELECT d.id, d.clinic_id, d.applies_to, d.form, d.value::float8 AS value,
       to_char(d.first_month, 'YYYY-MM') AS first_month, to_char(d.last_month, 'YYYY-MM') AS last_month,
       CASE WHEN d.last_month IS NOT NULL THEN (extract(year FROM age(d.last_month, d.first_month)) * 12 + extract(month FROM age(d.last_month, d.first_month)))::int + 1 END AS month_count,
       d.label, d.reason, d.created_at, cu.full_name AS created_by_name, d.stopped_at, su.full_name AS stopped_by_name, d.removed_at, ru.full_name AS removed_by_name,
       u.saved_cents, u.statements
  FROM app.clinic_discount d
  LEFT JOIN app.app_user cu ON cu.id = d.created_by
  LEFT JOIN app.app_user su ON su.id = d.stopped_by
  LEFT JOIN app.app_user ru ON ru.id = d.removed_by
  CROSS JOIN LATERAL (
    SELECT COALESCE(-sum(l.amount_cents), 0)::int AS saved_cents, count(DISTINCT s.id)::int AS statements
      FROM app.billing_statement_line l JOIN app.billing_statement s ON s.id = l.statement_id
     WHERE s.clinic_id = d.clinic_id AND s.state = 'issued' AND l.kind = 'discount' AND l.discount ->> 'id' = d.id::text) u`;

/** A clinic's discounts, newest first: all of them, or only those still to run in or after a month (not removed). */
export async function discountRows(db: pg.PoolClient, opts: { clinicId?: string; fromMonth?: string }): Promise<DiscountRow[]> {
  const { rows } = await db.query<DiscountRow>(
    `${ROW_SQL}
      WHERE ($1::uuid IS NULL OR d.clinic_id = $1)
        AND ($2::date IS NULL OR (d.removed_at IS NULL AND (d.last_month IS NULL OR d.last_month >= $2::date)))
      ORDER BY d.first_month DESC, d.created_at DESC`,
    [opts.clinicId ?? null, opts.fromMonth ?? null],
  );
  return rows;
}

const newDiscount = z
  .object({
    applies_to: z.enum(["licence", "minutes", "home", "total"]),
    form: z.enum(["percent", "amount", "free_units"]),
    value: z.number().positive().max(100_000_000),
    first_month: z.string().regex(MONTH),
    /** How many months it runs; null = until stopped. */
    months: z.union([z.number().int().min(1).max(120), z.null()]),
    label: z.string().trim().min(1).max(80),
    reason: z.string().trim().max(500).default(""),
  })
  .strict();
const stopBody = z.object({ last_month: z.string().regex(MONTH) }).strict();

/** Drafts are calculated from the month as it stands: after a discount changes, the clinic's drafts are redone. */
async function recalculateDrafts(db: pg.PoolClient, clinicId: string) {
  const clinic = (await db.query<ClinicRow>(`${CLINIC_SQL} WHERE c.id = $1`, [clinicId])).rows[0];
  if (!clinic) return;
  const drafts = (await db.query<{ id: string; month: string }>(`SELECT id, to_char(month, 'YYYY-MM-DD') AS month FROM app.billing_statement WHERE clinic_id = $1 AND state = 'draft'`, [clinicId])).rows;
  for (const d of drafts) await calculate(db, d.id, clinic, d.month);
}

/** The newest month with an issued statement of the clinic, from a month on; and the newest one a discount is on. */
const issuedFrom = async (db: pg.PoolClient, clinicId: string, fromMonth: string) =>
  (await db.query<{ m: string | null }>(`SELECT to_char(max(month), 'YYYY-MM') AS m FROM app.billing_statement WHERE clinic_id = $1 AND state = 'issued' AND month >= $2::date`, [clinicId, `${fromMonth}-01`])).rows[0]!.m;
const lastUsed = async (db: pg.PoolClient, clinicId: string, discountId: string) =>
  (
    await db.query<{ m: string | null }>(
      `SELECT to_char(max(s.month), 'YYYY-MM') AS m FROM app.billing_statement s JOIN app.billing_statement_line l ON l.statement_id = s.id
        WHERE s.clinic_id = $1 AND s.state = 'issued' AND l.kind = 'discount' AND l.discount ->> 'id' = $2`,
      [clinicId, discountId],
    )
  ).rows[0]!.m;

export function discountAdminRoutes(r: Hono<Env>, run: Run) {
  r.get("/clinics/:id/discounts", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    return c.json({ discounts: await run(c, (db) => discountRows(db, { clinicId: id })) });
  });

  r.post("/clinics/:id/discounts", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const parsed = newDiscount.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const b = parsed.data;
    const problems = discountErrors(b);
    if (problems.length) return c.json({ error: "invalid_discount", problems }, 400);
    try {
      const out = await run(c, async (db) => {
        if (!(await db.query(`SELECT 1 FROM app.clinic WHERE id = $1`, [id])).rows.length) return "not_found" as const;
        // A statement that is already issued never changes: the discount must start after the newest one.
        if (await issuedFrom(db, id, b.first_month)) return "month_issued" as const;
        const row = (
          await db.query<{ id: string }>(
            `INSERT INTO app.clinic_discount (clinic_id, applies_to, form, value, first_month, last_month, label, reason, created_by)
             VALUES ($1, $2, $3, $4, $5::date, CASE WHEN $6::int IS NULL THEN NULL ELSE ($5::date + make_interval(months => $6::int - 1))::date END, $7, $8, app.current_user_id())
             RETURNING id`,
            [id, b.applies_to, b.form, b.value, `${b.first_month}-01`, b.months, b.label, b.reason],
          )
        ).rows[0]!;
        await db.query(`SELECT app.record_audit('create', 'clinic_discount', $1, NULL, $2)`, [row.id, id]);
        await recalculateDrafts(db, id);
        return { id: row.id };
      });
      if (out === "not_found") return c.json({ error: "not_found" }, 404);
      if (out === "month_issued") return c.json({ error: "month_issued" }, 409);
      return c.json(out, 201);
    } catch (err) {
      if ((err as { code?: string }).code === "23P01") return c.json({ error: "overlap" }, 409);
      throw err;
    }
  });

  // Stop a discount: the last month it applies to. Only earlier than it was, and never before a month whose issued
  // statement already carries it.
  r.post("/discounts/:id/stop", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const parsed = stopBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const last = parsed.data.last_month;
    const out = await run(c, async (db) => {
      const d = (await db.query<{ clinic_id: string; first_month: string; last_month: string | null; removed: boolean }>(
        `SELECT clinic_id, to_char(first_month, 'YYYY-MM') AS first_month, to_char(last_month, 'YYYY-MM') AS last_month, removed_at IS NOT NULL AS removed FROM app.clinic_discount WHERE id = $1 FOR UPDATE`,
        [id],
      )).rows[0];
      if (!d) return "not_found" as const;
      if (d.removed) return "removed" as const;
      if (last < d.first_month) return "before_start" as const;
      if (d.last_month && last >= d.last_month) return "not_earlier" as const;
      const used = await lastUsed(db, d.clinic_id, id);
      if (used && last < used) return "month_issued" as const;
      await db.query(`UPDATE app.clinic_discount SET last_month = $2::date, stopped_by = app.current_user_id(), stopped_at = now() WHERE id = $1`, [id, `${last}-01`]);
      await db.query(`SELECT app.record_audit('update', 'clinic_discount', $1, NULL, $2)`, [id, d.clinic_id]);
      await recalculateDrafts(db, d.clinic_id);
      return "ok" as const;
    });
    if (out === "not_found") return c.json({ error: "not_found" }, 404);
    if (out !== "ok") return c.json({ error: out }, 409);
    return c.json({ ok: true });
  });

  // Remove a discount that no issued statement carries: it stays on record, marked, and is never applied.
  r.delete("/discounts/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const out = await run(c, async (db) => {
      const d = (await db.query<{ clinic_id: string; removed: boolean }>(`SELECT clinic_id, removed_at IS NOT NULL AS removed FROM app.clinic_discount WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!d) return "not_found" as const;
      if (d.removed) return "ok" as const;
      if (await lastUsed(db, d.clinic_id, id)) return "used" as const;
      await db.query(`UPDATE app.clinic_discount SET removed_by = app.current_user_id(), removed_at = now() WHERE id = $1`, [id]);
      await db.query(`SELECT app.record_audit('delete', 'clinic_discount', $1, NULL, $2)`, [id, d.clinic_id]);
      await recalculateDrafts(db, d.clinic_id);
      return "ok" as const;
    });
    if (out === "not_found") return c.json({ error: "not_found" }, 404);
    if (out !== "ok") return c.json({ error: out }, 409);
    return c.json({ ok: true });
  });
}
