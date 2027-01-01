# ADR 0074: Reef Run, and one set of race rules for both racing games

- Status: accepted (Baba, 2027-01-01: "continue building the boat version with the cool colors", "best to build it as a second game")
- Date: 2027-01-01
- Builds on: ADR 0072 (Canyon Run, draft games), ADR 0073 (no speed limit)

## Context

The racing game was planned for both sides of the brain: desert cars in warm colors for the left side, speed boats in
cold colors for the right side. ADR 0072 left the boats for later. Baba asked for the boats as a game of its own in the
Library, not as a look inside Canyon Run.

## Decision

1. **Reef Run** (`games/reef-run`) is a second draft game in the "Racing games" group: an icy sea channel, speed boats,
   sunken ruins. It trains the right side only (`hemispheres: ["right"]`), so three of four obstacles come from the left.
2. **The rules are shared, in `@emb/game-sdk/race/*`**: levels, the course, the engine, the measures, the HUD, the camera
   and the quality that follows the computer. Games still import only the SDK and their renderer. A world gives its look
   and a `Cast`: names of its obstacles and animals, and how soon its vehicle answers (`grip`, 3.6 for a boat, 4.4 for a
   car). Nothing else in the rules depends on the world, so the two games ask the same and measure the same.
3. **Settings and measures have the same keys** in both games; a test checks it. Only the sign pictures differ: shapes and
   arrows (up and down, never to a side) as well as letters and numbers.
4. **Distractors** are a leaping dolphin, a sea turtle and a seagull, beside the course only.
5. **"Camera shake" is "Rocking on the waves"** here. Off keeps the boat level. Signs never rock, so that they stay
   easy to read.
6. Results speak of "the course" in both games, not of "the road".

## Consequences

- Canyon Run's code moved into the SDK; it plays and looks as before (same tests, same picture).
- The water mirrors the scene, which means drawing it twice. On the lowest quality the mirror is off.
- The boat answers a little later than the car. Reaction time is taken from the first steering move, so it is not
  affected, but avoiding an obstacle takes slightly earlier steering. Compare a patient's races within one game.
- Platform admins only, nothing saved, not in the API's registry, as for every draft game.
- The name has not been checked for trademarks. Not tried on a real graphics card, a TV or an Xbox controller.
