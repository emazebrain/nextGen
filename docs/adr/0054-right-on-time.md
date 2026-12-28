# ADR 0054 — Right on Time

Status: Accepted (2026-12-28). The product owner approved building the game from its plan. Going live is a separate decision.

## Context

Right on Time is the set's second game for steering (after Rider on a Storm) and for holding back (after Rock or Rocket), and the second one that shows two halves of steady play. It is the sixth Challenge Game and uses the shared parts of ADR 0051.

## Decision

- **45 seconds of following a line, then 120 gates**, one every 1.5 seconds. 90 open and 30 close, half of each in each half, with one to six open gates between two closed ones. The course is the same in every game.
- **Every gate looks the same until 0.7 seconds before the ship arrives.** Then it opens or closes. If a closed gate did nothing, the player could simply wait for a change, and there would be nothing to hold back.
- **Open and closed gates differ in shape**, not only in colour. A press looks the same at both, and only the practice gives hints.
- **A press answers a gate from 0.15 seconds after its change until 0.4 seconds after the ship arrived.** A press sooner than that at a closed gate, when the open gate before it had no press, is "unclear" and not held against the player. The settings refuse a pace at which one gate's time runs into the next one's change.
- **The line swings slowly across about two thirds of the width**, with its next two seconds in view. The measure is the average distance from it, as a part of the width. The first 3 seconds, and 2 seconds after a pause, are not measured.
- **The ship goes where the finger or the mouse is.** A controller stick moves it at a steady speed. Games steered in different ways are not compared. Arrow keys do not steer, so a keyboard alone is not enough for this game.
- **How early or late the presses came is shown as an extra number** with a note that it includes the device's own delay. Games on different devices are not compared anyway.
- **The two halves stand side by side as a description**, because no study shows that a difference between them repeats for one person.
- **Eye measuring was added after the game itself** (ADR 0056). The line's place and time are recorded, so it can be added.

## Consequences

- No migration.
- The table of shared measures also shows the distance from the line, and presses where the player should have held back.
- Whether 1 closed gate in 4 at this pace brings a strong enough wish to press has to be seen with players. The plan calls this the thinnest second source in the set.
- People have not played it.
