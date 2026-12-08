-- ============================================================
-- LT会サポート 移行用SQL：認証式への切り替え
-- ------------------------------------------------------------
-- 既存環境に対して Supabase ダッシュボード > SQL Editor で
-- このファイルの内容を丸ごと実行してください。
--
-- 変更内容：
--   anon（未ログイン）        … 読み取り（select）のみ許可
--   authenticated（ログイン済）… 全操作を許可
--   Storage（slides）         … 読み取りは公開、書き込みは authenticated のみ
--
-- 事前に Authentication > Users から管理者ユーザーを作成し、
-- Authentication の設定で新規サインアップを無効化してください。
-- ============================================================

-- ---------- 既存の「全許可」ポリシーを撤去 ----------
drop policy if exists "community access" on public.members;
drop policy if exists "community access" on public.events;
drop policy if exists "community access" on public.talks;
drop policy if exists "community access" on public.attendances;

-- ---------- テーブル権限の見直し ----------
-- anon から書き込み権限を取り上げる（RLS と二重の防御）
revoke insert, update, delete on public.members, public.events, public.talks, public.attendances from anon;
grant select, insert, update, delete on public.members, public.events, public.talks, public.attendances to authenticated;

-- ---------- 新ポリシー：anon は select のみ ----------
create policy "public read" on public.members
  for select to anon using (true);
create policy "public read" on public.events
  for select to anon using (true);
create policy "public read" on public.talks
  for select to anon using (true);
create policy "public read" on public.attendances
  for select to anon using (true);

-- ---------- 新ポリシー：authenticated は全操作 ----------
create policy "admin all" on public.members
  for all to authenticated using (true) with check (true);
create policy "admin all" on public.events
  for all to authenticated using (true) with check (true);
create policy "admin all" on public.talks
  for all to authenticated using (true) with check (true);
create policy "admin all" on public.attendances
  for all to authenticated using (true) with check (true);

-- ---------- Storage：書き込みは authenticated のみ ----------
drop policy if exists "slides public insert" on storage.objects;
drop policy if exists "slides public update" on storage.objects;
drop policy if exists "slides public delete" on storage.objects;
-- "slides public read" は残す（参加者用ページからの閲覧に必要）

create policy "slides admin insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'slides');
create policy "slides admin update" on storage.objects
  for update to authenticated
  using (bucket_id = 'slides') with check (bucket_id = 'slides');
create policy "slides admin delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'slides');
