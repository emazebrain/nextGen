-- 0055: billing, phase 3a (billing design document, "Missed payments" and "Communicating with clinics"; ADR 0027).
--
-- What follows an unpaid statement: the day counts of the stages, a new due date with a reason, pausing reminders for
-- one clinic, and the platform admin's log of calls and messages. The reminders themselves are emails to the
-- clinic's billing contact, recorded in app.billing_notice so none is sent twice.
--
-- Nothing here restricts a clinic: that is a separate decision by the platform admin (a later migration).
-- Access: all of it is the platform admin's, except that a clinic's managers read a moved due date on their own
-- issued statements. Policies call SECURITY DEFINER helpers only.

-- ---------------------------------------------------------------- the stages, in days
-- Days before the due date for the reminder, and days after it for the rest. Defaults agreed 29 Nov 2026.
ALTER TABLE app.billing_settings
  ADD COLUMN remind_before_days smallint NOT NULL DEFAULT 3  CHECK (remind_before_days BETWEEN 0 AND 60),
  ADD COLUMN overdue_after_days smallint NOT NULL DEFAULT 1  CHECK (overdue_after_days BETWEEN 1 AND 60),
  ADD COLUMN follow_up_days     smallint NOT NULL DEFAULT 7  CHECK (follow_up_days BETWEEN 1 AND 120),
  ADD COLUMN final_notice_days  smallint NOT NULL DEFAULT 14 CHECK (final_notice_days BETWEEN 1 AND 120),
  ADD COLUMN restrict_days      smallint NOT NULL DEFAULT 21 CHECK (restrict_days BETWEEN 1 AND 180);
GRANT UPDATE (remind_before_days, overdue_after_days, follow_up_days, final_notice_days, restrict_days) ON app.billing_settings TO emb_app;

-- No automatic emails to this clinic until this day has passed (a dispute, or a plan being agreed).
ALTER TABLE app.clinic_billing ADD COLUMN reminders_paused_until date;

-- ---------------------------------------------------------------- a new due date
-- An issued statement's own due date never changes (0054). More time is a record of its own, with a reason the
-- clinic can read; the newest one is the date that counts, and the stages start again from it.
CREATE TABLE app.billing_due_extension (
  id           uuid PRIMARY KEY DEFAULT app.uuidv7(),
  clinic_id    uuid NOT NULL REFERENCES app.clinic(id),
  statement_id uuid NOT NULL REFERENCES app.billing_statement(id),
  due_date     date NOT NULL,
  reason       text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  created_by   uuid NOT NULL REFERENCES app.app_user(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX billing_due_extension_ix ON app.billing_due_extension (statement_id, created_at DESC);
CREATE TRIGGER billing_due_extension_guard BEFORE INSERT ON app.billing_due_extension FOR EACH ROW EXECUTE FUNCTION app.billing_money_guard();
CREATE TRIGGER billing_due_extension_append_only BEFORE UPDATE OR DELETE ON app.billing_due_extension FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
ALTER TABLE app.billing_due_extension ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.billing_due_extension FORCE ROW LEVEL SECURITY;
CREATE POLICY billing_due_extension_read   ON app.billing_due_extension FOR SELECT USING (app.can_see_statement(statement_id));
CREATE POLICY billing_due_extension_insert ON app.billing_due_extension FOR INSERT WITH CHECK (app.is_platform_admin() AND created_by = app.current_user_id());
GRANT SELECT, INSERT ON app.billing_due_extension TO emb_app;

-- ---------------------------------------------------------------- the contact log
-- Calls and messages about a clinic's bill, written by the platform admin after the fact. Never shown to the clinic.
CREATE TABLE app.billing_contact_log (
  id            uuid PRIMARY KEY DEFAULT app.uuidv7(),
  clinic_id     uuid NOT NULL REFERENCES app.clinic(id),
  contacted_on  date NOT NULL,
  channel       text NOT NULL CHECK (channel IN ('call', 'email', 'message', 'other')),
  -- Who at the clinic (a staff or bookkeeper's name; never a patient).
  person        text CHECK (person IS NULL OR length(person) <= 120),
  outcome       text NOT NULL CHECK (outcome IN ('no_answer', 'promised', 'disputes', 'plan_requested', 'paid', 'other')),
  -- "Promised to pay by": the clinic leaves the to-call list and gets no reminders until this day.
  promised_date date,
  note          text CHECK (note IS NULL OR length(note) <= 1000),
  created_by    uuid NOT NULL REFERENCES app.app_user(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT promise_has_date CHECK ((outcome = 'promised') = (promised_date IS NOT NULL))
);
CREATE INDEX billing_contact_log_ix ON app.billing_contact_log (clinic_id, created_at DESC);
CREATE TRIGGER billing_contact_log_append_only BEFORE UPDATE OR DELETE ON app.billing_contact_log FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
ALTER TABLE app.billing_contact_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.billing_contact_log FORCE ROW LEVEL SECURITY;
CREATE POLICY billing_contact_log_read   ON app.billing_contact_log FOR SELECT USING (app.is_platform_admin());
CREATE POLICY billing_contact_log_insert ON app.billing_contact_log FOR INSERT WITH CHECK (app.is_platform_admin() AND created_by = app.current_user_id());
GRANT SELECT, INSERT ON app.billing_contact_log TO emb_app;

-- ---------------------------------------------------------------- more kinds of email
-- A reminder, an overdue notice and a final notice are each sent once per due date (so they are sent again after
-- the due date is moved); a receipt once per payment. `ref` holds that due date or payment id.
ALTER TABLE app.billing_notice ADD COLUMN ref text NOT NULL DEFAULT '';
ALTER TABLE app.billing_notice DROP CONSTRAINT billing_notice_statement_id_kind_key;
ALTER TABLE app.billing_notice ADD CONSTRAINT billing_notice_once UNIQUE (statement_id, kind, ref);
ALTER TABLE app.billing_notice DROP CONSTRAINT billing_notice_kind_check;
ALTER TABLE app.billing_notice ADD CONSTRAINT billing_notice_kind_check CHECK (kind IN ('issued', 'reminder', 'overdue', 'final', 'receipt'));
