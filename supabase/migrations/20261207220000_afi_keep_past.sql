-- אפי קפיטל: מתג אחד לכל הלוח - תפילה, שיעור או זמן ששעתם עברה נשארים באותו צבע כמו שאר השורות,
-- בכל העמודים ובכל הערכות, גם בערכה שתיבחר בעתיד. אפשר לכבות אותו בעורך: תוכן ← "תפילה שכבר עברה".
update public.tv_config
set config = jsonb_set(config, '{keepPast}', 'true'::jsonb, true), updated_at = now()
where community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649';
