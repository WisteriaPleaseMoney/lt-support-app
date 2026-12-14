-- ============================================================
-- Storage 削除が実体を消せていない問題の修正（2026-12-14）
-- ------------------------------------------------------------
-- 背景:
--   migration-security-20261209.sql で一覧列挙防止のため
--   "slides public read" / "avatars public read"（SELECTポリシー）を
--   削除した。しかし Supabase Storage の削除処理は、削除前に
--   SELECT で対象オブジェクトを探すため、SELECTポリシーが無いと
--   対象が見つからず、エラーにもならずに何も消えない
--   （レスポンスは 200 で空配列）。
--   そのため、発表削除・退会・管理者によるファイル削除で
--   実ファイルが Storage に残り続けていた。
--
-- 対策:
--   公開一覧は復活させず、ログイン済みユーザーが「自分のフォルダ」
--   だけ、管理者が全件を SELECT できるポリシーを追加する。
--   公開URLでの閲覧（publicバケット）は従来どおり可能。
-- ============================================================

drop policy if exists "slides select own or admin" on storage.objects;
create policy "slides select own or admin" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'slides'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );

drop policy if exists "avatars select own or admin" on storage.objects;
create policy "avatars select own or admin" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'avatars'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );
