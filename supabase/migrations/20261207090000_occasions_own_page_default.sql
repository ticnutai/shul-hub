-- מועד מציג רק את המסך שלו, כברירת מחדל (7.12.2026): בחנוכה רק חנוכה, עם זמני התפילות והתוספות; בשבת כל השבת.
-- כל מועד שנשמר "מתחלף עם הלוח" עובר ל"רק מסך המועד". "בלי מסך משלו" נשאר כמו שהוא.
-- את העמודים שיתחלפו עם מועד אפשר לבחור בעורך, בלשונית "מועדים".
-- להריץ רק אחרי שהקוד ששומר את תפילות היום במסך מועד כזה פורסם (useBoardData, 582a635). אפשר להריץ שוב.
update public.tv_config c
set config = jsonb_set(
  c.config,
  '{occasions}',
  (
    select jsonb_agg(
      case when o->>'display' = 'turns' then (o - 'alongside') || '{"display":"hold"}'::jsonb else o end
      order by ord
    )
    from jsonb_array_elements(c.config->'occasions') with ordinality as t(o, ord)
  )
)
where jsonb_typeof(c.config->'occasions') = 'array'
  and jsonb_array_length(c.config->'occasions') > 0
  and exists (select 1 from jsonb_array_elements(c.config->'occasions') o where o->>'display' = 'turns');
