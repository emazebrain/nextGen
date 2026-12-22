import { setDefaultResultOrder } from "node:dns";
// Railway's network does not support IPv6 outbound; Supabase hostnames resolve
// to both v4 and v6, and Node tries v6 first → ENETUNREACH.  Force IPv4.
setDefaultResultOrder("ipv4first");

import { deviceKey } from "./device-crypto.ts";
import { serve } from "@hono/node-server";
import pg from "pg";
import { migrate } from "@emb/db";
import { createApp, type AppInfo } from "./app.ts";
import { MIGRATED_MARKER, type BuildMigration } from "./migrate-before-deploy.ts";
import { existsSync, readFileSync } from "node:fs";
import { startBillingJob } from "./modules/billing/job.ts";
import { resumeConversions } from "./modules/videos/convert.ts";
import { createAuth } from "./auth.ts";
import { ticketSigner } from "./tickets.ts";
import { clearStaleParts, clearUnreferenced, fileStorePlan, localFileStore } from "./files.ts";
import { createMailer } from "./email.ts";

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

const port = Number(process.env.PORT ?? 8787);
const pkgVersion = await import("node:fs").then((fs) => { try { return JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version as string; } catch { return undefined; } });
const info: AppInfo = { cell: process.env.CELL ?? "local", version: process.env.APP_VERSION ?? pkgVersion ?? "dev" };
const databaseUrl = required("DATABASE_URL");
const pool = new pg.Pool({ connectionString: databaseUrl, max: 10 });
const mailer = createMailer(process.env);
const auth = createAuth(
  {
    databaseUrl,
    secret: required("AUTH_SECRET"),
    baseURL: process.env.BASE_URL ?? `http://localhost:${port}`,
    // Origins allowed to call the auth endpoints, e.g. the SPA's dev server (comma-separated).
    // AUTH_RATE_LIMIT=off only for automated end-to-end runs; API tests cover the limits themselves.
    ...(process.env.AUTH_RATE_LIMIT === "off" ? { rateLimit: false } : {}),
    // AUTH_SCHEMA: where the sign-in tables live when the host reserves schema `auth` (Supabase).
    ...(process.env.AUTH_SCHEMA ? { schema: process.env.AUTH_SCHEMA } : {}),
    ...(process.env.IP_HEADERS ? { ipAddressHeaders: process.env.IP_HEADERS.split(",").map((s) => s.trim()) } : {}),
    ...(process.env.TRUSTED_ORIGINS ? { trustedOrigins: process.env.TRUSTED_ORIGINS.split(",").map((s) => s.trim()) } : {}),
    sendResetPassword: (to, url) => mailer.sendPasswordReset(to, url),
  },
  pool,
);
// LAUNCH_SIGNING_KEY: PKCS#8 PEM Ed25519 key. Required in production so tickets survive restarts.
if (!process.env.LAUNCH_SIGNING_KEY && process.env.NODE_ENV === "production") throw new Error("LAUNCH_SIGNING_KEY is not set");
if (!process.env.DEVICE_SECRET_KEY && process.env.NODE_ENV === "production") throw new Error("DEVICE_SECRET_KEY is not set");
const tickets = ticketSigner(process.env.LAUNCH_SIGNING_KEY?.replace(/\\n/g, "\n"));
// Where uploaded videos and music are kept: FILE_STORE_DIR, else an attached Railway volume, else the container's
// own disk (lost on every deploy — the app warns admins while that is so).
const storage = fileStorePlan();
const files = localFileStore(storage.dir);
if (!storage.durable) console.warn(`[files] uploads are stored in ${storage.dir} on the container's own disk and will be lost on the next deploy. Attach a volume to this service, or set FILE_STORE_DIR.`);
const app = createApp(info, { pool, auth, tickets, files, filesDurable: storage.durable, deviceKey: deviceKey(process.env.DEVICE_SECRET_KEY), mailer, publicAppUrl: process.env.PUBLIC_APP_URL });

// Migrations normally ran already, in the deploy's build step, where a failure stops the deploy (ADR 0045). They are
// run here too, for places without that step. A failure here does not stop the server: uploads live on an attached
// disk, so Railway stops the old version before starting this one, and exiting would take the whole service down.
info.migrationsInBuild = existsSync(MIGRATED_MARKER) ? (readFileSync(MIGRATED_MARKER, "utf8") as BuildMigration) : "not_run";
info.database = "behind";
try {
  const migrationClient = new pg.Client({ connectionString: databaseUrl });
  await migrationClient.connect();
  try {
    const applied = await migrate(migrationClient);
    if (applied.length) console.log(`migrations applied: ${applied.join(", ")}`);
    else console.log("migrations: up to date");
    info.database = "ok";
    info.migration = (await migrationClient.query<{ n: string }>("SELECT left(max(name), 4) AS n FROM public.schema_migrations")).rows[0]!.n;
  } finally {
    await migrationClient.end();
  }
} catch (err) {
  console.error("migration failed — server starting without it:", err);
}

// Pieces of uploads that were never finished are cleared away at start-up and every hour, so they cannot fill the disk.
// So are stored files that no video or music record refers to any more. If the records cannot be read, nothing is removed.
const sweepFiles = async () => {
  const parts = await clearStaleParts(files);
  if (parts.files) console.log(`[files] cleared ${parts.files} leftover upload parts (${Math.round(parts.bytes / 1_048_576)} MB)`);
  try {
    const kept = await pool.query<{ k: string }>(`SELECT storage_key AS k FROM app.file_object UNION ALL SELECT storage_key FROM app.music_track`);
    const gone = await clearUnreferenced(files, kept.rows.map((r) => r.k));
    if (gone.files) console.log(`[files] cleared ${gone.files} stored files nothing refers to (${Math.round(gone.bytes / 1_048_576)} MB)`);
  } catch (err) {
    console.error("[files] could not look for unreferenced files:", (err as Error).message);
  }
};
void sweepFiles();
setInterval(() => void sweepFiles(), 60 * 60_000).unref();

// Billing by the clock: last month's drafts and the reminders that are due (ADR 0029). BILLING_JOB=off stops it.
// Videos that were waiting to be made smaller when the server stopped are carried on with.
void resumeConversions(pool, files).then((n) => n && console.log(`[videos] carrying on with ${n} waiting conversion(s)`));
if (process.env.BILLING_JOB !== "off") startBillingJob(pool, mailer, process.env.PUBLIC_APP_URL);

serve({ fetch: app.fetch, port }, (s) => {
  console.log(`api listening on :${s.port} (cell ${info.cell})`);
});
