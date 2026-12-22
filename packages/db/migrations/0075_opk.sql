-- 0075 — OPK activities (OPK design 2026-12-15, revised 2026-12-22; ADR 0044).
--
-- An OPK step is a third kind of protocol step, next to games and videos: for a set number of seconds the screen
-- fills with objects moving in one direction. The settings per brain region are the product owner's OPK table, which
-- lives in code (@emb/opk), like the catalogue of games. This migration adds what has to be stored:
--   1. the step type 'opk' on template and assignment steps,
--   2. the patient's OPK speed, fixation and difficulty level,
--   3. a play of an OPK, recorded where a watched video is recorded.
-- (A missing key makes jsonb_typeof NULL, and a CHECK passes on NULL: hence the COALESCE in the checks below.)
-- Expand only: checks are widened, columns are added (all nullable or defaulted), one function gains a column.
-- Every existing row passes the new checks and no existing row changes.

-- ------------------------------------------------------------------ 1. steps
-- An OPK step has: a side (hemisphere), a region (one of the twelve sub-lobes, which is a row of the OPK table), a
-- length of 15 to 180 seconds, the object type in game_params ("opk.object", and "opk.bg_type" where the row allows
-- both backgrounds), and the existing black-and-white switch (monochrome). It has no game, video, mode or lives.

-- The shortest OPK is 15 seconds; games keep their 30-second minimum in the mode check below.
ALTER TABLE app.template_step
  DROP CONSTRAINT template_step_duration_s_check,
  ADD CONSTRAINT template_step_duration_s_check CHECK (duration_s >= 15 AND duration_s <= 1800),
  DROP CONSTRAINT template_step_step_type_check,
  ADD CONSTRAINT template_step_step_type_check CHECK (step_type IN ('game', 'video', 'opk')),
  DROP CONSTRAINT step_mode_fields,
  ADD CONSTRAINT step_mode_fields CHECK (
    (step_type = 'video' AND video_id IS NOT NULL AND game_id IS NULL AND session_mode IS NULL AND duration_s IS NULL AND lives IS NULL AND NOT lives_auto)
    OR (step_type = 'opk' AND video_id IS NULL AND game_id IS NULL AND session_mode IS NULL AND lives IS NULL AND NOT lives_auto
        AND duration_s IS NOT NULL AND duration_s BETWEEN 15 AND 180 AND region_id IS NOT NULL AND COALESCE(jsonb_typeof(game_params -> 'opk.object') = 'string', false))
    OR (step_type = 'game' AND game_id IS NOT NULL AND video_id IS NULL AND (duration_s IS NULL OR duration_s >= 30) AND (
          (session_mode = 'timed' AND duration_s IS NOT NULL AND lives IS NULL AND NOT lives_auto)
       OR (session_mode = 'lives' AND duration_s IS NULL AND ((lives IS NOT NULL AND NOT lives_auto) OR (lives IS NULL AND lives_auto)))
       OR (session_mode = 'timed_lives' AND duration_s IS NOT NULL AND ((lives IS NOT NULL AND NOT lives_auto) OR (lives IS NULL AND lives_auto)))))
  );

ALTER TABLE app.assignment_step
  DROP CONSTRAINT assignment_step_duration_s_check,
  ADD CONSTRAINT assignment_step_duration_s_check CHECK (duration_s >= 15 AND duration_s <= 1800),
  DROP CONSTRAINT assignment_step_step_type_check,
  ADD CONSTRAINT assignment_step_step_type_check CHECK (step_type IN ('game', 'video', 'opk')),
  DROP CONSTRAINT astep_mode_fields,
  ADD CONSTRAINT astep_mode_fields CHECK (
    (step_type = 'video' AND video_id IS NOT NULL AND game_id IS NULL AND session_mode IS NULL AND duration_s IS NULL AND lives IS NULL AND NOT lives_auto)
    OR (step_type = 'opk' AND video_id IS NULL AND game_id IS NULL AND session_mode IS NULL AND lives IS NULL AND NOT lives_auto
        AND duration_s IS NOT NULL AND duration_s BETWEEN 15 AND 180 AND region_id IS NOT NULL AND COALESCE(jsonb_typeof(game_params -> 'opk.object') = 'string', false))
    OR (step_type = 'game' AND game_id IS NOT NULL AND video_id IS NULL AND (duration_s IS NULL OR duration_s >= 30) AND (
          (session_mode = 'timed' AND duration_s IS NOT NULL AND lives IS NULL AND NOT lives_auto)
       OR (session_mode = 'lives' AND duration_s IS NULL AND ((lives IS NOT NULL AND NOT lives_auto) OR (lives IS NULL AND lives_auto)))
       OR (session_mode = 'timed_lives' AND duration_s IS NOT NULL AND ((lives IS NOT NULL AND NOT lives_auto) OR (lives IS NULL AND lives_auto)))))
  );

-- A step's region (same function as 0018, one more case): a game step may use a lobe, sub-lobe or Brodmann area that
-- games have settings for; an OPK step must name a sub-lobe (the OPK table has a row for each side of each of them).
-- Either way the region is on the step's side and not retired.
CREATE OR REPLACE FUNCTION app.check_step_region() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE r app.brain_region; ok boolean;
BEGIN
  IF NEW.region_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO r FROM app.brain_region WHERE id = NEW.region_id;
  IF NEW.step_type = 'opk' THEN
    ok := r.retired_at IS NULL AND r.kind = 'sublobe';
  ELSE
    ok := NEW.step_type = 'game' AND r.retired_at IS NULL AND CASE r.kind
      WHEN 'sublobe' THEN EXISTS (SELECT 1 FROM app.region_setting WHERE sublobe_id = r.id)
      WHEN 'area'    THEN EXISTS (SELECT 1 FROM app.region_setting WHERE sublobe_id = r.sublobe_id)
      WHEN 'lobe'    THEN EXISTS (SELECT 1 FROM app.brain_region s JOIN app.region_setting x ON x.sublobe_id = s.id WHERE s.parent_id = r.id AND s.kind = 'sublobe' AND s.retired_at IS NULL)
      ELSE false END;
  END IF;
  IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'step_region_invalid' USING ERRCODE = '23514'; END IF;
  IF split_part(r.path, '.', 1) <> NEW.hemisphere THEN RAISE EXCEPTION 'step_region_side' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;

-- ------------------------------------------------------------------ 2. the patient
ALTER TABLE app.patient
  -- OPK speed in Hz: objects crossing the centre of the screen each second. NULL = OPK is off for this patient (the
  -- default, and every existing patient): OPK steps are left out of the patient's sessions.
  ADD COLUMN opk_speed_hz smallint CHECK (opk_speed_hz BETWEEN 1 AND 10),
  -- A speed above 3 Hz passes the usual photosensitivity guidance (under three flashes a second): it is stored only
  -- together with who confirmed it and when.
  ADD COLUMN opk_speed_confirmed_by uuid REFERENCES app.app_user(id),
  ADD COLUMN opk_speed_confirmed_at timestamptz,
  ADD CONSTRAINT patient_opk_speed_confirmed CHECK (opk_speed_hz IS NULL OR opk_speed_hz <= 3 OR (opk_speed_confirmed_by IS NOT NULL AND opk_speed_confirmed_at IS NOT NULL)),
  -- A fixation object in the centre of the screen while an OPK plays.
  ADD COLUMN opk_fixation boolean NOT NULL DEFAULT false,
  -- Resilience: the level the games of this patient's protocols start at. NULL = the protocol's own levels.
  ADD COLUMN difficulty_level smallint CHECK (difficulty_level BETWEEN 1 AND 5);

-- ------------------------------------------------------------------ 3. a play
-- A play of an OPK is recorded where a watched video is: same session, step, times, seconds shown and "finished",
-- same idempotency key, same review and offline paths, and the same place in the month's billed minutes (the seconds
-- actually shown in clinic sessions; nothing when it was not played, nothing at home). It has no video; instead it
-- keeps what was shown: {"object", "region", "side", "hz", "fixation", "monochrome", "bg_type"}. No patient data.
ALTER TABLE app.video_view
  ALTER COLUMN video_id DROP NOT NULL,
  ALTER COLUMN video_version DROP NOT NULL,
  ADD COLUMN opk jsonb,
  ADD CONSTRAINT video_view_video_or_opk CHECK (
    (video_id IS NOT NULL AND video_version IS NOT NULL AND opk IS NULL)
    OR (video_id IS NULL AND video_version IS NULL AND COALESCE(jsonb_typeof(opk) = 'object' AND jsonb_typeof(opk -> 'object') = 'string', false)));

-- Same function as 0011, with the new column.
CREATE OR REPLACE FUNCTION app.ingest_video_view(p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  out_id uuid;
BEGIN
  IF NOT app.ticket_actor_ok() THEN RAISE EXCEPTION 'ticketed_ingest_forbidden' USING ERRCODE = '42501'; END IF;
  INSERT INTO app.video_view (client_view_id, planned_session_id, assignment_step_id, patient_id, clinic_id, video_id, video_version,
      started_at, ended_at, watched_s, completed, recorded_by, uploaded_by, review_reason, opk)
  SELECT (p->>'client_view_id')::uuid, (p->>'planned_session_id')::uuid, (p->>'assignment_step_id')::uuid, pt.id, pt.clinic_id,
         (p->>'video_id')::uuid, (p->>'video_version')::integer, (p->>'started_at')::timestamptz, (p->>'ended_at')::timestamptz,
         (p->>'watched_s')::integer, (p->>'completed')::boolean, app.current_user_id(),
         nullif(current_setting('app.uploader_id', true), '')::uuid, p->>'review_reason',
         CASE WHEN jsonb_typeof(p->'opk') = 'object' THEN p->'opk' END
    FROM app.patient pt WHERE pt.id = (p->>'patient_id')::uuid
  ON CONFLICT (client_view_id) DO NOTHING
  RETURNING id INTO out_id;
  RETURN out_id;
END $$;

-- The patient's OPK speed and fixation at the moment a play is stored, for the ticketed ingest path (same guard and
-- grants as the other ticket_* lookups of 0013). Two settings; no patient data. It stays with the role that runs the
-- migrations, which bypasses row-level security on the live database: that role may not hand a function over to
-- emb_rls_helper there (as in 0024).
CREATE FUNCTION app.ticket_patient_opk(p_patient uuid) RETURNS TABLE (hz smallint, fixation boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  IF NOT app.ticket_actor_ok() THEN RAISE EXCEPTION 'ticketed_ingest_forbidden' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT p.opk_speed_hz, p.opk_fixation FROM app.patient p WHERE p.id = p_patient;
END $$;
REVOKE EXECUTE ON FUNCTION app.ticket_patient_opk(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.ticket_patient_opk(uuid) TO emb_app;
