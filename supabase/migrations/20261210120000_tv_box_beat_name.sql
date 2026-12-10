-- The box's name follows the screen's name (10.12.2026): tv_box_beat also returns the screen's name, so the
-- app on the box can take it as the box's own name (BoxId). The definition of 20261209230000_tv_review_fixes.sql
-- with only the name added to the answer.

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
  RETURN jsonb_build_object('approved', d.approved, 'name', d.name, 'server_time', now());
END;
$$;

REVOKE ALL ON FUNCTION public.tv_box_beat(uuid, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tv_box_beat(uuid, text, jsonb) TO anon, authenticated;
