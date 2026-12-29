# 遊び方の動画を作り直す

`site/assets/howto-wide.mp4` とポスター画像 `howto-wide.jpg` は、このフォルダのスクリプトで作る。
`site/play/?seed=263` を開き、実際の画面を操作して録る。画面は作り物に差し替えていない。
左の800pxが遊ぶ画面、右が説明の欄（1280x720）。

録画のときだけ、次を変える。

- ページの見出し、凡例、出典、全部の記録、始めの画面の動画ボタンを隠し、盤の上下の余白を詰める
- 1手番の時間を90秒にする（画面の設定にある値）
- 崩れの確認の問いは自動で「はい」にする（この台本では出ない）
- 見る所を囲む枠と、押した所の丸を重ねる。枠は毎フレーム対象を測り直す

## 要るもの

- Node 22 以上と ffmpeg
- Chrome（専用の一時プロファイルを headless で起動する）
- Noto Sans JP の可変フォントの TTF（[配布元](https://fonts.google.com/noto/specimen/Noto+Sans+JP)）
- [VOICEVOX CORE](https://github.com/VOICEVOX/voicevox_core) 0.17 の Python 版が入った Python
- 次を置いたフォルダ。`ort/`（VOICEVOX の ONNX Runtime）、`dict/`（Open JTalk の辞書）、`vvm/0.vvm`（音声モデル）

エンジン、辞書、音声モデルはリポジトリに入れない。

## 作り直す

```sh
CHROME=<Chrome の実行ファイル> CAPTION_FONT=<NotoSansJP の TTF> \
VOICEVOX_DL=<上のフォルダ> VOICEVOX_PYTHON=<Python> node tools/video/build.mjs
```

ナレーションの合成、録画、音の重ね合わせ、区切りのボタンの書き換えまでを1回で行う。約10分かかる。
`OUT=<フォルダ>` を付けると、途中のコマ、声、`report.json`（長さ、大きさ、音量）が残る。

次のときはスクリプトが止まる。

- 押したはずのボタンが押されていない
- 説明の文章が欄からはみ出す
- 枠と対象の位置がずれた
- 対局の手順か記録が台本と違う
- 動画が20MBを超える

## 声と文章を差し替える

- 声は `voice.json` の `voice` を変えて、上のコマンドを流す。場面の長さは声の長さから決まる。声を変えたら、サイトと動画のクレジット、[利用条件の記録](../../design/07_ui.md)も直す
- CPU が動く間などの短い場面は `say` を空にする。声は流さず、次の場面まで右に出す
- 読み上げる文は `scenes.json` の `say`。読み違える行は `reading`（かなの表記を直した文）か `kana`（アクセントの指定）を足す
- 作り直したら、出力される読み（カナの列）を全部読む。字の「は」「へ」、「は行」、「組」「崩れ」「札」、「1本」「3本」を特に見る

## 対局を変える

対局の中身は、乱数の種と自分の操作で決まる。`game.js`、`cpu.js`、`rules.js`、辞書を変えると対局が変わる。

```sh
node tools/video/plan.mjs          # 4つの場面がそろう対局を探して match.json に書く
node tools/video/plan.mjs 263 4    # 種と選び方を指定して手順を表示する
```

`match.json` を変えたら、`build.mjs` の操作と `scenes.json` の文章も直す。

## 素材

- 説明の字のフォントは Noto Sans JP。ライセンスは SIL Open Font License 1.1（フォントの name テーブルの記載）。動画に焼き込むだけで、フォントのファイルは入れていない
- 画面の文字と絵文字は、録った端末のフォントで描かれる
- BGM と効果音は `site/play/synth.js` が合成する音。音の素材ファイルは無い
- 声は `VOICEVOX:四国めたん`
