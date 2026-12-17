-- נתיב מאיר: לוח זמני תפילות חורף תשפ"ז, לפי הדף ששלח המשתמש (17.12.2026).
--   1. מנחה וערבית בימי חול: לכל שבוע הזמנים שלו (השורה של הפרשה שבסופו), מוויגש ועד שבת חול המועד פסח;
--   2. צום עשרה בטבת (20.12.2026) ותענית אסתר (22.3.2027): הזמנים של היום, במקום ימות החול;
--   3. הדלקת נרות 36 דקות לפני השקיעה, הכי קרוב ללוח (את שעות השבת עצמן כותב הלוח כמו שהן, ראו 20261217240000).
-- אפשר להריץ שוב.
do $mig$
declare
  c uuid := '95581032-ff2d-416d-9e36-68f857104999';
  wk uuid; asara uuid; esther uuid;
begin
  select id into wk from public.minyan_categories where community_id = c and system_key = 'weekday';

  insert into public.minyanim (community_id, category_id, day_type, prayer, time_mode, fixed_time, label, note, sort_order, active, active_from, active_until)
  select c, wk, 'weekday', p.prayer, 'fixed', p.t::time, p.label, '', p.n, true, (v.sat::date - 6), (v.sat::date - 1)
  from (values
    ('2026-12-19','16:23','17:00'), ('2026-12-26','16:25','17:01'), ('2027-01-02','16:30','17:05'), ('2027-01-09','16:35','17:10'),
    ('2027-01-16','16:40','17:16'), ('2027-01-23','16:45','17:22'), ('2027-01-30','16:50','17:28'), ('2027-02-06','17:00','17:34'),
    ('2027-02-13','17:05','17:41'), ('2027-02-20','17:10','17:46'), ('2027-02-27','17:15','17:52'), ('2027-03-06','17:20','17:57'),
    ('2027-03-13','17:30','18:03'), ('2027-03-20','17:35','18:08'), ('2027-03-27','17:40','18:13'), ('2027-04-03','18:45','19:17'),
    ('2027-04-10','18:50','19:22'), ('2027-04-17','18:55','19:27'), ('2027-04-24','19:00','19:33')
  ) as v(sat, mincha, arvit)
  cross join lateral (values ('mincha', v.mincha, 'מנחה', 15), ('arvit', v.arvit, 'ערבית', 18)) as p(prayer, t, label, n)
  where not exists (
    select 1 from public.minyanim m where m.community_id = c and m.prayer = p.prayer and m.label = p.label and m.active_from = (v.sat::date - 6)
  );

  -- The two fasts: their own times that day, in place of the weekday's.
  select id into asara from public.minyan_categories where community_id = c and system_key = 'event:asara_btevet';
  if asara is null then
    insert into public.minyan_categories (community_id, name, system_key, active, display_mode, sort_order, visible_from, visible_until)
    values (c, 'צום עשרה בטבת', 'event:asara_btevet', true, 'tabs', 505, '2026-12-20', '2026-12-20') returning id into asara;
  end if;
  select id into esther from public.minyan_categories where community_id = c and system_key = 'event:taanit_esther';
  if esther is null then
    insert into public.minyan_categories (community_id, name, system_key, active, display_mode, sort_order, visible_from, visible_until)
    values (c, 'תענית אסתר', 'event:taanit_esther', true, 'tabs', 506, '2027-03-22', '2027-03-22') returning id into esther;
  end if;
  insert into public.minyanim (community_id, category_id, day_type, prayer, time_mode, fixed_time, label, note, sort_order, active)
  select c, v.cat, 'custom', v.prayer, 'fixed', v.t::time, v.label, '', v.n, true
  from (values
    (asara, 'shacharit', '06:45', 'שחרית', 10), (asara, 'mincha', '16:15', 'מנחה', 20), (asara, 'arvit', '16:57', 'ערבית', 30),
    (esther, 'shacharit', '06:45', 'שחרית', 10), (esther, 'mincha', '17:28', 'מנחה', 20)
  ) as v(cat, prayer, t, label, n)
  where not exists (select 1 from public.minyanim m where m.category_id = v.cat and m.prayer = v.prayer);

  update public.settings set candle_offset_minutes = 36 where community_id = c;

  -- Erev Shabbat's mincha (20 minutes after candle lighting) and Shabbat's mincha ketana (at candle-lighting time), each week from the
  -- timetable's own candle lighting: worked out from the zmanim they came a minute off. After the timetable, worked out again.
  update public.minyanim set active_from = '2027-04-25'
  where community_id = c and time_mode = 'relative' and relative_to = 'candle' and active_from is null;
  insert into public.minyanim (community_id, category_id, day_type, prayer, time_mode, fixed_time, label, note, sort_order, active, active_from, active_until)
  select c, x.cat, x.day_type, 'mincha', 'fixed', x.t, x.label, '', x.n, true, x.d, x.d
  from (values
    ('2026-12-19','16:03'), ('2026-12-26','16:06'), ('2027-01-02','16:11'), ('2027-01-09','16:16'), ('2027-01-16','16:22'),
    ('2027-01-23','16:28'), ('2027-01-30','16:35'), ('2027-02-06','16:41'), ('2027-02-13','16:47'), ('2027-02-20','16:53'),
    ('2027-02-27','16:58'), ('2027-03-06','17:04'), ('2027-03-13','17:09'), ('2027-03-20','17:14'), ('2027-03-27','18:18'),
    ('2027-04-03','18:26'), ('2027-04-10','18:28'), ('2027-04-17','18:33'), ('2027-04-24','18:38')
  ) as v(sat, candle)
  cross join lateral (values
    ((select id from public.minyan_categories where community_id = c and system_key = 'friday'), 'friday', v.candle::time + interval '20 minutes', 'מנחה ערב שבת קודש', 20, v.sat::date - 1),
    ((select id from public.minyan_categories where community_id = c and system_key = 'shabbat'), 'shabbat', v.candle::time, 'מנחה קטנה', 30, v.sat::date)
  ) as x(cat, day_type, t, label, n, d)
  where not exists (select 1 from public.minyanim m where m.community_id = c and m.label = x.label and m.active_from = x.d and m.time_mode = 'fixed');

  -- Its name without brackets: "(6:40" stood at the start of the line, the numbers pulling the bracket over.
  update public.minyanim set label = 'שחרית · ר״ח 6:40' where community_id = c and label = 'שחרית (ר״ח 6:40)';
end $mig$;
