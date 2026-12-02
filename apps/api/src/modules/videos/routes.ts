/**
 * The video library (design doc §7, ADR 0018). Everyone signed in reads the brain-region tree and published videos;
 * platform admins add videos (YouTube links or uploaded files), tag them by region and publish them. Writes are
 * guarded by RLS (only platform admins), and checked up front so an upload is refused before any byte is stored.
 */
import { loadRegions } from "../../regions.ts";
import { Hono, type Context } from "hono";
import type pg from "pg";
import { randomUUID } from "node:crypto";
import {
  VIDEO_MAX_BYTES,
  VIDEO_MIME,
  videoInput,
  youtubeId,
  type BrainRegion,
  type VideoInput,
  type VideoSummary,
} from "../../../../../packages/contracts/src/index.ts";
import { withUser, type Env } from "../../context.ts";
import { FileTooLarge, StorageFull, UPLOAD_PART_MAX_BYTES, clearStaleParts, joinParts, type FileStore } from "../../files.ts";
import { parseBody } from "../../validate.ts";
import { enqueueConversion, ffmpegAvailable } from "./convert.ts";
import { emailChange, recipientsOf, type Recorded } from "../protocols/changes.ts";
import type { Mailer } from "../../email.ts";
import { UUID } from "../patients/routes.ts";

class NeedsFile extends Error {}

const LANGS = new Set(["en", "he", "ar", "ru", "fr", "es", "zh"]);
const langOf = (c: Context) => {
  const l = c.req.query("lang");
  return l && LANGS.has(l) ? l : "en";
};

/** Text in the asked language, then English, then Hebrew, then whatever there is. */
export function pick(texts: Record<string, string>, lang: string): string | null {
  for (const l of [lang, "en", "he"]) if (texts[l]) return texts[l];
  return Object.values(texts).find(Boolean) ?? null;
}

const SUMMARY_SQL = `
  SELECT v.id, v.source, v.youtube_id, v.duration_s, v.age_min, v.age_max, v.status, v.version, v.file_id IS NOT NULL AS has_file,
         COALESCE((SELECT jsonb_object_agg(i.locale, i.title) FROM app.video_i18n i WHERE i.video_id = v.id), '{}') AS titles,
         COALESCE((SELECT jsonb_object_agg(i.locale, i.description) FROM app.video_i18n i WHERE i.video_id = v.id AND i.description IS NOT NULL), '{}') AS descriptions,
         COALESCE((SELECT json_agg(json_build_object('id', r.id, 'kind', r.kind, 'code', r.code, 'path', r.path) ORDER BY r.path)
                     FROM app.video_region vr JOIN app.brain_region r ON r.id = vr.region_id WHERE vr.video_id = v.id), '[]') AS regions
    FROM app.video v`;

type Row = Omit<VideoSummary, "title" | "description" | "needs_internet">;

export function toSummary(r: Row, lang: string): VideoSummary {
  return { ...r, title: pick(r.titles as Record<string, string>, lang) ?? "", description: pick(r.descriptions as Record<string, string>, lang), needs_internet: r.source === "youtube" };
}

export async function loadVideo(db: pg.PoolClient, id: string, lang: string): Promise<VideoSummary | null> {
  const { rows } = await db.query<Row>(`${SUMMARY_SQL} WHERE v.id = $1`, [id]);
  return rows[0] ? toSummary(rows[0], lang) : null;
}

/** For the library manager: who may find each video, and how much it is used (migration 0060). */
async function addAdminFacts(db: pg.PoolClient, list: VideoSummary[]): Promise<void> {
  if (list.length === 0) return;
  const ids = list.map((v) => v.id);
  const aud = await db.query<{ video_id: string; organization_id: string | null; clinic_id: string | null }>(`SELECT video_id, organization_id, clinic_id FROM app.video_audience WHERE video_id = ANY($1::uuid[])`, [ids]);
  const use = await db.query<{ id: string; templates: number; protocols: number; views: number }>(`SELECT v.id, u.templates, u.protocols, u.views FROM unnest($1::uuid[]) AS v(id) CROSS JOIN LATERAL app.video_usage(v.id) u`, [ids]);
  const size = await db.query<{ video_id: string; bytes: string }>(`SELECT video_id, sum(bytes) AS bytes FROM app.file_object WHERE video_id = ANY($1::uuid[]) GROUP BY video_id`, [ids]);
  const conv = await db.query<{ id: string; conversion: "pending" | "failed" }>(`SELECT id, conversion FROM app.video WHERE id = ANY($1::uuid[]) AND conversion IS NOT NULL`, [ids]);
  for (const v of list) {
    const c = conv.rows.find((r) => r.id === v.id)?.conversion;
    if (c) v.conversion = c;
    v.stored_bytes = Number(size.rows.find((s) => s.video_id === v.id)?.bytes ?? 0);
    v.audience = {
      organization_ids: aud.rows.filter((a) => a.video_id === v.id && a.organization_id).map((a) => a.organization_id!),
      clinic_ids: aud.rows.filter((a) => a.video_id === v.id && a.clinic_id).map((a) => a.clinic_id!),
    };
    const u = use.rows.find((x) => x.id === v.id);
    v.usage = { templates: u?.templates ?? 0, protocols: u?.protocols ?? 0, views: u?.views ?? 0 };
  }
}

/** Replaces who may find the video. Both lists empty = everyone. */
async function writeAudience(db: pg.PoolClient, id: string, audience: NonNullable<VideoInput["audience"]>) {
  await db.query(`DELETE FROM app.video_audience WHERE video_id = $1`, [id]);
  for (const org of new Set(audience.organization_ids)) await db.query(`INSERT INTO app.video_audience (video_id, organization_id) VALUES ($1, $2)`, [id, org]);
  for (const clinic of new Set(audience.clinic_ids)) await db.query(`INSERT INTO app.video_audience (video_id, clinic_id) VALUES ($1, $2)`, [id, clinic]);
}

const isAdmin = async (db: pg.PoolClient) => (await db.query<{ a: boolean }>(`SELECT app.is_platform_admin() AS a`)).rows[0]!.a;

async function writeTexts(db: pg.PoolClient, id: string, input: VideoInput) {
  await db.query(`DELETE FROM app.video_i18n WHERE video_id = $1`, [id]);
  for (const [locale, title] of Object.entries(input.titles)) {
    if (!title?.trim()) continue;
    const description = input.descriptions?.[locale as keyof typeof input.titles]?.trim() || null;
    await db.query(`INSERT INTO app.video_i18n (video_id, locale, title, description) VALUES ($1,$2,$3,$4)`, [id, locale, title.trim(), description]);
  }
  await db.query(`DELETE FROM app.video_region WHERE video_id = $1`, [id]);
  for (const region of new Set(input.region_ids)) await db.query(`INSERT INTO app.video_region (video_id, region_id) VALUES ($1,$2)`, [id, region]);
}

/** Parses an HTTP Range header against a file size: the inclusive range, "invalid", or null for the whole file. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | "invalid" | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return "invalid";
  let start: number;
  let end: number;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (suffix === 0) return "invalid";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return "invalid";
  return { start, end };
}

const VIDEO_MAX_PARTS = 2048;

/** The name a message about this video uses: English if there is one. */
const titleOf = (input: { titles: Record<string, string | undefined> }): string => input.titles.en ?? Object.values(input.titles).find((t) => !!t) ?? "";

export function videoRoutes(pool: pg.Pool, files: FileStore, mailer?: Mailer, appUrl?: string) {
  const r = new Hono<Env>();
  const run = <T>(c: Context<Env>, fn: (db: pg.PoolClient) => Promise<T>) => withUser(pool, c.get("user").id, c.get("requestId"), fn);
  const notFound = (c: Context) => c.json({ error: "not_found" }, 404);

  r.get("/brain-regions", async (c) => {
    const lang = langOf(c);
    const regions = await run(c, (db) => loadRegions(db, lang));
    return c.json({ regions });
  });

  /** Region IDs that have at least one published video — used to filter dropdowns so users don't pick empty combos. */
  r.get("/video-region-ids", async (c) => {
    const ids = await run(c, async (db) => {
      const { rows } = await db.query<{ region_id: string }>(
        `SELECT DISTINCT vr.region_id
           FROM app.video_region vr
           JOIN app.video v ON v.id = vr.video_id AND v.status = 'published'`,
      );
      return rows.map((r) => r.region_id);
    });
    return c.json({ ids });
  });

  r.get("/videos", async (c) => {
    const lang = langOf(c);
    const region = c.req.query("region");
    if (region !== undefined && !UUID.test(region)) return c.json({ error: "invalid_region" }, 400);
    const q = c.req.query("q")?.trim().slice(0, 100) || null;
    // A lobe or area code without a hemisphere ("ba44", "frontal") matches it in both hemispheres.
    const code = c.req.query("code") ?? null;
    if (code !== null && !/^[a-z0-9_]{1,40}$/.test(code)) return c.json({ error: "invalid_code" }, 400);
    const all = c.req.query("all") === "1";
    const videos = await run(c, async (db) => {
      const like = q ? `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%` : null;
      const { rows } = await db.query<Row>(
        `${SUMMARY_SQL}
          WHERE (v.status = 'published' OR ($1 AND app.is_platform_admin() AND v.status <> 'deleted'))
            AND ($2::uuid IS NULL OR EXISTS (
                  SELECT 1 FROM app.video_region vr JOIN app.brain_region t ON t.id = vr.region_id, app.brain_region f
                   WHERE vr.video_id = v.id AND f.id = $2::uuid
                     -- a node and everything under it; a sub-lobe also matches its Brodmann areas, and an area its sub-lobe
                     AND (t.path = f.path OR t.path LIKE f.path || '.%' OR t.sublobe_id = f.id OR t.id = f.sublobe_id)))
            AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM app.video_i18n i WHERE i.video_id = v.id AND (i.title ILIKE $3 OR i.description ILIKE $3)))
            AND ($4::text IS NULL OR EXISTS (
                  SELECT 1 FROM app.video_region vr JOIN app.brain_region t ON t.id = vr.region_id
                   WHERE vr.video_id = v.id AND (t.code = $4 OR split_part(t.path, '.', 2) = $4)))
          ORDER BY v.created_at DESC`,
        [all, region ?? null, like, code],
      );
      const list = rows.map((row) => toSummary(row, lang)).sort((a, b) => a.title.localeCompare(b.title, lang));
      // The library manager sees which uploads have lost their file, so they can be uploaded again.
      if (all && (await isAdmin(db))) {
        await addAdminFacts(db, list);
        const keys = await db.query<{ id: string; storage_key: string }>(`SELECT v.id, f.storage_key FROM app.video v JOIN app.file_object f ON f.id = v.file_id`);
        for (const k of keys.rows) {
          const opened = await files.open(k.storage_key, { start: 0, end: 0 });
          if (opened) await opened.stream.cancel();
          else {
            const v = list.find((x) => x.id === k.id);
            if (v) v.file_missing = true;
          }
        }
      }
      return list;
    });
    return c.json({ videos });
  });

  r.get("/videos/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const video = await run(c, async (db) => {
      const v = await loadVideo(db, id, langOf(c));
      if (v && (await isAdmin(db))) await addAdminFacts(db, [v]);
      return v;
    });
    return video ? c.json({ video }) : notFound(c);
  });

  const getFile = async (c: Context<Env>) => {
    const id = c.req.param("id") ?? "";
    if (!UUID.test(id)) return notFound(c);
    // ?v=<version> names exact bytes (a session mid-way keeps getting the file it started with); no v = the current file.
    const vParam = c.req.query("v");
    const version = vParam === undefined ? null : /^[1-9]\d{0,8}$/.test(vParam) ? Number(vParam) : -1;
    if (version === -1) return notFound(c);
    type FileRow = { storage_key: string; mime: string; sha256: Buffer; bytes: string };
    // The file of the version asked for comes first, then the video's current file. The second is there for two
    // cases: an edit that bumped the version without a new upload, and a version whose file is no longer in storage
    // (a player that was handed the older address then gets the current file instead of nothing).
    const found = await run(c, async (db) => {
      const { rows } = await db.query<FileRow>(
        `SELECT f.storage_key, f.mime, f.sha256, f.bytes FROM app.video v JOIN app.file_object f
            ON (f.video_id = v.id AND f.video_version = $2::int) OR f.id = v.file_id
          WHERE v.id = $1 ORDER BY COALESCE(f.video_version = $2::int, false)::int DESC, (f.id = v.file_id)::int DESC`,
        [id, version],
      );
      return rows;
    });
    if (found.length === 0) return notFound(c);
    let file: FileRow | null = null;
    let stood_in = false;
    for (const row of found) {
      const there = await files.open(row.storage_key, { start: 0, end: 0 });
      if (!there) continue;
      await there.stream.cancel();
      file = row;
      stood_in = row !== found[0];
      break;
    }
    // The record is there but no file is (lost storage): say so, so it is not mistaken for "no such video".
    if (!file) return c.json({ error: "file_missing" }, 404);
    const size = Number(file.bytes);
    const range = parseRange(c.req.header("range"), size);
    const headers: Record<string, string> = {
      "accept-ranges": "bytes",
      "content-type": file.mime,
      etag: `"${file.sha256.toString("hex")}"`,
      // A versioned URL never changes its bytes, so it may be kept for good; the bare URL follows new uploads.
      // A stand-in for a lost version is not kept: the address may name other bytes later.
      "cache-control": version === null || stood_in ? "private, no-cache" : "private, max-age=31536000, immutable",
    };
    if (range === "invalid") return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
    const opened = await files.open(file.storage_key, range ?? undefined);
    // The record is there but the file is not (lost storage): say so, so it is not mistaken for "no such video".
    if (!opened) return c.json({ error: "file_missing" }, 404);
    if (!range) return new Response(opened.stream, { status: 200, headers: { ...headers, "content-length": String(size) } });
    return new Response(opened.stream, {
      status: 206,
      headers: { ...headers, "content-length": String(range.end - range.start + 1), "content-range": `bytes ${range.start}-${range.end}/${size}` },
    });
  };
  r.get("/videos/:id/file", getFile);

  // ---- Platform admins

  r.post("/admin/videos", async (c) => {
    const body = await parseBody(c, videoInput);
    if (!body.ok) return body.response;
    const input = body.data;
    const me = c.get("user").id;
    // An upload has no file yet when it is created: it can't be published until its file is in.
    if (input.source === "upload" && input.status === "published") return c.json({ error: "invalid", issues: [{ path: "status", code: "needs_file" }] }, 400);
    const video = await run(c, async (db) => {
      if (!(await isAdmin(db))) return null;
      const id = randomUUID();
      await db.query(
        `INSERT INTO app.video (id, source, youtube_id, duration_s, age_min, age_max, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, input.source, input.source === "youtube" ? youtubeId(input.youtube_url!) : null, input.duration_s ?? null, input.age_min, input.age_max, input.status, me],
      );
      await writeTexts(db, id, input);
      if (input.audience) await writeAudience(db, id, input.audience);
      return loadVideo(db, id, langOf(c));
    });
    return video ? c.json({ video }, 201) : c.json({ error: "forbidden" }, 403);
  });

  r.put("/admin/videos/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const body = await parseBody(c, videoInput);
    if (!body.ok) return body.response;
    const input = body.data;
    const told: { changed: Recorded | null } = { changed: null };
    const result = await run(c, async (db) => {
      if (!(await isAdmin(db))) return "forbidden" as const;
      const cur = await db.query<{ source: string; youtube_id: string | null }>(`SELECT source, youtube_id FROM app.video WHERE id = $1 AND status <> 'deleted' FOR UPDATE`, [id]);
      const old = cur.rows[0];
      if (!old) return "not_found" as const;
      const yt = input.source === "youtube" ? youtubeId(input.youtube_url!) : null;
      // A new version means devices must fetch the video again (project 2); only the media itself changes it.
      const media = old.source !== input.source || old.youtube_id !== yt;
      await db.query(
        `UPDATE app.video SET source = $2, youtube_id = $3, file_id = CASE WHEN $2 = 'upload' THEN file_id END, duration_s = COALESCE($4, duration_s),
                age_min = $5, age_max = $6, status = $7, version = version + $8 WHERE id = $1`,
        [id, input.source, yt, input.duration_s ?? null, input.age_min, input.age_max, input.status, media ? 1 : 0],
      );
      await writeTexts(db, id, input);
      if (input.audience) await writeAudience(db, id, input.audience);
      const after = await db.query<{ ok: boolean }>(`SELECT NOT (source = 'upload' AND status = 'published' AND file_id IS NULL) AS ok FROM app.video WHERE id = $1`, [id]);
      if (!after.rows[0]!.ok) throw new NeedsFile(); // rolls the whole edit back
      // The people whose running protocols play this video get a one-time message (ADR 0033).
      told.changed = await recipientsOf(db, (await db.query<{ id: string | null }>(`SELECT app.video_changed_notice($1, $2) AS id`, [id, titleOf(input)])).rows[0]?.id);
      return loadVideo(db, id, langOf(c));
    }).catch((err: unknown) => {
      if (err instanceof NeedsFile) return "needs_file" as const;
      throw err;
    });
    if (result === "needs_file") return c.json({ error: "invalid", issues: [{ path: "status", code: "needs_file" }] }, 400);
    if (result === "forbidden") return c.json({ error: "forbidden" }, 403);
    if (result === "not_found" || !result) return notFound(c);
    const emailed = told.changed && c.req.query("notify") === "1" ? await emailChange(pool, mailer, appUrl, "video_changed", titleOf(input), told.changed) : 0;
    return c.json({ video: result, change: told.changed ? { people: told.changed.recipients.length, emailed } : null });
  });

  // What changing or deleting this video would reach: counts only. Platform admin only.
  r.get("/admin/videos/:id/impact", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const impact = await run(c, async (db) => ((await isAdmin(db)) ? ((await db.query(`SELECT * FROM app.video_impact($1)`, [id])).rows[0] ?? null) : null));
    return impact ? c.json({ impact }) : c.json({ error: "forbidden" }, 403);
  });

  // For the editor's "who may use this video": every organisation with its clinics.
  r.get("/admin/video-audience-options", async (c) => {
    const out = await run(c, async (db) => {
      if (!(await isAdmin(db))) return null;
      return (
        await db.query(
          `SELECT o.id, o.name,
                  COALESCE((SELECT json_agg(json_build_object('id', c.id, 'name', c.name) ORDER BY lower(c.name))
                              FROM app.clinic c WHERE c.organization_id = o.id AND c.deleted_at IS NULL), '[]') AS clinics
             FROM app.organization o ORDER BY lower(o.name)`,
        )
      ).rows;
    });
    return out ? c.json({ organizations: out }) : c.json({ error: "forbidden" }, 403);
  });

  // Deactivate a video (it leaves the library; protocols that already use it keep playing it) or bring it back.
  r.post("/admin/videos/:id/status", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const body = (await c.req.json().catch(() => null)) as { status?: unknown } | null;
    const status = body?.status;
    if (status !== "published" && status !== "archived") return c.json({ error: "invalid" }, 400);
    const result = await run(c, async (db) => {
      if (!(await isAdmin(db))) return "forbidden" as const;
      const cur = (await db.query<{ source: string; has_file: boolean }>(`SELECT source, file_id IS NOT NULL AS has_file FROM app.video WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!cur) return "not_found" as const;
      // An upload with no file cannot be put in front of therapists.
      if (status === "published" && cur.source === "upload" && !cur.has_file) return "needs_file" as const;
      await db.query(`UPDATE app.video SET status = $2 WHERE id = $1`, [id, status]);
      await db.query(`SELECT app.record_audit('update', 'video', $1)`, [id]);
      return loadVideo(db, id, langOf(c));
    });
    if (result === "forbidden") return c.json({ error: "forbidden" }, 403);
    if (result === "needs_file") return c.json({ error: "needs_file" }, 409);
    if (result === "not_found" || !result) return notFound(c);
    return c.json({ video: result });
  });

  /** The upload may go ahead: the user is a platform admin and the video takes an uploaded file. */
  const uploadTarget = async (c: Context<Env>, id: string) => {
    if (!UUID.test(id)) return { fail: notFound(c) } as const;
    const check = await run(c, async (db) => {
      if (!(await isAdmin(db))) return "forbidden" as const;
      const { rows } = await db.query<{ source: string; version: number }>(`SELECT source, version FROM app.video WHERE id = $1`, [id]);
      if (!rows[0]) return "not_found" as const;
      if (rows[0].source !== "upload") return "not_upload" as const;
      return rows[0];
    });
    if (check === "forbidden") return { fail: c.json({ error: "forbidden" }, 403) } as const;
    if (check === "not_found") return { fail: notFound(c) } as const;
    if (check === "not_upload") return { fail: c.json({ error: "not_an_upload" }, 409) } as const;
    return { version: check.version } as const;
  };
  const fileKey = (id: string, version: number, mime: string) => `videos/${id}/${version}-${randomUUID().slice(0, 8)}.${mime === "video/webm" ? "webm" : "mp4"}`;

  /** Records a stored file as the video's next version; the previous one stays reachable at its own ?v= (a session may be playing it). */
  const saveVersion = (c: Context<Env>, id: string, key: string, stored: { bytes: number; sha256: Buffer }, mime: string) =>
    run(c, async (db) => {
      const next = await db.query<{ version: number }>(`UPDATE app.video SET version = version + 1 WHERE id = $1 RETURNING version`, [id]);
      const f = await db.query<{ id: string }>(
        `INSERT INTO app.file_object (storage_key, sha256, bytes, mime, created_by, video_id, video_version) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [key, stored.sha256, stored.bytes, mime, c.get("user").id, id, next.rows[0]!.version],
      );
      // A new file starts clean: whatever was being done to the old one no longer applies.
      await db.query(`UPDATE app.video SET file_id = $2, conversion = NULL WHERE id = $1`, [id, f.rows[0]!.id]);
      return loadVideo(db, id, langOf(c));
    });

  // The whole file in one request. Fine on a direct connection; behind a proxy that limits how long or how large one
  // request may be, the app sends the file in parts instead (below).
  // A video that was never used can be deleted for good, whatever its status: its record, its texts, regions and
  // audience, and its uploaded files. A video that is or was in use (in a template, a patient's protocol, or already
  // watched) cannot: clinical records point at it. Deactivate it instead.
  r.delete("/admin/videos/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    let result: "forbidden" | "not_found" | "in_use" | { keys: string[]; title: string; told: Recorded | null };
    try {
      result = await run(c, async (db) => {
        if (!(await isAdmin(db))) return "forbidden" as const;
        const cur = (await db.query<{ status: string }>(`SELECT status FROM app.video WHERE id = $1 AND status <> 'deleted' FOR UPDATE`, [id])).rows[0];
        if (!cur) return "not_found" as const;
        const keys = (await db.query<{ storage_key: string }>(`SELECT storage_key FROM app.file_object WHERE video_id = $1`, [id])).rows.map((r) => r.storage_key);
        const title = (await db.query<{ title: string }>(`SELECT title FROM app.video_i18n WHERE video_id = $1 ORDER BY (locale = 'en') DESC LIMIT 1`, [id])).rows[0]?.title ?? "";
        // Counted across every clinic, including ones this user cannot read.
        const used = (await db.query<{ n: number }>(`SELECT (u.templates + u.protocols + u.views) AS n FROM app.video_usage($1) u`, [id])).rows[0];
        if (!used) return "in_use" as const;
        if (used.n > 0) {
          // In use: its step leaves templates and running protocols, the people affected are told, and the video
          // stays as a 'deleted' record without a file, because past sessions point at it (ADR 0033).
          const notice = (await db.query<{ id: string | null }>(`SELECT app.video_remove($1, $2) AS id`, [id, title])).rows[0]?.id;
          await db.query(`SELECT app.record_audit('delete', 'video', $1)`, [id]);
          return { keys, title, told: await recipientsOf(db, notice) };
        }
        await db.query(`UPDATE app.video SET file_id = NULL WHERE id = $1`, [id]);
        await db.query(`DELETE FROM app.file_object WHERE video_id = $1`, [id]);
        await db.query(`DELETE FROM app.video WHERE id = $1`, [id]);
        await db.query(`SELECT app.record_audit('delete', 'video', $1)`, [id]);
        return { keys, title, told: null };
      });
    } catch (err) {
      // Used somewhere this user cannot see (another clinic's protocol): the database still refuses.
      if ((err as { code?: string }).code === "23503") return c.json({ error: "in_use" }, 409);
      throw err;
    }
    if (result === "forbidden") return c.json({ error: "forbidden" }, 403);
    if (result === "not_found") return notFound(c);
    if (result === "in_use") return c.json({ error: result }, 409);
    // The records are gone; the files follow. A file that cannot be removed now is only wasted space.
    for (const key of result.keys) await files.remove(key).catch(() => undefined);
    const emailed = result.told && c.req.query("notify") === "1" ? await emailChange(pool, mailer, appUrl, "video_removed", result.title, result.told) : 0;
    return c.json({ ok: true, change: result.told ? { people: result.told.recipients.length, emailed } : null });
  });

  r.put("/admin/videos/:id/file", async (c) => {
    const id = c.req.param("id");
    const target = await uploadTarget(c, id);
    if ("fail" in target) return target.fail;
    const mime = (c.req.header("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!(VIDEO_MIME as readonly string[]).includes(mime)) return c.json({ error: "unsupported_type" }, 415);
    const declared = Number(c.req.header("content-length") ?? "0");
    if (declared > VIDEO_MAX_BYTES) return c.json({ error: "file_too_large" }, 413);
    const body = c.req.raw.body;
    if (!body) return c.json({ error: "empty_file" }, 400);
    const key = fileKey(id, target.version + 1, mime);
    let stored: { bytes: number; sha256: Buffer };
    try {
      stored = await files.put(key, body, VIDEO_MAX_BYTES);
    } catch (err) {
      if (err instanceof FileTooLarge) return c.json({ error: "file_too_large" }, 413);
      throw err;
    }
    if (stored.bytes === 0) {
      await files.remove(key);
      return c.json({ error: "empty_file" }, 400);
    }
    return c.json({ video: await saveVersion(c, id, key, stored, mime) });
  });

  /** Marks the video's current file for conversion and starts it. False when this server cannot convert. */
  const startConversion = async (c: Context<Env>, id: string): Promise<boolean> => {
    if (!files.localPath || !(await ffmpegAvailable())) return false;
    const marked = await run(c, (db) => db.query(`UPDATE app.video SET conversion = 'pending', conversion_by = $2 WHERE id = $1 AND source = 'upload' AND file_id IS NOT NULL RETURNING id`, [id, c.get("user").id]));
    if (!marked.rows[0]) return false;
    void enqueueConversion(pool, files, id, c.get("user").id);
    return true;
  };

  // ---- Upload in parts.
  // The hosted app reaches this API through a proxy that drops a single long upload (a 70 MB video over five minutes
  // came back 502 after the last byte). So the app cuts the file into parts of a few megabytes, sends each as its own
  // short request (and can send one again if it fails), then asks for them to be put together.
  const partKey = (id: string, upload: string, index: number) => `uploads/videos/${id}/${upload}/${String(index).padStart(5, "0")}`;

  r.put("/admin/videos/:id/file/parts/:upload/:index", async (c) => {
    const id = c.req.param("id");
    const upload = c.req.param("upload");
    const index = Number(c.req.param("index"));
    const target = await uploadTarget(c, id);
    if ("fail" in target) return target.fail;
    if (!UUID.test(upload) || !Number.isInteger(index) || index < 0 || index >= VIDEO_MAX_PARTS) return c.json({ error: "invalid_part" }, 400);
    const body = c.req.raw.body;
    if (!body) return c.json({ error: "empty_file" }, 400);
    // A new upload starts: first clear away what unfinished ones left behind, so they cannot fill the disk.
    if (index === 0) await clearStaleParts(files);
    try {
      const stored = await files.put(partKey(id, upload, index), body, UPLOAD_PART_MAX_BYTES); // sending a part again replaces it
      return c.json({ ok: true, bytes: stored.bytes });
    } catch (err) {
      if (err instanceof FileTooLarge) return c.json({ error: "part_too_large" }, 413);
      if (err instanceof StorageFull) return c.json({ error: "storage_full" }, 507);
      throw err;
    }
  });

  // The upload was given up (it failed, or the person cancelled): its pieces are removed at once.
  r.delete("/admin/videos/:id/file/parts/:upload", async (c) => {
    const id = c.req.param("id");
    const upload = c.req.param("upload");
    const target = await uploadTarget(c, id);
    if ("fail" in target) return target.fail;
    if (!UUID.test(upload)) return c.json({ error: "invalid_part" }, 400);
    await files.removeUnder?.(`uploads/videos/${id}/${upload}`);
    return c.json({ ok: true });
  });

  r.post("/admin/videos/:id/file/complete", async (c) => {
    const id = c.req.param("id");
    const target = await uploadTarget(c, id);
    if ("fail" in target) return target.fail;
    const body = (await c.req.json().catch(() => null)) as { upload_id?: unknown; parts?: unknown; mime?: unknown; convert?: unknown } | null;
    const upload = typeof body?.upload_id === "string" ? body.upload_id : "";
    const parts = typeof body?.parts === "number" ? body.parts : 0;
    const mime = typeof body?.mime === "string" ? body.mime.split(";")[0]!.trim().toLowerCase() : "";
    if (!UUID.test(upload) || !Number.isInteger(parts) || parts < 1 || parts > VIDEO_MAX_PARTS) return c.json({ error: "invalid_part" }, 400);
    if (!(VIDEO_MIME as readonly string[]).includes(mime)) return c.json({ error: "unsupported_type" }, 415);

    const key = fileKey(id, target.version + 1, mime);
    let stored: { bytes: number; sha256: Buffer } | { missing: number };
    try {
      stored = await joinParts(files, Array.from({ length: parts }, (_, i) => partKey(id, upload, i)), key, VIDEO_MAX_BYTES);
    } catch (err) {
      if (err instanceof FileTooLarge) return c.json({ error: "file_too_large" }, 413);
      if (err instanceof StorageFull) return c.json({ error: "storage_full" }, 507);
      throw err;
    }
    if ("missing" in stored) return c.json({ error: "missing_part", part: stored.missing }, 409);
    if (stored.bytes === 0) {
      await files.remove(key);
      return c.json({ error: "empty_file" }, 400);
    }
    const video = await saveVersion(c, id, key, stored, mime);
    // The browser could not make this file smaller: the server does it, after answering (it takes minutes).
    const converting = body?.convert === true && (await startConversion(c, id));
    return c.json({ video: video && converting ? { ...video, conversion: "pending" as const } : video });
  });

  // Converts the file a video already has (one uploaded before the server could do this, or whose conversion failed).
  r.post("/admin/videos/:id/convert", async (c) => {
    const id = c.req.param("id");
    const target = await uploadTarget(c, id);
    if ("fail" in target) return target.fail;
    if (!(await startConversion(c, id))) return c.json({ error: files.localPath && (await ffmpegAvailable()) ? "needs_file" : "converter_unavailable" }, 409);
    return c.json({
      video: await run(c, async (db) => {
        const v = await loadVideo(db, id, langOf(c));
        if (v) await addAdminFacts(db, [v]);
        return v;
      }),
    });
  });

  return Object.assign(r, { getFile });
}
