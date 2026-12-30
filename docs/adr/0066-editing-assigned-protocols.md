# ADR 0066 — A therapist's edit reaches the patients who have the protocol

Status: Accepted (2026-12-30). The product owner asked that a therapist can edit a protocol that is already assigned and in use, after being shown every patient it affects. Replaces the part of ADR 0033 that said "an edit by anyone else changes the template only"; its rules for the system admin stay.

## Context

A patient's protocol is a copy of a template. A therapist could edit the template, but patients who had it silently kept the old version, and a running protocol could not be edited at all.

## Decision

- **Who it reaches.** Every running or paused protocol from the template, of patients the editor treats: a therapist's own patients, a manager's whole clinic. It is always all of them (the owner's choice: no unticking).
- **The warning.** Before saving, the editor sees those patients by name, with office or home, whose protocol was adjusted or is from an earlier version and will be replaced, and who has a session under way. Protocols of patients the editor may not see are given as a number and stay as they are.
- **What was shown is what is changed.** The save sends the protocols listed. If they are not exactly those it would reach by then, nothing is saved (`reach_changed`) and the list is shown again.
- **Steps are never rewritten.** Results and level decisions point at them. An unchanged step stays, wherever it moves. One with new settings (same game and side, same video, same OPK) is superseded by a new step that carries on the patient's level and count. One that is gone is superseded. New games start at the patient's own level, or the template's.
- **A started session finishes with the steps it started with.** `planned_session.steps_as_of` says which moment's steps a session uses. For one played offline that is when its ticket was issued. A level earned in it goes on to the step that replaced the one played.
- **Dates, length and place stay.** Changed weeks or sessions a week apply to new assignments only.
- **History.** `protocol_change` (append-only) records who edited a protocol and when; the patient's page shows the latest.
- **Other people on the patients' care teams, and their managers,** get the one-time message in the app. It names the template and a count, never a patient.

## Consequences

- After an edit, the progression rule counts its sessions in a row afresh for a step whose settings changed.
- A device keeps the old version until it next connects. Results played with it are accepted.
- An app opened before this was released gets an error when it saves an edit of a template in use, until it is reloaded.
- Only those who may edit a template can change it: its maker and the clinic's managers. Protocols from eMazeBrain's templates, a colleague's, or from scratch are not editable this way.
