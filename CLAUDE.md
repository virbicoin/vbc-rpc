# CLAUDE.md

このファイルは、Claude Code (claude.ai/code) がこのリポジトリのコードを扱う際のガイドラインを提供します。

## プロジェクト概要

VirBiCoin RPC ノードステータスダッシュボード — 各ノードの稼働状況をリアルタイムで表示し、公開 RPC / WebSocket の使い方を案内する Next.js アプリケーションです。JSON-RPC の POST は nginx がノード（8329）へ中継し、このアプリを通りません（「デプロイ」参照）。

## 技術スタック

- **フレームワーク**: Next.js 16（App Router・Turbopack）
- **言語**: TypeScript 6
- **スタイリング**: Tailwind CSS 4
- **Lint**: ESLint 10（`typescript-eslint` + `eslint-config-prettier`）
- **フォーマッタ**: Prettier（`prettier-plugin-tailwindcss`）
- **ランタイム**: Node.js 20.19+ / 22.13+ / 24（`engines`。Next.js 16 と ESLint 10 の要件。`.nvmrc` と CI は 24）

## よく使うコマンド

```bash
# 開発
npm run dev          # 開発サーバー起動（Turbopack, ポート3000）

# 品質チェック
npm run check        # 全チェック実行（lint + format + typecheck）
npm run lint         # ESLint チェック
npm run lint:fix     # ESLint の問題を自動修正
npm run format       # Prettier で整形
npm run format:check # Prettier のチェックのみ
npm run typecheck    # TypeScript の型チェック

# テスト
npm test             # tests/ のユニットテスト（Node 標準のテストランナー。Node 22.18 以上）

# ビルド・デプロイ
npm run build        # 本番ビルド
npm start            # 本番サーバー起動（$PORT または 3000）
```

### Git フック

`npm install` 時に `prepare` スクリプトが `core.hooksPath` を `.githooks` に設定し、
pre-commit フックが有効になります。コミット前に CI と同じ `npm run check`
（lint + format:check + typecheck）が自動実行され、失敗するとコミットが中止されます。

- 自動修正: `npm run format` / `npm run lint:fix`
- 緊急回避: `git commit --no-verify`
- CI（`.github/workflows/ci.yml`）は `npm run check` に続けて `npm test` と `npm run build` も実行する

## アーキテクチャ

```
src/
├── app/                  # App Router（ルート・レイアウト・ページ）
│   ├── globals.css       # グローバルスタイル（Tailwind + CSS変数）
│   ├── layout.tsx        # ルートレイアウト
│   ├── page.tsx          # メインダッシュボードページ
│   ├── api/
│   │   └── nodes/        # ノードステータス API エンドポイント
│   │       ├── route.ts  # GET /api/nodes
│   │       ├── data.ts   # ノード設定データ
│   │       ├── status.ts # ノードへの問い合わせ・キャッシュ・エラー応答
│   │       ├── rate-limit.ts  # クライアント単位のレート制限
│   │       └── [NODE_NAME]/
│   │           └── route.ts  # GET /api/nodes/:name
│   └── health/
│       └── route.ts      # ヘルスチェックエンドポイント
├── components/           # 再利用可能な React コンポーネント
│   ├── Header.tsx
│   ├── NodeStatus.tsx
│   ├── ConnectionInfo.tsx
│   ├── SecurityInfo.tsx
│   ├── UsageGuide.tsx
│   ├── ThemeProvider.tsx
│   └── ThemeToggle.tsx
tests/                    # ユニットテスト（npm test）。fake-node.ts は偽の JSON-RPC ノード
```

## ノードステータス API の保護（2026-12）

`GET /api/nodes/:name` は、呼ばれるたびにノードへ 4 件の JSON-RPC（失敗すると各 3 回まで）を送っていた。1 件の公開リクエストがノードへの最大 12 件になり、誰でも使える負荷の増幅器だった。エラーのときは `error.message`（ノードのホスト名・URL・接続エラーを含みうる）を `details` としてそのまま返していた。

設計ルール（必ず守る）:

- **ノードへの問い合わせは `getNodeStatus()`（`status.ts`）を通す。** 読み取り中のものは相乗りし、結果は読み取りが終わってから 5 秒（`STATUS_TTL_MS`）使い回す。失敗した読み取りも同じ時間だけ覚える（落ちているノードを、動いているノードより頻繁に叩かない）。何人が呼んでも、ノード 1 台への読み取りは同時に 1 つ・5 秒に 1 回
- **両方のルートの先頭で `limitRequest(request)`（`rate-limit.ts`）を呼ぶ。** クライアントは、リバースプロキシが付ける 1 本のヘッダー（`TRUSTED_IP_HEADER`、既定 `X-Client-IP`。vbc-explorer と同じ決まり）のアドレスで、1 分 120 回まで（一覧と個別の合計）。超えたら 429 と `Retry-After`。`X-Forwarded-For` / `X-Real-IP` は読まない（クライアントが自分で付けられる）。ヘッダーのないリクエストは全部まとめて 1 分 600 回（nginx がヘッダーを付けていない構成では全訪問者がここに入るので、1 クライアントの枠より大きい）
- **エラーの応答は固定の文だけ**（`Node not found`・`Node temporarily unavailable`・`Too many requests`）。`error.message` を応答に入れない。詳細は `console.error` でサーバーのログにだけ出す
- ノードが答えなかった値は今までどおり null（200 で返す）。応答の形は変えていない
- **画面（`NodeStatus.tsx`）で「Offline」と出すのは、200 で `isServerRunning: false` が返ったときだけ。** 429・5xx・通信の失敗は、ノードのことが何もわからないので「Unknown」（`isServerRunning: null`。ツールチップで理由を出す）。ブラウザーの localStorage に 5 分残すのは、全ノードが 200 で答えたときだけ（2026-12-08 まで、429 で全ノードが「Offline」になり、それを 5 分覚えていた）。ノードの一覧が取れないときは、読み込み中のまま止めずに文で知らせる
- **`src/app/api/nodes/` の中と `tests/` の相対 import は拡張子 `.ts` まで書き、`next/server` を実行時に import しない**（応答は標準の `Response.json()`）。テストは依存を足さずに Node 標準のテストランナーと型の除去で動かしていて、素の Node は拡張子のない相対 import も `next/server` も解決できない。`tsconfig.json` の `allowImportingTsExtensions` はそのため
- キャッシュもレート制限もプロセス内のメモリー（タイマーなし）。プロセスを複数にしたら、それぞれが別に数える
- テスト: `tests/rate-limit.test.ts`、`tests/status.test.ts`、`tests/nodes-api.test.ts`（実際のルートを偽ノードにつないで、ノードに届いた件数まで確かめる）。テストが止まったままにならないよう `--test-timeout` を付けてある

本番反映時の注意:

- nginx の GET 用の `location` に `proxy_set_header X-Client-IP $remote_addr;` を足す（README の例）。足すまでは全訪問者が「不明」の 1 つの枠（1 分 600 回）で数えられる。キャッシュはヘッダーがなくても効く

## コーディング規約

- `type` インポートを使用: `import type { Foo } from 'bar'`
- パスエイリアス: `@/*` は `./src/*` にマップ
- コンポーネントは `src/components/` に配置（named export）
- API ルートは Next.js App Router の規約に従う
- シングルクォート使用（Prettier設定）
- コミット前に `npm run check` を実行（`.githooks/pre-commit` で自動実行。`npm install` 時に有効化）

## デプロイ

- Nginx リバースプロキシの背後でポート4000で稼働（`PORT` 環境変数で設定）
- POST リクエストは VirBiCoin ノード RPC（ポート8329）にプロキシ
- GET リクエストは Next.js（ポート4000）にプロキシ
- 本番: `npm run build && npm start`

## 環境変数

- `PORT` — サーバーポート（デフォルト: 3000, 本番: 4000）
- `NODES` — 監視対象ノード設定（JSON形式）。未設定時はノードなし
  ```
  NODES='{"Node 1":"http://host1:8329","Node 2":"http://host2:8329"}'
  ```
- `TRUSTED_IP_HEADER` — リバースプロキシがクライアントの IP を入れるヘッダー名（既定: `X-Client-IP`）。ノードステータス API のレート制限がこれでクライアントを見分ける

## VirBiCoin ネットワーク情報

- **チェーンID**: 329
- **シンボル**: VBC
- **ブロックタイム**: 平均約 13 秒（目標値はない。難易度調整が約 13 秒に落ち着き、アンクルの多い時期は長くなる。2026-11 は 15.7 秒）
- **アルゴリズム**: Ethash（GPUマイニング可能）
- **RPC**: https://rpc.virbicoin.com
- **WebSocket**: wss://ws.virbicoin.com
- **エクスプローラー**: https://explorer.virbicoin.com

## コミット署名（GPG）

このリポジトリのコミットは GPG 署名が有効です（`commit.gpgsign`）。AI エージェントは
秘密情報であるパスフレーズを代理入力できないため、gpg-agent のキャッシュが切れていると
`git commit` が署名失敗で中断することがあります。

- 署名が切れているときは、ユーザーがターミナルで一度パスフレーズを入力してください
  （`git commit` の再実行、または `echo test | gpg --clearsign` を一度実行）。一度
  入力すれば gpg-agent がしばらくキャッシュします。
- パスフレーズは秘密情報です。AI エージェントへ渡したりディスクへ保存したりしないで
  ください。
- コミット失敗を未然に防ぎたい場合は、コミット前にキャッシュを温める pre-commit フック
  （署名キャッシュが切れていればパスフレーズ入力を促す）を利用する方法があります。

## 関連リポジトリ

VirBiCoin エコシステムは以下のリポジトリで構成されています:

| リポジトリ                 | 役割                                                                   | ローカルパス        | URL                                                                                |
| -------------------------- | ---------------------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------- |
| **virbicoin.com**          | 公式 Web サイト（メインサイト。private）                               | `../virbicoin.com`  | [github.com/virbicoin/virbicoin.com](https://github.com/virbicoin/virbicoin.com)   |
| **go-virbicoin**           | メインクライアント（Gvbc, Go 実装）                                    | `../go-virbicoin`   | [github.com/virbicoin/go-virbicoin](https://github.com/virbicoin/go-virbicoin)     |
| **open-virbicoin**         | Rust クライアント（Ovbc, OpenEthereum フォーク）                       | `../open-virbicoin` | [github.com/virbicoin/open-virbicoin](https://github.com/virbicoin/open-virbicoin) |
| **vbc-explorer**           | ブロックチェーンエクスプローラー（DEX・Launchpad・ブリッジ画面を含む） | `../vbc-explorer`   | [github.com/virbicoin/vbc-explorer](https://github.com/virbicoin/vbc-explorer)     |
| **vbc-stats**              | ネットワーク統計ダッシュボード                                         | `../vbc-stats`      | [github.com/virbicoin/vbc-stats](https://github.com/virbicoin/vbc-stats)           |
| **vbc-stats-api**          | VBC Stats 用ノードレポーター（組み込みレポーターのない Ovbc 向け）     | `../vbc-stats-api`  | [github.com/virbicoin/vbc-stats-api](https://github.com/virbicoin/vbc-stats-api)   |
| **vbc-pool**               | マイニングプール                                                       | `../vbc-pool`       | [github.com/virbicoin/vbc-pool](https://github.com/virbicoin/vbc-pool)             |
| **vbc-rpc** ← 本リポジトリ | RPC ノードステータスページ（公開 RPC・WebSocket の案内）               | `../vbc-rpc`        | [github.com/virbicoin/vbc-rpc](https://github.com/virbicoin/vbc-rpc)               |
| **vbc-hash**               | Ethash アルゴリズム実装（C/Go バインディング）                         | `../vbc-hash`       | [github.com/virbicoin/vbc-hash](https://github.com/virbicoin/vbc-hash)             |

### 依存関係

- **go-virbicoin** と **open-virbicoin**: 同じ VirBiCoin ネットワーク（chainId 329）の 2 つのクライアント実装（Gvbc は Go、Ovbc は Rust）。報酬・フォークブロックなどコンセンサスに関わる変更は必ず両方に同時に入れる
- **vbc-explorer** → ノードの JSON-RPC（Gvbc / Ovbc）。内部取引の索引はノードのコールトレースを使う: Ovbc の `trace_transaction`（Parity 形式）か、Gvbc の `debug_traceTransaction` + `callTracer`（アーカイブノードと `debug` API が必要）。どちらのクライアントでも動く（本番の explorer は 2026-12 から Gvbc のアーカイブノードを読み、待機系は Ovbc を読む）
- **vbc-stats** ← Gvbc は組み込みの ethstats レポーター（`--ethstats`）で直接報告し、Ovbc は **vbc-stats-api** を介して報告する
- **vbc-pool** → ノードの JSON-RPC（Gvbc / Ovbc。本番は両方）から作業を取得し、ブロックの確定と支払いを行う。シェアの検証は `proxy/miner.go` の純 Go 実装で、vbc-hash には依存しない
- **vbc-rpc** → 各ノードの JSON-RPC（8329）に状態を問い合わせるだけ。公開 RPC（rpc.virbicoin.com）への POST は nginx がノードへ中継し、このアプリを通らない
- **vbc-hash**: このワークスペースのどのリポジトリも import していない（Gvbc は `consensus/ethash`、vbc-pool は `proxy/miner.go` の自前実装）
- **virbicoin.com**: 静的サイト（他リポジトリへのリンクのみ）
- 公開リポジトリなので、private のリポジトリはこの表に載せていない（virbicoin.com は公開 Web サイトのソースとして載せる）。公開 README からは virbicoin.com の GitHub ではなく Web サイト（https://www.virbicoin.com）にリンクする
