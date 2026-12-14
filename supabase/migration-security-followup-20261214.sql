-- ============================================================
-- セキュリティ追補（2026-12-14）
-- 適用順: migration-security-20261209.sql → migration-storage-select-20261214.sql
--        → 本ファイル
-- 既存の適用済みファイルは書き換えず、差分だけをここに置く。
-- ============================================================

-- ---------- B2: 本番のCI専用アカウントから管理者権限を外す ----------
-- migration-security-20261209.sql の M4 で付与した管理者権限を戻す。
-- 結合テストは本番ではなくテスト用Supabaseプロジェクトで実行する方針に変更したため、
-- 本番にCI管理者は不要（漏れたCI認証情報が本番の管理権限になるのを防ぐ）。
-- ※ 既に外してある場合も無害（冪等）。アカウント自体は削除しない。
update public.profiles
set is_admin = false
where id = 'f6308f73-9375-40fd-bd6d-6e1aaadaf57a';

-- ---------- B3: slides バケットから application/octet-stream を除去 ----------
-- octet-stream を許可すると任意形式（HTML/実行ファイル等）が通り、形式制限が無効になる。
-- フロント（js/app.js・js/view.js）は拡張子から contentType を明示して送る。
-- .key は application/x-iwork-keynote-sffkey（許可済み）で送られる。
update storage.buckets
set allowed_mime_types = array[
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.apple.keynote',
      'application/x-iwork-keynote-sffkey',
      'image/png', 'image/jpeg', 'image/gif', 'image/webp',
      'text/plain', 'text/markdown'
    ]
where id = 'slides';
