# 0036 — Deleting a patient's record

Status: accepted (2026-12-03)

## Context

Clinics need to remove a child's record: a family leaves and asks for it, or a record was created by mistake.
Two things make this different from deleting a staff member (ADR 0035):

- A child has no email address of their own. The guardian's address is the wrong thing to type as a confirmation:
  one guardian can have several children on the platform, and two children can share a name.
- A clinical record must be kept for as long as medical-record rules require (HIPAA documentation: at least six
  years; records of minors are commonly kept longer under state or national law). `consent`, `therapy_log`,
  `audit_event` and `session_result_raw` are append-only (CLAUDE.md invariant 4).

## Decision

1. **Deletion starts only from inside the child's own record.** There is no "delete" in lists or searches, so the
   record being deleted is always the one on screen. The dialog repeats the child's full name, date of birth and
   guardians so the reader can tell siblings and namesakes apart.
2. **Three steps:** the menu item; what happens and what is kept (with counts); typing the child's full name
   (whitespace and letter case ignored). The server checks the typed name again.
3. **Two people for a therapist.** A therapist on the child's care team can only *ask*; a clinic manager or
   organisation admin approves or declines. A manager's own request is approved at once. Managers and the
   requester get a one-time notice that names the staff member, never the child (invariant 7).
4. **Approval archives the record immediately** and opens a **30-day window** in which a manager can cancel and
   restore it. After that the record is *closed for good*: a trigger refuses to restore it.
5. **Nothing clinical is erased.** A closed record stays in the database, out of everyday view. Nothing is purged
   automatically; a purge after the retention period is a separate decision that needs the period fixed by the
   clinic's legal adviser first.
6. **Created by mistake.** A record with no sessions, consents, reports, protocols or messages can be erased at
   once by a manager. This is the only path that removes rows.
7. The platform admin cannot delete patient records and still cannot see them.

All of it runs in SECURITY DEFINER functions (`app.request_patient_deletion`, `app.decide_patient_deletion`,
`app.cancel_patient_deletion`) that check the caller's role themselves; `app.patient_deletion` has RLS enabled and
forced, readable by the requester and the clinic's managers (migration 0068).

## Consequences

- "Delete" in the interface means "close and keep", and the dialog says so in plain words.
- A guardian's family-area account is not closed by this step; the dialog says that too. Closing portal access for
  a closed record is open work.
- An automatic purge, and a clinic-level list of open deletion requests, are not built.
