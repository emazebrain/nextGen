/**
 * Billing for the platform admin (billing design document; migration 0053). Phase 1: packages and their prices,
 * which package each clinic has, each clinic's billing settings, and the month's counts and amount per clinic.
 *
 * Everything under /v1/admin/billing is for platform admins. The amounts are calculated by @emb/billing from the
 * prices and the counts the database functions return, so the package calculator in the app and the figures here
 * come from the same code. Nothing here carries patient data: counts, therapist names and per-day totals only.
 */
import { Hono, type Context } from "hono";
import type pg from "pg";
import { z } from "zod";
import { priceListErrors, statement, stepProgress, type Discount, type PriceList, type PriceStep } from "@emb/billing";
import { withUser, type Env } from "../../context.ts";
import { billingNote, type Mailer } from "../../email.ts";
import { STATEMENT_COLS, STATEMENT_MONEY, statementAdminRoutes } from "./statements.ts";
import { discountAdminRoutes, discountRows } from "./discounts.ts";

type C = Context<Env>;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const isUnique = (err: unknown) => (err as { code?: string }).code === "23505";

/** "2026-12" → "2026-12-01"; absent → the current month (UTC). Null when malformed. */
export function monthStart(raw: string | undefined): string | null {
  if (raw === undefined) return `${new Date().toISOString().slice(0, 7)}-01`;
  return MONTH.test(raw) ? `${raw}-01` : null;
}

const priceSchema = z
  .object({
    licence_cents: z.number().int().min(0).max(10_000_000),
    home_cents: z.number().int().min(0).max(10_000_000),
    steps: z.array(z.object({ from_minute: z.number().int().min(1).max(10_000_000), mills_per_minute: z.number().int().min(0).max(1_000_000) }).strict()).min(1).max(40),
    step_logic: z.enum(["graduated", "volume"]).default("graduated"),
    included_minutes: z.number().int().min(0).max(10_000_000).nullish(),
    minimum_cents: z.number().int().min(0).max(100_000_000).nullish(),
    discount_percent: z.number().min(0).max(100).nullish(),
    terms_days: z.number().int().min(0).max(120).default(14),
  })
  .strict();
const month = z.string().regex(MONTH);
const newPackage = z.object({ name: z.string().trim().min(1).max(80), description: z.string().trim().max(500).default(""), price: priceSchema, effective_month: month.optional() }).strict();
const editPackage = z
  .object({ name: z.string().trim().min(1).max(80).optional(), description: z.string().trim().max(500).optional(), state: z.enum(["active", "retired"]).optional(), is_default: z.literal(true).optional(), price: priceSchema.optional(), effective_month: month.optional() })
  .strict();
const text = (max: number) => z.string().trim().max(max).transform((v) => (v === "" ? null : v)).nullable();
const editClinic = z
  .object({
    package_id: z.string().regex(UUID).optional(),
    effective_month: month.optional(),
    contact_name: text(120).optional(),
    contact_email: z.union([z.literal(""), z.string().trim().email().max(200)]).transform((v) => (v === "" ? null : v)).nullable().optional(),
    contact_phone: text(40).optional(),
    vat_number: text(40).optional(),
    billing_start: z.union([month, z.null()]).optional(),
    not_billed: z.boolean().optional(),
    visible_to_clinic: z.boolean().optional(),
    reminders_paused_until: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.null()]).optional(),
    // This clinic's own day counts; null goes back to the platform's.
    remind_before_days: z.union([z.number().int().min(0).max(60), z.null()]).optional(),
    overdue_after_days: z.union([z.number().int().min(1).max(60), z.null()]).optional(),
    follow_up_days: z.union([z.number().int().min(1).max(120), z.null()]).optional(),
    final_notice_days: z.union([z.number().int().min(1).max(120), z.null()]).optional(),
    restrict_days: z.union([z.number().int().min(1).max(180), z.null()]).optional(),
  })
  .strict();
const DAY_FIELDS = ["remind_before_days", "overdue_after_days", "follow_up_days", "final_notice_days", "restrict_days"] as const;
const days = (min: number, max: number) => z.number().int().min(min).max(max).optional();
const editSettings = z
  .object({
    first_billed_month: month.optional(),
    payment_instructions: z.string().max(2000).optional(),
    remind_before_days: days(0, 60),
    overdue_after_days: days(1, 60),
    follow_up_days: days(1, 120),
    final_notice_days: days(1, 120),
    restrict_days: days(1, 180),
    challenge_price_cents: z.number().int().min(0).max(1_000_000).optional(),
    auto_drafts: z.boolean().optional(),
    auto_reminders: z.boolean().optional(),
  })
  .strict();

export interface VersionRow {
  id: string;
  package_id: string;
  effective_month: string;
  licence_cents: number;
  home_cents: number;
  steps: PriceList["steps"];
  step_logic: PriceList["step_logic"];
  included_minutes: number | null;
  minimum_cents: number | null;
  discount_percent: string | null;
  terms_days: number;
}
const VERSION_COLS = `id, package_id, to_char(effective_month, 'YYYY-MM') AS effective_month, licence_cents, home_cents, steps, step_logic, included_minutes, minimum_cents, discount_percent, terms_days`;

/** A stored price row as the calculation's price list (optional settings left out when unset). */
export function priceList(v: Pick<VersionRow, "licence_cents" | "home_cents" | "steps" | "step_logic" | "included_minutes" | "minimum_cents" | "discount_percent">): PriceList {
  return {
    licence_cents: v.licence_cents,
    home_cents: v.home_cents,
    steps: v.steps,
    step_logic: v.step_logic,
    ...(v.included_minutes != null ? { included_minutes: v.included_minutes } : {}),
    ...(v.minimum_cents != null ? { minimum_cents: v.minimum_cents } : {}),
    ...(v.discount_percent != null && Number(v.discount_percent) > 0 ? { discount_percent: Number(v.discount_percent) } : {}),
  };
}
const versionView = (v: VersionRow) => ({ id: v.id, effective_month: v.effective_month, terms_days: v.terms_days, price: priceList(v) });

// ── Clinics: the month's counts and amount ───────────────────────────
export interface ClinicRow {
  clinic_id: string;
  clinic_name: string;
  organization_name: string;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  vat_number: string | null;
  billing_start: string | null;
  not_billed: boolean;
  visible_to_clinic: boolean;
  reminders_paused_until: string | null;
  account_state: "active" | "restricted" | "suspended";
  /** This clinic's own day counts for the stages; null = the platform's. */
  remind_before_days: number | null;
  overdue_after_days: number | null;
  follow_up_days: number | null;
  final_notice_days: number | null;
  restrict_days: number | null;
}
export const CLINIC_SQL = `SELECT c.id AS clinic_id, c.name AS clinic_name, o.name AS organization_name,
          b.contact_name, b.contact_email, b.contact_phone, b.vat_number, to_char(b.billing_start, 'YYYY-MM') AS billing_start,
          COALESCE(b.not_billed, false) AS not_billed, COALESCE(b.visible_to_clinic, false) AS visible_to_clinic, to_char(b.reminders_paused_until, 'YYYY-MM-DD') AS reminders_paused_until, COALESCE(b.account_state, 'active') AS account_state,
            b.remind_before_days, b.overdue_after_days, b.follow_up_days, b.final_notice_days, b.restrict_days
     FROM app.clinic c JOIN app.organization o ON o.id = c.organization_id
     LEFT JOIN app.clinic_billing b ON b.clinic_id = c.id`;

export async function monthFor(db: pg.PoolClient, clinic: ClinicRow, monthIso: string, firstBilled: string) {
  const price = (await db.query<VersionRow & { package_name: string; version_id: string }>(
    `SELECT package_id, package_name, version_id, version_id AS id, to_char(effective_month, 'YYYY-MM') AS effective_month, licence_cents, home_cents, steps, step_logic,
            included_minutes, minimum_cents, discount_percent, terms_days
       FROM app.billing_price_for($1, $2::date)`,
    [clinic.clinic_id, monthIso],
  )).rows[0];
  const counts = (await db.query<{ therapists: number; sessions: number; minutes: number; play_seconds: string; home_accounts: number }>(
    `SELECT therapists, sessions, minutes, play_seconds, home_accounts FROM app.billing_month_counts($1, $2::date)`,
    [clinic.clinic_id, monthIso],
  )).rows[0] ?? { therapists: 0, sessions: 0, minutes: 0, play_seconds: "0", home_accounts: 0 };
  const challenges = (await db.query<{ price_cents: number; sets: number }>(`SELECT price_cents, sets FROM app.billing_month_challenges($1, $2::date)`, [clinic.clinic_id, monthIso])).rows;
  const usage = { challenge_sets: challenges.reduce((n, x) => n + x.sets, 0), therapists: counts.therapists, sessions: counts.sessions, minutes: counts.minutes, play_seconds: Number(counts.play_seconds), home_accounts: counts.home_accounts };
  const ym = monthIso.slice(0, 7);
  // Billed by the system: not switched off, from the platform's first billed month and the clinic's own start.
  const billed = !clinic.not_billed && ym >= firstBilled && (!clinic.billing_start || ym >= clinic.billing_start);
  if (!price) return { ...clinic, month: ym, billed, package: null, usage, lines: [], total_cents: 0, step: null };
  const list = priceList(price);
  // The clinic's own discounts that apply this month (migration 0073): what the clinic may read of them.
  const applied: Discount[] = (
    await db.query<{ id: string; applies_to: Discount["applies_to"]; form: Discount["form"]; value: number; label: string; month_index: number | null; month_count: number | null }>(
      `SELECT id, applies_to, form, value::float8 AS value, label, month_index, month_count FROM app.billing_discounts_for($1, $2::date)`,
      [clinic.clinic_id, monthIso],
    )
  ).rows.map((d) => ({ id: d.id, applies_to: d.applies_to, form: d.form, value: d.value, label: d.label, ...(d.month_index != null && d.month_count != null ? { month_index: d.month_index, month_count: d.month_count } : {}) }));
  const s = statement(list, { ...usage, challenges }, applied);
  return { ...clinic, month: ym, billed, package: { id: price.package_id, name: price.package_name, terms_days: price.terms_days, price: list }, usage, lines: s.lines, total_cents: s.total_cents, step: stepProgress(list, usage.minutes) };
}
export const firstBilledMonth = async (db: pg.PoolClient) => (await db.query<{ m: string }>(`SELECT to_char(first_billed_month, 'YYYY-MM') AS m FROM app.billing_settings`)).rows[0]?.m ?? "2027-01";


/** The prices each clinic that is shown billing will pay in a month, to tell what a change of package or prices changed. */
async function priceSnapshot(db: pg.PoolClient, monthIso: string) {
  const { rows } = await db.query<{ clinic_id: string; clinic_name: string; locale: string; email: string | null; package_name: string; licence_cents: number; home_cents: number; steps: PriceStep[]; rest: string }>(
    `SELECT c.id AS clinic_id, c.name AS clinic_name, o.default_locale::text AS locale, app.billing_contact_email(c.id) AS email,
            f.package_name, f.licence_cents, f.home_cents, f.steps,
            concat_ws('|', f.step_logic, f.included_minutes, f.minimum_cents, f.discount_percent, f.terms_days) AS rest
       FROM app.clinic c JOIN app.organization o ON o.id = c.organization_id
       JOIN app.clinic_billing b ON b.clinic_id = c.id AND b.visible_to_clinic AND NOT b.not_billed
       CROSS JOIN LATERAL app.billing_price_for(c.id, $1::date) f
      WHERE c.status = 'active' AND c.deleted_at IS NULL`,
    [monthIso],
  );
  return new Map(rows.map((r) => [r.clinic_id, { ...r, key: JSON.stringify([r.package_name, r.licence_cents, r.home_cents, r.steps, r.rest]) }]));
}
type PriceSnapshot = Awaited<ReturnType<typeof priceSnapshot>>;

export function billingAdminRoutes(pool: pg.Pool, mailer?: Mailer, publicAppUrl?: string) {
  const r = new Hono<Env>();
  /** Tells each clinic whose prices changed, after the change is saved. Only clinics that are shown billing. */
  async function tellPriceChange(before: PriceSnapshot, after: PriceSnapshot, monthIso: string) {
    if (!mailer?.sendBillingNote) return;
    for (const [id, now] of after) {
      if (!now.email || before.get(id)?.key === now.key) continue;
      await mailer
        .sendBillingNote(now.email, billingNote({ kind: "prices", clinicName: now.clinic_name, packageName: now.package_name, month: monthIso.slice(0, 7), licenceCents: now.licence_cents, homeCents: now.home_cents, steps: now.steps, url: `${publicAppUrl ?? "https://app.emazebrain.com"}/billing`, locale: now.locale }))
        .catch(() => false);
    }
  }
  const run = <T>(c: C, fn: (db: pg.PoolClient) => Promise<T>) => withUser(pool, c.get("user").id, c.get("requestId"), fn);

  r.use("*", async (c, next) => {
    const ok = await run(c, async (db) => (await db.query<{ a: boolean }>(`SELECT app.is_platform_admin() AS a`)).rows[0]!.a);
    if (!ok) return c.json({ error: "forbidden" }, 403);
    await next();
  });

  // ── Packages ─────────────────────────────────────────────────────────
  async function packages(db: pg.PoolClient) {
    const pk = await db.query<{ id: string; name: string; description: string; state: string; is_default: boolean; clinics: number }>(
      `SELECT p.id, p.name, p.description, p.state, p.is_default,
              -- Clinics on this package this month: their own assignment, else the default package.
              (SELECT count(*)::int FROM app.clinic c
                WHERE c.status = 'active' AND (SELECT f.package_id FROM app.billing_price_for(c.id, date_trunc('month', now())::date) f) = p.id) AS clinics
         FROM app.billing_package p ORDER BY p.state, lower(p.name)`,
    );
    const vs = await db.query<VersionRow>(`SELECT ${VERSION_COLS} FROM app.billing_package_version ORDER BY effective_month DESC`);
    const thisMonth = new Date().toISOString().slice(0, 7);
    return pk.rows.map((p) => {
      const versions = vs.rows.filter((v) => v.package_id === p.id);
      // The prices in force now: the newest version that has started, else the earliest to come.
      const current = versions.find((v) => v.effective_month <= thisMonth) ?? versions.at(-1) ?? null;
      return { ...p, current: current ? versionView(current) : null, versions: versions.map(versionView) };
    });
  }

  r.get("/packages", async (c) => c.json({ packages: await run(c, packages) }));

  r.post("/packages", async (c) => {
    const parsed = newPackage.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const body = parsed.data;
    const problems = priceListErrors(priceList({ ...body.price, included_minutes: body.price.included_minutes ?? null, minimum_cents: body.price.minimum_cents ?? null, discount_percent: body.price.discount_percent != null ? String(body.price.discount_percent) : null }));
    if (problems.length) return c.json({ error: "invalid_price", problems }, 400);
    try {
      const id = await run(c, async (db) => {
        const p = (await db.query<{ id: string }>(`INSERT INTO app.billing_package (name, description) VALUES ($1, $2) RETURNING id`, [body.name, body.description])).rows[0]!.id;
        await saveVersion(db, p, monthStart(body.effective_month)!, body.price);
        await db.query(`SELECT app.record_audit('create', 'billing_package', $1)`, [p]);
        return p;
      });
      return c.json({ id }, 201);
    } catch (err) {
      if (isUnique(err)) return c.json({ error: "name_taken" }, 409);
      throw err;
    }
  });

  async function saveVersion(db: pg.PoolClient, packageId: string, effective: string, p: z.infer<typeof priceSchema>) {
    await db.query(
      `INSERT INTO app.billing_package_version (package_id, effective_month, licence_cents, home_cents, steps, step_logic, included_minutes, minimum_cents, discount_percent, terms_days, created_by)
       VALUES ($1, $2::date, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, app.current_user_id())
       ON CONFLICT (package_id, effective_month) DO UPDATE
         SET licence_cents = EXCLUDED.licence_cents, home_cents = EXCLUDED.home_cents, steps = EXCLUDED.steps, step_logic = EXCLUDED.step_logic,
             included_minutes = EXCLUDED.included_minutes, minimum_cents = EXCLUDED.minimum_cents, discount_percent = EXCLUDED.discount_percent,
             terms_days = EXCLUDED.terms_days, created_by = EXCLUDED.created_by`,
      [packageId, effective, p.licence_cents, p.home_cents, JSON.stringify(p.steps), p.step_logic, p.included_minutes ?? null, p.minimum_cents ?? null, p.discount_percent ?? null, p.terms_days],
    );
  }

  r.put("/packages/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const parsed = editPackage.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const body = parsed.data;
    if (body.price) {
      const problems = priceListErrors(priceList({ ...body.price, included_minutes: body.price.included_minutes ?? null, minimum_cents: body.price.minimum_cents ?? null, discount_percent: body.price.discount_percent != null ? String(body.price.discount_percent) : null }));
      if (problems.length) return c.json({ error: "invalid_price", problems }, 400);
    }
    let changed = null as { before: PriceSnapshot; after: PriceSnapshot; month: string } | null;
    try {
      const result = await run(c, async (db) => {
        const cur = (await db.query<{ state: string; is_default: boolean }>(`SELECT state, is_default FROM app.billing_package WHERE id = $1 FOR UPDATE`, [id])).rows[0];
        if (!cur) return "not_found" as const;
        if (body.state === "retired") {
          // A package clinics are on (or the default) cannot be retired: no clinic may be left without prices.
          const used = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM app.clinic c WHERE c.status = 'active' AND c.deleted_at IS NULL AND (SELECT f.package_id FROM app.billing_price_for(c.id, date_trunc('month', now())::date) f) = $1`, [id])).rows[0]!.n;
          if (cur.is_default || body.is_default || used > 0) return "in_use" as const;
        }
        if (body.is_default) {
          if ((body.state ?? cur.state) === "retired") return "in_use" as const;
          await db.query(`UPDATE app.billing_package SET is_default = false WHERE is_default AND id <> $1`, [id]);
          await db.query(`UPDATE app.billing_package SET is_default = true WHERE id = $1`, [id]);
        }
        if (body.name !== undefined) await db.query(`UPDATE app.billing_package SET name = $2 WHERE id = $1`, [id, body.name]);
        if (body.description !== undefined) await db.query(`UPDATE app.billing_package SET description = $2 WHERE id = $1`, [id, body.description]);
        if (body.state !== undefined) await db.query(`UPDATE app.billing_package SET state = $2 WHERE id = $1`, [id, body.state]);
        if (body.price) {
          const m = monthStart(body.effective_month)!;
          const before = await priceSnapshot(db, m);
          await saveVersion(db, id, m, body.price);
          changed = { before, after: await priceSnapshot(db, m), month: m };
        }
        await db.query(`SELECT app.record_audit('update', 'billing_package', $1)`, [id]);
        return "ok" as const;
      });
      if (result === "not_found") return c.json({ error: "not_found" }, 404);
      if (result === "in_use") return c.json({ error: "in_use" }, 409);
      if (changed) await tellPriceChange(changed.before, changed.after, changed.month);
      return c.json({ ok: true });
    } catch (err) {
      if (isUnique(err)) return c.json({ error: "name_taken" }, 409);
      throw err;
    }
  });

  r.get("/clinics", async (c) => {
    const m = monthStart(c.req.query("month"));
    if (!m) return c.json({ error: "invalid_month" }, 400);
    const out = await run(c, async (db) => {
      const first = await firstBilledMonth(db);
      const { rows } = await db.query<ClinicRow>(`${CLINIC_SQL} WHERE c.status = 'active' AND c.deleted_at IS NULL ORDER BY lower(o.name), lower(c.name)`);
      const clinics = [];
      // Each clinic's discounts that run in this month or start later, so the list can say which clinics have one.
      const discounts = await discountRows(db, { fromMonth: m });
      // The month's statement of each clinic, if one has been made.
      const st = (
        await db.query<{ id: string; clinic_id: string; status: string; number: string | null; total_cents: number; balance_cents: number; due_date: string | null }>(
          `SELECT ${STATEMENT_COLS} FROM app.billing_statement s ${STATEMENT_MONEY} WHERE s.month = $1::date AND s.state <> 'void'`,
          [m],
        )
      ).rows;
      for (const row of rows) {
        const found = st.find((x) => x.clinic_id === row.clinic_id);
        clinics.push({
          ...(await monthFor(db, row, m, first)),
          discounts: discounts.filter((d) => d.clinic_id === row.clinic_id),
          statement: found ? { id: found.id, status: found.status, number: found.number, total_cents: found.total_cents, balance_cents: found.balance_cents, due_date: found.due_date } : null,
        });
      }
      // Drafts can be made once the month is over everywhere.
      const closed = (await db.query<{ closed: boolean }>(`SELECT ($1::date + interval '1 month') <= (now() - interval '14 hours') AS closed`, [m])).rows[0]!.closed;
      return { month: m.slice(0, 7), first_billed_month: first, closed, clinics };
    });
    return c.json(out);
  });

  r.get("/clinics/:id", async (c) => {
    const id = c.req.param("id");
    const m = monthStart(c.req.query("month"));
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    if (!m) return c.json({ error: "invalid_month" }, 400);
    const out = await run(c, async (db) => {
      const row = (await db.query<ClinicRow>(`${CLINIC_SQL} WHERE c.id = $1`, [id])).rows[0];
      if (!row) return null;
      const first = await firstBilledMonth(db);
      const summary = await monthFor(db, row, m, first);
      const therapists = (await db.query(`SELECT user_id, full_name, to_char(first_day, 'YYYY-MM-DD') AS first_day FROM app.billing_month_therapists($1, $2::date)`, [id, m])).rows;
      // Per day only: the platform admin does not need to see which patient played.
      const days = (await db.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, count(*)::int AS sessions, sum(minutes)::int AS minutes FROM app.billing_month_sessions($1, $2::date) GROUP BY day ORDER BY day`, [id, m])).rows;
      const history = (await db.query(
        `SELECT to_char(cp.effective_month, 'YYYY-MM') AS effective_month, p.id AS package_id, p.name AS package_name
           FROM app.clinic_package cp JOIN app.billing_package p ON p.id = cp.package_id WHERE cp.clinic_id = $1 ORDER BY cp.effective_month DESC`,
        [id],
      )).rows;
      return { ...summary, first_billed_month: first, therapists, days, package_history: history, discounts: await discountRows(db, { clinicId: id }) };
    });
    return out ? c.json({ clinic: out }) : c.json({ error: "not_found" }, 404);
  });

  r.put("/clinics/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const parsed = editClinic.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const body = parsed.data;
    let moved = null as { before: PriceSnapshot; after: PriceSnapshot; month: string } | null;
    const result = await run(c, async (db) => {
      if (!(await db.query(`SELECT 1 FROM app.clinic WHERE id = $1`, [id])).rows.length) return "not_found" as const;
      if (body.package_id) {
        const pkg = (await db.query<{ state: string }>(`SELECT state FROM app.billing_package WHERE id = $1`, [body.package_id])).rows[0];
        if (!pkg) return "package_not_found" as const;
        if (pkg.state !== "active") return "package_retired" as const;
        const m = monthStart(body.effective_month)!;
        const before = await priceSnapshot(db, m);
        await db.query(
          `INSERT INTO app.clinic_package (clinic_id, package_id, effective_month, assigned_by) VALUES ($1, $2, $3::date, app.current_user_id())
           ON CONFLICT (clinic_id, effective_month) DO UPDATE SET package_id = EXCLUDED.package_id, assigned_by = EXCLUDED.assigned_by`,
          [id, body.package_id, m],
        );
        moved = { before, after: await priceSnapshot(db, m), month: m };
      }
      const fields: Record<string, unknown> = {};
      for (const k of ["contact_name", "contact_email", "contact_phone", "vat_number", "not_billed", "visible_to_clinic", "reminders_paused_until", ...DAY_FIELDS] as const) if (body[k] !== undefined) fields[k] = body[k];
      if (body.billing_start !== undefined) fields.billing_start = body.billing_start === null ? null : `${body.billing_start}-01`;
      const keys = Object.keys(fields);
      if (keys.length) {
        await db.query(`INSERT INTO app.clinic_billing (clinic_id) VALUES ($1) ON CONFLICT DO NOTHING`, [id]);
        await db.query(`UPDATE app.clinic_billing SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = now() WHERE clinic_id = $1`, [id, ...keys.map((k) => fields[k])]);
      }
      await db.query(`SELECT app.record_audit('update', 'clinic_billing', $1, NULL, $1)`, [id]);
      return "ok" as const;
    });
    if (result === "not_found") return c.json({ error: "not_found" }, 404);
    if (result !== "ok") return c.json({ error: result }, 409);
    if (moved) await tellPriceChange(moved.before, moved.after, moved.month);
    return c.json({ ok: true });
  });

  // ── Settings ─────────────────────────────────────────────────────────
  r.get("/settings", async (c) => {
    const settings = await run(c, async (db) => (await db.query(`SELECT to_char(first_billed_month, 'YYYY-MM') AS first_billed_month, payment_instructions, remind_before_days, overdue_after_days, follow_up_days, final_notice_days, restrict_days, challenge_price_cents, auto_drafts, auto_reminders, job_last_run_at, job_last_result FROM app.billing_settings`)).rows[0]);
    return c.json({ settings });
  });

  r.put("/settings", async (c) => {
    const parsed = editSettings.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const body = parsed.data;
    await run(c, async (db) => {
      if (body.first_billed_month !== undefined) await db.query(`UPDATE app.billing_settings SET first_billed_month = $1::date, updated_at = now()`, [`${body.first_billed_month}-01`]);
      if (body.payment_instructions !== undefined) await db.query(`UPDATE app.billing_settings SET payment_instructions = $1, updated_at = now()`, [body.payment_instructions]);
      for (const k of [...DAY_FIELDS, "challenge_price_cents", "auto_drafts", "auto_reminders"] as const) if (body[k] !== undefined) await db.query(`UPDATE app.billing_settings SET ${k} = $1, updated_at = now()`, [body[k]]);
    });
    return c.json({ ok: true });
  });

  statementAdminRoutes(r, run, mailer, publicAppUrl);
  discountAdminRoutes(r, run);

  return r;
}
