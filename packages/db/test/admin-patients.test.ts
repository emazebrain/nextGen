/**
 * ADR 0046: the system admin does not see or change patient details; the same person with a clinic role sees what
 * that role allows.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { randomUUID } from "node:crypto";
import { ADMIN_URL, asUser, freshDatabase } from "./helpers.ts";

const ids = {
  org: randomUUID(), clinic: randomUUID(), admin: randomUUID(), both: randomUUID(), yael: randomUUID(),
  parent: randomUUID(), patient: randomUUID(), guardian: randomUUID(),
};
// Everything below names a patient or a guardian, or says who they are to each other.
const TABLES = ["patient", "guardian", "guardian_patient", "patient_care_team", "consent", "consent_request", "portal_invite"];

describe.skipIf(!ADMIN_URL)("the system admin and patient details", () => {
  let db: pg.Client;
  let drop: () => Promise<void>;

  beforeAll(async () => {
    ({ db, drop } = await freshDatabase());
    await db.query(`INSERT INTO app.organization (id, name, region) VALUES ($1,'Org','il')`, [ids.org]);
    await db.query(`INSERT INTO app.clinic (id, organization_id, name, country_code, timezone) VALUES ($1,$2,'One','IL','Asia/Jerusalem')`, [ids.clinic, ids.org]);
    for (const [id, name, kind] of [[ids.admin, "Ada", "staff"], [ids.both, "Bo", "staff"], [ids.yael, "Yael", "staff"], [ids.parent, "Rina", "guardian"]] as const) {
      await db.query(`INSERT INTO app.app_user (id, email, full_name, kind, status) VALUES ($1,$2,$3,$4,'active')`, [id, `${name}@synthetic.test`, name, kind]);
    }
    await db.query(
      `INSERT INTO app.membership (user_id, organization_id, clinic_id, role) VALUES
         ($1,$4,NULL,'platform_admin'), ($2,$4,NULL,'platform_admin'), ($2,$4,$5,'clinic_manager'), ($3,$4,$5,'therapist')`,
      [ids.admin, ids.both, ids.yael, ids.org, ids.clinic],
    );
    await db.query(`INSERT INTO app.patient (id, clinic_id, given_name, family_name, date_of_birth) VALUES ($1,$2,'Noa','Levi','2018-03-01')`, [ids.patient, ids.clinic]);
    await db.query(`INSERT INTO app.patient_care_team (patient_id, user_id) VALUES ($1,$2)`, [ids.patient, ids.yael]);
    // The admin made this guardian record at some time in the past: that keeps nothing open to them.
    await db.query(`INSERT INTO app.guardian (id, clinic_id, full_name, email, user_id, created_by) VALUES ($1,$2,'Rina Levi','rina@synthetic.test',$3,$4)`, [ids.guardian, ids.clinic, ids.parent, ids.admin]);
    await db.query(`INSERT INTO app.guardian_patient (guardian_id, patient_id, relationship, is_legal_guardian) VALUES ($1,$2,'mother',true)`, [ids.guardian, ids.patient]);
    await db.query(
      `INSERT INTO app.consent (patient_id, guardian_id, purpose, decision, policy_version, method, captured_by, signer_name, record_hash) VALUES ($1,$2,'treatment','granted','v1','remote_email_esign',$3,'Rina Levi','\\x')`,
      [ids.patient, ids.guardian, ids.yael],
    );
    await db.query(
      `INSERT INTO app.consent_request (id, patient_id, guardian_id, clinic_id, token, guardian_email, guardian_name, created_by) VALUES (app.uuidv7(),$1,$2,$3,app.uuidv7(),'rina@synthetic.test','Rina Levi',$4)`,
      [ids.patient, ids.guardian, ids.clinic, ids.yael],
    );
    await db.query(`INSERT INTO app.portal_invite (id, guardian_id, clinic_id, created_by) VALUES (app.uuidv7(),$1,$2,$3)`, [ids.guardian, ids.clinic, ids.yael]);
  });
  afterAll(async () => drop?.());

  const seen = (user: string) =>
    asUser(db, user, async (c) => {
      const out: Record<string, number> = {};
      for (const t of TABLES) out[t] = (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM app.${t}`)).rows[0]!.n;
      return out;
    }, { rollback: true });
  const each = (n: number) => Object.fromEntries(TABLES.map((t) => [t, n]));

  it("the admin reads none of it; the therapist and an admin who also manages the clinic do", async () => {
    expect(await seen(ids.admin)).toEqual(each(0));
    expect(await seen(ids.yael)).toEqual(each(1));
    expect(await seen(ids.both)).toEqual(each(1));
  });

  it("the admin changes none of it and adds none of it", async () => {
    const changed = (sql: string, args: unknown[]) => asUser(db, ids.admin, async (c) => (await c.query(sql, args)).rowCount, { rollback: true });
    expect(await changed(`UPDATE app.patient SET given_name = 'X' WHERE id = $1`, [ids.patient])).toBe(0);
    expect(await changed(`UPDATE app.guardian SET email = 'x@synthetic.test' WHERE id = $1`, [ids.guardian])).toBe(0);
    expect(await changed(`UPDATE app.consent_request SET status = 'cancelled' WHERE patient_id = $1`, [ids.patient])).toBe(0);
    expect(await changed(`DELETE FROM app.guardian_patient WHERE patient_id = $1`, [ids.patient])).toBe(0);
    await expect(changed(`INSERT INTO app.patient (clinic_id, given_name, family_name, date_of_birth) VALUES ($1,'X','Y','2019-01-01')`, [ids.clinic])).rejects.toThrow(/row-level security/);
    await expect(changed(`INSERT INTO app.patient_care_team (patient_id, user_id) VALUES ($1,$2)`, [ids.patient, ids.admin])).rejects.toThrow(/row-level security/);
  });

  it("the admin sees staff accounts, not family-area accounts", async () => {
    const accounts = await asUser(db, ids.admin, async (c) => (await c.query<{ id: string }>(`SELECT id FROM app.app_user`)).rows.map((r) => r.id), { rollback: true });
    expect(accounts).toEqual(expect.arrayContaining([ids.admin, ids.both, ids.yael]));
    expect(accounts).not.toContain(ids.parent);
  });

  it("no rule on a table about patients lets the admin in, except the billing job's statement items", async () => {
    const { rows } = await db.query<{ tablename: string }>(
      `SELECT DISTINCT p.tablename FROM pg_policies p
        WHERE p.schemaname = 'app' AND (coalesce(p.qual, '') || coalesce(p.with_check, '')) LIKE '%platform_admin%'
          AND (p.tablename IN ('patient', 'guardian', 'message')
               OR EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = 'app' AND c.table_name = p.tablename AND c.column_name IN ('patient_id', 'guardian_id')))`,
    );
    expect(rows.map((r) => r.tablename)).toEqual(["billing_statement_detail"]);
  });
});
