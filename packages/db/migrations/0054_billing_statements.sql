-- 0054: billing, phase 2 (billing design document, "Monthly cycle"; ADR 0026).
--
-- A statement is one clinic's bill for one month. It starts as a draft the platform admin can recalculate and add
-- lines to; issuing it gives it a number and a due date, and from then on its amounts, lines and the items counted
-- behind it never change. A mistake is fixed with a credit, or by voiding the statement and issuing a new one.
-- Payments are made offline and recorded by the platform admin; payments and credits are append-only.
--
-- "Partly paid", "overdue" and "paid" are not stored: they follow from the due date and the payments and credits
-- recorded, so they can never be out of step with them.
--
-- Access: the platform admin reads and writes everything. A clinic's managers read their own clinic's issued (and
-- void) statements with their lines, items, payments and credits, once billing is switched on for the clinic
-- (app.can_see_clinic_billing, 0053); never a draft. Therapists and guardians read nothing. As in 0041/0050/0053,
-- policies call SECURITY DEFINER helpers and never another RLS table.
--
-- The items behind a statement hold patient and session ids so the clinic can check its bill line by line; names are
-- joined only when the clinic's own manager reads them. Nothing here goes into email, logs or notifications.

CREATE SEQUENCE app.billing_statement_seq;
GRANT USAGE ON SEQUENCE app.billing_statement_seq TO emb_app;

-- ---------------------------------------------------------------- statements
CREATE TABLE app.billing_statement (
  id            uuid PRIMARY KEY DEFAULT app.uuidv7(),
  clinic_id     uuid NOT NULL REFERENCES app.clinic(id),
  month         date NOT NULL CHECK (extract(day FROM month) = 1),
  state         text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'issued', 'void')),
  -- Given when issued, e.g. EMB-2027-00012.
  number        text UNIQUE,
  -- The prices the statement was calculated with (a copy: later package changes do not touch it).
  package_name  text NOT NULL,
  price         jsonb NOT NULL,
  terms_days    smallint NOT NULL CHECK (terms_days BETWEEN 0 AND 120),
  -- The month's counts: therapists, sessions, minutes, play_seconds, home_accounts.
  counts        jsonb NOT NULL,
  total_cents   integer NOT NULL,
  -- The clinic's VAT number as it was when the statement was issued.
  vat_number    text,
  calculated_at timestamptz NOT NULL DEFAULT now(),
  issued_at     timestamptz,
  issued_by     uuid REFERENCES app.app_user(id),
  due_date      date,
  voided_at     timestamptz,
  voided_by     uuid REFERENCES app.app_user(id),
  void_reason   text CHECK (void_reason IS NULL OR length(btrim(void_reason)) BETWEEN 1 AND 500),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT statement_issued_fields CHECK ((state = 'draft') = (number IS NULL) AND (state = 'draft') = (issued_at IS NULL) AND (state = 'draft') = (due_date IS NULL)),
  CONSTRAINT statement_void_fields CHECK ((state = 'void') = (voided_at IS NOT NULL) AND (state = 'void') = (void_reason IS NOT NULL))
);
-- One live statement per clinic and month; a voided one can be replaced.
CREATE UNIQUE INDEX billing_statement_live_uq ON app.billing_statement (clinic_id, month) WHERE state <> 'void';
CREATE INDEX billing_statement_clinic_ix ON app.billing_statement (clinic_id, month DESC);

-- A line of a statement. The calculated ones (licence, each minute step, home, discount, minimum) come from
-- @emb/billing; the platform admin may add a credit, a one-off charge or a note to a draft.
CREATE TABLE app.billing_statement_line (
  id           uuid PRIMARY KEY DEFAULT app.uuidv7(),
  statement_id uuid NOT NULL REFERENCES app.billing_statement(id),
  position     smallint NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('licence', 'minutes', 'home', 'discount', 'minimum', 'credit', 'charge', 'note')),
  -- Written by the platform admin for credit, charge and note lines; the clinic reads it.
  description  text CHECK (description IS NULL OR length(btrim(description)) BETWEEN 1 AND 300),
  quantity     integer,
  -- Unit price: cents for licence and home, mills for minutes.
  unit         integer,
  from_minute  integer,
  to_minute    integer,
  amount_cents integer NOT NULL DEFAULT 0,
  CONSTRAINT manual_line_described CHECK ((kind IN ('credit', 'charge', 'note')) = (description IS NOT NULL)),
  CONSTRAINT manual_line_sign CHECK ((kind <> 'credit' OR amount_cents < 0) AND (kind <> 'charge' OR amount_cents > 0) AND (kind <> 'note' OR amount_cents = 0))
);
CREATE INDEX billing_statement_line_ix ON app.billing_statement_line (statement_id, position);

-- What was counted: the therapists, the clinic sessions with their play time, and the at-home accounts.
CREATE TABLE app.billing_statement_detail (
  id                 uuid PRIMARY KEY DEFAULT app.uuidv7(),
  statement_id       uuid NOT NULL REFERENCES app.billing_statement(id),
  kind               text NOT NULL CHECK (kind IN ('therapist', 'session', 'home')),
  -- therapist: who, their name as it was, and the first day they used the system that month
  user_id            uuid REFERENCES app.app_user(id),
  full_name          text,
  -- session and home: the patient
  patient_id         uuid REFERENCES app.patient(id),
  planned_session_id uuid,
  assignment_id      uuid,
  -- therapist: first day of use; session: the day played; home: the day home use started
  day                date,
  -- home: the day home use ended, if it has
  to_day             date,
  play_seconds       integer,
  minutes            integer
);
CREATE INDEX billing_statement_detail_ix ON app.billing_statement_detail (statement_id, kind, day);

-- ---------------------------------------------------------------- payments and credits (append-only)
CREATE TABLE app.billing_payment (
  id           uuid PRIMARY KEY DEFAULT app.uuidv7(),
  clinic_id    uuid NOT NULL REFERENCES app.clinic(id),
  statement_id uuid NOT NULL REFERENCES app.billing_statement(id),
  paid_on      date NOT NULL,
  -- Negative only for an entry that takes back a payment recorded by mistake.
  amount_cents integer NOT NULL CHECK (amount_cents <> 0),
  method       text NOT NULL CHECK (method IN ('bank_transfer', 'card', 'cheque', 'cash', 'other')),
  reference    text CHECK (reference IS NULL OR length(reference) <= 120),
  note         text CHECK (note IS NULL OR length(note) <= 500),
  -- The payment this entry takes back; a payment can be taken back once.
  reverses     uuid UNIQUE REFERENCES app.billing_payment(id),
  recorded_by  uuid NOT NULL REFERENCES app.app_user(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payment_sign CHECK ((reverses IS NULL) = (amount_cents > 0))
);
CREATE INDEX billing_payment_statement_ix ON app.billing_payment (statement_id);

CREATE TABLE app.billing_credit (
  id           uuid PRIMARY KEY DEFAULT app.uuidv7(),
  clinic_id    uuid NOT NULL REFERENCES app.clinic(id),
  statement_id uuid NOT NULL REFERENCES app.billing_statement(id),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  -- The clinic reads this.
  reason       text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  created_by   uuid NOT NULL REFERENCES app.app_user(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX billing_credit_statement_ix ON app.billing_credit (statement_id);

-- Each email sent about a statement, so none is sent twice. No patient data: the address is the billing contact's.
CREATE TABLE app.billing_notice (
  id           uuid PRIMARY KEY DEFAULT app.uuidv7(),
  clinic_id    uuid NOT NULL REFERENCES app.clinic(id),
  statement_id uuid NOT NULL REFERENCES app.billing_statement(id),
  kind         text NOT NULL CHECK (kind IN ('issued')),
  to_email     text NOT NULL,
  delivered    boolean NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (statement_id, kind)
);

-- ---------------------------------------------------------------- what may change
-- A draft may be recalculated or removed. An issued statement may only be voided. A void one never changes.
CREATE OR REPLACE FUNCTION app.billing_statement_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.state <> 'draft' THEN
      RAISE EXCEPTION 'an issued statement cannot be removed' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.state = 'void' THEN
    RAISE EXCEPTION 'a void statement cannot change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.state = 'issued' THEN
    IF NEW.state <> 'void'
       OR (NEW.clinic_id, NEW.month, NEW.number, NEW.package_name, NEW.price, NEW.terms_days, NEW.counts, NEW.total_cents, NEW.vat_number, NEW.calculated_at, NEW.issued_at, NEW.issued_by, NEW.due_date)
          IS DISTINCT FROM
          (OLD.clinic_id, OLD.month, OLD.number, OLD.package_name, OLD.price, OLD.terms_days, OLD.counts, OLD.total_cents, OLD.vat_number, OLD.calculated_at, OLD.issued_at, OLD.issued_by, OLD.due_date) THEN
      RAISE EXCEPTION 'an issued statement can only be voided' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF NEW.state = 'void' THEN
    RAISE EXCEPTION 'a draft is removed, not voided' USING ERRCODE = 'insufficient_privilege';
  ELSIF (NEW.clinic_id, NEW.month) IS DISTINCT FROM (OLD.clinic_id, OLD.month) THEN
    RAISE EXCEPTION 'a statement keeps its clinic and month' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER billing_statement_guard BEFORE UPDATE OR DELETE ON app.billing_statement
  FOR EACH ROW EXECUTE FUNCTION app.billing_statement_guard();

-- Lines and items belong to a draft; once the statement is issued they are fixed.
CREATE OR REPLACE FUNCTION app.billing_statement_part_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  sid uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.statement_id ELSE NEW.statement_id END;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.statement_id IS DISTINCT FROM OLD.statement_id THEN
    RAISE EXCEPTION 'a statement line stays on its statement' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (SELECT s.state FROM app.billing_statement s WHERE s.id = sid) IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'an issued statement''s lines cannot change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER billing_statement_line_guard BEFORE INSERT OR UPDATE OR DELETE ON app.billing_statement_line
  FOR EACH ROW EXECUTE FUNCTION app.billing_statement_part_guard();
CREATE TRIGGER billing_statement_detail_guard BEFORE INSERT OR UPDATE OR DELETE ON app.billing_statement_detail
  FOR EACH ROW EXECUTE FUNCTION app.billing_statement_part_guard();

-- Payments and credits go on an issued statement of the same clinic, and are never changed or removed.
CREATE OR REPLACE FUNCTION app.billing_money_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  s record;
BEGIN
  SELECT clinic_id, state INTO s FROM app.billing_statement WHERE id = NEW.statement_id;
  IF s.state IS DISTINCT FROM 'issued' THEN
    RAISE EXCEPTION 'payments and credits go on an issued statement' USING ERRCODE = 'check_violation';
  END IF;
  NEW.clinic_id := s.clinic_id;
  RETURN NEW;
END $$;
CREATE TRIGGER billing_payment_guard BEFORE INSERT ON app.billing_payment FOR EACH ROW EXECUTE FUNCTION app.billing_money_guard();
CREATE TRIGGER billing_credit_guard  BEFORE INSERT ON app.billing_credit  FOR EACH ROW EXECUTE FUNCTION app.billing_money_guard();
CREATE TRIGGER billing_payment_append_only BEFORE UPDATE OR DELETE ON app.billing_payment FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER billing_credit_append_only  BEFORE UPDATE OR DELETE ON app.billing_credit  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER billing_notice_append_only  BEFORE UPDATE OR DELETE ON app.billing_notice  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- ---------------------------------------------------------------- who may read a statement
CREATE OR REPLACE FUNCTION app.can_see_statement(p_statement uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.billing_statement s
     WHERE s.id = p_statement
       AND (app.is_platform_admin() OR (s.state <> 'draft' AND app.can_see_clinic_billing(s.clinic_id))))
$$;

ALTER TABLE app.billing_statement        ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.billing_statement        FORCE ROW LEVEL SECURITY;
ALTER TABLE app.billing_statement_line   ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.billing_statement_line   FORCE ROW LEVEL SECURITY;
ALTER TABLE app.billing_statement_detail ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.billing_statement_detail FORCE ROW LEVEL SECURITY;
ALTER TABLE app.billing_payment          ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.billing_payment          FORCE ROW LEVEL SECURITY;
ALTER TABLE app.billing_credit           ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.billing_credit           FORCE ROW LEVEL SECURITY;
ALTER TABLE app.billing_notice           ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.billing_notice           FORCE ROW LEVEL SECURITY;

CREATE POLICY billing_statement_read   ON app.billing_statement FOR SELECT
  USING (app.is_platform_admin() OR (state <> 'draft' AND app.can_see_clinic_billing(clinic_id)));
CREATE POLICY billing_statement_insert ON app.billing_statement FOR INSERT WITH CHECK (app.is_platform_admin());
CREATE POLICY billing_statement_update ON app.billing_statement FOR UPDATE USING (app.is_platform_admin()) WITH CHECK (app.is_platform_admin());
CREATE POLICY billing_statement_delete ON app.billing_statement FOR DELETE USING (app.is_platform_admin());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.billing_statement TO emb_app;

CREATE POLICY billing_line_read   ON app.billing_statement_line FOR SELECT USING (app.can_see_statement(statement_id));
CREATE POLICY billing_line_insert ON app.billing_statement_line FOR INSERT WITH CHECK (app.is_platform_admin());
CREATE POLICY billing_line_delete ON app.billing_statement_line FOR DELETE USING (app.is_platform_admin());
GRANT SELECT, INSERT, DELETE ON app.billing_statement_line TO emb_app;

CREATE POLICY billing_detail_read   ON app.billing_statement_detail FOR SELECT USING (app.can_see_statement(statement_id));
CREATE POLICY billing_detail_insert ON app.billing_statement_detail FOR INSERT WITH CHECK (app.is_platform_admin());
CREATE POLICY billing_detail_delete ON app.billing_statement_detail FOR DELETE USING (app.is_platform_admin());
GRANT SELECT, INSERT, DELETE ON app.billing_statement_detail TO emb_app;

CREATE POLICY billing_payment_read   ON app.billing_payment FOR SELECT USING (app.can_see_statement(statement_id));
CREATE POLICY billing_payment_insert ON app.billing_payment FOR INSERT WITH CHECK (app.is_platform_admin() AND recorded_by = app.current_user_id());
GRANT SELECT, INSERT ON app.billing_payment TO emb_app;

CREATE POLICY billing_credit_read   ON app.billing_credit FOR SELECT USING (app.can_see_statement(statement_id));
CREATE POLICY billing_credit_insert ON app.billing_credit FOR INSERT WITH CHECK (app.is_platform_admin() AND created_by = app.current_user_id());
GRANT SELECT, INSERT ON app.billing_credit TO emb_app;

CREATE POLICY billing_notice_read   ON app.billing_notice FOR SELECT USING (app.is_platform_admin());
CREATE POLICY billing_notice_insert ON app.billing_notice FOR INSERT WITH CHECK (app.is_platform_admin());
GRANT SELECT, INSERT ON app.billing_notice TO emb_app;

-- ---------------------------------------------------------------- what a clinic's manager may read and do
-- How to pay (bank details or however clinics pay), shown on the clinic's statements.
CREATE OR REPLACE FUNCTION app.billing_payment_instructions(p_clinic uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT s.payment_instructions FROM app.billing_settings s WHERE app.can_see_clinic_billing(p_clinic)
$$;

-- The clinic's manager may change who receives the billing emails; nothing else on the clinic's billing settings.
CREATE OR REPLACE FUNCTION app.set_billing_contact(p_clinic uuid, p_name text, p_email text, p_phone text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  IF NOT (app.is_platform_admin() OR app.can_see_clinic_billing(p_clinic)) THEN
    RETURN false;
  END IF;
  INSERT INTO app.clinic_billing (clinic_id, contact_name, contact_email, contact_phone)
  VALUES (p_clinic, p_name, p_email, p_phone)
  ON CONFLICT (clinic_id) DO UPDATE
    SET contact_name = EXCLUDED.contact_name, contact_email = EXCLUDED.contact_email, contact_phone = EXCLUDED.contact_phone, updated_at = now();
  RETURN true;
END $$;

-- For the protocol form: would setting this patient's protocol for home use add an at-home account to the clinic's
-- bill this month? Answers false unless billing is switched on for the clinic, so nobody hears about billing before
-- the platform admin has shown it to the clinic. Says nothing about prices.
CREATE OR REPLACE FUNCTION app.home_account_would_be_new(p_patient uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.patient p
      JOIN app.clinic c ON c.id = p.clinic_id
      JOIN app.clinic_billing b ON b.clinic_id = p.clinic_id AND b.visible_to_clinic AND NOT b.not_billed
     WHERE p.id = p_patient AND app.can_see_patient(p.id)
       AND NOT EXISTS (
         SELECT 1 FROM app.billing_home_span s
          WHERE s.patient_id = p.id AND s.clinic_id = p.clinic_id
            AND (s.to_day IS NULL OR s.to_day >= date_trunc('month', now() AT TIME ZONE c.timezone)::date)))
$$;

REVOKE EXECUTE ON FUNCTION app.can_see_statement(uuid), app.billing_payment_instructions(uuid), app.set_billing_contact(uuid, text, text, text), app.home_account_would_be_new(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.can_see_statement(uuid), app.billing_payment_instructions(uuid), app.set_billing_contact(uuid, text, text, text), app.home_account_would_be_new(uuid) TO emb_app;
REVOKE EXECUTE ON FUNCTION app.billing_statement_guard(), app.billing_statement_part_guard(), app.billing_money_guard() FROM PUBLIC;
