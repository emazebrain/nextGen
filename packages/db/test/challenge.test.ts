/**
 * Challenge Games storage (migration 0077, ADR 0047): who may approve the clinical rules, that versions, finished
 * sets and results never change, and what a clinic is billed for. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { randomUUID } from "node:crypto";
import { ADMIN_URL, asUser, freshDatabase } from "./helpers.ts";

describe.skipIf(!ADMIN_URL)("challenge games", () => {
  let db: pg.Client;
  let drop: () => Promise<void>;
  const org = randomUUID(), clinic = randomUUID(), other = randomUUID();
  const baker = randomUUID(), doctor = randomUUID(), manager = randomUUID(), therapist = randomUUID();
  const addVersion = (c: pg.Client, by: string, version = 1, subject = "set") =>
    c.query(`INSERT INTO app.clinical_rule_version (subject, version, body, why, approved_by) VALUES ($1, $2, '{}', 'First version', $3)`, [subject, version, by]);
  const addSet = (c: pg.Client, by: string, extra: { clinic?: string; games?: string[] } = {}) => {
    const id = randomUUID();
    return c
      .query(`INSERT INTO app.challenge_set (id, clinic_id, demo_patient, started_by, games, rules, price_cents) VALUES ($1, $2, $3, $4, $5, '{}', 1)`, [id, extra.clinic ?? null, extra.clinic ? null : 1, by, extra.games ?? ["rider-on-a-storm"]])
      .then(() => id);
  };

  beforeAll(async () => {
    ({ db, drop } = await freshDatabase());
    await db.query(`INSERT INTO app.organization (id, name, region) VALUES ($1, 'Org', 'il')`, [org]);
    await db.query(`INSERT INTO app.clinic (id, organization_id, name, country_code, timezone) VALUES ($1, $3, 'One', 'US', 'America/New_York'), ($2, $3, 'Two', 'US', 'America/New_York')`, [clinic, other, org]);
    for (const [id, name, role, at] of [[baker, "ada", "platform_admin", null], [doctor, "omri", "platform_admin", null], [manager, "mira", "clinic_manager", clinic], [therapist, "yael", "therapist", clinic]] as const) {
      await db.query(`INSERT INTO app.app_user (id, email, full_name, kind, status) VALUES ($1, $2, $3, 'staff', 'active')`, [id, `${name}@example.test`, name]);
      await db.query(`INSERT INTO app.membership (user_id, organization_id, clinic_id, role) VALUES ($1, $2, $3, $4)`, [id, org, at, role]);
    }
  });
  afterAll(async () => drop?.());

  it("lets a platform admin name another one as the approver, never themselves or an outsider", async () => {
    const appoint = (by: string, who: string) => asUser(db, by, (c) => c.query(`SELECT app.appoint_clinical_lead($1)`, [who]));
    await expect(appoint(baker, baker)).rejects.toThrow(/cannot_appoint_self/);
    await expect(appoint(baker, therapist)).rejects.toThrow(/not_a_platform_admin/);
    await expect(appoint(manager, doctor)).rejects.toThrow(/platform_admin_required/);
    await expect(asUser(db, baker, (c) => c.query(`INSERT INTO app.clinical_lead (user_id, appointed_by) VALUES ($1, $2)`, [doctor, baker]))).rejects.toThrow(/permission denied/);
    await appoint(baker, doctor);
    const lead = (id: string) => asUser(db, id, async (c) => (await c.query<{ l: boolean }>(`SELECT app.is_clinical_lead() AS l`)).rows[0]!.l);
    expect(await lead(doctor)).toBe(true);
    expect(await lead(baker)).toBe(false);
  });

  it("only the approver adds a version, in their own name, and no version ever changes", async () => {
    await expect(asUser(db, baker, (c) => addVersion(c, baker))).rejects.toThrow(/row-level security/);
    await expect(asUser(db, doctor, (c) => addVersion(c, baker))).rejects.toThrow(/row-level security/);
    await asUser(db, doctor, (c) => addVersion(c, doctor));
    await expect(asUser(db, doctor, (c) => addVersion(c, doctor))).rejects.toThrow(/duplicate key/);
    await expect(db.query(`UPDATE app.clinical_rule_version SET why = 'x'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`DELETE FROM app.clinical_rule_version`)).rejects.toThrow(/append-only/);
  });

  it("an approver who is no longer a platform admin can no longer approve", async () => {
    await db.query(`UPDATE app.membership SET status = 'revoked' WHERE user_id = $1`, [doctor]);
    await expect(asUser(db, doctor, (c) => addVersion(c, doctor, 2))).rejects.toThrow(/row-level security/);
    await db.query(`UPDATE app.membership SET status = 'active' WHERE user_id = $1`, [doctor]);
  });

  it("any platform admin drafts; clinic staff see and change nothing", async () => {
    await asUser(db, baker, (c) => c.query(`INSERT INTO app.clinical_rule_draft (subject, body, updated_by) VALUES ('set', '{}', $1)`, [baker]));
    await asUser(db, baker, (c) => addSet(c, baker));
    for (const who of [manager, therapist])
      await asUser(db, who, async (c) => {
        for (const t of ["clinical_lead", "clinical_rule_draft", "clinical_rule_version", "challenge_set", "challenge_result"]) expect((await c.query(`SELECT 1 FROM app.${t}`)).rowCount, t).toBe(0);
      });
    await expect(asUser(db, therapist, (c) => addSet(c, therapist))).rejects.toThrow(/row-level security/);
    await expect(asUser(db, therapist, (c) => c.query(`INSERT INTO app.clinical_rule_draft (subject, body, updated_by) VALUES ('x', '{}', $1)`, [therapist]))).rejects.toThrow(/row-level security/);
  });

  it("nobody can start a set for a clinic yet, not even a platform admin", async () => {
    await expect(asUser(db, baker, (c) => addSet(c, baker, { clinic }))).rejects.toThrow(/row-level security/);
  });

  it("fixes a set's price when it starts, and lets it only be finished, once, by whoever started it", async () => {
    const id = await asUser(db, baker, (c) => addSet(c, baker, { games: ["rider-on-a-storm", "second-game"] }));
    const price = async () => (await db.query<{ price_cents: number }>(`SELECT price_cents FROM app.challenge_set WHERE id = $1`, [id])).rows[0]!.price_cents;
    expect(await price()).toBe(400); // two games at $2, whatever the caller sent
    await asUser(db, baker, (c) => c.query(`UPDATE app.billing_settings SET challenge_price_cents = 300`));
    expect(await price()).toBe(400);
    await expect(asUser(db, baker, (c) => c.query(`UPDATE app.challenge_set SET price_cents = 0 WHERE id = $1`, [id]))).rejects.toThrow(/permission denied/);
    expect((await asUser(db, doctor, (c) => c.query(`UPDATE app.challenge_set SET finished_at = now() WHERE id = $1`, [id]))).rowCount).toBe(0);
    await asUser(db, baker, (c) => c.query(`UPDATE app.challenge_set SET finished_at = now() WHERE id = $1`, [id]));
    await expect(asUser(db, baker, (c) => c.query(`UPDATE app.challenge_set SET finished_at = now() WHERE id = $1`, [id]))).rejects.toThrow(/only be finished, once/);
    await expect(db.query(`DELETE FROM app.challenge_set WHERE id = $1`, [id])).rejects.toThrow(/only be finished, once/);
    await db.query(`UPDATE app.billing_settings SET challenge_price_cents = 200`);
  });

  it("stores a result once, for a game that is in the set, and never changes it", async () => {
    const set = await asUser(db, baker, (c) => addSet(c, baker));
    const add = (by: string, game = "rider-on-a-storm", id = randomUUID()) =>
      asUser(db, by, (c) => c.query(`INSERT INTO app.challenge_result (id, set_id, game_id, game_version, status, recorded_by, metrics) VALUES ($1, $2, $3, '1.0.0', 'completed', $4, '{}')`, [id, set, game, by]));
    await expect(add(baker, "tunnel-rush")).rejects.toThrow(/row-level security/);
    await expect(add(doctor)).rejects.toThrow(/row-level security/); // another admin's set
    await add(baker);
    await expect(add(baker)).rejects.toThrow(/duplicate key/);
    await expect(db.query(`UPDATE app.challenge_result SET metrics = '{}'`)).rejects.toThrow(/append-only/);
  });

  it("bills a clinic's finished sets in the month they were finished, on the clinic's own clock, by price", async () => {
    const add = async (at: string, finished: boolean, opts: { clinic?: string; draft?: boolean } = {}) => {
      const id = randomUUID();
      await db.query(`INSERT INTO app.challenge_set (id, clinic_id, started_by, games, rules, is_draft, started_at) VALUES ($1, $2, $3, '{rider-on-a-storm}', '{}', $4, $5::timestamptz - interval '10 minutes')`, [id, opts.clinic ?? clinic, therapist, opts.draft ?? false, at]);
      if (finished) await db.query(`UPDATE app.challenge_set SET finished_at = $2 WHERE id = $1`, [id, at]);
    };
    await add("2026-11-10T15:00:00Z", true);
    await add("2026-12-01T03:00:00Z", true); // still 30 November in New York
    await add("2026-12-01T06:00:00Z", true); // December there
    await add("2026-11-11T15:00:00Z", false); // never finished
    await add("2026-11-12T15:00:00Z", true, { draft: true });
    await add("2026-11-12T15:00:00Z", true, { clinic: other });
    await db.query(`UPDATE app.billing_settings SET challenge_price_cents = 250`);
    await add("2026-11-20T15:00:00Z", true);
    const month = (who: string, m: string, at = clinic) => asUser(db, who, async (c) => (await c.query(`SELECT price_cents, sets FROM app.billing_month_challenges($1, $2::date)`, [at, m])).rows);
    expect(await month(baker, "2026-11-01")).toEqual([{ price_cents: 200, sets: 2 }, { price_cents: 250, sets: 1 }]);
    expect(await month(baker, "2026-12-01")).toEqual([{ price_cents: 200, sets: 1 }]);
    expect(await month(therapist, "2026-11-01")).toEqual([]);
    expect(await month(manager, "2026-11-01")).toEqual([]); // billing is not shown to this clinic
    // The platform admin does not see the clinic's sets themselves, only the counts.
    expect(await asUser(db, baker, async (c) => (await c.query(`SELECT 1 FROM app.challenge_set WHERE clinic_id IS NOT NULL`)).rowCount)).toBe(0);
  });
});
