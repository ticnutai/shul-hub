-- אפי קפיטל: סדר ברשימת העיצובים ותזכורת בפס צר.
-- * העיצוב "כ" (שם ריק, לא בשימוש בשום מועד) נמחק מהרשימה.
-- * העותק של "שלוש קשתות עץ (שלי)" שלובש השבת נקרא עכשיו "שבת — שלוש קשתות עץ", כדי שלא יופיעו שניים באותו שם.
-- * שלב 2 של התזכורת (הספירה לאחור) מוצג בפס צר בתחתית הלוח, וקשת זמני התפילות נשארת במקומה.
-- הגרסה הקודמת נשמרת לבד בגרסאות הלוח (keep_tv_config_version), ואפשר לחזור אליה מהעורך.
update public.tv_config
set config = jsonb_set(
      jsonb_set(
        config,
        '{designs}',
        coalesce((
          select jsonb_agg(
                   case when d->>'id' = 'd_gbwkf289' then jsonb_set(d, '{name}', to_jsonb('שבת — שלוש קשתות עץ'::text)) else d end
                   order by ord)
          from jsonb_array_elements(config->'designs') with ordinality as t(d, ord)
          where d->>'id' <> 'd_ds6yecvb'
        ), '[]'::jsonb)
      ),
      '{alerts,panelPlace}',
      '"strip"'::jsonb
    ),
    updated_at = now()
where community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649';
