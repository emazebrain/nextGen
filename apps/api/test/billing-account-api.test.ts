/**
 * Billing, phase 3b: restricting and suspending a clinic. Restricted: no new patients or protocols. Suspended: no
 * sessions either, in the clinic or at home. Only the platform admin decides, with a reason. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ADMIN_URL, addMember, guardianClient, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

describe.skipIf(!ADMIN_URL)("clinic account state", () => {
  let env: TestEnv;
  let admin: Api;
  let yael: Api;
  let mira: Api;
  let miri: Api;
  let ids: Awaited<ReturnType<typeof seedClinics>>;
  const dana = randomUUID();
  const eli = randomUUID();
  let home: { id: string }[] = [];
  let clinicSession: string;

  const step = {
    game_id: "catch-me-if-you-can", session_mode: "timed_lives", duration_s: 300, lives: 3, difficulty_start: 2,
    hemisphere: "left", timer_position: "left", practice: "auto", trial_window_ms: null, game_params: {},
    progression: { metric: "accuracy", up_at: 0.8, up_after: 2, down_below: 0.5, down_after: 1 },
  };
  const plan = (setting: string) => ({ template_id: null, name: "Plan", description: null, weeks: 1, sessions_per_week: 2, setting, start_date: new Date().toISOString().slice(0, 10), steps: [step] });
  const newPatient = (given: string, clinic = ids.clinic) => ({ clinic_id: clinic, given_name: given, family_name: "Synthetic", date_of_birth: "2018-03-01", preferred_locale: "he" });
  const setState = (state: string, reason = "Statement EMB-T-1 unpaid", clinic = ids.clinic) => admin(`/v1/admin/billing/clinics/${clinic}/account`, { method: "POST", body: { state, reason } });

  beforeAll(async () => {
    env = await setupApi();
    ids = await seedClinics(env.db);
    const a = await staffClient(env, "admin@synthetic.test", "Ada Admin");
    const y = await staffClient(env, "yael@synthetic.test", "Yael Bar");
    const m = await staffClient(env, "mira@synthetic.test", "Mira Tal");
    const g = await guardianClient(env, "miri@synthetic.test", "Miri Katz");
    admin = a.api;
    yael = y.api;
    mira = m.api;
    miri = g.api;
    await env.db.query(`INSERT INTO app.membership (user_id, organization_id, role, status) VALUES ($1, $2, 'platform_admin', 'active')`, [a.userId, ids.org]);
    await addMember(env.db, y.userId, ids.org, ids.clinic, "therapist");
    await addMember(env.db, y.userId, ids.org, ids.other, "therapist");
    await addMember(env.db, m.userId, ids.org, ids.clinic, "clinic_manager");
    for (const [id, given] of [[dana, "Dana"], [eli, "Eli"]] as const) {
      await env.db.query(`INSERT INTO app.patient (id, clinic_id, given_name, family_name, date_of_birth, status) VALUES ($1,$2,$3,'Katz','2018-03-01','active')`, [id, ids.clinic, given]);
      await env.db.query(`INSERT INTO app.patient_care_team (patient_id, user_id) VALUES ($1,$2)`, [id, y.userId]);
      await env.db.query(`INSERT INTO app.consent (patient_id, purpose, decision, policy_version, method, captured_by, record_hash) VALUES ($1,'treatment','granted','v1','in_clinic_esign',$2,'\\x00')`, [id, y.userId]);
    }
    const gid = (await env.db.query<{ id: string }>(`INSERT INTO app.guardian (clinic_id, full_name, phone, created_by, user_id) VALUES ($1,'Miri Katz','+972 50 000 0000',$2,$3) RETURNING id`, [ids.clinic, y.userId, g.userId])).rows[0]!.id;
    await env.db.query(`INSERT INTO app.guardian_patient (guardian_id, patient_id, relationship, is_legal_guardian) VALUES ($1,$2,'parent',true)`, [gid, dana]);
    // Dana practises at home; Eli comes to the clinic.
    const h = await yael(`/v1/patients/${dana}/assignment`, { method: "POST", body: plan("home") });
    expect(h.status, JSON.stringify(h.body)).toBe(201);
    home = h.body.assignment.sessions;
    const cl = await yael(`/v1/patients/${eli}/assignment`, { method: "POST", body: plan("clinic") });
    expect(cl.status, JSON.stringify(cl.body)).toBe(201);
    clinicSession = cl.body.assignment.sessions[0].id;
  });
  afterAll(async () => env?.close());

  it("only the platform admin changes the state, and always with a reason", async () => {
    for (const who of [yael, mira]) expect((await who(`/v1/admin/billing/clinics/${ids.clinic}/account`, { method: "POST", body: { state: "restricted", reason: "x" } })).status).toBe(403);
    expect((await admin(`/v1/admin/billing/clinics/${ids.clinic}/account`, { method: "POST", body: { state: "restricted", reason: " " } })).status).toBe(400);
    expect((await setState("active")).status).toBe(409);
    expect((await yael(`/v1/billing/account?clinic=${ids.clinic}`)).body).toEqual({ state: "active" });
  });

  it("active: patients, protocols and sessions work", async () => {
    expect((await yael("/v1/patients", { method: "POST", body: newPatient("Before") })).status).toBe(201);
    expect((await yael(`/v1/planned-sessions/${clinicSession}/launch`, { method: "POST", body: {} })).status).toBe(200);
    expect((await miri(`/v1/parent/children/${dana}/sessions`)).body.paused).toBe(false);
  });

  it("restricted: no new patients or protocols; sessions of existing patients run as normal", async () => {
    expect((await setState("restricted")).status).toBe(200);
    expect((await yael(`/v1/billing/account?clinic=${ids.clinic}`)).body).toEqual({ state: "restricted" });
    const added = await yael("/v1/patients", { method: "POST", body: newPatient("Blocked") });
    expect(added.status).toBe(409);
    expect(added.body).toEqual({ error: "clinic_restricted" });
    // A patient with no protocol yet cannot be given one.
    const before = (await yael("/v1/patients")).body.patients.find((p: { given_name: string }) => p.given_name === "Before");
    const assigned = await yael(`/v1/patients/${before.id}/assignment`, { method: "POST", body: plan("clinic") });
    expect(assigned.status).toBe(409);
    expect(assigned.body).toEqual({ error: "clinic_restricted" });
    // Existing patients carry on, in the clinic and at home.
    expect((await yael(`/v1/planned-sessions/${clinicSession}/launch`, { method: "POST", body: {} })).status).toBe(200);
    expect((await miri(`/v1/parent/children/${dana}/sessions/${home[0]!.id}/launch`, { method: "POST", body: {} })).status).toBe(200);
    // Records stay readable.
    expect((await yael(`/v1/patients/${dana}`)).status).toBe(200);
    // The organisation's other clinic is not touched.
    expect((await yael("/v1/patients", { method: "POST", body: newPatient("Haifa", ids.other) })).status).toBe(201);
    expect((await yael(`/v1/billing/account?clinic=${ids.other}`)).body).toEqual({ state: "active" });
  });

  it("suspended: sessions cannot be started in the clinic or at home; the family is told only that they are paused", async () => {
    expect((await setState("suspended", "No answer for six weeks")).status).toBe(200);
    const staff = await yael(`/v1/planned-sessions/${clinicSession}/launch`, { method: "POST", body: {} });
    expect(staff.status).toBe(409);
    expect(staff.body).toEqual({ error: "clinic_paused" });
    const parent = await miri(`/v1/parent/children/${dana}/sessions/${home[0]!.id}/launch`, { method: "POST", body: {} });
    expect(parent.status).toBe(409);
    expect(parent.body).toEqual({ error: "clinic_paused" });
    const list = await miri(`/v1/parent/children/${dana}/sessions`);
    expect(list.body.paused).toBe(true);
    expect(JSON.stringify(list.body)).not.toMatch(/unpaid|No answer|suspend/i);
    expect((await yael("/v1/patients", { method: "POST", body: newPatient("Blocked") })).status).toBe(409);
    expect((await yael(`/v1/patients/${dana}`)).status).toBe(200);
  });

  it("keeps who did what and why, for the platform admin only, and never changes it", async () => {
    const acc = (await admin(`/v1/admin/billing/clinics/${ids.clinic}/account`)).body;
    expect(acc.state).toBe("suspended");
    expect(acc.events.map((e: { state: string; reason: string; created_by: string }) => [e.state, e.reason, e.created_by])).toEqual([
      ["suspended", "No answer for six weeks", "Ada Admin"],
      ["restricted", "Statement EMB-T-1 unpaid", "Ada Admin"],
    ]);
    expect((await mira(`/v1/admin/billing/clinics/${ids.clinic}/account`)).status).toBe(403);
    await expect(env.db.query(`DELETE FROM app.billing_account_event WHERE clinic_id = $1`, [ids.clinic])).rejects.toThrow(/append-only/);
    expect((await admin(`/v1/admin/billing/clinics?month=${new Date().toISOString().slice(0, 7)}`)).body.clinics.find((c: { clinic_id: string }) => c.clinic_id === ids.clinic).account_state).toBe("suspended");
  });

  it("with nothing overdue the clinic is offered for reactivation, and reactivating lifts everything at once", async () => {
    expect((await admin("/v1/admin/billing/follow-up")).body.can_reactivate).toEqual([expect.objectContaining({ clinic_id: ids.clinic, account_state: "suspended" })]);
    expect((await setState("active", "Paid in full")).status).toBe(200);
    expect((await admin("/v1/admin/billing/follow-up")).body.can_reactivate).toEqual([]);
    expect((await yael(`/v1/planned-sessions/${clinicSession}/launch`, { method: "POST", body: {} })).status).toBe(200);
    expect((await yael("/v1/patients", { method: "POST", body: newPatient("After") })).status).toBe(201);
    expect((await miri(`/v1/parent/children/${dana}/sessions`)).body.paused).toBe(false);
  });
});
