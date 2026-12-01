# 0028 — Restricting and suspending a clinic, and payment plans

Status: accepted (2026-12-01)

## Context

The billing design document ("Restricted and suspended", "Set up a payment plan") gives the system admin two answers
to non-payment that stop short of cutting a child off mid-protocol, and one that does not. Until now only a whole
organisation could be suspended.

## Decision

**Account state, per clinic** (`clinic_billing.account_state`, migration 0056)

- `active`, `restricted` or `suspended`. Only the platform admin changes it, always with a reason; every change is
  kept in `app.billing_account_event` (append-only). Nothing changes it automatically, in either direction: a clinic
  with nothing overdue any more is *offered* for reactivation on the Billing overview.
- Restricted: adding a patient and assigning a protocol answer `clinic_restricted`. Everything else runs as normal.
- Suspended: the same, and starting a session answers `clinic_paused`, in the clinic, on an offline device and at home.
- Results of sessions already played are still accepted (invariant 8), records stay readable, and the clinic's
  Billing section stays open. Other clinics of the organisation are not touched.
- The API enforces this at those three points and asks `app.clinic_account_state(clinic)`.
- What people are told: managers, that it is because of an unpaid statement (with a link when billing is shown to
  the clinic); therapists, only what is paused; families, only that sessions are paused and to contact the clinic.
  The reason the admin typed is read by platform admins only.

**Payment plans** (migration 0057)

- A plan splits what is left to pay on an issued statement into dated instalments that add up to it exactly.
- While a plan is live, the statement's due date is the first instalment the payments have not yet covered
  (`app.statement_due`). So reminders, "overdue", the to-call list and the decision list follow each instalment as
  they follow a statement, with no second mechanism.
- Payments stay on the statement and cover instalments in order. Instalments are fixed; a plan is ended with a
  reason, or replaced by a new one for what is left. One live plan per statement.
- The due date that counts is, in order: the plan's next unpaid instalment, the newest "more time" (ADR 0027), the
  statement's own due date.

## Consequences

- A suspended clinic can still edit records; "read-only" from the design document is not enforced beyond the blocks
  above.
- No email is sent when a clinic is restricted, suspended or reactivated; staff are told in the app.
