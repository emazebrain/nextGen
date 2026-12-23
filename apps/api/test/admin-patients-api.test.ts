/** ADR 0046: a system admin gets no patient details from the API, on any path that shows them to clinic staff. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_URL, addMember, guardianClient, platformAdmin, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

describe.skipIf(!ADMIN_URL)("the system admin and patient details", () => {
  let env: TestEnv;
  let admin: Api;
  let adminId: string;
  let yael: Api;
  let ids: { org: string; clinic: string; other: string };
  let patient: string;
  let guardian: string;

  beforeAll(async () => {
    env = await setupApi();
    ids = await seedClinics(env.db);
    const a = await platformAdmin(env);
    admin = a.api;
    adminId = a.userId;
    const y = await staffClient(env, "yael@synthetic.test", "Yael Bar");
    yael = y.api;
    await addMember(env.db, y.userId, ids.org, ids.clinic, "therapist");
    patient = (await yael("/v1/patients", { method: "POST", body: { clinic_id: ids.clinic, given_name: "Noa", family_name: "Levi", date_of_birth: "2018-03-01", preferred_locale: "he" } })).body.id;
    const made = await yael(`/v1/patients/${patient}/guardians`, { method: "POST", body: { full_name: "Rina Levi", relationship: "mother", is_legal_guardian: true, email: "rina@synthetic.test", phone: "+972 50 000 0000", preferred_locale: "he" } });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    guardian = made.body.id;
  }, 60_000);
  afterAll(async () => env?.close());

  it("lists, opens and edits nothing", async () => {
    expect((await yael("/v1/patients")).body.patients).toHaveLength(1);
    for (const q of ["", "?archived=1", `?clinic=${ids.clinic}`]) expect((await admin(`/v1/patients${q}`)).body.patients).toEqual([]);
    expect((await admin(`/v1/patients/${patient}`)).status).toBe(404);
    expect((await admin(`/v1/patients/${patient}/consents`)).status).toBe(404);
    expect((await admin(`/v1/patients/${patient}`, { method: "PATCH", body: { given_name: "X" } })).status).toBe(404);
    expect((await admin(`/v1/patients/${patient}/archive`, { method: "POST" })).status).toBe(404);
    expect((await admin(`/v1/patients/${patient}/guardians/${guardian}`, { method: "DELETE" })).status).toBe(404);
    expect(JSON.stringify((await admin(`/v1/search?clinic=${ids.clinic}&q=Noa`)).body)).not.toContain("Levi");
    expect((await yael(`/v1/patients/${patient}`)).body.patient).toMatchObject({ given_name: "Noa", guardians: [expect.objectContaining({ full_name: "Rina Levi" })] });
  });

  it("cannot touch a parent's account, and still cannot reuse its email for a staff account", async () => {
    const parent = await guardianClient(env, "rina@synthetic.test", "Rina Levi");
    await env.db.query(`UPDATE app.app_user SET kind = 'guardian' WHERE id = $1`, [parent.userId]);
    expect((await admin(`/v1/admin/users/${parent.userId}`, { method: "PATCH", body: { status: "disabled" } })).status).toBe(404);
    expect((await admin(`/v1/admin/users/${parent.userId}/resend-invite`, { method: "POST" })).status).toBe(404);
    const res = await admin("/v1/admin/users", { method: "POST", body: { email: "rina@synthetic.test", full_name: "Rina Levi", organization_id: ids.org, clinic_id: ids.clinic, role: "therapist" } });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "email_taken" });
  });

  it("sees the patients of a clinic only when given a role there", async () => {
    await addMember(env.db, adminId, ids.org, ids.clinic, "clinic_manager");
    expect((await admin("/v1/patients")).body.patients).toEqual([expect.objectContaining({ family_name: "Levi" })]);
  });
});
