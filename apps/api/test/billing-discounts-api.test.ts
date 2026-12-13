/**
 * Clinic discounts (clinic discounts design, 2026-12-13; migration 0073): the platform admin gives one clinic a
 * discount on one charge for a period; it shows on the estimate, the draft and the issued statement, and an issued
 * statement never changes. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ADMIN_URL, addMember, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

describe.skipIf(!ADMIN_URL)("clinic discounts API", () => {
  let env: TestEnv;
  let admin: Api;
  let yael: Api;
  let mira: Api;
  let ids: Awaited<ReturnType<typeof seedClinics>>;
  const now = new Date();
  const ym = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1)).toISOString().slice(0, 7);
  // Two months back: a month is closed only once it has ended everywhere.
  const last = ym(-2);
  const thisMonth = ym(0);
  const base = () => `/v1/admin/billing/clinics/${ids.clinic}/discounts`;
  const add = (body: Record<string, unknown>) => admin(base(), { method: "POST", body: { reason: "", ...body } });
  const list = async () => (await admin(base())).body.discounts as Array<Record<string, unknown>>;
  const draft = async () => (await admin(`/v1/admin/billing/statements?month=${last}`)).body.statements.find((s: { clinic_id: string }) => s.clinic_id === ids.clinic);
  const lines = async (id: string) => (await admin(`/v1/admin/billing/statements/${id}`)).body.statement.lines as Array<{ kind: string; amount_cents: number; discount: Record<string, unknown> | null }>;

  beforeAll(async () => {
    env = await setupApi();
    ids = await seedClinics(env.db);
    const a = await staffClient(env, "admin@synthetic.test", "Ada Admin");
    const y = await staffClient(env, "yael@synthetic.test", "Yael Bar");
    const m = await staffClient(env, "mira@synthetic.test", "Mira Tal");
    admin = a.api;
    yael = y.api;
    mira = m.api;
    await env.db.query(`INSERT INTO app.membership (user_id, organization_id, role, status) VALUES ($1, $2, 'platform_admin', 'active')`, [a.userId, ids.org]);
    await addMember(env.db, y.userId, ids.org, ids.clinic, "therapist");
    await addMember(env.db, m.userId, ids.org, ids.clinic, "clinic_manager");
    const patient = randomUUID();
    await env.db.query(`INSERT INTO app.patient (id, clinic_id, given_name, family_name, date_of_birth, status) VALUES ($1, $2, 'Noa', 'Levi', '2018-03-01', 'active')`, [patient, ids.clinic]);
    // Two months ago and this month: Yael used the system; two months ago one clinic session of 12:10 was played and
    // the protocol was set for home use (and still is).
    await env.db.query(`INSERT INTO app.staff_activity_day (user_id, day) VALUES ($1, $2::date + 4), ($1, $3::date)`, [y.userId, `${last}-01`, `${thisMonth}-01`]);
    const assignment = randomUUID();
    await env.db.query(`INSERT INTO app.protocol_assignment (id, patient_id, clinic_id, assigned_by, name, start_date, weeks, sessions_per_week, setting) VALUES ($1, $2, $3, $4, 'Plan', current_date, 4, 2, 'mixed')`, [assignment, patient, ids.clinic, y.userId]);
    await env.db.query(`UPDATE app.billing_home_span SET from_day = $2::date + 2 WHERE assignment_id = $1`, [assignment, `${last}-01`]);
    const ps = randomUUID();
    await env.db.query(`INSERT INTO app.planned_session (id, assignment_id, patient_id, clinic_id, seq, week, planned_date, location) VALUES ($1, $2, $3, $4, 1, 1, $5::date + 9, 'clinic')`, [ps, assignment, patient, ids.clinic, `${last}-01`]);
    for (const ms of [300_000, 430_000])
      await env.db.query(
        `INSERT INTO app.game_session (id, patient_id, clinic_id, planned_session_id, recorded_by, game_id, game_version, location, status, end_reason, session_mode, difficulty, hemisphere, ended_at, active_ms)
         VALUES (app.uuidv7(), $1, $2, $3, $4, 'tunnel-rush', '1.0.0', 'clinic', 'completed', 'completed', 'timed', 2, 'left', $5::date + 9 + time '10:00', $6)`,
        [patient, ids.clinic, ps, y.userId, `${last}-01`, ms],
      );
    await admin("/v1/admin/billing/settings", { method: "PUT", body: { first_billed_month: "2020-01" } });
    await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { visible_to_clinic: true } });
  });
  afterAll(async () => {
    await env?.close();
  });

  it("is for platform admins only, in the API and in the database", async () => {
    for (const who of [yael, mira]) {
      expect((await who(base())).status).toBe(403);
      expect((await who(base(), { method: "POST", body: { applies_to: "licence", form: "percent", value: 50, first_month: last, months: 3, label: "x" } })).status).toBe(403);
    }
    expect(await list()).toEqual([]);
  });

  it("refuses a discount that makes no sense", async () => {
    expect((await add({ applies_to: "total", form: "free_units", value: 5, first_month: last, months: 1, label: "x" })).body).toMatchObject({ error: "invalid_discount", problems: ["free_units_on_total"] });
    expect((await add({ applies_to: "minutes", form: "percent", value: 120, first_month: last, months: 1, label: "x" })).status).toBe(400);
    expect((await add({ applies_to: "minutes", form: "amount", value: 10.5, first_month: last, months: 1, label: "x" })).status).toBe(400);
    expect((await add({ applies_to: "minutes", form: "percent", value: 10, first_month: last, months: 0, label: "x" })).status).toBe(400);
    expect((await add({ applies_to: "minutes", form: "percent", value: 10, first_month: last, months: 1, label: "" })).status).toBe(400);
  });

  it("adds a discount for a number of months, and only one per charge in any month", async () => {
    const res = await add({ applies_to: "licence", form: "percent", value: 50, first_month: last, months: 3, label: "Launch offer", reason: "Agreed with the owner by phone" });
    expect(res.status).toBe(201);
    const [d] = await list();
    expect(d).toMatchObject({ applies_to: "licence", form: "percent", value: 50, first_month: last, last_month: ym(0), month_count: 3, label: "Launch offer", reason: "Agreed with the owner by phone", created_by_name: "Ada Admin", saved_cents: 0, statements: 0, removed_at: null, stopped_at: null });
    // Same charge, overlapping months: refused. Another charge, or the same charge afterwards: fine.
    expect((await add({ applies_to: "licence", form: "amount", value: 1000, first_month: thisMonth, months: null, label: "Second" })).body).toEqual({ error: "overlap" });
    expect((await add({ applies_to: "licence", form: "amount", value: 1000, first_month: ym(1), months: null, label: "Later" })).status).toBe(201);
    expect((await add({ applies_to: "minutes", form: "free_units", value: 10, first_month: last, months: null, label: "Welcome minutes" })).status).toBe(201);
  });

  it("shows on the month's estimate for the admin and for the clinic's manager, without the reason", async () => {
    const overview = (await admin(`/v1/admin/billing/clinics?month=${thisMonth}`)).body.clinics.find((c: { clinic_id: string }) => c.clinic_id === ids.clinic);
    // This month: 1 therapist $99, 50% off (month 3 of 3); 1 at-home account $35; no minutes played.
    expect(overview.lines.map((l: { kind: string; amount_cents: number }) => [l.kind, l.amount_cents])).toEqual([["licence", 9900], ["discount", -4950], ["home", 3500]]);
    expect(overview.lines[1].discount).toMatchObject({ applies_to: "licence", form: "percent", value: 50, label: "Launch offer", month_index: 3, month_count: 3 });
    expect(overview.total_cents).toBe(8450);
    // The list says which clinics have a discount: the running ones and the one that starts next month.
    expect(overview.discounts.map((d: { label: string }) => d.label).sort()).toEqual(["Later", "Launch offer", "Welcome minutes"]);
    const other = (await admin(`/v1/admin/billing/clinics?month=${thisMonth}`)).body.clinics.find((c: { clinic_id: string }) => c.clinic_id !== ids.clinic);
    if (other) expect(other.discounts).toEqual([]);
    const detail = (await admin(`/v1/admin/billing/clinics/${ids.clinic}?month=${thisMonth}`)).body.clinic;
    expect(detail.discounts).toHaveLength(3);

    const seen = (await mira(`/v1/billing?clinic=${ids.clinic}`)).body;
    expect(seen.visible).toBe(true);
    expect(seen.month.total_cents).toBe(8450);
    expect(seen.month.lines[1].discount.label).toBe("Launch offer");
    expect(JSON.stringify(seen)).not.toContain("Agreed with the owner");
    // A therapist sees nothing of it.
    expect((await yael(`/v1/billing?clinic=${ids.clinic}`)).body).toEqual({ visible: false });
  });

  it("is written on the draft with a copy of itself, and a change to the discounts redoes the draft", async () => {
    expect((await admin("/v1/admin/billing/drafts", { method: "POST", body: { month: last } })).status).toBe(200);
    const s = await draft();
    // 1 therapist $99 − 50%; 13 minutes × $0.25 = $3.25 − 10 free minutes $2.50; 1 at-home account $35.
    expect((await lines(s.id)).map((l) => [l.kind, l.amount_cents])).toEqual([["licence", 9900], ["discount", -4950], ["minutes", 325], ["discount", -250], ["home", 3500]]);
    expect(s.total_cents).toBe(9900 - 4950 + 325 - 250 + 3500);
    const welcome = (await list()).find((d) => d.label === "Welcome minutes")!;
    // Not on an issued statement yet: it can be removed, and the draft follows.
    expect((await admin(`/v1/admin/billing/discounts/${welcome.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await lines(s.id)).map((l) => [l.kind, l.amount_cents])).toEqual([["licence", 9900], ["discount", -4950], ["minutes", 325], ["home", 3500]]);
    expect((await list()).find((d) => d.id === welcome.id)).toMatchObject({ removed_by_name: "Ada Admin" });
    // Removed, it no longer blocks another discount on minutes.
    expect((await add({ applies_to: "minutes", form: "amount", value: 100, first_month: last, months: 1, label: "One-time gesture" })).status).toBe(201);
    expect((await draft()).total_cents).toBe(9900 - 4950 + 325 - 100 + 3500);
  });

  it("an issued statement keeps its discount whatever happens to the discount afterwards", async () => {
    const s = await draft();
    expect((await admin("/v1/admin/billing/statements/issue", { method: "POST", body: { ids: [s.id] } })).status).toBe(200);
    const launch = (await list()).find((d) => d.label === "Launch offer")!;
    expect(launch).toMatchObject({ saved_cents: 4950, statements: 1 });
    // Used on an issued statement: it cannot be removed, nor stopped before that month.
    expect((await admin(`/v1/admin/billing/discounts/${launch.id}`, { method: "DELETE" })).body).toEqual({ error: "used" });
    // A new discount cannot reach back into an issued month.
    expect((await add({ applies_to: "home", form: "percent", value: 10, first_month: last, months: null, label: "Too late" })).body).toEqual({ error: "month_issued" });
    // Stop it after the issued month: only earlier than it was, never later.
    expect((await admin(`/v1/admin/billing/discounts/${launch.id}/stop`, { method: "POST", body: { last_month: ym(1) } })).body).toEqual({ error: "not_earlier" });
    expect((await admin(`/v1/admin/billing/discounts/${launch.id}/stop`, { method: "POST", body: { last_month: ym(-3) } })).body).toEqual({ error: "before_start" });
    expect((await admin(`/v1/admin/billing/discounts/${launch.id}/stop`, { method: "POST", body: { last_month: last } })).status).toBe(200);
    expect((await list()).find((d) => d.id === launch.id)).toMatchObject({ last_month: last, month_count: 1, stopped_by_name: "Ada Admin" });
    // The issued statement still carries it; this month's estimate no longer does.
    expect((await lines(s.id)).filter((l) => l.kind === "discount").map((l) => l.discount?.label)).toEqual(["Launch offer", "One-time gesture"]);
    const overview = (await admin(`/v1/admin/billing/clinics?month=${thisMonth}`)).body.clinics.find((c: { clinic_id: string }) => c.clinic_id === ids.clinic);
    expect(overview.total_cents).toBe(9900 + 3500);
    // The clinic's manager reads the discount lines on the statement.
    const seen = (await mira(`/v1/billing/statements/${s.id}`)).body.statement;
    expect(seen.lines.filter((l: { kind: string }) => l.kind === "discount")).toHaveLength(2);
    expect(JSON.stringify(seen)).not.toContain("Agreed with the owner");
  });

  it("the database refuses edits, deletion and anyone but the platform admin", async () => {
    const { id } = (await env.db.query<{ id: string }>(`SELECT id FROM app.clinic_discount WHERE label = 'Launch offer'`)).rows[0]!;
    await expect(env.db.query(`UPDATE app.clinic_discount SET value = 90 WHERE id = $1`, [id])).rejects.toThrow(/cannot be edited/);
    await expect(env.db.query(`UPDATE app.clinic_discount SET last_month = NULL WHERE id = $1`, [id])).rejects.toThrow(/only be shortened/);
    await expect(env.db.query(`DELETE FROM app.clinic_discount WHERE id = $1`, [id])).rejects.toThrow(/never deleted/);
  });
});
