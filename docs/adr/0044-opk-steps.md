# 0044 — OPK: a protocol step drawn live from a region table, at the patient's speed

Status: accepted (2026-12-22)

## Context

The product owner asked for OPK activities: full-screen moving patterns or objects, as a step of a session like a
video, for each of the twelve brain regions on each side, with an OPK library and a way for everyone who builds
protocols to add them. They supplied a table of 24 rows (background colour and type, how many objects fit across the
screen, direction) and decided, in the design of 2026-12-15 and its revision of 2026-12-22: the protocol builder
chooses one object type per step from thumbnails that follow the side; the speed (1–10 Hz, or off; since ADR 0071 0.5–4 Hz in half steps) and a fixation
object are settings of the patient; a speed above 3 Hz needs a recorded confirmation; a patient "difficulty level"
(Resilience) is where the games of their protocols start; the seconds shown in clinic sessions are billed like video
watch time.

## Decision

- **Drawn live, not video files.** A canvas renderer (`apps/web/src/session/opk`) draws each frame as a pure
  function of time. The maths is in the pure package `@emb/opk`: spacing = the screen along the direction ÷ N,
  speed = spacing × Hz, so one object crosses the centre each 1/Hz seconds on any screen. Directions of a row play
  in turn in equal parts of the step. Turning patterns turn clockwise on a cold row, counter-clockwise on a warm one.
- **The table lives in code** (`OPK_SETTINGS` in `@emb/opk`), checked row by row against the product owner's CSV in
  a test. It does not replace or touch the games' region settings in the database.
- **A step** is a `template_step` / `assignment_step` with `step_type = 'opk'`: side (`hemisphere`), region
  (`region_id`, one of the twelve sub-lobes on that side), `duration_s` 15–180, `monochrome` (default on), and in
  `game_params` the object type (`opk.object`: `pattern:<name>`, `pictures:<category>` `shape:disc`, a dotted line, or
  `shape:dots`, a dotted screen) and the
  background type where the row allows both (`opk.bg_type`). The API refuses an object that does not belong to the
  step's side; picture categories follow "game objects selection by hemisphere" (a web test keeps the two lists equal).
- **Objects move in one line, patterns fill the screen.** Every picture type of both sides, and the dotted line, move
  in one line through the centre of the screen, in whatever direction the region has; N of them fit on that line from
  edge to edge (product owner, 2026-12-23).
  The dotted screen is the one object type that also fills it, by request.
- **The patient decides speed and fixation.** `patient.opk_speed_hz` (NULL = off), `opk_speed_confirmed_by/at`,
  `opk_fixation`, `difficulty_level`. Above 3 Hz the API requires `opk_speed_confirmed: true` when the speed
  changes and records who and when; a constraint keeps a speed above 3 Hz from existing without them. With OPK off,
  OPK steps are left out of the patient's sessions: the launch says how many, the session does not wait for them.
- **A play is stored with watched videos**: `video_view` with no video and an `opk` JSON description of what was
  shown (built by the server from the step and the patient, never taken from the device). `POST /v1/opk-views`
  (and the parent portal's door) take the seconds actually shown and whether it ran to the end. This reuses tickets,
  offline packages and the outbox, the review queue, session completion and billing: clinic-session seconds count as
  play minutes exactly as video watch time does; nothing is counted when the step was not shown or at home.
- **Fixation**: an image in the centre over the moving picture: a 2D target for a left-side step, a 3D smiley for a
  right-side one (the product owner's images). Diameter = a share of the play area's shorter side: 1/15.78 on the
  left, 2/15.78 on the right (1 cm and 2 cm on an iPad of the 10th generation, whose shorter side is 15.78 cm).
- **Safety**: a Stop button is always on the screen (records "not finished" and moves on); the picture fades in and
  out over a second; if the device asks for reduced motion nothing moves until Start is pressed; previews in the
  library and the builder move only while asked to and never above 3 Hz.
- **Wording** (CLAUDE.md invariant 9): "OPK activity" everywhere.
- Games are not involved: OPK is host code, so the rules that games import only `@emb/game-sdk` and that Session
  Rules own time and lives are untouched. The step's clock counts only frames actually drawn.

## Consequences

- No new table and no new step columns; migration 0075 widens checks, adds the patient columns, makes
  `video_view.video_id` / `video_version` nullable with a check that a row is either a video or an OPK play, and adds
  `app.ticket_patient_opk`. `video_view` stays append-only.
- `app.ticket_patient_opk` stays with the role that runs the migrations: the live database's role is not a superuser
  and may not hand a function to `emb_rls_helper`. The first version of 0075 did, and failed there (2026-12-22);
  `packages/db/test/live-role.test.ts` now applies new migrations as such a role.
- Changing the table is a code change with a test, reviewed like any other; it is not editable by an admin.
- Reports that list watched videos must treat a row without a video as an OPK play (the review queue does).
- The earlier idea of leaving OPK out "when the patient has no side to work on" is dropped: the side is the step's.
- The target's 1 cm is its rings, without the dart, and the bullseye is exactly in the centre of the screen (product
  owner, 2026-12-23).
