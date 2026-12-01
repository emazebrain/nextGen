# 0029 — The billing job runs as a system user

Status: accepted (2026-12-01). Replaces the "sent by the system admin" part of ADR 0027.

## Context

ADR 0027 left drafts and reminders to a button because every database access here runs as a signed-in user under
row-level security, and a job has no user. The system admin has now asked for both to run on their own.

## Decision

- A job inside the API process runs shortly after start-up and then every half hour (`modules/billing/job.ts`).
  `BILLING_JOB=off` in the environment stops it; each half also has a switch in Billing settings (both on by default).
- **Drafts:** once last month is over everywhere, it creates a draft for every billed clinic that has no statement
  for it. It never recalculates an existing draft (the admin may be working on it) and never issues one.
- **Reminders:** it sends the reminders that are due (ADR 0027's rules, unchanged), only while it is between 9:00
  and 17:00 at the clinic, and only to clinics that are shown billing.
- It never restricts, suspends or reactivates a clinic, and never records money.
- **Identity.** The job acts as a system user, "Billing (automatic)", with a fixed id and the address
  `billing-job@system.invalid`. The API creates it on the job's first run, with a platform-admin membership, through
  the same privileged connection it uses to run migrations. It is of kind `system`: it has no sign-in account, so
  nobody can log in as it, and it appears in no list of staff. The job runs inside `withUser` like every request,
  so row-level security, the billing functions and the audit log all see that user; rows it writes name it.
- **One at a time.** `billing_settings.job_claimed_until` is the claim: an instance takes it for fifteen minutes
  with one UPDATE, and releases it when done. A claim left by an instance that died expires.
- The settings screen shows when it last ran and what it did (counts only).

## Why not something narrower

A user that could only do billing would need its own role in every billing policy and in the policies on clinics
and organisations that billing reads. That is a large change to the security model for a job whose code calls two
functions. The system user's rights are broad on paper (platform admin), but it cannot sign in, and what it does is
fixed by `runBillingJob`.

## Consequences

- If the API is down at the hour a reminder falls due, it goes out on the next run in office hours.
- The buttons stay: "Create drafts" (which also recalculates) and "Send reminders" (at any hour).
- Revoking the system user's membership does not stop the job (the job restores it); the switches do.
