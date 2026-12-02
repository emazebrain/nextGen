# 0034 — Templates are private to an organisation; a general template needs the system admin's approval

Status: accepted (2026-12-02)

## Context

Until now a template had a visibility of "private", "clinic" or "platform", and migration 0021 had quietly made
every template of a clinic visible to that whole clinic and every admin-made template visible to everyone, even one
made for a single organisation. The owner set the rule out (2026-12-02):

- The system admin makes templates for everyone, or for one organisation.
- An organisation's own templates are private to it: the organisation, its clinics and its therapists.
- An organisation may mark a template general, meaning everyone on the platform can see it — but the system admin
  must approve it first: they are notified, go through it, and approve it, decline it, or ask its maker for changes
  in writing. Private is the default; making it general is a tick box that says what it means.

## Decision

- **Who sees a template** (`app.can_see_template`, migration 0065):
  the system admin sees all; an admin template with no organisation is for everyone; an admin template with an
  organisation is for that organisation; a template made in an organisation is seen by **every member of that
  organisation, in any of its clinics**; a template whose `general_status` is `approved` is seen by everyone.
  The old "private" and "clinic" values no longer differ.
- **Who changes it** is unchanged: its maker, the managers of its clinic, the system admin. A colleague in another
  clinic, or another organisation using a general template, can use and copy it, not change it.
- **Making it general.** `general_status` is NULL (private), `pending`, `approved`, `changes_requested` or
  `declined`. Staff can only set it to `pending` or back to NULL; a database trigger refuses anything else from
  anyone but the platform admin. Only `approved` shares anything.
- **An edit by its maker to a template already put forward sends it back to `pending`** — including an approved
  one, which stops being offered to other organisations until it is approved again. What the admin approved is the
  content they read. The admin's own edits leave its standing as it is.
- **Notes** (`template_review_note`, append-only): the admin's decisions and comments and the maker's replies,
  readable by those who can change the template. Asking for changes requires a comment.
- **Telling people.** When a template is put forward, the system admins are emailed and it appears at the top of
  their Protocols page ("N templates are waiting for your approval"). When the admin decides, the maker gets the
  one-time message in the app and an email with the admin's comment.
- Other organisations that already gave a general template to patients keep those protocols (a protocol is a copy)
  if the template later stops being general.

## Alternatives considered

- *Keep "only me" templates.* The owner chose organisation-wide as the meaning of private.
- *Keep an approved template visible while its edit waits.* That needs two stored versions of a template; the
  simpler rule is that an edit withdraws it until approved.

## Consequences

- **Existing templates become visible more widely inside their organisation** (all its clinics, not just one), and
  an admin template made for one organisation stops being visible to the others.
- The template list no longer depends on the selected clinic; the reader's own clinic's templates come first.
