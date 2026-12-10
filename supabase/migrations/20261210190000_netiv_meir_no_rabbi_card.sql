-- נתיב מאיר בלבד: בלי השורה התחתונה "לכל נושא של יהדות" (הרב, הטלפון והקוד), לבקשת המשתמש (10.12.2026).
-- ה"בס״ד" שבפינה נשאר. באפי קפיטל לא משתנה דבר.
update public.tv_config
set config = jsonb_set(config, '{signature,card}', 'false'::jsonb), updated_at = now()
where community_id = '95581032-ff2d-416d-9e36-68f857104999' and config ? 'signature';
