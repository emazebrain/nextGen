-- 0065: who sees a protocol template, and asking for a template to be made general (ADR 0034).
--
-- Decided by the owner (2026-12-02):
--   * A template made by the system admin is for everyone, or for one organisation.
--   * A template made in an organisation (by its staff, in any of its clinics) is private to that organisation:
--     the organisation, its clinics and its therapists see it; nobody outside does. That is the default.
--   * Its maker may ask for it to be made general (offered to everyone on the platform). The system admin goes
--     through it and approves it, declines it, or asks for changes in writing. Only an approved one is shared.
--
-- Changes what 0021 allowed: a template the admin made for ONE organisation was seen by every organisation, and a
-- clinic's template was seen only inside that clinic. Expand only: nullable columns, one new table, new helpers.

ALTER TABLE app.protocol_template
  ADD COLUMN general_status       text CHECK (general_status IN ('pending', 'approved', 'changes_requested', 'declined')),
  ADD COLUMN general_requested_at timestamptz,
  ADD COLUMN general_decided_at   timestamptz,
  ADD COLUMN general_decided_by   uuid REFERENCES app.app_user(id),
  -- Only a template made in an organisation can be put forward; the admin's own are shared by their scope.
  ADD CONSTRAINT template_general_scope CHECK (general_status IS NULL OR clinic_id IS NOT NULL);
CREATE INDEX template_general_pending ON app.protocol_template (general_requested_at) WHERE general_status = 'pending' AND deleted_at IS NULL;

-- "Am I a member of this organisation?" — in any of its clinics, in any role.
CREATE OR REPLACE FUNCTION app.in_organization(p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.membership m WHERE m.user_id = app.current_user_id() AND m.status = 'active' AND m.organization_id = p_org)
$$;
REVOKE EXECUTE ON FUNCTION app.in_organization(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.in_organization(uuid) TO emb_app;

-- The helper role some of these functions run as must be able to read what they read.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'emb_rls_helper') THEN
    GRANT SELECT ON app.membership, app.clinic, app.protocol_template TO emb_rls_helper;
    GRANT EXECUTE ON FUNCTION app.in_organization(uuid) TO emb_rls_helper;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION app.can_see_template(p_template uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.protocol_template t
     WHERE t.id = p_template AND t.deleted_at IS NULL
       AND (
         app.is_platform_admin()
         -- The admin's templates: for everyone, or for one organisation.
         OR (t.clinic_id IS NULL AND t.organization_id IS NULL
             AND EXISTS (SELECT 1 FROM app.membership m WHERE m.user_id = app.current_user_id() AND m.status = 'active'))
         OR (t.clinic_id IS NULL AND t.organization_id IS NOT NULL AND app.in_organization(t.organization_id))
         -- An organisation's own templates: private to that organisation, across its clinics.
         OR (t.clinic_id IS NOT NULL
             AND app.in_organization(COALESCE(t.organization_id, (SELECT c.organization_id FROM app.clinic c WHERE c.id = t.clinic_id))))
         -- Made general, and approved by the system admin: for everyone.
         OR (t.general_status = 'approved'
             AND EXISTS (SELECT 1 FROM app.membership m WHERE m.user_id = app.current_user_id() AND m.status = 'active'))
       ))
$$;

-- Only the system admin decides. Staff may put a template forward ('pending') or take it back (NULL).
CREATE OR REPLACE FUNCTION app.guard_template_general() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.general_status IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.general_status END)
     AND NEW.general_status IN ('approved', 'changes_requested', 'declined')
     AND NOT app.is_platform_admin() THEN
    RAISE EXCEPTION 'only the system admin decides whether a template is made general' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER template_general_guard BEFORE INSERT OR UPDATE OF general_status ON app.protocol_template
  FOR EACH ROW EXECUTE FUNCTION app.guard_template_general();

-- ---- What was said about a template put forward: the admin's decision and comments, the maker's replies.
CREATE TABLE app.template_review_note (
  id             uuid PRIMARY KEY DEFAULT app.uuidv7(),
  template_id    uuid NOT NULL REFERENCES app.protocol_template(id),
  author_user_id uuid NOT NULL REFERENCES app.app_user(id),
  -- Set on the admin's decisions; NULL for a plain comment or reply.
  decision       text CHECK (decision IN ('approved', 'changes_requested', 'declined')),
  body           text CHECK (char_length(body) <= 2000),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT template_review_note_says_something CHECK (decision IS NOT NULL OR btrim(coalesce(body, '')) <> '')
);
CREATE INDEX template_review_note_ix ON app.template_review_note (template_id, created_at);

ALTER TABLE app.template_review_note ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.template_review_note FORCE ROW LEVEL SECURITY;
-- Those who can change the template (its maker, the clinic's managers, the system admin) read and write the notes.
CREATE POLICY template_review_note_read ON app.template_review_note FOR SELECT USING (app.can_edit_template(template_id));
CREATE POLICY template_review_note_write ON app.template_review_note FOR INSERT
  WITH CHECK (author_user_id = app.current_user_id() AND app.can_edit_template(template_id) AND (decision IS NULL OR app.is_platform_admin()));
GRANT SELECT, INSERT ON app.template_review_note TO emb_app;
-- Notes are a record of what was decided and why: never changed or removed.
CREATE TRIGGER template_review_note_append_only BEFORE UPDATE OR DELETE ON app.template_review_note
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- The one-time messages gain the admin's answers about a template put forward.
ALTER TABLE app.change_notice DROP CONSTRAINT change_notice_kind_check;
ALTER TABLE app.change_notice ADD CONSTRAINT change_notice_kind_check
  CHECK (kind IN ('template_changed', 'video_changed', 'video_removed', 'template_approved', 'template_changes_requested', 'template_declined'));

-- "Did the system admin write this?" for showing a note's author. A reader cannot see other people's memberships,
-- so this answers only that one yes/no.
CREATE OR REPLACE FUNCTION app.user_is_platform_admin(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.membership m WHERE m.user_id = p_user AND m.status = 'active' AND m.role = 'platform_admin')
$$;
REVOKE EXECUTE ON FUNCTION app.user_is_platform_admin(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.user_is_platform_admin(uuid) TO emb_app;
