# OPK library and OPK steps — design

Date: 2026-12-15 · Status: waiting for approval

## Why

The clinical programme uses optokinetic (OPK) stimulation: a moving, high-contrast pattern fills the screen and the
eyes follow it. The product owner wants it as a step in a session, next to games and videos, with a library of ten
OPKs, each tied to one brain region and its Brodmann areas, that anyone who builds protocols can add.

## Decisions taken with the product owner (2026-12-15)

- **Ten OPKs, one per sub-lobe** of the brain-region table. The left or right version plays according to the
  patient's "Side to work on".
- **Drawn live by the app**, not video files.
- **Length is set per step**: 15 seconds to 3 minutes, default 60 seconds.
- **A per-patient switch** allows OPK; off by default. Speed and contrast stay within fixed limits.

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

Colours: black and white, as in the reference images. *(My call. The table's warm / cold background colour is not
used for OPK; say if the stripes should be tinted.)* When a row lists two directions, the pattern changes direction
half-way through the step.

### Fixed limits (safety)

- At any point on the screen, light and dark alternate **at most twice a second** (the common photosensitivity
  guidance is to stay under three). Speed is derived from stripe width so this holds on every screen size.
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
    has an `opk_id` and a `duration_s` (15–180) and no game or video fields.
  - `patient.opk_allowed text NOT NULL DEFAULT 'no'` — `no`, `clinic` (clinic sessions only) or `all` (clinic and
    home). *(My call: three levels, so a therapist can allow it in the room before allowing it at home.)*
  - `opk_view`: append-only record of each play (session, step, patient, clinic, OPK id, side, the row's revision,
    started, ended, seconds shown, finished), with row-level security like `video_view`, and the device-sync path.
- **API**: the catalogue with its tags (`GET /v1/opk`); steps validated in templates and assignments; the launch
  package carries an OPK step with the row for the patient's side; recording a play; the patient switch.
- **Launch rules**: an OPK step is **left out of a session** when the patient's switch does not allow it there, or
  when the patient has no side to work on; the hand-off screen says so. Assigning a protocol with OPK steps to such
  a patient shows a warning, not a refusal. *(My call.)*
- **Web**: an "OPK" entry in the library navigation (list, tags, filter by region, preview); "Add OPK" in the
  protocol builder next to "Add video"; the OPK step in the session player; the switch on the patient form; the
  played OPKs in the session summary. English and Hebrew.
- **ADR 0044** records the decisions.

OPK time does not count as billed play minutes (videos do not either).

## Left to the builder

Shader details, exact stripe widths within the limit, component layout, message wording.
