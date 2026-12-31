# ADR 0068 — Library cards: a snapshot of the game and its three focuses

Status: Look "A: Picture on top" chosen by the product owner from three samples (2026-12-31). Going live needs their yes, and the focuses still need Dr. Hirsh's check.

## Context

The cards showed an icon, which says little about a game. The product owner asked for a snapshot of each game and its three leading focuses, or brain areas.

## Decision

- **A snapshot of the real game**, zoomed in on the action: a whole game screen is mostly empty at card size. The files are in `apps/web/src/games/cards/` (800 × 450 WebP). A game that shows words gets one per language (`<id>.he.webp`). Retake one when its game's look changes.
- **Three focuses, the main one first**, in `games/cards.ts`. Each must be a skill in the game's manifest (a test checks), in shorter words. Colour marks the kind: memory, attention, perception, thinking and control, movement and timing.
- **"Go/no-go" only for Echo Keys**, marked optional, because its go/no-go balls start switched off. Holding back elsewhere is "Impulse control".
- **No brain areas on the cards.** Five of the twelve games list none, the lists have not been checked by the clinical advisor, and the lawyer's answer on brain claims is open. The game pages keep the areas they already showed.
- **A filter by focus** (asked for by the product owner, 2026-12-31), under one button above the games. It uses the three focuses on the cards, so a card always shows why it matched. Choosing several shows games with any of them; "Impulse control" also finds go/no-go. The choice is kept in the address, so it survives opening a game and going back. The OPK library is not filtered: it has no focuses.

## Consequences

- A new game needs a snapshot and three focuses before its test passes.
- The snapshots are not kept for offline use: the Library is not an offline screen.
