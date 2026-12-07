-- אפי קפיטל: המידע בתוך המסגרות מתחלף כל חמש שניות - דף של זמני תפילות, שיעורים, זמני היום, הודעה,
-- ומסגרת שמחליפה תוכן - בכל העמודים ובכל הערכות. (לא הקצב של המסכים עצמם.) נקבע בעורך: תוכן ← "החלפת המידע בתוך המסגרות".
update public.tv_config
set config = jsonb_set(config, '{turnSeconds}', '5'::jsonb, true), updated_at = now()
where community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649';
