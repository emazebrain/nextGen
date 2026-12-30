-- 0079: a patient can have several running protocols, for the office, for home, or both (ADR 0065).
--
-- Until now a patient had one running protocol at a time. The rule is relaxed: any number may run, and each keeps its
-- own sessions, progress and levels. What stays impossible is the same template running twice in the same place, which
-- is only ever a double click.
--
-- Nothing about existing protocols changes. One that is set to "mixed" (one shared list of sessions for the clinic and
-- home) keeps working as it is; "both" now means two separate protocols, and the API makes no new "mixed" ones.
--
-- Expand only: the new rule is weaker than the old one, so the version of the app that is still running while this is
-- applied keeps working (it checks for a running protocol itself).
CREATE UNIQUE INDEX assignment_template_place_uq ON app.protocol_assignment (patient_id, template_id, setting)
  WHERE status IN ('active', 'paused') AND template_id IS NOT NULL;
CREATE INDEX assignment_patient_running_ix ON app.protocol_assignment (patient_id) WHERE status IN ('active', 'paused');
DROP INDEX app.assignment_one_running_uq;

-- At-home accounts: still one per patient and month, however many home protocols the patient has. Now that several can
-- overlap, the row says when home use began and ended over all of them (no end while one is still on), and names the one
-- that is still on, or else the latest. Same signature and same count as before.
CREATE OR REPLACE FUNCTION app.billing_month_home(p_clinic uuid, p_month date)
RETURNS TABLE (patient_id uuid, assignment_id uuid, from_day date, to_day date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT s.patient_id,
         (array_agg(s.assignment_id ORDER BY (s.to_day IS NULL) DESC, s.to_day DESC, s.from_day, s.assignment_id))[1],
         min(s.from_day),
         CASE WHEN bool_or(s.to_day IS NULL) THEN NULL ELSE max(s.to_day) END
    FROM app.billing_home_span s
   WHERE s.clinic_id = p_clinic AND app.can_see_clinic_billing(p_clinic)
     AND s.from_day < (p_month + interval '1 month')::date AND (s.to_day IS NULL OR s.to_day >= p_month)
   GROUP BY s.patient_id
$$;
