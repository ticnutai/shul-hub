-- בית הכנסת אפי קפיטל, חנוכה תשפ"ז: ערבית 17:30 וערבית 22:30 לא מתקיימות בחנוכה - ולא מופיעות בכלל
-- (בלי "בוטל" ובלי קו עליהן, כבקשת המשתמש). במקום ביטול לכל יום (20261206120000):
--   1. הביטולים נמחקים;
--   2. כל אחת משתי הערביות מתקיימת עד 5.12.2026 (ערב חנוכה);
--   3. ועותק שלה מתקיים מ-13.12.2026 (אחרי חנוכה) - והן חוזרות לבד.
-- אפשר להריץ שוב.
delete from public.minyan_overrides
where community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649'
  and note = 'לא מתקיים בחנוכה';

insert into public.minyanim
select (jsonb_populate_record(
  null::public.minyanim,
  to_jsonb(m) || jsonb_build_object('id', gen_random_uuid(), 'active_from', '2026-12-13', 'active_until', null)
)).*
from public.minyanim m
where m.community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649'
  and m.id::text like any (array['c5f188c9%', '23457a18%'])
  and not exists (
    select 1 from public.minyanim x
    where x.community_id = m.community_id and x.label = m.label and x.active_from = '2026-12-13'
  );

update public.minyanim
set active_until = '2026-12-05'
where community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649'
  and id::text like any (array['c5f188c9%', '23457a18%']);
