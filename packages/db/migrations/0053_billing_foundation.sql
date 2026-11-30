-- 0053: billing, phase 1 (billing design document; product owner, 2026-11-30).
--
-- What a clinic is billed for each month:
--   1. a licence for each therapist of the clinic who used the system in the month,
--   2. the minutes actually played in clinic sessions (each session rounded up to a whole minute),
--   3. a flat fee for each patient whose protocol was set for home use (home, or clinic and home) on any day.
-- Prices come from a package assigned to the clinic by the platform admin. This migration adds what has to be
-- recorded for (1) and (3), the packages and their prices, each clinic's billing settings, and the functions that
-- count a month. Statements, payments and follow-up come in later migrations.
--
-- Access: everything here is for platform admins. A clinic's managers get read access to their own clinic's
-- figures only when the platform admin has switched billing on for that clinic (clinic_billing.visible_to_clinic).
-- Therapists and guardians get nothing. The counting functions check this themselves; as in 0041 and 0050 the
-- policies call SECURITY DEFINER helpers and never another RLS table, and the helpers have a pinned search_path and
-- stay owned by the role running the migration.
--
-- No patient data leaves the clinic: the platform admin gets counts, therapist names and per-day totals; patient
-- names appear only in what a clinic's own manager reads.

-- ---------------------------------------------------------------- (1) who used the system, and when
-- One row per user per day they used the app. Until now sign-ins were not recorded anywhere, so the first month that
-- can be billed is the first full month after this ships.
CREATE TABLE app.staff_activity_day (
  user_id uuid NOT NULL REFERENCES app.app_user(id),
  day     date NOT NULL,
  PRIMARY KEY (user_id, day)
);
CREATE INDEX staff_activity_day_ix ON app.staff_activity_day (day);
ALTER TABLE app.staff_activity_day ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.staff_activity_day FORCE ROW LEVEL SECURITY;
-- Read by platform admins only; written only through app.note_activity().
CREATE POLICY staff_activity_read ON app.staff_activity_day FOR SELECT USING (app.is_platform_admin());
GRANT SELECT ON app.staff_activity_day TO emb_app;

-- Called once when the signed-in user's app loads: notes that they used the system today.
CREATE OR REPLACE FUNCTION app.note_activity()
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  INSERT INTO app.staff_activity_day (user_id, day)
  SELECT app.current_user_id(), (now() AT TIME ZONE 'UTC')::date
   WHERE app.current_user_id() IS NOT NULL
  ON CONFLICT DO NOTHING
$$;

-- ---------------------------------------------------------------- (3) at-home accounts
-- The stretch of days during which a patient's protocol was active and set for home use. Only the current setting is
-- kept on the protocol, so a trigger keeps this history: a span opens when a protocol becomes (active, home or
-- mixed) and closes when it stops being so (paused, ended, or switched back to clinic only).
CREATE TABLE app.billing_home_span (
  id            uuid PRIMARY KEY DEFAULT app.uuidv7(),
  assignment_id uuid NOT NULL REFERENCES app.protocol_assignment(id),
  patient_id    uuid NOT NULL REFERENCES app.patient(id),
  clinic_id     uuid NOT NULL REFERENCES app.clinic(id),
  from_day      date NOT NULL,
  to_day        date,
  CONSTRAINT home_span_days CHECK (to_day IS NULL OR to_day >= from_day)
);
CREATE UNIQUE INDEX billing_home_span_open_uq ON app.billing_home_span (assignment_id) WHERE to_day IS NULL;
CREATE INDEX billing_home_span_clinic_ix ON app.billing_home_span (clinic_id, from_day);

CREATE OR REPLACE FUNCTION app.track_home_span()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  was   boolean := TG_OP = 'UPDATE' AND OLD.status = 'active' AND OLD.setting IN ('home', 'mixed');
  is_on boolean := NEW.status = 'active' AND NEW.setting IN ('home', 'mixed');
  today date := (SELECT (now() AT TIME ZONE c.timezone)::date FROM app.clinic c WHERE c.id = NEW.clinic_id);
BEGIN
  IF is_on AND NOT was THEN
    INSERT INTO app.billing_home_span (assignment_id, patient_id, clinic_id, from_day)
    VALUES (NEW.id, NEW.patient_id, NEW.clinic_id, COALESCE(today, current_date))
    ON CONFLICT DO NOTHING;
  ELSIF was AND NOT is_on THEN
    UPDATE app.billing_home_span SET to_day = GREATEST(COALESCE(today, current_date), from_day)
     WHERE assignment_id = NEW.id AND to_day IS NULL;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER protocol_assignment_home_span
  AFTER INSERT OR UPDATE OF setting, status ON app.protocol_assignment
  FOR EACH ROW EXECUTE FUNCTION app.track_home_span();

-- Protocols that are already active and set for home use: their span starts today (earlier days are not billed by
-- the system).
INSERT INTO app.billing_home_span (assignment_id, patient_id, clinic_id, from_day)
SELECT a.id, a.patient_id, a.clinic_id, (now() AT TIME ZONE c.timezone)::date
  FROM app.protocol_assignment a JOIN app.clinic c ON c.id = a.clinic_id
 WHERE a.status = 'active' AND a.setting IN ('home', 'mixed');

-- ---------------------------------------------------------------- packages and their prices
CREATE TABLE app.billing_package (
  id          uuid PRIMARY KEY DEFAULT app.uuidv7(),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  state       text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'retired')),
  is_default  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX billing_package_name_uq ON app.billing_package (lower(btrim(name)));
-- At most one package is the one new clinics get.
CREATE UNIQUE INDEX billing_package_default_uq ON app.billing_package (is_default) WHERE is_default;

-- A package's prices from a given month on. Editing prices adds a version; earlier months keep the prices they had.
-- Money is whole cents; a per-minute price is in mills (thousandths of a dollar, $0.25 = 250).
CREATE TABLE app.billing_package_version (
  id               uuid PRIMARY KEY DEFAULT app.uuidv7(),
  package_id       uuid NOT NULL REFERENCES app.billing_package(id),
  effective_month  date NOT NULL CHECK (extract(day FROM effective_month) = 1),
  licence_cents    integer NOT NULL CHECK (licence_cents >= 0),
  home_cents       integer NOT NULL CHECK (home_cents >= 0),
  -- [{"from_minute": 1, "mills_per_minute": 250}, ...] ascending; the first starts at 1 (checked by the API).
  steps            jsonb NOT NULL CHECK (jsonb_typeof(steps) = 'array' AND jsonb_array_length(steps) >= 1),
  step_logic       text NOT NULL DEFAULT 'graduated' CHECK (step_logic IN ('graduated', 'volume')),
  included_minutes integer CHECK (included_minutes >= 0),
  minimum_cents    integer CHECK (minimum_cents >= 0),
  discount_percent numeric(5, 2) CHECK (discount_percent BETWEEN 0 AND 100),
  terms_days       smallint NOT NULL DEFAULT 14 CHECK (terms_days BETWEEN 0 AND 120),
  created_by       uuid REFERENCES app.app_user(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (package_id, effective_month)
);

-- Per clinic: who gets the bills, the VAT number, and the switches the platform admin holds.
CREATE TABLE app.clinic_billing (
  clinic_id         uuid PRIMARY KEY REFERENCES app.clinic(id),
  contact_name      text CHECK (contact_name IS NULL OR length(contact_name) <= 120),
  contact_email     text CHECK (contact_email IS NULL OR contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  contact_phone     text CHECK (contact_phone IS NULL OR length(contact_phone) <= 40),
  vat_number        text CHECK (vat_number IS NULL OR length(vat_number) <= 40),
  -- No statement before this month (a free trial, or a clinic that joined late).
  billing_start     date CHECK (billing_start IS NULL OR extract(day FROM billing_start) = 1),
  -- Demo, test and pilot clinics: usage is shown, nothing is billed.
  not_billed        boolean NOT NULL DEFAULT false,
  -- Off: the clinic sees nothing about billing and gets no billing emails.
  visible_to_clinic boolean NOT NULL DEFAULT false,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Which package a clinic has from which month (history). A clinic with no row uses the default package.
CREATE TABLE app.clinic_package (
  id              uuid PRIMARY KEY DEFAULT app.uuidv7(),
  clinic_id       uuid NOT NULL REFERENCES app.clinic(id),
  package_id      uuid NOT NULL REFERENCES app.billing_package(id),
  effective_month date NOT NULL CHECK (extract(day FROM effective_month) = 1),
  assigned_by     uuid REFERENCES app.app_user(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (clinic_id, effective_month)
);

-- Platform-wide billing settings (one row).
CREATE TABLE app.billing_settings (
  id                  boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- The first month the system bills; earlier months are calculated for comparison only.
  first_billed_month  date NOT NULL DEFAULT DATE '2027-01-01' CHECK (extract(day FROM first_billed_month) = 1),
  payment_instructions text NOT NULL DEFAULT '' CHECK (length(payment_instructions) <= 2000),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
INSERT INTO app.billing_settings DEFAULT VALUES;

-- ---------------------------------------------------------------- who may see a clinic's billing
-- The platform admin always; the clinic's own manager or organisation admin once billing is switched on for it.
CREATE OR REPLACE FUNCTION app.can_see_clinic_billing(p_clinic uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT app.is_platform_admin()
      OR (app.has_clinic_role(p_clinic, ARRAY['clinic_manager', 'org_admin']::app.member_role[])
          AND COALESCE((SELECT b.visible_to_clinic FROM app.clinic_billing b WHERE b.clinic_id = p_clinic), false))
$$;

ALTER TABLE app.billing_home_span       ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.billing_home_span       FORCE ROW LEVEL SECURITY;
ALTER TABLE app.billing_package         ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.billing_package         FORCE ROW LEVEL SECURITY;
ALTER TABLE app.billing_package_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.billing_package_version FORCE ROW LEVEL SECURITY;
ALTER TABLE app.clinic_billing          ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.clinic_billing          FORCE ROW LEVEL SECURITY;
ALTER TABLE app.clinic_package          ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.clinic_package          FORCE ROW LEVEL SECURITY;
ALTER TABLE app.billing_settings        ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.billing_settings        FORCE ROW LEVEL SECURITY;

-- Home spans: read by whoever may see the clinic's billing; written only by the trigger.
CREATE POLICY home_span_read ON app.billing_home_span FOR SELECT USING (app.can_see_clinic_billing(clinic_id));
GRANT SELECT ON app.billing_home_span TO emb_app;

-- Packages, versions, assignments, settings: the platform admin's. (Clinic managers read their own package
-- through app.billing_price_for, below, not from these tables.)
CREATE POLICY billing_package_read   ON app.billing_package FOR SELECT USING (app.is_platform_admin());
CREATE POLICY billing_package_insert ON app.billing_package FOR INSERT WITH CHECK (app.is_platform_admin());
CREATE POLICY billing_package_update ON app.billing_package FOR UPDATE USING (app.is_platform_admin()) WITH CHECK (app.is_platform_admin());
GRANT SELECT, INSERT ON app.billing_package TO emb_app;
GRANT UPDATE (name, description, state, is_default) ON app.billing_package TO emb_app;

-- Editing prices adds a version for the month they start; earlier months keep theirs.
CREATE POLICY billing_version_read   ON app.billing_package_version FOR SELECT USING (app.is_platform_admin());
CREATE POLICY billing_version_insert ON app.billing_package_version FOR INSERT WITH CHECK (app.is_platform_admin() AND created_by = app.current_user_id());
-- A version may be corrected until its month has been billed (statements, in a later migration, keep their own copy
-- of the prices they were calculated with).
CREATE POLICY billing_version_update ON app.billing_package_version FOR UPDATE USING (app.is_platform_admin()) WITH CHECK (app.is_platform_admin() AND created_by = app.current_user_id());
GRANT SELECT, INSERT ON app.billing_package_version TO emb_app;
GRANT UPDATE (licence_cents, home_cents, steps, step_logic, included_minutes, minimum_cents, discount_percent, terms_days, created_by) ON app.billing_package_version TO emb_app;

CREATE POLICY clinic_billing_read   ON app.clinic_billing FOR SELECT USING (app.can_see_clinic_billing(clinic_id));
CREATE POLICY clinic_billing_insert ON app.clinic_billing FOR INSERT WITH CHECK (app.is_platform_admin());
CREATE POLICY clinic_billing_update ON app.clinic_billing FOR UPDATE USING (app.is_platform_admin()) WITH CHECK (app.is_platform_admin());
GRANT SELECT, INSERT, UPDATE ON app.clinic_billing TO emb_app;

CREATE POLICY clinic_package_read   ON app.clinic_package FOR SELECT USING (app.is_platform_admin());
CREATE POLICY clinic_package_insert ON app.clinic_package FOR INSERT WITH CHECK (app.is_platform_admin() AND assigned_by = app.current_user_id());
CREATE POLICY clinic_package_update ON app.clinic_package FOR UPDATE USING (app.is_platform_admin()) WITH CHECK (app.is_platform_admin() AND assigned_by = app.current_user_id());
GRANT SELECT, INSERT ON app.clinic_package TO emb_app;
GRANT UPDATE (package_id, assigned_by) ON app.clinic_package TO emb_app;

CREATE POLICY billing_settings_read   ON app.billing_settings FOR SELECT USING (app.is_platform_admin());
CREATE POLICY billing_settings_update ON app.billing_settings FOR UPDATE USING (app.is_platform_admin()) WITH CHECK (app.is_platform_admin());
GRANT SELECT ON app.billing_settings TO emb_app;
GRANT UPDATE (first_billed_month, payment_instructions, updated_at) ON app.billing_settings TO emb_app;

-- ---------------------------------------------------------------- counting a month
-- All of these answer nothing to a caller who may not see the clinic's billing. p_month is the first of the month;
-- the month runs in the clinic's own time zone.

-- The package and prices a clinic has in a month: its own assignment, else the default package; the newest price
-- version that had started by then.
CREATE OR REPLACE FUNCTION app.billing_price_for(p_clinic uuid, p_month date)
RETURNS TABLE (package_id uuid, package_name text, version_id uuid, effective_month date, licence_cents integer, home_cents integer,
               steps jsonb, step_logic text, included_minutes integer, minimum_cents integer, discount_percent numeric, terms_days smallint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  WITH pick AS (
    SELECT COALESCE(
      (SELECT cp.package_id FROM app.clinic_package cp WHERE cp.clinic_id = p_clinic AND cp.effective_month <= p_month ORDER BY cp.effective_month DESC LIMIT 1),
      (SELECT cp.package_id FROM app.clinic_package cp WHERE cp.clinic_id = p_clinic ORDER BY cp.effective_month LIMIT 1),
      (SELECT p.id FROM app.billing_package p WHERE p.is_default)) AS package_id
  )
  SELECT p.id, p.name, v.id, v.effective_month, v.licence_cents, v.home_cents, v.steps, v.step_logic, v.included_minutes, v.minimum_cents, v.discount_percent, v.terms_days
    FROM pick JOIN app.billing_package p ON p.id = pick.package_id
    JOIN LATERAL (
      SELECT * FROM app.billing_package_version x WHERE x.package_id = p.id
       ORDER BY (x.effective_month <= p_month) DESC, CASE WHEN x.effective_month <= p_month THEN x.effective_month END DESC, x.effective_month ASC
       LIMIT 1) v ON true
   WHERE app.can_see_clinic_billing(p_clinic)
$$;

-- Therapists of the clinic who used the system in the month, with the first day they did.
CREATE OR REPLACE FUNCTION app.billing_month_therapists(p_clinic uuid, p_month date)
RETURNS TABLE (user_id uuid, full_name text, first_day date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT u.id, u.full_name, min(d.day)
    FROM app.clinic c
    JOIN app.membership m ON m.role = 'therapist' AND m.status = 'active'
                         AND (m.clinic_id = c.id OR (m.clinic_id IS NULL AND m.organization_id = c.organization_id))
    JOIN app.app_user u ON u.id = m.user_id
    JOIN app.staff_activity_day d ON d.user_id = u.id AND d.day >= p_month AND d.day < (p_month + interval '1 month')::date
   WHERE c.id = p_clinic AND app.can_see_clinic_billing(p_clinic)
   GROUP BY u.id, u.full_name
   ORDER BY u.full_name
$$;

-- Play in the clinic during the month, one row per session: the seconds its games actually ran (pauses excluded)
-- plus the seconds its videos were actually watched. Home play is left out: a game result says where it was played,
-- and a video view counts as home when a guardian recorded it.
CREATE OR REPLACE FUNCTION app.billing_month_sessions(p_clinic uuid, p_month date)
RETURNS TABLE (session_key uuid, planned_session_id uuid, patient_id uuid, day date, play_seconds integer, minutes integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  WITH b AS (
    SELECT c.timezone AS tz, (p_month::timestamp AT TIME ZONE c.timezone) AS t0, ((p_month + interval '1 month')::timestamp AT TIME ZONE c.timezone) AS t1
      FROM app.clinic c WHERE c.id = p_clinic AND app.can_see_clinic_billing(p_clinic)
  ), parts AS (
    SELECT COALESCE(g.planned_session_id, g.id) AS session_key, g.planned_session_id, g.patient_id, g.ended_at, (g.active_ms / 1000.0) AS secs
      FROM app.game_session g, b
     WHERE g.clinic_id = p_clinic AND g.location = 'clinic' AND g.ended_at >= b.t0 AND g.ended_at < b.t1
    UNION ALL
    SELECT v.planned_session_id, v.planned_session_id, v.patient_id, v.ended_at, v.watched_s::numeric
      FROM app.video_view v, b
     WHERE v.clinic_id = p_clinic AND v.ended_at >= b.t0 AND v.ended_at < b.t1
       AND NOT EXISTS (SELECT 1 FROM app.guardian gu WHERE gu.user_id = v.recorded_by)
  )
  SELECT p.session_key, min(p.planned_session_id::text)::uuid, min(p.patient_id::text)::uuid, (min(p.ended_at) AT TIME ZONE (SELECT tz FROM b))::date,
         ceil(sum(p.secs))::int, ceil(sum(p.secs) / 60.0)::int
    FROM parts p
   GROUP BY p.session_key
  HAVING sum(p.secs) > 0
$$;

-- Patients with an at-home account in the month: a home span that overlaps it.
CREATE OR REPLACE FUNCTION app.billing_month_home(p_clinic uuid, p_month date)
RETURNS TABLE (patient_id uuid, assignment_id uuid, from_day date, to_day date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT DISTINCT ON (s.patient_id) s.patient_id, s.assignment_id, s.from_day, s.to_day
    FROM app.billing_home_span s
   WHERE s.clinic_id = p_clinic AND app.can_see_clinic_billing(p_clinic)
     AND s.from_day < (p_month + interval '1 month')::date AND (s.to_day IS NULL OR s.to_day >= p_month)
   ORDER BY s.patient_id, s.from_day
$$;

-- The month's three counts.
CREATE OR REPLACE FUNCTION app.billing_month_counts(p_clinic uuid, p_month date)
RETURNS TABLE (therapists integer, sessions integer, minutes integer, play_seconds bigint, home_accounts integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT (SELECT count(*)::int FROM app.billing_month_therapists(p_clinic, p_month)),
         (SELECT count(*)::int FROM app.billing_month_sessions(p_clinic, p_month)),
         (SELECT COALESCE(sum(s.minutes), 0)::int FROM app.billing_month_sessions(p_clinic, p_month) s),
         (SELECT COALESCE(sum(s.play_seconds), 0)::bigint FROM app.billing_month_sessions(p_clinic, p_month) s),
         (SELECT count(*)::int FROM app.billing_month_home(p_clinic, p_month))
   WHERE app.can_see_clinic_billing(p_clinic)
$$;

REVOKE EXECUTE ON FUNCTION app.note_activity(), app.can_see_clinic_billing(uuid), app.billing_price_for(uuid, date), app.billing_month_therapists(uuid, date),
  app.billing_month_sessions(uuid, date), app.billing_month_home(uuid, date), app.billing_month_counts(uuid, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.note_activity(), app.can_see_clinic_billing(uuid), app.billing_price_for(uuid, date), app.billing_month_therapists(uuid, date),
  app.billing_month_sessions(uuid, date), app.billing_month_home(uuid, date), app.billing_month_counts(uuid, date) TO emb_app;
REVOKE EXECUTE ON FUNCTION app.track_home_span() FROM PUBLIC;

-- ---------------------------------------------------------------- the two packages in use (30 Nov 2026)
WITH basic AS (
  INSERT INTO app.billing_package (name, description, is_default) VALUES ('Basic', 'Standard prices', true) RETURNING id
), melillo AS (
  INSERT INTO app.billing_package (name, description) VALUES ('Melillo Centers', 'Special prices for Melillo Centers') RETURNING id
)
INSERT INTO app.billing_package_version (package_id, effective_month, licence_cents, home_cents, steps)
SELECT id, DATE '2026-12-01', 9900, 3500,
       '[{"from_minute":1,"mills_per_minute":250},{"from_minute":601,"mills_per_minute":240},{"from_minute":1201,"mills_per_minute":230},{"from_minute":1801,"mills_per_minute":220},{"from_minute":3001,"mills_per_minute":210},{"from_minute":6001,"mills_per_minute":200}]'::jsonb
  FROM basic
UNION ALL
SELECT id, DATE '2026-12-01', 9900, 2800,
       '[{"from_minute":1,"mills_per_minute":200},{"from_minute":3001,"mills_per_minute":130},{"from_minute":6001,"mills_per_minute":120},{"from_minute":10001,"mills_per_minute":100}]'::jsonb
  FROM melillo;
