# OPK library and OPK steps — design

Date: 2026-12-15 · Revised 2026-12-21 (OPK and Resilience settings, speed, fixation, billing) and 2026-12-22 (settings table, object types, colours) · Status: waiting for approval

## Revision of 2026-12-22 — read this first

The product owner sent the OPK settings table (`assets/opk-settings-2026-12-22.csv`) and answered four questions.
Where this section and the text below disagree, this section wins.

**1. The table decides the settings.** 24 rows: 12 regions on each side. A row gives the background colour (cold /
warm), the background type (solid / textured / either), the size (5 or 10 objects on the screen) and the
direction(s). Speed and fixation come from the patient. The side and region chosen on the OPK step pick the row.
The table is stored as OPK settings per region (its own columns; it does not replace the games' settings row).

**2. Twelve regions, and the system's own table changes too.** New: Basal Ganglia – Direct and Basal Ganglia –
Indirect. "Superior Parietal" is "Inferior Parietal" everywhere (the product owner's choice). The system's own table already
has all twelve, with their game settings (see the correction below).

**3. What an object is: chosen per step.** Each time an OPK step is added, the builder picks **one object type**
from thumbnails. Only the types that belong to the chosen side are offered:

| Kind | Offered on | What moves |
|---|---|---|
| Pattern | both sides | bands of a pattern: stripes, broad bars, checkerboard, rings, petals, spiral, chevrons, waves, widening stripes, twisting squares, diamonds, zigzag |
| Pictures | the side they belong to | pictures of one category from "game objects selection by hemisphere" — left: 2D objects, cartoon faces, letters, numbers, numeric operations, cartoons, everyday items; right: 3D objects, geometric shapes, sports equipment, arrows, road signs |
| Simple shape | both sides | plain discs |

Each region still has **its own shape** (the product owner chose to keep them): it is the pattern preselected when
that region is chosen, and the builder may pick any other type. The two new regions get Diamonds (Basal Ganglia –
Direct) and Zigzag (Basal Ganglia – Indirect); Inferior Parietal keeps Twisting squares. *(My call.)*

**4. Size: N fit across the screen.** Each object with its gap takes 1/N of the screen along the direction of
movement (N = 5 or 10 from the row), so N are visible at a time. For a diagonal direction, "across" is measured
along the diagonal of travel. For a turning pattern (spiral, petals, twisting squares, rings), N is the number of
arms or rings from centre to edge.

**5. Direction.** The row's directions, in turn, in equal parts of the step (a row with three directions gives
three parts). Turning patterns have no column in the table: they turn clockwise for a cold row and counter-clockwise
for a warm row, which is what the system's table already says for every region. *(My call.)*

**6. Speed.** Unchanged: the patient's OPK speed in Hz = objects crossing the centre each second. With N across,
the picture crosses the screen in N / Hz seconds.

**7. Colours.** The background is the row's: cold or warm, solid or textured (when the row allows either, the step
says which; textured by default). The step's "Black and white" switch stays: on, everything is black, white and
grey on both sides; off, the row's colours. Pictures are shown as they are in colour mode and in greyscale in black
and white. *(My call on the defaults.)*

**8. Library.** The OPK library lists the 12 regions with, for each side, the row's settings and its Brodmann tags,
and shows the object types with a preview. "Ten OPKs" becomes 24 configurations × the object types.

**9. What a step stores:** side, region, object type, length, black-and-white, and background type where the row
allows both.

### Correction (2026-12-22): nothing is needed from the product owner for the regions

An earlier version of this section asked for game settings for the two Basal Ganglia regions and for the Brodmann
areas of Inferior Parietal. That was a mistake: it was read from the first region table (migration 0018). The system
has had all twelve regions on each side, with their game settings, since the table of 2026-11-27 (migration 0044):
Basal ganglia – direct and indirect pathways included, "Inferior parietal" already carrying BA7 and "Parietal"
BA39 and BA40. The OPK build changes nothing in the system's region table.

### As built (ADR 0044)

Where the text below describes storage differently, this is what was built:

- **The OPK table lives in code** (`@emb/opk`, checked row by row against the CSV in a test), not in the database.
- **A step stores** its side and region in the columns game steps already have, its length in `duration_s`, black and
  white in `monochrome`, and the object type and background type in `game_params` (`opk.object`, `opk.bg_type`).
  There is no `opk_id` column.
- **A play is recorded with watched videos** (`video_view` with no video and an `opk` description of what was
  shown), not in a table of its own. Tickets, offline devices, review, session completion and billing then work
  for OPK as they do for videos.
- **The side comes from the step** (as for game steps; in the builder it starts on the patient's side when one is
  set). An OPK step is left out of a session only when OPK is off for the patient; "no side to work on" no longer
  leaves it out.
- **Patient settings**: `opk_speed_hz` (empty = off) with who confirmed a speed above 3 Hz and when, `opk_fixation`,
  `difficulty_level`. There is no `opk_allowed` switch.

## Why

The clinical programme uses optokinetic (OPK) stimulation: a moving, high-contrast pattern fills the screen and the
eyes follow it. The product owner wants it as a step in a session, next to games and videos, with a library of ten
OPKs, each tied to one brain region and its Brodmann areas, that anyone who builds protocols can add.

## Decisions taken with the product owner (2026-12-15)

- **Ten OPKs, one per sub-lobe** of the brain-region table. The left or right version plays according to the
  patient's "Side to work on".
- **Drawn live by the app**, not video files.
- **Length is set per step**: 15 seconds to 3 minutes, default 60 seconds.
- **A per-patient setting** allows OPK; off by default.

Added 2026-12-21:

- **A "Resilience" section on the patient** with three settings: OPK speed, Difficulty level, and TBT (a
  placeholder, shown but inactive until it is defined).
- **OPK speed is one setting: Off (the default) or 0.5–4 Hz in half steps** (ADR 0071; first 1–10)**.** Choosing a speed is what allows OPK for the patient,
  in the clinic and at home alike. There is no separate switch.
- **1 Hz means one object crosses the centre of the screen each second.** The speed applies to every OPK the
  patient plays.
- **More than 3 Hz needs a confirmation** by whoever sets it, once per change, and the confirmation is recorded
  (who and when). The usual photosensitivity guidance is to stay under three flashes a second; going past it is the
  clinic's decision, made knowingly.
- **Difficulty level (1–5) is the starting level** of the games in that patient's protocols; the usual up/down
  progression continues from there.
- **OPK time in clinic sessions counts toward billed minutes, like video watch time**: only the seconds actually
  shown. An OPK that was left out or not played counts nothing; OPK at home counts nothing.

## Goals

- An **OPK library** page listing the ten, each tagged with its sub-lobe, lobe and Brodmann areas, with a preview.
- **OPK as a step type** in protocol templates and assigned protocols, for everyone who can build protocols today.
- In a session an OPK step plays full screen like a video step, for its set length, then offers Continue.
- What was played is recorded per session (which OPK, which side, how long, finished or stopped).

## Not in this change

- Uploading or designing new OPK patterns in the app. The ten are built in; more are added in code.
- Any measurement of eye movement, or scoring. An OPK step has no result beyond "played for N seconds".
- Sound. Tones can accompany the step as with a video (the existing per-step switch).

## Must never happen

- An OPK playing for a patient whose record does not allow it.
- A pattern flickering faster than the limit below, on any screen or at any setting.
- Wording that calls an OPK a treatment or a diagnosis. In the product: "OPK activity".

## What the ten are

**What comes from the brain-region table (clinical, the product owner's):** for the sub-lobe and side — the direction
of movement, the rotation (clockwise / counter-clockwise), and the Brodmann areas used as tags. The existing row is
used as it is; when the table changes, the OPK follows.

**What is the builder's choice (not clinical): the shape.** Several rows of the table move the same way (the three
temporal sub-lobes share one direction and rotation), so ten different shapes are assigned, one per sub-lobe, only so
the ten look different. No claim is made that a shape acts on an area. The product owner can swap any of them.
Sample sheet: `assets/opk-sample-sheet.png`.

| # | Sub-lobe | Brodmann areas | Shape | How it moves (from the row) |
|---|---|---|---|---|
| 1 | DLPFC | BA9, BA46 | Stripes | drift along the row's directions, in turn |
| 2 | Orbital frontal | BA11, BA12, BA47 | Broad bars | drift along the row's directions |
| 3 | Parietal | BA1, BA2, BA3, BA39, BA40, BA43 | Checkerboard | drifts along the row's directions |
| 4 | Superior parietal | BA5, BA7 | Twisting squares | turn in the row's rotation |
| 5 | Superior temporal | BA22, BA41, BA42 | Rings | grow from the side the row's target locations point to |
| 6 | Middle temporal | BA21 | Petals | turn in the row's rotation |
| 7 | Inferior temporal | BA20, BA37 | Spiral | turns in the row's rotation |
| 8 | Pons | subcortical | Widening stripes | drift along the row's direction |
| 9 | Mesencephalon | subcortical | Chevrons | move down or up, as the row says |
| 10 | Cerebellum | subcortical | Waves | drift along the row's diagonal |

**Colours** (decided 2026-12-22). An OPK is shown in one of two ways:

- **Black and white**, on both sides; or
- **Side colours**: warm for the left hemisphere, cold for the right, following the product owner's left / right
  table (the same one behind "game objects selection by hemisphere"; the fixation object follows it too: 2D target
  on the left, 3D smiley on the right).

Which one is a switch on the OPK step, "Black and white", like the one game steps already have (ADR 0009). It is on
by default for an OPK step, matching the reference images. *(My call: per step, and on by default.)* In side
colours the two tones keep the same light / dark contrast as black and white (a dark warm tone on a light warm one;
a dark cold tone on a light cold one), taken from the warm and cold palettes the games already use.

When a row lists two directions, the pattern changes direction half-way through the step.

Added 2026-12-21 (second round):

- **Sections on the patient form.** A new **OPK** section holds OPK speed and Fixation. **Resilience** holds
  Difficulty level and TBT (the placeholder).
- **Fixation: Yes / No** (No by default). When Yes, a fixation object sits in the centre of the screen while an OPK
  plays, on top of the moving pattern.
- **Which object** follows the patient's side to work on: left hemisphere, a 2D target; right hemisphere, a 3D
  smiley. **The product owner supplied both images** on 2026-12-21; they are in
  `apps/web/src/session/opk/` (`fixation-target.png`, `fixation-smiley.png`), trimmed to the artwork with no
  padding, square, 1024 pixels. The size rule applies to the whole picture (for the target, rings and dart
  together). The target's white rings were see-through in the file received; a white disc was put under them so the
  moving pattern never shows through the object.
- **Size:** 1 cm (left) and 2 cm (right) as measured on an iPad 10 (10th generation, 10.9-inch), keeping the same
  proportion on every screen. See "Fixation size" below.

### Fixation size

A web app cannot reliably learn a screen's physical size, so the size is a share of the screen, not centimetres.
The iPad 10's screen is 1640 × 2360 pixels at 264 pixels per inch: its shorter side is 15.78 cm.

    diameter = shorter side of the play area × k      k(left) = 1 / 15.78 = 0.0634      k(right) = 2 / 15.78 = 0.1267

"Shorter side" is the smaller of the play area's width and height in CSS pixels, so the object does not change when
the device is turned, and screen resolution and pixel density do not matter. On an iPad 10 this gives 1.0 cm and
2.0 cm; on a larger screen the object grows with the picture, as the pattern does. The two constants live in
`@emb/opk` with a test for the iPad 10 case.

### Speed

The patient's OPK speed (0.5–4 Hz) sets how many objects cross the centre of the screen each second, on every screen
size: the pattern's speed is derived from its spacing, so 1 Hz is one object a second whether on a phone or a wall
screen. What an object is, per shape:

- stripes, broad bars, widening stripes, chevrons, waves, checkerboard: one dark band (for the checkerboard, one
  dark square) crossing the centre;
- rings: one ring crossing the centre;
- spiral, petals, twisting squares: nothing crosses the exact centre of a turning shape, so one arm (or one edge)
  passing a fixed point beside the centre.

*(The last two lines are my reading of "object"; say if a turning shape should be counted differently.)*

### Safety

- More than 3 Hz only after the recorded confirmation above.
- No full-screen flashes: patterns only move; they start and end with a one-second fade.
- A **Stop** button is always on the screen. Stopping records the step as not finished and moves on.
- If the device asks for reduced motion, the OPK does not start by itself: a notice and a Start button are shown.

## Approaches

1. **A built-in catalogue in code plus a new step type** (chosen). The ten OPKs are defined in a small pure module
   (`@emb/opk`: ids, shapes, how a row becomes movement, the speed limit) and drawn with a WebGL shader in the web
   app. Steps reference an OPK by id. Tags come from the brain-region tables that already exist.
2. **Ten rows in the video library with a new source "opk".** Reuses the library screens, but videos are
   per-organisation, editable, versioned files; a built-in drawn pattern is none of those, and every video screen
   would need exceptions.
3. **A game.** Games report to Session Rules, have timers, lives and results; an OPK has none of that.

## How it is built

- **`@emb/opk`** (pure, unit-tested): the catalogue; `opkMotion(row, seconds)` → direction or rotation at a moment;
  `maxSpeed(stripeWidth)` for the flicker limit; the pattern formulas, shared by the shader and the tests.
- **Migration** (needs the product owner's review):
  - `template_step` / `assignment_step`: `step_type` also accepts `'opk'`; new column `opk_id text`; an OPK step
    has an `opk_id`, a `duration_s` (15–180) and `monochrome` (default true), and no other game or video fields.
  - `patient.opk_speed_hz smallint` — NULL = off (the default, and every existing patient), or 1–10; with
    `opk_speed_confirmed_by` / `opk_speed_confirmed_at`, required by a check when the speed is above 3.
  - `patient.opk_fixation boolean NOT NULL DEFAULT false`.
  - `patient.difficulty_level smallint` — NULL = not set, or 1–5.
  - Billing: `app.billing_month_sessions` also adds the seconds shown in `opk_view` for clinic sessions, as it adds
    video watch time.
  - `opk_view`: append-only record of each play (session, step, patient, clinic, OPK id, side, the row's revision,
    started, ended, seconds shown, finished), with row-level security like `video_view`, and the device-sync path.
- **API**: the catalogue with its tags (`GET /v1/opk`); steps validated in templates and assignments; the launch
  package carries an OPK step with the row for the patient's side; recording a play; the patient switch.
- **Difficulty level**: when a protocol is assigned to the patient, each game step starts at the patient's level
  (shown, and still changeable per step, on the assign screen). Changing the patient's level later applies to
  protocols assigned afterwards; running protocols keep the level their progression has reached. Not set = the
  protocol's own starting levels, as today. *(My call on both points.)*
- **Launch rules**: an OPK step is **left out of a session** when the patient's OPK speed is Off, or
  when the patient has no side to work on; the hand-off screen says so. Assigning a protocol with OPK steps to such
  a patient shows a warning, not a refusal. *(My call.)*
- **Web**: an "OPK" entry in the library navigation (list, tags, filter by region, preview); "Add OPK" in the
  protocol builder next to "Add video"; the OPK step in the session player; the OPK and Resilience sections on
  the patient form and on the patient's Details card; the fixation object in the OPK player; the
  played OPKs in the session summary. English and Hebrew.
- **ADR 0044** records the decisions.

OPK time shown in clinic sessions counts as billed play minutes, as video watch time does (corrected 2026-12-21:
an earlier draft said neither was billed; video watch time is).

## Left to the builder

Shader details, exact stripe widths within the limit, component layout, message wording.
