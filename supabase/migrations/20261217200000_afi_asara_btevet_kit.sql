-- אפי קפיטל: עשרה בטבת בערכה החדשה "ירושלים והמקדש" (roomDesigns.ts, d_room_asaratevet), לפי התמונה של המשתמש (17.12.2026).
--   1. השנה (20.12.2026): המסך החד-פעמי לובש אותה, וסיום הצום 16:53 כמו במודעה, במקום השעה המחושבת;
--   2. בכל שנה: הערכה הקבועה של המועד, עם שעות הצום המחושבות;
--   3. "מנחה ערבית צמוד" 16:20 בשורה משלה בלוח התפילות.
-- הלוח הכחול של עשרה בטבת נשאר שמור בין הערכות. אפשר להריץ שוב.
update public.tv_config t
set config = jsonb_set(t.config, '{occasions}', (
      select jsonb_agg(case c->>'id'
          when 'o_asara5787' then c || '{"design":"d_room_asaratevet","items":[{"id":"fastend","kind":"time","label":"סיום הצום","value":"16:53"}]}'::jsonb
          when 'cal:asara_btevet' then c || '{"design":"d_room_asaratevet"}'::jsonb
          else c end order by n)
      from jsonb_array_elements(t.config->'occasions') with ordinality x(c, n)
    )), updated_at = now()
where t.community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649';

update public.minyanim m set prayer = 'arvit'
from public.minyan_categories c
where m.category_id = c.id and c.community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649' and c.system_key = 'event:asara_btevet'
  and m.fixed_time = '16:20'::time;
