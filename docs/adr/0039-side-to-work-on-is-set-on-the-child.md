# 0039 — The side to work on is set once, on the child

Status: accepted (2026-12-07)

## Context

Background tones and music depend on which side of the brain a child's sessions work on. The side was inferred at
launch: tones took the hemisphere of the first game step (or, in a session of videos only, the side most of a
video's brain regions are on), music switched side step by step, and when nothing could be inferred music fell
back to "right" while tones stayed silent. Three rules, two behaviours, and no single place a therapist could look.
The tone table is keyed on which side is the weaker one for this child, which is a fact about the child.

## Decision

- `patient.work_side` (`left`, `right` or not set), edited on the patient form above the music and tones
  settings and shown on the Details card. New patients start as not set.
- Tones and music both take the side from it, for the whole session, at the clinic and at home. The launch package
  carries `side`; only that side's uploaded tracks travel with the session.
- Not set: no tones and no music. The form says a side is needed when either is switched on without one.
- A step's hemisphere still decides what a game does on screen (palette, timer corner, brain-region filter) and is
  not changed by this. A game step added while assigning a protocol to a child starts on the child's side.
- A video still reports the side of its brain regions to staff; the sound no longer follows it.
- Existing children were given the hemisphere of the first game step of their protocol (migration 0072), which
  is what their tones used before.

## Consequences

- A session that mixes left and right steps keeps one sound throughout; music no longer switches mid-session.
- A session of videos only, including videos with no brain regions, now has tones when the child has a side.
- A child with music switched on and no protocol had music on the "right" fallback; they now have none until a
  side is chosen.
