import { Hono, type MiddlewareHandler } from "hono";
import type pg from "pg";
import type { Auth } from "./auth.ts";
import { refuseDisabledUser, requireActiveUser, requireParentSession, requireStaffSession, withUser, type Env } from "./context.ts";
import { meRoutes } from "./modules/me/routes.ts";
import { patientRoutes } from "./modules/patients/routes.ts";
import { clinicRoutes } from "./modules/clinics/routes.ts";
import { protocolRoutes } from "./modules/protocols/routes.ts";
import { sessionRoutes } from "./modules/sessions/routes.ts";
import { videoRoutes } from "./modules/videos/routes.ts";
import { musicRoutes } from "./modules/music/routes.ts";
import { deviceRoutes } from "./modules/devices/routes.ts";
import { offlineRoutes } from "./modules/offline/routes.ts";
import { parentProgressReportRoutes, progressReportRoutes } from "./modules/patients/progress-reports.ts";
import { reportRoutes } from "./modules/sessions/reports.ts";
import { adminAppearanceRoutes, publicAppearanceRoutes } from "./modules/appearance/routes.ts";
import { adminRoutes } from "./modules/admin/routes.ts";
import { staffDeletionRoutes } from "./modules/staff/delete.ts";
import { orgAdminRoutes } from "./modules/org/routes.ts";
import { publicConsentRoutes } from "./modules/consent/public-routes.ts";
import { parentRoutes } from "./modules/parent/routes.ts";
import { publicParentPortalRoutes } from "./modules/parent/public-routes.ts";
import { messagingRoutes, parentMessagingRoutes } from "./modules/messaging/routes.ts";
import { calendarRoutes } from "./modules/calendar/routes.ts";
import { searchRoutes } from "./modules/search/routes.ts";
import { deviceKey, type DeviceKey } from "./device-crypto.ts";
import { StorageFull, UPLOAD_PARTS_PREFIX, fileStorePlan, localFileStore, type FileStore } from "./files.ts";

/** When this server process started (a deploy starts a new one). */
const STARTED_AT = new Date().toISOString();
/** The last unexpected failures since start-up: when, which route, and the error's kind and code. No message text. */
const recentErrors: Array<{ at: string; request_id: string; method: string; route: string; name: string; code: string | null }> = [];
import { createMailer, type Mailer } from "./email.ts";
import { ticketSigner, type TicketSigner } from "./tickets.ts";
import { billingAdminRoutes } from "./modules/billing/routes.ts";
import { billingClinicRoutes } from "./modules/billing/clinic.ts";

export interface AppInfo {
  cell: string;
  version: string;
}

export interface AppDeps {
  /** Service connection pool. Its user must be able to SET ROLE emb_app. */
  pool: pg.Pool;
  auth: Auth;
  /** Signs launch tickets. Defaults to a throwaway key (fine for dev and tests, not production). */
  tickets?: TicketSigner;
  /** Whether uploaded files outlive a deploy (see fileStorePlan). Defaults to what the environment says. */
  filesDurable?: boolean;
  /** Uploaded files (videos). Defaults to a folder on disk (FILE_STORE_DIR or .data/files). */
  files?: FileStore;
  /** Seals device and space secrets. Defaults to a random key per process (dev and tests only). */
  deviceKey?: DeviceKey;
  /** Invitation mailer. Defaults to a no-op mailer (dev and tests). */
  mailer?: Mailer;
  /** Public URL of the web app, used for invitation login links (I4: not from Origin header). */
  publicAppUrl?: string | undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * API Service (design doc §9.1, C9). Modules live under
 * src/modules/<module>/routes.ts and only ever query through withUser().
 */
export function createApp(info: AppInfo, deps?: AppDeps) {
  const app = new Hono<Env>();

  // Every response carries a request id; it is also written to audit rows.
  app.use("*", async (c, next) => {
    const incoming = c.req.header("x-request-id");
    const requestId = incoming && UUID.test(incoming) ? incoming : crypto.randomUUID();
    c.set("requestId", requestId);
    c.header("x-request-id", requestId);
    await next();
  });

  app.get("/health", (c) => c.json({ status: "ok", cell: info.cell, version: info.version }));
  // Where the disk's space has gone: sizes, counts and ages only (no names, no patient data). Lets a disk that is
  // filling be told apart from files this server wrote.
  app.get("/health/storage", async (c) => {
    const { readdir, stat, statfs } = await import("node:fs/promises");
    const { join, dirname } = await import("node:path");
    const plan = fileStorePlan();
    const now = Date.now();
    const measure = async (dir: string, depth = 0): Promise<{ bytes: number; files: number; temp_files: number; temp_bytes: number; newest_s: number | null; largest: number[] }> => {
      const sum = { bytes: 0, files: 0, temp_files: 0, temp_bytes: 0, newest_s: null as number | null, largest: [] as number[] };
      for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const p = join(dir, e.name);
        if (e.isDirectory()) {
          if (depth > 8) continue;
          const inner = await measure(p, depth + 1);
          sum.bytes += inner.bytes; sum.files += inner.files; sum.temp_files += inner.temp_files; sum.temp_bytes += inner.temp_bytes;
          if (inner.newest_s !== null && (sum.newest_s === null || inner.newest_s < sum.newest_s)) sum.newest_s = inner.newest_s;
          sum.largest = [...sum.largest, ...inner.largest].sort((a, b) => b - a).slice(0, 5);
          continue;
        }
        const info = await stat(p).catch(() => null);
        if (!info) continue;
        sum.bytes += info.size; sum.files++;
        if (e.name.startsWith(".upload-")) { sum.temp_files++; sum.temp_bytes += info.size; }
        const age = Math.round((now - info.mtimeMs) / 1000);
        if (sum.newest_s === null || age < sum.newest_s) sum.newest_s = age;
        sum.largest = [...sum.largest, info.size].sort((a, b) => b - a).slice(0, 5);
      }
      return sum;
    };
    const disk = await statfs(plan.dir).catch(() => null);
    const top: Record<string, unknown> = {};
    for (const e of await readdir(plan.dir, { withFileTypes: true }).catch(() => [])) if (e.isDirectory()) top[e.name] = await measure(join(plan.dir, e.name));
    const beside: Record<string, number> = {};
    for (const e of await readdir(dirname(plan.dir), { withFileTypes: true }).catch(() => [])) beside[e.isDirectory() ? `${e.name}/` : e.name] = e.isDirectory() ? (await measure(join(dirname(plan.dir), e.name))).bytes : ((await stat(join(dirname(plan.dir), e.name)).catch(() => null))?.size ?? 0);
    // What the newest stored videos are made of: the codec tags inside each MP4 (avc1 = H.264, hvc1/hev1 = HEVC,
    // mp4a = AAC …). Says why a browser could or could not read a file, without the file leaving the server.
    const { createReadStream } = await import("node:fs");
    const codecsOf = async (path: string): Promise<string[]> => {
      const found: string[] = [];
      let tail = Buffer.alloc(0);
      for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
        const buf = Buffer.concat([tail, chunk]);
        let i = -1;
        while ((i = buf.indexOf("stsd", i + 1, "latin1")) !== -1 && i + 20 <= buf.length) {
          const tag = buf.subarray(i + 16, i + 20).toString("latin1");
          if (/^[\x20-\x7e]{4}$/.test(tag) && !found.includes(tag)) found.push(tag);
        }
        tail = buf.subarray(Math.max(0, buf.length - 24));
        if (found.length >= 4) break;
      }
      return found;
    };
    const newest: { bytes: number; age_s: number; kind: string; codecs: string[] }[] = [];
    const collect = async (dir: string, depth = 0): Promise<{ p: string; size: number; m: number }[]> => {
      const out: { p: string; size: number; m: number }[] = [];
      for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const p = join(dir, e.name);
        if (e.isDirectory()) { if (depth < 4) out.push(...(await collect(p, depth + 1))); continue; }
        const info = await stat(p).catch(() => null);
        if (info) out.push({ p, size: info.size, m: info.mtimeMs });
      }
      return out;
    };
    for (const f of (await collect(join(plan.dir, "videos"))).sort((a, b) => b.m - a.m).slice(0, 4)) {
      newest.push({ bytes: f.size, age_s: Math.round((now - f.m) / 1000), kind: f.p.slice(f.p.lastIndexOf(".") + 1), codecs: await codecsOf(f.p).catch(() => []) });
    }
    return c.json({
      ffmpeg: await (await import("./modules/videos/convert.ts")).ffmpegAvailable(),
      newest_videos: newest,
      durable: plan.durable,
      uptime_s: Math.round(process.uptime()),
      disk: disk ? { total: Number(disk.blocks) * Number(disk.bsize), free: Number(disk.bavail) * Number(disk.bsize), used: (Number(disk.blocks) - Number(disk.bfree)) * Number(disk.bsize), block_size: Number(disk.bsize) } : null,
      store: await measure(plan.dir),
      by_folder: top,
      beside_store: beside,
    });
  });
  app.get("/version", (c) => c.json({ version: info.version }));

  // Diagnostic: which migrations have been applied, and try to run pending ones
  if (deps) {
    // Diagnostic: which database roles the server and its helper functions run as, and whether row-level security
    // applies to them. Names and counts only.
    app.get("/health/roles", async (c) => {
      const client = await deps.pool.connect();
      try {
        const roles = await client.query(`SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname IN (current_user, session_user, 'postgres', 'emb_app', 'emb_rls_helper')`);
        const owners = await client.query(
          `SELECT p.proname, r.rolname AS owner, p.prosecdef AS definer FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_roles r ON r.oid = p.proowner
            WHERE n.nspname = 'app' AND p.proname IN ('has_clinic_role', 'can_see_patient', 'video_usage', 'video_in_use_by_me', 'is_platform_admin', 'self_activate', 'set_billing_contact') ORDER BY 1`,
        );
        const sees = await client.query(`SELECT (SELECT count(*) FROM app.protocol_assignment)::int AS assignments, (SELECT count(*) FROM app.patient)::int AS patients, (SELECT count(*) FROM app.video)::int AS videos, current_user AS me`);
        return c.json({ roles: roles.rows, functions: owners.rows, pool_sees: sees.rows[0] });
      } catch (err) {
        return c.json({ error: (err as Error).message.slice(0, 200) }, 500);
      } finally {
        client.release();
      }
    });
    app.get("/health/migrations", async (c) => {
      const client = await deps.pool.connect();
      try {
        const { rows } = await client.query<{ name: string; applied_at: string }>(
          "SELECT name, applied_at::text FROM public.schema_migrations ORDER BY name",
        );
        return c.json({ migrations: rows });
      } finally {
        client.release();
      }
    });

    app.get("/health/schema", async (c) => {
      const client = await deps.pool.connect();
      try {
        const { rows } = await client.query(`
          SELECT current_user AS connected_as,
                 session_user AS session_user,
                 (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'app') AS app_schema_owner,
                 has_schema_privilege(current_user, 'app', 'USAGE') AS has_usage,
                 has_schema_privilege(current_user, 'app', 'CREATE') AS has_create
        `);
        return c.json(rows[0] ?? {});
      } finally {
        client.release();
      }
    });

    app.post("/health/migrate", async (c) => {
      const pg = await import("pg");
      const { migrate } = await import("@emb/db");
      const client = new pg.default.Client({ connectionString: process.env.DATABASE_URL });
      await client.connect();
      try {
        const applied = await migrate(client);
        return c.json({ ok: true, applied });
      } catch (err) {
        return c.json({ ok: false, error: String(err), message: (err as Error).message }, 500);
      } finally {
        await client.end();
      }
    });
  }

  if (deps) {
    app.on(["GET", "POST"], "/api/auth/*", (c) => deps.auth.handler(c.req.raw));

    const v1 = new Hono<Env>();
    // The parent portal has its own gate below (a guardian signs in without two-step sign-in, §5.10). Without this
    // exception the staff gate answered every /v1/parent request first and refused guardians with "mfa_required".
    const staffOnly = (mw: MiddlewareHandler<Env>): MiddlewareHandler<Env> => (c, next) => (c.req.path.startsWith("/v1/parent/") ? next() : mw(c, next));
    v1.use("*", staffOnly(requireStaffSession(deps.auth)));
    v1.use("*", staffOnly(requireActiveUser(deps.pool)));
    v1.route("/me", meRoutes(deps.pool, deps.auth));
    const mailer = deps.mailer ?? createMailer({});
    v1.route("/patients", patientRoutes(deps.pool, mailer, deps.publicAppUrl));
    v1.route("/clinics", clinicRoutes(deps.pool));
    v1.route("/", protocolRoutes(deps.pool, mailer, deps.publicAppUrl));
    const sessions = sessionRoutes(deps.pool, deps.tickets ?? ticketSigner());
    v1.route("/", sessions);
    v1.route("/", reportRoutes(deps.pool));
    v1.route("/", progressReportRoutes(deps.pool));
    const fileStore = deps.files ?? localFileStore(fileStorePlan().dir);
    // Whether uploads are kept for good, so the upload screens can warn while they are not.
    const filesDurable = deps.filesDurable ?? (deps.files ? true : fileStorePlan().durable);
    v1.get("/files/status", (c) => c.json({ durable: filesDurable }));
    // For the platform admin: where files are kept and which uploaded videos have lost theirs. Answered by the
    // server from its own storage, so it does not depend on what any browser has saved. No patient data.
    v1.get("/files/check", async (c) => {
      const rows = await withUser(deps.pool, c.get("user").id, c.get("requestId"), async (db) => {
        const admin = (await db.query<{ a: boolean }>(`SELECT app.is_platform_admin() AS a`)).rows[0]!.a;
        if (!admin) return null;
        return (
          await db.query<{ id: string; title: string | null; version: number; status: string; file_version: number | null; storage_key: string; bytes: string; uploaded_at: Date }>(
            `SELECT v.id, (SELECT i.title FROM app.video_i18n i WHERE i.video_id = v.id ORDER BY (i.locale = 'en') DESC LIMIT 1) AS title,
                    v.version, v.status, f.video_version AS file_version, f.storage_key, f.bytes, f.created_at AS uploaded_at
               FROM app.video v JOIN app.file_object f ON f.id = v.file_id ORDER BY f.created_at`,
          )
        ).rows;
      });
      if (!rows) return c.json({ error: "forbidden" }, 403);
      const videos = [];
      for (const r of rows) {
        const opened = await fileStore.open(r.storage_key, { start: 0, end: 0 });
        if (opened) await opened.stream.cancel();
        videos.push({ id: r.id, title: r.title, status: r.status, version: r.version, file_version: r.file_version, uploaded_at: r.uploaded_at, bytes: Number(r.bytes), on_disk: !!opened, size_on_disk: opened?.size ?? null });
      }
      const plan = deps.files ? null : fileStorePlan();
      // Room on the disk, and what unfinished uploads have left behind.
      const storage = (await fileStore.usage?.(UPLOAD_PARTS_PREFIX).catch(() => null)) ?? null;
      return c.json({ durable: filesDurable, folder: plan?.dir ?? null, started_at: STARTED_AT, storage, recent_errors: recentErrors, videos });
    });
    const videos = videoRoutes(deps.pool, fileStore, mailer, deps.publicAppUrl);
    v1.route("/", videos);
    const music = musicRoutes(deps.pool, fileStore);
    v1.route("/", music);
    v1.route("/", deviceRoutes(deps.pool, deps.deviceKey ?? deviceKey(undefined)));
    v1.route("/", offlineRoutes(deps.pool, deps.tickets ?? ticketSigner()));
    // Before the general admin router, so its own gate answers for these paths.
    v1.route("/admin/appearance", adminAppearanceRoutes(deps.pool));
    v1.route("/admin/billing", billingAdminRoutes(deps.pool, mailer, deps.publicAppUrl));
    v1.route("/billing", billingClinicRoutes(deps.pool));
    v1.route("/admin", adminRoutes(deps.pool, deps.auth, mailer, deps.publicAppUrl));
    v1.route("/", staffDeletionRoutes(deps.pool, deps.auth));
    v1.route("/org", orgAdminRoutes(deps.pool, deps.auth, mailer, deps.publicAppUrl));
    v1.route("/messages", messagingRoutes(deps.pool));
    v1.route("/calendar", calendarRoutes(deps.pool));
    v1.route("/search", searchRoutes(deps.pool));
    app.route("/v1", v1);

    // Parent portal — authenticated but no MFA requirement (§5.10)
    const parentV1 = new Hono<Env>();
    parentV1.use("*", requireParentSession(deps.auth));
    parentV1.use("*", refuseDisabledUser(deps.pool));
    parentV1.route("/parent", parentRoutes(deps.pool, deps.tickets ?? ticketSigner()));
    parentV1.route("/parent/messages", parentMessagingRoutes(deps.pool));
    parentV1.route("/parent", parentProgressReportRoutes(deps.pool));
    // Playing at home: what the player sends back from a session a guardian started (home tickets and home sessions
    // only, checked against the guardian link in the database), and the videos it shows.
    parentV1.post("/parent/results", sessions.postResults(true));
    parentV1.post("/parent/video-views", sessions.postVideoView(true));
    parentV1.post("/parent/opk-views", sessions.postVideoView(true, "opk"));
    // Videos: for guardians only (anyone else uses the staff route, behind two-step sign-in). What they may read is
    // then decided by the video rules in the database, as on the staff route.
    // Uploaded session music: the database decides (a guardian hears only what their child's sessions may play).
    parentV1.get("/parent/music/:id/file", music.getFile);
    parentV1.get("/parent/videos/:id/file", async (c) => {
      const guardian = await withUser(deps.pool, c.get("user").id, c.get("requestId"), (db) => db.query<{ ok: boolean }>(`SELECT app.is_guardian_user() AS ok`));
      return guardian.rows[0]?.ok ? videos.getFile(c) : c.json({ error: "not_found" }, 404);
    });
    app.route("/v1", parentV1);

    // Public consent endpoints — outside /v1 (no auth required).
    // Mounted at /api/consent so the Vercel proxy (/api/:path*) forwards them,
    // and also at /consent for backward-compat with any already-sent emails.
    const consentRouter = publicConsentRoutes(deps.pool);
    app.route("/api/consent", consentRouter);
    app.route("/consent", consentRouter);

    // The app background: read by every screen, including sign-in (no session needed).
    app.route("/api/appearance", publicAppearanceRoutes(deps.pool));

    // Public parent portal registration — outside /v1 (no auth required)
    const portalRouter = publicParentPortalRoutes(deps.pool, deps.auth);
    app.route("/api/parent-portal", portalRouter);
    app.route("/parent-portal", portalRouter);
  }

  app.notFound((c) => {
    return c.json({ error: "not_found" }, 404);
  });
  app.onError((err, c) => {
    // The database said no (RLS or a guard trigger): that's a permission answer, not a crash.
    const code = (err as { code?: string }).code;
    if (code === "42501") return c.json({ error: "forbidden" }, 403);
    if (code === "23514" || code === "22007" || code === "22008") return c.json({ error: "invalid" }, 400);
    // The disk the uploads go to is full: say so, so the person is not told to "try again".
    if (err instanceof StorageFull) return c.json({ error: "storage_full" }, 507);
    // Never echo internals; log the request id so it can be traced (no patient data in logs).
    console.error(`[${c.get("requestId")}]`, err.message);
    // Kept for the platform admin's storage check: what kind of failure, never its text.
    recentErrors.push({ at: new Date().toISOString(), request_id: String(c.get("requestId") ?? ""), method: c.req.method, route: c.req.routePath, name: err.name, code: code ?? null });
    if (recentErrors.length > 30) recentErrors.shift();
    return c.json({ error: "internal_error", requestId: c.get("requestId") }, 500);
  });

  return app;
}
