-- אפי קפיטל: שבת ויגש (18-19.12.2026) בערכה החדשה "ירושלים תחת השמיים" (roomDesigns.ts, d_room_shabbatsky), לבקשת המשתמש.
-- חד-פעמי: מועד לתאריך של השבת הזו, העתק של מועד "שבת" הקבוע, לפניו ברשימה. משבת הבאה חוזר מסך השבת הרגיל. אפשר להריץ שוב.
update public.tv_config t
set config = jsonb_set(t.config, '{occasions}', (
      select jsonb_build_array(s.o || '{"id":"o_shabbat181226","name":"שבת ויגש תשפ״ז","when":{"type":"date","date":"2026-12-19"},"window":"holy","display":"hold","overlap":"only","design":"d_room_shabbatsky","designOn":"screen","enabled":true}'::jsonb)
      from jsonb_array_elements(t.config->'occasions') s(o) where s.o->>'id' = 'shabbat'
    ) || (
      select jsonb_agg(c order by n) from jsonb_array_elements(t.config->'occasions') with ordinality x(c, n) where c->>'id' <> 'o_shabbat181226'
    )), updated_at = now()
where t.community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649';
