# 0033 — A system admin's change reaches protocols already given out, and the people affected are told

Status: accepted (2026-12-02)

## Context

A patient's protocol is a copy of a template taken when it was given. A change of 21 November tried to carry a
template edit into those copies, but the database gives the app no right to delete a patient's protocol steps and
hides patients from the system admin altogether, so the save failed with "forbidden". The owner decided
(2026-12-02): the system admin can change everything; before saving they are told what the change reaches; they may
tick "notify" to email the organisations and clinics; and everyone affected sees a one-time message the next time
they open the app.

## Decision

- **What an edit reaches.** When the **system admin** saves a template, every protocol given from it that **nobody
  has started** is rebuilt from the template's new steps. A protocol **already under way keeps the steps it started
  with** (owner's choice: no change mid-course). An edit by anyone else changes the template only.
- **"Started"** means a session in progress or done, or any game result, difficulty decision or video viewing
  recorded against its steps (`app.assignment_started`).
- **The admin never reads a patient.** Counting (`app.template_impact`) and rebuilding
  (`app.template_rebuild_unstarted`) are database functions only the platform admin may run; they return counts and
  a message id, nothing about a patient. The app still has no general right to delete protocol steps.
- **Before saving**, the editor shows how many protocols will be updated, how many are left as they are, and in how
  many clinics and organisations, with a tick box "Also notify the organizations and clinics by email".
- **Who is told:** the therapists on the affected patients' care teams, and the managers of their clinics and
  organisations. Each gets a **one-time message** in the app (`change_notice`, `change_notice_recipient`), always;
  and an **email** only when the box was ticked.
- **Messages name the template and give a count — never a patient** (invariant 7).

## Not yet built (same decision, next slices)

- The same warning, notice and email when a **video** is edited, deactivated or deleted. The owner also decided a
  video in use can be deleted: its step is taken out of templates and of protocols not yet played, while past
  session records keep showing it was watched.
- Template visibility: private to the organisation by default; "general" templates offered to everyone after the
  system admin approves them.

## Consequences

- A therapist can find an unstarted protocol changed without having touched it; the one-time message is how they
  learn of it.
- Emails go out after the save is committed; a failed email never undoes the change, and the in-app message is
  there regardless.
