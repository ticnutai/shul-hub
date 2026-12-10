-- חנוכה וראש חודש במסך אחד, בכל בתי הכנסת (10.12.2026, הגבאי של אפי קפיטל).
-- ברירת המחדל באפליקציה כבר "יחד" (occasions.ts); כאן בתי הכנסת ששמרו את המועדים שלהם עם "מסך לכל אחד":
-- חנוכה וראש חודש עוברים ל"יחד" (אפשר להחזיר בעורך המועדים). מסך תמונות שביקש מסך משלו נשאר נפרד.
-- וחנוכה שאין לו עיצוב משלו מקבל את החדר המצויר עם החנוכייה לפי היום (CHANUKAH_DESIGN), במסך שלו בלבד.
-- עיצוב שבית הכנסת כבר בחר לחנוכה (כמו באפי קפיטל) נשאר.
update public.tv_config
set config = jsonb_set(config, '{occasions}', (
  select jsonb_agg(
    case
      when o->>'id' = 'cal:chanukah' then
        o || '{"overlap":"together"}'::jsonb
          || case when coalesce(o->>'design', '') = '' then '{"design":"d_room_hanukkahlive","designOn":"screen"}'::jsonb else '{}'::jsonb end
      when o->>'id' = 'cal:rosh_chodesh' then o || '{"overlap":"together"}'::jsonb
      else o
    end
    order by n)
  from jsonb_array_elements(config->'occasions') with ordinality as t(o, n))), updated_at = now()
where jsonb_typeof(config->'occasions') = 'array' and jsonb_array_length(config->'occasions') > 0;
