# ADR 0052 — Switch Station

Status: Accepted (2026-12-28). The product owner approved building the game from its plan. Going live is a separate decision.

## Context

Switch Station is the set's main game for changing between two rules: boxes arrive one at a time, and a sign says whether to sort them by shape or by pattern. It is the fourth Challenge Game and uses the shared parts of ADR 0051.

## Decision

- **The main result is how many boxes are sorted right when the rules mix.** The time of right answers stands beside it. The game has no score for "time lost by switching", because that difference repeats poorly for one person. Boxes after a change and boxes after no change are listed side by side.
- **No time is shown when fewer than 80% of a group are right**, so quick guessing never looks like quick switching.
- **Every box has a different answer under each rule.** A square always has dots and a round one stripes, so the sign cannot be ignored.
- **12 boxes with each rule alone, then 60 with mixed rules**, one every 2.5 seconds. Half of the mixed boxes follow a change. Rules, sides, and sides after a change are all equally frequent.
- **The order is the same in every game**, so two games are equally hard. The practice has an order of its own.
- **The sign comes 0.4 seconds before the box**, with a picture and a word. Shape and pattern never depend on seeing colours.
- **Left stays left in Hebrew.** The bins are places on the screen, so the picture isn't mirrored.
- **No right or wrong is shown** in the game. In the practice, a box in the wrong bin brings the words "Look at the sign".
- **Tap anywhere on a half of the screen, or press an arrow key or a controller button.** The way of answering is recorded, and games answered in different ways are not compared.
- **A box that a pause or a stalled device touched is left out.**
- **Its times join the table of shared measures** as a third source of reaction speed. They have no left and right there, because the sides are bins and not where something appeared.
- **Eye measuring was added after the game itself** (ADR 0056).

## Consequences

- No migration.
- `@emb/game-sdk/stats` holds the middle value, the spread and the size of a chance difference, which Rock or Rocket had on its own.
- People have not played it.
