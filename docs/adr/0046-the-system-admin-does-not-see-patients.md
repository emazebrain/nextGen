# 0046 — The system admin does not see patient details

Status: accepted (2026-12-23)

## Context

ADRs 0033 and 0036 say the system admin never sees a patient. The database said otherwise: rules added in migrations
0022 and 0023, and kept through 0036 and 0041, let the admin read and edit every clinic's patients, guardians, care
teams, consents and consent requests. The patients list has no check of its own and relies on those rules, so the
admin's Patients page listed every patient on the platform. Game results, protocols and messages were already closed.

Running the platform (clinics, staff, prices, videos, templates) does not need a patient's name. The product owner
decided (2026-12-23) that the system admin must not be able to see patient details.

## Decision

- **Migration 0076 removes the admin from every rule on** `patient`, `guardian`, `guardian_patient`,
  `patient_care_team`, `consent`, `consent_request` and `portal_invite`, for reading and for writing.
- **Family-area accounts** (`app_user.kind = 'guardian'`) are closed to the admin as well: they hold a guardian's, or
  an adult patient's, name and email. Staff accounts stay.
- **The clinic's own bill** lists patients by session and by home account. Those two addresses now answer only to the
  clinic's managers and organisation admins. The admin's own billing pages show counts, therapists and days.
- **Access comes from the role, not the person.** An admin who is also a manager or therapist of a clinic sees what
  that second role allows. To keep an account away from patients, give it no clinic role.
- The menu leaves out "Patients" for someone who is only a system admin.

## Consequences

- A statement's stored items hold the patient's internal id (no name). The admin's role can still read those rows
  because the billing job, which runs as a system admin (ADR 0029), writes them. No admin page shows them.
- If support ever needs a patient's record, that is a separate feature: temporary, with a reason, and recorded.
- Whoever holds the database password or the hosting accounts can still read everything; no rule here covers that.
