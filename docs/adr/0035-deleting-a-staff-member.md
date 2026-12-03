# 0035 — Deleting a staff member erases the person and keeps the patient records they wrote

Status: accepted (2026-12-03)

## Context

Staff could be disabled but not deleted. The owner asked for deletion by the system admin, organisation admins and
clinic managers, in three steps (the button; a warning that the data cannot be retrieved; typing the username), and
for it to be HIPAA compliant. Asked what deletion should do with what the person wrote about patients, the owner
chose: erase the person, keep patient records, keep them reachable by clinic staff and the system admin, and say
how someone who comes back is handled.

"Delete every record of the user" and "HIPAA compliant" pull in opposite directions. HIPAA does not give a staff
member a right to have records erased; it requires documentation and audit trails to be retained (six years) and
to identify who acted, and medical-record law requires clinical records to be kept and attributable.

## Decision

- **Erased, not retrievable:** the sign-in (password, second factor, open sessions), the email address, every
  membership, the person's place on patients' care teams, their offline spaces on tablets, their unread notices.
  They are signed out at once and cannot sign in again.
- **Kept:** every patient record they wrote (session results, logs, consents they recorded, reports, messages) and
  the audit trail, **still under their name**. The `app_user` row stays as a tombstone that those records point at:
  name, a deleted mark, who deleted them and when, and a one-way hash of the old email. Nothing else.
  Keeping the name is deliberate: a clinical record that no longer says who wrote it is a worse record, and the
  audit trail must identify the actor.
- **Access to those records** is unchanged: clinic staff reach them through each patient. Admins and managers of the
  organisation, and the system admin, can list who was deleted, when and by whom. The system admin still does not
  see patient data.
- **Who may delete whom** (`app.can_delete_staff`): the system admin, anyone; an organisation's admin, staff whose
  every membership is in that organisation; a clinic's manager, therapists and assistants whose every membership is
  in clinics they manage. Never oneself. Someone who also belongs elsewhere is not theirs to delete.
- **Three steps:** the Delete button; a dialog saying what is erased (with counts: patients left without this
  therapist, tablets, conversations, clinics left without a manager), that it cannot be undone, and what is kept
  and why; then typing the person's **email address**. The server checks the typed address again
  (`app.delete_staff_user`) — the third step cannot be skipped by calling the API.
- **Coming back:** a new invitation and a new account. If the invited address matches a deleted person's hash, the
  new account is recorded as the same person (`previous_user_id`) and the inviter is told. Earlier records keep the
  name they had; nothing is restored, because nothing recoverable was kept.
- The deletion is written to the audit trail.

## Amendment (2026-12-03): six years, and patients are handed over

- **Retention: six years**, set by the owner (HIPAA's documentation retention period). Each deleted-user entry
  records `retain_until = deleted_at + 6 years`, shown in the deleted list. Nothing is removed automatically: the
  first entry reaches its date in 2032, and what may then be removed needs deciding together with the patient
  records the entry is attached to. Those have their own, usually longer, rules — records of minors are commonly
  kept until some years after the child comes of age — so six years must be read as "at least", never as "delete
  patient records after six years".
- **Patients are not left unnoticed.** The person deleting chooses, in the second step, a therapist of the same
  clinic to take over the deleted person's patients; that therapist is put on each patient's care team. Choosing
  nobody is allowed (there may be no other therapist yet): then the clinic's managers and the organisation's admins
  get a one-time message saying how many patients need a therapist. Nobody is assigned automatically without a
  person choosing: who is responsible for a child is a clinical decision.

## Not decided here

- Deleting a parent's account or a patient's record: separate decisions with their own rules.

## Consequences

- Patients whose only therapist was deleted have none until someone is assigned; the dialog says how many.
- A deleted person's messages with families stay in the record; nobody answers that conversation until another
  therapist takes the family on.
- This is an engineering reading of the rules, not legal advice.
