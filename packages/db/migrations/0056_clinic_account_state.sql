-- 0056: billing, phase 3b (billing design document, "Restricted and suspended"; ADR 0028).
--
-- A clinic's account is active, restricted or suspended. Only the platform admin changes it, always with a reason,
-- and nothing changes it automatically.
--   restricted: new patients and new protocols are blocked; everything else runs as normal.
--   suspended:  the same, and sessions cannot be started, in the clinic or at home.
-- Records are never removed and can always be read; results of sessions already played are still accepted.
-- The state is per clinic: other clinics of the same organisation are not touched.
--
-- The API enforces the blocks (patients, protocols, session launch) and asks the state through
-- app.clinic_account_state. The state alone says nothing about money; the reason is the platform admin's own note
-- and is read by the platform admin only.

ALTER TABLE app.clinic_billing
  ADD COLUMN account_state text NOT NULL DEFAULT 'active' CHECK (account_state IN ('active', 'restricted', 'suspended'));

-- Every change, with who and why. Append-only.
CREATE TABLE app.billing_account_event (
  id         uuid PRIMARY KEY DEFAULT app.uuidv7(),
  clinic_id  uuid NOT NULL REFERENCES app.clinic(id),
  state      text NOT NULL CHECK (state IN ('active', 'restricted', 'suspended')),
  reason     text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  created_by uuid NOT NULL REFERENCES app.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX billing_account_event_ix ON app.billing_account_event (clinic_id, created_at DESC);
CREATE TRIGGER billing_account_event_append_only BEFORE UPDATE OR DELETE ON app.billing_account_event FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
ALTER TABLE app.billing_account_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.billing_account_event FORCE ROW LEVEL SECURITY;
CREATE POLICY billing_account_event_read   ON app.billing_account_event FOR SELECT USING (app.is_platform_admin());
CREATE POLICY billing_account_event_insert ON app.billing_account_event FOR INSERT WITH CHECK (app.is_platform_admin() AND created_by = app.current_user_id());
GRANT SELECT, INSERT ON app.billing_account_event TO emb_app;

-- The state of a clinic's account. Asked by the API before adding a patient, assigning a protocol or starting a
-- session, and by the app to tell staff what is paused. A clinic with no billing settings is active.
CREATE OR REPLACE FUNCTION app.clinic_account_state(p_clinic uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT COALESCE((SELECT b.account_state FROM app.clinic_billing b WHERE b.clinic_id = p_clinic), 'active')
$$;
REVOKE EXECUTE ON FUNCTION app.clinic_account_state(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.clinic_account_state(uuid) TO emb_app;
