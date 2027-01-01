# Jellyfish — AI ショートドラマ制作スタジオ

<p align="center">
  <img src="img/logo.svg" alt="Jellyfish Logo" width="160" />
</p>

<p align="center">
  <a href="https://www.apache.org/licenses/LICENSE-2.0">
    <img src="https://img.shields.io/badge/License-Apache%202.0-blue.svg" alt="License" />
  </a>
  <a href="https://img.shields.io/badge/frontend-React%20%2B%20Vite-61DAFB">
    <img src="https://img.shields.io/badge/frontend-React%20%2B%20Vite-61DAFB" alt="Frontend" />
  </a>
  <a href="https://img.shields.io/badge/backend-FastAPI-009688">
    <img src="https://img.shields.io/badge/backend-FastAPI-009688" alt="Backend" />
  </a>
  <a href="https://github.com/Forget-C/Jellyfish/actions/workflows/deploy-site.yml">
    <img src="https://github.com/Forget-C/Jellyfish/actions/workflows/deploy-site.yml/badge.svg" alt="Deploy Site" />
  </a>
  <a href="https://github.com/Forget-C/Jellyfish/actions/workflows/ghcr-images.yml">
    <img src="https://github.com/Forget-C/Jellyfish/actions/workflows/ghcr-images.yml/badge.svg" alt="Build and push images" />
  </a>
</p>

<p align="center">
  <a href="../README.md">English</a> ·
  <a href="README.zh.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a>
</p>

AI ショートドラマの制作ワークスペースです。章の本文をシーンに分け、参考素材をそろえ、絵コンテのキャンバスで候補画像を生成します。画面の表示言語は中国語（初期設定）と英語です。

[公式サイト](https://stats.jellyfishai.cc/r/ja-home) · [クイックスタート](#クイックスタート) · [ローカル開発](development/guides/local-development.md) · [❤️ 支援する](#プロジェクトへの支援)

## Jellyfish とは？

<p align="center">
  <a href="https://stats.jellyfishai.cc/r/ja-demo"><img src="img/canvas-walkthrough.gif" width="960" alt="絵コンテ上でカットの説明を確認し、ホームで手紙を読む林夏のフレームをプレビューする様子" /></a>
</p>

Jellyfish はショートドラマの脚本を絵コンテにする制作ツールです。章をシーンに分け、それぞれに人物や場所、小道具の参考画像を選び、絵コンテ上でフレームを生成して見比べられます。デモでは、カットの説明と参考画像をもとに、ホームで手紙を読む林夏の姿を描いています。

## 特長

1. **脚本のシーン分け**　章をシーンに分け、それぞれに対応する原文を確認できます。
2. **共有素材ライブラリ**　俳優、ロケ地、小道具、衣装を複数のプロジェクトで再利用できます。
3. **絵コンテのキャンバス**　カットの説明と参考画像を画像モデルにつなぎ、候補画像を生成して見比べられます。
4. **キャンバスアシスタント**　カットで変えたい箇所を自分の言葉で伝え、修正案を確認してから適用できます。
5. **画像から動画を生成**　同じチャットで静止画を生成し、動画の最初のフレームに使えます。
6. **MCP 連携**　外部の MCP クライアントから自由キャンバスを開いて編集・実行し、生成結果を取得できます。

## スポンサー

<table>
  <tr>
    <td width="32%" align="center" valign="middle">
      <a href="https://stats.jellyfishai.cc/r/ja-apimart">
        <img src="img/apimart.png" alt="APIMart" width="300" />
      </a>
    </td>
    <td valign="middle">
      <strong>本プロジェクトにご協賛いただいた APIMart に感謝します！</strong>APIMart は、AI による画像・動画生成に特化した低価格の API プラットフォームです。GPT-Image-2 は 1 枚あたり 0.0085 米ドルからで、1 ドルで 115 枚以上生成できます。Nano Banana 2 は 1 枚あたり 0.012 米ドルからで、1 ドルで 80 枚以上生成でき、高速かつ長期にわたって安定した画像生成が可能です。画像と動画の両方に対応する共通の非同期 API で、タスクを送信して ID を取得し、コールバックで結果を受け取れます。数万枚の画像をタイムアウトなしで一括処理でき、コードを変更せずにモデルを切り替えられます。月額料金のない従量課金制で、<a href="https://stats.jellyfishai.cc/r/ja-apimart">こちらのリンクから登録</a>すればすぐに利用できます。
    </td>
  </tr>
</table>

## 主な機能

### 章の本文から絵コンテへ

章をシーンに分け、それぞれに対応する本文を確認してから、編集可能な絵コンテを生成します。キャンバスでカットの説明、参考画像、モデルカードをつなぎ、入力を調整しながら候補画像を生成して見比べられます。

<p align="center">
  <a href="../site/static/images/screenshots/home/scene-division.webp"><img src="../site/static/images/screenshots/home/scene-division.webp" width="32%" alt="章の本文に示された2つのシーン" /></a>
  <a href="../site/static/images/screenshots/home/storyboard.webp"><img src="../site/static/images/screenshots/home/storyboard.webp" width="32%" alt="海辺のホームの絵コンテとカットの参考画像" /></a>
  <a href="../site/static/images/docs/canvas/graph.webp"><img src="../site/static/images/docs/canvas/graph.webp" width="32%" alt="画像モデルにつないだテキストカードと右側に表示された生成結果" /></a>
</p>

### カットの修正と動画の生成

カットのカードを選んで変更したい箇所を伝え、アシスタントの修正案を確認してから適用します。生成した画像はキャンバスで拡大して確認できます。チャットではメインモデルが会話を担当し、画像モデルで生成した静止画を動画モデルの最初のフレームに使えます。

<p align="center">
  <a href="img/canvas-assistant-proposal.webp"><img src="img/previews/canvas-assistant.webp" width="32%" alt="選択したカットに対するアシスタントの修正案" /></a>
  <a href="../site/static/images/screenshots/home/generation-preview.webp"><img src="../site/static/images/screenshots/home/generation-preview.webp" width="32%" alt="ホームの明かりの下で手紙を読む林夏の画像をキャンバスで拡大した様子" /></a>
  <a href="img/chat-image-to-video.webp"><img src="img/previews/chat-image-to-video.webp" width="32%" alt="同じチャットで生成した静止画と、それを使った動画" /></a>
</p>

### プロジェクトと参考素材の管理

プロジェクトごとに章とシーンを整理し、章から絵コンテを開けます。共有ライブラリでは俳優、ロケ地、小道具、衣装の素材を複数のプロジェクトで再利用できます。各シーンには人物、場所、小道具の参考画像を選びます。

<p align="center">
  <a href="../site/static/images/docs/chapter/chapter.webp"><img src="img/previews/chapter.webp" width="32%" alt="章の編集画面に表示されたタイトルと脚本の本文" /></a>
  <a href="img/previews/assets.webp"><img src="img/previews/assets.webp" width="32%" alt="素材ライブラリの俳優タブに並ぶ林夏、山道の案内人、無線通信士の画像" /></a>
  <a href="../site/static/images/screenshots/home/object-references.webp"><img src="../site/static/images/screenshots/home/object-references.webp" width="32%" alt="林夏、海辺のホーム、封筒の参考画像カード" /></a>
</p>

### MCP でキャンバスに接続

外部の MCP クライアントから自由キャンバスを読み取り、編集・実行して生成結果を取得できます。 [接続ガイド](../site/content/docs/tools/generation-canvas.md#从-mcp-客户端连接画布)

## クイックスタート

初めてローカル環境で試す場合は、Git をインストールし、Compose プラグインを備えた Docker を起動してから、次のコマンドを実行します。

```bash
git clone https://github.com/Forget-C/Jellyfish.git
cd Jellyfish
cp deploy/compose/.env.example deploy/compose/.env
docker compose --env-file deploy/compose/.env -f deploy/compose/docker-compose.yml up --build -d
```

[Jellyfish](http://localhost:7788) を開き、プロジェクト一覧から[最初のプロジェクトを作成](https://stats.jellyfishai.cc/r/ja-project)します。画像や動画を生成する前に[モデルを設定](https://stats.jellyfishai.cc/r/ja-model)してください。

[デプロイガイド](../site/content/docs/getting-started/docker.md) · [キャンバス MCP](../site/content/docs/tools/generation-canvas.md#从-mcp-客户端连接画布) · [OpenAPI クライアント](development/guides/openapi.md)

## プロジェクトへの支援

### 企業協賛のお問い合わせ

資金、計算資源、モデル API の利用クレジット、テスト環境の提供などを通じて、Jellyfish の開発と保守をご支援いただけます。ご希望の支援内容を[メールでお知らせください](mailto:jellyfishai@163.com)。

### 個人での支援

Jellyfish が作品づくりに役立ちましたら、ぜひ継続的な開発をご支援ください。支援方法は[メールでお問い合わせください](mailto:jellyfishai@163.com)。

## 開発参加と広告掲載

- **開発者の方**　フロントエンドやバックエンドの開発、絵コンテのキャンバスの改善、生成モデルの連携、テストやドキュメントの整備にご参加いただけます。取り組みたい課題や、これまでに手がけた関連作品などをお知らせください。
- **広告主の方**　ショートドラマのクリエイター、映像制作チーム、AI ツールの開発者向けの製品やサービスについて、広告掲載のご相談を承ります。製品の概要、対象となる利用者層、ご希望の掲載形式をお知らせください。

お問い合わせは [jellyfishai@163.com](mailto:jellyfishai@163.com) までお寄せください。件名に「開発参加」または「広告掲載」のいずれかをご記入いただけると幸いです。

## Star History

[![Jellyfish の GitHub スター数の推移](https://api.star-history.com/svg?repos=Forget-C%2FJellyfish&type=Date)](https://www.star-history.com/?repos=Forget-C%2FJellyfish&type=date)

[問題を報告](https://github.com/Forget-C/Jellyfish/issues) · [開発に参加](../site/content/docs/community/contributing.md) · [Apache 2.0 ライセンス](../LICENSE)
