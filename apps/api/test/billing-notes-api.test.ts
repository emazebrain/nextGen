/**
 * Billing: who is told what beside statements. The billing contact defaults to the clinic's manager; a clinic is
 * emailed when its account is restricted, suspended or reactivated and when its prices change; and a clinic can
 * have its own day counts for the stages. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { StatementEmail } from "../src/email.ts";
import { ADMIN_URL, addMember, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

describe.skipIf(!ADMIN_URL)("billing notes to clinics", () => {
  let env: TestEnv;
  let admin: Api;
  let mira: Api;
  let ids: Awaited<ReturnType<typeof seedClinics>>;
  const statements: Array<{ to: string; info: StatementEmail }> = [];
  const notes: Array<{ to: string; subject: string; text: string }> = [];
  const st = randomUUID();
  const month = new Date().toISOString().slice(0, 7);

  beforeAll(async () => {
    env = await setupApi({
      mailer: {
        available: true,
        async sendInvitation() { return true; },
        async sendConsentRequest() { return true; },
        async sendPasswordReset() { return true; },
        async sendPortalInvite() { return true; },
        async sendStatementReady(to, info) { statements.push({ to, info }); return true; },
        async sendBillingNote(to, m) { notes.push({ to, subject: m.subject, text: m.text }); return true; },
      },
    });
    ids = await seedClinics(env.db);
    const a = await staffClient(env, "admin@synthetic.test", "Ada Admin");
    const m = await staffClient(env, "mira@synthetic.test", "Mira Tal");
    admin = a.api;
    mira = m.api;
    await env.db.query(`INSERT INTO app.membership (user_id, organization_id, role, status) VALUES ($1, $2, 'platform_admin', 'active')`, [a.userId, ids.org]);
    await addMember(env.db, m.userId, ids.org, ids.clinic, "clinic_manager");
    await env.db.query(`UPDATE app.organization SET default_locale = 'en' WHERE id = $1`, [ids.org]);
    // $100, due ten days ago.
    await env.db.query(
      `INSERT INTO app.billing_statement (id, clinic_id, month, state, number, package_name, price, terms_days, counts, total_cents, issued_at, due_date)
       VALUES ($1, $2, DATE '2020-01-01', 'issued', 'EMB-T-1', 'Basic', '{}', 14, '{}', 10000, now() - interval '24 days', current_date - 10)`,
      [st, ids.clinic],
    );
  });
  afterAll(async () => env?.close());

  const followUp = async () => (await admin("/v1/admin/billing/follow-up")).body;

  it("sends nothing to a clinic that is not shown billing", async () => {
    expect((await followUp()).reminders).toEqual([]);
    expect((await admin(`/v1/admin/billing/clinics/${ids.clinic}/account`, { method: "POST", body: { state: "restricted", reason: "Unpaid" } })).body).toEqual({ ok: true, emailed: false });
    await admin(`/v1/admin/billing/clinics/${ids.clinic}/account`, { method: "POST", body: { state: "active", reason: "Test" } });
    expect(notes).toEqual([]);
  });

  it("with no billing contact set, billing emails go to the clinic's manager", async () => {
    await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { visible_to_clinic: true } });
    expect((await followUp()).reminders).toEqual([expect.objectContaining({ statement_id: st, kind: "overdue" })]);
    expect((await admin("/v1/admin/billing/follow-up/send", { method: "POST" })).body).toEqual({ due: 1, sent: 1 });
    expect(statements.map((m) => m.to)).toEqual(["mira@synthetic.test"]);
    // Once a contact is set, it is used instead.
    await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { contact_email: "books@synthetic.test" } });
    await admin(`/v1/admin/billing/statements/${st}/payments`, { method: "POST", body: { paid_on: new Date().toISOString().slice(0, 10), amount_cents: 1000, method: "cash" } });
    expect(statements.at(-1)).toMatchObject({ to: "books@synthetic.test", info: { kind: "receipt" } });
    // The helper answers nobody but the platform admin.
    await env.db.query(`SELECT set_config('app.user_id', '', false)`);
    expect((await env.db.query(`SET ROLE emb_app; SELECT app.billing_contact_email('${ids.clinic}') AS e`) as unknown as Array<{ rows: Array<{ e: string | null }> }>)[1]!.rows[0]!.e).toBeNull();
    await env.db.query(`RESET ROLE`);
  });

  it("a clinic can have its own day counts for the stages", async () => {
    // Ten days late: on the to-call list with the platform's 7 days, off it when this clinic is given 12.
    expect((await followUp()).to_call.map((c: { clinic_id: string }) => c.clinic_id)).toEqual([ids.clinic]);
    expect((await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { follow_up_days: 12, final_notice_days: 9 } })).status).toBe(200);
    const f = await followUp();
    expect(f.to_call).toEqual([]);
    // Its final notice comes at 9 days instead of 14, so one is due now.
    expect(f.reminders).toEqual([expect.objectContaining({ statement_id: st, kind: "final" })]);
    const row = (await admin(`/v1/admin/billing/clinics/${ids.clinic}?month=${month}`)).body.clinic;
    expect(row).toMatchObject({ follow_up_days: 12, final_notice_days: 9, restrict_days: null });
    // Empty again: back to the platform's.
    await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { follow_up_days: null, final_notice_days: null } });
    expect((await followUp()).to_call).toHaveLength(1);
    expect((await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { restrict_days: 0 } })).status).toBe(400);
  });

  it("tells the clinic when its account is restricted, suspended or reactivated, without the admin's reason", async () => {
    const set = (state: string) => admin(`/v1/admin/billing/clinics/${ids.clinic}/account`, { method: "POST", body: { state, reason: "Owner did not answer three calls" } });
    expect((await set("restricted")).body).toEqual({ ok: true, emailed: true });
    expect((await set("suspended")).body.emailed).toBe(true);
    expect((await set("active")).body.emailed).toBe(true);
    expect(notes.map((n) => n.to)).toEqual(["books@synthetic.test", "books@synthetic.test", "books@synthetic.test"]);
    expect(notes[0]!.text).toMatch(/new patients and protocols.*paused/i);
    expect(notes[0]!.text).toMatch(/existing patients continue/i);
    expect(notes[1]!.subject).toMatch(/sessions are paused/);
    expect(notes[2]!.subject).toMatch(/active again/);
    expect(notes.map((n) => n.text).join()).not.toMatch(/three calls|Mira|Ada/);
  });

  it("tells the clinic its new prices when its package or its package's prices change, and shows them in its Billing section", async () => {
    notes.length = 0;
    const pkgs = (await admin("/v1/admin/billing/packages")).body.packages as Array<{ id: string; name: string; current: { price: Record<string, unknown> } }>;
    const melillo = pkgs.find((p) => p.name === "Melillo Centers")!;
    const next = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 2, 1)).toISOString().slice(0, 7);
    expect((await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { package_id: melillo.id, effective_month: next } })).status).toBe(200);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ to: "books@synthetic.test" });
    expect(notes[0]!.text).toMatch(/Melillo Centers/);
    expect(notes[0]!.text).toMatch(/At-home account, per month: \$28\.00/);
    // Saving the same assignment again changes nothing, so nobody is told again.
    await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { package_id: melillo.id, effective_month: next } });
    expect(notes).toHaveLength(1);
    // New prices in the package the clinic will be on: told once more. A package it is not on: not told.
    const price = { ...melillo.current.price, home_cents: 3000 };
    expect((await admin(`/v1/admin/billing/packages/${melillo.id}`, { method: "PUT", body: { price, effective_month: next } })).status).toBe(200);
    expect(notes).toHaveLength(2);
    expect(notes[1]!.text).toMatch(/\$30\.00/);
    const basic = pkgs.find((p) => p.name === "Basic")!;
    await admin(`/v1/admin/billing/packages/${basic.id}`, { method: "PUT", body: { price: { ...basic.current.price, home_cents: 3600 }, effective_month: next } });
    expect(notes).toHaveLength(2);
    // The manager sees what is coming.
    const seen = (await mira(`/v1/billing?clinic=${ids.clinic}`)).body;
    expect(seen.month.package.name).toBe("Basic");
    expect(seen.upcoming_prices).toMatchObject({ month: next, package: { name: "Melillo Centers", price: { home_cents: 3000 } } });
  });
});
