-- אפי קפיטל: כרטיס הרב בפס קבוע בתחתית כל עמוד - העמוד מעליו מתקצר מעט, המסגרות עולות וקטנות מעט,
-- והפס לא מסתיר דבר. עמוד שיש בו מקום משלו לכרטיס ("כחול מפורט") נשאר כמו שהוא.
update public.tv_config
set config = jsonb_set(config, '{signature,cardPlace}', '"strip"'::jsonb), updated_at = now()
where community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649' and config ? 'signature';
