-- 0071: one person, one guardian record per child.
--
-- Sending a consent request by email used to create a new guardian every time, even for a guardian already on the
-- child's record. Children ended up with the same parent twice: one entry holding the portal account, the other
-- holding the signed consent. The app no longer does this (it reuses the guardian with that email address and
-- refuses a second guardian with the same address on one child). This migration tidies what is already there.
--
-- For each child, guardians with the same email address are folded into one:
--   * the one kept is the entry that holds a consent (the latest), else the one with the portal account, else the
--     oldest;
--   * the portal account, message threads, portal invites and consent requests of the others move to it;
--   * the others are unlinked from the child, and removed from view if no other child uses them.
-- Consent rows are append-only and are not touched: a consent signed under a folded entry stays as written.
-- Two entries that each have a different portal account are left alone: they may really be two people.

CREATE FUNCTION app.merge_duplicate_guardians(p_patient uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  _grp record;
  _keep uuid;
  _keep_user uuid;
  _dup record;
  _merged integer := 0;
BEGIN
  FOR _grp IN
    SELECT lower(btrim(g.email)) AS email
      FROM app.guardian_patient gp JOIN app.guardian g ON g.id = gp.guardian_id
     WHERE gp.patient_id = p_patient AND g.deleted_at IS NULL AND g.email IS NOT NULL AND btrim(g.email) <> ''
     GROUP BY 1
    HAVING count(*) > 1 AND count(DISTINCT g.user_id) <= 1
  LOOP
    SELECT g.id, g.user_id INTO _keep, _keep_user
      FROM app.guardian_patient gp JOIN app.guardian g ON g.id = gp.guardian_id
     WHERE gp.patient_id = p_patient AND g.deleted_at IS NULL AND lower(btrim(g.email)) = _grp.email
     ORDER BY (SELECT max(c.signed_at) FROM app.consent c WHERE c.patient_id = p_patient AND c.guardian_id = g.id) DESC NULLS LAST,
              g.user_id IS NULL, gp.created_at, g.id
     LIMIT 1;

    FOR _dup IN
      SELECT g.id, g.user_id, gp.is_legal_guardian
        FROM app.guardian_patient gp JOIN app.guardian g ON g.id = gp.guardian_id
       WHERE gp.patient_id = p_patient AND g.deleted_at IS NULL AND lower(btrim(g.email)) = _grp.email AND g.id <> _keep
    LOOP
      -- The portal account follows the entry that is kept.
      IF _dup.user_id IS NOT NULL AND _keep_user IS NULL THEN
        UPDATE app.guardian SET user_id = NULL WHERE id = _dup.id;
        UPDATE app.guardian SET user_id = _dup.user_id WHERE id = _keep;
        _keep_user := _dup.user_id;
      END IF;
      IF _dup.is_legal_guardian THEN
        UPDATE app.guardian_patient SET is_legal_guardian = true WHERE guardian_id = _keep AND patient_id = p_patient AND NOT is_legal_guardian;
      END IF;
      UPDATE app.consent_request SET guardian_id = _keep WHERE guardian_id = _dup.id AND patient_id = p_patient;
      UPDATE app.message_thread t SET guardian_id = _keep
       WHERE t.guardian_id = _dup.id AND t.patient_id = p_patient
         AND NOT EXISTS (SELECT 1 FROM app.message_thread k
                          WHERE k.patient_id = t.patient_id AND k.therapist_id = t.therapist_id AND k.guardian_id = _keep AND k.status = 'active');
      DELETE FROM app.guardian_patient WHERE guardian_id = _dup.id AND patient_id = p_patient;
      -- Still someone else's guardian? Then the entry stays, with its invites. Otherwise it leaves view.
      IF NOT EXISTS (SELECT 1 FROM app.guardian_patient WHERE guardian_id = _dup.id) THEN
        UPDATE app.portal_invite SET guardian_id = _keep WHERE guardian_id = _dup.id;
        UPDATE app.guardian SET deleted_at = now() WHERE id = _dup.id;
      END IF;
      _merged := _merged + 1;
    END LOOP;
  END LOOP;
  RETURN _merged;
END $$;
REVOKE ALL ON FUNCTION app.merge_duplicate_guardians(uuid) FROM PUBLIC;

SELECT app.merge_duplicate_guardians(p.id)
  FROM app.patient p
 WHERE EXISTS (
   SELECT 1 FROM app.guardian_patient gp JOIN app.guardian g ON g.id = gp.guardian_id
    WHERE gp.patient_id = p.id AND g.deleted_at IS NULL AND g.email IS NOT NULL
    GROUP BY lower(btrim(g.email)) HAVING count(*) > 1);
