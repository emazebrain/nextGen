# ADR 0067 — A glossy look on every page with a platform background

Status: Accepted by the product owner (2026-12-31): "Shinier than before", chosen from three pictures. Going live needs their yes.

## Context

The frosted look (2026-11-23) was made denser a day later (tiles from 74% to 86% solid, 90% in the dark theme) because some text over the picture fell below 4.5:1. It then read as flat white cards. Sign-in, password, offline setup and consent never had it.

## Decision

- **Clearer glass, with a shine.** Tiles are 68% solid (74% in the dark theme), the menu and top bar 78%. Light falls on the top of each tile (`--gloss-sheen`), with a bright edge and a soft shadow (`--gloss-edge`); main buttons get a light of their own (`--gloss-btn`). All of it is in the tokens under `:root[data-app-bg]` in `app.css`.
- **Text got stronger instead of the glass getting thicker.** On glass, secondary text and the brand colour are one step stronger. That, not opacity, is what keeps 4.5:1.
- **Every page.** Screens' own tiles (games, templates, calendar, messages, lists), notices, the parent portal's bars, and the full-screen pages take the same tokens. New tiles should use `.emb-card` or `.glass`, or join the list under "Shine on everything else".
- **A running session stays plain**, and so does the end of a game preview: nothing behind it distracts the patient. The shared `.handoff` frame gets glass only with `.handoff--glass` (consent).
- **One blur does the work.** The content area blurs the picture once; tiles inside it need no blur of their own.
- **People who ask for more contrast or less transparency** in their device settings get nearly solid surfaces without the shine, as do browsers that cannot blur.

## Consequences

- Nothing changes when no platform background is set.
- Text contrast was measured from screenshots in both themes over the live picture, and over plain black (light theme) and plain white (dark theme), the worst pictures an admin could choose. A change to the glass tokens needs the same check.
