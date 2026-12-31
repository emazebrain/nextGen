# ADR 0066 — Rock or Rocket: rows of every length, equally often

Status: Accepted (2026-12-31). The product owner set two rockets in a row and saw two nearly every time.

## Context

ADR 0059 mixed single rockets with longer rows, but divided each block starting from the longest. With 2 in a row a game had 13 pairs and 8 single rockets, and it began with one pair in the warm-up and three more before the first single one.

## Decision

- **Every length from 1 up to the chosen number comes about equally often** over the game. The lengths in a block no longer have to be the same in every block.
- **The order is mixed**, and the same length comes at most twice one after the other wherever the numbers allow it.
- **The warm-up shows a single rocket first and then two together.**
- **Still the same order for every player and visit**, from the fixed seed. The numbers of rocks and rockets and the length do not change.
- **With 1 nothing changes.** Settings that were accepted stay accepted: where the rocks are too few for more rows, the old division is used.

## Consequences

- No migration.
- Games played with more than 1 in a row between 2026-12-29 and this change had another order, and are still compared with new ones of the same settings. Only system admins could play then, with invented patients.
