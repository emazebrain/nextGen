# 0037 — One guardian's consent is enough, unless the clinic says all must sign

Status: accepted (2026-12-03)

## Context

A child becomes active, and sessions can start, on a granted consent for clinic sessions. Since migration 0022 the
child also waited while any emailed consent request was open, so asking two guardians meant waiting for both. The
product owner wants the opposite default: one legal guardian's consent is enough, at the clinic and at home, and
the clinic can require every legal guardian for a particular child, for example when the parents are separated.

## Decision

- `patient.consent_all_guardians`, default false, set on the child's Family and consent tab. The tick box appears
  when the child has more than one legal guardian.
- Off: the child is active when the latest decision on clinic sessions is "granted", whoever gave it.
- On: additionally, every legal guardian linked to the child must have "granted" as their own latest decision.
  Each legal guardian shows "Signed" or "Not signed yet".
- A withdrawal by any guardian still stops sessions in both modes.
- The status follows the rule whenever a consent is recorded, the box is changed, or a legal guardian is added,
  removed or changed for a child with the box ticked. Ticking the box for a child with one signature stops
  sessions until the others sign.
- Open consent requests no longer decide anything by themselves. The trigger added in 0069 for settled requests is
  removed.
- The rule lives in one function, `app.patient_consent_ok_internal`; the app asks through `app.patient_consent_ok`,
  which answers only about a patient the caller can see (migration 0070).

## Consequences

- Children who were waiting only for a second guardian's emailed request became active when 0070 ran.
- The same person entered twice as two legal guardians counts as two; with the box ticked, both entries must sign
  or the duplicate must be unlinked.
