-- בית הכנסת "נתיב מאיר" נקרא מעכשיו "היכל מאיר" (18.12.2026, לבקשת המשתמש).
-- השם משתנה בכל מקום שהוא מוצג: שם הקהילה, שם בית הכנסת בהגדרות, ובלוח (הכותרת והטקסט בראש הלוח).
-- הכתובת (slug) לא משתנה, כדי שהטלוויזיה והקישורים הקיימים ימשיכו לעבוד.
update public.communities set name = 'היכל מאיר'
where id = '95581032-ff2d-416d-9e36-68f857104999' and name = 'נתיב מאיר';

update public.settings set name = replace(name, 'נתיב מאיר', 'היכל מאיר')
where community_id = '95581032-ff2d-416d-9e36-68f857104999' and name like '%נתיב מאיר%';

update public.tv_config set config = replace(config::text, 'נתיב מאיר', 'היכל מאיר')::jsonb, updated_at = now()
where community_id = '95581032-ff2d-416d-9e36-68f857104999' and config::text like '%נתיב מאיר%';
