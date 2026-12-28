# ADR 0055 — Star Route

Status: Accepted (2026-12-28). The product owner approved building the game from its plan. Going live is a separate decision.

## Context

Star Route is the set's second game for memory for places (after Signal Keeper) and for finding targets (after Crowded Sky). It is the seventh and last game of the set and uses the shared parts of ADR 0051.

## Decision

- **Five charts of 14 seconds, then up to 2:27 of searching for hidden fuel** in rounds of 4, 4, 6 and 8 stars. The game is over sooner when all rounds are done. Everything is the same in every game.
- **A fuel sign is a drop with a line in it.** Each of the other signs differs from it in one thing: no line, upside down, or round. 40 signs stand in four rows, and both sides of the chart get the same signs.
- **Every star gives fuel once.** The player opens stars until they find it, then the next fuel is somewhere else. All stars look the same and nothing marks a used one. A small tank shows how much was found.
- **A return is opening a star that already gave fuel**, counted once in each search. Opening any star a second time in the same search is counted separately. The two never count the same opening.
- **No memory result with fewer than three finished rounds.** When the fourth is not finished, the result says that it covers three.
- **Speed is not scored in the memory part.**
- **The settings refuse more stars than fit** at 2.5 seconds for each opening of someone who never goes back.
- **A sign that was marked looks the same whether it was right or not.** Only the practice gives hints.
- **An interrupted chart stays on the screen but is not counted.** An interrupted round goes on and is marked. A game with a pause is not compared with another one.
- **There are always four rounds.** The clinical lead sets their sizes, from 3 to 10 stars.
- **No planning score**, because planning puzzles repeated poorly in the research.
- **The results say that it is not known how large a change can be chance**, for charts and for memory.
- **Finger, pen or mouse only.**
- **Eye measuring was added after the game itself** (ADR 0056). Every sign's place is recorded, so it can be added.

## Consequences

- No migration.
- The table of shared measures now covers every attribute of the plans. For memory it shows two different numbers, how many stars in order and how many returns, and says that they are not expected to match.
- `@emb/game-sdk/places` holds "the thing nearest to a tap", shared with Crowded Sky.
- People have not played it. The try-out has to show that slower players can finish.
