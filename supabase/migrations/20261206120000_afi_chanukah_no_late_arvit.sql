-- בית הכנסת אפי קפיטל, חנוכה תשפ"ז (לפי מודעת זמני התפילות לחנוכה):
-- "לא יתקיימו מנייני ערבית של השעות 17:30 · 18:00 · 22:30" - ערבית בשקיעה בלבד.
-- ערבית 17:30 וערבית 22:30 מסומנים "לא מתקיים בחנוכה" בכל ימי החול של החג (מניין של 18:00 לא רשום).
-- מנחה 10 דקות לפני השקיעה וערבית בשקיעה כבר רשומים. אפשר להריץ שוב.
insert into public.minyan_overrides (community_id, minyan_id, on_date, cancelled, note)
select 'c9a613bb-d253-4249-b91c-11dcc82fe649', m.id, d::date, true, 'לא מתקיים בחנוכה'
from public.minyanim m
cross join generate_series(date '2026-12-06', date '2026-12-10', interval '1 day') as d
where m.community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649'
  and m.id::text like any (array['c5f188c9%', '23457a18%'])
  and not exists (
    select 1 from public.minyan_overrides o where o.minyan_id = m.id and o.on_date = d::date
  );
