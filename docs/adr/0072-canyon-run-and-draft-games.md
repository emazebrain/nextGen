# ADR 0072: Canyon Run, and games that are still being built

Status: Accepted (2027-01-01), at the product owner's request ("start building it").

## Context

The product owner asked for a new, more realistic kind of game: a desert car race in warm colors, for regular protocols at the clinic and at home, in its own Library group. A speed boat version in cold colors comes later. Clinical choices in it (direction of the bends, go/no-go in the warm version, the animals) still wait for the clinical lead, so the game has to be playable by the team before it is open to clinics.

## Decision

**Draft games**

- A game can be registered as a draft (`DRAFT_GAMES` in the web registry). Only platform admins see it. The API's list of games does not have it, so no protocol can contain it, and nothing it measures is saved. Opening it to clinics means moving it to the normal lists, in a change of its own.
- Its results are shown once, straight after the race, on the same device.

**The game (`games/canyon-run`)**

- The rules (`engine.ts`, `road.ts`, `metrics.ts`) have no clock, no randomness of their own and no drawing, and are tested alone. Session Rules own time and lives; the clock starts at the first steering move. A life is lost by running into an obstacle.
- Everything on the screen is drawn by our own code with `three`. Nothing was bought or downloaded.
- Only the warm version exists: `capabilities.hemispheres: ["left"]`. This new optional field says which trained hemispheres a game can be used for; without it a game serves both.
- Other cars are passed by avoiding obstacles and reacting well to signs, not by luck. Bumps and dust only: no weapons, and nobody is hurt.
- Signs are go/no-go: press for one picture, hold back for the other. Every ten signs hold the chosen share of "hold back", so that the two halves of a race can be compared. The time to press counts from when the sign lights up.
- Animals (coyote, fox, wild horse, vulture) run beside the road and never on it, off at levels 1 and 2 unless switched on. Steering and signs are measured with and without an animal on the screen, which needs no camera.
- The player's own car has no flag: it hid the left side of the road.

**Eye movement** is optional and off by default. It uses the camera steps of the Challenge Games (ADR 0063, 0070), moved to `challenge/eye/stages.tsx`. The camera tells left from right only, so the results say whether the eyes went to the animal's side, not that they looked at the animal.

**Xbox controller**: a game that lists the input `gamepad` gets it from the runtime: A presses the button on a card, Start pauses. The game's frame is allowed to read the controller.

## Consequences

- The manifest names no brain areas until the clinical lead has checked them.
- Not tried yet: a real graphics card, a large TV, a real Xbox controller, a real face in front of the camera.
- Before it opens to clinics: the clinical lead's approval, the API's game list, saved results in reports, and for the camera a consent, the lawyer's answer and a license check.
