-- אפי קפיטל (17.12.2026): בלוח הכחול זמני התפילות - כל תפילה בשורה אחת עם כל השעות שלה, בלי התחלפות, רחב ומרווח (לבקשת המשתמש).
-- הלוח עצמו והעותק השמור שלו ("כחול מפורט", d_ya90x7s5). אפשר להריץ שוב.
do $mig$
declare
  patch jsonb := '{"byPrayer":true,"x":71.3,"width":17.6,"y":43.4,"height":33.8,"fontSize":2.8}'::jsonb;
begin
  update public.tv_config t
  set config = jsonb_set(
        jsonb_set(t.config, '{elements}', (
          select jsonb_agg(case when e->>'id' = 'original_sapphire_15' then (e - 'rowsPerPage' - 'pageSeconds') || patch else e end order by n)
          from jsonb_array_elements(t.config->'elements') with ordinality x(e, n))),
        '{designs}', (
          select jsonb_agg(case when d->>'id' = 'd_ya90x7s5' then jsonb_set(d, '{values,elements}', (
              select jsonb_agg(case when e->>'id' = 'original_sapphire_15' then (e - 'rowsPerPage' - 'pageSeconds') || patch else e end order by m)
              from jsonb_array_elements(d->'values'->'elements') with ordinality y(e, m))) else d end order by n)
          from jsonb_array_elements(t.config->'designs') with ordinality x(d, n))),
      updated_at = now()
  where t.community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649';
end $mig$;
