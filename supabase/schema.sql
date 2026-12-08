-- ============================================================
-- LT会サポート 用データベース定義（Supabase / PostgreSQL）
-- ============================================================
-- 使い方：
--   Supabase ダッシュボード > SQL Editor にこのファイルの内容を
--   丸ごと貼り付けて Run してください。
--
-- 注意（RLSポリシーについて）：
--   このアプリは「コミュニティ内で使う簡易ツール」という前提で、
--   anonキー（公開キー）での読み書きを許可するポリシーを設定しています。
--   つまり URL と anon キーを知っている人は誰でも読み書きできます。
--   機密性の高いデータは入れないでください。
--   本格的に使う場合は、Supabase Auth によるログイン必須化を検討してください。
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

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete
  on public.members, public.events, public.talks, public.attendances
  to anon, authenticated;

-- ---------- RLS（Row Level Security） ----------
-- コミュニティ用途の簡易設定：anon / authenticated 両方に全操作を許可します。
-- （上部の注意書きを必ず読んでください）

alter table public.members     enable row level security;
alter table public.events      enable row level security;
alter table public.talks       enable row level security;
alter table public.attendances enable row level security;

create policy "community access" on public.members
  for all to anon, authenticated using (true) with check (true);
create policy "community access" on public.events
  for all to anon, authenticated using (true) with check (true);
create policy "community access" on public.talks
  for all to anon, authenticated using (true) with check (true);
create policy "community access" on public.attendances
  for all to anon, authenticated using (true) with check (true);

-- ---------- Storage：slides バケット ----------
-- 方法A（このSQLで作成）：
insert into storage.buckets (id, name, public)
values ('slides', 'slides', true)
on conflict (id) do nothing;

-- 方法B（ダッシュボードから作成）：
--   Storage > New bucket > 名前「slides」> Public bucket を ON にして作成
--   でも同じです。どちらか一方でOKです。

-- Storage のポリシー（slides バケットへの読み書きを許可）
create policy "slides public read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'slides');
create policy "slides public insert" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'slides');
create policy "slides public update" on storage.objects
  for update to anon, authenticated
  using (bucket_id = 'slides') with check (bucket_id = 'slides');
create policy "slides public delete" on storage.objects
  for delete to anon, authenticated
  using (bucket_id = 'slides');
