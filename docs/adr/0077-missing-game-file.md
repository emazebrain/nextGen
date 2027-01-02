# 0077: A game whose file is missing after a release

Date: 2027-01-02. Status: accepted. Adds to ADR 0019 and ADR 0075.

## Context

A game's file has a new name in every release that changes it. A window of an older version that was still open asked
for a name that was gone. The server answered with the app's start page and "200 OK", and the preview said "The game
couldn't start". The same answer could be stored on a device in place of the game, and then stay there.

## Decision

- Where a game is tried out (previews and Challenge Games for admins), the page reloads once by itself when the game's
  file can't be loaded, which opens the newest version. Not during a session, not offline, and not twice in a minute.
- The service worker never stores a start page as a file of the app, and fetches it again where one was stored.
- The server answers "404" for a file under `/assets/` that doesn't exist.

## Consequences

- A release that reaches a device while the next one goes live is not installed half. The device keeps the version it
  has and tries again later.
