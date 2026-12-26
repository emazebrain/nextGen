-- Challenge Games (ADR 0047): the clinical rules one person approves, the sets that are played, their results, and
-- the price of a finished set. For now only platform admins reach any of it, and only with invented patients: a set
-- a clinic pays for needs clinic_id, which no policy here lets the application write. Clinics come in a later step.

-- ---------------------------------------------------------------- who approves the clinical rules
-- One person at a time. A platform admin names another platform admin; nobody can name themselves.
CREATE TABLE app.clinical_lead (
  id           boolean PRIMARY KEY DEFAULT true CHECK (id),
  user_id      uuid NOT NULL REFERENCES app.app_user (id),
  appointed_by uuid NOT NULL REFERENCES app.app_user (id),
  appointed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (user_id <> appointed_by)
);
ALTER TABLE app.clinical_lead ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.clinical_lead FORCE ROW LEVEL SECURITY;
CREATE POLICY clinical_lead_read ON app.clinical_lead FOR SELECT USING (app.is_platform_admin());
GRANT SELECT ON app.clinical_lead TO emb_app;
GRANT SELECT ON app.clinical_lead TO emb_rls_helper;

-- The lead must still be a platform admin, so removing that access removes the approval right with it.
CREATE OR REPLACE FUNCTION app.is_clinical_lead()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT app.is_platform_admin() AND EXISTS (SELECT 1 FROM app.clinical_lead l WHERE l.user_id = app.current_user_id())
$$;
ALTER FUNCTION app.is_clinical_lead() OWNER TO emb_rls_helper;
REVOKE EXECUTE ON FUNCTION app.is_clinical_lead() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.is_clinical_lead() TO emb_app;

CREATE OR REPLACE FUNCTION app.appoint_clinical_lead(p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  IF NOT app.is_platform_admin() THEN RAISE EXCEPTION 'platform_admin_required' USING ERRCODE = '42501'; END IF;
  IF p_user = app.current_user_id() THEN RAISE EXCEPTION 'cannot_appoint_self' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.membership m WHERE m.user_id = p_user AND m.status = 'active' AND m.role = 'platform_admin') THEN
    RAISE EXCEPTION 'not_a_platform_admin' USING ERRCODE = '23514';
  END IF;
  INSERT INTO app.clinical_lead (user_id, appointed_by) VALUES (p_user, app.current_user_id())
  ON CONFLICT (id) DO UPDATE SET user_id = EXCLUDED.user_id, appointed_by = EXCLUDED.appointed_by, appointed_at = now();
  PERFORM app.record_audit('permission_change', 'clinical_lead', p_user);
END $$;
REVOKE EXECUTE ON FUNCTION app.appoint_clinical_lead(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.appoint_clinical_lead(uuid) TO emb_app;

-- ---------------------------------------------------------------- the rules: drafts and approved versions
-- subject: 'set' (which games, their order, when to warn about a repeat), 'results' (what the results screen shows),
-- or a game's id (that game's settings). The application checks the contents; the database keeps them.
CREATE TABLE app.clinical_rule_draft (
  subject    text PRIMARY KEY CHECK (subject ~ '^[a-z0-9-]{1,60}$'),
  body       jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object' AND pg_column_size(body) <= 65536),
  updated_by uuid NOT NULL REFERENCES app.app_user (id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app.clinical_rule_draft ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.clinical_rule_draft FORCE ROW LEVEL SECURITY;
CREATE POLICY clinical_rule_draft_read   ON app.clinical_rule_draft FOR SELECT USING (app.is_platform_admin());
CREATE POLICY clinical_rule_draft_insert ON app.clinical_rule_draft FOR INSERT WITH CHECK (app.is_platform_admin() AND updated_by = app.current_user_id());
CREATE POLICY clinical_rule_draft_update ON app.clinical_rule_draft FOR UPDATE USING (app.is_platform_admin()) WITH CHECK (app.is_platform_admin() AND updated_by = app.current_user_id());
CREATE POLICY clinical_rule_draft_delete ON app.clinical_rule_draft FOR DELETE USING (app.is_platform_admin());
GRANT SELECT, INSERT, DELETE ON app.clinical_rule_draft TO emb_app;
GRANT UPDATE (body, updated_by, updated_at) ON app.clinical_rule_draft TO emb_app;

-- Every approval is a new version and none is ever changed. Only the clinical lead can add one.
CREATE TABLE app.clinical_rule_version (
  id          uuid PRIMARY KEY DEFAULT app.uuidv7(),
  subject     text NOT NULL CHECK (subject ~ '^[a-z0-9-]{1,60}$'),
  version     integer NOT NULL CHECK (version >= 1),
  body        jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object' AND pg_column_size(body) <= 65536),
  why         text NOT NULL CHECK (length(btrim(why)) BETWEEN 1 AND 1000),
  approved_by uuid NOT NULL REFERENCES app.app_user (id),
  approved_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (subject, version)
);
ALTER TABLE app.clinical_rule_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.clinical_rule_version FORCE ROW LEVEL SECURITY;
CREATE POLICY clinical_rule_version_read   ON app.clinical_rule_version FOR SELECT USING (app.is_platform_admin());
CREATE POLICY clinical_rule_version_insert ON app.clinical_rule_version FOR INSERT WITH CHECK (app.is_clinical_lead() AND approved_by = app.current_user_id());
GRANT SELECT, INSERT ON app.clinical_rule_version TO emb_app;
CREATE TRIGGER clinical_rule_version_append_only BEFORE UPDATE OR DELETE ON app.clinical_rule_version FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER audit_clinical_rule_version AFTER INSERT ON app.clinical_rule_version FOR EACH ROW EXECUTE FUNCTION app.audit_row_change();

-- ---------------------------------------------------------------- the price of a finished set
ALTER TABLE app.billing_settings ADD COLUMN challenge_price_cents integer NOT NULL DEFAULT 200 CHECK (challenge_price_cents BETWEEN 0 AND 1000000);
GRANT UPDATE (challenge_price_cents) ON app.billing_settings TO emb_app;

-- ---------------------------------------------------------------- sets and results
-- A set is every game in it, played one after the other in one sitting. Its settings and price are fixed when it
-- starts, so a later change never touches it.
CREATE TABLE app.challenge_set (
  id           uuid PRIMARY KEY,
  clinic_id    uuid REFERENCES app.clinic (id),
  -- One of the invented patients of the platform admins' own runs, by number: never a real person's details.
  demo_patient smallint CHECK (demo_patient BETWEEN 1 AND 6),
  started_by   uuid NOT NULL REFERENCES app.app_user (id),
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  games        text[] NOT NULL CHECK (cardinality(games) BETWEEN 1 AND 10),
  -- What the set was played with: { "<subject>": { "version": n | null, "body": {…} } }. version null = not approved.
  rules        jsonb NOT NULL CHECK (jsonb_typeof(rules) = 'object' AND pg_column_size(rules) <= 131072),
  -- A draft tried out before approval: kept apart from the runs that can be compared.
  is_draft     boolean NOT NULL DEFAULT false,
  price_cents  integer NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  CHECK ((clinic_id IS NULL) = (demo_patient IS NOT NULL)),
  CHECK (finished_at IS NULL OR finished_at >= started_at)
);
CREATE INDEX challenge_set_admin_ix  ON app.challenge_set (started_at DESC) WHERE clinic_id IS NULL;
CREATE INDEX challenge_set_clinic_ix ON app.challenge_set (clinic_id, finished_at) WHERE clinic_id IS NOT NULL;

-- Whoever starts the set, its price is the platform's price at that moment, times its games.
CREATE OR REPLACE FUNCTION app.challenge_set_price() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  NEW.price_cents := cardinality(NEW.games) * (SELECT s.challenge_price_cents FROM app.billing_settings s);
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION app.challenge_set_price() FROM PUBLIC;
CREATE TRIGGER challenge_set_price BEFORE INSERT ON app.challenge_set FOR EACH ROW EXECUTE FUNCTION app.challenge_set_price();

-- The only change a set ever sees is being finished, once.
CREATE OR REPLACE FUNCTION app.challenge_set_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.finished_at IS NOT NULL OR NEW.finished_at IS NULL
     OR (to_jsonb(NEW) - 'finished_at') IS DISTINCT FROM (to_jsonb(OLD) - 'finished_at') THEN
    RAISE EXCEPTION 'challenge_set can only be finished, once' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER challenge_set_guard BEFORE UPDATE OR DELETE ON app.challenge_set FOR EACH ROW EXECUTE FUNCTION app.challenge_set_guard();
CREATE TRIGGER audit_challenge_set AFTER INSERT OR UPDATE ON app.challenge_set FOR EACH ROW EXECUTE FUNCTION app.audit_row_change();

ALTER TABLE app.challenge_set ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.challenge_set FORCE ROW LEVEL SECURITY;
CREATE POLICY challenge_set_read   ON app.challenge_set FOR SELECT USING (clinic_id IS NULL AND app.is_platform_admin());
CREATE POLICY challenge_set_insert ON app.challenge_set FOR INSERT WITH CHECK (clinic_id IS NULL AND app.is_platform_admin() AND started_by = app.current_user_id() AND finished_at IS NULL);
CREATE POLICY challenge_set_finish ON app.challenge_set FOR UPDATE USING (clinic_id IS NULL AND app.is_platform_admin() AND started_by = app.current_user_id())
                                                              WITH CHECK (clinic_id IS NULL AND app.is_platform_admin() AND started_by = app.current_user_id());
GRANT SELECT, INSERT ON app.challenge_set TO emb_app;
GRANT UPDATE (finished_at) ON app.challenge_set TO emb_app;

-- One game of a set. id is the session id the device made (UUIDv7), so sending a result twice stores it once.
CREATE TABLE app.challenge_result (
  id           uuid PRIMARY KEY,
  set_id       uuid NOT NULL REFERENCES app.challenge_set (id),
  game_id      text NOT NULL CHECK (game_id ~ '^[a-z0-9-]{1,60}$'),
  game_version text NOT NULL CHECK (length(game_version) <= 40),
  status       text NOT NULL CHECK (status IN ('completed', 'aborted')),
  recorded_by  uuid NOT NULL REFERENCES app.app_user (id),
  recorded_at  timestamptz NOT NULL DEFAULT now(),
  metrics      jsonb NOT NULL CHECK (jsonb_typeof(metrics) = 'object' AND pg_column_size(metrics) <= 1048576),
  -- Eye movement figures worked out on the device. Numbers only: no picture ever leaves the device (ADR 0048).
  eye          jsonb CHECK (eye IS NULL OR (jsonb_typeof(eye) = 'object' AND pg_column_size(eye) <= 65536))
);
CREATE UNIQUE INDEX challenge_result_once ON app.challenge_result (set_id, game_id) WHERE status = 'completed';
CREATE INDEX challenge_result_set_ix ON app.challenge_result (set_id);
ALTER TABLE app.challenge_result ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.challenge_result FORCE ROW LEVEL SECURITY;
CREATE POLICY challenge_result_read   ON app.challenge_result FOR SELECT USING (EXISTS (SELECT 1 FROM app.challenge_set s WHERE s.id = set_id));
CREATE POLICY challenge_result_insert ON app.challenge_result FOR INSERT WITH CHECK (recorded_by = app.current_user_id()
  AND EXISTS (SELECT 1 FROM app.challenge_set s WHERE s.id = set_id AND s.started_by = app.current_user_id() AND game_id = ANY (s.games)));
GRANT SELECT, INSERT ON app.challenge_result TO emb_app;
CREATE TRIGGER challenge_result_append_only BEFORE UPDATE OR DELETE ON app.challenge_result FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER audit_challenge_result AFTER INSERT ON app.challenge_result FOR EACH ROW EXECUTE FUNCTION app.audit_row_change();

-- ---------------------------------------------------------------- the bill
-- A clinic's finished sets in a month, by price. Counted in the month the set was finished, in the clinic's own time
-- zone. Unfinished sets, drafts and the platform admins' own runs are never here.
CREATE OR REPLACE FUNCTION app.billing_month_challenges(p_clinic uuid, p_month date)
RETURNS TABLE (price_cents integer, sets integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT s.price_cents, count(*)::int
    FROM app.challenge_set s JOIN app.clinic c ON c.id = s.clinic_id
   WHERE s.clinic_id = p_clinic AND app.can_see_clinic_billing(p_clinic) AND NOT s.is_draft
     AND s.finished_at >= (p_month::timestamp AT TIME ZONE c.timezone)
     AND s.finished_at <  ((p_month + interval '1 month')::timestamp AT TIME ZONE c.timezone)
   GROUP BY s.price_cents ORDER BY s.price_cents
$$;
REVOKE EXECUTE ON FUNCTION app.billing_month_challenges(uuid, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.billing_month_challenges(uuid, date) TO emb_app;

ALTER TABLE app.billing_statement_line DROP CONSTRAINT billing_statement_line_kind_check;
ALTER TABLE app.billing_statement_line ADD CONSTRAINT billing_statement_line_kind_check
  CHECK (kind IN ('licence', 'minutes', 'home', 'challenge', 'discount', 'minimum', 'credit', 'charge', 'note'));
