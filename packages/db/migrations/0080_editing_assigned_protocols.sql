-- 0080: a therapist's edit of a template reaches the protocols already given from it (ADR 0066).
--
-- The steps of a running protocol are never rewritten: results and level decisions point at them. A step the edit
-- changes or takes out is marked superseded, and the new one is added beside it. A session that was already started
-- finishes with the steps it started with, so each planned session remembers which moment's steps it uses.
--
-- Expand only: new nullable columns, one new append-only table, one weaker unique rule, new helpers. The version of
-- the app that is running while this is applied reads `removed_at IS NULL` as before.

ALTER TABLE app.assignment_step
  -- When an edit added this step; NULL for the steps the protocol was given with.
  ADD COLUMN added_at      timestamptz,
  -- When an edit replaced it or took it out (removed_at is set to the same moment). A step removed for another reason
  -- (its video was deleted, 0064) has removed_at only, and leaves started sessions too.
  ADD COLUMN superseded_at timestamptz,
  ADD COLUMN replaced_by   uuid REFERENCES app.assignment_step(id);

-- A position is unique among the steps in use; superseded ones keep the position they had.
CREATE UNIQUE INDEX assignment_step_position_uq ON app.assignment_step (assignment_id, ordinal) WHERE removed_at IS NULL;
ALTER TABLE app.assignment_step DROP CONSTRAINT assignment_step_assignment_id_ordinal_key;

-- Whose steps a session uses: those in use at this moment. NULL until it is started (then: the current ones).
ALTER TABLE app.planned_session ADD COLUMN steps_as_of timestamptz;

-- "Is this step part of a session that uses the steps of p_as_of?"
CREATE OR REPLACE FUNCTION app.step_in_session(p_added timestamptz, p_removed timestamptz, p_superseded timestamptz, p_as_of timestamptz)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = app, pg_temp AS $$
  SELECT CASE WHEN p_as_of IS NULL THEN p_removed IS NULL
              ELSE (p_added IS NULL OR p_added <= p_as_of) AND (p_removed IS NULL OR (p_superseded IS NOT NULL AND p_superseded > p_as_of)) END
$$;
REVOKE EXECUTE ON FUNCTION app.step_in_session(timestamptz, timestamptz, timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.step_in_session(timestamptz, timestamptz, timestamptz, timestamptz) TO emb_app;

-- A video that is deleted also leaves sessions that were finishing with an older version of the protocol.
CREATE OR REPLACE FUNCTION app.video_deleted_leaves_old_steps() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  UPDATE app.assignment_step SET superseded_at = NULL WHERE video_id = NEW.id AND superseded_at IS NOT NULL;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION app.video_deleted_leaves_old_steps() FROM PUBLIC;
CREATE TRIGGER video_deleted_old_steps AFTER UPDATE OF status ON app.video
  FOR EACH ROW WHEN (NEW.status = 'deleted' AND OLD.status <> 'deleted') EXECUTE FUNCTION app.video_deleted_leaves_old_steps();

-- ---- The patient's history: when their protocol was edited, by whom, and how many activities that touched.
CREATE TABLE app.protocol_change (
  id               uuid PRIMARY KEY DEFAULT app.uuidv7(),
  assignment_id    uuid NOT NULL REFERENCES app.protocol_assignment(id),
  patient_id       uuid NOT NULL REFERENCES app.patient(id),
  changed_by       uuid NOT NULL REFERENCES app.app_user(id),
  changed_at       timestamptz NOT NULL DEFAULT now(),
  template_version integer,
  added            smallint NOT NULL DEFAULT 0 CHECK (added >= 0),
  changed          smallint NOT NULL DEFAULT 0 CHECK (changed >= 0),
  removed          smallint NOT NULL DEFAULT 0 CHECK (removed >= 0)
);
CREATE INDEX protocol_change_assignment_ix ON app.protocol_change (assignment_id, changed_at);
CREATE INDEX protocol_change_patient_ix ON app.protocol_change (patient_id);
ALTER TABLE app.protocol_change ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.protocol_change FORCE ROW LEVEL SECURITY;
CREATE POLICY protocol_change_read ON app.protocol_change FOR SELECT USING (app.can_see_patient(patient_id));
CREATE POLICY protocol_change_write ON app.protocol_change FOR INSERT
  WITH CHECK (changed_by = app.current_user_id() AND app.can_treat_patient(patient_id)
              AND EXISTS (SELECT 1 FROM app.protocol_assignment a WHERE a.id = assignment_id AND a.patient_id = protocol_change.patient_id));
GRANT SELECT, INSERT ON app.protocol_change TO emb_app;
CREATE TRIGGER protocol_change_append_only BEFORE UPDATE OR DELETE ON app.protocol_change
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- ---- What the editor may not see, as a number only: running protocols from this template, in the template's own
-- organisation, of patients the editor does not treat. An edit leaves them as they are.
CREATE OR REPLACE FUNCTION app.template_reach_others(p_template uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT count(*)::int
    FROM app.protocol_assignment a
    JOIN app.protocol_template t ON t.id = a.template_id
    JOIN app.clinic c ON c.id = a.clinic_id
    JOIN app.patient p ON p.id = a.patient_id AND p.deleted_at IS NULL
   WHERE a.template_id = p_template AND a.status IN ('active', 'paused')
     AND c.organization_id = COALESCE(t.organization_id, (SELECT tc.organization_id FROM app.clinic tc WHERE tc.id = t.clinic_id))
     AND app.can_edit_template(p_template) AND NOT app.can_treat_patient(a.patient_id)
$$;
REVOKE EXECUTE ON FUNCTION app.template_reach_others(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.template_reach_others(uuid) TO emb_app;

-- ---- The other people who treat those patients are told once, in the app. The message names the template and gives
-- a count, never a patient. Only for protocols the caller treats and has just edited.
ALTER TABLE app.change_notice DROP CONSTRAINT change_notice_kind_check;
ALTER TABLE app.change_notice ADD CONSTRAINT change_notice_kind_check
  CHECK (kind IN ('template_changed', 'video_changed', 'video_removed', 'template_approved', 'template_changes_requested', 'template_declined',
                  'patients_need_therapist', 'patient_deletion_requested', 'patient_deletion_approved', 'patient_deletion_declined', 'protocol_edited'));

CREATE OR REPLACE FUNCTION app.protocol_edited_notice(p_template uuid, p_assignments uuid[])
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  _name text;
  _mine uuid[];
BEGIN
  IF NOT app.can_edit_template(p_template) THEN
    RAISE EXCEPTION 'not your template' USING ERRCODE = '42501';
  END IF;
  SELECT t.name INTO _name FROM app.protocol_template t WHERE t.id = p_template;
  SELECT array_agg(a.id) INTO _mine FROM app.protocol_assignment a
   WHERE a.id = ANY(p_assignments) AND a.template_id = p_template AND app.can_treat_patient(a.patient_id);
  IF _mine IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN app.change_notice_for('protocol_edited', _name, _mine, '{}');
END $$;
REVOKE EXECUTE ON FUNCTION app.protocol_edited_notice(uuid, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.protocol_edited_notice(uuid, uuid[]) TO emb_app;
