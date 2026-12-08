# LT会サポート

Discordコミュニティのライトニングトーク（LT）会を運営するための補助Webアプリです。
メンバー登録・参加記録・発表（テーマ＋スライドファイル）の保存は、すべて画面からの**手動操作**で行います（Discord連携はありません）。

## できること

- **開催回**：開催日・タイトルで開催回を作成し、一覧表示
- **開催回詳細**：
  - 参加者チェック（チェックしたメンバーが参加記録として保存される）
  - 発表の登録（発表者・テーマ・スライドファイル）
  - その回の発表一覧（ファイルのダウンロード／表示、発表の削除）
- **メンバー管理**：名前で手動登録。参加回数・発表回数を自動集計してランキング表示
- **過去の発表**：テーマ・発表者名で検索して見返す。ファイルも開ける

## 構成

| 部分 | 技術 |
|---|---|
| フロントエンド | HTML / CSS / バニラJS（ビルド不要の静的サイト） |
| バックエンド | Supabase（PostgreSQL ＋ Storage） |
| 公開 | GitHub Pages（静的ホスティング） |

```
index.html          画面
style.css           スタイル
app.js              アプリ本体（Supabaseへ接続）
config.js           Supabase接続設定（自分の値に書き換える）
config.example.js   設定のサンプル
supabase/schema.sql DB定義（テーブル・RLS・Storageバケット）
```

## セットアップ手順

### 1. Supabaseプロジェクトを作成する

1. [Supabase](https://supabase.com) にサインアップ／ログイン
2. 「New project」でプロジェクトを作成（名前・パスワード・リージョンは任意。リージョンは Tokyo が近いです）
3. プロジェクトの準備ができるまで数分待つ

### 2. データベースを作成する（SQL実行）

1. Supabaseダッシュボード左メニューの **SQL Editor** を開く
2. このリポジトリの `supabase/schema.sql` の内容を丸ごと貼り付けて **Run**
3. エラーなく完了すれば、テーブル（members / events / talks / attendances）が作成されます

### 3. Storageバケットを作成する

上のSQLで `slides` バケットも作成される想定ですが、念のため確認してください。

1. ダッシュボード左メニューの **Storage** を開く
2. `slides` というバケットがあればOK
3. なければ「New bucket」→ 名前 `slides` → **Public bucket をON** にして作成

### 4. 接続情報を config.js に設定する

1. ダッシュボードの **Settings（歯車）> API** を開く
2. `Project URL` と `anon public` キーをコピーする
3. このリポジトリの `config.js` を開き、値を書き換える

```js
window.LT_CONFIG = {
  SUPABASE_URL: "https://xxxxxxxxxxxx.supabase.co",   // ← Project URL
  SUPABASE_ANON_KEY: "eyJhbGciOi..."                  // ← anon public キー
};
```

4. 変更をコミットしてプッシュする

> **anonキーについて**：anonキーはブラウザ向けアプリで使う「公開前提」のキーです。config.js に書いてGitHubに公開しても設計上問題ありません（データへのアクセス制御はデータベース側のRLSポリシーが担います）。
> 一方、**service_role キーは管理者権限のキーなので、絶対に config.js やリポジトリに含めないでください。**

### 5. GitHub Pages を有効化する

1. このリポジトリの **Settings > Pages** を開く
2. Build and deployment の Source で **Deploy from a branch** を選ぶ
3. Branch は `main`、フォルダは `/ (root)` を選んで **Save**
4. 数分待つと `https://<ユーザー名>.github.io/lt-support-app/` で公開されます

## 使い方

1. まず「メンバー」タブでメンバーを登録する
2. 「開催回」タブで開催回を作成し、一覧からクリックして詳細を開く
3. 詳細画面で参加者にチェックを入れて保存する
4. 発表は詳細画面のフォームから登録する（スライドファイルを添付可能。発表者は自動で参加者にも含まれます）
5. 過去の発表は「過去の発表」タブで検索して見返せる

## 注意事項（セキュリティ）

- このアプリのデータベース設定（RLSポリシー）は、**コミュニティ内で使う簡易ツール**という前提で、anonキーでの読み書きを許可しています。URLを知っている人は誰でも読み書きできる状態です。
- 個人情報や機密情報は登録しないでください（登録するのは表示名と発表テーマ程度に留める想定です）。
- 本格運用する場合は、Supabase Auth によるログイン必須化や、ポリシーの見直しを検討してください。

## ライセンス

MIT
