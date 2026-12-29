import argparse, json, os, re, subprocess, tempfile, wave
from pathlib import Path

from voicevox_core.blocking import Onnxruntime, OpenJtalk, Synthesizer, VoiceModelFile

HERE = Path(__file__).resolve().parent
DL = Path(os.environ["VOICEVOX_DL"])


def load_lines(path):
    text = Path(path).read_text(encoding="utf-8")
    if path.endswith(".json"):
        items = json.loads(text)
    else:
        items = []
        for raw in text.splitlines():
            if raw.strip():
                shown, _, reading = raw.partition("\t")
                items.append({"text": shown, "reading": reading or None})
    if not items:
        raise SystemExit(f"no lines in {path}")
    for i, item in enumerate(items, 1):
        item.setdefault("id", f"{i:03d}")
        if not re.fullmatch(r"[\w\-]+", item["id"]):
            raise SystemExit(f"bad id: {item['id']}")
    if len({x["id"] for x in items}) != len(items):
        raise SystemExit("duplicate id")
    return items


def measure(files):
    with tempfile.NamedTemporaryFile("w", suffix=".txt") as lst:
        lst.write("".join(f"file '{f.resolve()}'\n" for f in files))
        lst.flush()
        log = subprocess.run(
            ["ffmpeg", "-hide_banner", "-nostats", "-f", "concat", "-safe", "0", "-i", lst.name,
             "-af", "ebur128=peak=true", "-f", "null", "-"],
            capture_output=True, text=True, check=True).stderr
    summary = log[log.rindex("Summary:"):]
    lufs = float(re.search(r"I:\s+(-?[\d.]+) LUFS", summary)[1])
    peak = float(re.search(r"Peak:\s+(-?[\d.]+) dBFS", summary)[1])
    return lufs, peak


def seconds(path):
    with wave.open(str(path)) as w:
        return round(w.getnframes() / w.getframerate(), 3)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("lines")
    p.add_argument("--out", required=True)
    p.add_argument("--config", default=str(HERE / "voice.json"))
    p.add_argument("--voice")
    args = p.parse_args()

    cfg = json.loads(Path(args.config).read_text(encoding="utf-8"))
    name = args.voice or cfg["voice"]
    voice = cfg["voices"][name]
    items = load_lines(args.lines)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    ort = Onnxruntime.load_once(filename=str(next(DL.glob("ort/*/lib/libvoicevox_onnxruntime.dylib"))))
    synth = Synthesizer(ort, OpenJtalk(str(next(DL.glob("dict/open_jtalk_dic_*/")))))
    with VoiceModelFile.open(str(DL / "vvm" / voice["vvm"])) as model:
        synth.load_voice_model(model)

    raw_dir = tempfile.TemporaryDirectory()
    raws, rows = [], []
    for item in items:
        sid = voice["style_id"]
        if item.get("kana"):
            q = synth.create_audio_query_from_kana(item["kana"], sid)
        else:
            q = synth.create_audio_query(item.get("reading") or item["text"], sid)
        q.speed_scale = item.get("speed", cfg["speed"])
        q.pitch_scale = cfg["pitch"]
        q.intonation_scale = cfg["intonation"]
        raw = Path(raw_dir.name) / f"{item['id']}.wav"
        raw.write_bytes(synth.synthesis(q, sid))
        raws.append(raw)
        rows.append({"id": item["id"], "text": item["text"], "reading": item.get("reading"),
                     "kana": q.kana or item.get("kana"), "file": f"{item['id']}.wav"})

    lufs, peak = measure(raws)
    gain = cfg["target_lufs"] - lufs
    limit = 10 ** ((cfg["max_true_peak"] - 0.5) / 20)
    chain = f"volume={gain:.2f}dB,aresample=192000,alimiter=limit={limit:.4f}:level=false:latency=true"
    for raw, row in zip(raws, rows):
        dst = out / row["file"]
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(raw),
                        "-af", chain, "-ar", "48000", "-c:a", "pcm_s16le", str(dst)], check=True)
        row["seconds"] = seconds(dst)
    final_lufs, final_peak = measure([out / r["file"] for r in rows])
    result = {"voice": name, "credit": voice["credit"], "gain_db": round(gain, 2),
              "lufs": final_lufs, "true_peak_dbfs": final_peak, "lines": rows}
    (out / "durations.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    for r in rows:
        print(f"{r['file']}\t{r['seconds']}\t{r['text']}\t{r['kana']}")
    print(f"voice={name} lufs={final_lufs} true_peak={final_peak} gain={gain:.2f}dB credit={voice['credit']}")


if __name__ == "__main__":
    main()
