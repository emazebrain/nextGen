/**
 * Billing, phase 1: packages and prices, which package a clinic has, and the month's counts and amount.
 * Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ADMIN_URL, addMember, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

describe.skipIf(!ADMIN_URL)("billing API (platform admin)", () => {
  let env: TestEnv;
  let admin: Api;
  let yael: Api;
  let mira: Api;
  let ids: Awaited<ReturnType<typeof seedClinics>>;
  let yaelId: string;
  let patient: string;
  const month = new Date().toISOString().slice(0, 7);

  beforeAll(async () => {
    env = await setupApi();
    ids = await seedClinics(env.db);
    const a = await staffClient(env, "admin@synthetic.test", "Ada Admin");
    const y = await staffClient(env, "yael@synthetic.test", "Yael Bar");
    const m = await staffClient(env, "mira@synthetic.test", "Mira Tal");
    admin = a.api;
    yael = y.api;
    mira = m.api;
    yaelId = y.userId;
    await env.db.query(`INSERT INTO app.membership (user_id, organization_id, role, status) VALUES ($1, $2, 'platform_admin', 'active')`, [a.userId, ids.org]);
    await addMember(env.db, y.userId, ids.org, ids.clinic, "therapist");
    await addMember(env.db, m.userId, ids.org, ids.clinic, "clinic_manager");
    patient = randomUUID();
    await env.db.query(`INSERT INTO app.patient (id, clinic_id, given_name, family_name, date_of_birth, status) VALUES ($1, $2, 'Noa', 'Levi', '2018-03-01', 'active')`, [patient, ids.clinic]);
  });
  afterAll(async () => {
    await env?.close();
  });

  const clinicRow = async (m = month) => (await admin(`/v1/admin/billing/clinics?month=${m}`)).body.clinics.find((c: { clinic_id: string }) => c.clinic_id === ids.clinic);

  it("is for platform admins only", async () => {
    for (const path of ["/v1/admin/billing/packages", "/v1/admin/billing/clinics", "/v1/admin/billing/settings"]) {
      expect((await yael(path)).status).toBe(403);
      expect((await mira(path)).status).toBe(403);
    }
    expect((await mira(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { package_id: randomUUID() } })).status).toBe(403);
  });

  it("starts with the two packages in use, Basic as the default, with the agreed prices", async () => {
    const res = await admin("/v1/admin/billing/packages");
    expect(res.status).toBe(200);
    const byName = Object.fromEntries(res.body.packages.map((p: { name: string }) => [p.name, p]));
    expect(Object.keys(byName).sort()).toEqual(["Basic", "Melillo Centers"]);
    expect(byName.Basic.is_default).toBe(true);
    expect(byName.Basic.current.price).toMatchObject({ licence_cents: 9900, home_cents: 3500, step_logic: "graduated" });
    expect(byName.Basic.current.price.steps.map((s: { from_minute: number; mills_per_minute: number }) => [s.from_minute, s.mills_per_minute])).toEqual([[1, 250], [601, 240], [1201, 230], [1801, 220], [3001, 210], [6001, 200]]);
    expect(byName["Melillo Centers"].current.price).toMatchObject({ licence_cents: 9900, home_cents: 2800 });
    expect(byName["Melillo Centers"].current.price.steps.map((s: { from_minute: number; mills_per_minute: number }) => [s.from_minute, s.mills_per_minute])).toEqual([[1, 200], [3001, 130], [6001, 120], [10001, 100]]);
  });

  it("a month with nothing used costs nothing; a clinic is on the default package until it is given another", async () => {
    const row = await clinicRow();
    expect(row.package.name).toBe("Basic");
    expect(row.usage).toEqual({ challenge_sets: 0, therapists: 0, sessions: 0, minutes: 0, play_seconds: 0, home_accounts: 0 });
    expect(row.total_cents).toBe(0);
    expect(row.visible_to_clinic).toBe(false);
  });

  it("counts a therapist once they use the app that month; a manager is never counted", async () => {
    // The app asks who the user is when it loads; that notes the day.
    expect((await yael("/v1/me")).status).toBe(200);
    expect((await yael("/v1/me")).status).toBe(200);
    expect((await mira("/v1/me")).status).toBe(200);
    const row = await clinicRow();
    expect(row.usage.therapists).toBe(1);
    expect(row.lines).toEqual([{ kind: "licence", quantity: 1, unit: 9900, amount_cents: 9900 }]);
    const detail = (await admin(`/v1/admin/billing/clinics/${ids.clinic}?month=${month}`)).body.clinic;
    expect(detail.therapists.map((t: { full_name: string }) => t.full_name)).toEqual(["Yael Bar"]);
    // Another month has its own count.
    expect((await clinicRow("2020-01")).usage.therapists).toBe(0);
  });

  it("bills the minutes actually played in the clinic, each session rounded up; home play adds none", async () => {
    const assignment = randomUUID();
    await env.db.query(`INSERT INTO app.protocol_assignment (id, patient_id, clinic_id, assigned_by, name, start_date, weeks, sessions_per_week, setting) VALUES ($1, $2, $3, $4, 'Plan', current_date, 4, 2, 'clinic')`, [assignment, patient, ids.clinic, yaelId]);
    const ps = [randomUUID(), randomUUID(), randomUUID()];
    for (const [i, id] of ps.entries())
      await env.db.query(`INSERT INTO app.planned_session (id, assignment_id, patient_id, clinic_id, seq, week, planned_date, location) VALUES ($1, $2, $3, $4, $5, 1, current_date, $6)`, [id, assignment, patient, ids.clinic, i + 1, i === 2 ? "home" : "clinic"]);
    const game = (psid: string, ms: number, location: string) =>
      env.db.query(
        `INSERT INTO app.game_session (id, patient_id, clinic_id, planned_session_id, recorded_by, game_id, game_version, location, status, end_reason, session_mode, difficulty, hemisphere, ended_at, active_ms)
         VALUES (app.uuidv7(), $1, $2, $3, $4, 'tunnel-rush', '1.0.0', $5, 'completed', 'completed', 'timed', 2, 'left', now(), $6)`,
        [patient, ids.clinic, psid, yaelId, location, ms],
      );
    // Session 1: two games, 5:00 and 7:10 of play = 12:10 → 13 minutes. Session 2: 30 seconds → 1 minute.
    await game(ps[0]!, 300_000, "clinic");
    await game(ps[0]!, 430_000, "clinic");
    await game(ps[1]!, 30_000, "clinic");
    // Session 3 was played at home: no minutes.
    await game(ps[2]!, 600_000, "home");
    const row = await clinicRow();
    expect(row.usage).toMatchObject({ sessions: 2, minutes: 14, play_seconds: 760 });
    const minutes = row.lines.filter((l: { kind: string }) => l.kind === "minutes");
    expect(minutes).toEqual([{ kind: "minutes", quantity: 14, unit: 250, from_minute: 1, to_minute: 14, amount_cents: 350 }]);
    expect(row.step).toMatchObject({ mills_per_minute: 250, next_at: 601, minutes_to_next: 586 });
    const detail = (await admin(`/v1/admin/billing/clinics/${ids.clinic}?month=${month}`)).body.clinic;
    expect(detail.days).toHaveLength(1);
    expect(detail.days[0]).toMatchObject({ sessions: 2, minutes: 14 });
    // The platform admin gets no patient names or ids.
    expect(JSON.stringify(detail)).not.toContain("Noa");
    expect(JSON.stringify(detail)).not.toContain(patient);
  });

  it("an at-home account is charged from the day the protocol is set for home use, whether or not anyone plays", async () => {
    expect((await clinicRow()).usage.home_accounts).toBe(0);
    await env.db.query(`UPDATE app.protocol_assignment SET setting = 'mixed' WHERE patient_id = $1`, [patient]);
    let row = await clinicRow();
    expect(row.usage.home_accounts).toBe(1);
    expect(row.lines.at(-1)).toEqual({ kind: "home", quantity: 1, unit: 3500, amount_cents: 3500 });
    // Switched back the same month: still charged for this month, and the account is closed.
    await env.db.query(`UPDATE app.protocol_assignment SET setting = 'clinic' WHERE patient_id = $1`, [patient]);
    row = await clinicRow();
    expect(row.usage.home_accounts).toBe(1);
    const next = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1)).toISOString().slice(0, 7);
    expect((await clinicRow(next)).usage.home_accounts).toBe(0);
  });

  it("the platform admin gives a clinic another package from a chosen month, and sets its billing details", async () => {
    const melillo = (await admin("/v1/admin/billing/packages")).body.packages.find((p: { name: string }) => p.name === "Melillo Centers");
    const put = await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { package_id: melillo.id, effective_month: month, vat_number: " IL-123456789 ", contact_email: "books@synthetic.test", not_billed: false } });
    expect(put.status).toBe(200);
    const row = await clinicRow();
    expect(row.package.name).toBe("Melillo Centers");
    expect(row.vat_number).toBe("IL-123456789");
    expect(row.contact_email).toBe("books@synthetic.test");
    // Melillo: $0.20 a minute and $28 an account.
    expect(row.lines.find((l: { kind: string }) => l.kind === "minutes")).toMatchObject({ unit: 200, amount_cents: 280 });
    expect(row.lines.find((l: { kind: string }) => l.kind === "home")).toMatchObject({ unit: 2800 });
    expect((await admin("/v1/admin/billing/packages")).body.packages.find((p: { name: string }) => p.name === "Melillo Centers").clinics).toBeGreaterThanOrEqual(1);
    expect((await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { package_id: randomUUID() } })).status).toBe(409);
    expect((await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { contact_email: "not an email" } })).status).toBe(400);
  });

  it("a new package can be created and its prices changed from a month; bad prices and a package in use are refused", async () => {
    const price = { licence_cents: 9000, home_cents: 3000, steps: [{ from_minute: 1, mills_per_minute: 250 }, { from_minute: 601, mills_per_minute: 240 }] };
    const made = await admin("/v1/admin/billing/packages", { method: "POST", body: { name: "North special", price } });
    expect(made.status).toBe(201);
    expect((await admin("/v1/admin/billing/packages", { method: "POST", body: { name: "north special", price } })).status).toBe(409);
    expect((await admin("/v1/admin/billing/packages", { method: "POST", body: { name: "Bad", price: { ...price, steps: [{ from_minute: 5, mills_per_minute: 250 }] } } })).body).toMatchObject({ error: "invalid_price", problems: ["first_step_not_1"] });
    // New prices from next year keep this month's as they are.
    const edit = await admin(`/v1/admin/billing/packages/${made.body.id}`, { method: "PUT", body: { price: { ...price, licence_cents: 9500 }, effective_month: "2099-01" } });
    expect(edit.status).toBe(200);
    const pkg = (await admin("/v1/admin/billing/packages")).body.packages.find((p: { id: string }) => p.id === made.body.id);
    expect(pkg.current.price.licence_cents).toBe(9000);
    expect(pkg.versions.map((v: { effective_month: string }) => v.effective_month)).toEqual(["2099-01", month]);
    // The default package, and one a clinic is on, cannot be retired; an unused one can.
    const all = (await admin("/v1/admin/billing/packages")).body.packages;
    expect((await admin(`/v1/admin/billing/packages/${all.find((p: { name: string }) => p.name === "Basic").id}`, { method: "PUT", body: { state: "retired" } })).status).toBe(409);
    expect((await admin(`/v1/admin/billing/packages/${all.find((p: { name: string }) => p.name === "Melillo Centers").id}`, { method: "PUT", body: { state: "retired" } })).status).toBe(409);
    expect((await admin(`/v1/admin/billing/packages/${made.body.id}`, { method: "PUT", body: { state: "retired" } })).status).toBe(200);
  });

  it("the system bills from January 2027: earlier months are calculated but marked as not billed", async () => {
    const res = await admin(`/v1/admin/billing/clinics?month=2026-12`);
    expect(res.body.first_billed_month).toBe("2027-01");
    expect(res.body.clinics.every((c: { billed: boolean }) => c.billed === false)).toBe(true);
    expect((await admin(`/v1/admin/billing/clinics?month=2027-01`)).body.clinics.find((c: { clinic_id: string }) => c.clinic_id === ids.clinic).billed).toBe(true);
    await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { not_billed: true } });
    expect((await admin(`/v1/admin/billing/clinics?month=2027-01`)).body.clinics.find((c: { clinic_id: string }) => c.clinic_id === ids.clinic).billed).toBe(false);
    expect((await admin(`/v1/admin/billing/clinics?month=13-2027`)).status).toBe(400);
  });
});
