-- 0060: who may use a video, and where a video is used (ADR 0031).
--
-- 1. A video can be limited to chosen organisations and clinics. With no rows in app.video_audience it is for
--    everyone, as until now. With rows, only members of those organisations or clinics find it in the library.
--    A video that is already part of a protocol or a template someone can see still plays for them (video_in_use_by_me,
--    0051): limiting a video never breaks a child's running protocol.
-- 2. The platform admin can see how much a video is used (templates, patients' protocols, times watched) across all
--    clinics, to decide between deactivating it and deleting it. Counts only.

CREATE TABLE app.video_audience (
  id              uuid PRIMARY KEY DEFAULT app.uuidv7(),
  video_id        uuid NOT NULL REFERENCES app.video(id) ON DELETE CASCADE,
  organization_id uuid REFERENCES app.organization(id),
  clinic_id       uuid REFERENCES app.clinic(id),
  -- Each row names one organisation (all of its clinics) or one clinic.
  CONSTRAINT audience_one_target CHECK ((organization_id IS NULL) <> (clinic_id IS NULL))
);
CREATE UNIQUE INDEX video_audience_org_uq    ON app.video_audience (video_id, organization_id) WHERE organization_id IS NOT NULL;
CREATE UNIQUE INDEX video_audience_clinic_uq ON app.video_audience (video_id, clinic_id) WHERE clinic_id IS NOT NULL;

ALTER TABLE app.video_audience ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.video_audience FORCE ROW LEVEL SECURITY;
-- Only the platform admin reads or writes the list itself; everyone else is answered by app.video_open_to_me.
CREATE POLICY video_audience_read  ON app.video_audience FOR SELECT USING (app.is_platform_admin());
CREATE POLICY video_audience_write ON app.video_audience FOR ALL USING (app.is_platform_admin()) WITH CHECK (app.is_platform_admin());
GRANT SELECT, INSERT, DELETE ON app.video_audience TO emb_app;

-- True when the video is for everyone, or the signed-in user is an active member of one of its organisations or
-- clinics (an organisation-wide member counts for every clinic of that organisation).
CREATE OR REPLACE FUNCTION app.video_open_to_me(p_video uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM app.video_audience a WHERE a.video_id = p_video)
      OR EXISTS (
           SELECT 1
             FROM app.video_audience a
             JOIN app.membership m ON m.user_id = app.current_user_id() AND m.status = 'active'
            WHERE a.video_id = p_video
              AND (a.organization_id = m.organization_id
                   OR a.clinic_id = m.clinic_id
                   OR (m.clinic_id IS NULL AND a.clinic_id IN (SELECT c.id FROM app.clinic c WHERE c.organization_id = m.organization_id))))
$$;

-- A published video is found only by those it is open to. The platform admin, and anyone for whom the video is
-- already part of a protocol or template they can see, read it as before.
DROP POLICY video_read ON app.video;
CREATE POLICY video_read ON app.video FOR SELECT
  USING (app.current_user_id() IS NOT NULL
         AND ((status = 'published' AND app.video_open_to_me(id)) OR app.is_platform_admin() OR app.video_in_use_by_me(id)));

-- How much a video is used, across every clinic. For the platform admin only; counts, never who.
CREATE OR REPLACE FUNCTION app.video_usage(p_video uuid)
RETURNS TABLE (templates integer, protocols integer, views integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT (SELECT count(DISTINCT t.template_id)::int FROM app.template_step t WHERE t.video_id = p_video),
         (SELECT count(DISTINCT s.assignment_id)::int FROM app.assignment_step s WHERE s.video_id = p_video),
         (SELECT count(*)::int FROM app.video_view w WHERE w.video_id = p_video)
   WHERE app.is_platform_admin()
$$;

REVOKE EXECUTE ON FUNCTION app.video_open_to_me(uuid), app.video_usage(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.video_open_to_me(uuid), app.video_usage(uuid) TO emb_app;
