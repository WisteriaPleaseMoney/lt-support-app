-- ============================================================
-- LT会サポート 移行用SQL：開催回の「メモ」を「テーマ＋本文」に分割
-- ------------------------------------------------------------
-- Supabase ダッシュボード > SQL Editor にこのファイルの内容を
-- 丸ごと貼り付けて Run してください。
-- ※ 冪等な作りにしてあるので、失敗してもそのまま再実行できます。
--
-- 変更内容：
--   1. events.memo を events.theme に改名する
--      （既存のメモの内容はそのままテーマとして引き継がれる）。
--   2. events.body（本文・複数行テキスト）を追加する。
-- ============================================================

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'events' and column_name = 'memo'
  ) then
    alter table public.events rename column memo to theme;
  end if;
end $$;

alter table public.events add column if not exists body text;
