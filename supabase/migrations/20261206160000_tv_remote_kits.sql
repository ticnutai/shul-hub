-- =====================================================================
-- החלפת ערכה מהשלט, לכל המסכים של בית הכנסת, מאחורי קוד של ארבע ספרות.
--
-- המסך מוכיח את עצמו כמו בכל פעולה (המזהה והסוד שלו, tv_community), וגם את
-- הקוד של בית הכנסת. הקוד שמור כתמצית (sha256 של מזהה בית הכנסת והקוד), לא
-- כמו שהוא; רק מנהל של בית הכנסת קובע אותו. בית כנסת שלא קבע קוד - התפריט
-- פתוח בלי קוד, כמו עד עכשיו. עשר טעויות ברצף נועלות לרבע שעה.
--
-- שינוי מהשלט נכתב להגדרת הלוח של בית הכנסת עצמו בלבד, והגרסה הקודמת נשמרת
-- לבד (tv_config_keep_version) - אפשר להחזיר אותה מהעורך.
--
-- אפשר להריץ שוב.
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.tv_remote_pins (
  community_id uuid PRIMARY KEY REFERENCES public.communities(id) ON DELETE CASCADE,
  pin_hash     text NOT NULL,
  failures     int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.tv_remote_pins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tv_remote_pins FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.tv_remote_pins TO service_role;
-- Read by nobody but the functions below: the admin sees only whether a code is set (tv_remote_pin_set).

CREATE OR REPLACE FUNCTION public.tv_remote_pin_hash(p_community uuid, p_pin text)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT encode(sha256(convert_to(p_community::text || ':' || coalesce(p_pin, ''), 'UTF8')), 'hex');
$$;
REVOKE ALL ON FUNCTION public.tv_remote_pin_hash(uuid, text) FROM PUBLIC, anon, authenticated;

-- The screen asks with its code; true: the menu opens (no code set, or the right one).
CREATE OR REPLACE FUNCTION public.tv_remote_unlock(p_device_id uuid, p_secret text, p_pin text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_community uuid := public.tv_community(p_device_id, p_secret);
  v_row public.tv_remote_pins;
BEGIN
  IF v_community IS NULL THEN
    RETURN false;
  END IF;
  SELECT * INTO v_row FROM public.tv_remote_pins WHERE community_id = v_community;
  IF NOT FOUND THEN
    RETURN true;
  END IF;
  IF v_row.locked_until IS NOT NULL AND v_row.locked_until > now() THEN
    RETURN false;
  END IF;
  IF v_row.pin_hash = public.tv_remote_pin_hash(v_community, p_pin) THEN
    UPDATE public.tv_remote_pins SET failures = 0, locked_until = NULL WHERE community_id = v_community;
    RETURN true;
  END IF;
  UPDATE public.tv_remote_pins
  SET failures = failures + 1,
      locked_until = CASE WHEN failures + 1 >= 10 THEN now() + interval '15 minutes' ELSE locked_until END
  WHERE community_id = v_community;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.tv_remote_unlock(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tv_remote_unlock(uuid, text, text) TO anon, authenticated;

-- The kit chosen on the remote, for every screen of the synagogue: the parts of the board's
-- settings the screen worked out (its designs and occasions, or the look of the board), merged in.
CREATE OR REPLACE FUNCTION public.tv_remote_wear(p_device_id uuid, p_secret text, p_pin text, p_changes jsonb)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_community uuid := public.tv_community(p_device_id, p_secret);
  v_at timestamptz;
BEGIN
  IF v_community IS NULL THEN
    RAISE EXCEPTION 'unknown screen' USING ERRCODE = '28000';
  END IF;
  IF NOT public.tv_remote_unlock(p_device_id, p_secret, p_pin) THEN
    RAISE EXCEPTION 'wrong code' USING ERRCODE = '28000';
  END IF;
  IF jsonb_typeof(p_changes) <> 'object' OR pg_column_size(p_changes) > 3000000 THEN
    RAISE EXCEPTION 'bad changes' USING ERRCODE = '22023';
  END IF;
  -- Never who the screen is, or which synagogue: only how the board looks and what it shows.
  IF p_changes ?| array['perDevice', 'community_id'] THEN
    RAISE EXCEPTION 'bad changes' USING ERRCODE = '22023';
  END IF;
  UPDATE public.tv_config
  SET config = config || p_changes, updated_at = now()
  WHERE community_id = v_community
  RETURNING updated_at INTO v_at;
  IF v_at IS NULL THEN
    RAISE EXCEPTION 'no board' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_at;
END;
$$;
REVOKE ALL ON FUNCTION public.tv_remote_wear(uuid, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tv_remote_wear(uuid, text, text, jsonb) TO anon, authenticated;

-- The admin sets the code (four digits), or clears it (null: the menu opens without one).
CREATE OR REPLACE FUNCTION public.tv_set_remote_pin(p_community uuid, p_pin text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.is_admin_of(p_community) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  IF p_pin IS NULL OR p_pin = '' THEN
    DELETE FROM public.tv_remote_pins WHERE community_id = p_community;
    RETURN false;
  END IF;
  IF p_pin !~ '^[0-9]{4}$' THEN
    RAISE EXCEPTION 'four digits' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.tv_remote_pins (community_id, pin_hash, failures, locked_until, updated_at)
  VALUES (p_community, public.tv_remote_pin_hash(p_community, p_pin), 0, NULL, now())
  ON CONFLICT (community_id) DO UPDATE
    SET pin_hash = EXCLUDED.pin_hash, failures = 0, locked_until = NULL, updated_at = now();
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.tv_set_remote_pin(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tv_set_remote_pin(uuid, text) TO authenticated;

-- Whether a code is set, for the admin's panel.
CREATE OR REPLACE FUNCTION public.tv_remote_pin_set(p_community uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.is_admin_of(p_community) AND EXISTS (SELECT 1 FROM public.tv_remote_pins WHERE community_id = p_community);
$$;
REVOKE ALL ON FUNCTION public.tv_remote_pin_set(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tv_remote_pin_set(uuid) TO authenticated;
