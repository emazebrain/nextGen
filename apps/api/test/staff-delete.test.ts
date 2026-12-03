/** Deleting a staff member for good: who may, what is erased, what is kept, and coming back (ADR 0035). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ADMIN_URL, addMember, client, platformAdmin, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

describe.skipIf(!ADMIN_URL)("deleting a staff member", () => {
  let env: TestEnv;
  let admin: Api;
  let ronit: Api; // manager of clinic one
  let ofer: Api; // organisation admin
  let dana: { api: Api; userId: string }; // therapist in clinic one
  let yael: { api: Api; userId: string }; // therapist in clinic one AND in another organisation
  let gil: { api: Api; userId: string }; // therapist in the organisation's other clinic
  let ids: Awaited<ReturnType<typeof seedClinics>>;
  const patient = randomUUID();
  const otherOrg = randomUUID();
  const otherClinic = randomUUID();

  beforeAll(async () => {
    env = await setupApi();
    ids = await seedClinics(env.db);
    admin = (await platformAdmin(env)).api;
    const r = await staffClient(env, "ronit@synthetic.test", "Ronit Manager");
    const o = await staffClient(env, "ofer@synthetic.test", "Ofer Admin");
    dana = await staffClient(env, "dana@synthetic.test", "Dana Lev");
    yael = await staffClient(env, "yael@synthetic.test", "Yael Bar");
    gil = await staffClient(env, "gil@synthetic.test", "Gil Paz");
    ronit = r.api;
    ofer = o.api;
    await env.db.query(`INSERT INTO app.organization (id, name, region) VALUES ($1,'Elsewhere','il')`, [otherOrg]);
    await env.db.query(`INSERT INTO app.clinic (id, organization_id, name, country_code, timezone) VALUES ($1,$2,'Elsewhere clinic','IL','Asia/Jerusalem')`, [otherClinic, otherOrg]);
    await addMember(env.db, r.userId, ids.org, ids.clinic, "clinic_manager");
    await env.db.query(`INSERT INTO app.membership (user_id, organization_id, clinic_id, role) VALUES ($1,$2,NULL,'org_admin')`, [o.userId, ids.org]);
    await addMember(env.db, dana.userId, ids.org, ids.clinic, "therapist");
    await addMember(env.db, yael.userId, ids.org, ids.clinic, "therapist");
    await addMember(env.db, yael.userId, otherOrg, otherClinic, "therapist");
    await addMember(env.db, gil.userId, ids.org, ids.other, "therapist");
    await env.db.query(`INSERT INTO app.patient (id, clinic_id, given_name, family_name, date_of_birth, status) VALUES ($1,$2,'Noa','Levi','2018-03-01','active')`, [patient, ids.clinic]);
    await env.db.query(`INSERT INTO app.patient_care_team (patient_id, user_id) VALUES ($1,$2)`, [patient, dana.userId]);
    // Something Dana wrote about the patient: it must outlive her account.
    await env.db.query(`INSERT INTO app.consent (patient_id, purpose, decision, policy_version, method, captured_by, record_hash) VALUES ($1,'treatment','granted','v1','in_clinic_esign',$2,'\\x00')`, [patient, dana.userId]);
  });
  afterAll(async () => env?.close());

  it("says who may delete whom, and what it would touch", async () => {
    const seen = await ronit(`/v1/staff/${dana.userId}/deletion`);
    expect(seen.status, JSON.stringify(seen.body)).toBe(200);
    expect(seen.body).toEqual({
      user: { email: "dana@synthetic.test", full_name: "Dana Lev" },
      impact: { patients: 1, clinics: 1, message_threads: 0, tablets: 0, last_manager_of: 0 },
      // Who could take over her patient: the other therapist of that clinic.
      handover: [{ id: yael.userId, full_name: "Yael Bar", patients: 1 }],
    });
    // A manager: not a colleague in another clinic, not someone who also works elsewhere, not the admin, not herself.
    expect((await ronit(`/v1/staff/${gil.userId}/deletion`)).status).toBe(403);
    expect((await ronit(`/v1/staff/${yael.userId}/deletion`)).status).toBe(403);
    const ronitId = (await env.db.query<{ id: string }>(`SELECT id FROM app.app_user WHERE email = 'ronit@synthetic.test'`)).rows[0]!.id;
    expect((await ronit(`/v1/staff/${ronitId}/deletion`)).status).toBe(403);
    // The organisation's admin: anyone whose every membership is in the organisation, managers included.
    expect((await ofer(`/v1/staff/${gil.userId}/deletion`)).status).toBe(200);
    expect((await ofer(`/v1/staff/${ronitId}/deletion`)).body.impact.last_manager_of).toBe(1);
    expect((await ofer(`/v1/staff/${yael.userId}/deletion`)).status).toBe(403);
    // The system admin: anyone. A therapist: nobody.
    expect((await admin(`/v1/staff/${yael.userId}/deletion`)).status).toBe(200);
    expect((await dana.api(`/v1/staff/${gil.userId}/deletion`)).status).toBe(403);
    expect((await dana.api(`/v1/staff/${gil.userId}`, { method: "DELETE", body: { confirm: "gil@synthetic.test" } })).status).toBe(403);
  });

  it("needs the person's email address typed out", async () => {
    expect((await ronit(`/v1/staff/${dana.userId}`, { method: "DELETE", body: {} })).status).toBe(400);
    const wrong = await ronit(`/v1/staff/${dana.userId}`, { method: "DELETE", body: { confirm: "dana" } });
    expect(wrong.status).toBe(400);
    expect(wrong.body).toEqual({ error: "confirm_mismatch" });
    expect((await dana.api("/v1/me")).status).toBe(200); // still here
  });

  it("erases the person and keeps the patient records they wrote", async () => {
    // Someone from another clinic cannot be handed her patients.
    expect((await ronit(`/v1/staff/${dana.userId}`, { method: "DELETE", body: { confirm: "dana@synthetic.test", handover_to: gil.userId } })).body).toEqual({ error: "invalid_handover" });
    const res = await ronit(`/v1/staff/${dana.userId}`, { method: "DELETE", body: { confirm: " Dana@Synthetic.test ", handover_to: yael.userId } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ ok: true, sign_in_removed: true });

    // Signed out and unable to sign in again.
    expect((await dana.api("/v1/me")).status).toBe(401);
    const again = await client(env.app)("/api/auth/sign-in/email", { method: "POST", body: { email: "dana@synthetic.test", password: "correct horse battery staple" } });
    expect(again.status).toBeGreaterThanOrEqual(400);

    const row = (await env.db.query(`SELECT email, full_name, status, deleted_at IS NOT NULL AS deleted, former_email_hash IS NOT NULL AS hashed FROM app.app_user WHERE id = $1`, [dana.userId])).rows[0];
    expect(row).toEqual({ email: `deleted-${dana.userId}@deleted.invalid`, full_name: "Dana Lev", status: "disabled", deleted: true, hashed: true });
    // The address is nowhere in the application's own tables any more.
    expect((await env.db.query(`SELECT 1 FROM app.app_user WHERE email ILIKE 'dana@%'`)).rows).toEqual([]);
    expect((await env.db.query(`SELECT 1 FROM auth."user" WHERE email ILIKE 'dana@%'`)).rows).toEqual([]);
    expect((await env.db.query(`SELECT status FROM app.membership WHERE user_id = $1`, [dana.userId])).rows).toEqual([{ status: "revoked" }]);
    expect((await env.db.query(`SELECT ended_at IS NOT NULL AS ended FROM app.patient_care_team WHERE user_id = $1`, [dana.userId])).rows).toEqual([{ ended: true }]);
    // Her patient was handed to Yael, so nobody had to be told a patient is without a therapist.
    expect((await env.db.query(`SELECT user_id FROM app.patient_care_team WHERE patient_id = $1 AND ended_at IS NULL`, [patient])).rows).toEqual([{ user_id: yael.userId }]);
    expect((await ronit("/v1/notices")).body.notices).toEqual([]);
    // Kept for six years.
    const kept = (await env.db.query<{ years: number }>(`SELECT round(extract(epoch FROM (retain_until - deleted_at)) / 31557600)::int AS years FROM app.app_user WHERE id = $1`, [dana.userId])).rows[0]!;
    expect(kept.years).toBe(6);
    // What she wrote about the patient is kept, and still says who recorded it.
    expect((await env.db.query(`SELECT u.full_name FROM app.consent c JOIN app.app_user u ON u.id = c.captured_by WHERE c.patient_id = $1`, [patient])).rows).toEqual([{ full_name: "Dana Lev" }]);
    // The deletion itself is on the audit trail.
    expect((await env.db.query(`SELECT 1 FROM app.audit_event WHERE action = 'delete' AND resource_type = 'app_user' AND resource_id = $1`, [dana.userId])).rows.length).toBeGreaterThanOrEqual(1);
    // Gone from the staff the manager can delete; listed among the deleted for the organisation's managers and admins.
    expect((await ronit(`/v1/staff/${dana.userId}/deletion`)).status).toBe(403);
    const list = await ronit(`/v1/staff/deleted?organization=${ids.org}`);
    expect(list.body.users).toEqual([expect.objectContaining({ id: dana.userId, full_name: "Dana Lev", deleted_by_name: "Ronit Manager" })]);
    expect((await gil.api(`/v1/staff/deleted?organization=${ids.org}`)).body.users).toEqual([]);
    expect((await admin("/v1/staff/deleted")).body.users).toEqual([expect.objectContaining({ full_name: "Dana Lev", retain_until: expect.any(String) })]);
  });

  it("without a handover, the clinic's managers are told that patients need a therapist", async () => {
    // Yael now looks after Noa; the system admin deletes her without choosing anyone.
    const res = await admin(`/v1/staff/${yael.userId}`, { method: "DELETE", body: { confirm: "yael@synthetic.test" } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await env.db.query(`SELECT 1 FROM app.patient_care_team WHERE patient_id = $1 AND ended_at IS NULL`, [patient])).rows).toEqual([]);
    const told = (await ronit("/v1/notices")).body.notices;
    expect(told).toEqual([expect.objectContaining({ kind: "patients_need_therapist", subject: "Yael Bar", protocols: 1 })]);
    expect((await ofer("/v1/notices")).body.notices).toHaveLength(1);
    expect((await gil.api("/v1/notices")).body.notices).toEqual([]);
  });

  it("someone who comes back gets a new account, recorded as the same person", async () => {
    const invited = await admin("/v1/admin/users", { method: "POST", body: { email: "dana@synthetic.test", full_name: "Dana Lev", organization_id: ids.org, clinic_id: ids.clinic, role: "therapist" } });
    expect(invited.status, JSON.stringify(invited.body)).toBe(201);
    expect(invited.body.returning).toMatchObject({ full_name: "Dana Lev" });
    const fresh = invited.body.user.id as string;
    expect(fresh).not.toBe(dana.userId);
    expect((await env.db.query(`SELECT previous_user_id FROM app.app_user WHERE id = $1`, [fresh])).rows).toEqual([{ previous_user_id: dana.userId }]);
    // Someone new gets no such note.
    const stranger = await admin("/v1/admin/users", { method: "POST", body: { email: "new@synthetic.test", full_name: "New Person", organization_id: ids.org, clinic_id: ids.clinic, role: "therapist" } });
    expect(stranger.body.returning).toBeNull();
  });
});
