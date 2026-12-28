# ADR 0053 — Crowded Sky

Status: Accepted (2026-12-28). The product owner approved building the game from its plan. Going live is a separate decision.

## Context

Crowded Sky is the set's main game for finding things among look-alikes, and its second game for changing rules. It is the fifth Challenge Game and uses the shared parts of ADR 0051.

## Decision

- **Two parts.** Six skies of 15 seconds, each with 48 satellites of which 16 are targets. Then 30 rounds of 3 seconds in which a sign says which one of 12 to tap, and the sign changes in 15 of them.
- **A target of the first part needs two features together**, striped and round. Half of the others share its pattern and half its shape.
- **In the second part every round has one satellite for each sign**, so the sign cannot be ignored. The sign shows half a second before the satellites. The first round counts as "stayed the same", because its sign was shown during the instructions.
- **Both sides of the screen get equally many of everything**, and the upper and lower halves get equally many targets on a wide screen.
- **Satellites stand still on a loose grid.** They never touch and never reach across the middle. A tall screen gets fewer columns. They are about 12 mm wide on a common tablet and smaller on a phone.
- **A tapped satellite gets the same ring whether it was a target or not.** Tapping it again changes nothing. A tap counts for the nearest satellite within reach.
- **Found targets and wrong taps always stand together**, because someone who taps everything finds everything.
- **The next sky comes at the same moment for everyone**, so that a gap between the sides can show. In the practice, the sky ends as soon as all four are found.
- **An interrupted sky stays on the screen but is not counted**, so nobody waits in front of an empty one. An interrupted round is taken away.
- **No time is shown for the second part when fewer than 80% are right**, as in Switch Station. Its time is not in the table of shared reaction times, because it includes searching.
- **The results say that chance is not known for the targets found.** For the second part they give the size of a chance difference.
- **Finger, pen or mouse only.** Moving a pointer with keys takes too long.
- **Eye measuring was added after the game itself** (ADR 0056). Every satellite's place is recorded, so it can be added.

## Consequences

- No migration.
- The table of shared measures can now show "how many of how many" beside times.
- `@emb/game-sdk/rules` holds the order of changing rules and `@emb/game-sdk/shapes` the shapes and patterns, both shared with Switch Station.
- People have not played it.
