# 0025 — Billing rules and how a month is counted

Status: accepted (2026-11-30)

## Context

The platform bills each clinic monthly. The rules were agreed in the billing design document (Claude Docs). This
record fixes the ones the code depends on, and how the numbers are produced under row-level security.

## Decision

**What is charged, per clinic, per calendar month, in US dollars**

- A licence for every therapist of the clinic who used the system in the month. A therapist in two clinics is counted
  in both. Clinic managers are free, and cannot run sessions (ADR 0024).
- Minutes: time actually played in clinic sessions — the games' running time (pauses excluded) plus video watch time.
  Each session is rounded up to a whole minute. Sessions at home add no minutes.
- An at-home account for every patient whose protocol was set to home or clinic+home on any day of the month, whether
  or not it was used.
- Minutes are priced in graduated steps: each step prices only the minutes inside it.
- A clinic is on one package (price list). Only the platform admin assigns or edits packages. A price change is a new
  package version with an effective month; earlier months keep their prices.
- The first billed month is January 2027. Earlier months are calculated for comparison only. A clinic can also be
  marked not billed, or given a later start month.
- Nothing about billing is shown to a clinic until the platform admin switches it on for that clinic.

**How it is built**

- The arithmetic lives in the pure package `@emb/billing` (no clock, no I/O), used by the API and by the package
  editor's calculator, so both always agree. Money is integer cents; per-minute prices are integer mills.
- "Used the system" is recorded in `app.staff_activity_day` (one row per user per day), written by
  `app.note_activity()` when the app loads the signed-in user. It holds no patient data.
- An assignment keeps only its current setting, so the days a protocol was set for home are kept in
  `app.billing_home_span`, maintained by a trigger on `protocol_assignment`.
- The platform admin cannot read clinical tables under RLS. Month counts therefore come from SECURITY DEFINER
  functions (`app.billing_month_counts` and friends) that return counts only and first check
  `app.can_see_clinic_billing(clinic)`. No patient data leaves them.

## Consequences

- Therapist activity before migration 0053 was not recorded, so licence counts for months before it are incomplete.
- Until statements exist (phase 2), amounts for a past month are recalculated live from current data.
- Statements, payments, reminders and restricting a clinic get their own records when they are built.
