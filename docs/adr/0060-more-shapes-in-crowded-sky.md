# ADR 0060 — Crowded Sky: more shapes

Status: Accepted (2026-12-29). The product owner asked for shapes other than star and circle.

## Decision

- **Four more shapes**: triangle, square, heart and diamond, next to round and star. A new setting, "Different shapes", says how many are used, from 2 to 6. The starting value is 6.
- **What to look for does not change.** The target of the first part is still striped and round, and the signs of the second part still ask for "striped" or "star". The added shapes are never a target.
- **First part:** every other satellite still shares one feature with the target. The striped ones, which were all stars, now take turns among star and the added shapes. The dotted ones stay round.
- **Second part:** the ten plain satellites, which were all round, take turns among round and the added shapes, always with dots. There is still exactly one striped one and one star, so each sign has one right answer.
- **With 2 the game is exactly the one from before.** Settings and results without the number mean 2.

## Consequences

- No migration. Results from before are not compared with games of 6 shapes, because the search is a different one.
- ADR 0061 adds a sign for dots to the second part, and the plain satellites then have no pattern.
- The look numbers 0 to 3 in stored results keep their meaning; the added ones are 4 to 11.
- Whether more shapes make the search harder in this game has not been tested with people.
