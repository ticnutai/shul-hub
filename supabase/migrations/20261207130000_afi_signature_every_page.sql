-- אפי קפיטל: בכל עמוד של הלוח - בס"ד למעלה, הלוגו של קרובים מימין מתחתיו, ולמטה משמאל כרטיס
-- "לכל נושא של יהדות · הרב חיים אושרי · 054-647-3461" עם קוד לסריקה שמחייג אליו.
update public.tv_config
set config = jsonb_set(config, '{signature}', '{"enabled":true,"bsd":true,"logo":"/karovim-logo-v2.png","card":true,"topic":"לכל נושא של יהדות","name":"הרב חיים אושרי","phone":"054-647-3461","cardPlace":"left"}'::jsonb), updated_at = now()
where community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649';
