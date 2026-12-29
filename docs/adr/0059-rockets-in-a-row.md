# ADR 0059 — Rock or Rocket: several rockets in a row

Status: Accepted (2026-12-29). The product owner asked for it after playing the game.

## Context

A rock always came between two rockets, so a player could learn that the object after a rocket is a rock.

## Decision

- **A new setting, "Most rockets in a row"**, from 1 to 4. The starting value is 1, and with it the order of objects is exactly the one from before in every mix with at least two rocks to a rocket.
- **Above 1, single rockets and rows are mixed.** The rockets of a block are divided into rows of the longest length allowed, one shorter and so on down to one, then again until none are left. The rows are shuffled with the game's fixed seed, so everyone gets the same order.
- **Everything else stays**: the number of rocks and rockets, the length, equal quarters, and no place used twice in a row. The limits on the rocks in between now count from row to row.
- **One row comes in the warm-up**, which does not count, so nobody meets it for the first time in a counted block. The practice is unchanged.
- **Each rocket is judged alone.** The results do not yet separate the first rocket of a row from the later ones.
- **The setting is a promise.** Settings with too few rocks to keep the rockets apart are refused. Before, such mixes let rockets follow each other without saying so.
- **Older settings and results lack the number and mean 1.** They are compared with games played with 1 now, except in mixes with fewer than two rocks to a rocket, where the old order could already have rows.

## Consequences

- No migration. Approved lists stay valid.
- Games with a different number here are never compared with each other.
- How rows change holding back in this game has not been tested with people.
