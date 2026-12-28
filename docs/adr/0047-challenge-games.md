# ADR 0047 — Challenge Games, the clinical rules and Rider on a Storm

Status: Accepted (2026-12-26). The product owner approved the plan and the build; merging, deployment and any use by clinics are separate decisions.

## Context

Challenge Games are a second kind of game: a fixed set, played in one sitting, the same for everyone, so a patient's results can be compared with their own earlier ones. They are not in the library and never in a protocol. The first game is Rider on a Storm. One clinician (the clinical lead) decides every number in them and must be able to change those numbers without a developer. For now only platform admins see any of it, with invented patients.

## Decision

**Rules are data, with one approver.** Every number is kept by subject: the set, the results screen, and one subject for each game. Any platform admin can write a draft and try it. Only the clinical lead can approve; approving adds a version that never changes, with who, when and why. A set copies its rules and its price when it starts, so a later version or price never reaches it. Until something is approved, the plan's starting values are played and every screen says "not approved yet".

**Nobody makes themselves the approver.** A platform admin names another platform admin (`app.appoint_clinical_lead`); the change is in the audit log. The database checks the approver on every version, and losing the platform admin role ends the right.

**One check, three places.** `@emb/game-rider-on-a-storm/settings` holds the settings, their limits and `checkSettings`. The page shows its messages while typing, the API refuses what it refuses, and the game falls back to the starting values rather than play something that doesn't pass.

**Clinics are kept out by the database.** A set for a clinic needs `clinic_id`, and no policy lets the application write one. Opening this to clinics is a later migration with its own review. A run by a platform admin has a number from 1 to 6 for its invented patient and nowhere to write a name.

**Billing.** `billing_settings.challenge_price_cents` is the price of one game in a finished set ($2). A statement counts a clinic's sets finished in the month, in the clinic's time zone, grouped by the price they started at, on a line of its own (`challenge`). No minutes are charged, a discount on minutes does not touch it, and a discount on the whole statement does. Drafts, unfinished sets and platform admins' runs are never counted.

**Results are compared only like for like:** same invented patient, same settings (whatever the version number), the same amount of background movement and, since ADR 0049, the same way of steering. The screen shows results and changes. It gives no reasons and says nothing about the brain; left and right are sides of the path.

**Exceptions this game has.** It keeps one look for both turn directions and draws its own timer (top left) beside the speed, so it sets `ownHud` in its manifest; the platform's timer (ADR 0008) and hemisphere palettes (ADR 0040) do not apply. Session Rules still own the time. It has no lives.

## Consequences

- Weights, wording of the profile and protocol rules are not built: with one game they would change nothing. They come with the second game and the profile.
- The warning about repeating a set too early is stored but unused until clinics have patients in sets.
- The game's smoothness has not been checked on real tablets.
- A change to `RiderSettings` must keep reading old versions, or raise the game's version and accept that older rides are no longer compared.
