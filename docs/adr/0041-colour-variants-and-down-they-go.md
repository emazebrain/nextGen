# 0041 — Colour variants of game objects, and Down They Go

Status: accepted (2026-12-08)

## Context

Down They Go is a speeded sorting game: two reference pictures, a stream of pictures to swipe to the matching one,
and pictures that match neither to flick away. The product owner asked that "the same picture in a different colour"
count as matching neither, and chose that this happen only where it reads: a recoloured cartoon or 3D object is not
a recognisable variant.

## Decision

- **Colour variants belong to the shared game objects** (`@emb/game-sdk/objects`, ADR 0040), not to one game:
  `RECOLOURABLE` (shapes, arrows, letters, numbers, operations, road signs, flat objects), `HUE_SHIFTS` (120°,
  240°, 180°), `shiftHue` (turns the hue of a picture's pixels; greys, brightness and transparency are untouched)
  and `colourfulness` with a minimum, so a near-grey picture is never offered as a variant. Pure functions; a game
  applies them to its own textures. A hue turn in pixels was chosen over a canvas filter because canvas filters
  are not available in every browser the platform supports.
- **Never in black and white**, where colour cannot carry meaning.
- **Down They Go** (design: `docs/superpowers/specs/2026-12-08-down-they-go-design.md`):
  - references sit in the two corners at the far end of the travel (product owner, 2026-12-08);
  - a swipe acts on the leading picture, across the lane to a reference or along it to flick away;
  - a wrong swipe, a wrong flick and a picture not dealt with all land on the pile; three on the pile are the one
    life-loss event, `pile_full`;
  - it uses every brain-region setting: direction (the way of travel), target location (which reference gets two
    thirds of the matches), movement type (continuous or in steps), rotation (from difficulty 5), background;
  - the timer and lives are the runtime's, as for every game (ADR 0008).
- Results lead with response time and the kind of slip, and compare the sides by where the matching reference
  physically was.

## Consequences

- Any future game can show colour variants without new artwork, for the categories listed.
- A picture supplied later in a recolourable category must be colourful enough, or it will simply have no variant.
- Three games now bundle the shared pictures in their frames; loading by category on demand is still open work.
