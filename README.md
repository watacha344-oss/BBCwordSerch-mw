# BBC単語検索

BBCの記事から、調べたい英単語を含む例文を探すWebアプリ(PWA)です。一度開けば、オフラインでも検索できます。

## しくみ

1. GitHub Actions(`.github/workflows/fetch-bbc.yml`)が3時間ごとに `scripts/fetch-articles.mjs` を動かし、新しい記事を集める
2. 記事を `data/YYYY-MM.json` に、取得した月(UTC)ごとに分けて保存する。すでに保存した文と同じ文は入れない
3. push を受けて Vercel が公開する
4. アプリは `data/index.json` の版(`v`)を見て、変わった月だけ取り直す。ほかの月は端末に保存したものを使う

古い月は、消しても15,000件以上残るときだけ、月ごとまとめて消します(`MIN_ARTICLES`)。

## ファイル

| ファイル | 内容 |
|---|---|
| `index.html` | 画面と起動アニメーション |
| `search-worker.js` | 記事データの読み込みと端末への保存、文の区切り、検索(画面とは別のスレッドで動く) |
| `service-worker.js` | 画面のオフライン対応 |
| `scripts/fetch-articles.mjs` | 記事の取得 |
| `scripts/store.mjs` | 重複の削除、月別の保存、分割前の `articles.json` からの移行 |

## テスト

```
node tests/store.test.mjs
node tests/search.test.mjs
node tests/security.test.mjs
```

## フォント

題字には Newsreader Bold Italic(© The Newsreader Project Authors、SIL Open Font License 1.1)から必要な文字だけを抜き出して、`index.html` に入れています。
