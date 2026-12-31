-- 0081: OPK speeds in half steps (ADR 0071). The product owner's range is now 0.5 to 4 Hz in steps of 0.5.
--
-- Widening only: every stored speed keeps its value. A patient set to 5-10 Hz before this keeps that speed until
-- somebody changes it; the API refuses a new speed above 4 Hz. Speeds above 3 Hz still need who confirmed them and when
-- (patient_opk_speed_confirmed, 0075, unchanged). `real` holds halves exactly and reaches the app as a number.
ALTER TABLE app.patient DROP CONSTRAINT patient_opk_speed_hz_check;
ALTER TABLE app.patient ALTER COLUMN opk_speed_hz TYPE real;
ALTER TABLE app.patient ADD CONSTRAINT patient_opk_speed_hz_check
  CHECK (opk_speed_hz BETWEEN 0.5 AND 10 AND opk_speed_hz * 2 = floor(opk_speed_hz * 2));

-- Same function, guard and grants as in 0075; only the type of the speed changes, which needs a new function.
DROP FUNCTION app.ticket_patient_opk(uuid);
CREATE FUNCTION app.ticket_patient_opk(p_patient uuid) RETURNS TABLE (hz real, fixation boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  IF NOT app.ticket_actor_ok() THEN RAISE EXCEPTION 'ticketed_ingest_forbidden' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT p.opk_speed_hz, p.opk_fixation FROM app.patient p WHERE p.id = p_patient;
END $$;
REVOKE EXECUTE ON FUNCTION app.ticket_patient_opk(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.ticket_patient_opk(uuid) TO emb_app;
