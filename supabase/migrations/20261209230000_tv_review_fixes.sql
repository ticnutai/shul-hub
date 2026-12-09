-- Review fixes for the box commands and the black box (9.12.2026). Additive and safe to run again; every
-- function keeps its signature, so CREATE OR REPLACE keeps its grants (restated at the end all the same).
--
-- 1. A box's commands come back in the order they were sent.
--    tv_box_next claimed the commands with UPDATE ... WHERE id IN (SELECT ... ORDER BY id ...) RETURNING,
--    and PostgreSQL does not keep a subquery's ORDER BY there: two commands queued while the box was away
--    could run in reverse (a reboot before the settings change sent ahead of it). The rows are now
--    returned in id order, and the box runs them in the order it gets them.
--
-- 2. A command for a box that never comes back does not stay "waiting" in the history for days.
--    Expiry (10 minutes for a command not taken, 15 for one taken that never answered) ran only when the
--    box itself asked for commands. It now runs for every box whenever any box asks (every 15 seconds
--    while one is alive) and whenever a command is written. Rows another call is holding are skipped,
--    never waited for. (When no box at all is asking, a row read before the next sweep can still be
--    overdue; the admin page can tell that by expires_at / started_at.)
--
-- 3. The silence the server saw is written once, also when the board comes back by loading its page.
--    A page that loads (after a crash, a rest, a reboot, a power cut) speaks first through tv_register,
--    not tv_heartbeat, and tv_register moved last_seen_at forward without noting the silence - so the
--    "the server did not hear from the board" line was never written in the usual way such a silence
--    ends. tv_register now writes it the same way tv_heartbeat does.
--    And two calls at the same moment after a silence (the page's overdue timer beat and its return to
--    the front, milliseconds apart) both read the same old last_seen_at and wrote the line twice. The
--    device row is now locked before the check, so the second call waits for the first and sees the
--    new time. The same for box_seen_at in tv_box_beat.
--
-- tv_box_next and tv_box_commands_prune are the definitions of 20261209100000_tv_box_commands.sql,
-- tv_heartbeat and tv_box_beat of 20261209200000_tv_black_box.sql, tv_register of
-- 20260918160000_tv_control_center.sql (the latest of each), with only the changes above.
--
-- The row lock is FOR NO KEY UPDATE: the lock the function's own UPDATE of last_seen_at / box_seen_at
-- takes anyway, so it adds no new waits - it does not block tv_log writing lines for the same screen.

-- ------------------------------------------------------- command expiry --
-- Pending commands past their time become 'expired'; commands taken and not answered within 15 minutes
-- become 'failed'. `p_device_id` NULL: every box. SKIP LOCKED: a row another call is changing right now
-- is left to it, so two sweeps never wait for each other (or deadlock) over the same rows.
CREATE OR REPLACE FUNCTION public.tv_box_commands_expire(p_device_id uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE public.tv_box_commands c SET status = 'expired', finished_at = now()
   WHERE c.id IN (
     SELECT x.id FROM public.tv_box_commands x
      WHERE (p_device_id IS NULL OR x.device_id = p_device_id)
        AND x.status = 'pending' AND x.expires_at < now()
      FOR UPDATE SKIP LOCKED)
     AND c.status = 'pending';
  UPDATE public.tv_box_commands c SET status = 'failed', finished_at = now(), output = coalesce(c.output, 'לא חזרה תשובה מהקופסה')
   WHERE c.id IN (
     SELECT x.id FROM public.tv_box_commands x
      WHERE (p_device_id IS NULL OR x.device_id = p_device_id)
        AND x.status = 'running' AND x.started_at < now() - interval '15 minutes'
      FOR UPDATE SKIP LOCKED)
     AND c.status = 'running';
END;
$$;
REVOKE ALL ON FUNCTION public.tv_box_commands_expire(uuid) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------- box next --
-- The box: the commands waiting for it, oldest first. Marked "running" the moment they are taken, so a
-- command never runs twice.
CREATE OR REPLACE FUNCTION public.tv_box_next(p_device_id uuid, p_secret text)
RETURNS TABLE (id bigint, command text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d public.tv_devices;
BEGIN
  d := public.tv_authenticate(p_device_id, p_secret);
  -- This box's own overdue commands first (as before), so none of them is taken below.
  UPDATE public.tv_box_commands c SET status = 'expired', finished_at = now()
   WHERE c.device_id = d.id AND c.status = 'pending' AND c.expires_at < now();
  UPDATE public.tv_box_commands c SET status = 'failed', finished_at = now(), output = coalesce(c.output, 'לא חזרה תשובה מהקופסה')
   WHERE c.device_id = d.id AND c.status = 'running' AND c.started_at < now() - interval '15 minutes';
  -- New: every other box's too - a box that never asks again must not leave a command "waiting" in the
  -- admin's history. Never at the box's expense.
  BEGIN
    PERFORM public.tv_box_commands_expire(NULL);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  -- New: returned in id order (the IN-subquery form did not keep its ORDER BY).
  RETURN QUERY
    WITH picked AS (
      SELECT x.id FROM public.tv_box_commands x
       WHERE x.device_id = d.id AND x.status = 'pending'
       ORDER BY x.id LIMIT 5 FOR UPDATE SKIP LOCKED
    ), upd AS (
      UPDATE public.tv_box_commands c SET status = 'running', started_at = now()
        FROM picked
       WHERE c.id = picked.id
      RETURNING c.id, c.command
    )
    SELECT upd.id, upd.command FROM upd ORDER BY upd.id;
END;
$$;

-- The table never grows: a month of history. New: each command written also ends the overdue ones.
CREATE OR REPLACE FUNCTION public.tv_box_commands_prune()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM public.tv_box_commands WHERE created_at < now() - interval '30 days';
  BEGIN
    PERFORM public.tv_box_commands_expire(NULL);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NULL;
END;
$$;

-- -------------------------------------------------------------- register --
CREATE OR REPLACE FUNCTION public.tv_register(p_device_id uuid, p_secret text, p_info jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d public.tv_devices;
  pending int;
BEGIN
  IF p_device_id IS NULL OR length(coalesce(p_secret, '')) < 32 THEN
    RAISE EXCEPTION 'invalid device credentials';
  END IF;
  IF octet_length(coalesce(p_info, '{}'::jsonb)::text) > 4000 THEN
    p_info := '{}'::jsonb;
  END IF;

  SELECT * INTO d FROM public.tv_devices WHERE id = p_device_id;
  IF d.id IS NULL THEN
    -- Cap unpaired devices so the public key cannot flood the table.
    DELETE FROM public.tv_devices
      WHERE NOT approved AND coalesce(last_seen_at, created_at) < now() - interval '7 days';
    SELECT count(*) INTO pending FROM public.tv_devices WHERE NOT approved;
    IF pending >= 25 THEN
      RAISE EXCEPTION 'too many unpaired screens - pair or remove some in the admin site';
    END IF;
    INSERT INTO public.tv_devices (id, secret_hash, pairing_code, pairing_expires_at, info, app_version,
                                   last_seen_at, last_boot_at)
    VALUES (p_device_id, encode(sha256(convert_to(p_secret, 'UTF8')), 'hex'),
            public.tv_new_pairing_code(), now() + interval '24 hours',
            coalesce(p_info, '{}'::jsonb), left(p_info ->> 'version', 40), now(), now())
    RETURNING * INTO d;
  ELSE
    d := public.tv_authenticate(p_device_id, p_secret);
    -- New: the page's first call after it loads. A paired screen heard from again after 10 minutes or
    -- more - the silence, in the server's own clock, as tv_heartbeat writes it. The row is locked first
    -- so a call at the same moment waits and sees the new last_seen_at (one line, not two). Never at
    -- the registration's expense.
    SELECT * INTO d FROM public.tv_devices WHERE id = p_device_id FOR NO KEY UPDATE;
    IF d.approved AND d.last_seen_at IS NOT NULL AND d.last_seen_at < now() - interval '10 minutes' THEN
      BEGIN
        PERFORM public.tv_note_server_gap(d.id, 'page', d.last_seen_at);
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END IF;
    UPDATE public.tv_devices SET
      info = coalesce(p_info, info),
      app_version = coalesce(left(p_info ->> 'version', 40), app_version),
      last_seen_at = now(),
      last_boot_at = now(),
      pairing_code = CASE WHEN approved THEN NULL
                          WHEN pairing_code IS NULL OR pairing_expires_at < now() THEN public.tv_new_pairing_code()
                          ELSE pairing_code END,
      pairing_expires_at = CASE WHEN approved THEN NULL
                                WHEN pairing_code IS NULL OR pairing_expires_at < now() THEN now() + interval '24 hours'
                                ELSE pairing_expires_at END
    WHERE id = p_device_id
    RETURNING * INTO d;
  END IF;

  RETURN jsonb_build_object('approved', d.approved, 'name', d.name, 'pairing_code', d.pairing_code);
END;
$$;

-- ------------------------------------------------------------ heartbeat --
CREATE OR REPLACE FUNCTION public.tv_heartbeat(p_device_id uuid, p_secret text, p_state jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d public.tv_devices;
BEGIN
  d := public.tv_authenticate(p_device_id, p_secret);
  -- New: the row is locked before the check, so two heartbeats at the same moment after a silence write
  -- the line once - the second waits for the first and sees the new last_seen_at.
  SELECT * INTO d FROM public.tv_devices WHERE id = p_device_id FOR NO KEY UPDATE;
  -- A paired screen heard from again after 10 minutes or more - the silence, in the server's own clock.
  -- Never at the heartbeat's expense.
  IF d.approved AND d.last_seen_at IS NOT NULL AND d.last_seen_at < now() - interval '10 minutes' THEN
    BEGIN
      PERFORM public.tv_note_server_gap(d.id, 'page', d.last_seen_at);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
  IF octet_length(coalesce(p_state, '{}'::jsonb)::text) > 8000 THEN
    p_state := jsonb_build_object('error', 'state too large');
  END IF;
  UPDATE public.tv_devices SET
    last_seen_at = now(),
    state = coalesce(p_state, '{}'::jsonb),
    pairing_code = CASE WHEN approved THEN NULL
                        WHEN pairing_code IS NULL OR pairing_expires_at < now() THEN public.tv_new_pairing_code()
                        ELSE pairing_code END,
    pairing_expires_at = CASE WHEN approved THEN NULL
                              WHEN pairing_code IS NULL OR pairing_expires_at < now() THEN now() + interval '24 hours'
                              ELSE pairing_expires_at END
  WHERE id = p_device_id
  RETURNING * INTO d;
  RETURN jsonb_build_object('approved', d.approved, 'name', d.name, 'pairing_code', d.pairing_code,
                            'server_time', now());
END;
$$;

-- -------------------------------------------------------------- box beat --
-- The app on the box (not the page): alive, with its state in short (at most 2000 bytes).
CREATE OR REPLACE FUNCTION public.tv_box_beat(p_device_id uuid, p_secret text, p_state jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d public.tv_devices;
BEGIN
  d := public.tv_authenticate(p_device_id, p_secret);
  IF p_state IS NULL OR jsonb_typeof(p_state) <> 'object' THEN
    p_state := '{}'::jsonb;
  ELSIF octet_length(p_state::text) > 2000 THEN
    p_state := jsonb_build_object('error', 'state too large');
  END IF;
  -- New: locked before the check, as in tv_heartbeat, so the silence is written once.
  SELECT * INTO d FROM public.tv_devices WHERE id = p_device_id FOR NO KEY UPDATE;
  -- The box heard from again after 15 minutes or more: the silence, in the server's own clock.
  IF d.approved AND d.box_seen_at IS NOT NULL AND d.box_seen_at < now() - interval '15 minutes' THEN
    BEGIN
      PERFORM public.tv_note_server_gap(d.id, 'box', d.box_seen_at);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
  UPDATE public.tv_devices SET box_seen_at = now(), box_state = p_state WHERE id = p_device_id;
  RETURN jsonb_build_object('approved', d.approved, 'server_time', now());
END;
$$;

-- Restated (CREATE OR REPLACE keeps them; this only makes the file complete on its own).
REVOKE ALL ON FUNCTION public.tv_box_next(uuid, text)               FROM PUBLIC;
REVOKE ALL ON FUNCTION public.tv_register(uuid, text, jsonb)        FROM PUBLIC;
REVOKE ALL ON FUNCTION public.tv_heartbeat(uuid, text, jsonb)       FROM PUBLIC;
REVOKE ALL ON FUNCTION public.tv_box_beat(uuid, text, jsonb)        FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tv_box_next(uuid, text)            TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tv_register(uuid, text, jsonb)     TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tv_heartbeat(uuid, text, jsonb)    TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tv_box_beat(uuid, text, jsonb)     TO anon, authenticated;
