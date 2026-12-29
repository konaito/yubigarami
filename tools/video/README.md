# 遊び方の動画を作り直す

`site/assets/howto.mp4` とポスター画像 `howto-poster.jpg` は、このフォルダのスクリプトで作る。
`site/play/?seed=13` を画面の幅 390px で開き、実際の画面を操作して録る。画面は作り物に差し替えていない。
足しているのは、字幕の帯、見る所を囲む枠、押した所の丸だけ。

## 要るもの

- Node 22 以上
- ffmpeg
- Chrome（専用の一時プロファイルを headless で起動する）
- Noto Sans JP の可変フォントの TTF（[配布元](https://fonts.google.com/noto/specimen/Noto+Sans+JP)）

## 手順

```sh
CHROME=<Chrome の実行ファイル> CAPTION_FONT=<NotoSansJP の TTF> node tools/video/record.mjs
```

約2分で撮り終わる。途中のコマと字幕の時刻は一時フォルダに残る（`OUT=<フォルダ>` で指定できる）。
撮り終えたら、動画を全部見るか、字幕ごとに画像を切り出して読む。

次のときはスクリプトが止まる。

- 押したはずのボタンが押されていない
- 字幕かヘッダーが画面の幅からはみ出す
- 対局の記録が台本と違う
- 字幕のフォントを読めない

## 台本を変える

対局の中身は乱数の種と操作で決まる。`game.js`、`cpu.js`、`rules.js`、辞書を変えると、同じ種でも対局が変わる。
種を選び直すときは次のコマンドを使う。画面を開かずに、同じ順で対局を進めて探す。

```sh
node tools/video/plan.mjs        # 場面がそろう種の候補
node tools/video/plan.mjs 13     # その種の操作と記録
```

種を変えたら、`record.mjs` の操作と字幕も直す。

## 素材

- 字幕のフォントは Noto Sans JP。ライセンスは SIL Open Font License 1.1（フォントの name テーブルの記載）。動画に焼き込むだけで、フォントのファイルは入れていない
- 画面の文字と絵文字は、録った端末のフォントで描かれる
- 音と曲は入れていない
