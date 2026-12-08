# 0040 — Game objects selection by hemisphere, shared by every game

Status: accepted (2026-12-08)

## Context

In My Skin chooses its pictures by a table the product owner set on 2026-11-23: every picture category belongs to
one hemisphere, and a session shows the categories of the hemisphere its step runs as. On 2026-12-08 the product
owner made that table the standard for all future games, under the name "game objects selection by hemisphere",
and asked for a second game (Coming Closer) to use it. The table, the pictures and the code that deals them lived
inside In My Skin, and games may import only `@emb/game-sdk` (CLAUDE.md invariant 6).

## Decision

- The table, the picture list, the pool (`poolFor`) and the shuffled bag (`PictureBag`) move into the SDK as
  `@emb/game-sdk/objects`, with the picture files, the import scripts and `PICTURES.md` beside them.

  | Left hemisphere | Right hemisphere |
  |---|---|
  | flat objects, cartoon faces, letters, numbers, operations, cartoons, everyday objects | 3D objects, shapes, sports, road signs, arrows |

- A game takes its pictures from there by **the hemisphere its step runs as** (the step's side, or the brain-region
  row's). The therapist can fix one category on the step. Letters follow the patient's language.
- The import-rule test (invariant 6) allows `@emb/game-sdk/objects` as part of the SDK. Nothing else is opened up:
  the module is pure data and pure functions, with no network and no storage.
- The table is written out in full in a runtime test, so changing it is deliberate and visible in review.
- In My Skin reads the shared copy; its behaviour is unchanged.

## Also decided with Coming Closer

- It is the first game to use the brain region's **rotation** setting (from difficulty 5; upright exactly at the
  fit). With no region, the turn follows the table's own pattern: clockwise for the right hemisphere,
  counter-clockwise for the left.
- Its results lead with the picture's size at the stop, not with milliseconds, and it sends one mark per round
  (`stops`) for the therapist's stop strip. See `docs/superpowers/specs/2026-12-08-coming-closer-design.md`.

## Consequences

- Each game's frame carries the pictures it can show, as In My Skin's already did; two games now bundle the set.
  Loading pictures per category on demand is open work, as it was.
- Real-life faces and photographs are still missing from the table's source pictures, for every game.
- The side that picks pictures is the step's, not the patient's "Side to work on" (ADR 0039), which drives tones
  and music only. A step on the other side shows that side's pictures.
