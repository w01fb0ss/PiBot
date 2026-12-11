# Pi Bot

**Pi に頼みたいことを伝えるだけ。AI Bot のチームがあなた自身のコンピューター上で計画して実行し、リスクのある手順はすべてあなたの OK を待ちます。外出先からスマートフォンで承認することもできます。** オープンソース、ローカルファースト。macOS、Windows、Linux で動作し、Android アプリもあります。[pi](https://github.com/earendil-works/pi) エージェントカーネル上に構築されています。

- **安全が標準。** コマンドはサンドボックスで実行され、すべてのツール呼び出しは 1 つのポリシーエンジンを通り、すべての変更が一覧表示されてレビューできます。macOS では自動チェックポイントから元に戻せます。
- **どこからでも承認。** Android アプリはエンドツーエンドで暗号化された接続でコンピューターとつながります。スマートフォンで承認すると、Bot が作業を終えて結果を送り返します。
- **コーディングエージェントも一緒に。** Claude Code、Codex、Cursor、OpenCode、Antigravity が Bot として参加し、ダイレクトチャットにもグループにも入れます。同じ承認を通ります。
- **あなたのもの。** Apache-2.0、テレメトリなし。Ollama のローカルモデルやご自身の API キーを使えます。

<p align="center">
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
  <a href="https://github.com/w01fb0ss/PiBot/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/w01fb0ss/PiBot?include_prereleases"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux%20%7C%20Android-lightgrey">
  <a href="https://pibot.space"><img alt="Website" src="https://img.shields.io/badge/website-pibot.space-8b5cf6"></a>
  <a href="https://pibot.space/en/guides/"><img alt="Docs" src="https://img.shields.io/badge/docs-pibot.space%2Fen%2Fguides-0ea5e9"></a>
</p>

<p align="center">
  <a href="docs/assets/pibot-intro-60s.mp4"><img src="docs/assets/pibot-intro-15s.gif" width="800" alt="15 秒でわかる Pi Bot (クリックすると音声付きの 60 秒の動画を再生します)"></a>
</p>

<p align="center">▶ <a href="docs/assets/pibot-intro-60s.mp4">60 秒の動画を見る</a> · <a href="https://pibot.space">ダウンロード</a> · <a href="docs/guide/README.md">ユーザーガイド</a> · <a href="https://pibot.space/en/guides/">オンラインドキュメント</a></p>

[English](README.md) · [中文](README.zh-CN.md) · [日本語](README.ja.md) · [Türkçe](README.tr.md)

Pi Bot は、名前を持つ Bot のチームがあなた自身のコンピューター上で作業するデスクトップアプリです。Bot と直接チャットしたり、複数の Bot をグループチャットに入れたりして作業フォルダーを渡すと、Bot は計画を立て、コマンドを実行し、ファイルを編集し、互いに作業を引き継ぎます。リスクのある手順はすべてあなたの承認を待ちます。「頭脳」もあなたのマシン上で動作します。チャット、ファイル、メモリ、キーはローカルに保存され、あなたが送信したプロンプトを見るのは、あなたが選んだモデルプロバイダーだけです。

Web サイトとダウンロード: <https://pibot.space> · ユーザーガイド: [docs/guide](docs/guide/README.md) · オンラインドキュメント（英語）: <https://pibot.space/en/guides/>

## Sponsors

<a href="https://modelgo.ai/?utm_source=pibot&amp;utm_medium=sponsorship&amp;utm_content=readme&amp;campaign_id=pibot&amp;ad_group_id=readme" target="_blank" rel="noopener noreferrer">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsors/modelgo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/sponsors/modelgo-light.svg" />
    <img src="docs/assets/sponsors/modelgo-light.svg" alt="ModelGo" height="36" />
  </picture>
</a>

One API key, every model.

## 最新情報

**v0.2.1**
- **表示言語パック:** 中文と English 以外の言語でも使えます。Settings › General › Language packs で英語のテキストを書き出し、翻訳して読み込むだけで、スマートフォンも同じ言語になります。Pi に切り替え、読み込み、削除、言語パックの作成を頼むこともできます。承認、権限、キーに関する文言は常に英語のままです。
- **あなたのブラウザーを優先:** Chrome、Edge、Firefox を指定すると、Bot は Pi Bot 拡張機能を通じてあなたのブラウザーで、サインインしたまま作業します (入力、ショートカット、ファイルのアップロード、リクエストの待機、サイト独自のボタンのクリック)。拡張機能でできない手順だけがコンピューター操作に切り替わり、その判断は承認カードを出す前に行われます。
- **モデル:** OpenRouter にワンクリックで接続でき、キーのコピーは不要です (無料アカウントは無料モデルから始まります)。思考レベルはトピックやグループタスクごとに、モデルのすぐ横で設定できます。DeepSeek Harness を外部エージェントの Bot として追加できます (プレビュー)。コマンドは Pi Bot の承認を通ります。
- **ファイルはより安全に、実行はよりスムーズに:** Bot が削除したファイルはシステムのゴミ箱に移るので、あとから元に戻せます。ルーティンは許可済みのアクセストークンを再利用し、長い会話の整理では何番目のパートを処理中かが表示され、グループ計画の完了した手順には納品したファイルが並びます。
- **その他:** 古い Office ファイル (`.doc`/`.xls`/`.ppt`/`.rtf`) を Windows を含む 3 つのプラットフォームすべてで読めるようになり、Windows では更新中に「Updating Pi Bot…」のウィンドウが表示されます。Bot が求める直前に届いた SMS 認証コードも取りこぼしません。Web サイトの Mac インストーラーは Apple の公証 (notarization) 済みになり、Windows のパス、OpenCode、スケジュール、フォルダー監視に関するコミュニティの修正も含まれます。

[すべてのリリース](https://github.com/w01fb0ss/PiBot/releases) ·
[Web サイトのリリースノート (英語)](https://pibot.space/en/releases/)

## できること

- **Bot とロール。** 名前、ロール (開発者、リサーチャー、ライター、翻訳者など)、独自のモデル、スキル、権限、メモリを持つ Bot を作成できます。
- **ダイレクトチャットとグループチャット。** グループにはコーディネーターがいて、計画を立て、メンバーに手順を割り当て、結果を取りまとめます。計画は実行前にあなたが確認します。
- **作業フォルダーと変更。** Bot はあなたが選んだフォルダーの中で作業します。すべての変更が一覧表示されてレビューでき、macOS では自動チェックポイントから復元できます。
- **承認と権限。** すべてのツール呼び出しは 1 つのポリシーエンジンを通ります。コマンドはサンドボックス ([`@anthropic-ai/sandbox-runtime`](https://github.com/anthropics/sandbox-runtime)) で実行され、承認、コマンド、外部に送信されるものはすべて監査ログに記録されます。
- **ルーティンと ToDo。** スケジュール、フォルダー、接続をトリガーとするタスク。
- **接続。** アプリ、MCP サーバー、スキル、ナレッジベース。
- **モデル。** Ollama によるローカルモデル、OpenRouter、ご自身の API キー、対応しているサブスクリプションでのサインイン。
- **その他のデバイス (任意)。** Android アプリ、他のコンピューターやサーバー上のランナー、セルフホストできるリレー、ACP 経由でのエディターからの利用。

Pi Bot は macOS 13 Ventura 以降、Windows 10 / 11、64 ビット Linux で動作します。テレメトリはなく、Pi Bot 自身のサーバーがあなたのチャットやファイルを受け取ることはありません。選択したモデルプロバイダー以外に接続するのは、アップデートの確認、Bot が使用する Web サイトと検索、そしてあなたが有効にした機能 (スマートフォン、ランナー、接続) のみで、それぞれ事前に説明されます。すべての外部への接続については [docs/privacy](docs/privacy/en/outbound-connections.md) を参照してください。

## インストール

<https://pibot.space> からデスクトップアプリをダウンロードし、[はじめに](docs/guide/en/01-getting-started.md)に従ってください。

リリースはまだ Apple Developer ID や Windows のコード署名証明書で署名されていません。

- **macOS の初回起動:** 「検証できません」と表示されたら、システム設定 › プライバシーとセキュリティで **このまま開く** を一度クリックしてください。
- **macOS のアップデート:** 新しい DMG をダウンロードし、Pi Bot をアプリケーションフォルダーにドラッグして置き換えます。データはそのまま残ります。その後キーチェーンの使用を確認されたら **常に許可** を選んでください。選ばないと、保存したキーやスマートフォン接続を読み込めません。
- **Windows:** SmartScreen が表示されたら **詳細情報 › 実行** をクリックしてください。Windows と Linux (AppImage) はアプリ内でアップデートできます。

すべてのインストーラーは GitHub Actions でこのリポジトリからビルドされ、`SHA256SUMS` で検証できます。

## ソースからビルド

必要なもの: [`.nvmrc`](.nvmrc) に記載の Node と pnpm 12。

```sh
git clone https://github.com/w01fb0ss/PiBot.git
cd PiBot
nvm use
pnpm install
pnpm dev        # start the desktop app in development
```

開発用のデータをインストール済みの Pi Bot と分けておくには、`PIBOT_DATA_DIR` を設定します。その他のコマンド:

| コマンド | 目的 |
|---|---|
| `pnpm check` | frozen install、型チェック、lint、ポリシーマトリクス、テスト |
| `pnpm check:changed [base]` | 変更された部分に限定した同じチェック |
| `pnpm verify` | `check`、ビルド、レンダラーのスモークテスト、エンドツーエンドの受け入れテストスイート |
| `pnpm build` | electron-vite ビルド (インストーラーなし) |

## リポジトリ構成

| パス | 内容 |
|---|---|
| `apps/desktop` | Electron アプリ (メインプロセス、レンダラー、パッケージング) |
| `apps/mobile` | Android アプリ (React Native + Expo) |
| `apps/relay` | スマートフォンとランナーの接続用リレー (Cloudflare Worker) |
| `apps/runner`, `apps/cli` | ヘッドレスランナーとコマンドラインのエントリーポイント |
| `apps/plugins` | 同梱プラグイン (MCP とスキルのいずれかまたは両方) |
| `packages/teams/builtin` | オフラインで使うために同梱されたロールとグループ。完全なロールライブラリは [pibot-roles](https://github.com/w01fb0ss/pibot-roles) にあります |
| `packages/*` | 頭脳とその機能 (5 つのレイヤー)。[AGENTS.md](AGENTS.md) を参照してください |
| `docs/guide`, `docs/privacy` | ユーザーガイドと外部接続に関する説明 |
| `tests`, `tools` | エンドツーエンドのテストスイート、フェイクモデル、開発ツール |

エージェントカーネルは [pi](https://github.com/earendil-works/pi) で、npm の依存関係としてバージョンを固定し、`packages/agent` でのみ使用しています。頭脳は Electron に依存しないため、同じコードがヘッドレスでも動作します。

## コミュニティ

Pi Bot の Telegram グループで、質問や使い方の共有、新しいリリースの情報をどうぞ：[t.me/+zzEe3q-8QflkOTJl](https://t.me/+zzEe3q-8QflkOTJl)

## コントリビューション

Issue とプルリクエストを歓迎します。まず [CONTRIBUTING.md](CONTRIBUTING.md) と [AGENTS.md](AGENTS.md) のルールをお読みください。セキュリティの問題は公開の Issue ではなく、[SECURITY.md](SECURITY.md) に記載の方法で報告してください。

## Star 履歴

<a href="https://www.star-history.com/#w01fb0ss/PiBot&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=w01fb0ss/PiBot&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=w01fb0ss/PiBot&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=w01fb0ss/PiBot&type=Date" />
  </picture>
</a>

## ライセンス

[Apache License 2.0](LICENSE)。帰属表示については [NOTICE](NOTICE) と [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES) を参照してください。
