-- 0066: deleting a staff member for good (ADR 0035).
--
-- What "deleted" means here, and why it is not "every row that mentions them":
--   * Erased, and not retrievable: their sign-in (password, second factor, open sessions — the API removes those),
--     their email address, their memberships, their place on patients' care teams, their offline spaces on tablets,
--     and their unread notices. They can no longer sign in or be signed in as.
--   * Kept: the patient records they wrote (therapy logs, consents they recorded, session results, reports) and the
--     audit trail, each still carrying WHO wrote it. Medical-record and HIPAA rules require these to be retained and
--     to stay attributable, so the person's name stays on a tombstone row that only those records point at.
--   * Coming back later: a new invitation and a new account. The tombstone keeps a one-way hash of the old email so
--     the new account can be recorded as the same person (previous_user_id), without storing the address itself.
-- Expand only: nullable columns and helper functions.

ALTER TABLE app.app_user
  ADD COLUMN deleted_by        uuid REFERENCES app.app_user(id),
  ADD COLUMN former_email_hash text,
  ADD COLUMN previous_user_id  uuid REFERENCES app.app_user(id);
CREATE INDEX app_user_former_email ON app.app_user (former_email_hash) WHERE former_email_hash IS NOT NULL;

-- Who may delete whom:
--   the platform admin: any staff member;
--   an organisation's admin: staff whose every membership is in that organisation;
--   a clinic's manager: therapists and assistants whose every membership is in clinics that manager manages.
-- Never yourself, never a platform admin (unless you are one), never someone who also belongs somewhere you do not
-- manage: that person is removed from your clinic, not deleted.
CREATE OR REPLACE FUNCTION app.can_delete_staff(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT p_user <> app.current_user_id()
     AND EXISTS (SELECT 1 FROM app.app_user u WHERE u.id = p_user AND u.kind = 'staff' AND u.deleted_at IS NULL)
     AND (
       app.is_platform_admin()
       OR (
         NOT EXISTS (SELECT 1 FROM app.membership m WHERE m.user_id = p_user AND m.status <> 'revoked' AND m.role = 'platform_admin')
         AND EXISTS (SELECT 1 FROM app.membership m WHERE m.user_id = p_user AND m.status <> 'revoked')
         AND (
           -- organisation admin of every organisation the person is in
           NOT EXISTS (
             SELECT 1 FROM app.membership m WHERE m.user_id = p_user AND m.status <> 'revoked'
                AND NOT EXISTS (SELECT 1 FROM app.membership a WHERE a.user_id = app.current_user_id() AND a.status = 'active' AND a.role = 'org_admin' AND a.organization_id = m.organization_id))
           -- or manager of every clinic the person is in, and the person is a therapist or assistant there
           OR NOT EXISTS (
             SELECT 1 FROM app.membership m WHERE m.user_id = p_user AND m.status <> 'revoked'
                AND (m.role NOT IN ('therapist', 'assistant') OR m.clinic_id IS NULL
                     OR NOT EXISTS (SELECT 1 FROM app.membership a WHERE a.user_id = app.current_user_id() AND a.status = 'active' AND a.role = 'clinic_manager' AND a.clinic_id = m.clinic_id)))
         )
       )
     )
$$;

-- What deleting this person would touch: counts only, for the warning shown before it is done.
CREATE OR REPLACE FUNCTION app.staff_deletion_impact(p_user uuid)
RETURNS TABLE (patients integer, clinics integer, message_threads integer, tablets integer, last_manager_of integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT (SELECT count(DISTINCT ct.patient_id)::int FROM app.patient_care_team ct WHERE ct.user_id = p_user AND ct.ended_at IS NULL),
         (SELECT count(DISTINCT m.clinic_id)::int FROM app.membership m WHERE m.user_id = p_user AND m.status <> 'revoked' AND m.clinic_id IS NOT NULL),
         (SELECT count(*)::int FROM app.message_thread t WHERE t.therapist_id = p_user),
         (SELECT count(*)::int FROM app.device_space s WHERE s.user_id = p_user AND s.ended_at IS NULL),
         -- clinics that would be left without any manager
         (SELECT count(*)::int FROM app.membership m WHERE m.user_id = p_user AND m.status <> 'revoked' AND m.role = 'clinic_manager'
            AND NOT EXISTS (SELECT 1 FROM app.membership o WHERE o.clinic_id = m.clinic_id AND o.role = 'clinic_manager' AND o.status <> 'revoked' AND o.user_id <> p_user))
   WHERE app.can_delete_staff(p_user)
$$;

-- Does it. Returns the email address the person had (the API needs it once more, to remove the sign-in), or NULL
-- when the caller may not delete this person. `p_confirm` must be that address, typed by the person deleting.
CREATE OR REPLACE FUNCTION app.delete_staff_user(p_user uuid, p_confirm text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE
  _me uuid := app.current_user_id();
  _email text;
BEGIN
  IF NOT app.can_delete_staff(p_user) THEN
    RETURN NULL;
  END IF;
  SELECT email INTO _email FROM app.app_user WHERE id = p_user FOR UPDATE;
  IF lower(btrim(coalesce(p_confirm, ''))) <> lower(_email) THEN
    RAISE EXCEPTION 'the address typed does not match' USING ERRCODE = '22023';
  END IF;

  UPDATE app.patient_care_team SET ended_at = now() WHERE user_id = p_user AND ended_at IS NULL;
  UPDATE app.membership SET status = 'revoked' WHERE user_id = p_user AND status <> 'revoked';
  UPDATE app.device_space SET ended_at = now(), ended_by = _me WHERE user_id = p_user AND ended_at IS NULL;
  DELETE FROM app.change_notice_recipient WHERE user_id = p_user;

  UPDATE app.app_user
     SET status = 'disabled', deleted_at = now(), deleted_by = _me,
         former_email_hash = encode(sha256(convert_to(lower(_email), 'UTF8')), 'hex'),
         -- The address itself is erased; this stand-in only keeps the column filled and unique.
         email = 'deleted-' || p_user || '@deleted.invalid'
   WHERE id = p_user;

  PERFORM app.record_audit('delete', 'app_user', p_user);
  RETURN _email;
END $$;

-- "Was someone with this address deleted before?" for an invitation: the tombstone's id, deletion date and name, if
-- the caller could have managed that person. Lets the new account be recorded as the same person.
CREATE OR REPLACE FUNCTION app.former_staff_user(p_email text)
RETURNS TABLE (id uuid, full_name text, deleted_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT u.id, u.full_name, u.deleted_at
    FROM app.app_user u
   WHERE u.former_email_hash = encode(sha256(convert_to(lower(btrim(p_email)), 'UTF8')), 'hex') AND u.deleted_at IS NOT NULL AND u.kind = 'staff'
     AND (app.is_platform_admin()
          OR EXISTS (SELECT 1 FROM app.membership m JOIN app.membership a ON a.organization_id = m.organization_id
                      WHERE m.user_id = u.id AND a.user_id = app.current_user_id() AND a.status = 'active' AND a.role IN ('org_admin', 'clinic_manager')))
   ORDER BY u.deleted_at DESC LIMIT 1
$$;

-- The people deleted from an organisation: name, when, and by whom. For its admins and managers, and the platform
-- admin. Their patient records stay where they were, under the patients.
CREATE OR REPLACE FUNCTION app.deleted_staff(p_org uuid)
RETURNS TABLE (id uuid, full_name text, deleted_at timestamptz, deleted_by_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT u.id, u.full_name, u.deleted_at, b.full_name
    FROM app.app_user u LEFT JOIN app.app_user b ON b.id = u.deleted_by
   WHERE u.deleted_at IS NOT NULL AND u.former_email_hash IS NOT NULL AND u.kind = 'staff'
     AND (p_org IS NULL OR EXISTS (SELECT 1 FROM app.membership m WHERE m.user_id = u.id AND m.organization_id = p_org))
     AND (app.is_platform_admin()
          OR (p_org IS NOT NULL AND EXISTS (SELECT 1 FROM app.membership a WHERE a.user_id = app.current_user_id() AND a.status = 'active' AND a.organization_id = p_org AND a.role IN ('org_admin', 'clinic_manager'))))
   ORDER BY u.deleted_at DESC
$$;

REVOKE EXECUTE ON FUNCTION app.can_delete_staff(uuid), app.staff_deletion_impact(uuid), app.delete_staff_user(uuid, text), app.former_staff_user(text), app.deleted_staff(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.can_delete_staff(uuid), app.staff_deletion_impact(uuid), app.delete_staff_user(uuid, text), app.former_staff_user(text), app.deleted_staff(uuid) TO emb_app;
