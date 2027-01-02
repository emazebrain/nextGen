# 0075: A refresh shows the newest version

Date: 2027-01-02. Status: accepted. Changes one detail of ADR 0019.

## Context

The installed app keeps the whole build on the device, and a new build waited until someone clicked "Restart to
update" in the top bar. A refresh kept showing the old version, so a game that had just gone live was missing from
the Library with no explanation.

## Decision

- A page that was just opened or refreshed takes a new version by itself: one already waiting, or one that finishes
  downloading within the first minute while nobody has clicked or typed.
- Never where something is played (session, preview and Challenge Game pages), and never while a session runs.
- Only when it is the only open window. All windows reload when a new version takes over, and another one may hold a
  half-written form. With more windows open, the button in the top bar stays the way to update.

- The browser lets the old version finish first, sometimes for 30 seconds. If someone has clicked or typed by then, the
  page does not reload under them: the button stays, and the next refresh or opening shows the new version.

## Consequences

- The page can reload once by itself shortly after opening.
- The release that brings this still has to be applied the old way: the version on the device doesn't know the rule yet.
