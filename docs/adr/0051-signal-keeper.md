# ADR 0051 — Signal Keeper, and the parts the short Challenge Games share

Status: Accepted (2026-12-28). The product owner approved building the game from its plan. Going live is a separate decision.

## Context

Signal Keeper is the set's main memory game: stars light up one after the other, and the player taps them in the same order. It is the third Challenge Game, and four more short ones follow. Rock or Rocket (ADR 0050) already had a practice, a press that begins the game, a timer, pauses and a record of how it was played, all of which every short game needs.

## Decision

**Shared parts**

- `@emb/game-sdk/challenge` holds the base of a short Challenge Game: up to three practice rounds, the press that begins, the clock taken from Session Rules, pauses, the timer at the top left, the line of text and how the game was played (`Played`). `@emb/game-sdk/space` holds the sky and `@emb/game-sdk/random` the fixed-seed order. Rock or Rocket now uses them. Rider on a Storm keeps its own.
- The settings page, and the results with their comparison rules, are one component each. A game adds its own fields and measures.
- The table of shared measures shows only what at least two games of the set measure.

**Signal Keeper**

- **The score is the length that is right half of the time** (the "mean span" of Woods and others, 2016, PMC4700270): half a star below the shortest length played, plus the share of right answers at every length played. It repeated better than the longest route. Below 10 finished tries it is not shown.
- **14 tries, starting with 3 stars.** One star more after a right answer, one fewer after two wrong ones in a row, between 2 and 9.
- **Nine fixed stars and a fixed list of 24 routes for each length.** From many drawn routes the list keeps those with an average line length and an average number of crossings, so tries of one length are about equally hard. The practice has routes of its own.
- **No right or wrong is shown** during the game, as in the study. Only the practice says it.
- **Small lights show how many stars are still to tap.** The answer ends with the last one, so nobody has to press a button to finish.
- **A second tap on the same star is ignored**, because no route uses a star twice. A tap counts for the nearest star within reach.
- **A pause, or a device that stands still, ends the route on the screen.** Another one of the same length replaces it.
- **No new route starts when it would not fit** before the 4 minutes are over, at one second for each tap. The game ends sooner when all tries are done.
- **Finger, pen or mouse only.** Moving a pointer with keys takes too long for a memory game.
- The speed of tapping is recorded but not shown.
- **Eye measuring was added after the game itself** (ADR 0056). The record says when each star was lit, so it can be added.

## Consequences

- No migration.
- Simulated players show that the score finds a player's own length within about a third of a star on average. People have not played it.
- Someone who cannot use a finger, pen or mouse cannot play this game.
