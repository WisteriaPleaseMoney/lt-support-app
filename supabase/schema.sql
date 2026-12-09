-- ============================================================
-- LT会サポート 用データベース定義（Supabase / PostgreSQL）
-- ============================================================
-- 使い方：
--   新規構築時のみ、Supabase ダッシュボード > SQL Editor に
--   このファイルの内容を丸ごと貼り付けて Run してください。
--   既存環境への適用は migration-*.sql を使ってください。
--
-- 設計：
--   参加者は「ログインID＋パスワード」でアカウント登録する
--   （アプリ側で ID を <ID>@id.ltsupport.local という内部用の
--   疑似メールアドレスに変換して Supabase Auth に渡す。
--   ログインIDは外部に公開されない）。
--   管理者は実メールアドレス＋パスワードでログインし、
--   profiles.is_admin = true のアカウントだけが管理操作できる。
--
-- RLS の方針：
--   anon（未ログイン）        … 全テーブルの読み取りのみ
--   authenticated（参加者）   … 自分のプロフィール／自分の発表／
--                               自分の参加記録だけ操作可能
--   管理者（is_admin = true） … 開催回の作成・編集・削除、
--                               他人の発表・参加記録の削除も可能
--
-- 事前に Authentication の設定で：
--   - 「Allow new users to sign up」を ON
--   - Email の「Confirm email」を OFF
--   にしてください。管理者アカウントは Authentication > Users から
--   作成し、このSQLの末尾で is_admin プロフィールを付けてください。
-- ============================================================

-- ---------- テーブル ----------

-- プロフィール（Supabase Auth のユーザーと1対1）
create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  discord_id   text,
  icon_path    text,
  is_admin     boolean not null default false,
  created_at   timestamptz not null default now()
);

-- 開催回
create table if not exists public.events (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  event_date timestamp not null,
  theme      text,
  body       text,
  created_at timestamptz not null default now()
);

-- 発表（ファイルは Storage の slides バケットに保存し、パスを保持）
create table if not exists public.talks (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references public.events(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  title      text not null,
  file_path  text,  -- Storage内のパス（例: <user_id>/<event_id>/1700000000000_slide.pdf）
  file_name  text,  -- 表示用の元のファイル名
  created_at timestamptz not null default now()
);

-- 参加記録（開催回 × 参加者）
create table if not exists public.attendances (
  event_id   uuid not null references public.events(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, user_id)
);

-- ---------- テーブルへの権限付与（Data APIから触るために必須） ----------
grant usage on schema public to anon, authenticated;
grant select
  on public.profiles, public.events, public.talks, public.attendances
  to anon;
grant select, insert, update, delete
  on public.profiles, public.events, public.talks, public.attendances
  to authenticated;

-- ---------- 管理者判定 ----------
create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and is_admin
  );
$$;

-- is_admin の自己昇格を防ぐガード（管理者本人とSQL実行時のみ変更可）
create or replace function public.guard_is_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.is_admin is distinct from old.is_admin then
    if auth.uid() is not null and not public.is_admin() then
      raise exception 'is_admin cannot be changed by non-admin users';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_guard_is_admin on public.profiles;
create trigger profiles_guard_is_admin
  before update on public.profiles
  for each row execute function public.guard_is_admin();

-- ---------- RLS（Row Level Security） ----------

alter table public.profiles    enable row level security;
alter table public.events      enable row level security;
alter table public.talks       enable row level security;
alter table public.attendances enable row level security;

-- profiles
create policy "profiles public read" on public.profiles
  for select to anon, authenticated using (true);
create policy "profiles insert own" on public.profiles
  for insert to authenticated
  with check (id = auth.uid() and is_admin = false);
create policy "profiles update own" on public.profiles
  for update to authenticated
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());
create policy "profiles delete own" on public.profiles
  for delete to authenticated
  using (id = auth.uid() or public.is_admin());

-- talks
create policy "talks public read" on public.talks
  for select to anon, authenticated using (true);
create policy "talks insert own" on public.talks
  for insert to authenticated
  with check (user_id = auth.uid());
create policy "talks update own" on public.talks
  for update to authenticated
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());
create policy "talks delete own" on public.talks
  for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- attendances
create policy "attendances public read" on public.attendances
  for select to anon, authenticated using (true);
create policy "attendances insert own" on public.attendances
  for insert to authenticated
  with check (user_id = auth.uid() or public.is_admin());
create policy "attendances delete own" on public.attendances
  for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- events（書き込みは管理者のみ）
create policy "events public read" on public.events
  for select to anon, authenticated using (true);
create policy "events insert admin" on public.events
  for insert to authenticated
  with check (public.is_admin());
create policy "events update admin" on public.events
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());
create policy "events delete admin" on public.events
  for delete to authenticated
  using (public.is_admin());

-- ---------- Storage：slides / avatars バケット ----------
insert into storage.buckets (id, name, public)
values ('slides', 'slides', true), ('avatars', 'avatars', true)
on conflict (id) do nothing;

-- 読み取りは公開
create policy "slides public read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'slides');
create policy "avatars public read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'avatars');

-- 書き込みは「自分のユーザーIDフォルダ配下」のみ（削除・更新は管理者も可）
create policy "slides insert own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'slides'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
create policy "slides update own" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'slides'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  )
  with check (
    bucket_id = 'slides'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );
create policy "slides delete own" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'slides'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );

create policy "avatars insert own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
create policy "avatars update own" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'avatars'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  )
  with check (
    bucket_id = 'avatars'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );
create policy "avatars delete own" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'avatars'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );

-- ---------- 管理者プロフィール ----------
-- 管理者アカウントのメールアドレスに合わせて書き換えてください。
-- insert into public.profiles (id, display_name, is_admin)
-- select id, '管理者', true from auth.users where email = '<管理者のメールアドレス>'
-- on conflict (id) do update set is_admin = true;
