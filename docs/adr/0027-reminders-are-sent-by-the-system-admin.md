# 0027 — Billing reminders go out when the system admin sends them

Status: accepted (2026-11-30); sending by the clock was added on 2026-12-01, see ADR 0029

## Context

The billing design document has the system send reminders on its own: before the due date, when a statement becomes
overdue, and a final notice. That needs a job that runs without a signed-in user. Every database access in this
system runs as a signed-in user (`SET LOCAL app.user_id`, CLAUDE.md invariant 3) under row-level security; there is
no system identity, and adding one is a security decision of its own.

## Decision

- The system works out, at any moment, which reminders are due: one per unpaid statement, the furthest stage it has
  reached (reminder, overdue, final notice), from the day counts in the billing settings.
- They are listed on the Billing overview under "Needs you today" and go out when the system admin presses
  "Send reminders". Each is recorded in `app.billing_notice` and is never sent twice for the same stage and due date.
- An email goes only to the billing contact of a clinic that is shown billing; not while reminders are paused for
  the clinic, and not while a promised payment date is still ahead.
- A receipt is sent when a payment is recorded (that happens inside the admin's own request).
- More time is a new record (`app.billing_due_extension`); the newest due date is the one that counts and the stages
  start again from it. The statement itself is not changed (ADR 0026).
- The to-call list and "awaiting your decision" are worked out from the same data and the contact log. Nothing
  restricts a clinic automatically.

## Consequences

- Reminders are late if nobody opens Billing that day. Drafts are likewise made by a button once a month is over.
- To send them by the clock, a later decision must give a scheduled job its own narrowly scoped database identity.
- A clinic can have its own day counts (migration 0058); empty means the platform's.
- With no billing contact set, billing emails go to the clinic's longest-standing active manager
  (`app.billing_contact_email`), and only where billing is shown to the clinic.
