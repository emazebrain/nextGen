# 0045 — Migrations run before a deploy switches over; diagnostics are for the system admin

Status: accepted (2026-12-22)

## Context

On 2026-12-22 migration 0075 failed on the live database. The server logged it and started anyway, so for 43 minutes
the live API ran code that needed columns that did not exist. The product owner asked that a failed migration stop
the deploy, and that the public maintenance addresses be closed.

The obvious fix, exiting when a migration fails, is wrong here: uploads are on an attached disk, and Railway does not
run two versions of a service with a disk at the same time. The old version is gone when the new one starts, so
exiting would turn a partial outage into a full one.

## Decision

- **Migrations run in the build step** (the API package's `build` script, `apps/api/src/migrate-before-deploy.ts`; on
  Railway only), while the old
  version is serving. A failing migration fails the build and cancels the deploy.
- If the build has no database address or cannot reach the database, it goes on, and the server runs the migrations as
  it starts, as before. There a failure is logged, `/health` says `"database": "behind"`, and the server runs.
- `/health` stays public with one word about the database and whether the build ran the migrations.
- `/health/storage`, `/health/roles`, `/health/migrations` and `/health/schema` move to `/v1/admin/health/*`: signed
  in, two-step sign-in, system admin only. `POST /health/migrate` is removed: a deploy is the way to run migrations.

- **Railway's build command is a dashboard setting, not in this repository** (ADR 0022; `nixpacks.toml` is not used).
  It must end with ` && pnpm --filter @emb/api build` for the step to run. `/health` says whether it did:
  `"migrations_in_build": "done"`. While it says `"not_run"`, a migration goes out on its own first, then the code.
- `/health` also gives the number of the last migration applied.

## Consequences

- The old code runs for a moment on the new schema. Migrations are expand/contract only, so it can.
- A build that migrates and a deploy that then fails leaves the schema ahead of the code, which is safe for the same
  reason.
- Not chosen: Railway's pre-deploy command and health check. Both are dashboard settings (its config files are being
  retired), and a health check cannot protect a service with a disk from downtime.
