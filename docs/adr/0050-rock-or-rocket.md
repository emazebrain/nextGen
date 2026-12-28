# ADR 0050 — Rock or Rocket, and room for more than one Challenge Game

Status: Accepted (2026-12-28). The product owner approved building the game from its plan. Going live is a separate decision.

## Context

Rider on a Storm was the only Challenge Game, and three places were written with only it in mind: the approved list of games, the screen that plays a set, and the results. The second game, Rock or Rocket, measures holding back, reaction speed and steadiness with one action: press for a rock, don't press for a rescue rocket.

## Decision

**More than one game**

- **A game that is missing from an approved list is not in the set.** Before, a list had to name every game there is, so adding a game would have made every approved list unreadable. The settings page shows newer games at the end of the list, not ticked.
- **Everything the app needs to start a game is in one registry** (`apps/web/src/challenge/registry.ts`): its settings, its length, whether the eyes can be measured, and whether the staff member picks a hand and experience before the start.
- **Results have one part for each game**, then the measures that several games share, side by side. They are never added into one score.
- **New games start outside the set.** An admin can try one alone or with others in a draft.
- A game may show its own pictures on the first card (`instructionsView` in the SDK).

**Rock or Rocket**

- **The order is the same for everyone**, drawn from one fixed seed: every quarter of the screen gets the same number of rocks and rockets in each block, no place is used twice in a row, and the number of rocks between rockets stays within limits (2 to 8, or 1 to 6 with more rockets).
- **No levels, lives, sounds or points.** The beam aims by itself.
- **Session Rules owns the time**: it starts the clock with the press that begins the game, stops it in a pause and ends the game. Between those moments the game places pictures and presses on the browser's finer clock.
- **A press belongs to the newest object that was on the screen when it was made.** The first press is the answer; the others are kept as extra presses. A press after the object left and before the next one still counts.
- **Fair scoring.** A press within 0.15 seconds of a rocket that follows an unanswered rock is "unclear", not a mistake. Any other press that soon is "too early". Objects drawn more than 0.05 seconds late, or interrupted by a pause, are left out. With fewer rockets left than the settings ask for, no holding-back result is shown.
- **The record keeps every object** with when it was due, drawn and gone, and every press. All measures are worked out from it when the results are opened.
- **Two games are compared only** with the same settings, kind of device, way of pressing, hand, screen direction and background movement, and without a pause. Otherwise the screen says why not.
- **No eye measuring yet.** The record says what was on the screen and when, so it can be added.

## Consequences

- No migration: the database already kept rules, sets and results by game.
- The pace, the mix and the 0.15 seconds come from other people's studies. People have not played it, and it has not run on real tablets.
- A tab or device that stands still for a whole object leaves that object out rather than counting it as missed.
- The kind of device is read from the browser's own name for itself, which an unusual browser can get wrong.
