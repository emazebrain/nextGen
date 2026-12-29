# ADR 0058 — Challenge Games end at once and close by themselves

Status: Accepted (2026-12-29). The product owner asked for it after playing Rock or Rocket.

## Context

After its last part, each short game kept the screen for 5 to 8 more seconds with one line of text while the timer ran out. Then came a card with a "Done" button that closed by itself after 10 seconds. The product owner saw "The station is safe!" with nothing happening and could not tell whether the game was over.

## Decision

- **A short game ends the moment its last part is over.** There is no waiting time at the end, and the timer reaches 0:00 there.
- **The last card closes by itself after 3 seconds**, also in Rider on a Storm. "Done" closes it sooner. In a set the next game follows; after a single try the results open.
- **What is played and measured does not change.** The objects, their order and their times are the same, so results from before and after are still compared.
- **The lengths shown are now the time that is played**: 3:52 for Rock or Rocket, 3:45 for Switch Station, 3:20 for Crowded Sky, 3:55 for Right on Time and at most 3:55 for Star Route.
- **Signal Keeper still lasts at most 4 minutes.** It ends when all tries are done or no new route fits. A route that waits for an answer keeps waiting until the 4 minutes are over, as before.
- **Session Rules still owns the time.** For the other five short games the app gives it 5 seconds more than they need, so its limit never cuts the last part. The game reports that its content is over, as Rider on a Storm does.

## Consequences

- No migration. A finished game is stored as `completed`, where most short games were stored with the end reason "time up" before. The app treats both the same.
- The settings may fill the whole 4 minutes, because no time is kept for an ending.
- Replaces the ending described in ADRs 0050 to 0055.
