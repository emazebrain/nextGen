-- 0058: billing follow-up, the remaining pieces of the design document ("Missed payments", "Who is told").
--
-- 1. A single clinic can be given its own day counts for the stages; empty means the platform's (0055).
-- 2. The billing contact defaults to the clinic's manager: when no contact email is set, billing emails go to the
--    clinic's longest-standing active manager. Only for clinics that are shown billing, and only the platform admin
--    (whose requests send the emails) can ask.

ALTER TABLE app.clinic_billing
  ADD COLUMN remind_before_days smallint CHECK (remind_before_days BETWEEN 0 AND 60),
  ADD COLUMN overdue_after_days smallint CHECK (overdue_after_days BETWEEN 1 AND 60),
  ADD COLUMN follow_up_days     smallint CHECK (follow_up_days BETWEEN 1 AND 120),
  ADD COLUMN final_notice_days  smallint CHECK (final_notice_days BETWEEN 1 AND 120),
  ADD COLUMN restrict_days      smallint CHECK (restrict_days BETWEEN 1 AND 180);

CREATE OR REPLACE FUNCTION app.billing_contact_email(p_clinic uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT COALESCE(
           NULLIF(btrim(b.contact_email), ''),
           (SELECT u.email FROM app.membership m JOIN app.app_user u ON u.id = m.user_id AND u.deleted_at IS NULL
             WHERE m.clinic_id = p_clinic AND m.role = 'clinic_manager' AND m.status = 'active'
             ORDER BY m.created_at, u.id LIMIT 1))
    FROM app.clinic_billing b
   WHERE b.clinic_id = p_clinic AND b.visible_to_clinic AND app.is_platform_admin()
$$;
REVOKE EXECUTE ON FUNCTION app.billing_contact_email(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.billing_contact_email(uuid) TO emb_app;

-- 3. A package assigned to a clinic "from a month" applies from that month on, and not before it. Until now a
--    clinic's first assignment was also used for every earlier month, so a package set to start in a later month
--    took effect at once. Before a clinic's first assignment starts, it is on the default package.
CREATE OR REPLACE FUNCTION app.billing_price_for(p_clinic uuid, p_month date)
RETURNS TABLE (package_id uuid, package_name text, version_id uuid, effective_month date, licence_cents integer, home_cents integer,
               steps jsonb, step_logic text, included_minutes integer, minimum_cents integer, discount_percent numeric, terms_days smallint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  WITH pick AS (
    SELECT COALESCE(
      (SELECT cp.package_id FROM app.clinic_package cp WHERE cp.clinic_id = p_clinic AND cp.effective_month <= p_month ORDER BY cp.effective_month DESC LIMIT 1),
      (SELECT p.id FROM app.billing_package p WHERE p.is_default)) AS package_id
  )
  SELECT p.id, p.name, v.id, v.effective_month, v.licence_cents, v.home_cents, v.steps, v.step_logic, v.included_minutes, v.minimum_cents, v.discount_percent, v.terms_days
    FROM pick JOIN app.billing_package p ON p.id = pick.package_id
    JOIN LATERAL (
      SELECT * FROM app.billing_package_version x WHERE x.package_id = p.id
       ORDER BY (x.effective_month <= p_month) DESC, CASE WHEN x.effective_month <= p_month THEN x.effective_month END DESC, x.effective_month ASC
       LIMIT 1) v ON true
   WHERE app.can_see_clinic_billing(p_clinic)
$$;
