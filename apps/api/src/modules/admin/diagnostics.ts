/**
 * What the server can say about itself, for the system admin only (ADR 0045): disk, database roles, migrations.
 * Names, sizes and counts; no patient data. These were public addresses until 2026-12-22.
 */
import { Hono } from "hono";
import type pg from "pg";
import { withUser, type Env } from "../../context.ts";
import { fileStorePlan } from "../../files.ts";

export function diagnosticsRoutes(pool: pg.Pool) {
  const r = new Hono<Env>();
  r.use("*", async (c, next) => {
    const admin = await withUser(pool, c.get("user").id, c.get("requestId"), async (db) => (await db.query<{ a: boolean }>(`SELECT app.is_platform_admin() AS a`)).rows[0]!.a);
    if (!admin) return c.json({ error: "forbidden" }, 403);
    await next();
  });

  // Where the disk's space has gone: sizes, counts and ages only (no names, no patient data). Lets a disk that is
  // filling be told apart from files this server wrote.
  r.get("/storage", async (c) => {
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
      ffmpeg: await (await import("../videos/convert.ts")).ffmpegAvailable(),
      newest_videos: newest,
      durable: plan.durable,
      uptime_s: Math.round(process.uptime()),
      disk: disk ? { total: Number(disk.blocks) * Number(disk.bsize), free: Number(disk.bavail) * Number(disk.bsize), used: (Number(disk.blocks) - Number(disk.bfree)) * Number(disk.bsize), block_size: Number(disk.bsize) } : null,
      store: await measure(plan.dir),
      by_folder: top,
      beside_store: beside,
    });
  });

  // Which database roles the server and its helper functions run as, and whether row-level security applies to them.
  r.get("/roles", async (c) => {
    const client = await pool.connect();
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

  r.get("/migrations", async (c) => {
    const client = await pool.connect();
    try {
      const { rows } = await client.query<{ name: string; applied_at: string }>(
        "SELECT name, applied_at::text FROM public.schema_migrations ORDER BY name",
      );
      return c.json({ migrations: rows });
    } finally {
      client.release();
    }
  });

  r.get("/schema", async (c) => {
    const client = await pool.connect();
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

  return r;
}
