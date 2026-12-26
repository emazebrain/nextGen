# Spike: can the device's own camera follow the eyes?

**Question:** on the iPads, Android tablets and laptops that clinics use, how often does an ordinary camera get it right when we know what the eyes should be doing? (Product owner, 2026-12-26: OPK and one simple left/right game first; iPads, Android tablets and laptops.)

**Answer: not known yet.** The page works in Chromium with a drawn face. It has not been tried on a person or on a real device.

For the team only, never patients. English only, because it is thrown away afterwards.

## What it checks

| Part | What the eyes are asked to do | What counts as right |
| --- | --- | --- |
| Dot | Follow a dot to five places | Sets the scale; no score |
| Look or stay | 16 times look at a target and tap it, 8 times keep still although a target appears | The side is right; "stay" is not called a look |
| Stripes | Still, moving right, moving left, then both with a target to look at (5 bars across, 2 a second) | Following is seen only without the target |
| Look away, blink | Turn away twice; blink five times | Facing share; blink count |

Only left-right movement is read. When the face is lost the answer is "could not measure", never "did not look".

## Privacy

Pictures are read on the device by MediaPipe Face Landmarker and are not stored or sent. A few numbers per picture stay in memory until the page closes. The library itself sends usage figures (not pictures) to Google once a minute; `scripts/fetch-vendor.sh` cuts that out. **Any product use must do the same or get consent for it.**

## Findings so far

- The library's video mode smooths over time, which flattens the drift-and-jump of eyes that follow stripes: the check missed them at 30 pictures a second. Reading each picture on its own fixes it.
- The stripes check needs at least 20 pictures a second.
- "Time to look" includes the camera's own delay, which is unknown for each device.

## Run it

```bash
scripts/fetch-vendor.sh                 # the face reader, not kept in git
node --test test/*.test.mjs             # the rules, on made-up eyes
node test/reader-check.cjs 30           # the real reader on a drawn face, at 30 (or 60) pictures a second
node test/browser-check.cjs good        # the whole page, eyes that do as asked (3 minutes)
node test/browser-check.cjs frozen      # the whole page, eyes that never move
```

The camera needs `https` or `localhost`. The two `.cjs` checks need Playwright with Chromium.
