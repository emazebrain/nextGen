/**
 * Billing, phase 3c: a payment plan splits what is left on a statement into dated instalments, each followed like
 * a statement. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ADMIN_URL, addMember, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

describe.skipIf(!ADMIN_URL)("billing payment plans", () => {
  let env: TestEnv;
  let admin: Api;
  let mira: Api;
  let ids: Awaited<ReturnType<typeof seedClinics>>;
  const st = randomUUID();
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const detail = async () => (await admin(`/v1/admin/billing/statements/${st}`)).body.statement;
  const makePlan = (instalments: Array<[number, number]>) =>
    admin(`/v1/admin/billing/statements/${st}/plan`, { method: "POST", body: { instalments: instalments.map(([offset, amount_cents]) => ({ due_date: day(offset), amount_cents })) } });
  const pay = (amount_cents: number) => admin(`/v1/admin/billing/statements/${st}/payments`, { method: "POST", body: { paid_on: day(0), amount_cents, method: "bank_transfer" } });

  beforeAll(async () => {
    env = await setupApi();
    ids = await seedClinics(env.db);
    const a = await staffClient(env, "admin@synthetic.test", "Ada Admin");
    const m = await staffClient(env, "mira@synthetic.test", "Mira Tal");
    admin = a.api;
    mira = m.api;
    await env.db.query(`INSERT INTO app.membership (user_id, organization_id, role, status) VALUES ($1, $2, 'platform_admin', 'active')`, [a.userId, ids.org]);
    await addMember(env.db, m.userId, ids.org, ids.clinic, "clinic_manager");
    await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { visible_to_clinic: true, contact_email: "books@synthetic.test" } });
    // $300, due twenty days ago, nothing paid.
    await env.db.query(
      `INSERT INTO app.billing_statement (id, clinic_id, month, state, number, package_name, price, terms_days, counts, total_cents, issued_at, due_date)
       VALUES ($1, $2, DATE '2020-01-01', 'issued', 'EMB-T-9', 'Basic', '{}', 14, '{}', 30000, now() - interval '34 days', current_date - 20)`,
      [st, ids.clinic],
    );
  });
  afterAll(async () => env?.close());

  it("a plan must add up to what is left, start today or later, and is the platform admin's to make", async () => {
    expect(await detail()).toMatchObject({ status: "overdue", days_overdue: 20, on_plan: false, plan: null });
    expect((await mira(`/v1/admin/billing/statements/${st}/plan`, { method: "POST", body: { instalments: [] } })).status).toBe(403);
    expect((await makePlan([[2, 10000], [32, 10000]])).body).toEqual({ error: "wrong_total" });
    expect((await makePlan([[-1, 15000], [30, 15000]])).body).toEqual({ error: "date_past" });
    expect((await makePlan([[2, 30000]])).status).toBe(400);
  });

  it("while a plan is live the statement is due on its next unpaid instalment, not overdue", async () => {
    expect((await makePlan([[2, 10000], [32, 10000], [62, 10000]])).status).toBe(201);
    const d = await detail();
    expect(d).toMatchObject({ status: "issued", days_overdue: 0, on_plan: true, due_date: day(2), balance_cents: 30000 });
    expect(d.plan.instalments).toEqual([
      { due_date: day(2), amount_cents: 10000, paid: false, late: false },
      { due_date: day(32), amount_cents: 10000, paid: false, late: false },
      { due_date: day(62), amount_cents: 10000, paid: false, late: false },
    ]);
    // The clinic is off the late lists, and a reminder for the first instalment is due (two days ahead).
    const f = (await admin("/v1/admin/billing/follow-up")).body;
    expect(f.to_call).toEqual([]);
    expect(f.reminders).toEqual([expect.objectContaining({ statement_id: st, kind: "reminder" })]);
    // The clinic's manager sees the plan.
    const seen = (await mira(`/v1/billing/statements/${st}`)).body.statement;
    expect(seen).toMatchObject({ on_plan: true, due_date: day(2) });
    expect(seen.plan.instalments).toHaveLength(3);
  });

  it("payments cover the instalments in order", async () => {
    expect((await pay(10000)).status).toBe(201);
    let d = await detail();
    expect(d).toMatchObject({ status: "partly_paid", due_date: day(32) });
    expect(d.plan.instalments.map((x: { paid: boolean }) => x.paid)).toEqual([true, false, false]);
    // Part of the next one: it is still the one that is due.
    expect((await pay(4000)).status).toBe(201);
    d = await detail();
    expect(d).toMatchObject({ due_date: day(32), balance_cents: 16000 });
    expect(d.plan.instalments.map((x: { paid: boolean }) => x.paid)).toEqual([true, false, false]);
  });

  it("a missed instalment makes the statement overdue from that instalment's date", async () => {
    // Move the clock by ageing the plan: a new plan cannot start in the past, so the instalment dates are aged directly.
    await env.db.query(`ALTER TABLE app.billing_plan_instalment DISABLE TRIGGER billing_plan_instalment_append_only`);
    await env.db.query(`UPDATE app.billing_plan_instalment SET due_date = due_date - 40`);
    await env.db.query(`ALTER TABLE app.billing_plan_instalment ENABLE TRIGGER billing_plan_instalment_append_only`);
    const d = await detail();
    expect(d).toMatchObject({ status: "overdue", days_overdue: 8, due_date: day(-8) });
    expect(d.plan.instalments.map((x: { paid: boolean; late: boolean }) => [x.paid, x.late])).toEqual([[true, false], [false, true], [false, false]]);
    expect((await admin("/v1/admin/billing/follow-up")).body.to_call).toEqual([expect.objectContaining({ clinic_id: ids.clinic, days_overdue: 8 })]);
  });

  it("instalments are fixed; a plan is replaced or ended, and ending it brings back the statement's own due date", async () => {
    await expect(env.db.query(`UPDATE app.billing_plan_instalment SET amount_cents = 1`)).rejects.toThrow(/append-only/);
    await expect(env.db.query(`UPDATE app.billing_plan SET paid_before_cents = 5`)).rejects.toThrow(/only be ended/);
    // A new agreement for what is left ($160) replaces the old plan.
    expect((await makePlan([[10, 8000], [40, 8000]])).status).toBe(201);
    expect(await detail()).toMatchObject({ status: "partly_paid", due_date: day(10), on_plan: true });
    expect((await env.db.query(`SELECT count(*)::int AS n FROM app.billing_plan WHERE statement_id = $1 AND ended_at IS NULL`, [st])).rows[0].n).toBe(1);
    expect((await admin(`/v1/admin/billing/statements/${st}/plan/end`, { method: "POST", body: { reason: "Not kept to" } })).status).toBe(200);
    expect(await detail()).toMatchObject({ status: "overdue", days_overdue: 20, on_plan: false, plan: null });
    expect((await admin(`/v1/admin/billing/statements/${st}/plan/end`, { method: "POST", body: { reason: "Again" } })).status).toBe(404);
  });
});
