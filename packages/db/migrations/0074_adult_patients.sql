-- 0074 — Adult patients who answer for themselves (ADR 0043).
--
-- A patient aged 18 or over does not need a legal guardian unless the clinic says so. Such a patient gives consent
-- in their own name and signs in to the home screens with their own email address, exactly as a guardian would.
--
-- How it is held: the patient is linked to a guardian record of their own (name and email), with the relationship
-- 'self'. Everything a guardian can do then works for the patient without a second set of rules: consent in the
-- clinic or by email, the invitation to sign in, and what the home screens may read.
--
-- Expand only: one new column (default true = today's behaviour for every existing patient), one more allowed
-- relationship, and the consent rule extended for the new case. Nothing changes for a patient who needs a guardian
-- and has no 'self' record, which is every patient that exists today.

-- 1. The choice. True: a legal guardian approves (always so under 18). False: the adult patient approves.
ALTER TABLE app.patient ADD COLUMN needs_guardian boolean NOT NULL DEFAULT true;

-- Is the patient 18 or over today, by the clinic's own calendar?
CREATE FUNCTION app.is_adult(p_date_of_birth date, p_clinic uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT (p_date_of_birth + interval '18 years')::date
         <= (now() AT TIME ZONE COALESCE((SELECT c.timezone FROM app.clinic c WHERE c.id = p_clinic), 'UTC'))::date
$$;
REVOKE ALL ON FUNCTION app.is_adult(date, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.is_adult(date, uuid) TO emb_app;

-- Only an adult can be without a guardian, whoever writes the row.
CREATE FUNCTION app.patient_needs_guardian_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = app, pg_temp AS $$
BEGIN
  IF NOT NEW.needs_guardian AND NOT app.is_adult(NEW.date_of_birth, NEW.clinic_id) THEN
    RAISE EXCEPTION 'a patient under 18 needs a legal guardian' USING ERRCODE = '23514', CONSTRAINT = 'patient_minor_needs_guardian';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER patient_needs_guardian_guard BEFORE INSERT OR UPDATE OF needs_guardian, date_of_birth ON app.patient
  FOR EACH ROW EXECUTE FUNCTION app.patient_needs_guardian_guard();

-- 2. The patient's own record among the guardians: relationship 'self', at most one, always with the standing to
--    consent.
ALTER TABLE app.guardian_patient
  DROP CONSTRAINT guardian_patient_relationship_check,
  ADD CONSTRAINT guardian_patient_relationship_check
    CHECK (relationship IN ('mother', 'father', 'parent', 'grandparent', 'legal_guardian', 'foster_parent', 'other', 'self')),
  ADD CONSTRAINT guardian_patient_self_is_legal CHECK (relationship <> 'self' OR is_legal_guardian);
CREATE UNIQUE INDEX guardian_patient_self_uq ON app.guardian_patient (patient_id) WHERE relationship = 'self';

-- 3. The consent rule (replaces the body from 0070; same name and callers).
--    - Patient answers for themself: their own latest decision on clinic sessions must be "granted". Nobody else's
--      decision counts.
--    - A guardian is needed: as before (the latest decision is "granted"; with "all must sign", every legal guardian).
--      A patient who once answered for themself and now needs a guardian is not covered by their own signature: a
--      legal guardian other than the patient must have granted.
CREATE OR REPLACE FUNCTION app.patient_consent_ok_internal(p_patient uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  WITH own AS (
    SELECT gp.guardian_id FROM app.guardian_patient gp
      JOIN app.guardian g ON g.id = gp.guardian_id AND g.deleted_at IS NULL
     WHERE gp.patient_id = p_patient AND gp.relationship = 'self'
  ),
  granted_by AS (
    -- Legal guardians (the patient's own record included) whose own latest decision is "granted".
    SELECT gp.guardian_id, gp.relationship FROM app.guardian_patient gp
      JOIN app.guardian g ON g.id = gp.guardian_id AND g.deleted_at IS NULL
     WHERE gp.patient_id = p_patient AND gp.is_legal_guardian
       AND COALESCE((
             SELECT c.decision FROM app.consent c
              WHERE c.patient_id = p_patient AND c.guardian_id = gp.guardian_id AND c.purpose = 'treatment'
              ORDER BY c.signed_at DESC, c.id DESC LIMIT 1), 'none') = 'granted'
  )
  SELECT CASE
    WHEN NOT (SELECT p.needs_guardian FROM app.patient p WHERE p.id = p_patient) THEN
      EXISTS (SELECT 1 FROM granted_by WHERE relationship = 'self')
    ELSE
      COALESCE((
        SELECT c.decision = 'granted' FROM app.consent c
         WHERE c.patient_id = p_patient AND c.purpose = 'treatment'
         ORDER BY c.signed_at DESC, c.id DESC LIMIT 1), false)
      AND (
        NOT (SELECT p.consent_all_guardians FROM app.patient p WHERE p.id = p_patient)
        OR NOT EXISTS (
          SELECT 1 FROM app.guardian_patient gp
            JOIN app.guardian g ON g.id = gp.guardian_id AND g.deleted_at IS NULL
           WHERE gp.patient_id = p_patient AND gp.is_legal_guardian AND gp.relationship <> 'self'
             AND gp.guardian_id NOT IN (SELECT guardian_id FROM granted_by)
        )
      )
      AND (NOT EXISTS (SELECT 1 FROM own) OR EXISTS (SELECT 1 FROM granted_by WHERE relationship <> 'self'))
  END
$$;

-- 4. The status follows the rule when the choice changes, and when the patient's own record is linked or unlinked.
CREATE OR REPLACE FUNCTION app.patient_consent_choice() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  IF NEW.consent_all_guardians IS DISTINCT FROM OLD.consent_all_guardians OR NEW.needs_guardian IS DISTINCT FROM OLD.needs_guardian THEN
    PERFORM app.patient_consent_sync(NEW.id);
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER patient_consent_choice ON app.patient;
CREATE TRIGGER patient_consent_choice AFTER UPDATE OF consent_all_guardians, needs_guardian ON app.patient
  FOR EACH ROW EXECUTE FUNCTION app.patient_consent_choice();

CREATE OR REPLACE FUNCTION app.guardian_link_consent() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  _patient uuid := COALESCE(NEW.patient_id, OLD.patient_id);
BEGIN
  IF COALESCE(NEW.relationship, OLD.relationship) = 'self'
     OR (SELECT p.consent_all_guardians OR NOT p.needs_guardian FROM app.patient p WHERE p.id = _patient) THEN
    PERFORM app.patient_consent_sync(_patient);
  END IF;
  RETURN NULL;
END $$;
