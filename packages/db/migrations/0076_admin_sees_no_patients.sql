-- 0076: the system admin does not see or change patient details (ADR 0046).
--
-- ADRs 0033 and 0036 say the admin never sees a patient, but rules added in 0022/0023 and carried through 0036 and
-- 0041 let the admin read and edit patients, guardians, their links, care teams, consents and consent requests of
-- every clinic. This removes them. Whoever is also a manager or therapist of a clinic keeps what that role gives.
--
-- What the admin still does for patients without seeing them runs in SECURITY DEFINER functions (template and video
-- changes, staff deletion, the month's billing counts), which these rules never governed.
-- Rules only: no table or column changes, no data is touched.

DROP POLICY IF EXISTS patient_admin_read         ON app.patient;
DROP POLICY IF EXISTS patient_admin_update       ON app.patient;
DROP POLICY IF EXISTS patient_admin_insert       ON app.patient;
DROP POLICY IF EXISTS guardian_admin_all         ON app.guardian;
DROP POLICY IF EXISTS guardian_patient_admin_all ON app.guardian_patient;
DROP POLICY IF EXISTS care_team_admin_all        ON app.patient_care_team;
DROP POLICY IF EXISTS consent_admin_read         ON app.consent;
DROP POLICY IF EXISTS cr_admin_insert            ON app.consent_request;

-- Consent requests carry the guardian's name, email and phone: clinic staff only.
DROP POLICY IF EXISTS cr_select ON app.consent_request;
DROP POLICY IF EXISTS cr_update ON app.consent_request;
CREATE POLICY cr_select ON app.consent_request FOR SELECT
  USING (app.has_clinic_role(clinic_id, ARRAY['therapist', 'assistant', 'clinic_manager', 'org_admin']::app.member_role[]));
CREATE POLICY cr_update ON app.consent_request FOR UPDATE
  USING (app.has_clinic_role(clinic_id, ARRAY['therapist', 'assistant', 'clinic_manager', 'org_admin']::app.member_role[]));

-- The live database has carried hand-applied rules under names no migration created (see 0041). Any rule left on
-- these tables that lets the admin in goes too, whatever it is called.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT tablename, policyname FROM pg_policies
     WHERE schemaname = 'app'
       AND tablename IN ('patient', 'guardian', 'guardian_patient', 'patient_care_team', 'consent', 'consent_request', 'portal_invite')
       AND (coalesce(qual, '') || coalesce(with_check, '')) LIKE '%platform_admin%'
  LOOP
    RAISE NOTICE '0076: dropping % on app.%', r.policyname, r.tablename;
    EXECUTE format('DROP POLICY %I ON app.%I', r.policyname, r.tablename);
  END LOOP;
END $$;

-- As in 0033, without the platform admin. "Whoever created the record" now also has to work in its clinic, so a
-- record an admin once made does not stay open to them. Portal invites follow this function.
CREATE OR REPLACE FUNCTION app.can_see_guardian(p_guardian uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.guardian g
     WHERE g.id = p_guardian AND g.deleted_at IS NULL
       AND (
         -- The guardian themselves (parent portal)
         g.user_id = app.current_user_id()
         -- The person who created this guardian record, while they work in its clinic
         OR (g.created_by = app.current_user_id()
             AND app.has_clinic_role(g.clinic_id, ARRAY['therapist', 'assistant', 'clinic_manager', 'org_admin']::app.member_role[]))
         -- Clinic manager / org admin for this guardian's clinic
         OR app.has_clinic_role(g.clinic_id, ARRAY['clinic_manager', 'org_admin']::app.member_role[])
         -- Therapist/assistant on the care team of one of the guardian's patients
         OR EXISTS (
           SELECT 1 FROM app.guardian_patient gp
             JOIN app.patient p ON p.id = gp.patient_id AND p.deleted_at IS NULL
             JOIN app.patient_care_team t ON t.patient_id = p.id AND t.user_id = app.current_user_id() AND t.ended_at IS NULL
            WHERE gp.guardian_id = g.id
              AND app.has_clinic_role(p.clinic_id, ARRAY['therapist', 'assistant']::app.member_role[])
         )
       )
  );
$$;

-- Accounts: the admin manages staff. A family-area account carries a guardian's (or an adult patient's) name and
-- email, so the admin does not see those.
DROP POLICY IF EXISTS user_admin_all ON app.app_user;
CREATE POLICY user_admin_all ON app.app_user FOR ALL
  USING (kind <> 'guardian' AND app.is_platform_admin())
  WITH CHECK (kind <> 'guardian' AND app.is_platform_admin());
