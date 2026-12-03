-- 0067: when a staff member is deleted, their patients are handed to someone, and what is kept is kept for six
-- years (ADR 0035, amended).
--
-- * Handover: the person deleting chooses a therapist of the same clinic to take the deleted person's patients.
--   A patient who is left with nobody on their care team is never left unnoticed: the clinic's managers (and the
--   organisation's admins) get a one-time message saying how many patients need a therapist.
-- * Retention: the owner set six years (HIPAA documentation retention). Each deleted-user entry records the date
--   until which it must be kept. Nothing is removed automatically here; this only records the rule.
-- Expand only: one nullable column, new function signatures (the old one stays and calls the new one).

ALTER TABLE app.app_user ADD COLUMN retain_until timestamptz;
UPDATE app.app_user SET retain_until = deleted_at + interval '6 years' WHERE deleted_at IS NOT NULL AND former_email_hash IS NOT NULL AND retain_until IS NULL;

ALTER TABLE app.change_notice DROP CONSTRAINT change_notice_kind_check;
ALTER TABLE app.change_notice ADD CONSTRAINT change_notice_kind_check
  CHECK (kind IN ('template_changed', 'video_changed', 'video_removed', 'template_approved', 'template_changes_requested', 'template_declined', 'patients_need_therapist'));

-- Who could take over this person's patients: active therapists of the clinics those patients are in.
CREATE OR REPLACE FUNCTION app.staff_handover_candidates(p_user uuid)
RETURNS TABLE (id uuid, full_name text, patients integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT u.id, u.full_name, count(DISTINCT p.id)::int
    FROM app.patient_care_team ct
    JOIN app.patient p ON p.id = ct.patient_id
    JOIN app.membership m ON m.clinic_id = p.clinic_id AND m.status = 'active' AND m.role = 'therapist' AND m.user_id <> p_user
    JOIN app.app_user u ON u.id = m.user_id AND u.kind = 'staff' AND u.status = 'active' AND u.deleted_at IS NULL
   WHERE ct.user_id = p_user AND ct.ended_at IS NULL AND app.can_delete_staff(p_user)
   GROUP BY u.id, u.full_name
   ORDER BY count(DISTINCT p.id) DESC, u.full_name
$$;

-- As 0066, plus: `p_handover` takes the deleted person's place on each patient's care team (in the clinics where
-- that therapist works); patients left with nobody are counted and their clinic's managers are told.
CREATE OR REPLACE FUNCTION app.delete_staff_user(p_user uuid, p_confirm text, p_handover uuid)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE
  _me uuid := app.current_user_id();
  _email text;
  _name text;
  _notice uuid;
BEGIN
  IF NOT app.can_delete_staff(p_user) THEN
    RETURN NULL;
  END IF;
  SELECT email, full_name INTO _email, _name FROM app.app_user WHERE id = p_user FOR UPDATE;
  IF lower(btrim(coalesce(p_confirm, ''))) <> lower(_email) THEN
    RAISE EXCEPTION 'the address typed does not match' USING ERRCODE = '22023';
  END IF;
  IF p_handover IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app.staff_handover_candidates(p_user) c WHERE c.id = p_handover) THEN
    RAISE EXCEPTION 'that person cannot take over these patients' USING ERRCODE = '22023';
  END IF;

  -- The patients this person was looking after, before their place ends.
  CREATE TEMP TABLE _theirs ON COMMIT DROP AS
    SELECT ct.patient_id, ct.role, p.clinic_id FROM app.patient_care_team ct JOIN app.patient p ON p.id = ct.patient_id WHERE ct.user_id = p_user AND ct.ended_at IS NULL;

  IF p_handover IS NOT NULL THEN
    INSERT INTO app.patient_care_team (patient_id, user_id, role)
    SELECT t.patient_id, p_handover, t.role FROM _theirs t
     WHERE EXISTS (SELECT 1 FROM app.membership m WHERE m.user_id = p_handover AND m.clinic_id = t.clinic_id AND m.status = 'active' AND m.role = 'therapist')
       AND NOT EXISTS (SELECT 1 FROM app.patient_care_team x WHERE x.patient_id = t.patient_id AND x.user_id = p_handover AND x.ended_at IS NULL)
    ON CONFLICT (patient_id, user_id, role) DO UPDATE SET ended_at = NULL, assigned_at = now();
  END IF;

  UPDATE app.patient_care_team SET ended_at = now() WHERE user_id = p_user AND ended_at IS NULL;
  UPDATE app.membership SET status = 'revoked' WHERE user_id = p_user AND status <> 'revoked';
  UPDATE app.device_space SET ended_at = now(), ended_by = _me WHERE user_id = p_user AND ended_at IS NULL;
  DELETE FROM app.change_notice_recipient WHERE user_id = p_user;

  UPDATE app.app_user
     SET status = 'disabled', deleted_at = now(), deleted_by = _me, retain_until = now() + interval '6 years',
         former_email_hash = encode(sha256(convert_to(lower(_email), 'UTF8')), 'hex'),
         email = 'deleted-' || p_user || '@deleted.invalid'
   WHERE id = p_user;

  -- Patients now with nobody on their care team: their clinic's managers and organisation's admins are told how
  -- many (a count only), the next time they open the app. The person deleting sees the count before they confirm.
  IF EXISTS (SELECT 1 FROM _theirs t WHERE NOT EXISTS (SELECT 1 FROM app.patient_care_team x WHERE x.patient_id = t.patient_id AND x.ended_at IS NULL)) THEN
    INSERT INTO app.change_notice (kind, subject, created_by) VALUES ('patients_need_therapist', left(_name, 200), _me) RETURNING id INTO _notice;
    INSERT INTO app.change_notice_recipient (notice_id, user_id, protocols)
    SELECT _notice, m.user_id, count(DISTINCT t.patient_id)::int
      FROM _theirs t JOIN app.clinic c ON c.id = t.clinic_id
      JOIN app.membership m ON m.status = 'active'
       AND ((m.role = 'clinic_manager' AND m.clinic_id = t.clinic_id) OR (m.role = 'org_admin' AND m.organization_id = c.organization_id))
      JOIN app.app_user u ON u.id = m.user_id AND u.kind = 'staff' AND u.status <> 'disabled' AND u.deleted_at IS NULL
     WHERE NOT EXISTS (SELECT 1 FROM app.patient_care_team x WHERE x.patient_id = t.patient_id AND x.ended_at IS NULL)
     GROUP BY m.user_id;
    IF NOT FOUND THEN
      DELETE FROM app.change_notice WHERE id = _notice;
    END IF;
  END IF;
  DROP TABLE _theirs;

  PERFORM app.record_audit('delete', 'app_user', p_user);
  RETURN _email;
END $$;

-- The two-argument form of 0066 stays for any caller that has not caught up: no handover.
CREATE OR REPLACE FUNCTION app.delete_staff_user(p_user uuid, p_confirm text)
RETURNS text LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT app.delete_staff_user(p_user, p_confirm, NULL::uuid)
$$;

-- The deleted list now also says until when each entry must be kept. (A changed result type needs a new function.)
DROP FUNCTION app.deleted_staff(uuid);
CREATE FUNCTION app.deleted_staff(p_org uuid)
RETURNS TABLE (id uuid, full_name text, deleted_at timestamptz, deleted_by_name text, retain_until timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT u.id, u.full_name, u.deleted_at, b.full_name, u.retain_until
    FROM app.app_user u LEFT JOIN app.app_user b ON b.id = u.deleted_by
   WHERE u.deleted_at IS NOT NULL AND u.former_email_hash IS NOT NULL AND u.kind = 'staff'
     AND (p_org IS NULL OR EXISTS (SELECT 1 FROM app.membership m WHERE m.user_id = u.id AND m.organization_id = p_org))
     AND (app.is_platform_admin()
          OR (p_org IS NOT NULL AND EXISTS (SELECT 1 FROM app.membership a WHERE a.user_id = app.current_user_id() AND a.status = 'active' AND a.organization_id = p_org AND a.role IN ('org_admin', 'clinic_manager'))))
   ORDER BY u.deleted_at DESC
$$;

REVOKE EXECUTE ON FUNCTION app.staff_handover_candidates(uuid), app.delete_staff_user(uuid, text, uuid), app.delete_staff_user(uuid, text), app.deleted_staff(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_handover_candidates(uuid), app.delete_staff_user(uuid, text, uuid), app.delete_staff_user(uuid, text), app.deleted_staff(uuid) TO emb_app;
