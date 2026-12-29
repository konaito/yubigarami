# ゆびがらみ（yubigarami）

しりとりで相手の指を追いつめる、実物で遊ぶボードゲーム。2〜8人（2〜4組）、15〜30分（見積もり。未計測）。

**試作中です。ゲームのバランスは未検証で、試遊もしていません。**

- 紹介サイト: <https://konaito.github.io/yubigarami/>
- CPU と遊ぶ: <https://konaito.github.io/yubigarami/play/>

## どんなゲームか

言葉を言うには、受け取った文字の行のマスに指を置く。置いた指は離せず、言葉の最後の文字が次の組の「指の行き先」と「言葉の頭」になる。指が増えるほど点が大きく、苦しくなる。

## 目的

実物で遊べるボードゲームを設計し、ゲームバランスを Lean 4 で検証する。

## 現状

- ルールの下書き 0.2 がある。
- **バランスは Lean では未検証。試遊もしていない。**
- 模擬対戦の値は、仮の失敗確率を使い、盤の位置を見ない簡略モデルのもの。
- 基準のうち2つ（C3b、C3c）は未計算。前の途中の試行では C3c などに不合格が出ている（[設計の記録](design/03_design_log.md) 第10節）。

## 中身

| ファイル | 内容 |
|---|---|
| [design/01_rulebook.md](design/01_rulebook.md) | ルールブック（遊ぶ人はこれだけ読めばよい） |
| [design/02_components.md](design/02_components.md) | 盤面とコンポーネントの仕様、試作の手順 |
| [design/03_design_log.md](design/03_design_log.md) | 検討した案、直した点、模擬対戦の値、未解決のこと |
| [design/04_lean_criteria.md](design/04_lean_criteria.md) | Lean で確かめる性質と合格基準（固定） |
| [design/05_playtest.md](design/05_playtest.md) | 試遊のチェック項目 |
| [design/06_cpu_play.md](design/06_cpu_play.md) | ブラウザの CPU 対戦で決めたこと |
| [design/07_ui.md](design/07_ui.md) | 画面の見た目、演出、音の決め方 |
| [design/sim4.c](design/sim4.c) | 模擬対戦のプログラム（証明ではない） |
| [site/](site/) | 紹介サイト（ビルド不要の静的な HTML） |

Lean 4 のプロジェクトと検証結果のまとめは、まだ無い。

## サイト

手元で見る:

```sh
python3 -m http.server 8000 --directory site
```

`main` への push で、GitHub Actions（[pages.yml](.github/workflows/pages.yml)）が `site/` を GitHub Pages に公開する。Actions の画面から手で流し直すこともできる。リポジトリの設定の Pages で、公開元を「GitHub Actions」にしておく。

ルール、盤、札の内容は `design/01`・`design/02` が元。変えたときは `site/` の `index.html`、`rules.html`、`print.html`、`assets/board.js` も直す。

## 開発の決まり

- 文書は日本語で書く。
- Lean の証明に `sorry` と独自の `axiom` を使わない。
- `native_decide` を使う場合は、使っている場所を文書に書く。
- Lean のモデルとルールブックの数値を一致させる。
- Lean のプロジェクトを作った後は、`lake build` で確認する。
- 公開される前提で書く。個人のメールアドレス、手元のパス、秘密の情報を書かない。
