/**
 * Consent signed from the emailed link makes the child active, so sessions can run. The consent rows are written
 * while their own request is still open; that request must not hold the child at "awaiting consent".
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_URL, BASE, addMember, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

describe.skipIf(!ADMIN_URL)("consent by email", () => {
  let env: TestEnv;
  let yael: { api: Api; userId: string };
  let ids: Awaited<ReturnType<typeof seedClinics>>;
  const guardian = (n: number) => ({ full_name: `Tal Levi ${n}`, email: `tal${n}@synthetic.test`, relationship: "mother", preferred_locale: "he" });
  const add = async (given: string) => {
    const made = await yael.api("/v1/patients", { method: "POST", body: { clinic_id: ids.clinic, given_name: given, family_name: "Levi", date_of_birth: "2019-06-06", preferred_locale: "he" } });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return made.body.id as string;
  };
  const ask = async (patient: string, guardians: ReturnType<typeof guardian>[]) => {
    const res = await yael.api(`/v1/patients/${patient}/consent-requests`, { method: "POST", body: { guardians } });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { rows } = await env.db.query(`SELECT token, guardian_email FROM app.consent_request WHERE patient_id = $1 AND status = 'pending'`, [patient]);
    return new Map(rows.map((r) => [r.guardian_email as string, r.token as string]));
  };
  const sign = async (token: string, g: ReturnType<typeof guardian>) => {
    const res = await env.app.request(`${BASE}/consent/${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ full_name: g.full_name, email: g.email, locale: "he" }) });
    expect(res.status, await res.clone().text()).toBe(201);
  };
  const status = async (patient: string) => (await yael.api(`/v1/patients/${patient}`)).body.patient.status as string;

  beforeAll(async () => {
    env = await setupApi();
    ids = await seedClinics(env.db);
    yael = await staffClient(env, "yael@synthetic.test", "Yael Bar");
    await addMember(env.db, yael.userId, ids.org, ids.clinic, "therapist");
  });
  afterAll(async () => env?.close());

  it("one guardian signs: the child becomes active", async () => {
    const noa = await add("Noa");
    const tokens = await ask(noa, [guardian(1)]);
    expect(await status(noa)).toBe("pending_consent");
    await sign(tokens.get("tal1@synthetic.test")!, guardian(1));
    expect(await status(noa)).toBe("active");
  });

  const both = async (patient: string, on: boolean) => {
    const res = await yael.api(`/v1/patients/${patient}`, { method: "PATCH", body: { consent_all_guardians: on } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.patient as { status: string; consent_all_guardians: boolean; guardians: { full_name: string; consented: boolean }[] };
  };

  it("two guardians asked, by default one signature is enough", async () => {
    const tom = await add("Tom");
    const tokens = await ask(tom, [guardian(2), guardian(3)]);
    await sign(tokens.get("tal2@synthetic.test")!, guardian(2));
    const seen = (await yael.api(`/v1/patients/${tom}`)).body.patient;
    expect(seen).toMatchObject({ status: "active", consent_all_guardians: false, can_play: true });
    expect(seen.guardians.map((g: { consented: boolean }) => g.consented).sort()).toEqual([false, true]);
  });

  it("when all guardians must sign, the child waits for the last one", async () => {
    const gal = await add("Gal");
    const tokens = await ask(gal, [guardian(4), guardian(5)]);
    expect((await both(gal, true)).consent_all_guardians).toBe(true);
    await sign(tokens.get("tal4@synthetic.test")!, guardian(4));
    expect(await status(gal)).toBe("pending_consent");
    // "Active" asked for by hand does not get round it.
    expect((await yael.api(`/v1/patients/${gal}`, { method: "PATCH", body: { status: "active" } })).body.patient.status).toBe("pending_consent");
    await sign(tokens.get("tal5@synthetic.test")!, guardian(5));
    expect(await status(gal)).toBe("active");
  });

  it("ticking the box later stops sessions until the other guardian signs; unticking lets them run again", async () => {
    const adi = await add("Adi");
    const tokens = await ask(adi, [guardian(8), guardian(9)]);
    await sign(tokens.get("tal8@synthetic.test")!, guardian(8));
    expect(await status(adi)).toBe("active");
    const on = await both(adi, true);
    expect(on.status).toBe("pending_consent");
    expect((await yael.api(`/v1/patients/${adi}`)).body.patient.can_play).toBe(false);
    expect((await both(adi, false)).status).toBe("active");
    // With the box ticked, removing the guardian who has not signed leaves only signed ones.
    await both(adi, true);
    const other = on.guardians.find((g) => !g.consented)!;
    const gid = (await env.db.query(`SELECT id FROM app.guardian WHERE full_name = $1`, [other.full_name])).rows[0].id as string;
    expect((await yael.api(`/v1/patients/${adi}/guardians/${gid}`, { method: "DELETE" })).status).toBeLessThan(300);
    expect(await status(adi)).toBe("active");
  });

  it("children left stuck by the old behaviour are set right by the migration, and nobody else is", async () => {
    const stuck = await add("Ori"); // consent given, status never moved
    const tokens = await ask(stuck, [guardian(6)]);
    await sign(tokens.get("tal6@synthetic.test")!, guardian(6));
    const waiting = await add("Paz"); // really still waiting: asked, nobody has signed
    await ask(waiting, [guardian(7)]);
    const none = await add("Shai"); // no consent at all
    await env.db.query(`UPDATE app.patient SET status = 'pending_consent' WHERE id = $1`, [stuck]);
    const sql = readFileSync(new URL("../../../packages/db/migrations/0070_consent_all_guardians.sql", import.meta.url), "utf8");
    await env.db.query(sql.slice(sql.lastIndexOf("UPDATE app.patient p SET status")));
    expect(await status(stuck)).toBe("active");
    expect(await status(waiting)).toBe("pending_consent");
    expect(await status(none)).toBe("pending_consent");
  });
});
