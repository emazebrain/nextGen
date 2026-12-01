-- 0057: billing, phase 3c (billing design document, "Set up a payment plan"; ADR 0028).
--
-- A payment plan splits what is left to pay on an issued statement into dated instalments. While a plan is live,
-- the statement's due date is the date of the first instalment that payments have not yet covered, so each
-- instalment is followed exactly like a statement: reminder, overdue, to-call list.
--
-- The statement itself is not changed (0054). A plan's instalments are fixed once made; a plan is ended (with a
-- reason) and a new one made if the agreement changes. One live plan per statement.
-- Access: the platform admin writes; a clinic's managers read the plan on their own issued statements.

CREATE TABLE app.billing_plan (
  id                uuid PRIMARY KEY DEFAULT app.uuidv7(),
  clinic_id         uuid NOT NULL REFERENCES app.clinic(id),
  statement_id      uuid NOT NULL REFERENCES app.billing_statement(id),
  -- Payments and credits already on the statement when the plan was made: instalments count from there.
  paid_before_cents integer NOT NULL CHECK (paid_before_cents >= 0),
  created_by        uuid NOT NULL REFERENCES app.app_user(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  ended_at          timestamptz,
  ended_by          uuid REFERENCES app.app_user(id),
  end_reason        text CHECK (end_reason IS NULL OR length(btrim(end_reason)) BETWEEN 1 AND 500),
  CONSTRAINT plan_end_fields CHECK ((ended_at IS NULL) = (end_reason IS NULL))
);
CREATE UNIQUE INDEX billing_plan_live_uq ON app.billing_plan (statement_id) WHERE ended_at IS NULL;

CREATE TABLE app.billing_plan_instalment (
  id           uuid PRIMARY KEY DEFAULT app.uuidv7(),
  plan_id      uuid NOT NULL REFERENCES app.billing_plan(id),
  due_date     date NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  UNIQUE (plan_id, due_date)
);

CREATE TRIGGER billing_plan_guard BEFORE INSERT ON app.billing_plan FOR EACH ROW EXECUTE FUNCTION app.billing_money_guard();
-- A plan can only be ended, once.
CREATE OR REPLACE FUNCTION app.billing_plan_end_only()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.ended_at IS NOT NULL
     OR (NEW.id, NEW.clinic_id, NEW.statement_id, NEW.paid_before_cents, NEW.created_by, NEW.created_at)
        IS DISTINCT FROM (OLD.id, OLD.clinic_id, OLD.statement_id, OLD.paid_before_cents, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'a payment plan can only be ended' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER billing_plan_end_only BEFORE UPDATE OR DELETE ON app.billing_plan FOR EACH ROW EXECUTE FUNCTION app.billing_plan_end_only();
CREATE TRIGGER billing_plan_instalment_append_only BEFORE UPDATE OR DELETE ON app.billing_plan_instalment FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

CREATE OR REPLACE FUNCTION app.can_see_plan(p_plan uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.billing_plan pl WHERE pl.id = p_plan AND app.can_see_statement(pl.statement_id))
$$;

ALTER TABLE app.billing_plan            ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.billing_plan            FORCE ROW LEVEL SECURITY;
ALTER TABLE app.billing_plan_instalment ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.billing_plan_instalment FORCE ROW LEVEL SECURITY;
CREATE POLICY billing_plan_read   ON app.billing_plan FOR SELECT USING (app.can_see_statement(statement_id));
CREATE POLICY billing_plan_insert ON app.billing_plan FOR INSERT WITH CHECK (app.is_platform_admin() AND created_by = app.current_user_id());
CREATE POLICY billing_plan_update ON app.billing_plan FOR UPDATE USING (app.is_platform_admin()) WITH CHECK (app.is_platform_admin());
GRANT SELECT, INSERT, UPDATE ON app.billing_plan TO emb_app;
CREATE POLICY billing_plan_instalment_read   ON app.billing_plan_instalment FOR SELECT USING (app.can_see_plan(plan_id));
CREATE POLICY billing_plan_instalment_insert ON app.billing_plan_instalment FOR INSERT WITH CHECK (app.is_platform_admin());
GRANT SELECT, INSERT ON app.billing_plan_instalment TO emb_app;

-- The due date that counts for a statement, in this order: the first instalment of a live plan that payments have
-- not yet covered; else the newest "more time" given (0055); else the statement's own due date.
-- Runs as the caller: it reads only rows the caller may read.
CREATE OR REPLACE FUNCTION app.statement_due(p_statement uuid)
RETURNS date LANGUAGE sql STABLE SET search_path = app, pg_temp AS $$
  SELECT COALESCE(
    (SELECT i.due_date
       FROM app.billing_plan pl
       CROSS JOIN LATERAL (
         SELECT x.due_date, sum(x.amount_cents) OVER (ORDER BY x.due_date) AS covered_at
           FROM app.billing_plan_instalment x WHERE x.plan_id = pl.id) i
      WHERE pl.statement_id = p_statement AND pl.ended_at IS NULL
        AND i.covered_at > COALESCE((SELECT sum(p.amount_cents) FROM app.billing_payment p WHERE p.statement_id = p_statement), 0)
                         + COALESCE((SELECT sum(k.amount_cents) FROM app.billing_credit k WHERE k.statement_id = p_statement), 0)
                         - pl.paid_before_cents
      ORDER BY i.due_date LIMIT 1),
    (SELECT e.due_date FROM app.billing_due_extension e WHERE e.statement_id = p_statement ORDER BY e.created_at DESC LIMIT 1),
    (SELECT s.due_date FROM app.billing_statement s WHERE s.id = p_statement))
$$;

REVOKE EXECUTE ON FUNCTION app.can_see_plan(uuid), app.statement_due(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.can_see_plan(uuid), app.statement_due(uuid) TO emb_app;
REVOKE EXECUTE ON FUNCTION app.billing_plan_end_only() FROM PUBLIC;
