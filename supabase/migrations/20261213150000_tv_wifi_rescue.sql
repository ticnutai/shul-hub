-- The synagogue's Wi-Fi, kept for its boxes (13.12.2026). A box whose saved network was lost (the Xiaomi of
-- נתיב מאיר, 10.12: a system app switched off took its saved Wi-Fi with it) could not be reached by any
-- means. Now the admin keeps the network's name and password here once; every box of the synagogue gets
-- them with its beat (tv_box_beat), keeps a copy, and when it is without the internet and that network is
-- missing from it, adds it back by itself (the app's NetRescue).
--
-- The password is read back only by the synagogue's own approved boxes (with their secret). The admin's
-- panel sees the names only: no policy on the table, everything through the functions below.

CREATE TABLE IF NOT EXISTS public.tv_wifi_networks (
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  ssid         text NOT NULL,
  password     text NOT NULL DEFAULT '',
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (community_id, ssid)
);
ALTER TABLE public.tv_wifi_networks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tv_wifi_networks FROM anon, authenticated;

-- The admin keeps a network (or replaces its password). An open network: an empty password.
CREATE OR REPLACE FUNCTION public.tv_set_wifi(p_community uuid, p_ssid text, p_password text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.is_admin_of(p_community) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  p_ssid := btrim(coalesce(p_ssid, ''));
  p_password := coalesce(p_password, '');
  IF p_ssid = '' OR octet_length(p_ssid) > 32 THEN
    RAISE EXCEPTION 'bad network name' USING ERRCODE = '22023';
  END IF;
  IF p_password <> '' AND (length(p_password) < 8 OR length(p_password) > 63) THEN
    RAISE EXCEPTION 'bad password' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM public.tv_wifi_networks WHERE community_id = p_community AND ssid <> p_ssid) >= 5 THEN
    RAISE EXCEPTION 'too many networks' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.tv_wifi_networks (community_id, ssid, password, updated_at)
  VALUES (p_community, p_ssid, p_password, now())
  ON CONFLICT (community_id, ssid) DO UPDATE SET password = EXCLUDED.password, updated_at = now();
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.tv_set_wifi(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tv_set_wifi(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.tv_delete_wifi(p_community uuid, p_ssid text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.is_admin_of(p_community) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.tv_wifi_networks WHERE community_id = p_community AND ssid = p_ssid;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.tv_delete_wifi(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tv_delete_wifi(uuid, text) TO authenticated;

-- For the admin's panel: the names kept, without their passwords.
CREATE OR REPLACE FUNCTION public.tv_wifi_list(p_community uuid)
RETURNS TABLE (ssid text, has_password boolean, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT w.ssid, w.password <> '', w.updated_at
  FROM public.tv_wifi_networks w
  WHERE w.community_id = p_community AND public.is_admin_of(p_community)
  ORDER BY w.updated_at;
$$;
REVOKE ALL ON FUNCTION public.tv_wifi_list(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tv_wifi_list(uuid) TO authenticated;

-- The definition of 20261210120000_tv_box_beat_name.sql, with the synagogue's networks added to the answer
-- of an approved box (an empty list where none is kept).
CREATE OR REPLACE FUNCTION public.tv_box_beat(p_device_id uuid, p_secret text, p_state jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d public.tv_devices;
  v_wifi jsonb := '[]'::jsonb;
BEGIN
  d := public.tv_authenticate(p_device_id, p_secret);
  IF p_state IS NULL OR jsonb_typeof(p_state) <> 'object' THEN
    p_state := '{}'::jsonb;
  ELSIF octet_length(p_state::text) > 2000 THEN
    p_state := jsonb_build_object('error', 'state too large');
  END IF;
  SELECT * INTO d FROM public.tv_devices WHERE id = p_device_id FOR NO KEY UPDATE;
  IF d.approved AND d.box_seen_at IS NOT NULL AND d.box_seen_at < now() - interval '15 minutes' THEN
    BEGIN
      PERFORM public.tv_note_server_gap(d.id, 'box', d.box_seen_at);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
  UPDATE public.tv_devices SET box_seen_at = now(), box_state = p_state WHERE id = p_device_id;
  IF d.approved AND d.community_id IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('ssid', w.ssid, 'password', w.password) ORDER BY w.updated_at), '[]'::jsonb)
      INTO v_wifi
      FROM public.tv_wifi_networks w
      WHERE w.community_id = d.community_id;
  END IF;
  RETURN jsonb_build_object('approved', d.approved, 'name', d.name, 'server_time', now(), 'wifi', v_wifi);
END;
$$;

REVOKE ALL ON FUNCTION public.tv_box_beat(uuid, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tv_box_beat(uuid, text, jsonb) TO anon, authenticated;
