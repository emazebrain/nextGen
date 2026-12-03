-- 0069: consent signed from the emailed link makes the child active.
--
-- The bug: app.consent_apply() (0022) activates a child on a granted consent for clinic sessions only when no
-- consent request is still pending. But the emailed-link flow writes the consent rows first and marks its request
-- completed afterwards, in the same transaction, so the request being answered was always still pending when the
-- trigger looked. Nothing re-checked later. Every child whose consent came by email stayed "awaiting consent",
-- and sessions would not start.
--
-- The fix, in three parts:
--   1. consent_apply ignores the request this very consent answers.
--   2. When a request stops being pending (completed or cancelled), the child is re-checked. This also covers
--      "two guardians asked, one signed, the other request cancelled".
--   3. Children already stuck are set right once.
-- The rule itself is unchanged: active needs a current granted consent for clinic sessions and no request still open.

CREATE OR REPLACE FUNCTION app.consent_apply() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  IF NEW.purpose = 'treatment' THEN
    IF NEW.decision = 'granted' THEN
      IF NOT EXISTS (
        SELECT 1 FROM app.consent_request cr
         WHERE cr.patient_id = NEW.patient_id
           AND cr.status = 'pending'
           AND cr.id IS DISTINCT FROM NEW.consent_request_id
      ) THEN
        UPDATE app.patient SET status = 'active'
         WHERE id = NEW.patient_id AND status IN ('pending_consent', 'consent_legacy');
      END IF;
    ELSE
      UPDATE app.patient SET status = 'pending_consent'
       WHERE id = NEW.patient_id AND status = 'active';
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION app.consent_request_settled() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  IF OLD.status = 'pending' AND NEW.status <> 'pending'
     AND NOT EXISTS (SELECT 1 FROM app.consent_request cr WHERE cr.patient_id = NEW.patient_id AND cr.status = 'pending')
     AND EXISTS (
       SELECT 1 FROM (
         SELECT DISTINCT ON (c.purpose) c.decision
           FROM app.consent c
          WHERE c.patient_id = NEW.patient_id AND c.purpose = 'treatment'
          ORDER BY c.purpose, c.signed_at DESC, c.id DESC
       ) cur WHERE cur.decision = 'granted'
     ) THEN
    UPDATE app.patient SET status = 'active'
     WHERE id = NEW.patient_id AND status IN ('pending_consent', 'consent_legacy');
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app.consent_request_settled() FROM PUBLIC;

CREATE TRIGGER consent_request_settled AFTER UPDATE OF status ON app.consent_request
  FOR EACH ROW EXECUTE FUNCTION app.consent_request_settled();

-- Children already stuck: consent for clinic sessions is currently granted, no request is open, yet the status
-- still says awaiting consent. Status only; no clinical record is touched.
UPDATE app.patient p SET status = 'active'
 WHERE p.status = 'pending_consent'
   AND p.deleted_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM app.consent_request cr WHERE cr.patient_id = p.id AND cr.status = 'pending')
   AND EXISTS (
     SELECT 1 FROM (
       SELECT DISTINCT ON (c.purpose) c.decision
         FROM app.consent c
        WHERE c.patient_id = p.id AND c.purpose = 'treatment'
        ORDER BY c.purpose, c.signed_at DESC, c.id DESC
     ) cur WHERE cur.decision = 'granted'
   );
