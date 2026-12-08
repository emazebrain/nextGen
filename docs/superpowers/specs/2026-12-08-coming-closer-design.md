# Coming Closer — game design and build plan

Status: approved and built 2026-12-08 (game id `coming-closer`; Hebrew name "מתקרב"). See "As built" at the end for
where the build differs from the text.

## Intent and why

A depth-perception timing game-based activity. The child sees the contour of a picture, drawn as a thick line in the
colour of the step's hemisphere. The same picture starts small, far in the background, and grows as it comes toward
the front of the screen, passing exactly through the contour and on toward the viewer. The child presses Stop at the
moment the picture fits the contour.

It gives graded practice at judging an approaching object and timing one action to it, and it records how early, late
or exact each stop was. It is the depth counterpart of In My Skin (which moves across the screen) and reuses that
game's rules wherever the two are alike, so therapists and children meet one familiar pattern.

It is a game-based activity (§11.6): it never claims to treat, assess or diagnose.

## Product owner decisions (2026-12-08)

1. Pictures follow **game objects selection by hemisphere**: the category-to-hemisphere table first used by In My
   Skin, now the standard for every future game.
2. The side that decides pictures and contour colour is **the game step's side** (the step's hemisphere, or the
   brain-region row's when a region is set), as in every other game. Not the patient's "Side to work on", which
   drives tones and music only.
3. Direction and target location apply as **drift while growing**: the contour sits at the target location; the
   picture starts small, offset against the direction, and travels along it as it grows.
4. Movement works **as in In My Skin**: three passes per round, continuous or in intervals, with the back-and-forth
   mixes.
5. Rotation: **at difficulty 5** (in-session levels 21–30). Confirmed 2026-12-08.
6. The game uses every setting of the brain-region table: background, direction, target location, movement type,
   rotation.
7. The name is **Coming Closer**.
8. Results lead with the picture's size at the stop (how far off, which way, how steady), with a stop strip and
   breakdowns for the therapist (see Results).

## Goals

1. A fully playable game on the existing architecture (pure engine, Pixi renderer, `@emb/game-sdk`,
   `@emb/session-rules`).
2. Movement in depth driven by the brain-region settings, including rotation, which no game has used yet.
3. Results that describe depth timing: early / on time / late / no stop, the size and direction of the error, and
   consistency.
4. One shared home for game objects selection by hemisphere, used by this game and In My Skin.

## Non-goals

- New pictures. The game uses the pictures In My Skin has; the product owner supplies final pictures (standing
  decision of 2026-11-23). Real-life faces and photographs stay out until licensed ones exist.
- True 3D rendering. Depth is shown by size, drift, haze and a shadow; the scene is 2D.
- Filtering pictures by age band.
- A database migration.

## Anti-goals

- A stop judged differently for two pictures with the same error.
- The game running its own timer or life counter, or making network requests (invariants 5 and 6).
- A contour that is hard to see against the background, in colour or in black and white.
- Flashing faster than three times a second in interval movement.
- Wording that calls the game an assessment, treatment or diagnosis.

## How a round works

1. The contour appears at its place: the picture's outline as a thick line, with nothing inside it.
2. The picture appears small and far away, and comes toward the viewer: it grows, and drifts along the round's
   direction, so that it is exactly the contour's size, at the contour's place, at one moment.
3. If nobody stops it, it keeps coming: larger than the contour, then fading out as it "passes" the viewer. That is
   the end of one pass.
4. **If the child presses Stop:** the picture freezes for 0.5 s with right/wrong feedback, then both disappear and
   the next round starts.
5. **If nobody presses Stop** in three passes, the round ends as "no stop" and counts as wrong.
6. Only the Stop button counts. Taps elsewhere do nothing but are counted.

One picture per round. Position and size both follow a single progress value, so there is one judgement, not two.

### The contour

- Traced at run time from the picture's own shape (the same pixels the picture is drawn from), so the picture and
  its contour always match and no picture is drawn twice.
- A thick line: 4% of the picture's size, never under 6 px.
- Colour by the hemisphere the game runs as: a strong warm tone for left, a strong cold tone for right, taken from
  the platform's palettes. A thin light edge keeps it readable on a background of the same colour family. In black
  and white it is dark with a white edge.
- It stays still and upright for the whole round.

### Depth

- The picture approaches at constant speed in depth, so it grows slowly while far and fast when near, as a real
  approaching object does ("looming"). This is the depth cue the game trains on.
- Far away the picture is slightly hazy and has a small soft shadow below it; both sharpen as it nears. With
  "reduce motion" on, haze and shadow are fixed and only the picture itself changes.
- Start size: 25–40% of the contour's size, varied per round so the child cannot tap on a learned beat.
  End size: 160%, then it fades.

### Direction and target location (drift while growing)

- **Target location** (brain region) decides where the contour sits: toward that side of the screen, kept clear of
  the Stop button and the screen edges.
- **Direction** (brain region; eight values) decides the drift: the picture starts offset against the direction and
  travels along it as it grows, crossing the contour's centre at the fit and carrying on past it.
- No brain region on the step: the contour sits near the centre, leaning to the hemisphere's side as other games
  do; drift is left-to-right for the right hemisphere and right-to-left for the left.

### Movement type (as In My Skin)

| No. | Name | Pass 1 | Pass 2 | Pass 3 |
|---|---|---|---|---|
| 0 | continuous | approach | approach again from far | approach |
| 1 | intervals | approach in steps | approach in steps | approach in steps |
| 2 | continuous-continuous | approach | retreat | approach |
| 3 | continuous-intervals | approach | retreat in steps | approach |
| 4 | intervals-continuous | approach in steps | retreat | approach in steps |
| 5 | intervals-intervals | approach in steps | retreat in steps | approach in steps |

- **Continuous:** smooth growth.
- **Intervals:** the picture shows at 8–12 depths in turn, blinking off between them. One is always exactly the
  contour's size.
- **Retreat:** the picture moves away again, shrinking back through the contour; the child may stop it there too.
- From the brain region, drawn per round with the seeded generator; the therapist may fix one. No region: continuous.

### Rotation (level 5)

- At the top difficulty band (levels 21–30, where difficulty 5 starts and continues), the picture turns as it comes,
  and is upright exactly when it fits. The contour stays upright.
- Direction of turn from the brain region (clockwise or counter-clockwise); with no region, clockwise for the right
  hemisphere and counter-clockwise for the left, which is the table's own pattern.
- Half a turn over one pass. With "reduce motion" on, a quarter turn.
- Rotation does not change what counts as right.

### Facing

A mirrorable picture faces the way it drifts, flipped with its contour, as in In My Skin. Letters, numbers,
arithmetic signs, road signs and arrows are never mirrored.

### The Stop button

As In My Skin: one large button (at least 96 × 96 px) at the bottom, on the side opposite the hemisphere (right
hemisphere → bottom-left; left → bottom-right). Physical placement, not mirrored in Hebrew.

## What counts as right

- **Continuous pass:** right when the picture's size is within **10% of the contour's size**.
- **Interval pass:** right when the stop comes while the picture shows at the contour's depth.

| Class | Continuous | Intervals |
|---|---|---|
| early | on an approach: still too small. On a retreat: still too large | one or more steps before |
| on time | within 10% | on the contour's step |
| late | on an approach: already too large. On a retreat: already too small | one or more steps after |
| no stop | three passes went by | three passes went by |

The share of the contour's inside that the picture covers at the stop is recorded too, as In My Skin records it. It
does not decide right or wrong.

## Difficulty

The assignment's difficulty (1–5) sets the starting level (1, 6, 11, 16, 21); inside a session the level (1–30)
moves by the usual staircase: two on-time stops in a row go up, two wrong in a row go down.

A level controls **how long the picture fits**. Speed follows from that, exactly, on every screen size.

| Levels | Contour size (share of the field's short side) | The fit lasts about | One approach lasts about | Intervals: steps / time on each | Rotation |
|---|---|---|---|---|---|
| 1 | 40% | 420 ms | 5.7 s | 8 / 650 ms | no |
| 6 | 37% | 340 ms | 4.6 s | 9 / 550 ms | no |
| 11 | 34% | 270 ms | 3.7 s | 10 / 450 ms | no |
| 16 | 31% | 210 ms | 2.9 s | 10 / 380 ms | no |
| 21 | 28% | 160 ms | 2.2 s | 11 / 340 ms | yes |
| 26 | 26% | 115 ms | 1.6 s | 12 / 340 ms | yes |
| 30 | 24% | 103 ms | 1.4 s | 12 / 340 ms | yes |

Values step evenly between the rows. Interval steps never show for less than 340 ms, so blinking stays under three
a second. The platform's speed scale (0.5–1) slows everything. These numbers are a starting point to tune after
children have played it.

## Session rules

As In My Skin:

- **Modes:** timed, lives, timed + lives (recommended: timed + lives, 5 minutes).
- **Life-loss events:** `stopped_early`, `stopped_late`, `no_stop`; applied by Session Rules only in modes with lives.
- **Trial events:** one per round, correct = on time.
- **Qualifying interaction:** the "Tap to start" button; the session timer starts there, never on load.
- **Practice:** two continuous rounds at level 1, no rotation, not scored.

## Pictures: game objects selection by hemisphere

| Left hemisphere | Right hemisphere |
|---|---|
| Flat objects, cartoon faces, letters, numbers, operations, cartoons, everyday objects | 3D objects, shapes, sports, road signs, arrows |

- Automatic (the default): every category of the hemisphere the step runs as. The therapist can fix one category.
- Letters follow the patient's language (Hebrew letters in Hebrew, Latin otherwise).
- A shuffled bag per session from the seed; reshuffled when used up; never the same picture twice running.
- **One shared home.** The table, the picture list, the pool and the bag move out of In My Skin into the game SDK
  (`@emb/game-sdk/objects`), with the picture files beside them, because games may import only the SDK
  (invariant 6). In My Skin switches to the shared copy with no change in what it shows. Future games use it too.
- Thin pictures (arrows, some letters) make thin contours; the line thickness is the same for all, and any picture
  whose contour is unreadable at the smallest contour size is left out of this game's pool and listed in its
  `PICTURES.md`.

## Therapist settings

| Setting | Values | Default |
|---|---|---|
| Pictures | automatic (by hemisphere), or one category | automatic |
| Background colours | by side / warm / cool | by side |
| Background | plain / patterned | plain |
| Movement type | automatic (from the brain region), or one of the six | automatic |

With a brain region on the step, background, direction, target location, movement type and rotation come from the
region's row and the form shows them read-only, as for In My Skin.

## Brain-region integration

`regionUse`: background, direction, target location, movement, **rotation** (first game to use it). The protocol
builder's region summary already knows all five; no change to the table or its screens.

## Results

### Why these measures

The child is judging when an approaching object reaches a known place, and holding back until then. Three things
can go wrong and each means something different: stopping too early (acting before it arrives), too late (slow to
act), or unsteadily (no stable judgement). So the results answer: how close, which way, how steady.

The headline is the **picture's size at the stop**, as a share of the contour's size. It is the depth judgement
itself and means the same at every level and screen size; timing in ms shrinks by itself as levels speed up, so it
is kept as a supporting measure. Errors are signed in the early/late sense whichever way the picture was travelling:
on an approach early means still too small; on a retreat, still too large.

### Per round (in the result's level detail)

Picture and category; level; direction; movement type; rotation (none / cw / ccw); which pass the stop came on and
whether it was an approach or a retreat, continuous or in steps; class; signed timing error in ms (negative =
early); size at the stop (1 = exact); steps off (intervals); coverage; taps outside the button.

### Per session (`metrics`)

| Key | Meaning | Better |
|---|---|---|
| `accuracy` | share of rounds stopped on time | higher |
| `depth_error` | mean distance from the contour's size at the stop (headline) | lower |
| `depth_bias` | mean signed error: negative tends early, positive late (headline) | read the sign |
| `depth_spread` | how much the stops vary (headline) | lower |
| `early_rate`, `late_rate`, `no_stop_rate` | share of rounds in each wrong class | lower |
| `timing_error_ms`, `timing_bias_ms`, `timing_spread_ms` | the same three in time, continuous stops only | as above |
| `first_pass_rate` | share of on-time stops made on the first pass | higher |
| `approach_accuracy`, `retreat_accuracy` | on-time share by way of travel | higher |
| `continuous_accuracy`, `interval_accuracy` | on-time share by kind of movement | higher |
| `rotation_accuracy` | on-time share of rounds with rotation | higher |
| `stray_taps` | taps that missed the button | lower |
| `highest_level`, `best_streak` | as in other games | higher |

The session also carries `stops`: one small mark per round (signed error, class, approach/retreat,
continuous/steps, rotated, direction, level), from which the therapist's views are drawn.

The coverage average is not a session measure: in a depth game coverage is another way of stating size. It is still
recorded per round. Response time is left empty, as for In My Skin: the game measures anticipation, not reaction.
The signed measures (`depth_bias`, `timing_bias_ms`) feed no skill score, because "lower" is not better for them.
Skills: `depth_perception` (new), `anticipation_timing`, `inhibition`, `sustained_attention`.

### What the therapist sees (Progress page)

A card for the game, for one session at a time (the latest by default):

1. **A sentence:** "On time in 14 of 22 rounds. Tends to stop early, by about 12% of the contour's size."
2. **Three figures:** distance from the fit, tendency, spread of the stops.
3. **The stop strip:** one scale from "too early" through the exact fit to "too late", a mark for every stopped
   round, the on-time zone shaded. On-time marks are filled dots and the others rings, so colour is never the only
   cue. Early is on the start side (mirrored in Hebrew). Rounds with no stop are counted beside it.
4. **A breakdown table:** coming closer / moving away, continuous / in intervals, with / without rotation, drifting
   right / left / up or down. A split is shown only when both sides of it were played.

As everywhere on the Progress page, a child is compared only with their own earlier sessions: no norms, no "at
risk" colours. The existing trend chart follows accuracy and the `depth_perception` skill over sessions.

### Limits

- Harder levels move faster, so stops are less exact there. Compare sessions at the same difficulty; the Progress
  page already groups like with like.
- At the top levels the fit lasts about 100 ms, and a touchscreen plus display can add 50–100 ms of delay, so
  results from different kinds of device are not directly comparable. The card says so.

## Approaches considered

1. **Looming approach, judged by size, one progress value** — chosen. A true depth cue; one fair rule for every
   picture; reuses In My Skin's engine shape (legs, classes, staircase).
2. **Even growth (size grows at a steady rate)** — rejected: easier to build and to time, but it is not how an
   approaching object looks, so it would not be a depth game.
3. **Judge by pixel coverage** — rejected as the rule for the reason given in In My Skin (unfair across shapes,
   undefined in intervals); kept as a recorded measure.
4. **A second copy of the pictures and table inside this game** — rejected: two tables would drift apart. Shared
   through the SDK instead.

## Constraints

CLAUDE.md invariants 5, 6, 8, 9, 10: Session Rules own time and lives; the game imports only the SDK; results are
idempotent by `session_id`; wording; English and Hebrew strings with physical placement of game controls.
No real patient data anywhere; the demo and tests use synthetic children.

## Build plan

Each step ends with tests passing and is committed on its own.

1. **Shared game objects.** Move the category table, picture list, pool and bag from In My Skin into
   `@emb/game-sdk/objects`; In My Skin reads from there. Tests: In My Skin's existing tests unchanged and green; a
   new test fixes the table so a change to it is deliberate.
2. **Engine (pure).** Depth, size and position for a progress value; the six movement types as passes; judging a
   stop; the level table. No clock, no randomness, fully unit-tested, including "the fit lasts exactly the level's
   time at every screen size" and "one interval step is exactly on the contour".
3. **Rounds (pure, seeded).** Picture, direction, movement type, rotation, start size and contour place for a
   round, from the step's parameters and the brain-region row. Tests: same seed gives the same session; contour
   keeps clear of the Stop button; target-location lean.
4. **Renderer.** Contour tracing, the approaching picture, haze and shadow, rotation, feedback, Stop button,
   practice, pause and resume. Session Rules owns time and lives.
5. **Manifest, strings (English and Hebrew), metrics, registration** in the runtime frames, the web registry and
   the API's game list (the registry test fails if one is missed).
6. **Protocol builder and library:** settings form, region summary, library card, demo data.
7. **Checks:** type check, all tests, a look at the game in the preview at phone, tablet and desktop sizes, in
   colour, black and white and Hebrew; decision record (ADR) for the shared objects table and the first use of
   rotation.

No database migration is needed.

## As built

- **Shared game objects** live in `packages/game-sdk/objects/` (table, picture list, pool, bag, picture files, the
  import scripts and `PICTURES.md`), imported as `@emb/game-sdk/objects`. The import-rule test allows that path.
  In My Skin reads from it; what it shows is unchanged. A test in the game runtime writes the table out in full.
- **The contour line** hugs the outside of the picture's shape, so at the exact fit the picture sits just inside it.
  It is 4% of the picture's size and never under 6 px on screen. In black and white it is a dark line with a white
  edge (the background is light there).
- **The picture is behind the line while it is smaller than the contour and in front once it is larger**, which adds
  a second depth cue at the moment that matters.
- **Black and white is supported** (In My Skin is not): the picture is drawn in greys.
- **Drift** follows the line a real object approaching from that side would take on screen: at size s the picture's
  centre is `drift × (s − 1)` along the direction from the contour's centre. The drift is shortened near an edge.
- **Interval timing at the top levels** is 340 ms per step, not faster, to keep blinking under three a second.
- **Device details** (refresh rate, touch or mouse) are not recorded yet; see Open.

## Open (does not block the build)

- Recording the screen's refresh rate and the kind of input with each session needs a small change to the runtime's
  result envelope, which is shared by all games. Not done here.
- The level table, the 10% rule and the haze are to be tuned after first play.
