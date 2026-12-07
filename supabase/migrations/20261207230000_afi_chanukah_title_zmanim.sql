-- אפי קפיטל, ערכת החנוכה "חנוכייה לפי היום": שם בית הכנסת עולה מעט לאמצע הסרט (נגע בקו התחתון שלו ונראה חתוך),
-- ובזמני היום חמש שורות במקום ארבע - בכתב מעט קטן יותר, מעל הלהבות.
update public.tv_config
set config = jsonb_set(config, '{designs}', (
  select jsonb_agg(
    case when d->'values'->'elements' @> '[{"id":"room_hanukkahlive_title"}]' then
      jsonb_set(d, '{values,elements}', (
        select jsonb_agg(
          case e->>'id'
            when 'room_hanukkahlive_title' then e || '{"y":8.1}'::jsonb
            when 'room_hanukkahlive_zmanim_content' then e || '{"height":16.5,"rowsPerPage":5,"fontSize":2.45}'::jsonb
            when 'room_hanukkahlive_zmanim_fill' then e || '{"height":24.5}'::jsonb
            when 'room_hanukkahlive_zmanim_frame' then e || '{"height":24.5}'::jsonb
            else e end
          order by eo)
        from jsonb_array_elements(d->'values'->'elements') with ordinality as t(e, eo)))
    else d end
    order by o)
  from jsonb_array_elements(config->'designs') with ordinality as s(d, o))), updated_at = now()
where community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649' and jsonb_typeof(config->'designs') = 'array';
