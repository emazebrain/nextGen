# 0026 — Statements are append-only snapshots

Status: accepted (2026-11-30)

## Context

A clinic's monthly bill has to stay exactly as it was sent, whatever changes later: a package's prices, a protocol's
setting, a patient's record. The clinic also has to be able to check it line by line (billing design document,
"Monthly cycle" and "What the clinic sees").

## Decision

- A statement (`app.billing_statement`) starts as a **draft**. The platform admin can recalculate a draft, add a
  credit, a one-off charge or a note to it, or delete it. A clinic never sees a draft.
- **Issuing** copies nothing new: the draft already holds a copy of the prices, the month's counts, the lines and
  the items counted (therapists, clinic sessions with their play time, at-home accounts). Issuing gives it a number
  (`EMB-<year>-<sequence>`), a due date (issue day in the clinic's time zone plus the package's payment terms) and
  the clinic's VAT number as it was that day. From then on a trigger refuses any change to the statement except
  voiding it, and any change to its lines and items.
- A mistake is fixed with a **credit** (with a reason the clinic reads), or by **voiding** the statement (with a
  reason) and making a new one. A statement with payments on it cannot be voided until they are taken back.
- **Payments and credits are append-only.** A payment recorded by mistake is taken back by an opposite entry that
  points at it; nothing is edited or removed.
- "Partly paid", "overdue" and "paid" are **not stored**. They follow from the due date and the payments and credits
  recorded, so they cannot disagree with them.
- Drafts are made by the platform admin for a month that is over ("Create drafts"), one per billed clinic, keyed on
  clinic and month: running it again recalculates drafts and never touches an issued statement. Nothing is issued
  automatically.
- **Access.** The platform admin reads and writes everything but gets no patient names: therapist names, per-day
  totals and counts only. A clinic's managers read their own issued and void statements, with the sessions and
  patients behind them, only when billing is switched on for the clinic. The one thing a manager can change is the
  billing contact, through `app.set_billing_contact`.
- **Email.** "Your statement is ready" goes to the billing contact when billing is switched on for the clinic. It
  carries the clinic's name, the month, the number, the amount and the due date, and a link behind sign-in. Each
  email is recorded in `app.billing_notice`.

## Consequences

- The statement number sequence can have gaps (a rolled-back issue). These are statements, not tax invoices.
- A due date cannot be moved on the statement; extensions and payment plans (phase 3) get their own records.
- A daily job that makes drafts on the 1st and sends reminders is phase 3; until then drafts are made by hand.
