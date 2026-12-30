# ADR 0065 — Separate home and office protocols

Status: Accepted (2026-12-30). The product owner asked that a therapist can assign templates for home, for the office, or for both, several per patient, and that home sessions cannot be run in the office.

## Context

A patient had one running protocol at a time, marked clinic, home or "mixed" (one list of sessions that could be done in either place). To give something different at home, the therapist had to stop the office protocol.

Clinics are charged for the minutes played in the clinic. Home play adds no minutes: it is covered by the at-home account, one per patient and month (ADR 0025). Until now a therapist could also start a session planned for home.

## Decision

- **Any number of protocols may run for a patient.** Each keeps its own sessions, progress and levels, and is paused or stopped alone. The same game in two protocols has two levels, because children often perform differently at home.
- **"Both" makes two protocols**, one for the clinic and one for home. No new "mixed" protocols are made. Those that exist keep working as they were until they finish or the therapist moves them to one place.
- **The same template cannot run twice in the same place.** The database enforces it.
- **No limit on the number.** From the third in one place, the assign page shows a reminder.
- **Staff cannot start a home session.** The one function behind every staff launch, offline packages included, refuses it (`home_only`), whatever the role. The app shows no Start for it either. A result played by staff is always kept as clinic play, so its minutes are charged, even if the protocol was moved home meanwhile.
- **Moving a protocol between office and home stays possible.** Once in the office, its sessions are run and charged as office sessions.
- **The parent portal lists only what can be done at home.** The next session of every home protocol can be started, in any order between protocols. Appointments made by the clinic are still shown.
- **The home fee is still one per patient and month.** The bill's row covers the days of all the patient's home protocols together.

## Consequences

- `GET /patients/:id/assignment` now sends `assignments`, all of them, beside `assignment`, the first, which older apps read.
- An older app that sends "mixed" when assigning gets two protocols. Changing a running protocol to "mixed" is refused.
- The barrier is by account: someone in the office who signs in to a parent's own account can still start that child's home session. The app cannot tell where a device is.
- Not chosen: linking the two copies made by "both". They share only the name and the template.
