# 0038 — One guardian record per person on a child's record

Status: accepted (2026-12-03)

## Context

Sending a consent request by email inserted a new guardian every time, even when the staff member picked a guardian
already on the child's record. The child then had the same parent twice: one entry with the portal account, one
with the signed consent. With "all legal guardians must sign" (ADR 0037) the unsigned twin blocked sessions. The
public consent page also made the parent retype the email address the request had just been sent to.

## Decision

- A consent request reuses the child's guardian with the same email address (case and spaces ignored) and brings
  the name, phone and language up to date; only a new person gets a new record.
- Two guardians of one child cannot share an email address (409 `guardian_email_taken` on add and edit). The
  address is how each guardian is asked to consent and signs in. A shared phone number is allowed.
- The public consent page shows who the request is for (name and email, from the request) and asks only for the
  typed full name, which is the signature and must match. Holding the emailed link plus typing the name is the
  check; the page already showed those details to anyone with the link, so retyping the address added nothing.
- Existing duplicates are folded into one by `app.merge_duplicate_guardians` (migration 0071): the entry holding
  the latest consent is kept, the portal account, message threads, invites and consent requests move to it, and
  the others are unlinked. Consent rows are append-only and are not rewritten. Two entries with different portal
  accounts are left alone.

## Consequences

- Two parents who share one mailbox need two addresses.
- The uniqueness is enforced in the API, not by a database constraint, because guardians are clinic-level records
  linked to several children.
