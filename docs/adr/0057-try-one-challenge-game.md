# ADR 0057 — Trying one Challenge Game alone

Status: Accepted (2026-12-28). The product owner asked for it and approved putting it live.

## Context

New games start outside the set (ADR 0050). To play one, a system admin had to save a draft list in Clinical Rules and then tick "Try the draft settings", a box that is hidden until a draft exists. The product owner could not find it.

## Decision

- **The Challenge Games page lists every game with a "Try this game" button.** It starts that game alone, in the set or not, without a draft.
- **The request names the game (`only_game`).** The server builds a list with that one game and copies the rules into the set, as for any set.
- **It is kept as a trial (`is_draft`)**, because it is not the approved set. The list of games in it has no version. The label "Draft settings" became "Trial" and covers both cases.
- **The game's approved settings are used**, or its draft when "Try the draft settings" is ticked.
- **The choices about the player are shown once, above both ways to start.** The hand and the video game experience are asked for only when a game that needs them is started.

## Consequences

- No migration. The approved set and who approves it do not change.
- The list of sets now names the games in each one.
