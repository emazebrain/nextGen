/**
 * Adult patients who answer for themselves (ADR 0043, migration 0074): no legal guardian is needed unless the clinic
 * says so; the patient consents in their own name and signs in with their own email address. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_URL, addMember, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

describe.skipIf(!ADMIN_URL)("adult patients API", () => {
  let env: TestEnv;
  let yael: Api;
  let ids: Awaited<ReturnType<typeof seedClinics>>;
  const sent: Array<{ to: string; url: string; forSelf: boolean }> = [];
  /** Born `n` years and two days ago, so that the age is right on every day of the year and in every time zone. */
  const years = (n: number) => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - 2);
    d.setUTCFullYear(d.getUTCFullYear() - n);
    return d.toISOString().slice(0, 10);
  };
  const base = { preferred_locale: "en" };
  const create = (body: Record<string, unknown>) => yael("/v1/patients", { method: "POST", body: { clinic_id: ids.clinic, ...base, ...body } });
  const get = async (id: string) => (await yael(`/v1/patients/${id}`)).body.patient;
  const sign = (id: string, guardian: string, decision: "granted" | "withdrawn" = "granted") =>
    yael(`/v1/patients/${id}/consents`, { method: "POST", body: { guardian_id: guardian, signer_name: "Signed Name", locale: "en", decisions: { treatment: decision } } });

  beforeAll(async () => {
    env = await setupApi({
      mailer: {
        available: true,
        async sendInvitation() { return true; },
        async sendConsentRequest(to, _clinic, url, _locale, forSelf) {
          sent.push({ to, url, forSelf: !!forSelf });
          return true;
        },
        async sendPasswordReset() { return true; },
        async sendPortalInvite() { return true; },
      },
    });
    ids = await seedClinics(env.db);
    const y = await staffClient(env, "yael@synthetic.test", "Yael Bar");
    yael = y.api;
    await addMember(env.db, y.userId, ids.org, ids.clinic, "therapist");
  });
  afterAll(async () => {
    await env?.close();
  });

  it("a child always needs a guardian, whatever is sent", async () => {
    expect((await create({ given_name: "Noa", family_name: "Minor", date_of_birth: years(9), needs_guardian: false, email: "noa@synthetic.test" })).body).toEqual({ error: "not_adult" });
    const res = await create({ given_name: "Noa", family_name: "Minor", date_of_birth: years(9) });
    expect(res.status).toBe(201);
    const p = await get(res.body.id);
    expect(p).toMatchObject({ needs_guardian: true, is_adult: false, email: null, guardians: [] });
    expect((await yael(`/v1/patients/${p.id}`, { method: "PATCH", body: { needs_guardian: false, email: "noa@synthetic.test" } })).body).toEqual({ error: "not_adult" });
    // The database refuses it too, whoever asks.
    await expect(env.db.query(`UPDATE app.patient SET needs_guardian = false WHERE id = $1`, [p.id])).rejects.toThrow(/under 18/);
  });

  it("an adult with a guardian works exactly as before", async () => {
    const res = await create({ given_name: "Dan", family_name: "Guarded", date_of_birth: years(25), needs_guardian: true });
    const id = res.body.id;
    expect(await get(id)).toMatchObject({ needs_guardian: true, is_adult: true, email: null, status: "pending_consent" });
    const g = (await yael(`/v1/patients/${id}/guardians`, { method: "POST", body: { full_name: "Mia Guarded", relationship: "mother", is_legal_guardian: true, phone: "+972500000001", email: "mia@synthetic.test", preferred_locale: "en" } })).body.id;
    expect((await sign(id, g)).status).toBe(201);
    expect((await get(id)).status).toBe("active");
    // The patient is not asked by email while a guardian is needed.
    expect((await yael(`/v1/patients/${id}/consent-requests`, { method: "POST", body: { to_patient: true } })).body).toEqual({ error: "guardian_required" });
  });

  it("an adult who answers for themself needs their own email address, and gets a record of their own", async () => {
    expect((await create({ given_name: "Tal", family_name: "Grown", date_of_birth: years(30), needs_guardian: false })).body).toEqual({ error: "patient_email_required" });
    const res = await create({ given_name: "Tal", family_name: "Grown", date_of_birth: years(30), needs_guardian: false, email: "tal@synthetic.test" });
    expect(res.status).toBe(201);
    const p = await get(res.body.id);
    expect(p).toMatchObject({ needs_guardian: false, is_adult: true, email: "tal@synthetic.test", status: "pending_consent" });
    expect(p.guardians).toEqual([expect.objectContaining({ full_name: "Tal Grown", relationship: "self", is_legal_guardian: true, email: "tal@synthetic.test", has_portal_account: false, consented: false })]);
    // That record is the patient's: it is not edited or unlinked as a guardian.
    const own = p.guardians[0].id;
    expect((await yael(`/v1/patients/${p.id}/guardians/${own}`, { method: "DELETE" })).body).toEqual({ error: "patient_record" });
    expect((await yael(`/v1/patients/${p.id}/guardians/${own}`, { method: "PATCH", body: { full_name: "X", relationship: "other", is_legal_guardian: false, phone: "+972500000002", preferred_locale: "en" } })).body).toEqual({ error: "patient_record" });
  });

  it("the patient's own signature starts the sessions; a guardian's does not count", async () => {
    const id = (await create({ given_name: "Ori", family_name: "Signs", date_of_birth: years(19), needs_guardian: false, email: "ori@synthetic.test" })).body.id;
    const own = (await get(id)).guardians[0].id;
    const parent = (await yael(`/v1/patients/${id}/guardians`, { method: "POST", body: { full_name: "Rina Signs", relationship: "mother", is_legal_guardian: true, phone: "+972500000003", email: "rina@synthetic.test", preferred_locale: "en" } })).body.id;
    expect((await sign(id, parent)).body).toEqual({ error: "patient_signs" });
    expect((await get(id)).status).toBe("pending_consent");
    expect((await sign(id, own)).status).toBe(201);
    const p = await get(id);
    expect(p.status).toBe("active");
    expect(p.guardians.find((g: { id: string }) => g.id === own).consented).toBe(true);
    // Withdrawing stops them again.
    await sign(id, own, "withdrawn");
    expect((await get(id)).status).toBe("pending_consent");
  });

  it("asks the patient by email, worded for themself, and the signed form starts the sessions", async () => {
    const id = (await create({ given_name: "Lia", family_name: "Mail", date_of_birth: years(40), needs_guardian: false, email: "lia@synthetic.test" })).body.id;
    // A guardian is never asked for a patient who answers for themself.
    expect((await yael(`/v1/patients/${id}/consent-requests`, { method: "POST", body: { guardians: [{ full_name: "Someone Else", email: "else@synthetic.test", relationship: "parent", preferred_locale: "en" }] } })).body).toEqual({ error: "patient_signs" });
    const res = await yael(`/v1/patients/${id}/consent-requests`, { method: "POST", body: { to_patient: true } });
    expect(res.status).toBe(201);
    expect(res.body.consent_requests).toEqual([expect.objectContaining({ guardian_name: "Lia Mail", guardian_email: "lia@synthetic.test", status: "pending" })]);
    const mail = sent.at(-1)!;
    expect(mail).toMatchObject({ to: "lia@synthetic.test", forSelf: true });
    const token = mail.url.split("/").pop()!;
    const form = await env.app.request(`/consent/${token}`);
    expect((await form.json()).consent).toMatchObject({ is_self: true, patient_first_name: "Lia", guardian_name: "Lia Mail" });
    const signed = await env.app.request(`/consent/${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ full_name: "Lia Mail", email: "lia@synthetic.test", locale: "en" }) });
    expect(signed.status).toBeLessThan(300);
    expect((await get(id)).status).toBe("active");
    // No second record of the same person.
    expect((await get(id)).guardians).toHaveLength(1);
  });

  it("can be switched both ways for an adult, and the sessions follow the rule", async () => {
    // Starts with a guardian who signed.
    const id = (await create({ given_name: "Gil", family_name: "Switch", date_of_birth: years(18), needs_guardian: true })).body.id;
    const parent = (await yael(`/v1/patients/${id}/guardians`, { method: "POST", body: { full_name: "Avi Switch", relationship: "father", is_legal_guardian: true, phone: "+972500000004", email: "avi@synthetic.test", preferred_locale: "en" } })).body.id;
    await sign(id, parent);
    expect((await get(id)).status).toBe("active");
    // Without an email address the switch is refused; an address a guardian already uses is refused too.
    expect((await yael(`/v1/patients/${id}`, { method: "PATCH", body: { needs_guardian: false } })).body).toEqual({ error: "patient_email_required" });
    expect((await yael(`/v1/patients/${id}`, { method: "PATCH", body: { needs_guardian: false, email: "AVI@synthetic.test" } })).body).toEqual({ error: "guardian_email_taken" });
    expect((await get(id)).needs_guardian).toBe(true);
    // The patient answers for themself from now on: sessions wait for the patient's own signature.
    const now = (await yael(`/v1/patients/${id}`, { method: "PATCH", body: { needs_guardian: false, email: "gil@synthetic.test" } })).body.patient;
    expect(now).toMatchObject({ needs_guardian: false, email: "gil@synthetic.test", status: "pending_consent" });
    const own = now.guardians.find((g: { relationship: string }) => g.relationship === "self").id;
    await sign(id, own);
    expect((await get(id)).status).toBe("active");
    // A new name and a new address reach the patient's own record.
    const renamed = (await yael(`/v1/patients/${id}`, { method: "PATCH", body: { family_name: "Switched", email: "gil2@synthetic.test" } })).body.patient;
    expect(renamed.guardians.find((g: { relationship: string }) => g.relationship === "self")).toMatchObject({ full_name: "Gil Switched", email: "gil2@synthetic.test" });
    expect(renamed.status).toBe("active");
    // Back to needing a guardian: the father's earlier signature covers it, the patient's own does not.
    const back = (await yael(`/v1/patients/${id}`, { method: "PATCH", body: { needs_guardian: true } })).body.patient;
    expect(back).toMatchObject({ needs_guardian: true, status: "active" });
    expect((await sign(id, own)).body).toEqual({ error: "guardian_required" });
    expect((await yael(`/v1/patients/${id}/guardians/${own}/portal-invite`, { method: "POST" })).body).toEqual({ error: "guardian_required" });
    await sign(id, parent, "withdrawn");
    expect((await get(id)).status).toBe("pending_consent");
  });

  it("an adult who only ever signed for themself is not covered once a guardian is needed", async () => {
    const id = (await create({ given_name: "Eli", family_name: "Alone", date_of_birth: years(22), needs_guardian: false, email: "eli@synthetic.test" })).body.id;
    await sign(id, (await get(id)).guardians[0].id);
    expect((await get(id)).status).toBe("active");
    expect((await yael(`/v1/patients/${id}`, { method: "PATCH", body: { needs_guardian: true } })).body.patient.status).toBe("pending_consent");
  });
});
