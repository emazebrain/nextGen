# 0031 — A video can be limited to chosen organisations and clinics, deactivated, or deleted when unused

Status: accepted (2026-12-01)

## Context

The video library was all-or-nothing: every published video was offered to every clinic, and only a draft could be
removed. The system admin asked for three things: take a video out of the library, delete one for good, and offer a
video to chosen organisations or clinics only.

## Decision

- **Audience.** `app.video_audience` holds one row per organisation or clinic a video is offered to. **No rows means
  everyone**, so existing videos are unchanged. Naming an organisation covers all its clinics, including ones added
  later. `app.video_open_to_me()` (SECURITY DEFINER) answers the question for the read policy, so the policy never
  reads another row-level-secured table (invariant 2).
- **Limiting a video never takes it away from a child who already has it.** The read policy still lets a video be
  read by anyone whose protocol or template already uses it (`app.video_in_use_by_me`). A changed audience only
  changes who finds the video in the library from then on.
- **Deactivate** is the status `archived`, shown as "Inactive". The video leaves the library; protocols that already
  use it keep playing it; it can be activated again. A video without a file cannot be activated.
- **Delete is for good and only when nothing points at the video**: no patient protocol, no template, and no
  recorded viewing (`app.video_usage`). Otherwise the API answers `409 in_use` and the screen offers Deactivate
  instead. Session records are append-only clinical records (invariant 4); deleting a video they refer to would
  either break them or need them rewritten.
- **Only the system admin** changes status, audience or deletes. Usage counts and the audience are sent to the
  system admin only; clinic staff never learn which other clinics a video is offered to.

## Alternatives considered

- *Soft delete only.* Simpler, but an upload made by mistake would stay on the server's disk for good, and disk
  space is the scarce thing on the hosted system (ADR 0030).
- *Delete everywhere, detaching the video from protocols.* Changes a child's protocol without the therapist's
  knowledge and rewrites history. Rejected.
- *An "exclude these clinics" list.* Two lists that can contradict each other; an allow-list with "empty = everyone"
  covers the request.

## Consequences

- A video that has been watched even once can never be deleted, only deactivated. That is intended.
- Audience is not a licensing control inside a protocol: a therapist who moves clinics keeps what their existing
  protocols use.
