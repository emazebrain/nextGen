# ADR 0071: OPK speeds from 0.5 to 4 Hz in half steps

Status: Accepted (2026-12-31). Changes the speed range of ADR 0044 (1–10 Hz in whole steps), at the product owner's request.

## Decision

- **The speeds offered are 0.5, 1, 1.5, 2, 2.5, 3, 3.5 and 4 Hz**, or off. Hz keeps its meaning: objects crossing the centre of the screen each second.
- **The confirmation above 3 Hz stays**, now for 3.5 and 4 Hz: the usual photosensitivity guidance is to stay under three flashes a second.
- **A speed of 5–10 Hz set before this keeps playing** until somebody changes it: a patient's settings are not changed behind the therapist's back. The patient form still lists that one speed for that patient. The API refuses any new speed above 4 Hz (`opk_speed_too_fast`).
- The OPK library previews at 0.5 to 3 Hz in the same steps.
- Migration 0081 widens the column from `smallint` to `real`, which holds halves exactly.
