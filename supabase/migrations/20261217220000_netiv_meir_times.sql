-- נתיב מאיר: זמני התפילות והשיעורים שלו, לפי ההודעה של המשתמש (17.12.2026). עד היום היו כאן הזמנים של אפי קפיטל, שהועתקו איתו.
-- הזמנים שהועתקו מכובים (לא נמחקים). אפשר להריץ שוב: אחרי הריצה הראשונה לא משתנה כלום.
do $mig$
declare
  c uuid := '95581032-ff2d-416d-9e36-68f857104999';
  wk uuid; fr uuid; sh uuid;
begin
  select id into wk from public.minyan_categories where community_id = c and system_key = 'weekday';
  select id into fr from public.minyan_categories where community_id = c and system_key = 'friday';
  select id into sh from public.minyan_categories where community_id = c and system_key = 'shabbat';
  if sh is null then
    insert into public.minyan_categories (community_id, name, system_key, active, display_mode, sort_order, subcategories)
    values (c, 'שבת', 'shabbat', true, 'list', 30, '[{"id":"shacharit","label":"שחרית"},{"id":"mincha","label":"מנחה"}]'::jsonb)
    returning id into sh;
  end if;

  -- What was copied from אפי קפיטל, off.
  -- (only before its own are written: run again, it changes nothing)
  if not exists (select 1 from public.minyanim m where m.community_id = c and m.label = 'ערבית (לומדי הדף)') then
    update public.minyanim set active = false where community_id = c;
    update public.shiurim set active = false where community_id = c;
  end if;

  insert into public.minyanim (community_id, category_id, day_type, prayer, time_mode, fixed_time, relative_to, offset_minutes, label, note, sort_order, active, active_from, active_until)
  select c, v.cat, v.day_type, v.prayer, v.mode, v.t::time, v.rel, v.off, v.label, '', v.n, true, v.af::date, v.au::date
  from (values
    -- Weekdays: shacharit 6:45 (Rosh Chodesh 6:40, in its name); maariv 18:45 for those who learn the daf, Sunday to Thursday.
    (wk, 'weekday', 'shacharit', 'fixed', '06:45', null::text, 0, 'שחרית (ר״ח 6:40)', 10, null::text, null::text),
    (wk, 'weekday', 'arvit', 'fixed', '18:45', null, 0, 'ערבית (לומדי הדף)', 20, null, null),
    -- Friday: shacharit as on weekdays; mincha of Erev Shabbat 20 minutes after candle lighting.
    (fr, 'friday', 'shacharit', 'fixed', '06:45', null, 0, 'שחרית (ר״ח 6:40)', 10, null, null),
    (fr, 'friday', 'mincha', 'relative', null, 'candle', 20, 'מנחה ערב שבת קודש', 20, null, null),
    -- Shabbat: shacharit 8:00; mincha gedola 12:30 in winter, 13:30 in summer; mincha ketana at candle-lighting time.
    (sh, 'shabbat', 'shacharit', 'fixed', '08:00', null, 0, 'שחרית שבת קודש', 10, null, null),
    (sh, 'shabbat', 'mincha', 'fixed', '12:30', null, 0, 'מנחה גדולה', 20, null, '2027-03-26'),
    (sh, 'shabbat', 'mincha', 'fixed', '13:30', null, 0, 'מנחה גדולה', 20, '2027-03-27', '2027-10-29'),
    (sh, 'shabbat', 'mincha', 'fixed', '12:30', null, 0, 'מנחה גדולה', 20, '2027-10-30', null),
    (sh, 'shabbat', 'mincha', 'relative', null, 'candle', 0, 'מנחה קטנה', 30, null, null)
  ) as v(cat, day_type, prayer, mode, t, rel, off, label, n, af, au)
  where not exists (select 1 from public.minyanim m where m.community_id = c and m.label = 'ערבית (לומדי הדף)');

  -- The daf yomi: the shiur at 19:00 Sunday to Thursday, and at 12:00 on Friday by Zoom.
  insert into public.shiurim (community_id, title, teacher, time_text, schedule_type, day_of_week, location, description, sort_order, active)
  select c, v.title, '', v.t, 'weekly', v.d, v.loc, '', v.n, true
  from (values
    ('השיעור על הדף היומי', '19:00', 0, '', 10), ('השיעור על הדף היומי', '19:00', 1, '', 10), ('השיעור על הדף היומי', '19:00', 2, '', 10),
    ('השיעור על הדף היומי', '19:00', 3, '', 10), ('השיעור על הדף היומי', '19:00', 4, '', 10),
    ('השיעור על הדף היומי · בזום', '12:00', 5, 'בזום', 10)
  ) as v(title, t, d, loc, n)
  where not exists (select 1 from public.shiurim s where s.community_id = c and s.title = 'השיעור על הדף היומי' and s.active);

  -- The first run marked its rows with a note and a description the site shows: clear them.
  update public.minyanim set note = '' where community_id = c and note = 'נתיב מאיר 17.12.2026';
  update public.shiurim set description = '' where community_id = c and description = 'נתיב מאיר 17.12.2026';
end $mig$;
