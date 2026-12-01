/**
 * Billing by the clock: the job creates last month's drafts once the month is over and sends the reminders that are
 * due in office hours, as a system user nobody can sign in as. It never issues and never restricts. Synthetic data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { Mailer, StatementEmail } from "../src/email.ts";
import { BILLING_JOB_USER, runBillingJob } from "../src/modules/billing/job.ts";
import { ADMIN_URL, addMember, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

describe.skipIf(!ADMIN_URL)("billing job", () => {
  let env: TestEnv;
  let admin: Api;
  let ids: Awaited<ReturnType<typeof seedClinics>>;
  const outbox: Array<{ to: string; info: StatementEmail }> = [];
  const mailer = {
    available: true,
    async sendInvitation() { return true; },
    async sendConsentRequest() { return true; },
    async sendPasswordReset() { return true; },
    async sendPortalInvite() { return true; },
    async sendStatementReady(to: string, info: StatementEmail) { outbox.push({ to, info }); return true; },
  } satisfies Mailer;
  const st = randomUUID();
  const now = new Date();
  // Two months back is over everywhere, whatever today is.
  const closed = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1)).toISOString().slice(0, 7);
  const run = () => runBillingJob(env.pool, mailer, "https://app.test");
  /** Sets the clinics' clock: the time zone in which it is now `hour` o'clock. */
  const setLocalHour = (hour: number) => {
    const offset = (hour - new Date().getUTCHours() + 24) % 24;
    // POSIX zone names count the other way: "Etc/GMT-3" is three hours ahead of UTC.
    const zone = offset === 0 ? "UTC" : offset <= 12 ? `Etc/GMT-${offset}` : `Etc/GMT+${24 - offset}`;
    return env.db.query(`UPDATE app.clinic SET timezone = $1`, [zone]);
  };

  beforeAll(async () => {
    env = await setupApi({ mailer });
  });
  afterAll(async () => env?.close());

  it("does nothing while there is no organisation", async () => {
    expect(await run()).toEqual({ ran: false, drafts: 0, reminders: 0 });
  });

  it("acts as a system user with no sign-in account", async () => {
    ids = await seedClinics(env.db);
    const a = await staffClient(env, "admin@synthetic.test", "Ada Admin");
    const y = await staffClient(env, "yael@synthetic.test", "Yael Bar");
    admin = a.api;
    await env.db.query(`INSERT INTO app.membership (user_id, organization_id, role, status) VALUES ($1, $2, 'platform_admin', 'active')`, [a.userId, ids.org]);
    await addMember(env.db, y.userId, ids.org, ids.clinic, "therapist");
    await env.db.query(`INSERT INTO app.staff_activity_day (user_id, day) VALUES ($1, $2::date + 3)`, [y.userId, `${closed}-01`]);
    await admin("/v1/admin/billing/settings", { method: "PUT", body: { first_billed_month: "2020-01", auto_drafts: false, auto_reminders: false } });
    expect(await run()).toEqual({ ran: true, drafts: 0, reminders: 0 });
    const user = (await env.db.query(`SELECT email, full_name, status FROM app.app_user WHERE id = $1`, [BILLING_JOB_USER])).rows[0];
    expect(user).toMatchObject({ email: "billing-job@system.invalid", full_name: "Billing (automatic)" });
    // Nobody can sign in as it: there is no sign-in account for that address.
    const signIn = await env.app.request("/api/auth/sign-in/email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "billing-job@system.invalid", password: "anything at all 123" }) });
    expect(signIn.status).toBeGreaterThanOrEqual(400);
    // It is in no list of staff.
    expect(JSON.stringify((await admin("/v1/admin/users")).body)).not.toContain("system.invalid");
    const s = (await admin("/v1/admin/billing/settings")).body.settings;
    expect(s).toMatchObject({ auto_drafts: false, auto_reminders: false, job_last_result: { drafts: 0, reminders: 0 } });
    expect(s.job_last_run_at).toBeTruthy();
  });

  it("creates the drafts of a month that is over, once, and never recalculates or issues them", async () => {
    await admin("/v1/admin/billing/settings", { method: "PUT", body: { auto_drafts: true } });
    // The job looks at last month; make "last month" the closed one by creating its drafts the way the job does.
    const { createDrafts } = await import("../src/modules/billing/statements.ts");
    const { withUser } = await import("../src/context.ts");
    const asJob = <T>(fn: Parameters<typeof withUser<T>>[3]) => withUser(env.pool, BILLING_JOB_USER, randomUUID(), fn);
    const first = await asJob((db) => createDrafts(db, closed, { clinicId: null, recalculate: false }));
    expect(first).toMatchObject({ created: 2, recalculated: 0 });
    const drafts = (await admin(`/v1/admin/billing/statements?month=${closed}`)).body.statements;
    expect(drafts.map((d: { state: string }) => d.state)).toEqual(["draft", "draft"]);
    expect(drafts.find((d: { clinic_id: string }) => d.clinic_id === ids.clinic).total_cents).toBe(9900);
    // The admin adds a line; a later run of the job leaves the draft exactly as it is.
    const mine = drafts.find((d: { clinic_id: string }) => d.clinic_id === ids.clinic).id;
    await admin(`/v1/admin/billing/statements/${mine}/lines`, { method: "POST", body: { kind: "credit", description: "Goodwill", amount_cents: 900 } });
    expect(await asJob((db) => createDrafts(db, closed, { clinicId: null, recalculate: false }))).toEqual({ created: 0, recalculated: 0, skipped: 2 });
    expect((await admin(`/v1/admin/billing/statements/${mine}`)).body.statement).toMatchObject({ state: "draft", total_cents: 9000 });
    // The real run, for last month: whether or not that month is over yet today, nothing is ever issued.
    const real = await run();
    expect(real.ran).toBe(true);
    expect((await env.db.query(`SELECT count(*)::int AS n FROM app.billing_statement WHERE state <> 'draft'`)).rows[0].n).toBe(0);
  });

  it("sends the reminders that are due, in office hours only, once", async () => {
    await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { visible_to_clinic: true, contact_email: "books@synthetic.test" } });
    await env.db.query(
      `INSERT INTO app.billing_statement (id, clinic_id, month, state, number, package_name, price, terms_days, counts, total_cents, issued_at, due_date)
       VALUES ($1, $2, DATE '2020-01-01', 'issued', 'EMB-T-1', 'Basic', '{}', 14, '{}', 10000, now() - interval '20 days', current_date - 5)`,
      [st, ids.clinic],
    );
    // Switched off: nothing goes out.
    await setLocalHour(11);
    expect((await run()).reminders).toBe(0);
    await admin("/v1/admin/billing/settings", { method: "PUT", body: { auto_reminders: true } });
    // Night at the clinic: it waits.
    await setLocalHour(3);
    expect((await run()).reminders).toBe(0);
    expect(outbox).toEqual([]);
    // Morning: it goes out, to the billing contact, once.
    await setLocalHour(11);
    expect((await run()).reminders).toBe(1);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ to: "books@synthetic.test", info: { kind: "overdue", number: "EMB-T-1", url: `https://app.test/billing/statements/${st}` } });
    expect((await run()).reminders).toBe(0);
    expect(outbox).toHaveLength(1);
    // The notice is on record, and the clinic's account was not touched.
    expect((await admin(`/v1/admin/billing/statements/${st}`)).body.statement.notices).toEqual([expect.objectContaining({ kind: "overdue", delivered: true })]);
    expect((await admin(`/v1/admin/billing/clinics/${ids.clinic}/account`)).body.state).toBe("active");
  });

  it("only one instance runs it at a time", async () => {
    await env.db.query(`UPDATE app.billing_settings SET job_claimed_until = now() + interval '10 minutes'`);
    expect(await run()).toEqual({ ran: false, drafts: 0, reminders: 0 });
    // A claim left behind by an instance that died expires.
    await env.db.query(`UPDATE app.billing_settings SET job_claimed_until = now() - interval '1 minute'`);
    expect((await run()).ran).toBe(true);
  });
});
