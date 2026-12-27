# とりのす管理室
管理室は公開サイトとは別のCloudflare Workerです。公開サイトのデザインは既存の構成を維持し、WORKS・年別のふせん・プロフィールは `public/content.json` を共通の公開データとします。

## 運用
- 管理室: https://admin.nanoha.me/ （設定後）。一覧、追加、編集、削除、タグ、複数の添付、プレビュー。
- AI: GitHubのmainにある `public/content.json` と `public/media/` を更新。既存のIDは維持し、最新のファイルとコミットを確認してから追加・編集する。公開可否を確認する。
- 管理室からの「公開」はGitHubのmainに1コミットで保存。既存のCloudflare Git連携で公開サイトを再デプロイする。実際の反映はデプロイ履歴で確認する。
- 一時下書きはIndexedDB（この端末のブラウザーのみ、作品・ふせん各1件）。GitHubには公開データだけを記録する。
- WORKS・ふせんの編集画面では、コピーした画像を ⌘V / Ctrl+V または「コピーした画像を貼り付け」ボタンで添付できます。PNG・JPEG・WebP・GIF対応。貼り付け画像も通常のファイル選択と同じローカル圧縮・容量制限・プレビューの対象で、公開操作まで送信しません。ボタンはブラウザーのクリップボード許可が必要な場合があります。
- 写真は選択時にブラウザー内で自動圧縮します。長辺最大1200px（必要に応じてさらに縮小）、WebP優先、150KB程度を目標にし、元より大きくなる場合は元画像を保持します。透過・縦横比を維持し、GIFやアニメーション画像は変換しません。保存前に圧縮前後の容量を表示します。元画像は最大40 MiB。
- PDF、PPT/PPTX、音声、URLで追加したメディアは圧縮しません。動画はブラウザー内で自動圧縮し、動画・音声・動画用サムネイルはR2に保存します。添付制限は1ファイル8 MiB、合計20 MiB、1回12点です。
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
管理室の「プロフィール」で名前、公開メールアドレス、ハッシュタグ、ひとこと、自己紹介、滞在地（開始年月・場所・活動）を編集できます。ハッシュタグは1行に1つ（30件まで、各60文字以内、#は省略可）。入力順に名前の下へ表示し、空欄で非表示にできます。設定のない旧データは既定の3件を表示します。先頭の滞在地が現在地、以降が履歴になり、追加・並べ替え・削除が可能です。公開すると既存の作品・ふせんを維持したまま GitHub に保存されます。メールアドレスは空欄で非表示、滞在地は0件なら非表示、1件なら開閉なしです。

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
    "hashtags": ["離島・へき地教育", "異年齢教育", "世界の小さな学校"],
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



## 動画・音声（Cloudflare R2）
CloudflareでR2を有効化し、Wranglerの自動プロビジョニングで専用バケット `tori-no-su-admin-media` を作成済み。以後は `admin/wrangler.jsonc` の `MEDIA` バインディングをこのバケット名に固定する。Standardの非公開バケットとして使用する。公開開発URL・バケットの公開カスタムドメイン・S3公開資格情報は有効化しない。WorkerはFreeプランのままにする。
管理室の既存ドメインとCloudflare Access設定・秘密変数を維持し、以下の配信ドメインを同じWorkerに追加する。
```json
"keep_vars": true,
"r2_buckets": [{"binding":"MEDIA","bucket_name":"tori-no-su-admin-media"}],
"routes": [
  {"pattern":"admin.nanoha.me","custom_domain":true},
  {"pattern":"media.nanoha.me","custom_domain":true}
]
```
`media.nanoha.me` は公開配信用。Accessで保護するのは管理室のホストのみ。管理室のJWT検証は維持され、配信ホストには厳密なファイルURLのGET/HEAD以外のAPIを提供しない。既存の管理室ルート方式が異なる場合は既存設定を優先。
管理室の「R2 動画・音声」表示と、公開配信ホストの存在しないファイルが404になることを確認する。R2未接続では動画・音声ファイルの新規公開を拒否し、画像・文章は従来通り公開可能。
- Standard無料枠はアカウント全体で10 GB-month、Class A 100万、Class B 1000万/月。R2は従量課金であり、ゼロ円を保証する仕組みではない。
- アプリは7 GBで警告、9 GBで添付を拒否。実オブジェクトを列挙し同時保存をロック。9 GBはこの専用バケットの上限で、他のR2バケットやダッシュボードからの直接保存には適用されない。
- Free Worker配信では1リクエストにつき最大1回のR2読み込み（キャッシュヒット時0回）。Free Workerのアカウント全体の10万リクエスト/日上限も維持する。配信リクエストが上限に達すると閲覧できなくなる場合がある。課金アラートをCloudflare Billing/Notificationsで設定し、実際の請求使用量を確認する。無断でPaidへ変更しない。
- サムネイルもR2保存。動画は操作時のみ本体を配信。画像は従来のWebP圧縮とGitHub保存。動画は端末内で最大5分・元動画500 MiBまで自動圧縮。WebCodecsが利用可能な端末では、同一オリジンから読み込むMediabunny（MPL-2.0、バージョン1.66.8、ソース：https://github.com/Vanilagy/mediabunny）でMOV/MP4/WebMを直接変換する。主な映像・音声トラック、回転、長さ、容量を検証し、H.264/AAC MP4を優先、必要に応じてWebMへ再試行する。位置情報等の入力メタデータを変換結果へコピーしない。WebCodecsが使えない場合や変換失敗時は従来のMediaRecorder方式へフォールバックする。短い動画は480/720/1080p設定、60秒超はビットレートに応じて解像度・フレームレート・音声ビットレートを下げ、約6 MiBを目標とする。上限超過やエンコード失敗時は軽量設定で1回再試行する。処理時間は動画の長さと同程度（再試行時はさらに必要）。MP4を優先しWebMへフォールバック。元のほうが小さい場合は互換性がある形式を保持し、圧縮済みの8 MiB以内のMP4/WebMは「圧縮済み（そのまま）」でサムネイルのみ生成して追加可能。音声は対応ファイルをそのまま保存。投稿あたり8 MiB/点・20 MiB合計・新規12点。
- 公開投稿から削除しても安全のためR2の古いファイルは即時削除しない。不要なオブジェクトの削除は、最新content.jsonの全参照とバックアップを確認してから別途行う。失敗時の一部ファイルも容量計算に含む。管理室のアップロード中断で内部ロックが残った場合は、実行中の投稿がないことを確認したうえで `internal/upload.lock` のみを削除する。

### WORKSのタグ表示順

作品一覧の「タグの表示順を変更」からドラッグまたは上下ボタンで並べ替え、保存すると `public/content.json` の `workTagOrder` に反映されます。「すべて」は固定、未使用タグは非表示、新しいタグは末尾に追加します。既存の作品・タグ・ふせん・プロフィールは変更しません。

### ラスクのセリフ

管理室の「ラスク」タブでセリフの追加・編集・削除、ドラッグまたは上下ボタンでの順序変更ができます。「公開する」で `public/content.json` の `ruskLines`（文字列の配列）を保存します。1〜100件、各100文字以内。セリフは複数行入力でき、改行は公開ページの吹き出しにそのまま反映されます。公開トップの「ラスクのおやつ」はページを開くたびに1件目から始まり、押すたびにリスト順で話し、末尾の次は先頭に戻ります。設定がない旧データや読み込み失敗時は既存3件の既定順を使用します。

公開ページの内部リンクは即時にビューを切り替えます。新規の WORKS・年別ふせんページは先頭、ブラウザーの戻る／進むと「巣にもどる」は履歴のスクロール位置を復元します。共有用のハッシュ URL は従来と同じです。
