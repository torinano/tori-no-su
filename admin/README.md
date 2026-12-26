# とりのす管理室
管理室は公開サイトとは別のCloudflare Workerです。公開サイトのデザインは既存の構成を維持し、WORKS・年別のふせん・プロフィールは `public/content.json` を共通の公開データとします。

## 運用
- 管理室: https://admin.nanoha.me/ （設定後）。一覧、追加、編集、削除、タグ、複数の添付、プレビュー。
- AI: GitHubのmainにある `public/content.json` と `public/media/` を更新。既存のIDは維持し、最新のファイルとコミットを確認してから追加・編集する。公開可否を確認する。
- 管理室からの「公開」はGitHubのmainに1コミットで保存。既存のCloudflare Git連携で公開サイトを再デプロイする。実際の反映はデプロイ履歴で確認する。
- 一時下書きはIndexedDB（この端末のブラウザーのみ、作品・ふせん各1件）。GitHubには公開データだけを記録する。
- 写真は選択時にブラウザー内で自動圧縮します。長辺最大1200px（必要に応じてさらに縮小）、WebP優先、150KB程度を目標にし、元より大きくなる場合は元画像を保持します。透過・縦横比を維持し、GIFやアニメーション画像は変換しません。保存前に圧縮前後の容量を表示します。元画像は最大40 MiB。
- PDF、PPT/PPTX、音声、動画、URLで追加したメディアは圧縮しません。保存時の添付制限は1ファイル8 MiB、合計20 MiB、1回12点です。大容量ファイルはHTTPSリンクで追加。R2連携は次の段階。
- 公開リポジトリなので、削除しても以前のコミットや既存のメディアは残り得る。機密情報や公開許可がない写真・教材は追加しない。PowerPointはファイルリンクとして表示（直接スライド閲覧する機能は未実装）。

## Cloudflare初期設定（管理者）
1. この変更をmainに反映する。今の公開WorkerのBuild commandは `mkdir -p public && cp index.html public/index.html` のまま。Deploy commandも既存のまま。
2. GitHubのSettings > Developer settings > Personal access tokens > Fine-grained tokens から、対象を `torinano/tori-no-su` のみに限定して、Repository permissions > Contents: Read and write のトークンを発行する。期限を設定する。チャットやGitHub、クライアントコードには貼らない。
3. Cloudflare Zero Trust > Access controls > Applications で self-hosted application を追加し、ホストは `admin.nanoha.me` 全体、許可ルールは管理者本人のメールアドレスだけ（One-time PINなど）。チームドメイン（https://...cloudflareaccess.com）と Application Audience (AUD) Tag を取得する。
4. Workers & Pages > Create application > From Git repository から同じリポジトリを選択し、公開Workerとは別の `tori-no-su-admin` を作る。Root directory: `admin`、Build command: 空欄、Deploy command: `npx wrangler deploy`。既存の `tori-no-su` Workerを上書きしない。
5. 管理室Workerの Settings > Variables and Secrets で以下を設定する。
   - `GITHUB_TOKEN`: Secret。手順2のトークンを直接登録。
   - `ACCESS_TEAM_DOMAIN`: チームドメイン（https://...cloudflareaccess.com）。
   - `ACCESS_AUD`: 手順3のAUD Tag。
   - `ADMIN_EMAIL`: Accessで許可した本人のメールアドレス。
6. 管理室Workerの Domains から custom domain `admin.nanoha.me` を接続。workers.dev/preview URLs は無効のまま。管理画面全体が認証を経由することを確認。
7. 自分のログインで一覧取得、非ログインで403またはAccessのログイン要求、許可外ユーザー拒否を確認。テスト作品を公開し、GitHubのコミット、公開デプロイ、ギャラリーの反映を確認後、削除して確認する。

WorkerはAccessの署名済みJWTに対してRS256署名、発行元、audience、有効期限、メールを検証する。設定がない場合は拒否し、書き込みには同一Origin・専用ヘッダーを要求する。最新コミットSHAが変更された投稿は拒否する。秘密値はWorkerのSecret以外に記録しない。

## プロフィール
管理室の「プロフィール」で名前、公開メールアドレス、ひとこと、自己紹介、滞在地（開始年月・場所・活動）を編集できます。先頭の滞在地が現在地、以降が履歴になり、追加・並べ替え・削除が可能です。公開すると既存の作品・ふせんを維持したまま GitHub に保存されます。メールアドレスは空欄で非表示、滞在地は0件なら非表示、1件なら開閉なしです。

## データ形式
```json
{
  "works": [
    {
      "id": "work-example",
      "title": "タイトル",
      "subtitle": "一覧用の短い一言（任意）",
      "date": "2026-12",
      "text": "説明（任意）",
      "tags": ["教育", "ものづくり"],
      "media": [
        {"kind":"image","src":"/media/example.webp","name":"写真"},
        {"kind":"youtube","src":"https://www.youtube.com/watch?v=h0jn6M6ZEJk","name":"動画"}
      ]
    }
  ],
  "profile": {
    "name": "取口七晴",
    "email": "nanoha@toriguchi.com",
    "headline": "ことばと音と、教育と。",
    "bio": "自己紹介",
    "stays": [{"date":"2026-09","place":"長野県 北相木村","activity":"山村留学施設 / 風越学園"}]
  },
  "notes": [
    {"id":"note-example","year":2026,"date":"2026-12-22","title":"","text":"ふせんの本文","tags":["学び"]}
  ]
}
```
作品の subtitle（サブタイトル）は任意（180文字まで）。一覧にはサブタイトルを表示し、text（説明文）は作品詳細を開いたときにだけ表示します。既存データで subtitle がない場合、一覧では省略されます。

作品の date は任意。YYYY、YYYY-MM、YYYY-MM-DD のいずれかで指定し、不明な月日を補わない。日付の降順（同じ年・月内では詳細な日付が先）、日付なしは末尾に元の順序で表示。ふせんの日付は従来通り。

media.kind: image, youtube, pdf, ppt, audio, video, external。公開サイトの一覧では先頭の画像または動画サムネイルを表紙にする。作品を押すと詳細で複数メディアを閲覧できる。年はふせんから自動で増える。

## ローカルテスト
`node --test admin/test/*.test.mjs`（Node 22以上）。外部APIはモックで検証。Cloudflare本番の認証・デプロイ、実機での画面操作は初期設定後に確認する。


