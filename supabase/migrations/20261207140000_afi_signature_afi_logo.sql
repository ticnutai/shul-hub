-- אפי קפיטל: בפינה הימנית העליונה, מתחת לבס"ד - הלוגו של אפי קפיטל (אותיות זהב) במקום הלוגו של קרובים.
update public.tv_config
set config = jsonb_set(config, '{signature,logo}', '"/new-shul-assets/afi-capital-logo-gold.png"'::jsonb), updated_at = now()
where community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649' and config ? 'signature';
