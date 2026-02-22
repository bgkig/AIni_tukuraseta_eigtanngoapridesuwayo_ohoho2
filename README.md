# 英単語アプリ

このリポジトリは、英単語学習アプリを **GitHub Pages で公開できる構成** にしたものです。

## 使い方（ローカルAPIサーバー）

```bash
npm install
npm start
```

`http://localhost:3000` を開くと利用できます。

## 使い方（静的サイト / GitHub Pages）

GitHub Pages では Node サーバーを実行できないため、
`public/data/units.json` を使ってフロント側で `/api/*` 相当のデータを生成します。

### 静的データ生成

```bash
npm run build:data
```

このコマンドは `output/all_word_entries_complete.json` から
`public/data/units.json` を生成します。

## 自動デプロイ

`main` ブランチに push すると、`.github/workflows/deploy-pages.yml` により
`public/` が GitHub Pages にデプロイされます。

公開URL（プロジェクトPages）は通常:

- `https://bgkig.github.io/AIni_tukuraseta_eigtanngoapridesuwayo_ohoho2/`

## 補足

- `output/` は大きいため `.gitignore` で除外しています。
- 再生成したい場合はローカルに `output/all_word_entries_complete.json` が必要です。
