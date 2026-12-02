/** A video the browser could not make smaller is converted on the server (ADR 0032). Needs ffmpeg on this machine. */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_URL, platformAdmin, setupApi, type Api, type TestEnv } from "./support.ts";
import { ffmpegArgs, playsEverywhere, probeVideo } from "../src/modules/videos/convert.ts";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

describe.skipIf(!ADMIN_URL || !hasFfmpeg)("video conversion on the server", () => {
  let env: TestEnv;
  let admin: Api;
  let source: Uint8Array<ArrayBuffer>;
  const dir = mkdtempSync(join(tmpdir(), "emb-convert-"));

  beforeAll(async () => {
    env = await setupApi();
    admin = (await platformAdmin(env)).api;
    // Two seconds of a wide test picture with a tone, as VP8 + Vorbis in a WebM: not what every device plays.
    const path = join(dir, "source.webm");
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=1920x1080:rate=25:duration=2", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:v", "libvpx", "-b:v", "4M", "-c:a", "libvorbis", path]);
    source = new Uint8Array(readFileSync(path));
  });
  afterAll(async () => env?.close());

  const make = async () => {
    const made = await admin("/v1/admin/videos", { method: "POST", body: { source: "upload", titles: { en: "From a camera" }, region_ids: [], age_min: null, age_max: null, status: "draft" } });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return made.body.video.id as string;
  };
  const upload = async (id: string, convert: boolean) => {
    const up = randomUUID();
    expect((await admin.raw(`/v1/admin/videos/${id}/file/parts/${up}/0`, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: source })).status).toBe(200);
    return admin(`/v1/admin/videos/${id}/file/complete`, { method: "POST", body: { upload_id: up, parts: 1, mime: "video/webm", ...(convert ? { convert: true } : {}) } });
  };
  const settled = async (id: string) => {
    for (let i = 0; i < 100; i++) {
      const v = (await admin(`/v1/videos/${id}`)).body.video;
      if (v.conversion !== "pending") return v;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("still converting");
  };

  it("turns the upload into a small MP4 every device plays, as the next version, and drops the original", async () => {
    const id = await make();
    const done = await upload(id, true);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.video).toMatchObject({ version: 2, conversion: "pending" });

    const v = await settled(id);
    expect(v.conversion).toBeUndefined();
    expect(v.version).toBe(3);
    const file = await admin.raw(`/v1/videos/${id}/file?v=3`);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("video/mp4");
    const out = join(dir, "out.mp4");
    const bytes = new Uint8Array(await file.arrayBuffer());
    (await import("node:fs")).writeFileSync(out, bytes);
    const probe = (await probeVideo(out))!;
    expect(probe).toMatchObject({ video: "h264", audio: "aac", pixelFormat: "yuv420p" });
    expect(execFileSync("ffmpeg", ["-hide_banner", "-i", out, "-f", "null", "-frames:v", "1", "-"], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" }) + spawnSync("ffmpeg", ["-hide_banner", "-i", out]).stderr.toString()).toContain("1280x720");
    expect(playsEverywhere(probe)).toBe(true);
    expect(bytes.byteLength).toBeLessThan(source.byteLength);
    // The original is gone: its record, and its place in what the video takes on the server.
    const files = await env.db.query(`SELECT mime FROM app.file_object WHERE video_id = $1`, [id]);
    expect(files.rows).toEqual([{ mime: "video/mp4" }]);
  }, 60_000);

  it("leaves an upload alone unless it is asked to convert, and converts an existing file on request", async () => {
    const id = await make();
    const done = await upload(id, false);
    expect(done.body.video.conversion).toBeUndefined();
    const asked = await admin(`/v1/admin/videos/${id}/convert`, { method: "POST" });
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    expect(asked.body.video.conversion).toBe("pending");
    const v = await settled(id);
    expect(v).toMatchObject({ version: 3 });
    expect(v.conversion).toBeUndefined();
  }, 60_000);

  it("says so when a file cannot be converted, and keeps what was uploaded", async () => {
    const id = await make();
    const up = randomUUID();
    await admin.raw(`/v1/admin/videos/${id}/file/parts/${up}/0`, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: new Uint8Array(5000).fill(7) });
    const done = await admin(`/v1/admin/videos/${id}/file/complete`, { method: "POST", body: { upload_id: up, parts: 1, mime: "video/mp4", convert: true } });
    expect(done.status).toBe(200);
    const v = await settled(id);
    expect(v).toMatchObject({ version: 2, conversion: "failed", has_file: true });
    expect((await admin.raw(`/v1/videos/${id}/file?v=2`)).status).toBe(200);
  }, 60_000);

  it("keeps a portrait video portrait", () => {
    expect(ffmpegArgs("a", "b").join(" ")).toContain("if(gt(iw,ih),min(1280,iw),min(720,iw))");
  });
});
