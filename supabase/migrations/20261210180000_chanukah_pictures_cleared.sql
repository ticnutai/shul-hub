-- מסך התמונות של חנוכה באפי קפיטל ובנתיב מאיר: התמונות עצמן נמחקות, המסך ומערכת התמונות נשארים
-- (ביקש המשתמש, 10.12.2026). אפשר להעלות תמונות חדשות בכל עת בטאב "תמונות".
update public.tv_config
set config = jsonb_set(config, '{occasions}', (
  select jsonb_agg(
    case when o->>'id' = 'o_chanukahpics' then o || '{"pictures":[],"uploads":[]}'::jsonb else o end
    order by n)
  from jsonb_array_elements(config->'occasions') with ordinality as t(o, n))), updated_at = now()
where community_id in ('c9a613bb-d253-4249-b91c-11dcc82fe649', '95581032-ff2d-416d-9e36-68f857104999')
  and jsonb_typeof(config->'occasions') = 'array';
