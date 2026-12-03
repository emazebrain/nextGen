-- 0070: "all legal guardians must sign" is a per-patient choice, off by default (ADR 0037).
--
-- Until now a child became active on a granted consent for clinic sessions only when no emailed consent request
-- was still open, so asking two guardians meant waiting for both. The clinic now decides per child:
--   * consent_all_guardians = false (default): one legal guardian's consent is enough, at the clinic and at home.
--   * consent_all_guardians = true: every legal guardian linked to the child must have consented. For families
--     where both parents have to agree.
-- In both cases the latest decision for clinic sessions must be "granted": a withdrawal by anyone still stops
-- sessions, as before. Open requests no longer hold a child back by themselves.

ALTER TABLE app.patient ADD COLUMN consent_all_guardians boolean NOT NULL DEFAULT false;

-- The rule, in one place. Internal: no caller check, used by triggers.
CREATE FUNCTION app.patient_consent_ok_internal(p_patient uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT COALESCE((
           SELECT c.decision = 'granted' FROM app.consent c
            WHERE c.patient_id = p_patient AND c.purpose = 'treatment'
            ORDER BY c.signed_at DESC, c.id DESC LIMIT 1), false)
     AND (
       NOT (SELECT p.consent_all_guardians FROM app.patient p WHERE p.id = p_patient)
       OR NOT EXISTS (
         SELECT 1 FROM app.guardian_patient gp
           JOIN app.guardian g ON g.id = gp.guardian_id AND g.deleted_at IS NULL
          WHERE gp.patient_id = p_patient AND gp.is_legal_guardian
            AND COALESCE((
                  SELECT c.decision FROM app.consent c
                   WHERE c.patient_id = p_patient AND c.guardian_id = gp.guardian_id AND c.purpose = 'treatment'
                   ORDER BY c.signed_at DESC, c.id DESC LIMIT 1), 'none') <> 'granted'
       )
     )
$$;
REVOKE ALL ON FUNCTION app.patient_consent_ok_internal(uuid) FROM PUBLIC;

-- The same answer for the app, only about a patient the caller can see.
CREATE FUNCTION app.patient_consent_ok(p_patient uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT app.can_see_patient(p_patient) AND app.patient_consent_ok_internal(p_patient)
$$;
REVOKE ALL ON FUNCTION app.patient_consent_ok(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.patient_consent_ok(uuid) TO emb_app;

-- Bring the status in line with the rule. Only moves between "awaiting consent" and "active"; inactive and
-- discharged children are left alone.
CREATE FUNCTION app.patient_consent_sync(p_patient uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  IF app.patient_consent_ok_internal(p_patient) THEN
    UPDATE app.patient SET status = 'active' WHERE id = p_patient AND status IN ('pending_consent', 'consent_legacy');
  ELSE
    UPDATE app.patient SET status = 'pending_consent' WHERE id = p_patient AND status = 'active';
  END IF;
END $$;
REVOKE ALL ON FUNCTION app.patient_consent_sync(uuid) FROM PUBLIC;

-- A consent was recorded.
CREATE OR REPLACE FUNCTION app.consent_apply() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  IF NEW.purpose = 'treatment' THEN
    PERFORM app.patient_consent_sync(NEW.patient_id);
  END IF;
  RETURN NULL;
END $$;

-- Open requests no longer decide anything, so settling one has nothing to re-check (0069).
DROP TRIGGER consent_request_settled ON app.consent_request;
DROP FUNCTION app.consent_request_settled();

-- The choice was changed on the patient.
CREATE FUNCTION app.patient_consent_choice() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  IF NEW.consent_all_guardians IS DISTINCT FROM OLD.consent_all_guardians THEN
    PERFORM app.patient_consent_sync(NEW.id);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app.patient_consent_choice() FROM PUBLIC;
CREATE TRIGGER patient_consent_choice AFTER UPDATE OF consent_all_guardians ON app.patient
  FOR EACH ROW EXECUTE FUNCTION app.patient_consent_choice();

-- A legal guardian was added, removed or changed, for a child where all of them must sign.
CREATE FUNCTION app.guardian_link_consent() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  _patient uuid := COALESCE(NEW.patient_id, OLD.patient_id);
BEGIN
  IF (SELECT p.consent_all_guardians FROM app.patient p WHERE p.id = _patient) THEN
    PERFORM app.patient_consent_sync(_patient);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app.guardian_link_consent() FROM PUBLIC;
CREATE TRIGGER guardian_link_consent AFTER INSERT OR DELETE OR UPDATE OF is_legal_guardian ON app.guardian_patient
  FOR EACH ROW EXECUTE FUNCTION app.guardian_link_consent();

-- Children who were waiting only because a second request was still open: one consent is enough now.
UPDATE app.patient p SET status = 'active'
 WHERE p.status = 'pending_consent' AND p.deleted_at IS NULL AND app.patient_consent_ok_internal(p.id);
