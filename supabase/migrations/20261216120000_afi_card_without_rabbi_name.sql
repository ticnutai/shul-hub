-- אפי קפיטל בלבד: בשורה שבתחתית המסך בלי השם "הרב חיים אושרי", לבקשת המשתמש (16.12.2026).
-- נשארים "לכל נושא של יהדות", מספר הטלפון והקוד לסריקה. שם ריק - הלוח פשוט לא מציג את השורה של השם.
update public.tv_config
set config = jsonb_set(config, '{signature,name}', '""'::jsonb), updated_at = now()
where community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649' and config ? 'signature';
