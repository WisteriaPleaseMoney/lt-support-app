# LT会サポート

Discordコミュニティのライトニングトーク（LT）会を運営するための補助Webアプリです。
参加者は自分でアカウント登録し、自分の発表の登録と参加表明を自分で行います（Discord連携はありません）。

ページは2種類あります。

| ページ | 対象 | 内容 |
|---|---|---|
| `index.html` | 参加者 | 未ログインでは閲覧のみ。ログインすると発表の登録・編集・削除と参加表明ができる |
| `admin.html` | 管理者 | ログイン必須。開催回の作成／編集／削除、発表のモデレーション削除、参加者情報の編集・削除 |

## 認証について

### 参加者アカウント

- 「ログインID＋パスワード」方式。ログインIDは半角英数字・`_`・`-` の3〜20文字
- アプリ側でIDを `<ID>@id.ltsupport.local` という内部用の疑似メールアドレスに変換して Supabase Auth に渡す。ログインIDはプロフィール等の公開情報には含まれず、外部からは見えない
- プロフィールとして表示名（必須）・Discord ID・アイコン画像を登録できる。発表者名として公開されるのは表示名
- パスキー（WebAuthn）にも対応。登録後はパスキーでログインできる
- 実メールアドレスを使わないため、パスワードリセットメールは送れない。パスワードを忘れた場合はパスキーでログインするか、管理者への連絡が必要

### 管理者

- 実メールアドレス＋パスワードでログイン（`admin.html`）。パスキーとマジックリンク（メールリンク）も利用できる
- 管理者として扱われるのは `profiles.is_admin = true` のアカウントだけ。管理画面はログイン後に `is_admin` を確認し、一般参加者のアカウントでは本体を表示しない（権限なし画面になる）

### Supabase 側の設定

1. Authentication の設定で「Allow new users to sign up」を **ON**（参加者の自己登録のため）
2. Email の「Confirm email」を **OFF**（疑似メールアドレスには確認メールが届かないため）
3. Authentication > URL Configuration の Redirect URLs に
   `https://wisteriapleasemoney.github.io/lt-support-app/admin.html` を追加する
   （マジックリンクの遷移先として許可するために必要です）
4. 管理者アカウントは Authentication > Users から作成し、`profiles` に `is_admin = true` の行を用意する

権限の考え方：anon（未ログイン）は読み取りのみ、参加者（ログイン済み）は自分のプロフィール・発表・参加記録だけ操作可能、管理者（`is_admin`）は開催回の管理と他人の発表の削除が可能。
この制限は画面制御だけでなく、RLSポリシーとテーブル権限でも強制しています。`is_admin` の自己昇格はトリガーで禁止しています。

既存環境（旧メンバー管理方式）からの移行は `supabase/migration-participants.sql` を SQL Editor で実行してください（既存データは削除されます）。

### E2Eテスト（Playwright）

実際のブラウザ（Chromium）で公開サイトを開いて操作するテストです。

- `tests/viewer.spec.js` — 参加者用ページ：表示、タブ切り替え、検索欄、フッター表記、未ログイン時のログイン導線
- `tests/admin.spec.js` — 管理者用ページ：ログイン状態で開催回の作成（カレンダーで日付選択）→編集→削除、参加者タブで編集カードが開くこと
- `tests/auth.setup.js` — テスト用管理者のセッションを Supabase Auth（パスワード方式）で取得し、ブラウザのログイン状態として保存

ローカル実行: `npm install` → `npx playwright install chromium` → `npm run test:e2e`
（対象は既定で公開サイト。`E2E_BASE_URL` で変更可。管理者テストは `TEST_EMAIL` / `TEST_PASSWORD` 環境変数が必要で、未設定時は自動スキップ）

## テスト

| テスト | 内容 | 実行 |
|---|---|---|
| スモークテスト | 4テーブルが anon で読み取れるか | `node scripts/smoke-test.mjs` |
| 結合テスト | anon書き込み拒否、管理者フロー（開催回CRUD・cascade）、参加者フロー（ID登録・自分の発表のみ登録可・権限境界）、Storageのフォルダ制限 | `node scripts/integration-test.mjs` |

結合テストの管理者・参加者フローにはテスト用管理者アカウントの環境変数が必要です
（未設定の場合は anon 側の検証のみ実行されます）。

```bash
TEST_EMAIL=... TEST_PASSWORD=... node scripts/integration-test.mjs
```

CI（GitHub Actions）では Repository secrets に `LT_TEST_EMAIL` / `LT_TEST_PASSWORD`
を設定すると、管理者フローまで自動で検証されます。

## できること

- **開催回**：管理者が開催日・タイトルで開催回を作成し、一覧表示
- **参加表明**：参加者が各開催回に「参加する」ボタンで表明（取り消し可）。発表を登録した人は自動で参加者としてカウントされ、ボタンは無効化される
- **発表**：参加者が自分の発表（タイトル＋任意のスライドファイル）を登録・編集・削除。登録すると発表回数が自動集計される。ファイルは任意で、タイトルだけの登録も可能。発表を削除すると、その開催回の自分の発表が他に残っていない場合は参加登録もあわせて解除される
- **プロフィール**：表示名・Discord ID・アイコン画像を本人が設定。退会（プロフィールと発表の削除）も本人が実行できる
- **ランキング**：参加ランキング／発表ランキングのタブ切り替えで自動集計を表示（各1〜3位には王冠マーク）。Discord IDを登録している人は名前の下に薄字で表示される
- **参加者管理（管理者）**：参加者の表示名・Discord IDの編集と、参加者の削除（発表・参加記録・ファイルも一緒に削除。警告ダイアログあり）
- **過去の発表**：タイトル・発表者名で検索して見返す。ファイルも開ける。検索欄では参加者名のサジェストが表示される

## アップロードできるファイル

- スライド：pdf／pptx／key／png／jpg／jpeg／gif／webp／md／txt、1ファイル40MBまで
- アイコン：png／jpg／jpeg／gif／webp、1ファイル5MBまで
- HEIC／HEIF：スライド・アイコンのどちらでも選択可能。アップロード時にブラウザ内でJPEGへ自動変換される（変換できるのは、SafariなどHEICを表示できるブラウザのみ。変換前のファイルがサーバーへ送られることはない）

画面側のチェックに加えて、Storageバケット側にもサイズ上限と許可形式（MIMEタイプ）を設定しているため、APIを直接使っても上記以外のファイルは保存できません（設定は `supabase/migration-security-20261209.sql`）。

## 構成

| 部分 | 技術 |
|---|---|
| フロントエンド | HTML / CSS / バニラJS（ビルド不要の静的サイト） |
| バックエンド | Supabase（PostgreSQL ＋ Storage ＋ Auth） |
| 公開 | GitHub Pages（静的ホスティング） |

```
index.html          参加者用ページ（閲覧＋ログイン機能）
admin.html          管理者用ページ（ログイン必須）
privacy.html        プライバシーポリシー
css/style.css       スタイル（Material Design 3）
js/view.js          参加者用ページの本体
js/app.js           管理者用ページの本体
js/theme.js         ライト／ダークテーマ切り替え（共通）
js/config.js        Supabase接続設定（自分の値に書き換える）
js/config.example.js  設定のサンプル
supabase/schema.sql DB定義（テーブル・RLS・Storageバケット）
supabase/migration-participants.sql  参加者アカウント制への移行SQL
scripts/            スモークテスト・結合テスト
tests/              Playwright E2Eテスト
```

## セットアップ手順

### 1. Supabaseプロジェクトを作成する

1. [Supabase](https://supabase.com) にサインアップ／ログイン
2. 「New project」でプロジェクトを作成（名前・パスワード・リージョンは任意。リージョンは Tokyo が近いです）
3. プロジェクトの準備ができるまで数分待つ

### 2. データベースを作成する（SQL実行）

1. Supabaseダッシュボード左メニューの **SQL Editor** を開く
2. このリポジトリの `supabase/schema.sql` の内容を丸ごと貼り付けて **Run**
3. エラーなく完了すれば、テーブル（profiles / events / talks / attendances）が作成されます
4. 「認証について」の Supabase 側の設定（サインアップON・メール確認OFF）を行い、管理者アカウントと管理者プロフィールを作成する

### 3. Storageバケットを作成する

上のSQLで `slides`（スライド）と `avatars`（アイコン）バケットも作成される想定ですが、念のため確認してください。

1. ダッシュボード左メニューの **Storage** を開く
2. `slides` と `avatars` というバケットがあればOK
3. なければ「New bucket」で同名のバケットを **Public bucket をON** にして作成

### 4. 接続情報を js/config.js に設定する

1. ダッシュボードの **Settings（歯車）> API** を開く
2. `Project URL` と `anon public` キーをコピーする
3. このリポジトリの `js/config.js` を開き、値を書き換える

```js
window.LT_CONFIG = {
  SUPABASE_URL: "https://xxxxxxxxxxxx.supabase.co",   // ← Project URL
  SUPABASE_ANON_KEY: "eyJhbGciOi..."                  // ← anon public キー
};
```

4. 変更をコミットしてプッシュする

> **anonキーについて**：anonキーはブラウザ向けアプリで使う「公開前提」のキーです。js/config.js に書いてGitHubに公開しても設計上問題ありません（データへのアクセス制御はデータベース側のRLSポリシーが担います）。
> 一方、**service_role キーは管理者権限のキーなので、絶対に js/config.js やリポジトリに含めないでください。**

### 5. GitHub Pages を有効化する

1. このリポジトリの **Settings > Pages** を開く
2. Build and deployment の Source で **Deploy from a branch** を選ぶ
3. Branch は `main`、フォルダは `/ (root)` を選んで **Save**
4. 数分待つと `https://<ユーザー名>.github.io/lt-support-app/` で公開されます

## 使い方

1. 管理者が「開催回」タブで開催回を作成する
2. 参加者は参加者用ページでアカウント登録（ログインID・パスワード・表示名）し、プロフィール（アイコン・Discord ID）を設定する
3. 参加者は各開催回で「参加する」を押すか、発表を登録する（発表登録で自動的に参加扱いになる）
4. 発表の編集・削除は本人が参加者用ページから行う。不適切な発表は管理者が開催回詳細から削除できる
5. 過去の発表は参加者用ページ・管理画面のどちらからも検索して見返せる

## 注意事項（セキュリティ）

- 読み取りは公開（URLを知っている人は発表一覧とランキングを閲覧可能）ですが、書き込みはログイン必須で、RLSにより「自分のデータだけ」に制限されています。
- ログインID自体は公開されませんが、表示名・アイコン・発表内容は公開されます。個人情報や機密情報は登録しないでください。
- Discord ID はプロフィールに保存され、ランキング画面に表示されます。データとしてはAPI経由でも読み取り可能な場所にあるため、秘匿情報としては扱わないでください。

## ライセンス

MIT
