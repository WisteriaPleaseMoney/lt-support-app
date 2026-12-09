-- ============================================================
-- うさねこLT セキュリティ対策マイグレーション（2026-12-09）
-- Supabase ダッシュボードの SQL Editor で実行してください。
-- 再実行しても安全な内容です（drop if exists / 上書き更新のみ）。
--
-- 対応する指摘:
--   M1 Storageバケットの一覧取得（list）が匿名で可能な問題
--   M3 バケットにサイズ・形式の制限がない問題
--   H1 talks.file_path への任意値設定（XSS）の補強
--   M4 CI専用アカウント（ci-admin）への管理者付与
-- ============================================================

-- ---------- M1: Storage の一覧取得を遮断 ----------
-- 公開バケットのファイルは「公開URL」から引き続き誰でも取得できます
-- （参加者ページのスライドリンク・アイコン表示は公開URLのみ使用）。
-- この SELECT ポリシーを消すと、API 経由でバケット内を列挙して
-- 全員のファイルパスを一括取得することができなくなります。
drop policy if exists "slides public read" on storage.objects;
drop policy if exists "avatars public read" on storage.objects;

-- ---------- M3: バケットのサイズ・形式制限 ----------
-- スライド: 40MB まで。想定形式のみ許可（HTML / SVG は除外）。
update storage.buckets
set file_size_limit = 41943040,
    allowed_mime_types = array[
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.apple.keynote',
      'application/x-iwork-keynote-sffkey',
      'image/png', 'image/jpeg', 'image/gif', 'image/webp',
      'text/plain', 'text/markdown',
      'application/octet-stream'
    ]
where id = 'slides';

-- アイコン: 5MB まで、画像のみ。
update storage.buckets
set file_size_limit = 5242880,
    allowed_mime_types = array['image/png', 'image/jpeg', 'image/gif', 'image/webp']
where id = 'avatars';

-- ---------- H1 補強: talks.file_path は自分のフォルダ配下のみ ----------
-- アプリの通常操作では file_path は必ず「<自分のUUID>/...」になるため、
-- 既存データ・通常利用には影響しません。
alter table public.talks drop constraint if exists talks_file_path_own_prefix;
alter table public.talks
  add constraint talks_file_path_own_prefix
  check (file_path is null or file_path like (user_id::text || '/%'));

-- ---------- M4: CI専用アカウント（ci-admin）に管理者を付与 ----------
-- このアカウントは GitHub Actions の結合・管理画面テスト専用です。
-- 実行後に GitHub Secrets の LT_TEST_EMAIL / LT_TEST_PASSWORD を
-- このアカウントのものへ差し替えてください。
update public.profiles
set is_admin = true
where id = 'f6308f73-9375-40fd-bd6d-6e1aaadaf57a';
