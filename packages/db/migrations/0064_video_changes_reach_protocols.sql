-- 0064: a video the system admin edits or deletes reaches the protocols that use it, and the people affected are
-- told (ADR 0033, second slice).
--
-- * A video that is in use can now be deleted. Its step leaves every template; in a protocol that is still running
--   the step is marked removed (it may have viewings recorded against it, which stay), so it is no longer played.
--   The video itself is kept as a 'deleted' record with no file, because past session records point at it.
-- * The same one-time message as for templates, now also saying how many of a person's templates changed.
-- Expand only: one nullable column, one more allowed status, one counted column, and admin-only functions.

ALTER TABLE app.assignment_step ADD COLUMN removed_at timestamptz;

ALTER TABLE app.video DROP CONSTRAINT video_status_check;
ALTER TABLE app.video ADD CONSTRAINT video_status_check CHECK (status IN ('draft', 'published', 'archived', 'deleted'));

ALTER TABLE app.change_notice_recipient ADD COLUMN templates integer NOT NULL DEFAULT 0 CHECK (templates >= 0);

-- What changing or deleting this video would reach: counts only. Empty for anyone but the platform admin.
CREATE OR REPLACE FUNCTION app.video_impact(p_video uuid)
RETURNS TABLE (templates integer, not_started integer, in_progress integer, clinics integer, organizations integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  WITH a AS (
    SELECT DISTINCT a.id, a.clinic_id, c.organization_id
      FROM app.assignment_step s JOIN app.protocol_assignment a ON a.id = s.assignment_id JOIN app.clinic c ON c.id = a.clinic_id
     WHERE s.video_id = p_video AND s.removed_at IS NULL AND a.status IN ('active', 'paused')
  )
  SELECT (SELECT count(DISTINCT ts.template_id)::int FROM app.template_step ts JOIN app.protocol_template t ON t.id = ts.template_id AND t.deleted_at IS NULL WHERE ts.video_id = p_video),
         (SELECT count(*)::int FROM a WHERE NOT app.assignment_started(a.id)),
         (SELECT count(*)::int FROM a WHERE app.assignment_started(a.id)),
         (SELECT count(DISTINCT clinic_id)::int FROM a),
         (SELECT count(DISTINCT organization_id)::int FROM a)
   WHERE app.is_platform_admin()
$$;

-- Leaves the one-time message for the people these protocols and templates belong to: the therapists on the
-- patients' care teams, the managers of their clinics and organisations, and whoever made the templates.
-- Internal: called by the admin-only functions below, never by the app directly.
CREATE OR REPLACE FUNCTION app.change_notice_for(p_kind text, p_subject text, p_assignments uuid[], p_templates uuid[])
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  _me uuid := app.current_user_id();
  _notice uuid;
  _n integer;
BEGIN
  INSERT INTO app.change_notice (kind, subject, created_by) VALUES (p_kind, left(p_subject, 200), _me) RETURNING id INTO _notice;
  INSERT INTO app.change_notice_recipient (notice_id, user_id, protocols, templates)
  SELECT _notice, who.user_id, count(DISTINCT who.assignment_id)::int, count(DISTINCT who.template_id)::int
    FROM (
      SELECT ct.user_id, a.id AS assignment_id, NULL::uuid AS template_id
        FROM app.protocol_assignment a JOIN app.patient_care_team ct ON ct.patient_id = a.patient_id AND ct.ended_at IS NULL
       WHERE a.id = ANY(p_assignments)
      UNION
      SELECT m.user_id, a.id, NULL::uuid
        FROM app.protocol_assignment a JOIN app.clinic c ON c.id = a.clinic_id
        JOIN app.membership m ON m.status = 'active'
         AND ((m.role = 'clinic_manager' AND m.clinic_id = a.clinic_id) OR (m.role = 'org_admin' AND m.organization_id = c.organization_id))
       WHERE a.id = ANY(p_assignments)
      UNION
      SELECT t.owner_user_id, NULL::uuid, t.id FROM app.protocol_template t WHERE t.id = ANY(p_templates) AND t.owner_user_id IS NOT NULL
    ) who
    JOIN app.app_user u ON u.id = who.user_id
   WHERE u.kind = 'staff' AND u.status <> 'disabled' AND u.deleted_at IS NULL AND u.id <> _me
   GROUP BY who.user_id;
  GET DIAGNOSTICS _n = ROW_COUNT;
  IF _n = 0 THEN
    -- Nobody to tell: no message is kept.
    DELETE FROM app.change_notice WHERE id = _notice;
    RETURN NULL;
  END IF;
  RETURN _notice;
END $$;
REVOKE EXECUTE ON FUNCTION app.change_notice_for(text, text, uuid[], uuid[]) FROM PUBLIC;

-- The video was edited (a new file, new details): tells the people whose running protocols play it.
-- Returns the message's id, or NULL when nobody's protocol uses it. Platform admin only.
CREATE OR REPLACE FUNCTION app.video_changed_notice(p_video uuid, p_title text)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  _using uuid[];
BEGIN
  IF NOT app.is_platform_admin() THEN
    RAISE EXCEPTION 'platform admin only' USING ERRCODE = '42501';
  END IF;
  SELECT array_agg(DISTINCT a.id) INTO _using
    FROM app.assignment_step s JOIN app.protocol_assignment a ON a.id = s.assignment_id
   WHERE s.video_id = p_video AND s.removed_at IS NULL AND a.status IN ('active', 'paused');
  IF _using IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN app.change_notice_for('video_changed', p_title, _using, '{}');
END $$;

-- Deletes a video that is in use. Its step leaves every template (the rest are renumbered); in running protocols
-- the step is marked removed; the video becomes a 'deleted' record without a file or an audience. Returns the
-- one-time message's id, or NULL when nobody had to be told. The caller removes the stored files. Platform admin only.
CREATE OR REPLACE FUNCTION app.video_remove(p_video uuid, p_title text)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  _using uuid[];
  _templates uuid[];
BEGIN
  IF NOT app.is_platform_admin() THEN
    RAISE EXCEPTION 'platform admin only' USING ERRCODE = '42501';
  END IF;

  SELECT array_agg(DISTINCT a.id) INTO _using
    FROM app.assignment_step s JOIN app.protocol_assignment a ON a.id = s.assignment_id
   WHERE s.video_id = p_video AND s.removed_at IS NULL AND a.status IN ('active', 'paused');
  UPDATE app.assignment_step s SET removed_at = now()
   WHERE s.video_id = p_video AND s.removed_at IS NULL AND s.assignment_id = ANY(coalesce(_using, '{}'));

  SELECT array_agg(DISTINCT ts.template_id) INTO _templates
    FROM app.template_step ts JOIN app.protocol_template t ON t.id = ts.template_id AND t.deleted_at IS NULL
   WHERE ts.video_id = p_video;
  DELETE FROM app.template_step ts WHERE ts.video_id = p_video;
  -- Close the gaps the removed steps left (the ordering constraint is checked at the end of the transaction).
  UPDATE app.template_step ts SET ordinal = n.ord
    FROM (SELECT id, row_number() OVER (PARTITION BY template_id ORDER BY ordinal)::smallint AS ord FROM app.template_step WHERE template_id = ANY(coalesce(_templates, '{}'))) n
   WHERE n.id = ts.id AND ts.ordinal <> n.ord;
  UPDATE app.protocol_template SET version = version + 1, updated_at = now() WHERE id = ANY(coalesce(_templates, '{}'));

  UPDATE app.video SET status = 'deleted', file_id = NULL, updated_at = now() WHERE id = p_video;
  DELETE FROM app.file_object WHERE video_id = p_video;
  DELETE FROM app.video_audience WHERE video_id = p_video;

  RETURN app.change_notice_for('video_removed', p_title, coalesce(_using, '{}'), coalesce(_templates, '{}'));
END $$;

REVOKE EXECUTE ON FUNCTION app.video_impact(uuid), app.video_changed_notice(uuid, text), app.video_remove(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.video_impact(uuid), app.video_changed_notice(uuid, text), app.video_remove(uuid, text) TO emb_app;
