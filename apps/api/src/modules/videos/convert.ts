/**
 * Making an uploaded video smaller on the server (ADR 0032).
 *
 * The browser does this itself when it can (ADR 0030). When it cannot — the picture is HEVC from a phone or camera,
 * say, which many browsers cannot even read — the original is uploaded as it is, and this turns it into an MP4 with
 * H.264 picture and AAC sound, at most 1280 × 720: the one format every device the families and clinics use plays.
 * The converted file becomes the video's next version and the original is removed.
 *
 * One video at a time, in this process, with ffmpeg. `video.conversion` is 'pending' while a video waits or is being
 * worked on, so the work is picked up again after a restart; 'failed' if ffmpeg could not do it (the original stays).
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import type pg from "pg";
import { VIDEO_MAX_BYTES } from "../../../../../packages/contracts/src/index.ts";
import { withUser } from "../../context.ts";
import type { FileStore } from "../../files.ts";

const run = (cmd: string, args: string[], timeoutMs: number): Promise<{ code: number | null; out: string; err: string }> =>
  new Promise((resolve) => {
    let out = "";
    let err = "";
    let child;
    try {
      child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    } catch {
      return resolve({ code: null, out, err: "spawn failed" });
    }
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    // ffmpeg talks a lot on stderr: keep the end, which is where it says what went wrong.
    child.stderr.on("data", (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
    child.on("error", () => { clearTimeout(timer); resolve({ code: null, out, err: err || "not available" }); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, out, err }); });
  });

/**
 * The ffmpeg program to run: FFMPEG_PATH if set, else one installed on the machine, else the one that comes with the
 * `ffmpeg-static` package (so the server image needs nothing added to it).
 */
let found: Promise<{ path: string; version: string } | null> | null = null;
function ffmpeg(): Promise<{ path: string; version: string } | null> {
  found ??= (async () => {
    const candidates = [process.env.FFMPEG_PATH, "ffmpeg"];
    try {
      const bundled = (await import("ffmpeg-static")).default as unknown as string | null;
      if (bundled) candidates.push(bundled);
    } catch {
      // not installed: only a system ffmpeg will do
    }
    for (const path of candidates) {
      if (!path) continue;
      const r = await run(path, ["-hide_banner", "-version"], 10_000);
      if (r.code === 0) return { path, version: /ffmpeg version (\S+)/.exec(r.out)?.[1] ?? "yes" };
    }
    return null;
  })();
  return found;
}
/** "7.1" when ffmpeg can be run here, null when it cannot. Asked once. */
export const ffmpegAvailable = (): Promise<string | null> => ffmpeg().then((f) => f?.version ?? null);

export interface Probe { video: string | null; audio: string | null; pixelFormat: string | null }

/** What ffmpeg says the file's first picture and sound streams are. Null when it finds no picture. */
export async function probeVideo(path: string): Promise<Probe | null> {
  const f = await ffmpeg();
  if (!f) return null;
  // With no output named, ffmpeg describes the input on stderr and exits with an error: that description is the answer.
  const r = await run(f.path, ["-hide_banner", "-nostdin", "-i", path], 30_000);
  const video = /Stream #\d+:\d+[^\n]*: Video: (\w+)[^\n]*/.exec(r.err);
  if (!video) return null;
  const audio = /Stream #\d+:\d+[^\n]*: Audio: (\w+)/.exec(r.err);
  return { video: video[1] ?? null, audio: audio?.[1] ?? null, pixelFormat: /, ((?:yuv|yuvj|yuva|gbr|nv|rgb|bgr|gray)\w*)/.exec(video[0])?.[1] ?? null };
}

/** True when the file already is what a conversion would produce in kind: H.264 picture (8-bit 4:2:0) and AAC or no sound. */
export const playsEverywhere = (p: Probe): boolean => p.video === "h264" && (p.pixelFormat === null || p.pixelFormat === "yuv420p" || p.pixelFormat === "yuvj420p") && (p.audio === null || p.audio === "aac");

/** At most 1280 on the long side and 720 on the short (the browser's own limits, ADR 0030), never enlarged, even numbers. */
const SCALE = "scale='if(gt(iw,ih),min(1280,iw),min(720,iw))':'if(gt(iw,ih),min(720,ih),min(1280,ih))':force_original_aspect_ratio=decrease:force_divisible_by=2";

export const ffmpegArgs = (from: string, to: string): string[] => [
  "-y", "-nostdin", "-hide_banner", "-loglevel", "error",
  "-i", from,
  "-map", "0:v:0", "-map", "0:a:0?",
  "-vf", SCALE,
  "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-maxrate", "2500k", "-bufsize", "5000k", "-pix_fmt", "yuv420p",
  "-c:a", "aac", "-b:a", "128k", "-ac", "2",
  // The index at the front, so a session can start playing while the file downloads; no camera data carried over.
  "-movflags", "+faststart", "-map_metadata", "-1",
  "-threads", "2",
  "-f", "mp4", to,
];

const TWO_HOURS = 2 * 60 * 60_000;

/** Converts one video if it is still waiting. Resolves to what happened; never throws. */
export async function convertVideo(pool: pg.Pool, files: FileStore, videoId: string, askedBy?: string): Promise<"done" | "kept" | "failed" | "skipped"> {
  const asUser = <T>(userId: string, fn: (db: pg.PoolClient) => Promise<T>) => withUser(pool, userId, randomUUID(), fn);
  // As the person who asked when that is known; after a restart, with the pool's own role (the server's bookkeeping).
  const WAITING = `SELECT v.file_id, f.storage_key AS key, v.version, v.conversion_by AS by, f.bytes
         FROM app.video v JOIN app.file_object f ON f.id = v.file_id
        WHERE v.id = $1 AND v.conversion = 'pending' AND v.source = 'upload'`;
  type Waiting = { file_id: string; key: string; version: number; by: string | null; bytes: string };
  const cur = (askedBy ? await asUser(askedBy, (db) => db.query<Waiting>(WAITING, [videoId])) : await pool.query<Waiting>(WAITING, [videoId])).rows[0];
  if (!cur || !cur.by) return "skipped";
  const by = cur.by;
  const settle = (to: "failed" | null) =>
    asUser(by, (db) => db.query(`UPDATE app.video SET conversion = $3 WHERE id = $1 AND file_id = $2 AND conversion = 'pending'`, [videoId, cur.file_id, to])).catch(() => undefined);

  const from = files.localPath?.(cur.key);
  const tool = await ffmpeg();
  if (!from || !tool) {
    await settle("failed");
    return "failed";
  }
  const tmp = join(dirname(from), `.convert-${randomUUID()}.mp4`);
  let newKey: string | null = null;
  try {
    const probe = await probeVideo(from);
    if (!probe) throw new Error("the file could not be read");
    const made = await run(tool.path, ffmpegArgs(from, tmp), TWO_HOURS);
    if (made.code !== 0) throw new Error(`ffmpeg: ${made.err.trim().split("\n").pop() ?? made.code}`);
    const size = (await stat(tmp)).size;
    // Already a format every device plays, and no smaller for the work: keep what was uploaded.
    if (size === 0 || (playsEverywhere(probe) && size >= Number(cur.bytes) * 0.9)) {
      console.log(`[videos] conversion kept the upload: ${probe.video}/${probe.audio ?? "no sound"}, ${cur.bytes} -> ${size} bytes`);
      await settle(null);
      return "kept";
    }
    newKey = `videos/${videoId}/${cur.version + 1}-${randomUUID().slice(0, 8)}.mp4`;
    const stored = await files.put(newKey, Readable.toWeb(createReadStream(tmp)) as ReadableStream<Uint8Array>, VIDEO_MAX_BYTES);
    const swapped = await asUser(by, async (db) => {
      // Only if the video still has the file this started from: a file replaced meanwhile wins.
      const next = await db.query<{ version: number }>(`UPDATE app.video SET version = version + 1, conversion = NULL WHERE id = $1 AND file_id = $2 AND conversion = 'pending' RETURNING version`, [videoId, cur.file_id]);
      if (!next.rows[0]) return false;
      const f = await db.query<{ id: string }>(
        `INSERT INTO app.file_object (storage_key, sha256, bytes, mime, created_by, video_id, video_version) VALUES ($1,$2,$3,'video/mp4',$4,$5,$6) RETURNING id`,
        [newKey, stored.sha256, stored.bytes, by, videoId, next.rows[0].version],
      );
      await db.query(`UPDATE app.video SET file_id = $2 WHERE id = $1`, [videoId, f.rows[0]!.id]);
      // The original goes: it is the large file nobody should be sent any more.
      await db.query(`DELETE FROM app.file_object WHERE id = $1`, [cur.file_id]);
      return true;
    });
    if (!swapped) {
      await files.remove(newKey);
      return "skipped";
    }
    await files.remove(cur.key).catch(() => undefined);
    return "done";
  } catch (err) {
    console.error(`[videos] conversion failed: ${(err as Error).message.slice(0, 300)}`);
    if (newKey) await files.remove(newKey).catch(() => undefined);
    await settle("failed");
    return "failed";
  } finally {
    await rm(tmp, { force: true }).catch(() => undefined);
  }
}

// One at a time: a conversion uses the processor fully for minutes.
let line: Promise<unknown> = Promise.resolve();
export function enqueueConversion(pool: pg.Pool, files: FileStore, videoId: string, askedBy?: string): Promise<"done" | "kept" | "failed" | "skipped"> {
  const job = line.then(() => convertVideo(pool, files, videoId, askedBy)).catch(() => "failed" as const);
  line = job;
  return job;
}

/** After a restart: carries on with the videos that were waiting. */
export async function resumeConversions(pool: pg.Pool, files: FileStore): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(`SELECT id FROM app.video WHERE conversion = 'pending' ORDER BY updated_at`).catch(() => ({ rows: [] }));
  for (const r of rows) void enqueueConversion(pool, files, r.id);
  return rows.length;
}
