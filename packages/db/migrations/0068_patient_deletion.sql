-- 0068: deleting a patient's record (ADR 0036).
--
-- A patient's record is the medical record, so "delete" does not erase it. It goes like this:
--   1. A therapist who treats the child, or a manager of the clinic, asks from inside that child's record and
--      confirms by typing the child's full name. (Never an email address: the child has none, and a guardian's
--      can belong to several children.)
--   2. A therapist's request waits for a manager of the clinic. A manager's own request needs no second person.
--   3. Once approved the record is archived at once (out of everyday use) and a 30-day window starts in which a
--      manager can cancel. After that it is closed for good: it cannot be restored. It is kept, not erased:
--      nothing here removes a clinical record, because how long patient records must be kept is not decided yet.
--   4. A record made by mistake, with nothing clinical in it, can be erased straight away by a manager.
-- Expand only: one new table, helper functions, one more trigger on app.patient.

CREATE TABLE app.patient_deletion (
  id           uuid PRIMARY KEY DEFAULT app.uuidv7(),
  patient_id   uuid NOT NULL REFERENCES app.patient(id) ON DELETE CASCADE,
  clinic_id    uuid NOT NULL REFERENCES app.clinic(id),
  reason       text CHECK (char_length(reason) <= 500),
  status       text NOT NULL CHECK (status IN ('requested', 'approved', 'declined', 'cancelled')),
  requested_by uuid NOT NULL REFERENCES app.app_user(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by   uuid REFERENCES app.app_user(id),
  decided_at   timestamptz,
  -- Approved: the last day on which it can still be cancelled. From the day after, the record is closed for good.
  closes_on    date,
  cancelled_by uuid REFERENCES app.app_user(id),
  cancelled_at timestamptz,
  CONSTRAINT patient_deletion_approved_has_date CHECK ((status = 'approved') = (closes_on IS NOT NULL) OR status = 'cancelled')
);
-- One open request per patient.
CREATE UNIQUE INDEX patient_deletion_open ON app.patient_deletion (patient_id) WHERE status IN ('requested', 'approved');

ALTER TABLE app.patient_deletion ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.patient_deletion FORCE ROW LEVEL SECURITY;
-- Read by the clinic's managers and whoever asked. Written only by the functions below (no INSERT/UPDATE grant).
CREATE POLICY patient_deletion_read ON app.patient_deletion FOR SELECT
  USING (requested_by = app.current_user_id() OR app.has_clinic_role(clinic_id, ARRAY['clinic_manager', 'org_admin']::app.member_role[]));
GRANT SELECT ON app.patient_deletion TO emb_app;

-- "Closed for good": approved, and the window to cancel has passed.
CREATE OR REPLACE FUNCTION app.patient_closed_for_good(p_patient uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.patient_deletion d WHERE d.patient_id = p_patient AND d.status = 'approved' AND d.closes_on < current_date)
$$;

-- A record closed for good cannot be restored.
CREATE OR REPLACE FUNCTION app.guard_patient_closed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL AND app.patient_closed_for_good(OLD.id) THEN
    RAISE EXCEPTION 'this record was closed for good and cannot be restored' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER patient_closed_guard BEFORE UPDATE OF deleted_at ON app.patient FOR EACH ROW EXECUTE FUNCTION app.guard_patient_closed();

-- May the caller ask for this patient's record to be deleted? 'manager', 'therapist', or NULL.
CREATE OR REPLACE FUNCTION app.patient_deletion_role(p_patient uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT CASE
           WHEN app.has_clinic_role(p.clinic_id, ARRAY['clinic_manager', 'org_admin']::app.member_role[]) THEN 'manager'
           WHEN p.deleted_at IS NULL AND app.has_clinic_role(p.clinic_id, ARRAY['therapist']::app.member_role[])
                AND EXISTS (SELECT 1 FROM app.patient_care_team ct WHERE ct.patient_id = p.id AND ct.user_id = app.current_user_id() AND ct.ended_at IS NULL) THEN 'therapist'
         END
    FROM app.patient p WHERE p.id = p_patient
$$;

-- What the record holds: counts for the warning, and whether it holds nothing clinical ("made by mistake").
CREATE OR REPLACE FUNCTION app.patient_deletion_impact(p_patient uuid)
RETURNS TABLE (sessions integer, consents integer, guardians integer, portal_accounts integer, protocols integer, reports integer, messages integer, empty_record boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  WITH n AS (
    SELECT (SELECT count(*) FROM app.game_session g WHERE g.patient_id = p_patient) + (SELECT count(*) FROM app.video_view w WHERE w.patient_id = p_patient) AS sessions,
           (SELECT count(*) FROM app.consent c WHERE c.patient_id = p_patient) AS consents,
           (SELECT count(*) FROM app.guardian_patient gp WHERE gp.patient_id = p_patient) AS guardians,
           (SELECT count(*) FROM app.guardian_patient gp JOIN app.guardian g ON g.id = gp.guardian_id WHERE gp.patient_id = p_patient AND g.user_id IS NOT NULL) AS portal_accounts,
           (SELECT count(*) FROM app.protocol_assignment a WHERE a.patient_id = p_patient) AS protocols,
           (SELECT count(*) FROM app.progress_report r WHERE r.patient_id = p_patient) AS reports,
           (SELECT count(*) FROM app.message m JOIN app.message_thread t ON t.id = m.thread_id WHERE t.patient_id = p_patient) AS messages
  )
  SELECT n.sessions::int, n.consents::int, n.guardians::int, n.portal_accounts::int, n.protocols::int, n.reports::int, n.messages::int,
         (n.sessions = 0 AND n.consents = 0 AND n.protocols = 0 AND n.reports = 0 AND n.messages = 0
          AND NOT EXISTS (SELECT 1 FROM app.billing_statement_detail b WHERE b.patient_id = p_patient))
    FROM n WHERE app.patient_deletion_role(p_patient) IS NOT NULL
$$;

-- Asks for the record to be deleted. `p_confirm` is the child's full name, typed. Returns the request's status
-- ('requested' for a therapist, 'approved' for a manager, 'erased' for a mistaken record), or NULL when the caller
-- may not ask.
CREATE OR REPLACE FUNCTION app.request_patient_deletion(p_patient uuid, p_confirm text, p_reason text, p_mistake boolean)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE
  _me uuid := app.current_user_id();
  _role text := app.patient_deletion_role(p_patient);
  _p app.patient%ROWTYPE;
  _notice uuid;
  _who text;
BEGIN
  IF _role IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO _p FROM app.patient WHERE id = p_patient FOR UPDATE;
  IF lower(regexp_replace(btrim(coalesce(p_confirm, '')), '\s+', ' ', 'g')) <> lower(regexp_replace(btrim(_p.given_name || ' ' || _p.family_name), '\s+', ' ', 'g')) THEN
    RAISE EXCEPTION 'the name typed does not match' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM app.patient_deletion d WHERE d.patient_id = p_patient AND d.status IN ('requested', 'approved')) THEN
    RAISE EXCEPTION 'a request is already open for this record' USING ERRCODE = '23505';
  END IF;

  IF coalesce(p_mistake, false) THEN
    -- A record made by mistake: only a manager, and only when it holds nothing clinical. It is erased now.
    IF _role <> 'manager' OR NOT coalesce((SELECT i.empty_record FROM app.patient_deletion_impact(p_patient) i), false) THEN
      RAISE EXCEPTION 'this record cannot be erased as a mistake' USING ERRCODE = '22023';
    END IF;
    PERFORM app.record_audit('delete', 'patient', p_patient, p_patient, _p.clinic_id, NULL, left(coalesce(p_reason, 'created by mistake'), 200));
    DELETE FROM app.patient_care_team WHERE patient_id = p_patient;
    DELETE FROM app.consent_request WHERE patient_id = p_patient;
    DELETE FROM app.appointment WHERE patient_id = p_patient;
    DELETE FROM app.planned_session WHERE patient_id = p_patient;
    DELETE FROM app.message_thread WHERE patient_id = p_patient;
    DELETE FROM app.billing_home_span WHERE patient_id = p_patient;
    -- Guardians entered only for this child, who have no account of their own, go with the record.
    CREATE TEMP TABLE _g ON COMMIT DROP AS SELECT guardian_id FROM app.guardian_patient WHERE patient_id = p_patient;
    DELETE FROM app.guardian_patient WHERE patient_id = p_patient;
    DELETE FROM app.guardian g WHERE g.id IN (SELECT guardian_id FROM _g) AND g.user_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM app.guardian_patient gp WHERE gp.guardian_id = g.id);
    DROP TABLE _g;
    DELETE FROM app.patient WHERE id = p_patient;
    RETURN 'erased';
  END IF;

  IF _role = 'manager' THEN
    INSERT INTO app.patient_deletion (patient_id, clinic_id, reason, status, requested_by, decided_by, decided_at, closes_on)
    VALUES (p_patient, _p.clinic_id, nullif(btrim(coalesce(p_reason, '')), ''), 'approved', _me, _me, now(), current_date + 30);
    UPDATE app.patient SET deleted_at = now() WHERE id = p_patient AND deleted_at IS NULL;
    RETURN 'approved';
  END IF;

  INSERT INTO app.patient_deletion (patient_id, clinic_id, reason, status, requested_by)
  VALUES (p_patient, _p.clinic_id, nullif(btrim(coalesce(p_reason, '')), ''), 'requested', _me);
  -- The clinic's managers are told that a request is waiting. The message names the therapist, never the child.
  SELECT full_name INTO _who FROM app.app_user WHERE id = _me;
  INSERT INTO app.change_notice (kind, subject, created_by) VALUES ('patient_deletion_requested', left(_who, 200), _me) RETURNING id INTO _notice;
  INSERT INTO app.change_notice_recipient (notice_id, user_id, protocols)
  SELECT DISTINCT _notice, m.user_id, 1
    FROM app.clinic c JOIN app.membership m ON m.status = 'active'
     AND ((m.role = 'clinic_manager' AND m.clinic_id = c.id) OR (m.role = 'org_admin' AND m.organization_id = c.organization_id))
    JOIN app.app_user u ON u.id = m.user_id AND u.kind = 'staff' AND u.status <> 'disabled' AND u.deleted_at IS NULL
   WHERE c.id = _p.clinic_id AND m.user_id <> _me;
  IF NOT FOUND THEN
    DELETE FROM app.change_notice WHERE id = _notice;
  END IF;
  RETURN 'requested';
END $$;

-- A manager approves or declines a therapist's request. Returns the new status, or NULL when not theirs to decide.
CREATE OR REPLACE FUNCTION app.decide_patient_deletion(p_patient uuid, p_approve boolean)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE
  _me uuid := app.current_user_id();
  _d app.patient_deletion%ROWTYPE;
  _notice uuid;
  _who text;
BEGIN
  IF app.patient_deletion_role(p_patient) IS DISTINCT FROM 'manager' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO _d FROM app.patient_deletion WHERE patient_id = p_patient AND status = 'requested' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF p_approve THEN
    UPDATE app.patient_deletion SET status = 'approved', decided_by = _me, decided_at = now(), closes_on = current_date + 30 WHERE id = _d.id;
    UPDATE app.patient SET deleted_at = now() WHERE id = p_patient AND deleted_at IS NULL;
  ELSE
    UPDATE app.patient_deletion SET status = 'declined', decided_by = _me, decided_at = now() WHERE id = _d.id;
  END IF;
  -- Whoever asked is told the answer (the message names the manager, never the child).
  IF _d.requested_by <> _me THEN
    SELECT full_name INTO _who FROM app.app_user WHERE id = _me;
    INSERT INTO app.change_notice (kind, subject, created_by) VALUES (CASE WHEN p_approve THEN 'patient_deletion_approved' ELSE 'patient_deletion_declined' END, left(_who, 200), _me) RETURNING id INTO _notice;
    INSERT INTO app.change_notice_recipient (notice_id, user_id, protocols) VALUES (_notice, _d.requested_by, 1);
  END IF;
  RETURN CASE WHEN p_approve THEN 'approved' ELSE 'declined' END;
END $$;

-- A manager cancels an approved deletion while the window is open: the record comes back.
CREATE OR REPLACE FUNCTION app.cancel_patient_deletion(p_patient uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE
  _me uuid := app.current_user_id();
  _id uuid;
BEGIN
  IF app.patient_deletion_role(p_patient) IS DISTINCT FROM 'manager' THEN
    RETURN false;
  END IF;
  UPDATE app.patient_deletion SET status = 'cancelled', cancelled_by = _me, cancelled_at = now()
   WHERE patient_id = p_patient AND status = 'approved' AND closes_on >= current_date RETURNING id INTO _id;
  IF _id IS NULL THEN
    RETURN false;
  END IF;
  UPDATE app.patient SET deleted_at = NULL WHERE id = p_patient;
  RETURN true;
END $$;

ALTER TABLE app.change_notice DROP CONSTRAINT change_notice_kind_check;
ALTER TABLE app.change_notice ADD CONSTRAINT change_notice_kind_check
  CHECK (kind IN ('template_changed', 'video_changed', 'video_removed', 'template_approved', 'template_changes_requested', 'template_declined',
                  'patients_need_therapist', 'patient_deletion_requested', 'patient_deletion_approved', 'patient_deletion_declined'));

REVOKE EXECUTE ON FUNCTION app.patient_closed_for_good(uuid), app.patient_deletion_role(uuid), app.patient_deletion_impact(uuid),
  app.request_patient_deletion(uuid, text, text, boolean), app.decide_patient_deletion(uuid, boolean), app.cancel_patient_deletion(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.patient_closed_for_good(uuid), app.patient_deletion_role(uuid), app.patient_deletion_impact(uuid),
  app.request_patient_deletion(uuid, text, text, boolean), app.decide_patient_deletion(uuid, boolean), app.cancel_patient_deletion(uuid) TO emb_app;
