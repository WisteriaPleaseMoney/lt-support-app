# LT会サポート

Discordコミュニティのライトニングトーク（LT）会を運営するための補助Webアプリです。
メンバー登録・参加記録・発表（テーマ＋スライドファイル）の保存は、すべて画面からの**手動操作**で行います（Discord連携はありません）。

ページは2種類あります。

| ページ | 対象 | 内容 |
|---|---|---|
| `index.html` | 参加者 | ログイン不要の閲覧専用。開催回・発表の一覧とランキング表示 |
| `admin.html` | 管理者 | ログイン必須。開催回・メンバー・発表の登録／編集／削除 |

## 管理者認証について

管理画面は Supabase Auth のマジックリンク（メールリンク）方式です。
パスワードは不要で、登録済みメールアドレス宛に届くリンクを開くとログインできます。

1. Supabaseダッシュボード > Authentication > Users > Add user で管理者ユーザーを作成する
   （CI の結合テスト用ユーザーは、パスワード付きで作成してください）
2. Authentication の設定で新規サインアップ（Allow new users to sign up）を無効化する
   （無効化しないと、URLを知っている人が自分でアカウントを作れてしまいます）
3. Authentication > URL Configuration の Redirect URLs に
   `https://wisteriapleasemoney.github.io/lt-support-app/admin.html` を追加する
   （マジックリンクの遷移先として許可するために必要です）
4. 既存環境へ認証を導入する場合は `supabase/migration-auth.sql` を SQL Editor で実行する

権限の考え方：anon（未ログイン）は読み取りのみ、authenticated（ログイン済み）は全操作。
この制限は画面制御だけでなく、RLSポリシーとテーブル権限でも強制しています。

### E2Eテスト（Playwright）

実際のブラウザ（Chromium）で公開サイトを開いて操作するテストです。

- `tests/viewer.spec.js` — 参加者用ページ：表示、タブ切り替え、検索欄、フッター表記
- `tests/admin.spec.js` — 管理者用ページ：ログイン状態で開催回の作成（カレンダーで日付選択）→編集→削除、メンバーの登録→削除
- `tests/auth.setup.js` — テスト用管理者のセッションを Supabase Auth（パスワード方式）で取得し、ブラウザのログイン状態として保存

ローカル実行: `npm install` → `npx playwright install chromium` → `npm run test:e2e`
（対象は既定で公開サイト。`E2E_BASE_URL` で変更可。管理者テストは `TEST_EMAIL` / `TEST_PASSWORD` 環境変数が必要で、未設定時は自動スキップ）

## テスト

| テスト | 内容 | 実行 |
|---|---|---|
| スモークテスト | 4テーブルが anon で読み取れるか | `node scripts/smoke-test.mjs` |
| 結合テスト | anon書き込み拒否、管理者ログイン〜CRUD〜cascade削除、Storage読み書き | `node scripts/integration-test.mjs` |

結合テストの管理者フローにはテスト用管理者アカウントの環境変数が必要です
（未設定の場合は anon 側の検証のみ実行されます）。

```bash
TEST_EMAIL=... TEST_PASSWORD=... node scripts/integration-test.mjs
```

CI（GitHub Actions）では Repository secrets に `LT_TEST_EMAIL` / `LT_TEST_PASSWORD`
を設定すると、管理者フローまで自動で検証されます。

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
index.html          参加者用ページ（閲覧専用）
view.js             参加者用ページの本体
admin.html          管理者用ページ（ログイン必須）
app.js              管理者用ページの本体
style.css           スタイル（Material Design 3）
config.js           Supabase接続設定（自分の値に書き換える）
config.example.js   設定のサンプル
supabase/schema.sql DB定義（テーブル・RLS・Storageバケット）
supabase/migration-auth.sql  既存環境を認証式へ移行するSQL
scripts/            スモークテスト・結合テスト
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
