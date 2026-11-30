# 0024 — Only therapists run sessions

Date: 2026-11-30 · Status: accepted

## Decision

Starting a patient's session requires the **therapist** role in the patient's clinic. A clinic manager or an
organisation admin still sees patients, plans, calendars and reports, but cannot start a session. A manager who
also treats patients is given the therapist role in the clinic as well (a user may hold both).

The check is on the server (`loadLaunchRows` answers `therapists_only`, 403), so it also covers sessions prepared
for offline devices. The web app hides the Start buttons for users without the role. Guardians starting home
sessions are unaffected (their own door, ADR 0021).

## Why

The owner's rule: clinic managers do not treat. It also matters for billing (ADR 0025): the clinic pays a licence
per therapist who was active in the month and managers are free, so a manager running sessions would be an
unlicensed therapist.

## Consequences

- A clinic whose only user is a manager cannot run sessions until someone holds the therapist role.
- `app.can_treat_patient` is unchanged: managers keep assigning protocols and editing plans.
