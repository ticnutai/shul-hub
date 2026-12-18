-- נתיב מאיר (18.12.2026, לבקשת המשתמש): במרכז הלוח פרשת השבוע במקום "שבת שלום", ודף יומי במקום "ברוכים הבאים".
-- רק שני החלקים האלה משתנים, ורק אם עדיין כתוב בהם הטקסט הקבוע. הטקסט נשמר בהם, כדי שאפשר יהיה להחזיר אותו מהעורך.
update public.tv_config
set config = jsonb_set(config, '{elements}', (
  select jsonb_agg(case
      when e->>'id' = 'premium_luminous-ivory_text_9' and e->>'text' = 'שבת שלום' and coalesce(e->>'binding', '') = '' then $el${"x":33,"y":38,"id":"premium_luminous-ivory_text_9","fill":"transparent","kind":"text","name":"פרשת השבוע","text":"שבת שלום","color":"#3e2809","group":null,"image":"","width":35,"height":12,"hidden":false,"locked":false,"opacity":1,"fontSize":7.2,"rotation":0,"binding":"parasha"}$el$::jsonb
      when e->>'id' = 'premium_luminous-ivory_text_10' and e->>'text' = 'ברוכים הבאים' and coalesce(e->>'binding', '') = '' then $el${"x":40,"y":55,"id":"premium_luminous-ivory_text_10","fill":"transparent","kind":"text","name":"דף יומי","text":"ברוכים הבאים","color":"#3e2809","group":null,"image":"","width":24,"height":8,"hidden":false,"locked":false,"opacity":1,"fontSize":4.8,"rotation":0,"binding":"dafYomi"}$el$::jsonb
      else e end order by ord)
  from jsonb_array_elements(config->'elements') with ordinality as t(e, ord))),
  updated_at = now()
where community_id = '95581032-ff2d-416d-9e36-68f857104999';
