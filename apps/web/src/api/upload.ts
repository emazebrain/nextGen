/**
 * Uploading a file in parts. One long request does not survive the proxy in front of the hosted API (a 70 MB video
 * came back 502 after the last byte), so a file is cut into parts of a few megabytes, each sent as its own short
 * request — and sent again if it fails — before the server is asked to put them together.
 */
import { useQuery } from "@tanstack/react-query";
import { ApiError, apiGet } from "./http.ts";

/** At a slow 200 KB/s a part still takes only about 20 seconds. */
export const UPLOAD_PART_BYTES = 4 * 1024 * 1024;

export interface PartProgress {
  sentBytes: number;
  totalBytes: number;
  /** The part being sent now, from 1. */
  part: number;
  parts: number;
}

/**
 * Sends every part of `file` to `partUrl(index)`; resolves with the number of parts. `onProgress` gets 0–1 and where
 * the upload stands. `signal` stops it: the part being sent is dropped and the promise rejects with code "aborted".
 */
export async function sendInParts(file: Blob, partUrl: (index: number) => string, onProgress: (fraction: number, at: PartProgress) => void, signal?: AbortSignal): Promise<number> {
  const parts = Math.max(1, Math.ceil(file.size / UPLOAD_PART_BYTES));
  let sent = 0;
  for (let i = 0; i < parts; i++) {
    const blob = file.slice(i * UPLOAD_PART_BYTES, (i + 1) * UPLOAD_PART_BYTES);
    for (let attempt = 1; ; attempt++) {
      if (signal?.aborted) throw new ApiError(0, "aborted");
      try {
        await sendPart(partUrl(i), blob, (loaded) => onProgress((sent + loaded) / Math.max(1, file.size), { sentBytes: sent + loaded, totalBytes: file.size, part: i + 1, parts }), signal);
        break;
      } catch (err) {
        // A refusal (not allowed, too large) or a full disk will not change on a second try; a dropped connection or
        // a busy gateway may.
        const status = err instanceof ApiError ? err.status : 0;
        const code = err instanceof ApiError ? err.code : "";
        if (attempt >= 4 || code === "aborted" || status === 507 || (status >= 400 && status < 500)) throw err;
        await new Promise((r) => setTimeout(r, attempt * 1500));
      }
    }
    sent += blob.size;
  }
  return parts;
}

function sendPart(url: string, blob: Blob, onLoaded: (bytes: number) => void, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const stop = () => xhr.abort();
    signal?.addEventListener("abort", stop, { once: true });
    xhr.onloadend = () => signal?.removeEventListener("abort", stop);
    xhr.onabort = () => reject(new ApiError(0, "aborted"));
    xhr.open("PUT", url);
    xhr.withCredentials = true;
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.setRequestHeader("accept", "application/json");
    xhr.upload.onprogress = (e) => e.lengthComputable && onLoaded(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let code = "unknown";
      try {
        code = JSON.parse(xhr.responseText)?.error ?? code;
      } catch {
        /* a gateway's own error page */
      }
      reject(new ApiError(xhr.status, code));
    };
    xhr.onerror = () => reject(new ApiError(0, "network"));
    xhr.send(blob);
  });
}

export interface StorageCheck {
  durable: boolean;
  /** Room on the server's disk; null where the host does not say. */
  storage: { total_bytes: number | null; free_bytes: number | null; files_bytes: number; parts_bytes: number; parts_count: number } | null;
  /** The kind of the last unexpected failures since the server started (no message text). */
  recent_errors?: Array<{ at: string; route: string; method: string; name: string; code: string | null }>;
}
/** For the platform admin: how much room the server has for uploads. */
export const useStorageCheck = (enabled: boolean) =>
  useQuery({ queryKey: ["files-check"], queryFn: ({ signal }) => apiGet<StorageCheck>("/v1/files/check", { signal }), enabled, staleTime: 60_000 });

/** Whether the server keeps uploaded files for good. While it does not, the upload screens say so. */
export const useFilesStatus = () => useQuery({ queryKey: ["files-status"], queryFn: ({ signal }) => apiGet<{ durable: boolean }>("/v1/files/status", { signal }), staleTime: 5 * 60_000 });
