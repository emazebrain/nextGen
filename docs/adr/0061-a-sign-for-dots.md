# ADR 0061 — Crowded Sky: the sign also asks for dots

Status: Accepted (2026-12-29). The product owner asked for it.

## Context

In the second part the sign asked for "striped" or "star". The satellites that no sign asked for were all dotted, so a sign for dots would have had many right answers.

## Decision

- **A third sign, "Dotted".** A new setting, "Different signs", is 2 (striped and star) or 3. The starting value is 3.
- **Every round still has exactly one right answer for each sign.** With 3 signs, a round holds one striped, one dotted and one star. The other nine have no pattern, and so does the star.
- **The three signs come about equally often**, with the same number of changes as before. After a change, either of the two others can follow.
- **What the two other signs ask for stands one on each side**, so it gives no hint about the side of the right one.
- **The practice has all three signs**, and the first card shows them.
- **The results** count a tap on what any other sign asks for separately from a tap on a plain satellite, as before.
- **With 2, the rounds are exactly the ones from before.** Settings and results without the number mean 2.

## Consequences

- No migration. Games with a different number of signs are not compared.
- The dotted round satellite is something to leave alone in the first part and can be the right answer in the second.
- With 2 signs, a player who only follows one gets half right; with 3, a third.
- The change has not been tested with people.
