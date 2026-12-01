# 0030 — Uploaded videos are compressed in the browser, as MP4

Status: accepted (2026-12-01)

## Context

Uploading a large video failed on the hosted system, and large originals fill the server's disk and are slow for a
session to download. The system admin asked for uploads to be cut into parts, shown in a progress dialog, and
compressed "with something like WebM".

Uploading in parts already existed (ADR 0018 and the notes in `api/upload.ts`). What was missing: pieces of uploads
that never finished were kept for good, and joining a finished upload needed room for the file twice.

## Decision

- **Compression happens in the admin's browser, before upload** (`api/videoCompress.ts`, using Mediabunny over the
  browser's own WebCodecs encoder). The server is not asked to transcode: it is a small shared instance that also
  serves sessions, and a transcode there would compete with them for CPU and memory. Compressing first also makes
  the upload itself several times smaller.
- **The stored format is MP4: H.264 video, AAC sound**, at most 1280 × 720 (never enlarged), about 2.5 Mbit/s for a
  full picture, with the index at the front of the file so playback can start while it downloads. Not WebM: iPhones
  and iPads play WebM only from iOS 17.4, and families use older ones. H.264 plays everywhere and is as small at
  this quality.
- **It never blocks an upload.** When the browser cannot encode H.264 or AAC, when any track would be dropped, when
  the file is already about that small, or when the result is not at least 10 % smaller, the original is uploaded.
  The dialog says which happened.
- **Leftover pieces are cleared**: at start-up, every hour, when a new upload begins, and at once when an upload is
  cancelled or fails. Joining frees each piece as it is copied. A full disk answers `storage_full` (507), which the
  dialog explains, instead of an unexplained error.
- **The upload is shown in one dialog**: saving, making the file smaller, sending (megabytes and part numbers),
  putting it together, publishing; with Cancel, and the reason when something fails.

## Consequences

- How much is saved depends on the admin's browser. Chrome and Edge on Windows and macOS compress; where H.264 or
  AAC encoding is missing (some Linux browsers, older Safari) the original goes up unchanged.
- The compressed file replaces the original; the original is not kept on the server.
- Videos uploaded before this are not re-compressed. Uploading one again compresses it.
- Mediabunny is MPL-2.0 and is loaded only on the video upload screen.

## Amendment (2026-12-01): WebM when the browser cannot make an MP4

The first large upload on the hosted system was sent uncompressed: the system admin's browser has no H.264 (or AAC)
encoder, which depends on what the computer's system offers. Every browser with a video encoder can encode VP9 or VP8
with Opus, so:

- MP4 (H.264 + AAC) is still made wherever the browser can.
- Otherwise the video is made a **WebM (VP9, else VP8, with Opus)** at the same size and bitrate, and the dialog says
  so, with the cost: iPhones and iPads play WebM only from iOS 17.4.
- The original is sent only when the browser cannot read the file, has no encoder at all, or the result is no
  smaller. The dialog now tells these apart.

A 200 MB original is slow for every family; a WebM a fraction of the size fails only on old Apple devices. To serve
those too, upload from a browser that can encode H.264 (Chrome or Edge on Windows or macOS, Safari).

