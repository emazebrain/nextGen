# ADR 0062 — Rock or Rocket: facing the screen, and nothing more

Status: Accepted (2026-12-29). The product owner asked for eye measuring in this game.

## Context

Rock or Rocket was the only Challenge Game without the camera. Its plan held it back until the camera tests on real devices were in (ADR 0056). They are not in yet, but the other six games already measure the eyes, marked as experimental.

The approved plan also says what is right for this game: facing the screen, and no direction of looking. The objects are close to the middle, a new one comes about every second, and many players see them without moving their eyes. The first card asks the player to keep the eyes on the station.

## Decision

- **Rock or Rocket measures how much of the time the player faces the screen**, with the same camera check, limits and rules as the other games (ADR 0048, 0056). It is off unless turned on.
- **No left or right looks.** On a wide screen half of the objects are 7 to 8% of the screen width from the middle, nearer than the 12% the analysis needs. The others are only 18 to 20% away and there for 0.9 seconds. Not looking at an object also means nothing here, because the player is asked to look at the station. A number would look exact and would not be.
- **The app says so.** With the camera on, the list marks the games that only measure facing the screen, Rock or Rocket and Switch Station. Their results explain why.
- **The game itself does not change**: same objects, same times, same measures.

## Consequences

- No migration. Earlier games have no eye results and stay comparable.
- All seven games can use the camera now, so "No eye measuring" is gone.
- Measuring where the eyes go would need another picture: objects further out and longer on the screen. That would change what the game measures, so it is not done here.
- Tested with made-up eyes and a drawn face, not with people or on tablets.
