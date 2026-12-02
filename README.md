# もぐログ（食べ歩き記録＆マップアプリ）

Mac・Windows PC・iPhone・Android のすべてでアプリとして使える、食べ歩き記録＆マップ PWA です。

## 主なマルチデバイス対応機能

- **PWA（アプリインストール対応）**:
  - **iPhone / iPad（Safari）**: 「共有（□↑）」→「ホーム画面に追加」
  - **Android（Chrome）**: メニュー「⋮」→「アプリをインストール」
  - **Mac（Safari）**: 「ファイル」→「Dockに追加」
  - **Mac / Windows PC（Chrome / Edge）**: アドレスバー右の「インストール」ボタン
- **端末間データ同期（Googleドライブ AppData同期）**:
  - 各端末で同じ Google アカウント＆OAuthクライアントIDを設定すると、写真・店舗メモ・削除履歴（Tombstone）を競合なく自動マージ同期します。
  - 1台目で設定後、「他の端末へ同期設定リンクを共有 / コピー」からスマホ等へワンタップでクライアントIDを引き継げます。
- **設定不要の端末間データ移行（JSON共有）**:
  - Google連携を使わない場合も、「他の端末へデータを送る」から AirDrop / LINE / Googleドライブ等でJSONを送り、「JSONファイルから復元（スマート統合）」で新しい記録だけを安全に取り込めます。
- **OS別操作の最適化**:
  - スマホ（iOS Safari）での入力時自動ズーム防止・ノッチ/セーフエリア対応・モバイルカメラ/写真圧縮最適化
  - Mac / PC でのキーボードショートカット（`/` または `Cmd/Ctrl + K` で検索、`Esc` で閉じる、`←`/`→` で写真送り）およびオフライン地図のトラックパッド/ホイールズーム対応

---

## 公開方法（Mac・PC・スマホから使えるようにする）

ビルド不要の静的サイト構成になっているため、以下のいずれかにそのままアップロードするだけで HTTPS 公開できます（HTTPS 環境で GPS・カメラ・PWA インストール・Google 同期がすべて有効になります）。

### 方法1: Cloudflare Pages / Netlify Drop（ドラッグ＆ドロップで最速）
1. このフォルダ一式を Cloudflare Pages または Netlify にアップロード（ビルドコマンドなし・公開ディレクトリ `.`）。
2. `_headers` が含まれているため、`manifest.webmanifest` と `sw.js` のヘッダーも自動設定されます。

### 方法2: GitHub Pages（自動デプロイ設定済み）
1. このフォルダを GitHub リポジトリの `main` ブランチへプッシュします。
2. リポジトリの `Settings → Pages → Source` で **GitHub Actions** を選択すると、`.github/workflows/deploy-pages.yml` により自動公開されます。

### 方法3: ローカル PC / Mac でのテスト起動
```bash
npm start
# または node serve.mjs
```
※ スマホでフル機能（PWAインストール・位置情報）を使う場合は HTTPS 公開を推奨します。

---

## テスト実行

```bash
npm test
```
