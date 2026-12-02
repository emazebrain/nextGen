# 0032 — The server converts a video when the browser could not

Status: accepted (2026-12-02)

## Context

ADR 0030 makes an uploaded video smaller in the browser. On the hosted system the first camera recording went up
untouched at 209 MB: its picture was HEVC (H.265) from a DJI camera, which the system admin's browser cannot even
read, so there was nothing for it to compress. Worse than the size, HEVC does not play in many browsers, so some
children could not have watched it. The owner's instruction: if it cannot be resized on the client, upload it and
resize it on the server.

## Decision

- The browser still goes first (ADR 0030). When it cannot make the file smaller — it cannot read the file, has no
  fitting encoder, or the attempt broke — the original is uploaded as before and the upload asks the server to
  convert it.
- The server converts with **ffmpeg** to the one format every device plays: MP4, H.264 picture (8-bit 4:2:0), AAC
  sound, at most 1280 on the long side and 720 on the short, index at the front. Camera data is not carried over.
- The upload request answers at once; conversion runs afterwards, **one video at a time, in the API process**.
  `video.conversion` is `pending` meanwhile (migration 0061), so the list can say so and the work is picked up again
  after a restart; `failed` if ffmpeg could not do it, in which case the uploaded file stays in use.
- The converted file becomes the video's **next version** and the **original is removed** (record and file): it is
  the large file, in a format some devices cannot play, that nobody should be sent again.
- If the upload already is H.264 + AAC and converting saves less than a tenth, the upload is kept as it is.
- The system admin can also ask for the conversion of a file a video already has ("Make it smaller on the server").
- The work is recorded under the user who asked (row-level security and the audit trail see that user).

## Alternatives considered

- *Ask people to record in H.264.* No code, but it depends on every camera's settings being remembered.
- *A separate worker service or a hosted transcoding API.* More robust under load, but another service to run and
  pay for; the library takes a handful of uploads a week.
- *Keep the original as an earlier version.* That is how replaced files are treated, but here it would keep the
  very file the conversion exists to get rid of.

## Consequences

- A conversion uses the API's processor for minutes; while one runs, requests may be slower. If that hurts, the
  job moves to its own service without changing the data model.
- Until a conversion finishes, the video's file is the original: a published video in HEVC is unplayable on some
  devices for those minutes.
- 10-bit and HDR camera footage is brought down to ordinary 8-bit; colours may look flatter than on the camera.
- ffmpeg comes with the API as the `ffmpeg-static` package (a static build, downloaded when dependencies are
  installed), so it does not depend on how the host builds the server image; a system ffmpeg or `FFMPEG_PATH` is
  used first when there is one. `/health/storage` reports whether it can be run.
