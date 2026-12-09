-- פקודות לקופסה עצמה, מכל מקום (9.12.2026).
--
-- כפתור בשלט העלה אפליקציית סרטונים מעל הלוח באפי קפיטל, והקופסה נכנסה למצב שינה: מחוץ לבניין לא
-- הייתה שום דרך אליה. הפקודות הרגילות של הלוח (tv_commands: רענון, צילום, החלפת עיצוב) מגיעות לדף
-- של הלוח, ודף שמוסתר או מושהה לא שומע אותן - וגם כשהוא שומע, דף אינו יכול להעיר קופסה, לכבות
-- אפליקציה אחרת או להפעיל את הקופסה מחדש.
--
-- כאן פקודות של המערכת של הקופסה (מה שנעשה עד היום רק בחיבור ישיר מתוך אותה רשת), שהאפליקציה
-- מריצה בעצמה. זו שליטה מלאה בקופסה, ולכן היא סגורה יותר מכל דבר אחר בלוח:
--   * רק מנהל הפלטפורמה (is_platform_admin) כותב פקודה וקורא את התשובה - לא גבאי של בית כנסת.
--   * הטבלה סגורה לכולם; הקופסה מקבלת את הפקודות שלה בלבד, אחרי שהזדהתה בסוד שלה (tv_box_next).
--   * פקודה שלא נלקחה תוך עשר דקות מתבטלת - פקודה ישנה לא רצה פתאום מחר.
--   * הכול נרשם: מי שלח, מתי, ומה חזר.
--   * וקופסה מריצה פקודות רק אחרי שהופעלה בה היכולת, פעם אחת, בחיבור ישיר (האפליקציה, BoxShell).

CREATE TABLE IF NOT EXISTS public.tv_box_commands (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  device_id   uuid NOT NULL REFERENCES public.tv_devices(id) ON DELETE CASCADE,
  command     text NOT NULL CHECK (length(command) BETWEEN 1 AND 4000),
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed', 'expired')),
  exit_code   integer,
  output      text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  expires_at  timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  started_at  timestamptz,
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS tv_box_commands_device_idx ON public.tv_box_commands (device_id, status, id);

ALTER TABLE public.tv_box_commands ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tv_box_commands FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.tv_box_commands TO authenticated;
GRANT ALL ON public.tv_box_commands TO service_role;

DROP POLICY IF EXISTS "tv box commands platform admin read" ON public.tv_box_commands;
CREATE POLICY "tv box commands platform admin read" ON public.tv_box_commands FOR SELECT TO authenticated
  USING (public.is_platform_admin());
DROP POLICY IF EXISTS "tv box commands platform admin insert" ON public.tv_box_commands;
CREATE POLICY "tv box commands platform admin insert" ON public.tv_box_commands FOR INSERT TO authenticated
  WITH CHECK (public.is_platform_admin() AND status = 'pending' AND output IS NULL AND exit_code IS NULL);

-- הקופסה: הפקודות שמחכות לה. מסומנות "רצה" ברגע שנלקחו, כך שפקודה לא רצה פעמיים.
CREATE OR REPLACE FUNCTION public.tv_box_next(p_device_id uuid, p_secret text)
RETURNS TABLE (id bigint, command text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d public.tv_devices;
BEGIN
  d := public.tv_authenticate(p_device_id, p_secret);
  UPDATE public.tv_box_commands c SET status = 'expired', finished_at = now()
   WHERE c.device_id = d.id AND c.status = 'pending' AND c.expires_at < now();
  -- פקודה שנלקחה ולא חזרה ממנה תשובה (הקופסה כבתה באמצע): לא נשארת "רצה" לעולם.
  UPDATE public.tv_box_commands c SET status = 'failed', finished_at = now(), output = coalesce(c.output, 'לא חזרה תשובה מהקופסה')
   WHERE c.device_id = d.id AND c.status = 'running' AND c.started_at < now() - interval '15 minutes';
  RETURN QUERY
    UPDATE public.tv_box_commands c SET status = 'running', started_at = now()
     WHERE c.id IN (
       SELECT x.id FROM public.tv_box_commands x
        WHERE x.device_id = d.id AND x.status = 'pending'
        ORDER BY x.id LIMIT 5 FOR UPDATE SKIP LOCKED)
    RETURNING c.id, c.command;
END;
$$;

-- הקופסה: התשובה של פקודה שלה.
CREATE OR REPLACE FUNCTION public.tv_box_result(p_device_id uuid, p_secret text, p_id bigint, p_exit integer, p_output text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d public.tv_devices;
BEGIN
  d := public.tv_authenticate(p_device_id, p_secret);
  UPDATE public.tv_box_commands c
     SET status = CASE WHEN coalesce(p_exit, 1) = 0 THEN 'done' ELSE 'failed' END,
         exit_code = p_exit, output = left(coalesce(p_output, ''), 60000), finished_at = now()
   WHERE c.id = p_id AND c.device_id = d.id AND c.status = 'running';
END;
$$;

REVOKE ALL ON FUNCTION public.tv_box_next(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.tv_box_result(uuid, text, bigint, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tv_box_next(uuid, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tv_box_result(uuid, text, bigint, integer, text) TO anon, authenticated;

-- הטבלה לא גדלה לעולם: חודש של רישום.
CREATE OR REPLACE FUNCTION public.tv_box_commands_prune()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM public.tv_box_commands WHERE created_at < now() - interval '30 days';
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS tv_box_commands_prune ON public.tv_box_commands;
CREATE TRIGGER tv_box_commands_prune AFTER INSERT ON public.tv_box_commands
  FOR EACH STATEMENT EXECUTE FUNCTION public.tv_box_commands_prune();
