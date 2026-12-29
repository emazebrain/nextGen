# ADR 0056 — Eye movement in the short Challenge Games

Status: Accepted (2026-12-28), as part of building the games from their approved plans. Only for platform admins' own runs with invented patients. Going live is a separate decision, and patients wait for everything ADR 0048 lists.

## Context

The plans ask that every eye measure appears in at least two games. Rider on a Storm had two of them (facing the screen, eyes going to something on the left or right). Following a line had to be built, and time spent looking left, middle and right had to be fitted to the search games.

## Decision

| Measure | Games |
|---|---|
| Facing the screen | Rider, Signal Keeper, Switch Station, Crowded Sky, Right on Time, Star Route |
| Eyes going to one thing on the left or right, beside chance | Rider, Signal Keeper |
| Eyes moving with a line, 0 to 1 | Rider, Right on Time |
| Which third of the screen the eyes were on during a search | Crowded Sky (part 1), Star Route (charts) |

- **Rock or Rocket has none yet.** Its plan adds facing the screen once the camera tests on real devices are back. (Added since: ADR 0062.)
- **ADR 0048 stays as it is**: off unless turned on, pictures never leave memory, the camera belongs to the app, "could not measure" is never "did not look", and no conclusions.
- **A game says what was on its screen and when** (`EyeLog` in `@emb/game-sdk/eyes`): the play itself, moments with only a mark in the middle, single things, screens to search, and the line. The app removes this log before the result is sent. What the log holds decides what is measured.
- **Straight ahead comes from the marks** before each route, sky and chart. Between two marks it moves evenly.
- **Signal Keeper** needs 10 clear pictures a second, because a star is lit briefly. Stars near the middle are left out, and so is a star after one on the same side, because the eyes may already be there.
- **Thirds of the screen** are shown only when the dot check missed by at most 12% of the width.
- **Following the line** is how the left-right movement of the eyes and of the line go together (Pearson correlation, below 0 shown as 0), at the best delay from 0.6 s ahead to 0.6 s behind. The first 3 seconds are left out. It needs 80 clear pictures, and 60% of them clear.
- **An earlier game's eye results stand beside the new ones** only when the games themselves can be compared.
- **The eye results have a box of their own** and never change a game's result.

## Consequences

- No migration. Older rides keep their eye results; they have no line measure.
- Rider's game now also logs its line. Nothing about the ride or its results changes.
- With a slow line and 45 seconds, eyes that wander on their own can reach a low number above 0. The box says so. How high it gets by chance in real people is not known.
- The eyes may follow the ship or the rider instead of the line. A player who steers badly and looks at the ship then gets a lower number.
- Tested with made-up eyes and a drawn face, not with people or on tablets.
- On a slow device the camera part gets few pictures, because the game comes first. The result then says so.
