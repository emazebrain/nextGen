# 0043 — An adult patient answers for themself unless the clinic says a guardian is needed

Status: accepted (2026-12-13)

## Context

The platform was built for children: a legal guardian consents, and a guardian signs in to the home screens. Clinics
also see patients aged 18 and over. The product owner decided: an adult patient needs no legal guardian unless the
clinic ticks "Needs guardian approval"; without it the patient gives their own email address, consents in their own
name, and signs in to the same home screens a guardian would see.

## Decision

- `patient.needs_guardian` (migration 0074), default true. Under 18 it is always true: the form does not offer the
  box, the API refuses, and a trigger refuses whoever writes the row. For a patient of 18 or over the box is offered,
  unticked by default for a new patient. Age is counted on the clinic's own calendar; the 18th birthday counts.
- **Existing patients keep `true`. Nothing happens automatically when a patient turns 18**: the box appears on the
  patient's details and the therapist changes it when the family is ready.
- **The patient is held as a guardian record of their own** (name, email), linked with the relationship `self`, at
  most one per patient, always with the standing to consent. Consent in the clinic, consent by email, the
  invitation to sign in and the home screens then work for the patient through the rules that already exist for
  guardians. The record is managed through the patient's details (name, email), never edited or unlinked as a
  guardian.
- **Consent rule** (`app.patient_consent_ok_internal`):
  - the patient answers for themself: their own latest decision on clinic sessions must be "granted"; nobody
    else's decision counts, and other people listed are contacts only;
  - a guardian is needed: as before (ADR 0037). A patient who once answered for themself is not covered by their
    own signature: a legal guardian other than the patient must have granted.
- **Switching** is allowed both ways for an adult. To "answers for themself": an email address is required, and
  sessions wait for the patient's own signature. To "needs a guardian": the patient's own sign-in is detached,
  requests sent to the patient are cancelled, and sessions continue only if a legal guardian has signed. A new
  email address also detaches the old sign-in.
- **Who is asked.** While the patient answers for themself only the patient can sign or be emailed the form; while a
  guardian is needed the patient cannot. The consent form and the email are worded for the reader ("for you",
  "I am 18 or over, and I agree … for myself"). The consent policy version is unchanged: the items consented to are
  the same.
- The email says nothing about the patient beyond what the guardian email says: the clinic's name and a link.

## Consequences

- An adult's email address must differ from every guardian's of the same patient: it is how each is asked and
  signs in.
- The home screens still speak of "your child" to a patient who signs in for themself. The screens are the same by
  decision; the wording is a follow-up.
- A patient who turns 18 with a guardian setup stays exactly as they were until the clinic changes it.
