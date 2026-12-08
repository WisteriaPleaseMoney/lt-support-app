-- ============================================================
-- LT会サポート 用データベース定義（Supabase / PostgreSQL）
-- ============================================================
-- 使い方：
--   Supabase ダッシュボード > SQL Editor にこのファイルの内容を
--   丸ごと貼り付けて Run してください。
--
-- 注意（RLSポリシーについて）：
--   管理画面は Supabase Auth によるログイン必須です。
--   anon（未ログイン）は読み取りのみ、authenticated（ログイン済み
--   ユーザー）は全操作を許可します。参加者用ページ（index.html）は
--   anon の読み取りで動作します。
--   事前に Authentication > Users から管理者ユーザーを作成し、
--   新規サインアップを無効化してください。
-- ============================================================

-- ---------- テーブル ----------

-- メンバー（手動登録）
create table if not exists public.members (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  created_at timestamptz not null default now()
);

-- 開催回
create table if not exists public.events (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  event_date date not null,
  memo       text,
  created_at timestamptz not null default now()
);

-- 発表（ファイルは Storage の slides バケットに保存し、パスを保持）
create table if not exists public.talks (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references public.events(id) on delete cascade,
  member_id  uuid not null references public.members(id) on delete cascade,
  theme      text not null,
  file_path  text,  -- Storage内のパス（例: <event_id>/1700000000000_slide.pdf）
  file_name  text,  -- 表示用の元のファイル名
  created_at timestamptz not null default now()
);

-- 参加記録（開催回 × メンバー）
create table if not exists public.attendances (
  event_id   uuid not null references public.events(id) on delete cascade,
  member_id  uuid not null references public.members(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, member_id)
);

-- ---------- テーブルへの権限付与（Data APIから触るために必須） ----------
-- anon は select のみ、authenticated は全操作。

grant usage on schema public to anon, authenticated;
grant select
  on public.members, public.events, public.talks, public.attendances
  to anon;
grant select, insert, update, delete
  on public.members, public.events, public.talks, public.attendances
  to authenticated;

-- ---------- RLS（Row Level Security） ----------

alter table public.members     enable row level security;
alter table public.events      enable row level security;
alter table public.talks       enable row level security;
alter table public.attendances enable row level security;

-- anon（未ログイン）：読み取りのみ（参加者用ページ用）
create policy "public read" on public.members
  for select to anon using (true);
create policy "public read" on public.events
  for select to anon using (true);
create policy "public read" on public.talks
  for select to anon using (true);
create policy "public read" on public.attendances
  for select to anon using (true);

-- authenticated（ログイン済み管理者）：全操作
create policy "admin all" on public.members
  for all to authenticated using (true) with check (true);
create policy "admin all" on public.events
  for all to authenticated using (true) with check (true);
create policy "admin all" on public.talks
  for all to authenticated using (true) with check (true);
create policy "admin all" on public.attendances
  for all to authenticated using (true) with check (true);

-- ---------- Storage：slides バケット ----------
-- 方法A（このSQLで作成）：
insert into storage.buckets (id, name, public)
values ('slides', 'slides', true)
on conflict (id) do nothing;

-- 方法B（ダッシュボードから作成）：
--   Storage > New bucket > 名前「slides」> Public bucket を ON にして作成
--   でも同じです。どちらか一方でOKです。

-- Storage のポリシー（読み取りは公開、書き込みは authenticated のみ）
create policy "slides public read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'slides');
create policy "slides admin insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'slides');
create policy "slides admin update" on storage.objects
  for update to authenticated
  using (bucket_id = 'slides') with check (bucket_id = 'slides');
create policy "slides admin delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'slides');
