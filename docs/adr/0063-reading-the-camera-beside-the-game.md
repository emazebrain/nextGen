# ADR 0063 — Reading the camera beside the game

Status: Accepted (2026-12-29). The product owner asked for 24 to 30 camera pictures a second.

## Context

The camera was already asked for 30 pictures a second. The app could not read them all: the reading shared one line of work with the page, so ADR 0048 let it have at most a quarter of the time during a game. A device that needs 20 ms for a picture then reads 12 a second.

## Decision

- **The pictures are read in a worker of their own**, beside the page and the game, one at a time. Pictures that come while one is being read are skipped, never queued.
- **On the processor, not the graphics chip**, because that chip draws the game.
- **Up to 30 a second.** The worker works at most 80% of the time during a game, so a device that needs up to about 24 ms for a picture reads them all.
- **Where a browser can't do this**, the page reads as before, with the quarter of the time.
- **What is measured does not change**, nor the least number of pictures each measure needs. Nor does privacy: the picture goes from the page to the worker on the same device and is dropped there. The cut of MediaPipe's usage reports is applied to the worker's build too.

## Consequences

- On the test computer, which has no graphics chip, a whole Rock or Rocket went from 1 picture a second to 14, and fewer of the game's own pictures came late (57% instead of 70%). These are single runs on one machine. What iPads, Android tablets and laptops reach has to be tried on them; the results show the number.
- An ordinary camera often drops to 15 or so in a dim room by itself. No software changes that.
- A longer game with the camera uses more battery than before.
- Two versions of the engine are in the build, for the worker and for the page. A device downloads the page's one only if the worker fails.
