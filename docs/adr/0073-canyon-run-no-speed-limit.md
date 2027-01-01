# ADR 0073: Canyon Run has no speed limit

Status: Accepted (2027-01-01), at the product owner's request. Changes the fixed speed per level of ADR 0072.

## Decision

- **The car keeps getting faster while the player drives well, and there is no top.** The level sets the speed at the start. After three minutes of good driving it is twice that, and it goes on rising. A crash halves the speed for a moment, as before, and takes away 40% of the good driving that had built it up.
- **The therapist can switch it off** ("No speed limit"), and then the speed stays that of the level, for example to compare races or for a patient who gets dizzy.
- Steering help, grip and the camera grow with the speed, so the car stays on the road in the bends.
- **Obstacles and sign pictures appear at most 125 m and 115 m ahead**, where they can be seen, and never later than 1.4 and 1.3 seconds before the car. So a faster car leaves less time to react.
- Until the player answers, an obstacle keeps aiming at the car. Before, a bend could carry the car past it with no steering at all.
- At high speed an animal can still be there when the next bend begins.

## Consequences

- Reaction times and mistakes depend on how fast the player got. Top speed is among the results and has to be read with them.
- The speed differs between two races at the same level, so comparing them over time needs the speed limit on, or the speed taken into account. To be settled before results are saved.
