# Down They Go — game design and build plan

Status: approved and built 2026-12-08 (game id `down-they-go`). See "As built" at the end for where the build
differs from the text.

## Intent and why

A speeded sorting game-based activity. Two reference pictures sit on opposite sides of the screen. Pictures travel
through the middle (falling, rising, or moving in from a side) and the child swipes each one to the reference it
matches, as fast as possible. A picture that matches neither reference is flicked away. Anything not dealt with in
time lands on a pile; three in the pile cost a life.

It combines object recognition, quick eye movements between the middle and the sides, and holding back a swipe that
would be wrong. It is a game-based activity (§11.6): it never claims to treat, assess or diagnose.

## Product owner decisions (2026-12-08)

1. Pictures follow **game objects selection by hemisphere** (ADR 0040), by the hemisphere the game step runs as.
2. **References sit in the two corners at the far end of the travel.** Pictures falling: bottom-left and
   bottom-right corners; swipe left or right. Rising: top-left and top-right corners. Moving left-to-right:
   top-right and bottom-right corners; swipe up or down. Moving right-to-left: top-left and bottom-left corners. The brain
   region's direction decides which. (Corrected by the product owner on 2026-12-08: the references are where the
   pictures are heading, all the way in the corners, not level with the middle of the screen.)
3. **Same picture, different colour = no match**, and only where it reads: shapes, arrows, letters, numbers, signs
   and flat objects get true colour variants. Cartoons and 3D pictures are never recoloured; for them a mismatch is
   a different picture.
4. **A wrong swipe joins the pile.** Swiping to the wrong side, or flicking away a picture that did match, counts
   as an error and the picture lands on the pile. Mistakes and slowness lead to the same life rule.
5. **Three in the pile cost a life**, and the pile clears.
6. The session runs for the time set on the step (timed), with the usual lives modes available.

## Screen mockups

Layout sketches with the pictures we have, to agree what goes where. Not final artwork.

![Falling](assets/down-they-go-mockup-1.png)
![Sideways](assets/down-they-go-mockup-2.png)
![Colour mismatch](assets/down-they-go-mockup-3.png)
![Rising, left hemisphere, Hebrew](assets/down-they-go-mockup-4.png)

## How it plays

### The screen

- **Two references**, each on a white plate so it reads on any background, in the two corners at the far end of the
  travel. The child's eyes go from the picture toward where it is heading, and to one side.
- **A lane** through the middle, along which pictures travel one behind another toward the far edge.
- **The pile** at the far edge of the lane, between the two references: up to three pictures.
- **Timer and lives follow the platform's rule for every game (ADR 0008)** and are drawn by the shared game
  runtime, not by the game:

  | Hemisphere | Timer | Where | Lives |
  |---|---|---|---|
  | Left | warm digital clock, four digits (MM:SS) | top right | top left |
  | Right | cold bar that empties | top left | top right |

  The corner is physical and is not mirrored in Hebrew. The therapist can hide the timer on the step, as in every
  game; the session still ends when time is up. When pictures rise, the references sit in the top corners of the
  play area, just under this bar.

### A picture in the lane is one of

| Kind | What the child should do |
|---|---|
| matches reference A | swipe toward A |
| matches reference B | swipe toward B |
| different picture (same category as the references) | flick it away along the lane, either way |
| same picture as a reference, different colour (where colour variants exist) | flick it away along the lane, either way |

"Flick anywhere except to a side" becomes, concretely: along the lane, forward or back. A flicked picture flies off
and is gone.

### What happens to each picture

- **Right swipe or right flick:** it flies to its place, a short positive cue, the next one is already coming.
- **Wrong swipe or wrong flick:** a short "not there" cue and the picture drops onto the pile.
- **Not dealt with before the far edge:** it lands on the pile.
- **Third picture on the pile:** the game reports `pile_full`, Session Rules takes a life in the modes that have
  lives, the pile clears and play carries on. In a timed session without lives the pile still clears and the event
  is still recorded.

### Swiping

- Touch or mouse: drag in a direction. A swipe anywhere on the play area acts on the **leading picture** (the one
  nearest the far edge), so a child does not have to land a finger on a moving picture. The direction is taken from
  the drag's main axis once it passes a small distance.
- Keyboard: the arrow keys do the same.
- Taps without a swipe do nothing and are counted.

### References change

A new pair of references every 10 pictures (and at each level change), with a brief highlight, so the rule is
re-read and not learned by rote. Both references and the lane's pictures come from **one category at a time**, so
telling them apart takes recognition and not just category.

## How earlier game logic applies

| Earlier decision | In this game |
|---|---|
| Game objects selection by hemisphere | Categories of the step's hemisphere; the therapist may fix one category. Letters follow the patient's language. |
| Brain-region **background** | Warm or cold, plain or patterned, as in other games. |
| Brain-region **direction** | Which way pictures travel: top-to-bottom (falling), bottom-to-top (rising), left-to-right, right-to-left. A diagonal uses its vertical part (falling or rising) with the lane slanted along the diagonal. No region: falling. |
| Brain-region **target location** | Which reference gets more of the matches: about two thirds belong to the reference nearest the target location, so the child looks and swipes that way more. |
| Brain-region **movement type** | Continuous = smooth travel. Intervals = the picture moves in steps, like a falling block. The mixed types alternate by picture. The therapist may fix one. |
| Brain-region **rotation** | From difficulty 5 the travelling picture turns slowly (clockwise or counter-clockwise by the region; without one, clockwise for right, counter-clockwise for left). References stay upright. |
| Timer placement and style (ADR 0008) | Left hemisphere: warm digital clock, top right. Right hemisphere: cold emptying bar, top left. From the shared runtime, so it cannot differ from the other games. |
| Session Rules own time and lives | The game reports `pile_full` and one trial per picture; it never counts time or lives itself. The timer starts at "Tap to start". |
| Side to work on (patient) | Tones and music only; not used by the game. |
| Wording, Hebrew, physical placement | As every game. |

## Difficulty

The assignment's difficulty (1–5) sets the starting level (1, 6, 11, 16, 21). Inside a session the level (1–30)
moves by a staircase suited to quick trials: **four right in a row go up, two wrong in a row go down**.

| Levels | Time to cross the lane | Gap to the next picture | No-match pictures | Of those, colour variants | Rotation |
|---|---|---|---|---|---|
| 1 | 5.0 s | after the last is dealt with | none | none | no |
| 6 | 4.0 s | 2.6 s | 15% | none | no |
| 11 | 3.2 s | 2.0 s | 25% | a third | no |
| 16 | 2.6 s | 1.6 s | 30% | half | no |
| 21 | 2.1 s | 1.3 s | 35% | half | yes |
| 26 | 1.7 s | 1.1 s | 35% | two thirds | yes |
| 30 | 1.4 s | 0.9 s | 35% | two thirds | yes |

- From level 6 a second picture can be in the lane behind the first; never more than two.
- Different-picture mismatches get closer to the references as levels rise (same category throughout; from level
  16 the nearest-looking pictures the category has).
- Colour variants appear only in categories that have them; in other categories every mismatch is a different
  picture.
- In intervals the picture moves in 6–8 steps, never faster than three steps a second.
- The platform's speed scale (0.5–1) slows everything. Numbers are a starting point to tune after children play.

## Session rules

- **Modes:** timed (the product owner's "time to play"), lives, timed + lives. Recommended: timed + lives, 3 minutes.
- **Life-loss event:** `pile_full`.
- **Trial:** one per picture. Correct = swiped or flicked the right way before the far edge.
- **Qualifying interaction:** "Tap to start".
- **Practice:** six slow pictures, no mismatches, not scored.

## Therapist settings

| Setting | Values | Default |
|---|---|---|
| Pictures | automatic (by hemisphere), or one category | automatic |
| Background colours | by side / warm / cool | by side |
| Background | plain / patterned | plain |
| Movement type | automatic (from the brain region), or one of the offered types | automatic |
| Pictures that match neither side | on / off | on |
| Colour variants | on / off | on |

With a brain region on the step, background, direction, target location, movement type and rotation come from the
region's row and are shown read-only.

## Results

### Why these measures

This is a reaction game, so, unlike In My Skin and Coming Closer, **response time is a main measure**. The other
question is what kind of mistake the child makes, because each kind points somewhere different:

- swiping to the **other reference**: recognition;
- sorting a picture that **matched neither**: holding back (inhibition);
- sorting a **colour variant**: attention to detail;
- **not acting** in time: speed, or losing track.

### Per picture

Picture, category, kind (match A / match B / different / colour variant), which side was right, what the child did
(side, flick, nothing), correct or not, response time from the picture appearing, where in the lane it was when
swiped (0–1), direction of travel, movement type, rotation, level.

### Per session

| Key | Meaning | Better |
|---|---|---|
| `accuracy` | share of pictures dealt with correctly | higher |
| `rt_median_ms` | typical time from appearing to a swipe (the platform's standard measure) | lower |
| `rt_spread_ms` | how much the time of correct swipes varies | lower |
| `wrong_side_rate` | matches swiped to the other reference | lower |
| `false_sort_rate` | no-match pictures swiped to a reference | lower |
| `colour_slip_rate` | colour variants swiped to a reference | lower |
| `wrong_flick_rate` | matches flicked away | lower |
| `missed_rate` | pictures not dealt with in time | lower |
| `left_accuracy`, `right_accuracy`, `up_accuracy`, `down_accuracy` | correct share by where the matching reference was | higher |
| `left_rt_ms`, `right_rt_ms`, `up_rt_ms`, `down_rt_ms` | typical time by where it was | lower |
| `piles` | times the pile filled | lower |
| `sorted_per_minute` | correct pictures per minute of play | higher |
| `stray_taps`, `highest_level`, `best_streak` | as in other games | — |

Skills: `visual_discrimination`, `inhibition`, `reaction_time`, `selective_attention`.

### What the therapist sees (Progress page)

The standard trend (accuracy and response time against the child's own earlier sessions), plus a card for this game,
for one session at a time:

1. **A sentence:** "Sorted 41 of 52 pictures correctly, typically in 0.9 s. Most slips were sorting a picture that
   matched neither side."
2. **Where the slips came from:** a short bar list of the four kinds of mistake.
3. **Side by side:** accuracy and typical time for each side, so a difference between left and right (or top and
   bottom) shows.

No norms, no "at risk" colours; a child is compared only with their own earlier sessions.

## Approaches considered

1. **Swipe acts on the leading picture; references in the two far corners** — chosen. One clear rule, no need to hit a
   moving target, and every brain-region direction is usable.
2. **Drag the picture itself to a reference** — rejected: it turns a recognition-and-speed game into an aiming
   game, and is hard for children with motor difficulty.
3. **Tap the matching reference** — rejected: quicker to build, but the product owner asked for swiping, and a
   swipe's direction is the response we want to time.
4. **Several lanes, as in a block game** — rejected for now: more to track than the game's purpose needs.

## Constraints

CLAUDE.md invariants 5, 6, 8, 9, 10. Games import only the SDK (pictures from `@emb/game-sdk/objects`). No real
patient data anywhere. No database migration is expected.

## Build plan

Each step ends with tests passing and is committed on its own.

1. **Colour variants in the shared game objects.** Which pictures can be recoloured and in which colours, in
   `@emb/game-sdk/objects`, so any game can use them. Tests fix the list.
2. **Engine (pure).** A picture's place in the lane over time (continuous and in steps), what a swipe at time t
   does, the pile, the level table. No clock, no randomness.
3. **Rounds (pure, seeded).** References, the stream of pictures (kinds, shares, target-location lean, closeness of
   mismatches), direction, movement type, rotation. Same seed, same session.
4. **Renderer.** Lane, references, pile, swipe and keyboard input, cues, practice, pause and resume.
5. **Manifest, strings (English and Hebrew), measures, registration.**
6. **Therapist card** on the Progress page, demo data.
7. **Checks:** type check, all tests, a look at the game in the preview at phone, tablet and desktop sizes, in
   colour, black and white and Hebrew; decision record.

## As built

- **Colour variants** are the picture with its hues turned (120°, 240° or 180°), made by the shared game objects
  (`@emb/game-sdk/objects`, ADR 0041) so any game can use them. They are offered for shapes, arrows, letters,
  numbers, operations, road signs and flat objects, and only for a picture colourful enough for the change to
  show. Never in black and white. They start at level 11 exactly.
- **References change every 10 pictures only**, not also at each level change: with four right answers moving the
  level, changing on every level change would have changed the references every few pictures. The lane is left to
  empty first, then the new pair appears with a short "New pictures to match".
- **Sides are reported as left / right / above / below** (`left_accuracy`, `right_rt_ms`, `up_…`, `down_…`), not
  as side A / side B, because the way of travel can change between pairs within a session.
- **Typical response time** is the platform's own `rt_median_ms`, from the trials the game reports; the game adds
  `rt_spread_ms`. The session also carries `slips`, the counts behind the rates, for the therapist's card.
- **A ring marks the leading picture** whenever two are in the lane, so it is plain which one a swipe acts on.
- **Mismatches do not get "closer-looking" at higher levels.** The pictures carry no measure of how alike two of
  them look; every different-picture mismatch is simply another picture of the same category.
- **Practice** is six slow pictures that all match; a wrong swipe there just fades the picture.
- **Reduced motion:** the turn at difficulty 5 is a quarter turn, and plates do not pulse.
- The library preview accepts `category=` in its address, to look at one category.

## Open (does not block the build)

- **Hebrew name.** Working name "יורדים למטה".
- **Black and white.** Colour variants cannot exist without colour, so in black and white every mismatch is a
  different picture.
- **Artwork.** The forest scene in the product owner's reference picture is not reproduced; the game uses the
  platform's backgrounds until artwork is supplied.
- **A one-handed or switch-access way to play** is not designed here.
