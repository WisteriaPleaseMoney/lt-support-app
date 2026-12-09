-- ランキング表示のオプトアウト設定（プロフィール設定で切り替える）
-- 参加者本人が「ランキングに表示する」をオフにすると、参加・発表ランキングに表示されなくなる。
-- 既存の参加者は全員「表示する（true）」が初期値。
alter table public.profiles
  add column if not exists show_in_ranking boolean not null default true;
