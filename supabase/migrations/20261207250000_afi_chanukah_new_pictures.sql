-- אפי קפיטל: שלוש תמונות חדשות מהדלקת נרות החנוכה בבית הכנסת, במסך התמונות של חנוכה ("חנוכה · תמונות").
update public.tv_config
set config = jsonb_set(config, '{occasions}', (
  select jsonb_agg(case when o->>'id' = 'o_chanukahpics' then
    o || jsonb_build_object(
      'pictures', (coalesce(o->'pictures', '[]'::jsonb) || to_jsonb(array['https://c--98edffe8-1f40-451c-8059-db50a3d69f83-prod.lovable.cloud/storage/v1/object/public/community-media/tv/feb59f2f-5696-467c-a743-5a0da83ef967.jpg','https://c--98edffe8-1f40-451c-8059-db50a3d69f83-prod.lovable.cloud/storage/v1/object/public/community-media/tv/09c743a9-d543-4aa8-a871-fb5ea7f3b1dc.jpg','https://c--98edffe8-1f40-451c-8059-db50a3d69f83-prod.lovable.cloud/storage/v1/object/public/community-media/tv/42d1b608-3553-4e3e-aac0-9657a451714b.jpg'])),
      'uploads', (coalesce(o->'uploads', '[]'::jsonb) || to_jsonb(array['https://c--98edffe8-1f40-451c-8059-db50a3d69f83-prod.lovable.cloud/storage/v1/object/public/community-media/tv/feb59f2f-5696-467c-a743-5a0da83ef967.jpg','https://c--98edffe8-1f40-451c-8059-db50a3d69f83-prod.lovable.cloud/storage/v1/object/public/community-media/tv/09c743a9-d543-4aa8-a871-fb5ea7f3b1dc.jpg','https://c--98edffe8-1f40-451c-8059-db50a3d69f83-prod.lovable.cloud/storage/v1/object/public/community-media/tv/42d1b608-3553-4e3e-aac0-9657a451714b.jpg'])))
  else o end order by i)
  from jsonb_array_elements(config->'occasions') with ordinality as t(o, i))), updated_at = now()
where community_id = 'c9a613bb-d253-4249-b91c-11dcc82fe649' and jsonb_typeof(config->'occasions') = 'array';
