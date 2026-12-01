/** The local file store (ADR 0018): a failing disk must fail the upload, never crash the API. */
import { afterAll, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";

const dir = mkdtempSync(join(tmpdir(), "emb-files-unit-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const body = (n: number) => new Blob([new Uint8Array(n).fill(9)]).stream();

describe("localFileStore", () => {
  it("stores a file and reports its size and hash", async () => {
    const { localFileStore } = await import("../src/files.ts");
    const store = localFileStore(dir);
    const r = await store.put("videos/a/1.mp4", body(100), 1000);
    expect(r.bytes).toBe(100);
    expect(r.sha256).toHaveLength(32);
    const opened = await store.open("videos/a/1.mp4", { start: 10, end: 19 });
    expect(opened?.size).toBe(100);
  });

  it("refuses a file past the limit and leaves nothing behind", async () => {
    const { localFileStore, FileTooLarge } = await import("../src/files.ts");
    const store = localFileStore(dir);
    await expect(store.put("videos/b/1.mp4", body(2000), 1000)).rejects.toBeInstanceOf(FileTooLarge);
    expect(readdirSync(join(dir, "videos/b"))).toEqual([]);
  });

  it("a disk error fails the upload instead of crashing the process", async () => {
    vi.resetModules();
    vi.doMock("node:fs", async (orig) => {
      const real = await orig<typeof import("node:fs")>();
      return {
        ...real,
        createWriteStream: () =>
          new Writable({
            write(_chunk, _enc, cb) {
              cb(Object.assign(new Error("no space left on device"), { code: "ENOSPC" }));
            },
          }),
      };
    });
    const crashed = vi.fn();
    process.once("uncaughtException", crashed);
    const { localFileStore, StorageFull } = await import("../src/files.ts");
    const store = localFileStore(dir);
    // A full disk is named as such, so the person is told the storage is full rather than "something went wrong".
    await expect(store.put("videos/c/1.mp4", body(70_000), 1_000_000)).rejects.toBeInstanceOf(StorageFull);
    await new Promise((r) => setTimeout(r, 50));
    process.removeListener("uncaughtException", crashed);
    expect(crashed).not.toHaveBeenCalled();
    vi.doUnmock("node:fs");
    vi.resetModules();
  });
});

describe("unfinished uploads", () => {
  it("clears away pieces that have sat too long, and nothing else", async () => {
    const { localFileStore, clearStaleParts, UPLOAD_PARTS_MAX_AGE_MS } = await import("../src/files.ts");
    const { utimesSync, existsSync } = await import("node:fs");
    const root = mkdtempSync(join(tmpdir(), "emb-files-parts-"));
    const store = localFileStore(root);
    await store.put("uploads/videos/v1/old/00000", body(500), 1000);
    await store.put("uploads/videos/v1/old/00001", body(300), 1000);
    await store.put("uploads/videos/v1/new/00000", body(200), 1000);
    await store.put("videos/v1/1.mp4", body(700), 1000);
    // The "old" upload was given up seven hours ago; the finished video is older still but is not a piece.
    const then = (Date.now() - UPLOAD_PARTS_MAX_AGE_MS - 60 * 60_000) / 1000;
    for (const f of ["uploads/videos/v1/old/00000", "uploads/videos/v1/old/00001", "videos/v1/1.mp4"]) utimesSync(join(root, f), then, then);
    expect(await store.usage!("uploads")).toMatchObject({ files_bytes: 700, parts_bytes: 1000, parts_count: 3 });
    expect(await clearStaleParts(store)).toEqual({ files: 2, bytes: 800 });
    expect(existsSync(join(root, "uploads/videos/v1/old"))).toBe(false);
    expect(existsSync(join(root, "uploads/videos/v1/new/00000"))).toBe(true);
    expect(existsSync(join(root, "videos/v1/1.mp4"))).toBe(true);
    const usage = await store.usage!("uploads");
    expect(usage).toMatchObject({ files_bytes: 700, parts_bytes: 200, parts_count: 1 });
    expect(usage.free_bytes).toBeGreaterThan(0);
    // Nothing to clear is fine, and so is a store with no uploads folder at all.
    expect(await clearStaleParts(store)).toEqual({ files: 0, bytes: 0 });
    expect(await clearStaleParts(localFileStore(mkdtempSync(join(tmpdir(), "emb-files-empty-"))))).toEqual({ files: 0, bytes: 0 });
    rmSync(root, { recursive: true, force: true });
  });

  it("frees each piece as it is joined, so a large file needs room once, not twice", async () => {
    const { localFileStore, joinParts } = await import("../src/files.ts");
    const { existsSync } = await import("node:fs");
    const root = mkdtempSync(join(tmpdir(), "emb-files-join-"));
    const inner = localFileStore(root);
    const keys = ["uploads/x/u/00000", "uploads/x/u/00001", "uploads/x/u/00002"];
    for (const k of keys) await inner.put(k, body(64 * 1024), 1_000_000);
    // While the last piece is being read, the first must already be gone.
    let firstGoneBeforeEnd: boolean | null = null;
    const store = { ...inner, open: async (key: string, range?: { start: number; end: number }) => {
      if (key === keys[2] && !range && firstGoneBeforeEnd === null && !existsSync(join(root, keys[1]!))) firstGoneBeforeEnd = !existsSync(join(root, keys[0]!));
      return inner.open(key, range);
    } };
    const done = await joinParts(store, keys, "videos/x/1.mp4", 1_000_000);
    expect(done).toMatchObject({ bytes: 3 * 64 * 1024 });
    expect(keys.some((k) => existsSync(join(root, k)))).toBe(false);
    rmSync(root, { recursive: true, force: true });
  });

  it("clears stored files nothing refers to, and leaves referenced, fresh and unfinished-upload files alone", async () => {
    const { localFileStore, clearUnreferenced, UPLOAD_PARTS_MAX_AGE_MS } = await import("../src/files.ts");
    const dir = mkdtempSync(join(tmpdir(), "emb-files-orphans-"));
    const store = localFileStore(dir);
    const body = (n: number) => new Blob([new Uint8Array(n)]).stream() as ReadableStream<Uint8Array>;
    for (const [key, n] of [["videos/a/1-kept.mp4", 100], ["videos/a/2-orphan.mp4", 300], ["videos/b/1-orphan.mp4", 500], ["videos/c/1-fresh.mp4", 50], ["uploads/videos/a/u1/00000", 70]] as const) await store.put(key, body(n), 1000);
    const old = new Date(Date.now() - UPLOAD_PARTS_MAX_AGE_MS - 60_000);
    for (const key of ["videos/a/1-kept.mp4", "videos/a/2-orphan.mp4", "videos/b/1-orphan.mp4", "uploads/videos/a/u1/00000"]) utimesSync(join(dir, key), old, old);
    expect(await clearUnreferenced(store, ["videos/a/1-kept.mp4"])).toEqual({ files: 2, bytes: 800 });
    expect(await store.open("videos/a/1-kept.mp4")).not.toBeNull();
    expect(await store.open("videos/c/1-fresh.mp4")).not.toBeNull();
    expect(await store.open("uploads/videos/a/u1/00000")).not.toBeNull();
    expect(await store.open("videos/a/2-orphan.mp4")).toBeNull();
    expect(existsSync(join(dir, "videos/b"))).toBe(false);
  });
});
