# ADR 0049 — Rider on a Storm, version 2: a line to follow, obstacles in the way, one warning time

Status: Accepted (2026-12-28). The product owner approved these three changes to the ride, which only platform admins can play, with invented patients.

## Context

In the planned set of Challenge Games every attribute is checked in at least two games. Rider on a Storm is the main game for steering and the second one for reaction speed and steadiness. The first version gave 10 to 25 usable reactions, because most obstacles were not in the rider's way; its warning time got shorter as the ride got faster; and "obstacles avoided" has no research behind it as a steering score.

## Decision

- **The ride opens with a line to follow, 45 seconds.** Straight, empty path, fixed speed, and a camera that stands still, so only the line and the rider move across the screen. The path is wider there and the line swings over at least half the screen. The score is the average distance from the line as a share of the width of the path. The first 3 seconds do not count. The ride is now 4:45.
- **48 obstacles before the extra sprint, planned 24 on each side.** The tokens lead the rider to the planned side, and the obstacle then appears beside the rider wherever they are, so it is always in the way. Someone who ignores the tokens and stays on one side therefore meets more of them there; the results show how many there were on each side.
- **An obstacle appears 2 seconds before the rider reaches it, at any speed.**
- **The hand is at rest when it appears.** Tokens and helpers are visible only between passing one obstacle and seeing the next, and end in a straight line. A ramp now jumps over that gap; it used to jump over an obstacle, which took away a reaction.
- **A reaction is clear** when the move that takes the rider out of the way began at least 0.1 seconds after the obstacle appeared. It is timed from where the move began. Being on the move already, or a pause, gives no time.
- **Fewer than 40 clear reactions: no number for how much they vary.** The number of clear reactions always stands beside the time.
- **The extra sprint is left out of the summary**, because only a quick answerer reaches it.
- **Rides are compared only within one way of steering** (finger, mouse, pen, keyboard, controller). A ride with more than one way is not compared.
- The new numbers are settings: the line's length and speed, the number of obstacles and the warning time.

## Consequences

- Rides from version 1 are never compared with new ones: their settings differ. They can still be opened.
- Rules or drafts for this game saved before this change lack the new numbers, so they are not played. The starting values are used, marked as not approved, and the settings page fills in what is missing for a new draft.
- Without the ride without counting, only 44 obstacles fit with a 2-second warning. The settings page says so.
- Whether real riders give 40 clear reactions, and whether the numbers repeat from one visit to the next, is not known until people have played it.
- Eyes following the line are not measured yet. The opening is left out of the eye figures, because eyes on a moving line are not looking straight ahead.
