-- ============================================================
-- LT会サポート 移行用SQL：参加者アカウント制への切り替え
-- ------------------------------------------------------------
-- Supabase ダッシュボード > SQL Editor にこのファイルの内容を
-- 丸ごと貼り付けて Run してください。
-- ※ 冪等な作りにしてあるので、途中で失敗しても修正後に
--   そのまま再実行できます。
--
-- 変更内容：
--   1. 既存データを全削除（メンバー・開催回・発表・参加記録）。
--      テストデータ扱いでまっさらに戻す。
--      ※ スライドファイルの実体は storage.objects への直接DELETEが
--        Supabase に禁止されているため、このSQLでは消えない。
--        移行後にダッシュボード > Storage > slides から手動で
--        削除すること（残っていても新しいパス規則とは衝突しない）。
--   2. members テーブルを廃止し、Supabase Auth のユーザーに
--      紐づく profiles テーブルを新設する。
--      - display_name : 表示名（必須）
--      - discord_id   : Discord ID（任意）
--      - icon_path    : アイコン画像の Storage パス（任意）
--      - is_admin     : 管理者フラグ（本人の画面操作では変更不可）
--   3. talks / attendances の member_id を user_id に改名し、
--      参照先を profiles に切り替える。
--   4. RLS を再設計する。
--      - 未ログイン（anon）        … 全テーブルの読み取りのみ
--      - ログイン済み（参加者）    … 自分のプロフィール／自分の発表／
--                                    自分の参加記録だけ操作可能
--      - 管理者（is_admin = true） … 開催回の作成・編集・削除、
--                                    他人の発表・参加記録の削除も可能
--   5. アイコン用に avatars バケット（公開読み取り）を追加する。
--      スライド・アイコンとも、アップロード先は
--      「<自分のユーザーID>/...」フォルダ配下に限定する。
--   6. 既存の管理者アカウント（chidorakue@gmail.com）に
--      is_admin = true のプロフィールを作成する。
--
-- あわせてダッシュボード側で必要な設定：
--   Authentication > Sign In / Providers で
--     - 「Allow new users to sign up」を ON
--     - Email の「Confirm email」を OFF
--   （参加者の新規登録を有効化し、メール確認は挟まない設定）
--
-- 参加者のログイン方式について：
--   参加者はメールアドレスではなく「ログインID＋パスワード」で登録する。
--   アプリ側で ID を内部用の疑似メールアドレス
--   （例：<ID>@id.ltsupport.local）に変換して Supabase Auth に渡すため、
--   ログインIDが外部に公開されることはない（profiles にも保存しない）。
--   管理者は従来どおり実メールアドレス＋パスワードでログインする。
-- ============================================================

-- ---------- 1. 既存データの全削除 ----------
do $$
begin
  delete from public.talks;
  delete from public.attendances;
  delete from public.events;
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'members'
  ) then
    delete from public.members;
  end if;
end $$;

-- ---------- 2. profiles テーブル ----------
create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  discord_id   text,
  icon_path    text,
  is_admin     boolean not null default false,
  created_at   timestamptz not null default now()
);

alter table public.profiles enable row level security;

grant usage on schema public to anon, authenticated;
grant select on public.profiles to anon;
grant select, insert, update, delete on public.profiles to authenticated;

-- 管理者判定（RLSポリシー内から使うため security definer）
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

-- profiles のポリシー
drop policy if exists "profiles public read" on public.profiles;
drop policy if exists "profiles insert own" on public.profiles;
drop policy if exists "profiles update own" on public.profiles;
drop policy if exists "profiles delete own" on public.profiles;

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

-- ---------- 3. talks / attendances の参照先を profiles へ ----------
do $$
begin
  alter table public.talks drop constraint if exists talks_member_id_fkey;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'talks' and column_name = 'member_id'
  ) then
    alter table public.talks rename column member_id to user_id;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'talks_user_id_fkey') then
    alter table public.talks
      add constraint talks_user_id_fkey
      foreign key (user_id) references public.profiles(id) on delete cascade;
  end if;

  alter table public.attendances drop constraint if exists attendances_member_id_fkey;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'attendances' and column_name = 'member_id'
  ) then
    alter table public.attendances rename column member_id to user_id;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'attendances_user_id_fkey') then
    alter table public.attendances
      add constraint attendances_user_id_fkey
      foreign key (user_id) references public.profiles(id) on delete cascade;
  end if;
end $$;

-- ---------- 4. 既存ポリシーの撤去 ----------
drop policy if exists "public read" on public.talks;
drop policy if exists "public read" on public.attendances;
drop policy if exists "public read" on public.events;
drop policy if exists "admin all" on public.talks;
drop policy if exists "admin all" on public.attendances;
drop policy if exists "admin all" on public.events;
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'members'
  ) then
    drop policy if exists "admin all" on public.members;
  end if;
end $$;

-- ---------- 5. talks のポリシー ----------
drop policy if exists "talks public read" on public.talks;
drop policy if exists "talks insert own" on public.talks;
drop policy if exists "talks update own" on public.talks;
drop policy if exists "talks delete own" on public.talks;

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

-- ---------- 6. attendances のポリシー ----------
drop policy if exists "attendances public read" on public.attendances;
drop policy if exists "attendances insert own" on public.attendances;
drop policy if exists "attendances delete own" on public.attendances;

create policy "attendances public read" on public.attendances
  for select to anon, authenticated using (true);
create policy "attendances insert own" on public.attendances
  for insert to authenticated
  with check (user_id = auth.uid() or public.is_admin());
create policy "attendances delete own" on public.attendances
  for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- ---------- 7. events のポリシー（書き込みは管理者のみ） ----------
drop policy if exists "events public read" on public.events;
drop policy if exists "events insert admin" on public.events;
drop policy if exists "events update admin" on public.events;
drop policy if exists "events delete admin" on public.events;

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

-- ---------- 8. members テーブルの廃止 ----------
drop table if exists public.members;

-- ---------- 9. Storage：slides（自分のフォルダ配下のみ書込可） ----------
drop policy if exists "slides admin insert" on storage.objects;
drop policy if exists "slides admin update" on storage.objects;
drop policy if exists "slides admin delete" on storage.objects;
drop policy if exists "slides insert own" on storage.objects;
drop policy if exists "slides update own" on storage.objects;
drop policy if exists "slides delete own" on storage.objects;
-- "slides public read" は既存のまま残す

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

-- ---------- 10. Storage：avatars バケット ----------
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

drop policy if exists "avatars public read" on storage.objects;
drop policy if exists "avatars insert own" on storage.objects;
drop policy if exists "avatars update own" on storage.objects;
drop policy if exists "avatars delete own" on storage.objects;

create policy "avatars public read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'avatars');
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

-- ---------- 11. 管理者プロフィールの作成 ----------
insert into public.profiles (id, display_name, is_admin)
select id, 'ちーたん', true
from auth.users
where email = 'chidorakue@gmail.com'
on conflict (id) do update set is_admin = true;
