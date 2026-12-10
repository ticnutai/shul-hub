-- נתיב מאיר: בלי הלוגו של אפי קפיטל בפינת הלוח (החתימה). שאר החתימה - ב"ה, הרב והטלפון - נשארת כמו באפי קפיטל.
update public.tv_config
set config = jsonb_set(config, '{signature,logo}', 'null'::jsonb), updated_at = now()
where community_id = '95581032-ff2d-416d-9e36-68f857104999' and config ? 'signature';
