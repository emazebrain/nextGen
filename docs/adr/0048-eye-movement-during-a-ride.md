# ADR 0048 — Eye movement during a ride, measured with the device's camera

Status: Accepted for platform admins' own runs (2026-12-26). Not for patients: consent, the lawyer's review and checks on real devices and people are open.

## Context

The product owner asked for eye movement measuring and its results inside Rider on a Storm. The team's test page showed that an ordinary camera can tell left from right looking on a drawn face; nobody has checked it on a person or a tablet yet.

## Decision

- **Off unless switched on, for each ride.** The ride is complete without it.
- **Pictures never leave memory.** MediaPipe Face Landmarker runs on the device. Each picture becomes four numbers and is dropped; there is no recording. Only a summary (about 40 numbers) is stored with the result, and the API refuses anything in it that is longer than a short word.
- **No usage reports.** The library reports usage to Google. The build removes that (`apps/web/no-usage-reports.ts`) and fails if the code it removes has moved. The library, its engine and the model are served from our own address, loaded only when the camera is turned on, and left out of the offline copy of the app.
- **The camera belongs to the app, not the game.** The game stays in its sandbox without camera or network. It says what was on its screen and when; the app matches the two clocks from the game's heartbeats.
- **Left and right only.** A dot at ten places sets the scale. For each object the question is whether the eyes moved at least 45% of the way to it, from straight ahead. Straight ahead is where the eyes rest while the sky is empty, at the start of every sprint; it is not taken from the time around an object, because eyes that follow every object are hardly ever ahead. The same test towards the other, empty side is shown beside it, so the reader sees how much is chance.
- **"Could not measure" is a result.** A lost face, closed lids, too few pictures or a poor dot test never count as not looking.
- **No conclusions.** No attention score, no emotion, nothing about the brain. The card is labelled experimental and says not to use the numbers for decisions.
- **The game comes first.** Reading pictures takes at most a quarter of the time during a ride. On a slow device this leaves too few pictures, and the result says so. (Changed since: the pictures are read beside the game, ADR 0063.)

## Consequences

- Someone who moves in the chair in the middle of a sprint is measured slightly off until the next one starts.
- If both "first thing appears after" and "ride without counting" are near 0, there is no empty sky to tell where straight ahead is, and the objects are then not measured.
- Before any patient: a separate opt-in consent, the lawyer's answer, a check of the model's licence terms for this use, and a comparison with people on iPads, Android tablets and laptops.
- "Time to look" includes the camera's own delay, which differs by device, so it is not comparable between devices.
- Up and down looking is not measured.
