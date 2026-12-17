-- אפי קפיטל, זמני תפילות זמן חורף לפי המודעה (17.12.2026): נוסף המניין היחיד שהיה חסר - ערבית 18:00.
-- כל שאר הזמנים במודעה כבר רשומים. אפשר להריץ שוב בלי כפילות.
insert into public.minyanim (community_id, prayer, day_type, time_mode, fixed_time, label, sort_order, category_id, active)
select m.community_id, 'arvit', 'weekday', 'fixed', '18:00'::time, 'ערבית 18:00', 132, m.category_id, true
from public.minyanim m
where m.community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649'
  and m.prayer = 'arvit' and m.day_type = 'weekday' and m.time_mode = 'relative'
  and m.relative_to = 'sunset' and m.offset_minutes = 0 and m.active
  and not exists (
    select 1 from public.minyanim x
    where x.community_id = m.community_id and x.prayer = 'arvit' and x.day_type = 'weekday'
      and x.time_mode = 'fixed' and x.fixed_time = '18:00'::time
  )
limit 1;
