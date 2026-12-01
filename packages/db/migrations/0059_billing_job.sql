-- 0059: billing runs by the clock (ADR 0029, replacing the "to be revisited" part of ADR 0027).
--
-- A job inside the API creates the drafts of a month once it is over and sends the reminders that are due. It never
-- issues a statement and never restricts a clinic. Each half can be switched off in Billing settings.
--
-- The job acts as a system user ("Billing (automatic)") that the API creates on first run; it has no sign-in account,
-- so nobody can log in as it, and every row the job writes names it.
-- With more than one API instance, only the one that claims the job runs it: job_claimed_until is the claim.

ALTER TABLE app.billing_settings
  ADD COLUMN auto_drafts       boolean NOT NULL DEFAULT true,
  ADD COLUMN auto_reminders    boolean NOT NULL DEFAULT true,
  ADD COLUMN job_claimed_until timestamptz,
  ADD COLUMN job_last_run_at   timestamptz,
  -- Counts only: { "drafts": n, "reminders": n }.
  ADD COLUMN job_last_result   jsonb;
GRANT UPDATE (auto_drafts, auto_reminders, job_claimed_until, job_last_run_at, job_last_result) ON app.billing_settings TO emb_app;

-- The job's user is of its own kind, so it is in no list of staff and cannot be invited, edited or removed there.
ALTER TABLE app.app_user DROP CONSTRAINT app_user_kind_check;
ALTER TABLE app.app_user ADD CONSTRAINT app_user_kind_check CHECK (kind IN ('staff', 'guardian', 'system'));
