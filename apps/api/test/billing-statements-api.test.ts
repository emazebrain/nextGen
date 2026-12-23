/**
 * Billing, phase 2: drafts, issuing, payments and credits, and what the clinic's manager sees of its own bill.
 * Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { StatementEmail } from "../src/email.ts";
import { ADMIN_URL, addMember, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

describe.skipIf(!ADMIN_URL)("billing statements API", () => {
  let env: TestEnv;
  let admin: Api;
  let yael: Api;
  let mira: Api;
  let ids: Awaited<ReturnType<typeof seedClinics>>;
  let patient: string;
  let statement: string;
  const outbox: Array<{ to: string; info: StatementEmail }> = [];
  const now = new Date();
  // Two months back: a month is closed only once it has ended everywhere, which last month has not on the 1st.
  const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1)).toISOString().slice(0, 7);
  const thisMonth = now.toISOString().slice(0, 7);

  beforeAll(async () => {
    env = await setupApi({
      mailer: {
        available: true,
        async sendInvitation() { return true; },
        async sendConsentRequest() { return true; },
        async sendPasswordReset() { return true; },
        async sendPortalInvite() { return true; },
        async sendStatementReady(to, info) {
          outbox.push({ to, info });
          return true;
        },
      },
    });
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
    patient = randomUUID();
    await env.db.query(`INSERT INTO app.patient (id, clinic_id, given_name, family_name, date_of_birth, status) VALUES ($1, $2, 'Noa', 'Levi', '2018-03-01', 'active')`, [patient, ids.clinic]);
    await env.db.query(`INSERT INTO app.patient_care_team (patient_id, user_id) VALUES ($1, $2)`, [patient, y.userId]);

    // Last month: Yael used the system, one clinic session of 12:10 was played, and the protocol was set for home use.
    await env.db.query(`INSERT INTO app.staff_activity_day (user_id, day) VALUES ($1, $2::date + 4)`, [y.userId, `${last}-01`]);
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
  });
  afterAll(async () => {
    await env?.close();
  });

  const mine = async () => (await admin(`/v1/admin/billing/statements?month=${last}`)).body.statements.find((s: { clinic_id: string }) => s.clinic_id === ids.clinic);
  const detail = async () => (await admin(`/v1/admin/billing/statements/${statement}`)).body.statement;

  it("is for platform admins only", async () => {
    for (const who of [yael, mira]) {
      expect((await who(`/v1/admin/billing/statements?month=${last}`)).status).toBe(403);
      expect((await who("/v1/admin/billing/drafts", { method: "POST", body: { month: last } })).status).toBe(403);
      expect((await who("/v1/admin/billing/receivables")).status).toBe(403);
    }
  });

  it("makes no draft for a month that is not over, nor before the first billed month", async () => {
    expect((await admin("/v1/admin/billing/drafts", { method: "POST", body: { month: thisMonth } })).status).toBe(409);
    await admin("/v1/admin/billing/settings", { method: "PUT", body: { first_billed_month: "2999-01" } });
    const res = await admin("/v1/admin/billing/drafts", { method: "POST", body: { month: last } });
    expect(res.body).toMatchObject({ created: 0, recalculated: 0 });
    expect(await mine()).toBeUndefined();
  });

  it("creates one draft per billed clinic from the month's counts; running it again recalculates and adds nothing", async () => {
    await admin("/v1/admin/billing/settings", { method: "PUT", body: { first_billed_month: "2020-01", payment_instructions: "Bank transfer to the synthetic account" } });
    const first = await admin("/v1/admin/billing/drafts", { method: "POST", body: { month: last } });
    expect(first.status).toBe(200);
    expect(first.body.created).toBeGreaterThanOrEqual(1);
    const again = await admin("/v1/admin/billing/drafts", { method: "POST", body: { month: last } });
    expect(again.body.created).toBe(0);
    expect(again.body.recalculated).toBe(first.body.created);
    const s = await mine();
    statement = s.id;
    // 1 therapist $99 + 13 minutes × $0.25 + 1 at-home account $35.
    expect(s).toMatchObject({ state: "draft", status: "draft", number: null, total_cents: 9900 + 325 + 3500, package_name: "Basic" });
    expect(s.counts).toMatchObject({ therapists: 1, sessions: 1, minutes: 13, home_accounts: 1 });
    const d = await detail();
    expect(d.lines.map((l: { kind: string; amount_cents: number }) => [l.kind, l.amount_cents])).toEqual([["licence", 9900], ["minutes", 325], ["home", 3500]]);
    expect(d.therapists.map((t: { full_name: string }) => t.full_name)).toEqual(["Yael Bar"]);
    expect(d.days).toEqual([expect.objectContaining({ sessions: 1, minutes: 13 })]);
    // The platform admin gets no patient names or ids.
    expect(JSON.stringify(d)).not.toContain("Noa");
    expect(JSON.stringify(d)).not.toContain(patient);
    const overview = (await admin(`/v1/admin/billing/clinics?month=${last}`)).body;
    expect(overview.closed).toBe(true);
    expect(overview.clinics.find((c: { clinic_id: string }) => c.clinic_id === ids.clinic).statement).toMatchObject({ id: statement, status: "draft" });
  });

  it("a draft takes a credit, a charge or a note, and keeps them when recalculated", async () => {
    const credit = await admin(`/v1/admin/billing/statements/${statement}/lines`, { method: "POST", body: { kind: "credit", description: "Goodwill for the outage", amount_cents: 1000 } });
    expect(credit.status).toBe(201);
    const note = await admin(`/v1/admin/billing/statements/${statement}/lines`, { method: "POST", body: { kind: "note", description: "First month on the system" } });
    expect(note.status).toBe(201);
    expect((await admin(`/v1/admin/billing/statements/${statement}/lines`, { method: "POST", body: { kind: "charge", description: "Nothing", amount_cents: 0 } })).status).toBe(400);
    expect((await detail()).total_cents).toBe(13725 - 1000);
    expect((await admin(`/v1/admin/billing/statements/${statement}/recalculate`, { method: "POST" })).status).toBe(200);
    const d = await detail();
    expect(d.total_cents).toBe(12725);
    expect(d.lines.map((l: { kind: string }) => l.kind)).toEqual(["licence", "minutes", "home", "credit", "note"]);
    expect((await admin(`/v1/admin/billing/statements/${statement}/lines/${note.body.id}`, { method: "DELETE" })).status).toBe(200);
    // A calculated line cannot be removed by hand.
    const licence = d.lines[0].id;
    expect((await admin(`/v1/admin/billing/statements/${statement}/lines/${licence}`, { method: "DELETE" })).status).toBe(404);
  });

  it("the clinic sees nothing of a draft, and nothing at all until billing is switched on for it", async () => {
    expect((await mira(`/v1/billing?clinic=${ids.clinic}`)).body).toEqual({ visible: false });
    expect((await mira(`/v1/billing/statements/${statement}`)).status).toBe(404);
    expect((await mira(`/v1/billing/home-accounts?clinic=${ids.clinic}`)).status).toBe(404);
    await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { visible_to_clinic: true, contact_email: "books@synthetic.test", vat_number: "IL-123456789" } });
    const seen = (await mira(`/v1/billing?clinic=${ids.clinic}`)).body;
    expect(seen.visible).toBe(true);
    expect(seen.statements).toEqual([]);
    expect(seen.month.package.name).toBe("Basic");
    expect((await mira(`/v1/billing/statements/${statement}`)).status).toBe(404);
    // A therapist never sees billing.
    expect((await yael(`/v1/billing?clinic=${ids.clinic}`)).body).toEqual({ visible: false });
  });

  it("issuing numbers the statement, sets the due date, tells the billing contact, and fixes the amounts", async () => {
    const res = await admin("/v1/admin/billing/statements/issue", { method: "POST", body: { ids: [statement] } });
    expect(res.status).toBe(200);
    expect(res.body.issued).toHaveLength(1);
    expect(res.body.issued[0].number).toMatch(/^EMB-\d{4}-\d{5}$/);
    const d = await detail();
    expect(d).toMatchObject({ state: "issued", status: "issued", total_cents: 12725, balance_cents: 12725, vat_number: "IL-123456789" });
    expect(d.due_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Math.round((Date.parse(d.due_date) - Date.now()) / 86_400_000)).toBeGreaterThanOrEqual(13);
    // One email, to the billing contact, with the amount and no patient or therapist names.
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.to).toBe("books@synthetic.test");
    expect(outbox[0]!.info).toMatchObject({ month: last, totalCents: 12725, number: d.number });
    expect(JSON.stringify(outbox[0])).not.toMatch(/Noa|Levi|Yael/);
    expect(d.notices).toEqual([expect.objectContaining({ kind: "issued", delivered: true })]);
    // Issuing again does nothing.
    expect((await admin("/v1/admin/billing/statements/issue", { method: "POST", body: { ids: [statement] } })).body.issued).toEqual([]);
    // From here nothing about the amounts can change, by the API or behind it.
    expect((await admin(`/v1/admin/billing/statements/${statement}/lines`, { method: "POST", body: { kind: "charge", description: "Late", amount_cents: 500 } })).status).toBe(409);
    expect((await admin(`/v1/admin/billing/statements/${statement}/recalculate`, { method: "POST" })).status).toBe(409);
    expect((await admin(`/v1/admin/billing/statements/${statement}`, { method: "DELETE" })).status).toBe(409);
    await expect(env.db.query(`UPDATE app.billing_statement SET total_cents = 1 WHERE id = $1`, [statement])).rejects.toThrow(/only be voided/);
    await expect(env.db.query(`DELETE FROM app.billing_statement_line WHERE statement_id = $1`, [statement])).rejects.toThrow(/cannot change/);
    // And a second run of the drafts leaves an issued statement alone.
    const again = await admin("/v1/admin/billing/drafts", { method: "POST", body: { month: last, clinic_id: ids.clinic } });
    expect(again.body).toEqual({ created: 0, recalculated: 0, skipped: 1 });
  });

  it("the clinic's manager reads the issued statement down to the session and the patient; a therapist reads nothing", async () => {
    const seen = (await mira(`/v1/billing?clinic=${ids.clinic}`)).body;
    expect(seen.statements).toHaveLength(1);
    expect(seen.statements[0]).toMatchObject({ id: statement, status: "issued", balance_cents: 12725 });
    expect(seen.payment_instructions).toBe("Bank transfer to the synthetic account");
    const d = (await mira(`/v1/billing/statements/${statement}`)).body.statement;
    expect(d.therapists.map((t: { full_name: string }) => t.full_name)).toEqual(["Yael Bar"]);
    expect(d.sessions).toEqual([expect.objectContaining({ given_name: "Noa", family_name: "Levi", play_seconds: 730, minutes: 13 })]);
    expect(d.home).toEqual([expect.objectContaining({ given_name: "Noa", protocol_name: "Plan", setting: "mixed", therapists: ["Yael Bar"] })]);
    expect(d.lines.at(-1)).toMatchObject({ kind: "credit", description: "Goodwill for the outage", amount_cents: -1000 });
    const home = (await mira(`/v1/billing/home-accounts?clinic=${ids.clinic}&month=${last}`)).body;
    expect(home.fee_cents).toBe(3500);
    expect(home.accounts).toEqual([expect.objectContaining({ given_name: "Noa", active: true })]);
    expect((await yael(`/v1/billing/statements/${statement}`)).status).toBe(404);
    expect((await yael(`/v1/billing/home-accounts?clinic=${ids.clinic}`)).status).toBe(404);
    // Nor does the platform admin: these two list the patients (ADR 0046). Their own statement page has no patients.
    expect((await admin(`/v1/billing/statements/${statement}`)).status).toBe(404);
    expect((await admin(`/v1/billing/home-accounts?clinic=${ids.clinic}`)).status).toBe(404);
    // The manager may change who gets the emails, and nothing else.
    expect((await mira(`/v1/billing/contact?clinic=${ids.clinic}`, { method: "PUT", body: { contact_name: "Dana Books", contact_email: "dana@synthetic.test", contact_phone: "" } })).status).toBe(200);
    expect((await mira(`/v1/billing?clinic=${ids.clinic}`)).body.contact).toEqual({ name: "Dana Books", email: "dana@synthetic.test", phone: null });
    expect((await yael(`/v1/billing/contact?clinic=${ids.clinic}`, { method: "PUT", body: { contact_name: "X", contact_email: "", contact_phone: "" } })).status).toBe(404);
    expect((await mira(`/v1/admin/billing/statements/${statement}/payments`, { method: "POST", body: { paid_on: "2027-01-10", amount_cents: 100, method: "cash" } })).status).toBe(403);
  });

  it("records payments and credits; the balance and the status follow, and a mistake is taken back, never edited", async () => {
    const part = await admin(`/v1/admin/billing/statements/${statement}/payments`, { method: "POST", body: { paid_on: `${thisMonth}-01`, amount_cents: 5000, method: "bank_transfer", reference: "TX-1" } });
    expect(part.status).toBe(201);
    expect(await detail()).toMatchObject({ status: "partly_paid", paid_cents: 5000, balance_cents: 7725 });
    const owed = (await admin("/v1/admin/billing/receivables")).body;
    expect(owed.clinics.find((c: { clinic_id: string }) => c.clinic_id === ids.clinic)).toMatchObject({ balance_cents: 7725, overdue_cents: 0 });
    expect(owed.outstanding_cents).toBeGreaterThanOrEqual(7725);
    // Recorded by mistake: an opposite entry, once.
    expect((await admin(`/v1/admin/billing/payments/${part.body.id}/reverse`, { method: "POST" })).status).toBe(200);
    expect((await admin(`/v1/admin/billing/payments/${part.body.id}/reverse`, { method: "POST" })).status).toBe(409);
    expect(await detail()).toMatchObject({ status: "issued", paid_cents: 0, balance_cents: 12725 });
    await expect(env.db.query(`UPDATE app.billing_payment SET amount_cents = 1 WHERE id = $1`, [part.body.id])).rejects.toThrow(/append-only/);
    // A credit with a reason the clinic can read, then the rest is paid.
    expect((await admin(`/v1/admin/billing/statements/${statement}/credits`, { method: "POST", body: { amount_cents: 725, reason: "Two sessions counted twice" } })).status).toBe(201);
    expect((await admin(`/v1/admin/billing/statements/${statement}/payments`, { method: "POST", body: { paid_on: `${thisMonth}-02`, amount_cents: 12000, method: "bank_transfer" } })).status).toBe(201);
    expect(await detail()).toMatchObject({ status: "paid", balance_cents: 0, credit_cents: 725 });
    const seen = (await mira(`/v1/billing?clinic=${ids.clinic}`)).body;
    expect(seen.statements[0].status).toBe("paid");
    expect(seen.credits).toEqual([expect.objectContaining({ reason: "Two sessions counted twice", amount_cents: 725 })]);
    expect(seen.payments).toHaveLength(3);
    // Each payment was acknowledged with a receipt; taking one back sends nothing.
    expect(outbox.filter((m) => m.info.kind === "receipt").map((m) => m.info.paidCents)).toEqual([5000, 12000]);
    // Money is held on it, so it cannot be voided.
    expect((await admin(`/v1/admin/billing/statements/${statement}/void`, { method: "POST", body: { reason: "Wrong" } })).status).toBe(409);
  });

  it("a statement with nothing paid can be voided with a reason and replaced; one past its due date is overdue", async () => {
    const other = (await admin(`/v1/admin/billing/statements?month=${last}`)).body.statements.find((s: { clinic_id: string; state: string }) => s.clinic_id !== ids.clinic && s.state === "draft");
    expect(other).toBeDefined();
    expect((await admin("/v1/admin/billing/statements/issue", { method: "POST", body: { ids: [other.id] } })).body.issued).toHaveLength(1);
    // Billing is not shown to that clinic: no "statement ready" email went out for it.
    expect(outbox.filter((m) => m.info.kind === "issued")).toHaveLength(1);
    expect((await admin(`/v1/admin/billing/statements/${other.id}/void`, { method: "POST", body: { reason: "Issued to the wrong clinic" } })).status).toBe(200);
    expect((await admin(`/v1/admin/billing/statements/${other.id}`)).body.statement).toMatchObject({ state: "void", status: "void", void_reason: "Issued to the wrong clinic" });
    await expect(env.db.query(`UPDATE app.billing_statement SET void_reason = 'x' WHERE id = $1`, [other.id])).rejects.toThrow(/cannot change/);
    const again = await admin("/v1/admin/billing/drafts", { method: "POST", body: { month: last, clinic_id: other.clinic_id } });
    expect(again.body.created).toBe(1);
    // An older statement of that clinic, issued and due ten days ago, with nothing paid.
    const old = randomUUID();
    await env.db.query(
      `INSERT INTO app.billing_statement (id, clinic_id, month, state, number, package_name, price, terms_days, counts, total_cents, issued_at, due_date)
       VALUES ($1, $2, DATE '2020-03-01', 'issued', 'EMB-TEST-1', 'Basic', '{}', 14, '{}', 5000, now() - interval '24 days', current_date - 10)`,
      [old, other.clinic_id],
    );
    expect((await admin(`/v1/admin/billing/statements/${old}`)).body.statement).toMatchObject({ status: "overdue", days_overdue: 10, balance_cents: 5000 });
    const owed = (await admin("/v1/admin/billing/receivables")).body;
    expect(owed.clinics[0]).toMatchObject({ clinic_id: other.clinic_id, overdue_cents: 5000, days_overdue: 10 });
    expect(owed.buckets).toMatchObject({ d1_30: 5000, d31_60: 0, d61: 0 });
    expect(owed.overdue_cents).toBe(5000);
  });

  it("tells the protocol form whether home use would add an at-home account, only where billing is shown", async () => {
    // Noa already has an at-home account this month.
    expect((await yael(`/v1/billing/home-notice?patient=${patient}`)).body).toEqual({ adds: false });
    const other = randomUUID();
    await env.db.query(`INSERT INTO app.patient (id, clinic_id, given_name, family_name, date_of_birth, status) VALUES ($1, $2, 'Omer', 'Katz', '2017-05-01', 'active')`, [other, ids.clinic]);
    expect((await mira(`/v1/billing/home-notice?patient=${other}`)).body).toEqual({ adds: true });
    // Switched off for the clinic: nobody hears about billing.
    await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { visible_to_clinic: false } });
    expect((await mira(`/v1/billing/home-notice?patient=${other}`)).body).toEqual({ adds: false });
  });
});
