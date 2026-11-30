/**
 * Billing, phase 3a: reminders that are due, the to-call list and contact log, more time on a statement, receipts.
 * Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { StatementEmail } from "../src/email.ts";
import { statementMessage } from "../src/email.ts";
import { ADMIN_URL, addMember, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

describe.skipIf(!ADMIN_URL)("billing follow-up API", () => {
  let env: TestEnv;
  let admin: Api;
  let mira: Api;
  let ids: Awaited<ReturnType<typeof seedClinics>>;
  const outbox: Array<{ to: string; info: StatementEmail }> = [];
  const st = { soon: randomUUID(), late: randomUUID(), veryLate: randomUUID(), haifa: randomUUID() };

  /** An issued statement of $100 with the due date `days` from today (negative: in the past). */
  const issued = (id: string, clinic: string, month: string, days: number, number: string) =>
    env.db.query(
      `INSERT INTO app.billing_statement (id, clinic_id, month, state, number, package_name, price, terms_days, counts, total_cents, issued_at, due_date)
       VALUES ($1, $2, $3::date, 'issued', $4, 'Basic', '{}', 14, '{}', 10000, now() - interval '40 days', current_date + $5::int)`,
      [id, clinic, month, number, days],
    );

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
    const m = await staffClient(env, "mira@synthetic.test", "Mira Tal");
    admin = a.api;
    mira = m.api;
    await env.db.query(`INSERT INTO app.membership (user_id, organization_id, role, status) VALUES ($1, $2, 'platform_admin', 'active')`, [a.userId, ids.org]);
    await addMember(env.db, m.userId, ids.org, ids.clinic, "clinic_manager");
    await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { visible_to_clinic: true, contact_email: "books@synthetic.test" } });
    await issued(st.soon, ids.clinic, "2020-03-01", 2, "EMB-T-1");
    await issued(st.late, ids.clinic, "2020-02-01", -3, "EMB-T-2");
    await issued(st.veryLate, ids.clinic, "2020-01-01", -15, "EMB-T-3");
    // Haifa is not shown billing: it is followed up by phone only.
    await issued(st.haifa, ids.other, "2020-01-01", -30, "EMB-T-4");
  });
  afterAll(async () => {
    await env?.close();
  });

  const followUp = async () => (await admin("/v1/admin/billing/follow-up")).body;

  it("is for platform admins only", async () => {
    expect((await mira("/v1/admin/billing/follow-up")).status).toBe(403);
    expect((await mira("/v1/admin/billing/follow-up/send", { method: "POST" })).status).toBe(403);
    expect((await mira(`/v1/admin/billing/clinics/${ids.clinic}/contacts`)).status).toBe(403);
  });

  it("lists the reminder each unpaid statement has reached, the clinics to call, and those awaiting a decision", async () => {
    const f = await followUp();
    expect(Object.fromEntries(f.reminders.map((r: { statement_id: string; kind: string }) => [r.statement_id, r.kind]))).toEqual({ [st.soon]: "reminder", [st.late]: "overdue", [st.veryLate]: "final" });
    // 15 days late: past the follow-up day (7), not yet at the decision day (21). Two late statements: "repeated".
    expect(f.to_call).toEqual([expect.objectContaining({ clinic_id: ids.clinic, days_overdue: 15, overdue_cents: 20000, balance_cents: 30000, repeated: true, last_contact: null })]);
    expect(f.awaiting_decision).toEqual([expect.objectContaining({ clinic_id: ids.other, days_overdue: 30 })]);
  });

  it("sends each due reminder once, to the billing contact, with no patient or staff names", async () => {
    const sent = await admin("/v1/admin/billing/follow-up/send", { method: "POST" });
    expect(sent.body).toEqual({ due: 3, sent: 3 });
    expect(outbox.map((m) => m.info.kind).sort()).toEqual(["final", "overdue", "reminder"]);
    expect(outbox.every((m) => m.to === "books@synthetic.test")).toBe(true);
    const final = outbox.find((m) => m.info.kind === "final")!.info;
    expect(final).toMatchObject({ number: "EMB-T-3", balanceCents: 10000 });
    expect(final.restrictDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // The final notice says what may be paused and that existing patients' sessions continue.
    expect(statementMessage({ ...final, locale: "en" }).text).toMatch(/new patients and protocols/);
    expect(statementMessage({ ...final, locale: "he" }).html).toContain('dir="rtl"');
    expect((await followUp()).reminders).toEqual([]);
    expect((await admin("/v1/admin/billing/follow-up/send", { method: "POST" })).body).toEqual({ due: 0, sent: 0 });
    expect(outbox).toHaveLength(3);
  });

  it("a logged contact takes the clinic off the to-call list; no answer does not; a promise pauses reminders until its date", async () => {
    const log = (body: Record<string, unknown>) => admin(`/v1/admin/billing/clinics/${ids.clinic}/contacts`, { method: "POST", body: { contacted_on: new Date().toISOString().slice(0, 10), channel: "call", ...body } });
    expect((await log({ outcome: "promised" })).status).toBe(400);
    expect((await log({ outcome: "no_answer" })).status).toBe(201);
    expect((await followUp()).to_call).toHaveLength(1);
    const promised = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    expect((await log({ outcome: "promised", promised_date: promised, person: "Dana Books", note: "Will pay after the board meets" })).status).toBe(201);
    const f = await followUp();
    expect(f.to_call).toEqual([]);
    const contacts = (await admin(`/v1/admin/billing/clinics/${ids.clinic}/contacts`)).body.contacts;
    expect(contacts.map((k: { outcome: string }) => k.outcome)).toEqual(["promised", "no_answer"]);
    expect(contacts[0]).toMatchObject({ promised_date: promised, person: "Dana Books", created_by: "Ada Admin" });
    // The log is never changed.
    await expect(env.db.query(`UPDATE app.billing_contact_log SET note = 'x' WHERE clinic_id = $1`, [ids.clinic])).rejects.toThrow(/append-only/);
    // A promise that has passed without payment puts the clinic back on the list.
    await env.db.query(`ALTER TABLE app.billing_contact_log DISABLE TRIGGER billing_contact_log_append_only`);
    await env.db.query(`UPDATE app.billing_contact_log SET promised_date = current_date - 1 WHERE outcome = 'promised'`);
    await env.db.query(`ALTER TABLE app.billing_contact_log ENABLE TRIGGER billing_contact_log_append_only`);
    expect((await followUp()).to_call).toHaveLength(1);
  });

  it("more time moves the due date with a reason the clinic reads, and the stages start again from it", async () => {
    const soon = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    expect((await admin(`/v1/admin/billing/statements/${st.veryLate}/extend`, { method: "POST", body: { due_date: "2020-01-01", reason: "Earlier" } })).status).toBe(409);
    expect((await admin(`/v1/admin/billing/statements/${st.veryLate}/extend`, { method: "POST", body: { due_date: soon, reason: "Agreed on the phone" } })).status).toBe(200);
    const d = (await admin(`/v1/admin/billing/statements/${st.veryLate}`)).body.statement;
    expect(d).toMatchObject({ status: "issued", days_overdue: 0, due_date: soon });
    expect(d.first_due_date).not.toBe(soon);
    expect(d.extensions).toEqual([expect.objectContaining({ due_date: soon, reason: "Agreed on the phone" })]);
    // The clinic's manager sees the new date and the reason.
    const seen = (await mira(`/v1/billing/statements/${st.veryLate}`)).body.statement;
    expect(seen).toMatchObject({ due_date: soon });
    expect(seen.extensions[0].reason).toBe("Agreed on the phone");
    // A reminder for the new due date is due again, although one stage was already sent for the old date.
    expect((await followUp()).reminders.map((r: { statement_id: string; kind: string }) => [r.statement_id, r.kind])).toContainEqual([st.veryLate, "reminder"]);
  });

  it("no reminders go out while they are paused for the clinic", async () => {
    const until = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    expect((await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { reminders_paused_until: until } })).status).toBe(200);
    expect((await followUp()).reminders).toEqual([]);
    await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { reminders_paused_until: null } });
    expect((await followUp()).reminders.length).toBeGreaterThan(0);
  });

  it("recording a payment sends a receipt with what is left to pay", async () => {
    const before = outbox.length;
    const pay = await admin(`/v1/admin/billing/statements/${st.late}/payments`, { method: "POST", body: { paid_on: new Date().toISOString().slice(0, 10), amount_cents: 4000, method: "bank_transfer" } });
    expect(pay.status).toBe(201);
    expect(outbox).toHaveLength(before + 1);
    expect(outbox.at(-1)!.info).toMatchObject({ kind: "receipt", paidCents: 4000, balanceCents: 6000, number: "EMB-T-2" });
    // A clinic that is not shown billing gets no email.
    await admin(`/v1/admin/billing/statements/${st.haifa}/payments`, { method: "POST", body: { paid_on: new Date().toISOString().slice(0, 10), amount_cents: 1000, method: "cash" } });
    expect(outbox).toHaveLength(before + 1);
  });

  it("the day counts of the stages are settings", async () => {
    expect((await admin("/v1/admin/billing/settings")).body.settings).toMatchObject({ remind_before_days: 3, overdue_after_days: 1, follow_up_days: 7, final_notice_days: 14, restrict_days: 21 });
    expect((await admin("/v1/admin/billing/settings", { method: "PUT", body: { follow_up_days: 40 } })).status).toBe(200);
    // Haifa is 30 days late: now before the follow-up day, so it is on neither list... and it is past the decision day (21), so it still awaits a decision.
    const f = await followUp();
    expect(f.to_call).toEqual([]);
    expect((await admin("/v1/admin/billing/settings", { method: "PUT", body: { follow_up_days: 0 } })).status).toBe(400);
  });
});
