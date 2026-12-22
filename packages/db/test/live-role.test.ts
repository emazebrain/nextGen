/**
 * The live database (Supabase) runs migrations as a role that is NOT a superuser, while these tests and CI connect as
 * one. Migration 0075 passed every test and failed on the live database for that reason (2026-12-22). Here the newer
 * migrations are applied the way the live system applies them: everything up to 0074 is in place, owned by an
 * ordinary role that bypasses row-level security, and that role runs the rest.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MIGRATIONS_DIR, migrate } from "../src/migrate.ts";

const ADMIN_URL = process.env.DATABASE_URL;
const BASELINE = "0074_adult_patients.sql";
const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
const dbName = `emb_live_${suffix}`;
const role = `emb_live_role_${suffix}`;

const connect = async (url: string) => {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  return c;
};

describe.skipIf(!ADMIN_URL)("migrations as the live database's role", () => {
  let dir = "";
  let superUrl = "";
  let liveUrl = "";

  beforeAll(async () => {
    const admin = await connect(ADMIN_URL!);
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${suffix}' CREATEROLE BYPASSRLS`);
    await admin.end();
    const u = new URL(ADMIN_URL!);
    u.pathname = `/${dbName}`;
    superUrl = u.toString();
    u.username = role;
    u.password = suffix;
    liveUrl = u.toString();

    dir = await mkdtemp(join(tmpdir(), "emb-baseline-"));
    for (const f of await readdir(MIGRATIONS_DIR)) if (f.endsWith(".sql") && f <= BASELINE) await cp(join(MIGRATIONS_DIR, f), join(dir, f));
    const db = await connect(superUrl);
    const me = (await db.query<{ u: string }>("SELECT current_user AS u")).rows[0]!.u;
    await migrate(db, dir);
    await db.query(`GRANT emb_rls_helper, emb_app TO ${role}`);
    await db.query(`GRANT ALL ON SCHEMA public TO ${role}`);
    await db.query(`ALTER TABLE public.schema_migrations OWNER TO ${role}`);
    await db.query(`ALTER SCHEMA app OWNER TO ${role}`);
    // Everything the migrations left with the superuser belongs to the live role; the helper role keeps its functions.
    await db.query(`
      DO $$ DECLARE r record; BEGIN
        FOR r IN SELECT c.oid::regclass AS o, c.relkind AS k FROM pg_class c WHERE c.relnamespace = 'app'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm') LOOP
          EXECUTE format('ALTER %s %s OWNER TO ${role}', CASE r.k WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END, r.o);
        END LOOP;
        FOR r IN SELECT p.oid::regprocedure AS o FROM pg_proc p WHERE p.pronamespace = 'app'::regnamespace AND p.proowner = '${me}'::regrole LOOP
          EXECUTE format('ALTER FUNCTION %s OWNER TO ${role}', r.o);
        END LOOP;
      END $$`);
    await db.query("REVOKE CREATE ON SCHEMA app FROM emb_rls_helper");
    await db.end();
  }, 120_000);

  afterAll(async () => {
    const admin = await connect(ADMIN_URL!);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.query(`DROP ROLE IF EXISTS ${role}`);
    await admin.end();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("applies every migration after the baseline without superuser rights", async () => {
    const expected = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql") && f > BASELINE).sort();
    const live = await connect(liveUrl);
    try {
      expect(await migrate(live)).toEqual(expected);
    } finally {
      await live.end();
    }
  }, 60_000);
});
