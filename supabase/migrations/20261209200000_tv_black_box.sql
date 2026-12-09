-- The box's black box (app 1.53), server side (9.12.2026). Additive and safe to run again; boxes on 1.52
-- and older pages keep working unchanged.
--
-- 1. tv_events.client_id + tv_log that skips a line it already has.
--    The box keeps its journal on the disk and sends it in batches. When the answer to a batch is lost
--    (the network drops just then) the box cannot know the lines arrived, and sends them again. Each line
--    now carries an id of its own; the server keeps it, and a line it has seen before is skipped quietly.
--    That is what lets the box remove exactly what it sent, on any successful answer, without the queue
--    ever jamming or a line being lost. Lines without an id (the page's, older boxes) are kept as before.
--
-- 2. tv_box_beat + tv_devices.box_seen_at / box_state.
--    The page's heartbeat (tv_heartbeat) says the board's page is alive. The app on the box now says, every
--    5 minutes, that the box itself is alive, with its state in short (screen on, board in front, network,
--    power restrictions). "The box is awake and online, but the board itself has not reported for 40
--    minutes" is a different fault from "nothing has been heard from the box".
--
-- 3. server-gap rows, written with the server's own clock.
--    Everything else in a box's journal comes from the box's clock and the box's view. When a heartbeat
--    (the page) or a box beat (the app) arrives after a long silence, the server writes the silence it saw:
--    from when it last heard to now. It is written only when the screen comes back - a box that never does
--    leaves only the "disconnected" state the admin page already shows.
--
-- tv_heartbeat and tv_log are the definitions of 20260918200000_tv_hardening.sql (the latest), with only
-- the additions above. CREATE OR REPLACE keeps their grants; the new functions get the same grants as
-- the other device functions (anon and authenticated, through the device's secret).

-- ---------------------------------------------------------------- columns --
ALTER TABLE public.tv_events ADD COLUMN IF NOT EXISTS client_id text;
CREATE UNIQUE INDEX IF NOT EXISTS tv_events_client_uidx
  ON public.tv_events (device_id, client_id) WHERE client_id IS NOT NULL;

ALTER TABLE public.tv_devices ADD COLUMN IF NOT EXISTS box_seen_at timestamptz;
ALTER TABLE public.tv_devices ADD COLUMN IF NOT EXISTS box_state jsonb NOT NULL DEFAULT '{}'::jsonb;

-- ----------------------------------------------------------- server gap --
-- A length of time as the gabbai says it (the same words as the box's journal, JournalStore.span): a zero
-- second part is left out ("24 שעות", not "24 שעות ו-0 דקות"), and one and two are said as words.
CREATE OR REPLACE FUNCTION public.tv_he_span(p interval)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN m < 2 THEN CASE WHEN s = 1 THEN 'שנייה אחת' ELSE s::text || ' שניות' END
    WHEN m < 120 THEN m::text || ' דקות'
    WHEN m < 2880 THEN
      CASE WHEN m / 60 = 2 THEN 'שעתיים' ELSE (m / 60)::text || ' שעות' END
      || CASE WHEN m % 60 = 0 THEN '' WHEN m % 60 = 1 THEN ' ודקה אחת' ELSE ' ו-' || (m % 60)::text || ' דקות' END
    ELSE
      CASE WHEN m / 1440 = 2 THEN 'יומיים' ELSE (m / 1440)::text || ' ימים' END
      || CASE (m % 1440) / 60 WHEN 0 THEN '' WHEN 1 THEN ' ושעה אחת' WHEN 2 THEN ' ושעתיים'
           ELSE ' ו-' || ((m % 1440) / 60)::text || ' שעות' END
  END
  FROM (SELECT s, s / 60 AS m FROM (SELECT greatest(0, floor(extract(epoch FROM p)))::int AS s) x) y
$$;
REVOKE ALL ON FUNCTION public.tv_he_span(interval) FROM PUBLIC, anon, authenticated;

-- The silence the server saw, as a line of the screen's log. `p_which`: 'page' (the board's heartbeat)
-- or 'box' (the app's box beat). Times in the synagogue's time zone.
CREATE OR REPLACE FUNCTION public.tv_note_server_gap(p_device_id uuid, p_which text, p_from timestamptz)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  local_from timestamp := p_from AT TIME ZONE 'Asia/Jerusalem';
  local_to   timestamp := now() AT TIME ZONE 'Asia/Jerusalem';
  fmt_from   text;
BEGIN
  -- A silence across midnight says the day it began.
  fmt_from := CASE WHEN local_from::date = local_to::date THEN to_char(local_from, 'HH24:MI')
                   ELSE to_char(local_from, 'HH24:MI') || ' (' || to_char(local_from, 'DD.MM') || ')' END;
  INSERT INTO public.tv_events (device_id, occurred_at, level, kind, message, details)
  VALUES (
    p_device_id,
    p_from,
    'warn',
    'server-gap',
    CASE WHEN p_which = 'box' THEN 'השרת לא שמע מהקופסה' ELSE 'השרת לא שמע מהלוח' END
      || ' מ-' || fmt_from || ' עד ' || to_char(local_to, 'HH24:MI')
      || ' (' || public.tv_he_span(now() - p_from) || ')',
    jsonb_build_object('source', 'server', 'which', p_which, 'from', p_from, 'to', now(),
                       'durationMs', (extract(epoch FROM now() - p_from) * 1000)::bigint)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.tv_note_server_gap(uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------ heartbeat --
CREATE OR REPLACE FUNCTION public.tv_heartbeat(p_device_id uuid, p_secret text, p_state jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d public.tv_devices;
BEGIN
  d := public.tv_authenticate(p_device_id, p_secret);
  -- New in 1.53's migration: a paired screen heard from again after 10 minutes or more - the silence,
  -- in the server's own clock. Never at the heartbeat's expense.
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

-- ------------------------------------------------------------------ log --
CREATE OR REPLACE FUNCTION public.tv_log(p_device_id uuid, p_secret text, p_events jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d public.tv_devices;
  e jsonb;
  n integer := 0;
  at timestamptz;
BEGIN
  d := public.tv_authenticate(p_device_id, p_secret);
  IF jsonb_typeof(p_events) <> 'array' THEN
    RETURN 0;
  END IF;

  FOR e IN SELECT value FROM jsonb_array_elements(p_events) LIMIT 200 LOOP
    -- Not paired yet: nobody vouches for this screen. Keep only its boot line
    -- (so the admin can see it came up), as info, and at most 5 per call.
    IF NOT d.approved AND (coalesce(e ->> 'kind', '') <> 'boot' OR n >= 5) THEN
      CONTINUE;
    END IF;
    BEGIN
      at := (e ->> 'at')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      at := now();
    END;
    -- A TV whose clock is wrong must not write events into the far past/future.
    IF at IS NULL OR at < now() - interval '30 days' OR at > now() + interval '1 day' THEN
      at := now();
    END IF;
    -- A line the box sent before (its answer was lost on the way back) is skipped: the box sends again
    -- whatever it is not sure arrived. Counted all the same - it was handled.
    INSERT INTO public.tv_events (device_id, occurred_at, level, kind, message, details, client_id)
    VALUES (
      p_device_id,
      at,
      CASE WHEN NOT d.approved THEN 'info'
           WHEN e ->> 'level' IN ('info', 'warn', 'error') THEN e ->> 'level' ELSE 'info' END,
      left(coalesce(e ->> 'kind', 'event'), 40),
      left(coalesce(e ->> 'message', ''), 1000),
      CASE WHEN jsonb_typeof(e -> 'details') = 'object' AND octet_length((e -> 'details')::text) <= 4000
           THEN e -> 'details' ELSE '{}'::jsonb END,
      left(nullif(e ->> 'id', ''), 64)
    )
    ON CONFLICT (device_id, client_id) WHERE client_id IS NOT NULL DO NOTHING;
    n := n + 1;
  END LOOP;

  DELETE FROM public.tv_events WHERE device_id = p_device_id AND occurred_at < now() - interval '90 days';
  RETURN n;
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

REVOKE ALL ON FUNCTION public.tv_box_beat(uuid, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tv_box_beat(uuid, text, jsonb) TO anon, authenticated;
-- Restated (CREATE OR REPLACE keeps them; this only makes the file complete on its own).
REVOKE ALL ON FUNCTION public.tv_heartbeat(uuid, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.tv_log(uuid, text, jsonb)       FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tv_heartbeat(uuid, text, jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tv_log(uuid, text, jsonb)       TO anon, authenticated;
