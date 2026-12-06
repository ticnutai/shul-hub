-- סרטונים קצרים למסכים (למשל הדלקת הנרות), בעמוד התמונות של מועד:
-- מקום אחסון משלהם, ציבורי לקריאה כמו התמונות, עד 50 מגה לסרטון, רק סרטוני מחשב רגילים (mp4, webm)
-- שכל קופסת טלוויזיה יודעת לנגן. רק מנהלים מעלים, משנים ומוחקים - כמו בתמונות של בית הכנסת.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('community-video', 'community-video', true, 52428800, ARRAY['video/mp4', 'video/webm'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "community video public read" ON storage.objects;
CREATE POLICY "community video public read" ON storage.objects
  FOR SELECT USING (bucket_id = 'community-video');

DROP POLICY IF EXISTS "community video admin insert" ON storage.objects;
CREATE POLICY "community video admin insert" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (bucket_id = 'community-video' AND public.is_admin());

DROP POLICY IF EXISTS "community video admin update" ON storage.objects;
CREATE POLICY "community video admin update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'community-video' AND public.is_admin())
  WITH CHECK (bucket_id = 'community-video' AND public.is_admin());

DROP POLICY IF EXISTS "community video admin delete" ON storage.objects;
CREATE POLICY "community video admin delete" ON storage.objects
  FOR DELETE TO authenticated USING (bucket_id = 'community-video' AND public.is_admin());
