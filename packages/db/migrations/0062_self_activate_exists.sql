-- 0062: make sure app.self_activate() exists.
--
-- Migration 0020 replaced the row policy that let an invited user activate their own account with this function.
-- The hosted database was found (2026-12-02, /health/roles) to have neither a working policy for it nor the
-- function, so "activate my account" changed nothing and the person stayed locked out as "invited".
-- Creating it again is harmless where it already exists. Own row only, invited -> active only.

CREATE OR REPLACE FUNCTION app.self_activate()
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = app, pg_temp
AS $$
DECLARE
  _uid uuid := app.current_user_id();
  _status text;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'no authenticated user';
  END IF;
  SELECT status INTO _status FROM app.app_user WHERE id = _uid FOR UPDATE;
  IF _status IS NULL THEN
    RAISE EXCEPTION 'user not found';
  END IF;
  IF _status <> 'invited' THEN
    RAISE EXCEPTION 'only invited users may self-activate (current: %)', _status;
  END IF;
  UPDATE app.app_user SET status = 'active' WHERE id = _uid;
END;
$$;

REVOKE EXECUTE ON FUNCTION app.self_activate() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.self_activate() TO emb_app;
