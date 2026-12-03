/** Deleting a patient's record: asked from the record, confirmed by the child's name, approved, then closed (ADR 0036). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_URL, addMember, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

describe.skipIf(!ADMIN_URL)("deleting a patient's record", () => {
  let env: TestEnv;
  let yael: { api: Api; userId: string }; // the child's therapist
  let dana: { api: Api; userId: string }; // another therapist of the clinic, not on the care team
  let ronit: { api: Api; userId: string }; // the clinic's manager
  let ids: Awaited<ReturnType<typeof seedClinics>>;
  const patient = (given: string, family = "Levi") => ({ clinic_id: ids.clinic, given_name: given, family_name: family, date_of_birth: "2018-03-01", preferred_locale: "he" });
  const add = async (given: string) => {
    const made = await yael.api("/v1/patients", { method: "POST", body: patient(given) });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return made.body.id as string;
  };
  const listed = async (api: Api) => ((await api(`/v1/patients?clinic=${ids.clinic}`)).body.patients as { given_name: string }[]).map((p) => p.given_name);

  beforeAll(async () => {
    env = await setupApi();
    ids = await seedClinics(env.db);
    yael = await staffClient(env, "yael@synthetic.test", "Yael Bar");
    dana = await staffClient(env, "dana@synthetic.test", "Dana Kaplan");
    ronit = await staffClient(env, "ronit@synthetic.test", "Ronit Manager");
    await addMember(env.db, yael.userId, ids.org, ids.clinic, "therapist");
    await addMember(env.db, dana.userId, ids.org, ids.clinic, "therapist");
    await addMember(env.db, ronit.userId, ids.org, ids.clinic, "clinic_manager");
  });
  afterAll(async () => env?.close());

  it("is asked from the child's own record and confirmed with the child's full name", async () => {
    const noa = await add("Noa");
    const before = await yael.api(`/v1/patients/${noa}/deletion`);
    expect(before.status, JSON.stringify(before.body)).toBe(200);
    expect(before.body).toMatchObject({ role: "therapist", request: null, impact: { sessions: 0, consents: 0, empty_record: true } });
    // Not someone who does not treat the child.
    expect((await dana.api(`/v1/patients/${noa}/deletion`)).status).toBe(403);
    expect((await dana.api(`/v1/patients/${noa}/deletion`, { method: "POST", body: { confirm: "Noa Levi" } })).status).toBe(403);
    // The name must be the child's.
    expect((await yael.api(`/v1/patients/${noa}/deletion`, { method: "POST", body: {} })).status).toBe(400);
    expect((await yael.api(`/v1/patients/${noa}/deletion`, { method: "POST", body: { confirm: "Noa" } })).body).toEqual({ error: "confirm_mismatch" });
    // A sibling in the same clinic, with the same guardian or not, is a different record: nothing here touches it.
    const tom = await add("Tom");
    const asked = await yael.api(`/v1/patients/${noa}/deletion`, { method: "POST", body: { confirm: "  noa   levi ", reason: "Family moved away" } });
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    expect(asked.body).toEqual({ status: "requested" });
    expect((await yael.api(`/v1/patients/${tom}/deletion`)).body.request).toBeNull();
    expect(await listed(yael.api)).toEqual(expect.arrayContaining(["Noa", "Tom"])); // a request alone changes nothing
    expect((await yael.api(`/v1/patients/${noa}/deletion`, { method: "POST", body: { confirm: "Noa Levi" } })).status).toBe(409);
  });

  it("a therapist's request waits for a manager, who is told; approval archives the record and opens a 30-day window", async () => {
    const noa = (await env.db.query<{ id: string }>(`SELECT id FROM app.patient WHERE given_name = 'Noa'`)).rows[0]!.id;
    const told = (await ronit.api("/v1/notices")).body.notices;
    expect(told).toEqual([expect.objectContaining({ kind: "patient_deletion_requested", subject: "Yael Bar" })]);
    expect(JSON.stringify(told)).not.toMatch(/Noa|Levi/); // the message never names the child
    expect((await yael.api(`/v1/patients/${noa}/deletion/decide`, { method: "POST", body: { approve: true } })).status).toBe(403);

    const seen = await ronit.api(`/v1/patients/${noa}/deletion`);
    expect(seen.body).toMatchObject({ role: "manager", request: { status: "requested", requested_by_name: "Yael Bar", reason: "Family moved away" } });
    const ok = await ronit.api(`/v1/patients/${noa}/deletion/decide`, { method: "POST", body: { approve: true } });
    expect(ok.body).toEqual({ status: "approved" });
    expect(await listed(yael.api)).not.toContain("Noa");
    const after = (await ronit.api(`/v1/patients/${noa}/deletion`)).body.request;
    expect(after).toMatchObject({ status: "approved", closed_for_good: false });
    const days = (await env.db.query<{ d: number }>(`SELECT closes_on - current_date AS d FROM app.patient_deletion WHERE patient_id = $1`, [noa])).rows[0]!.d;
    expect(days).toBe(30);
    expect((await yael.api("/v1/notices")).body.notices).toEqual([expect.objectContaining({ kind: "patient_deletion_approved", subject: "Ronit Manager" })]);
  });

  it("can be cancelled by a manager while the window is open, and not once it is closed for good", async () => {
    const noa = (await env.db.query<{ id: string }>(`SELECT id FROM app.patient WHERE given_name = 'Noa'`)).rows[0]!.id;
    expect((await yael.api(`/v1/patients/${noa}/deletion/cancel`, { method: "POST" })).status).toBe(403);
    expect((await ronit.api(`/v1/patients/${noa}/deletion/cancel`, { method: "POST" })).body).toEqual({ ok: true });
    expect(await listed(yael.api)).toContain("Noa");

    // A manager's own request needs no second person. Then the window passes.
    expect((await ronit.api(`/v1/patients/${noa}/deletion`, { method: "POST", body: { confirm: "Noa Levi" } })).body).toEqual({ status: "approved" });
    await env.db.query(`UPDATE app.patient_deletion SET closes_on = current_date - 1 WHERE patient_id = $1 AND status = 'approved'`, [noa]);
    expect((await ronit.api(`/v1/patients/${noa}/deletion`)).body.request).toMatchObject({ closed_for_good: true });
    expect((await ronit.api(`/v1/patients/${noa}/deletion/cancel`, { method: "POST" })).status).toBe(403);
    // Restoring it the ordinary way is refused too; the record itself is still there, kept.
    expect((await ronit.api(`/v1/patients/${noa}/restore`, { method: "POST" })).status).toBe(403);
    expect((await env.db.query(`SELECT 1 FROM app.patient WHERE id = $1 AND deleted_at IS NOT NULL`, [noa])).rows).toHaveLength(1);
  });

  it("a record made by mistake, with nothing clinical in it, is erased at once by a manager", async () => {
    const oops = await add("Oops");
    expect((await yael.api(`/v1/patients/${oops}/deletion`, { method: "POST", body: { confirm: "Oops Levi", mistake: true } })).body).toEqual({ error: "not_empty" }); // not a therapist's call
    const gone = await ronit.api(`/v1/patients/${oops}/deletion`, { method: "POST", body: { confirm: "Oops Levi", mistake: true } });
    expect(gone.status, JSON.stringify(gone.body)).toBe(200);
    expect(gone.body).toEqual({ status: "erased" });
    expect((await env.db.query(`SELECT 1 FROM app.patient WHERE id = $1`, [oops])).rows).toEqual([]);
    expect((await env.db.query(`SELECT 1 FROM app.audit_event WHERE action = 'delete' AND resource_type = 'patient' AND resource_id = $1`, [oops])).rows.length).toBeGreaterThanOrEqual(1);

    // A record that holds something clinical cannot go that way.
    const tom = (await env.db.query<{ id: string }>(`SELECT id FROM app.patient WHERE given_name = 'Tom'`)).rows[0]!.id;
    await env.db.query(`INSERT INTO app.consent (patient_id, purpose, decision, policy_version, method, captured_by, record_hash) VALUES ($1,'treatment','granted','v1','in_clinic_esign',$2,'\\\\x00')`, [tom, yael.userId]);
    expect((await ronit.api(`/v1/patients/${tom}/deletion`)).body.impact).toMatchObject({ consents: 1, empty_record: false });
    expect((await ronit.api(`/v1/patients/${tom}/deletion`, { method: "POST", body: { confirm: "Tom Levi", mistake: true } })).body).toEqual({ error: "not_empty" });
    expect((await env.db.query(`SELECT 1 FROM app.patient WHERE id = $1`, [tom])).rows).toHaveLength(1);
  });
});
