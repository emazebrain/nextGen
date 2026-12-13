# 0042 — Clinic discounts

Status: accepted (2026-12-13)

## Context

The platform admin wants to lower one clinic's price for a while: a launch offer, a goodwill gesture, a negotiated
rate. Until now the only tools were a permanent percentage on a whole package (every clinic on it) and a credit
added by hand to one draft statement. Design: `docs/superpowers/specs/2026-12-13-clinic-discounts-design.md`.

## Decision

- **A discount is a record on one clinic** (`app.clinic_discount`, migration 0073), not on a package. It applies to
  one charge — therapist licences, minutes, at-home accounts, or the whole statement — as a percentage, a fixed
  amount per month, or free units (not on the whole statement). It runs from a first month for a number of months,
  or until stopped.
- **One live discount per clinic and charge in any month.** Up to four can run together.
- **Never edited.** A discount can be stopped (its last month brought forward) or, while no issued statement carries
  it, removed (kept and marked). A trigger refuses every other change and any delete.
- **Order of calculation** (`@emb/billing`, `statement(prices, counts, discounts)`): each charge, with the clinic's
  discount on it directly underneath; the package's own percentage; the clinic's whole-statement discount; the
  package's minimum. A discount never takes off more than the charge it applies to; one that takes nothing off leaves
  no line. Each line is rounded to the cent once, half up.
- **Free units are worth their price.** Free therapists and at-home accounts are worth that many units; free minutes
  are the first chargeable minutes of the month at their own step prices. The steps still count every minute.
- **An issued statement never depends on the table.** Each discount line stores a copy of its discount
  (`billing_statement_line.discount`). A new discount cannot start in or before a month with an issued statement,
  and a discount cannot be stopped before a month whose issued statement carries it. Drafts are recalculated when a
  clinic's discounts change.
- **Access.** Only the platform admin reads or writes the table (RLS). A clinic's managers get the month's discounts
  for their estimate through `app.billing_discounts_for`, which checks `app.can_see_clinic_billing` and returns no
  reason and no names. The clinic reads the label on its statement; the internal reason never leaves the admin API.
- **A calendar period.** A month with no statement (not billed yet) still uses up one of the discount's months.

## Consequences

- The estimate a clinic sees, the draft and the issued statement use the same function, so they cannot disagree.
- An unused part of a fixed amount is not carried to the next month; a credit does that.
- If a package has a minimum fee, the minimum can cancel part of a discount; the admin screen warns.
- Timed discounts on a package (a promotion for all its clinics) are not built.
