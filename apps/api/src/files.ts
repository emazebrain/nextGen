/**
 * Where uploaded files live (ADR 0018). One interface, two homes: a folder on disk for development, tests and the
 * local (offline) version; S3 with SSE-KMS in the cloud cells (design doc §9) — added with production deployment.
 * Keys never contain patient data.
 */
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, rmdir, stat, statfs } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export class FileTooLarge extends Error {
  constructor() {
    super("file_too_large");
  }
}

/** The disk the files are kept on has no room left (or the storage quota is used up). */
export class StorageFull extends Error {
  constructor() {
    super("storage_full");
  }
}

export interface StoreUsage {
  /** Size of the disk the files are on, and what is free on it; null where the host does not say. */
  total_bytes: number | null;
  free_bytes: number | null;
  /** What the store itself holds: finished files, and pieces of uploads that were never finished. */
  files_bytes: number;
  parts_bytes: number;
  parts_count: number;
}

export interface FileStore {
  /** Streams body to key; rejects with FileTooLarge past maxBytes and leaves nothing behind. */
  put(key: string, body: ReadableStream<Uint8Array>, maxBytes: number): Promise<{ bytes: number; sha256: Buffer }>;
  /** The whole file, or the inclusive byte range; null when the key is unknown. */
  open(key: string, range?: { start: number; end: number }): Promise<{ stream: ReadableStream<Uint8Array>; size: number } | null>;
  remove(key: string): Promise<void>;
  /** Removes every file under the key prefix last written more than maxAgeMs ago; returns how many and how large. */
  removeOlderThan?(prefix: string, maxAgeMs: number): Promise<{ files: number; bytes: number }>;
  /** Removes everything under the key prefix. */
  removeUnder?(prefix: string): Promise<void>;
  /** Where the file is on this machine's disk, for a tool that has to read it as a file (video conversion). */
  localPath?(key: string): string;
  /**
   * Removes files nothing refers to: every file outside `skipPrefix` whose key is not in `keep` and that was last
   * written more than maxAgeMs ago (so a file still on its way in is left alone). Returns how many and how large.
   */
  removeUnreferenced?(keep: ReadonlySet<string>, skipPrefix: string, maxAgeMs: number): Promise<{ files: number; bytes: number }>;
  /** Room on the disk and what the store holds. `partsPrefix` is where unfinished uploads keep their pieces. */
  usage?(partsPrefix: string): Promise<StoreUsage>;
}

export function localFileStore(dir: string): FileStore {
  const root = resolve(dir);
  const pathOf = (key: string) => {
    const p = resolve(root, key);
    if (!p.startsWith(root + sep)) throw new Error("invalid_key"); // no escaping the folder
    return p;
  };
  return {
    async put(key, body, maxBytes) {
      const target = pathOf(key);
      await mkdir(dirname(target), { recursive: true });
      const tmp = join(dirname(target), `.upload-${randomUUID()}`);
      const hash = createHash("sha256");
      let bytes = 0;
      // One pipeline: backpressure, the size cap and every error (network, disk full) end in one rejection.
      const meter = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          bytes += chunk.length;
          if (bytes > maxBytes) return cb(new FileTooLarge());
          hash.update(chunk);
          cb(null, chunk);
        },
      });
      try {
        await pipeline(Readable.fromWeb(body as never), meter, createWriteStream(tmp));
        await rename(tmp, target);
        return { bytes, sha256: hash.digest() };
      } catch (err) {
        await rm(tmp, { force: true });
        const code = (err as { code?: string }).code;
        if (code === "ENOSPC" || code === "EDQUOT") throw new StorageFull();
        throw err;
      }
    },
    async removeOlderThan(prefix, maxAgeMs) {
      const before = Date.now() - maxAgeMs;
      const out = { files: 0, bytes: 0 };
      const walk = async (dir: string): Promise<boolean> => {
        const entries = await readdir(dir, { withFileTypes: true }).catch(() => null);
        if (!entries) return false;
        let empty = true;
        for (const e of entries) {
          const p = join(dir, e.name);
          if (e.isDirectory()) {
            if (await walk(p)) await rmdir(p).catch(() => undefined);
            else empty = false;
            continue;
          }
          const info = await stat(p).catch(() => null);
          if (info && info.mtimeMs < before) {
            await rm(p, { force: true });
            out.files++;
            out.bytes += info.size;
          } else empty = false;
        }
        return empty;
      };
      await walk(pathOf(prefix));
      return out;
    },
    localPath: (key) => pathOf(key),
    async removeUnreferenced(keep, skipPrefix, maxAgeMs) {
      const before = Date.now() - maxAgeMs;
      const skip = pathOf(skipPrefix);
      const out = { files: 0, bytes: 0 };
      const walk = async (dir: string): Promise<void> => {
        for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
          const p = join(dir, e.name);
          if (p === skip) continue;
          if (e.isDirectory()) {
            await walk(p);
            await rmdir(p).catch(() => undefined); // only goes when it is empty
            continue;
          }
          if (keep.has(p.slice(root.length + 1).split(sep).join("/"))) continue;
          const info = await stat(p).catch(() => null);
          if (!info || info.mtimeMs >= before) continue;
          await rm(p, { force: true });
          out.files++;
          out.bytes += info.size;
        }
      };
      await walk(root);
      return out;
    },
    async removeUnder(prefix) {
      await rm(pathOf(prefix), { recursive: true, force: true });
    },
    async usage(partsPrefix) {
      const size = async (dir: string): Promise<{ bytes: number; count: number }> => {
        const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
        const sum = { bytes: 0, count: 0 };
        for (const e of entries) {
          const p = join(dir, e.name);
          if (e.isDirectory()) {
            const inner = await size(p);
            sum.bytes += inner.bytes;
            sum.count += inner.count;
          } else {
            sum.bytes += (await stat(p).catch(() => null))?.size ?? 0;
            sum.count++;
          }
        }
        return sum;
      };
      const all = await size(root);
      const parts = await size(pathOf(partsPrefix));
      const disk = await statfs(root).catch(() => null);
      return {
        total_bytes: disk ? Number(disk.blocks) * Number(disk.bsize) : null,
        free_bytes: disk ? Number(disk.bavail) * Number(disk.bsize) : null,
        files_bytes: all.bytes - parts.bytes,
        parts_bytes: parts.bytes,
        parts_count: parts.count,
      };
    },
    async open(key, range) {
      const p = pathOf(key);
      const info = await stat(p).catch(() => null);
      if (!info?.isFile()) return null;
      const stream = createReadStream(p, range ? { start: range.start, end: range.end } : {});
      return { stream: Readable.toWeb(stream) as ReadableStream<Uint8Array>, size: info.size };
    },
    async remove(key) {
      await rm(pathOf(key), { force: true });
    },
  };
}

/**
 * Where uploaded files (videos, session music) are kept, and whether they outlive a deploy.
 *   FILE_STORE_DIR             an explicit folder — the operator's choice, taken as durable;
 *   RAILWAY_VOLUME_MOUNT_PATH  Railway sets this when a volume is attached to the service: files go to <mount>/files
 *                              and survive deploys with no further setup;
 *   otherwise                  .data/files on the container's own disk, which the host discards on every deploy.
 * In development and tests nothing is deployed, so the local folder counts as durable there.
 */
export function fileStorePlan(env: Record<string, string | undefined> = process.env): { dir: string; durable: boolean } {
  if (env.FILE_STORE_DIR) return { dir: env.FILE_STORE_DIR, durable: true };
  if (env.RAILWAY_VOLUME_MOUNT_PATH) return { dir: join(env.RAILWAY_VOLUME_MOUNT_PATH, "files"), durable: true };
  return { dir: ".data/files", durable: env.NODE_ENV !== "production" };
}

/**
 * Puts the parts of an upload together into one file, in order. Used when a file arrives as several short requests
 * (a single long upload does not survive the proxy in front of the hosted API). Every part must exist; each part is
 * removed as soon as it has been copied, and all of them afterwards whether or not the file was stored (so a join
 * that fails means uploading again). Returns { missing } when a part is missing.
 */
export async function joinParts(files: FileStore, partKeys: string[], key: string, maxBytes: number): Promise<{ bytes: number; sha256: Buffer } | { missing: number }> {
  for (let i = 0; i < partKeys.length; i++) {
    const part = await files.open(partKeys[i]!);
    if (!part) return { missing: i };
    await part.stream.cancel();
  }
  let at = 0;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  const whole = new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        if (!reader) {
          if (at >= partKeys.length) return controller.close();
          const part = await files.open(partKeys[at++]!);
          if (!part) return controller.error(new Error("missing_part"));
          reader = part.stream.getReader();
        }
        const { done, value } = await reader.read();
        if (done) {
          reader = null;
          // This part is in the file now: free its space at once, so joining a large upload needs room for the
          // file and one part, not for the file twice.
          await files.remove(partKeys[at - 1]!).catch(() => undefined);
          continue;
        }
        return controller.enqueue(value);
      }
    },
  });
  try {
    return await files.put(key, whole, maxBytes);
  } finally {
    for (const k of partKeys) await files.remove(k).catch(() => undefined);
  }
}

/** Where the pieces of unfinished uploads are kept, and how long a piece may sit there before it is cleared away. */
export const UPLOAD_PARTS_PREFIX = "uploads";
export const UPLOAD_PARTS_MAX_AGE_MS = 6 * 60 * 60 * 1000;

/**
 * Clears away the pieces of uploads that were never finished (the browser was closed, the connection dropped).
 * Without this they stay for good and fill the disk. Never throws.
 */
export async function clearStaleParts(files: FileStore): Promise<{ files: number; bytes: number }> {
  try {
    return (await files.removeOlderThan?.(UPLOAD_PARTS_PREFIX, UPLOAD_PARTS_MAX_AGE_MS)) ?? { files: 0, bytes: 0 };
  } catch {
    return { files: 0, bytes: 0 };
  }
}

/**
 * Clears away stored files that no record refers to any more: a file whose record was never written or has since
 * been deleted, and the temporary file of an upload the server was restarted in the middle of. `keys` are the files
 * that are still referred to. Never throws.
 */
export async function clearUnreferenced(files: FileStore, keys: Iterable<string>): Promise<{ files: number; bytes: number }> {
  try {
    return (await files.removeUnreferenced?.(new Set(keys), UPLOAD_PARTS_PREFIX, UPLOAD_PARTS_MAX_AGE_MS)) ?? { files: 0, bytes: 0 };
  } catch {
    return { files: 0, bytes: 0 };
  }
}

/** One part of a file sent in parts: small enough to pass any proxy in seconds. */
export const UPLOAD_PART_MAX_BYTES = 8 * 1024 * 1024;
