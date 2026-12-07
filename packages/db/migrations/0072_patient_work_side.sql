-- 0072: the side of the brain a child's sessions work on is set once, on the child (ADR 0039).
--
-- Until now the side for background tones was worked out at launch from the first game step of the session (or,
-- with videos only, from a video's brain regions), and music switched side step by step, falling back to "right".
-- The tone table is keyed on which side is the weaker one for this child, which is a fact about the child.
-- From now on tones and music both take the side from patient.work_side, for the whole session. NULL = not chosen:
-- no tones and no music until a therapist picks a side.
--
-- Expand only: one nullable column. Step hemispheres are untouched; they still decide what a game does on screen.

ALTER TABLE app.patient ADD COLUMN work_side text CHECK (work_side IN ('left', 'right'));

-- Children already on the platform keep what their tones use today: the hemisphere of the first game step of
-- their protocol (the running one if there is one, else the most recent). No protocol or no game step: not set.
UPDATE app.patient p SET work_side = s.hemisphere
  FROM (
    SELECT DISTINCT ON (a.patient_id) a.patient_id, st.hemisphere
      FROM app.protocol_assignment a
      JOIN app.assignment_step st ON st.assignment_id = a.id AND st.step_type = 'game' AND st.removed_at IS NULL
     ORDER BY a.patient_id, (a.status IN ('active', 'paused')) DESC, a.created_at DESC, st.ordinal
  ) s
 WHERE s.patient_id = p.id AND p.work_side IS NULL;
