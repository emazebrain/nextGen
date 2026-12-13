-- 0073 — Clinic discounts (clinic discounts design, 2026-12-13; ADR 0042).
--
-- The platform admin can give one clinic a discount on one charge (therapist licences, minutes, at-home accounts or
-- the whole statement) for one month, a number of months, or until stopped. The arithmetic is in @emb/billing; this
-- migration holds the records and the rules that keep them honest:
--   - one live discount per clinic and charge in any month (no overlap),
--   - a discount is never edited: it can only be stopped (given an earlier last month) or removed (kept, marked),
--   - only the platform admin reads or writes the table; a clinic's managers get the month's discounts, without
--     the internal reason, through app.billing_discounts_for, which checks app.can_see_clinic_billing.
-- Expand only: one new table, one new nullable column, two new functions. Nothing existing changes meaning.

CREATE TABLE app.clinic_discount (
  id          uuid PRIMARY KEY DEFAULT app.uuidv7(),
  clinic_id   uuid NOT NULL REFERENCES app.clinic(id),
  -- The charge it applies to; 'total' is the whole statement.
  applies_to  text NOT NULL CHECK (applies_to IN ('licence', 'minutes', 'home', 'total')),
  -- A percentage off, a fixed amount off each month (cents), or units that cost nothing (minutes, therapists,
  -- at-home accounts).
  form        text NOT NULL CHECK (form IN ('percent', 'amount', 'free_units')),
  value       numeric(12, 2) NOT NULL CHECK (value > 0),
  first_month date NOT NULL CHECK (extract(day FROM first_month) = 1),
  -- The last month it applies to; NULL = until stopped.
  last_month  date CHECK (last_month IS NULL OR (extract(day FROM last_month) = 1 AND last_month >= first_month)),
  -- What the clinic reads on its statement.
  label       text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 80),
  -- Why it was given. For the platform admin only.
  reason      text NOT NULL DEFAULT '' CHECK (length(reason) <= 500),
  created_by  uuid REFERENCES app.app_user(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  stopped_by  uuid REFERENCES app.app_user(id),
  stopped_at  timestamptz,
  -- Removed before it was used on an issued statement: kept for the record, never applied.
  removed_by  uuid REFERENCES app.app_user(id),
  removed_at  timestamptz,
  CONSTRAINT discount_form_fits CHECK (NOT (form = 'free_units' AND applies_to = 'total')),
  CONSTRAINT discount_value_fits CHECK ((form = 'percent' AND value <= 100) OR (form <> 'percent' AND value = trunc(value)))
);
CREATE INDEX clinic_discount_clinic_ix ON app.clinic_discount (clinic_id, first_month);

ALTER TABLE app.clinic_discount ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.clinic_discount FORCE ROW LEVEL SECURITY;
CREATE POLICY clinic_discount_read   ON app.clinic_discount FOR SELECT USING (app.is_platform_admin());
CREATE POLICY clinic_discount_insert ON app.clinic_discount FOR INSERT WITH CHECK (app.is_platform_admin());
CREATE POLICY clinic_discount_update ON app.clinic_discount FOR UPDATE USING (app.is_platform_admin()) WITH CHECK (app.is_platform_admin());
GRANT SELECT, INSERT, UPDATE ON app.clinic_discount TO emb_app;

-- One live discount per clinic and charge in any month, and no edits: only stopping and removing.
CREATE OR REPLACE FUNCTION app.clinic_discount_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = app, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a clinic discount is never deleted; remove it instead' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.clinic_id <> OLD.clinic_id OR NEW.applies_to <> OLD.applies_to OR NEW.form <> OLD.form OR NEW.value <> OLD.value
       OR NEW.first_month <> OLD.first_month OR NEW.label <> OLD.label OR NEW.reason <> OLD.reason
       OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at <> OLD.created_at THEN
      RAISE EXCEPTION 'a clinic discount cannot be edited; stop it and add another' USING ERRCODE = '42501';
    END IF;
    IF OLD.removed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a removed clinic discount cannot be changed' USING ERRCODE = '42501';
    END IF;
    -- The last month can be set or brought forward, never pushed out.
    IF NEW.last_month IS DISTINCT FROM OLD.last_month AND (NEW.last_month IS NULL OR (OLD.last_month IS NOT NULL AND NEW.last_month > OLD.last_month)) THEN
      RAISE EXCEPTION 'a clinic discount can only be shortened' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- INSERT: no overlap with another live discount on the same charge. The lock makes two concurrent inserts for one
  -- clinic wait for each other.
  PERFORM pg_advisory_xact_lock(hashtextextended('clinic_discount:' || NEW.clinic_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM app.clinic_discount d
     WHERE d.clinic_id = NEW.clinic_id AND d.applies_to = NEW.applies_to AND d.removed_at IS NULL
       AND d.first_month <= COALESCE(NEW.last_month, DATE '9999-12-01')
       AND COALESCE(d.last_month, DATE '9999-12-01') >= NEW.first_month
  ) THEN
    RAISE EXCEPTION 'this clinic already has a discount on this charge in those months' USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER clinic_discount_guard BEFORE INSERT OR UPDATE OR DELETE ON app.clinic_discount
  FOR EACH ROW EXECUTE FUNCTION app.clinic_discount_guard();

-- The discounts of a clinic that apply in a month, for the calculation: what the clinic may read (no reason, no
-- names). month_index / month_count are set only for a discount with a last month ("2 of 3").
CREATE OR REPLACE FUNCTION app.billing_discounts_for(p_clinic uuid, p_month date)
RETURNS TABLE (id uuid, applies_to text, form text, value numeric, label text, month_index integer, month_count integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT d.id, d.applies_to, d.form, d.value, d.label,
         CASE WHEN d.last_month IS NOT NULL THEN (extract(year FROM age(p_month, d.first_month)) * 12 + extract(month FROM age(p_month, d.first_month)))::int + 1 END,
         CASE WHEN d.last_month IS NOT NULL THEN (extract(year FROM age(d.last_month, d.first_month)) * 12 + extract(month FROM age(d.last_month, d.first_month)))::int + 1 END
    FROM app.clinic_discount d
   WHERE d.clinic_id = p_clinic AND d.removed_at IS NULL
     AND d.first_month <= p_month AND (d.last_month IS NULL OR d.last_month >= p_month)
     AND app.can_see_clinic_billing(p_clinic)
   ORDER BY array_position(ARRAY['licence', 'minutes', 'home', 'total'], d.applies_to), d.created_at
$$;
REVOKE EXECUTE ON FUNCTION app.billing_discounts_for(uuid, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.billing_discounts_for(uuid, date) TO emb_app;

-- A statement's discount line keeps a copy of the discount it came from (id, charge, form, value, label, which
-- month of how many), so an issued statement never depends on app.clinic_discount again.
ALTER TABLE app.billing_statement_line ADD COLUMN discount jsonb;
