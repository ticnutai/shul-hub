-- נתיב מאיר: העתק מדויק של אפי קפיטל, רק בשם אחר (10.12.2026, ביקש המשתמש: "הכל צריך לעבוד כמו המערכת של אפי קפיטל רק השם שונה").
-- מועתקים: ההגדרות (מיקום, זמנים, כתובת, טלפון, מראה), הלוח כולו (מסכים, עיצובים, מועדים, תמונות),
-- זמני התפילות וקטגוריותיהם, השיעורים וקטגוריותיהם, ורכיבי דף הבית. שם בית הכנסת: "בית הכנסת נתיב מאיר".
-- הלוגו של אפי קפיטל (שכתוב בו השם שלה) לא מועתק. הגדרות שמיוחדות למסכים של אפי קפיטל (perDevice) לא מועתקות.
-- נתיב מאיר נפתח היום וריק; אם יש בו משהו, הוא מוחלף. בטוח להריץ שוב.
DO $$
DECLARE
  afi uuid := 'c9a613bb-d253-4249-b91c-11dcc82fe649';
  nm  uuid := '95581032-ff2d-416d-9e36-68f857104999';
  nm_name text := 'בית הכנסת נתיב מאיר';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.communities WHERE id = nm AND name = 'נתיב מאיר') THEN
    RAISE EXCEPTION 'נתיב מאיר לא נמצא';
  END IF;

  -- ההגדרות
  UPDATE public.settings n SET
    name = nm_name, subtitle = a.subtitle, address = a.address, city = a.city, latitude = a.latitude, longitude = a.longitude,
    elevation = a.elevation, candle_offset_minutes = a.candle_offset_minutes, tzeit_offset_minutes = a.tzeit_offset_minutes,
    shabbat_end_minutes = a.shabbat_end_minutes, phone = a.phone, theme = a.theme, home_header_variant = a.home_header_variant,
    home_hero = a.home_hero, minyan_days = a.minyan_days, minyan_layout = a.minyan_layout, updated_at = now()
  FROM public.settings a
  WHERE a.community_id = afi AND n.community_id = nm;

  -- הלוח
  UPDATE public.tv_config n SET
    config = jsonb_set(jsonb_set(jsonb_set(a.config, '{logos}', '[]'::jsonb), '{perDevice}', '{}'::jsonb),
                       '{texts,header.title}', to_jsonb(nm_name)),
    updated_at = now()
  FROM public.tv_config a
  WHERE a.community_id = afi AND n.community_id = nm;

  -- מה שכבר היה בנתיב מאיר (נפתח היום): מוחלף
  DELETE FROM public.minyan_overrides WHERE community_id = nm;
  DELETE FROM public.minyanim WHERE community_id = nm;
  DELETE FROM public.minyan_categories WHERE community_id = nm;
  DELETE FROM public.shiurim WHERE community_id = nm;
  DELETE FROM public.shiur_categories WHERE community_id = nm;
  DELETE FROM public.home_widgets WHERE community_id = nm;

  CREATE TEMP TABLE mc_map ON COMMIT DROP AS SELECT id AS old_id, gen_random_uuid() AS new_id FROM public.minyan_categories WHERE community_id = afi;
  CREATE TEMP TABLE sc_map ON COMMIT DROP AS SELECT id AS old_id, gen_random_uuid() AS new_id FROM public.shiur_categories WHERE community_id = afi;

  INSERT INTO public.minyan_categories (id, community_id, name, system_key, sort_order, active, visible_from, visible_until, display_mode, subcategories)
  SELECT m.new_id, nm, c.name, c.system_key, c.sort_order, c.active, c.visible_from, c.visible_until, c.display_mode, c.subcategories
  FROM public.minyan_categories c JOIN mc_map m ON m.old_id = c.id;

  INSERT INTO public.minyanim (community_id, category_id, prayer, label, day_type, time_mode, fixed_time, relative_to, offset_minutes, room, note,
                               sort_order, active, active_from, active_until, notification_enabled, reminder_minutes)
  SELECT nm, m.new_id, x.prayer, x.label, x.day_type, x.time_mode, x.fixed_time, x.relative_to, x.offset_minutes, x.room, x.note,
         x.sort_order, x.active, x.active_from, x.active_until, x.notification_enabled, x.reminder_minutes
  FROM public.minyanim x LEFT JOIN mc_map m ON m.old_id = x.category_id
  WHERE x.community_id = afi;

  INSERT INTO public.shiur_categories (id, community_id, name, description, sort_order, active)
  SELECT m.new_id, nm, c.name, c.description, c.sort_order, c.active
  FROM public.shiur_categories c JOIN sc_map m ON m.old_id = c.id;

  INSERT INTO public.shiurim (community_id, category_id, title, teacher, day_of_week, time_text, location, description, sort_order, active,
                              notification_enabled, reminder_minutes, schedule_type)
  SELECT nm, m.new_id, s.title, s.teacher, s.day_of_week, s.time_text, s.location, s.description, s.sort_order, s.active,
         s.notification_enabled, s.reminder_minutes, s.schedule_type
  FROM public.shiurim s LEFT JOIN sc_map m ON m.old_id = s.category_id
  WHERE s.community_id = afi;

  INSERT INTO public.home_widgets (community_id, key, kind, label, layout_width, sort_order, visible)
  SELECT nm, w.key, w.kind, w.label, w.layout_width, w.sort_order, w.visible
  FROM public.home_widgets w WHERE w.community_id = afi;
END;
$$;
