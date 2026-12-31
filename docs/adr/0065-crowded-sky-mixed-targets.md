# ADR 0065 — Crowded Sky: targets that change

Status: Accepted (2026-12-31). The product owner asked that the added shapes can be targets too, and that shapes and patterns be mixed.

## Context

The first part always asked for the striped circle. In the second part the right answer for "striped" and "dotted" was always a circle, and for "star" always a plain star. That was a choice of the first version (ADR 0053), kept when shapes and a sign were added (ADR 0060, 0061), so that every sky is equally hard and two visits compare. It has a weakness: a player can learn three pictures by heart instead of switching between looking for a shape and looking for a pattern.

## Decision

- **A new setting, "Shapes to look for"** (`looks_n`), from 1 to 6 and not more than the shapes in the game. The starting value is 6. 1 is exactly the game from before.
- **First part:** every sky has its own target, a shape with stripes, dots or no pattern. With six skies each shape comes once and each pattern twice. What to look for stands in the middle before the sky, in place of the mark, and on the sign all the time. Still half of the others share the target's pattern and half its shape.
- **Second part:** the sign asks for a pattern, on any shape, or for a shape, with any pattern. Each round still has exactly one right satellite, one or more for every other kind of sign, and the rest plain.
- **Mixed, but the same for everyone.** The mix comes from a fixed seed, like before. A draw by chance on every visit would make one visit harder than another.
- **The record keeps the target** of each sky and the shape of each round. Records without them are read as before.

## Consequences

- No migration. Settings without the number mean 1. Games with another number are not compared.
- The first part now also asks for remembering a new target in each sky. Skies may differ in how hard they are; the total over the six is what counts.
- Whether the game becomes harder has not been tested with people.
- The eyes rest on the picture of the target instead of the mark before each sky. It stands in the same place.
