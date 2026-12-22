/** Migrations before the switch, and diagnostics for the system admin only (ADR 0045). Synthetic data only. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_URL, addMember, platformAdmin, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";
import { migrateBeforeDeploy } from "../src/migrate-before-deploy.ts";

describe("migrations in the build step", () => {
  it("lets the build go on when there is no database to reach", async () => {
    const lines: string[] = [];
    expect(await migrateBeforeDeploy(undefined, (l) => lines.push(l))).toBe("no_address");
    expect(await migrateBeforeDeploy("postgres://nobody:secret@127.0.0.1:1/none", (l) => lines.push(l))).toBe("unreachable");
    expect(lines.join("\n")).not.toContain("secret");
  });
});

describe.skipIf(!ADMIN_URL)("diagnostics", () => {
  let env: TestEnv;
  let admin: Api;
  let therapist: Api;
  const PAGES = ["storage", "roles", "migrations", "schema"];

  beforeAll(async () => {
    env = await setupApi();
    const ids = await seedClinics(env.db);
    admin = (await platformAdmin(env)).api;
    const y = await staffClient(env, "yael@synthetic.test", "Yael Bar");
    therapist = y.api;
    await addMember(env.db, y.userId, ids.org, ids.clinic, "therapist");
  });
  afterAll(async () => env?.close());

  it("are not public any more, and nobody can start migrations over the web", async () => {
    for (const p of PAGES) {
      expect((await env.app.request(`/health/${p}`)).status, p).toBe(404);
      expect((await env.app.request(`/v1/admin/health/${p}`)).status, p).toBe(401);
    }
    expect((await env.app.request("/health/migrate", { method: "POST" })).status).toBe(404);
    expect((await env.app.request("/health")).status).toBe(200);
  });

  it("answer the system admin and refuse everyone else", async () => {
    for (const p of PAGES) {
      expect((await therapist(`/v1/admin/health/${p}`)).status, p).toBe(403);
      expect((await admin(`/v1/admin/health/${p}`)).status, p).toBe(200);
    }
    const { migrations } = (await admin("/v1/admin/health/migrations")).body;
    expect(migrations.length).toBeGreaterThan(70);
  });
});
