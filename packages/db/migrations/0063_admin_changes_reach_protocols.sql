-- 0063: what the system admin changes reaches protocols already given out, and the people affected are told
-- (ADR 0033).
--
-- 1. A protocol that nobody has started yet is rebuilt from its edited template. The system admin cannot read
--    patients or their protocols (row-level security hides them, on purpose), so the rebuild is done by a function
--    that only the platform admin may run and that hands back nothing about any patient.
-- 2. One-time messages: "a template you use was changed". One row per change, one row per person to tell.
-- Expand only: helper functions and two new tables.

CREATE OR REPLACE FUNCTION app.assignment_started(p_assignment uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.planned_session ps WHERE ps.assignment_id = p_assignment AND ps.status IN ('in_progress', 'done'))
      OR EXISTS (SELECT 1 FROM app.assignment_step s JOIN app.game_session g ON g.assignment_step_id = s.id WHERE s.assignment_id = p_assignment)
      OR EXISTS (SELECT 1 FROM app.assignment_step s JOIN app.progression_decision d ON d.assignment_step_id = s.id WHERE s.assignment_id = p_assignment)
      OR EXISTS (SELECT 1 FROM app.assignment_step s JOIN app.video_view w ON w.assignment_step_id = s.id WHERE s.assignment_id = p_assignment)
$$;
REVOKE EXECUTE ON FUNCTION app.assignment_started(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.assignment_started(uuid) TO emb_app;

-- What saving this template would reach: counts only. Empty for anyone but the platform admin.
CREATE OR REPLACE FUNCTION app.template_impact(p_template uuid)
RETURNS TABLE (not_started integer, in_progress integer, clinics integer, organizations integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT count(*) FILTER (WHERE NOT app.assignment_started(a.id))::int,
         count(*) FILTER (WHERE app.assignment_started(a.id))::int,
         count(DISTINCT a.clinic_id)::int,
         count(DISTINCT c.organization_id)::int
    FROM app.protocol_assignment a JOIN app.clinic c ON c.id = a.clinic_id
   WHERE a.template_id = p_template AND a.status IN ('active', 'paused') AND app.is_platform_admin()
$$;
REVOKE EXECUTE ON FUNCTION app.template_impact(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.template_impact(uuid) TO emb_app;

-- ---- One-time messages about a change.
CREATE TABLE app.change_notice (
  id         uuid PRIMARY KEY DEFAULT app.uuidv7(),
  kind       text NOT NULL CHECK (kind IN ('template_changed', 'video_changed', 'video_removed')),
  -- The name of the template or video. Never anything about a patient.
  subject    text NOT NULL CHECK (btrim(subject) <> '' AND char_length(subject) <= 200),
  created_by uuid REFERENCES app.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE app.change_notice_recipient (
  notice_id uuid NOT NULL REFERENCES app.change_notice(id) ON DELETE CASCADE,
  user_id   uuid NOT NULL REFERENCES app.app_user(id),
  -- How many of this person's protocols the change reached (a count only).
  protocols integer NOT NULL DEFAULT 0 CHECK (protocols >= 0),
  emailed   boolean NOT NULL DEFAULT false,
  seen_at   timestamptz,
  PRIMARY KEY (notice_id, user_id)
);
CREATE INDEX change_notice_recipient_unseen ON app.change_notice_recipient (user_id) WHERE seen_at IS NULL;

ALTER TABLE app.change_notice ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.change_notice FORCE ROW LEVEL SECURITY;
ALTER TABLE app.change_notice_recipient ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.change_notice_recipient FORCE ROW LEVEL SECURITY;

-- A policy never reads another row-level-secured table directly: this helper answers "is this notice for me?".
CREATE OR REPLACE FUNCTION app.change_notice_is_mine(p_notice uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.change_notice_recipient r WHERE r.notice_id = p_notice AND r.user_id = app.current_user_id())
$$;
REVOKE EXECUTE ON FUNCTION app.change_notice_is_mine(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.change_notice_is_mine(uuid) TO emb_app;

CREATE POLICY change_notice_read ON app.change_notice FOR SELECT USING (app.is_platform_admin() OR app.change_notice_is_mine(id));
CREATE POLICY change_notice_write ON app.change_notice FOR INSERT WITH CHECK (app.is_platform_admin() AND created_by = app.current_user_id());

CREATE POLICY change_notice_recipient_read ON app.change_notice_recipient FOR SELECT USING (user_id = app.current_user_id() OR app.is_platform_admin());
CREATE POLICY change_notice_recipient_write ON app.change_notice_recipient FOR INSERT WITH CHECK (app.is_platform_admin());
-- A person marks their own message as seen; the platform admin records that an email went out.
CREATE POLICY change_notice_recipient_update ON app.change_notice_recipient FOR UPDATE
  USING (user_id = app.current_user_id() OR app.is_platform_admin())
  WITH CHECK (user_id = app.current_user_id() OR app.is_platform_admin());

GRANT SELECT, INSERT ON app.change_notice TO emb_app;
GRANT SELECT, INSERT, UPDATE ON app.change_notice_recipient TO emb_app;

-- Rebuilds, from the template's current steps, every protocol given from it that nobody has started, and leaves a
-- one-time message for the people those protocols belong to: the therapists on the patients' care teams and the
-- managers of their clinics and organisations. Returns the message's id, or NULL when nothing was changed.
-- Platform admin only.
CREATE OR REPLACE FUNCTION app.template_rebuild_unstarted(p_template uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  _me uuid := app.current_user_id();
  _name text;
  _open uuid[];
  _notice uuid;
BEGIN
  IF NOT app.is_platform_admin() THEN
    RAISE EXCEPTION 'platform admin only' USING ERRCODE = '42501';
  END IF;
  SELECT t.name INTO _name FROM app.protocol_template t WHERE t.id = p_template AND t.deleted_at IS NULL;
  IF _name IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT array_agg(a.id) INTO _open
    FROM app.protocol_assignment a
   WHERE a.template_id = p_template AND a.status IN ('active', 'paused') AND NOT app.assignment_started(a.id);
  IF _open IS NULL THEN
    RETURN NULL;
  END IF;

  DELETE FROM app.assignment_step s WHERE s.assignment_id = ANY(_open);
  INSERT INTO app.assignment_step (assignment_id, patient_id, ordinal, game_id, session_mode, duration_s, lives, difficulty_start, hemisphere, timer_position, practice,
                                   trial_window_ms, game_params, progression, monochrome, lives_auto, step_type, video_id, region_id, tones_enabled, current_difficulty)
  SELECT a.id, a.patient_id, ts.ordinal, ts.game_id, ts.session_mode, ts.duration_s, ts.lives, ts.difficulty_start, ts.hemisphere, ts.timer_position, ts.practice,
         ts.trial_window_ms, ts.game_params, ts.progression, ts.monochrome, ts.lives_auto, ts.step_type, ts.video_id, ts.region_id, ts.tones_enabled, ts.difficulty_start
    FROM app.protocol_assignment a JOIN app.template_step ts ON ts.template_id = p_template
   WHERE a.id = ANY(_open);

  INSERT INTO app.change_notice (kind, subject, created_by) VALUES ('template_changed', left(_name, 200), _me) RETURNING id INTO _notice;
  INSERT INTO app.change_notice_recipient (notice_id, user_id, protocols)
  SELECT _notice, u.id, count(DISTINCT who.assignment_id)::int
    FROM (
      SELECT ct.user_id, a.id AS assignment_id
        FROM app.protocol_assignment a JOIN app.patient_care_team ct ON ct.patient_id = a.patient_id AND ct.ended_at IS NULL
       WHERE a.id = ANY(_open)
      UNION
      SELECT m.user_id, a.id
        FROM app.protocol_assignment a JOIN app.clinic c ON c.id = a.clinic_id
        JOIN app.membership m ON m.status = 'active'
         AND ((m.role = 'clinic_manager' AND m.clinic_id = a.clinic_id) OR (m.role = 'org_admin' AND m.organization_id = c.organization_id))
       WHERE a.id = ANY(_open)
    ) who
    JOIN app.app_user u ON u.id = who.user_id
   WHERE u.kind = 'staff' AND u.status <> 'disabled' AND u.deleted_at IS NULL AND u.id <> _me
   GROUP BY u.id;
  RETURN _notice;
END $$;
REVOKE EXECUTE ON FUNCTION app.template_rebuild_unstarted(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.template_rebuild_unstarted(uuid) TO emb_app;

