# eMazeBrain v2

A rebuild of eMazeBrain: a platform where pediatric therapists run multi-week protocols of game-based activities with children, in clinic and at home.

**Status: MVP, core loop working** — patient → protocol → session → progress. See the design document for the full plan; `CLAUDE.md` lists the rules every change must follow.

## What's here

| Path | What it is |
| --- | --- |
| `apps/web` | Clinic web app (React 19 + Vite), Hebrew and English with RTL. Sign-in with two-step codes; Today; patients, guardians and consent; protocol templates, builder and assignment; running a session in kid mode; the Progress tab; team; settings |
| `apps/api` | Hono API under Postgres row-level security, with read auditing. Better Auth with mandatory single-use TOTP; patients, consent, protocols, signed launch tickets, idempotent result upload, progression; `seed:dev` for synthetic data |
| `packages/db` | Migrations (RLS on every table, append-only consent and audit, hash-chained audit log) and the synthetic-data factory |
| `packages/ui` | Design system: tokens (light and dark), components, app shell; a repo-wide check for physical CSS |
| `packages/session-rules` | The one module that owns time, lives and end conditions for every game |
| `packages/progression` | Rule-based difficulty changes, pure |
| `packages/metrics` | Progress maths: baselines per game × difficulty, scores, skill trends, summaries, pure |
| `packages/game-sdk`, `packages/game-runtime` | The game contract and the sandboxed runtime |
| `packages/challenge` | Challenge Games: which games are in the set, the clinical rules and their starting values, and what may be compared (ADR 0047) |
| `packages/contracts` | Request and response types shared by the API and the app |
| `games/catch-me-if-you-can` | The first game rebuilt on the SDK, with warm and cold palettes |
| `games/rider-on-a-storm` | The first Challenge Game: a 3D ride in space. Not in the library; platform admins only for now. Eye movement during the ride is read by the app (`apps/web/src/challenge/eye`, ADR 0048), also for the short games (ADR 0056) |
| `games/rock-or-rocket` | The second Challenge Game: press for rocks, hold back for rescue rockets (ADR 0050, 0059). Outside the set until the clinical lead adds it |
| `games/signal-keeper` | A Challenge Game: repeat the order in which stars light up (ADR 0051). Outside the set until the clinical lead adds it |
| `games/switch-station` | A Challenge Game: sort boxes by a rule that keeps changing (ADR 0052). Outside the set until the clinical lead adds it |
| `games/crowded-sky` | A Challenge Game: find targets among look-alikes, then follow a changing sign (ADR 0053, 0060, 0061). Outside the set until the clinical lead adds it |
| `games/right-on-time` | A Challenge Game: stay on a moving line, then press at open gates and leave closed ones alone (ADR 0054). Outside the set until the clinical lead adds it |
| `games/star-route` | A Challenge Game: mark fuel signs on charts, then find hidden fuel without going back to used stars (ADR 0055). Outside the set until the clinical lead adds it |
| `spikes/*`, `games/tunnel-rush-spike` | Phase 0 technical tests (all passed) |
| `docs/adr` | Architecture decision records 0001–0007 |

## Getting started

```bash
pnpm install
pnpm test
pnpm typecheck
```

The database tests need a Postgres superuser connection; each run creates and drops its own database:

```bash
DATABASE_URL=postgres://postgres@localhost:5432/postgres pnpm --filter @emb/db test
```

Run the clinic app locally (synthetic data only):

```bash
export DATABASE_URL=postgres://postgres@localhost:5432/emb_dev AUTH_SECRET=$(openssl rand -hex 32)
pnpm --filter @emb/api seed:dev                                   # prints the therapist's email and password
TRUSTED_ORIGINS=http://localhost:5173 pnpm --filter @emb/api dev  # API on :8787 (set LAUNCH_SIGNING_KEY in production, ADR 0006)
pnpm --filter @emb/web dev                                        # app on http://localhost:5173
```

The first sign-in asks you to set up an authenticator app. End-to-end tests start their own API and database:

```bash
DATABASE_URL=postgres://postgres@localhost:5432/postgres pnpm --filter @emb/web e2e
```

`pnpm --filter @emb/web build:demo` builds a click-through demo with an in-browser fake API and synthetic data (no server needed).

## Phase 0 checklist (design doc §15)

- [x] Monorepo (pnpm + Turborepo), TypeScript strict
- [x] `session-rules` with tests
- [x] RLS schema for tenancy and patients, with a test that every table forces RLS
- [x] Game SDK types
- [x] CI pipeline
- [x] Tunnel Rush spike passed on the founder's test tablets
- [x] PowerSync spike: synced rows equal RLS rows (0 leaks, 0 gaps; revocations < 1 s)
- [x] Capacitor spike: sandboxed game loads its packs offline (Chromium and tablet browser PASS; installed-app run later)
- [x] Better Auth with mandatory staff MFA (TOTP)
- [x] Audit log: trigger-logged writes, API-logged reads, hash chain
- [ ] SST infrastructure for the Israel cell
- [x] Design tokens and app shell (`packages/ui`, `apps/web`), Hebrew and English, RTL

## MVP core loop (design doc §15, Phase 1)

- [x] Two-step sign-in codes are single-use
- [x] Slice 1: patients, guardians and consent; no session without consent
- [x] Slice 2: Catch Me If You Can runs inside the app, warm and cold, with a Library preview
- [x] Slice 3: protocol templates, builder generated from the game's manifest, assignment, Today
- [x] Slice 4: running a session in kid mode; each result saved exactly once; progression
- [x] Slice 5: Progress tab — trend against the child's own baseline, skill views, table view, difficulty changes, history
- [ ] Offline sync on clinic tablets (PowerSync, already spiked)
- [ ] Parent portal and home programs
- [ ] The other six games
