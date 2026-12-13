# Clinic discounts — design

Date: 2026-12-13 · Status: approved by the user 2026-12-13; built (see "As built")

## Why

The platform admin wants to give one clinic a lower price for a while: a launch offer, a goodwill gesture, a negotiated
rate. Today the only tools are a permanent percentage on a whole package (every clinic on it) and a credit added by
hand to one draft statement. Neither can say "20% off therapist licences for three months for this clinic".

## Goals

- A discount belongs to **one clinic**.
- It applies to **one charge**: therapist licences, minutes, at-home accounts, or the whole statement.
- It is a **percentage**, a **fixed amount**, or **free units** (free minutes, free therapists, free at-home accounts).
- It runs for **one month, a number of months, or until stopped**.
- The clinic sees it as its own line on the statement, with the full price above it.

## Not in this change

- Discounts on a package (timed promotions for all its clinics). The package keeps its permanent percentage.
- Carrying an unused fixed amount to the next month. A credit already does that.
- Coupon codes, automatic rules ("after 12 months, 10% off"), discounts on a single patient or therapist.

## Must never happen

- An issued statement changing because a discount was added, stopped or edited later.
- The estimate a clinic sees during the month disagreeing with the statement it gets.
- A discount making a charge, or the statement, negative.

## Approaches

1. **A discount record per clinic, applied by the billing arithmetic** (chosen). One table; the pure `@emb/billing`
   module takes the month's discounts next to the price list and produces the lines. The calculator, the running
   estimate and the monthly close all use the same function.
2. **A private package version per clinic.** No new concept, but a three-month offer means creating and later undoing
   a package by hand, the clinic never sees what it saved, and free units cannot be expressed.
3. **Automatic credits on each draft.** Reuses credits, but a credit is a payment-side entry: it would not appear in
   the estimate, and percentages would have to be recalculated every time a draft is recalculated.

The user chose: one discount per charge at a time; all three forms for minutes; all three forms for licences and
at-home accounts; per clinic only.

## The rules

A discount has:

| Field | Values |
|---|---|
| Applies to | `licence` · `minutes` · `home` · `total` |
| Form | `percent` (0–100, two decimals) · `amount` (whole cents per month) · `free_units` (whole number; not for `total`) |
| First month | the first day of a month, not before the current open month |
| Months | 1 or more, or empty = until stopped |
| Label | up to 80 characters; the clinic reads it on the statement |
| Reason | up to 500 characters; only the platform admin sees it |

- **One per charge.** A clinic cannot have two discounts on the same charge whose months overlap. Up to four can run
  in the same month (licences, minutes, at-home, whole statement).
- **Stopping** sets the last month; it cannot be earlier than the month after the latest issued statement that used
  the discount. A discount that has not started yet can be removed. Nothing else about a discount is edited: to change
  it, stop it and add another. Every add, stop and removal goes to the billing log.
- **A month with no statement** (not billed, before the billing start) still uses up one of the discount's months.
  *(My call: the period is a calendar period, which is what "for three months" means on paper.)*

### Order of calculation

1. Licences, minutes and at-home accounts are priced from the package as today.
2. **Free units** come off first:
   - free minutes are added to the package's included minutes, so they are the first (dearest) minutes of the month;
   - free therapists and free at-home accounts lower the number charged, never below zero.
   The line shows the full quantity and the free quantity.
3. **Percentage or fixed amount on a charge**: one line under that charge, never more than the charge itself.
4. The package's own percentage (existing) on what is left.
5. **Whole-statement discount** on what is left after 4, never more than it.
6. The package's minimum fee (existing) last. *(My call: unchanged order. If a clinic's package has a minimum, the
   admin screen warns that the minimum can cancel part of the discount. Neither current package has a minimum.)*

Rounding: each discount line is rounded to the cent once, half up, like every other line.

### What the clinic sees

```
Therapist licences      3 × $99.00              $297.00
  Launch offer (2 of 3) 50% off                −$148.50
Minutes                 1–600 × $0.25           $150.00
  Welcome minutes       200 free minutes         (shown as: 800 played, 200 free)
At-home accounts        4 × $35.00              $140.00
Total                                           $438.50
```

"(2 of 3)" appears only for a discount with a set number of months. The running estimate on the clinic's billing page
shows the same lines.

### What the platform admin sees

A **Discounts** card on the clinic's billing page (admin side):

- the running and upcoming discounts: charge, value, label, "March–May 2027 · ends after May 2027" or "until stopped";
- **Add discount** (a dialog with the fields above and a preview of this month's estimate with and without it);
- **Stop** on a running discount (asks for the last month); **Remove** on one that has not started;
- past discounts, collapsed.

A discount in its last month is marked "Ends after this month" so the next, higher statement is expected.

### Seeing which clinics have a discount (added 2026-12-13, asked for by the user)

The platform admin must be able to see, without opening each clinic, that a discount applies to a clinic, and what
it is.

- **Billing overview (the list of clinics):** a clinic with a running discount carries a "Discount" chip next to its
  package name. Hovering or focusing it, or opening the row, lists each one: charge, value, label, period
  ("Therapist licences · 50% off · Launch offer · Mar–May 2027, month 2 of 3"). A discount that starts in a later
  month shows as "Discount from March 2027". The list can be filtered to "With a discount".
- **The clinic's billing page (admin side):** the Discounts card, at the top next to the package, shows every
  detail: charge, form and value, label, internal reason, first and last month, months used and left, who added it
  and when, who stopped it and when, and how much it has taken off so far (the sum of its lines on issued
  statements).
- **Each statement and draft (admin side):** the discount line links back to the discount it came from, and shows
  the amount it took off that month.
- **Billing log:** every add, stop and removal, with the clinic, the details and who did it.

## How it is built

- **`@emb/billing`**: `statement(prices, counts, discounts?)`. New line kinds are not needed: discount lines stay kind
  `discount`, and gain `applies_to`, `form`, `label` and, when numbered, `month_index` / `month_count`. Pure and
  unit-tested, including: every form on every charge, caps at zero, order with the package percentage and minimum,
  rounding.
- **Migration 0073** (needs the user's review): table `app.clinic_discount` (clinic, applies_to, form, value,
  first_month, last_month or null, label, reason, created_by, created_at, stopped_by, stopped_at). RLS enabled and
  forced; readable and writable by the platform admin only. An exclusion constraint prevents two discounts on the
  same charge with overlapping months. `billing_statement_line` gets nullable columns for the label and the discount
  it came from. The statement's stored copy of its prices also stores the discounts used, so an issued statement
  never depends on the table again.
- **API**: list / add / stop / remove under the admin billing routes; the estimate, the draft maker and the recalculate
  action load the month's discounts for the clinic and pass them to `statement`. The clinic's manager never reads the
  table; they see only the lines.
- **Web**: the Discounts card and dialog; statement and estimate lines show the label; English and Hebrew messages.
- **ADR 0042** records the rules above.

## Left to the builder

Component layout of the card, exact message wording, test file names.

## As built (2026-12-13)

Differences from the text above, each a builder's call:

- **Free minutes** are worth the *first chargeable minutes of the month at their own step prices* (the dearest
  minutes), shown as a discount line under the minutes. They are not added to the package's included minutes: that
  would have left the clinic paying the dearest steps for the rest of its minutes, and the saving would have come
  off the cheapest ones. The steps still count every minute played.
- **Free therapists / at-home accounts** are likewise a discount line worth that many units at the unit price; the
  charge line keeps the full quantity.
- **Removing** is allowed for any discount that no issued statement carries (not only one that has not started), and
  the record is kept and marked removed. **Stopping** never goes before the first month or before a month whose
  issued statement carries the discount.
- **A new discount cannot start in a month that already has an issued statement**, or before one.
- **Drafts** of the clinic are recalculated whenever one of its discounts is added, stopped or removed.
- **The statement line** carries a copy of the discount (`billing_statement_line.discount`, jsonb); there is no
  separate copy on the statement itself.
- **"Billing log"**: there is no general billing change log screen. Every add, stop and removal is written to the
  audit trail (`record_audit`, resource `clinic_discount`), and the Discounts card shows who added, stopped or
  removed each discount and when.
- The overlap rule is a trigger with a per-clinic advisory lock, not an exclusion constraint (no new extension).
- The package's own percentage on a draft was stored through a whole-number column; a fractional percentage would
  have failed to save. The quantity is now rounded there and a clinic discount's exact value is in its copy.
