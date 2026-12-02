-- 0061: a video the browser could not make smaller is converted on the server (ADR 0032).
--
-- `conversion` says where that stands: 'pending' while the server is (or will be) turning the uploaded file into a
-- small MP4 that every device plays, 'failed' when it could not, NULL otherwise. `conversion_by` is who asked, so the
-- work is recorded under their name and can be picked up again after a restart.
-- Expand only: two nullable columns on an existing table, already under row-level security.

ALTER TABLE app.video
  ADD COLUMN conversion    text CHECK (conversion IN ('pending', 'failed')),
  ADD COLUMN conversion_by uuid REFERENCES app.app_user(id);

CREATE INDEX video_conversion_pending ON app.video (id) WHERE conversion = 'pending';
