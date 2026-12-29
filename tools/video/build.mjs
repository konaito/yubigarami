// ナレーションを合成し、site/play の実際の画面で決めた対局を操作して録り、音を重ねて横長の動画を作る。
// 使い方と要るものは README.md。
import { createServer } from 'node:http';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, existsSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { plan } from './plan.mjs';

const { CHROME, CAPTION_FONT, VOICEVOX_DL, VOICEVOX_PYTHON } = process.env;
assert.ok(CHROME && CAPTION_FONT && VOICEVOX_DL && VOICEVOX_PYTHON, 'CHROME、CAPTION_FONT、VOICEVOX_DL、VOICEVOX_PYTHON を指定する');
const HERE = fileURLToPath(new URL('.', import.meta.url));
const SITE = fileURLToPath(new URL('../../site', import.meta.url));
const OUT = process.env.OUT ?? mkdtempSync(join(tmpdir(), 'howto-'));
const FRAMES = join(OUT, 'frames');
const VOICE = join(OUT, 'voice');
rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(FRAMES, { recursive: true });

// ---- ナレーション ----
const scenes = JSON.parse(readFileSync(join(HERE, 'scenes.json'), 'utf8'));
const lines = scenes.flatMap((s) => s.say.map((text, i) => ({ id: `${s.id}-${i}`, text, reading: s.reading?.[i] ?? null, kana: s.kana?.[i] ?? null })));
writeFileSync(join(OUT, 'lines.json'), JSON.stringify(lines));
execFileSync(VOICEVOX_PYTHON, ['-I', join(HERE, 'tts.py'), join(OUT, 'lines.json'), '--out', VOICE], { stdio: 'inherit' });
const voice = JSON.parse(readFileSync(join(VOICE, 'durations.json'), 'utf8'));
const seconds = Object.fromEntries(voice.lines.map((l) => [l.id, l.seconds]));

// ---- 画面 ----
const W = 1280, H = 720, GAME = 800, DPR = 1, LINE_GAP = 0.15, TAIL = 0.45, SILENT_HOLD = 4;
const esc = (s) => s.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);
const STAGE = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Cap; src: url(/__font.ttf); font-weight: 100 900; }
html,body { margin:0; width:${W}px; height:${H}px; overflow:hidden; background:#05030f; }
iframe { border:0; position:absolute; left:0; top:0; width:${GAME}px; height:${H}px; }
#side { position:absolute; left:${GAME}px; top:0; width:${W - GAME}px; height:${H}px; box-sizing:border-box; border-left:4px solid #ffd23f; padding:20px 24px 44px; font-family:Cap; color:#fff; background:#100b26; overflow:hidden; }
#chapter { display:inline-block; font:700 20px/1.4 Cap; color:#100b26; background:#ffd23f; border-radius:99px; padding:2px 14px; }
h1 { font:900 33px/1.35 Cap; margin:14px 0 16px; word-break:auto-phrase; }
h2 { font:700 19px/1.3 Cap; margin:0 0 4px; color:#7fe7ff; }
p { font:600 27px/1.45 Cap; margin:0 0 18px; line-break:strict; word-break:auto-phrase; }
#credit { position:absolute; left:${GAME + 28}px; bottom:12px; font:500 17px Cap; color:#c9c2ee; }
.ring { position:fixed; box-sizing:border-box; border:4px solid #fff; outline:4px solid #ff2d55; border-radius:12px; pointer-events:none; animation:p .8s infinite alternate; }
.tap { position:fixed; width:54px; height:54px; margin:-27px; border-radius:50%; background:#ffffffaa; border:3px solid #ff2d55; pointer-events:none; animation:t .6s forwards; }
@keyframes p { to { outline-width:8px; } } @keyframes t { from { transform:scale(.4); } to { transform:scale(1.2); opacity:0; } }
</style><iframe src="/play/?seed=SEED"></iframe>
<div id="side"><span id="chapter"></span><h1 id="title"></h1><h2>いま</h2><p id="now"></p><h2>なぜ</h2><p id="why"></p><h2>あなたなら</h2><p id="you"></p></div>
<div id="credit">ナレーション ${esc(voice.credit)}</div>
<div id="rings"></div>
<script>
let targets = [];
const frame = document.querySelector('iframe'), rings = document.getElementById('rings');
const find = () => targets.flatMap(([sel, has]) => [...(frame.contentDocument?.querySelectorAll(sel) ?? [])].filter((e) => !has || e.textContent.includes(has)));
const boxes = () => find().map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height && r.bottom > 0 && r.top < ${H})
  .map((r) => [r.left - 3, Math.max(0, r.top - 3), r.width + 6, Math.min(r.height + 6, ${H} - Math.max(0, r.top - 3))]);
(function follow() {
  const want = boxes();
  while (rings.children.length > want.length) rings.lastChild.remove();
  while (rings.children.length < want.length) rings.append(Object.assign(document.createElement('div'), { className: 'ring' }));
  want.forEach(([x, y, w, h], i) => Object.assign(rings.children[i].style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' }));
  requestAnimationFrame(follow);
})();
</script>`;

// 録画のときだけ隠す。ページの見出し、凡例、出典、全部の記録
const RECORD_CSS = 'header, footer, .legend, #watch-intro, #hand ~ section { display: none !important; } body { padding-top: 6px; } #table { padding: 34px 0; }';

const match = JSON.parse(readFileSync(join(HERE, 'match.json'), 'utf8'));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
let pcm = null;
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/__pcm') {
    const parts = [];
    req.on('data', (d) => parts.push(d)).on('end', () => { pcm = Buffer.concat(parts); res.end(); });
    return;
  }
  if (path === '/__stage.html') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(STAGE.replace('SEED', match.seed));
  if (path === '/__font.ttf') return res.end(readFileSync(CAPTION_FONT));
  let file = resolve(SITE, `.${path}`);
  if (path.endsWith('/')) file = join(file, 'index.html');
  if (!file.startsWith(SITE + sep) || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': `${TYPES[extname(file)] ?? 'application/octet-stream'}; charset=utf-8` }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const profile = mkdtempSync(join(tmpdir(), 'howto-chrome-'));
const chrome = spawn(CHROME, ['--headless=new', `--force-device-scale-factor=${DPR}`, `--window-size=${W},${H + 200}`, `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--mute-audio', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const starts = [];
const chapters = [];
let duration, zero;
try {
  const portFile = join(profile, 'DevToolsActivePort');
  while (!existsSync(portFile) || !readFileSync(portFile, 'utf8').includes('\n')) await sleep(100);
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const waiting = new Map();
  const errors = [];
  let onFrame;
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Page.screencastFrame') onFrame(m.params);
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  };
  const send = (method, params = {}) => new Promise((ok, ng) => {
    waiting.set(++id, (m) => (m.error ? ng(new Error(`${method}: ${m.error.message}`)) : ok(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  const js = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${expression}: ${r.exceptionDetails.exception?.description}`);
    return r.result.value;
  };
  const app = (body) => js(`((w, d) => { ${body} })(document.querySelector('iframe').contentWindow, document.querySelector('iframe').contentDocument)`);
  const until = async (cond, ms = 25000) => {
    const end = Date.now() + ms;
    while (!(await app(`return !!(${cond})`))) {
      assert.ok(Date.now() < end, `待っても出ない: ${cond}\n${await app("return d.getElementById('panel').textContent")}`);
      await sleep(100);
    }
  };

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 0, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/__stage.html` });
  await sleep(600);
  await js(`document.fonts.load('600 27px Cap', 'あ字').then((f) => { if (!f.length) throw new Error('字幕のフォントを読めない'); })`);
  await until(`d?.getElementById('start') && !d.getElementById('start').disabled`);
  await app(`const c = d.createElement('style'); c.textContent = ${JSON.stringify(RECORD_CSS)}; d.head.append(c); w.confirm = () => true; const t = d.getElementById('opt-time'); t.value = '90';`);

  const frames = [];
  onFrame = ({ data, sessionId, metadata }) => {
    const file = join(FRAMES, `${String(frames.length).padStart(5, '0')}.jpg`);
    writeFileSync(file, Buffer.from(data, 'base64'));
    frames.push({ t: metadata.timestamp * 1000, file });
    send('Page.screencastFrameAck', { sessionId });
  };

  const rings = (...targets) => js(`targets = ${JSON.stringify(targets.map((t) => [t].flat()))}`);
  /** 印と対象の位置が合っていることを確かめる。画面は作り直されるので毎回測る */
  const aligned = async (when) => {
    await sleep(120);
    const ok = await js(`(() => { const a = boxes(), b = [...rings.children].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top]; });
      return a.length === b.length && a.every(([x, y], i) => Math.abs(x - b[i][0]) < 2 && Math.abs(y - b[i][1]) < 2); })()`);
    assert.ok(ok, `印がずれている: ${when}`);
  };
  const click = async (find) => {
    await until(find);
    const [x, y] = await app(`const e = ${find}; e.scrollIntoView({ block: 'nearest' }); w.__hit = false; e.addEventListener('click', () => { w.__hit = true; }, { once: true }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
    await js(`(() => { const e = document.createElement('div'); e.className = 'tap'; e.style.left = '${x}px'; e.style.top = '${y}px'; document.body.append(e); setTimeout(() => e.remove(), 650); })()`);
    await sleep(300);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    assert.ok(await app('return w.__hit'), `押せていない: ${find}`);
    await sleep(250);
    await app('w.scrollTo(0, 0)');
  };
  const button = (label) => `[...d.querySelectorAll('button')].find((b) => b.textContent.startsWith(${JSON.stringify(label)}) && b.offsetParent)`;

  await send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W * DPR, maxHeight: H * DPR });
  await sleep(300);
  const now = () => (Date.now() - zero) / 1000;
  zero = Date.now();

  let current = null;
  /** 右の説明を出し、声を流し始める。done() は声が終わるまで待つ */
  const scene = async (name, ...targets) => {
    if (current) await current();
    const s = scenes.find((x) => x.id === name);
    assert.ok(s, `場面が無い: ${name}`);
    const shown = { ...s, chapter: s.chapter ?? chapters.at(-1).label };
    for (const key of ['chapter', 'title', 'now', 'why', 'you']) await js(`document.getElementById('${key}').textContent = ${JSON.stringify(shown[key])}`);
    assert.ok(await js(`(() => { const e = document.getElementById('you'); return e.getBoundingClientRect().bottom <= ${H - 40}; })()`), `説明がはみ出す: ${name}`);
    await rings(...targets);
    let at = now() + 0.2;
    if (chapters.at(-1)?.label !== shown.chapter) chapters.push({ t: Math.max(0, Math.floor(at - 0.2)), label: shown.chapter });
    for (let i = 0; i < s.say.length; i++) {
      starts.push({ id: `${name}-${i}`, at, seconds: seconds[`${name}-${i}`] });
      at += seconds[`${name}-${i}`] + LINE_GAP;
    }
    const readable = (s.now + s.why + s.you).length / 9;
    const end = s.say.length ? Math.max(at + TAIL, now() + readable) : now() + SILENT_HOLD;
    current = async () => { await sleep((end - now()) * 1000); await aligned(name); await rings(); current = null; };
  };
  const done = () => current?.();

  const type = async (w) => {
    await until(`d.getElementById('word')`);
    await app(`const i = d.getElementById('word'); i.focus(); i.select();`);
    for (const c of w) {
      await send('Input.insertText', { text: c });
      await sleep(220);
    }
    await aligned(`入力中 ${w}`);
  };
  const cellLabel = (c) => `d.querySelector('#board button[aria-label^="${Math.floor(c / 6) + 1}行${(c % 6) + 1}列"]')`;
  const cellSel = (c) => `#board button[aria-label^="${Math.floor(c / 6) + 1}行${(c % 6) + 1}列"]`;
  const say = async (w) => { await type(w); await sleep(500); await click(button('言う')); };
  const place = async (c) => { await click(cellLabel(c)); await sleep(350); await click(cellLabel(c)); };
  const FINGERS = ['親指', '人差し指', '中指', '薬指', '小指'];
  const steps = [...match.steps];
  const step = (kind) => {
    const x = steps.shift();
    assert.equal(x?.do, kind, `台本と対局の手順がずれた: ${JSON.stringify(x)}`);
    return x;
  };
  const next = async () => { step('next'); await click(button('次へ')); };
  const li = (t) => ['#panel li', t];

  // 0 あなた
  await click(`d.querySelector('.catch')`);
  await scene('intro');
  await done();
  await click(button('CPU と遊ぶ'));
  await until(button('使わずに時計を返す'));
  step('clock');
  await sleep(1200);
  await scene('topic', '.center .letter', ['#panel p', '置く指'], '#board button.open');
  await done();
  await click(button('使わずに時計を返す'));
  let x = step('place');
  await scene('place', cellSel(x.cell));
  await place(x.cell);
  await sleep(1400);
  await rings('#word', '#preview');
  x = step('word');
  await type(x.word);
  await scene('next', '#preview', '#word');
  await done();
  await click(button('言う'));
  await until(button('伏せない'));
  step('pass');
  await scene('cards', '#panel button:nth-of-type(n+2)');
  await done();
  await click(button('「ゆび指定」を伏せる'));

  // 1 CPU。指を選ぶのはあなた
  x = step('designate');
  await until(button(FINGERS[x.finger]));
  await scene('designate', '#panel button', '.plate.cpu');
  await done();
  await click(button(FINGERS[x.finger]));
  await scene('cpu');
  await until(button('次へ'));
  await scene('bluff', li('のえる'));
  await done();
  await next();

  // 2 あなた。6の目、なかま、渡せない字
  x = step('finger');
  await until(button(FINGERS[x.finger]));
  await scene('six', '#panel button', '.center .letter');
  await done();
  await click(button(FINGERS[x.finger]));
  step('clock');
  await until(button('「なかま」を使って'));
  await scene('nakama', '#panel button', '.center .letter');
  await sleep(3500);
  await click(button('「なかま」を使って'));
  await done();
  x = step('place');
  await place(x.cell);
  await sleep(900);
  x = step('ban');
  await say(x.word);
  await until(`d.getElementById('panel').textContent.includes('渡せません')`);
  await scene('ban', '#panel .banned', '#panel .msg');
  await done();
  x = step('word');
  await say(x.word);
  await until(button('伏せない'));
  step('pass');
  await scene('risu', li('りす'), '.center .letter');
  await done();
  await click(button('伏せない'));

  // 3 CPU
  await scene('cpu');
  await until(button('次へ'));
  await sleep(1500);
  await next();

  // 4 あなた。持ち続ける、どこでも
  step('unwind');
  await until(button('持ち続ける'));
  await scene('keep2', '#panel button', '.plate.you .pips');
  await done();
  await click(button('持ち続ける'));
  x = step('clock');
  await until(button('「どこでも」を使って'));
  await sleep(600);
  await click(button('「どこでも」を使って'));
  await scene('dokodemo', '#board button.open');
  await done();
  x = step('place');
  await scene('fune', cellSel(x.cell));
  await place(x.cell);
  await sleep(1200);
  await rings('#word', '#preview');
  x = step('word');
  await type(x.word);
  await done();
  await click(button('言う'));
  await until(button('伏せない'));
  step('pass');
  await sleep(500);
  await click(button('伏せない'));

  // 5 CPU が崩れる
  await scene('cpu');
  await until(button('次へ'));
  await scene('collapse', li('崩れた'), '.plate.you .pts');
  await done();
  await next();

  // 6 あなた。3本、しばり
  step('unwind');
  await until(button('持ち続ける'));
  await scene('keep3', '.center .letter', '.plate.you .pips');
  await sleep(4000);
  await click(button('持ち続ける'));
  await done();
  step('clock');
  await click(button('使わずに時計を返す'));
  x = step('place');
  await place(x.cell);
  await sleep(700);
  x = step('word');
  await scene('shibari', '.plate.you .pips');
  await say(x.word);
  await until(button('伏せない'));
  step('pass');
  await rings('#panel button:nth-of-type(n+2)');
  await done();
  await click(button('「しばり」を伏せる'));
  await scene('cpu');

  // 7 CPU
  await until(button('次へ'));
  await scene('cpulong', li('らんきんぐ'));
  await done();
  await next();

  // 8 あなた。必ずほどく、指定された指
  step('unwind');
  await until(button('ほどく（'));
  await scene('force', '#panel button', '.plate.you .pips');
  await done();
  await click(button('ほどく（'));
  await scene('reveal');
  x = step('clock');
  await until(button('使わずに時計を返す'));
  await scene('yubime', li('指を指定'), ['#panel p', '置く指']);
  await sleep(5000);
  await click(button('使わずに時計を返す'));
  let y = step('place');
  await place(y.cell);
  await sleep(700);
  y = step('word');
  await say(y.word);
  await until(button('伏せない'));
  await done();
  step('pass');
  await click(button('伏せない'));

  // 9 CPU。「次へ」を押すと次の番の指定が始まるので、押さずに終える
  await scene('cpulast');
  await until(button('次へ'));
  await sleep(3500);
  step('next');
  await scene('outro', '.plate.you .pts');
  await done();
  await sleep(800);

  assert.equal(steps.length, 0, `使っていない手順がある: ${JSON.stringify(steps)}`);
  await send('Page.stopScreencast');
  duration = now();

  const log = await app(`return [...d.querySelectorAll('#log li')].map((l) => l.textContent).reverse()`);
  for (const e of plan(match.seed, match.pick).log) {
    if (e.type === 'word') assert.ok(log.some((l) => l.includes(`「${e.word}`)), `対局がずれた: ${e.word}\n${log.join('\n')}`);
    if (e.type === 'unwind') assert.ok(log.some((l) => l.includes(`${e.count}本ほどいて`)), `対局がずれた: ほどき ${e.count}`);
    if (e.type === 'collapse') assert.ok(log.some((l) => l.includes('崩れた')), '対局がずれた: 崩れ');
  }
  writeFileSync(join(OUT, 'log.txt'), log.join('\n'));
  assert.deepEqual(errors, []);

  // ---- ゲームの音を記録から作り直す。0秒は録画の始まり ----
  await js(`(async () => {
    const A = document.querySelector('iframe').contentWindow.yubigaramiSound;
    const entries = A.log();
    const origin = entries[0].at - (entries[0].wall - ${zero});
    const [l, r] = await A.renderAll(entries, { origin, seconds: ${duration} });
    const out = new Int16Array(l.length * 2);
    for (let i = 0; i < l.length; i++) { out[i * 2] = Math.max(-1, Math.min(1, l[i])) * 32767; out[i * 2 + 1] = Math.max(-1, Math.min(1, r[i])) * 32767; }
    await fetch('/__pcm', { method: 'POST', body: out.buffer });
  })()`);
  const entries = await app(`return w.yubigaramiSound.log()`);
  writeFileSync(join(OUT, 'sound-log.json'), JSON.stringify({ zero, entries }));
  ws.close();

  // 録画の始まりより前のコマは、0秒のコマとして扱う
  const at = frames.map((f) => Math.max(0, (f.t - zero) / 1000));
  const list = frames.map((f, i) => [f, (at[i + 1] ?? duration) - at[i]]).filter(([, d]) => d > 0).map(([f, d]) => `file '${f.file}'\nduration ${d}`);
  writeFileSync(join(OUT, 'frames.txt'), `${list.join('\n')}\nfile '${frames.at(-1).file}'\n`);
} finally {
  chrome.kill();
  server.close();
}
assert.ok(pcm?.length, 'ゲームの音を取り出せない');
writeFileSync(join(OUT, 'game.pcm'), pcm);
writeFileSync(join(OUT, 'timeline.json'), JSON.stringify({ duration, starts, chapters }, null, 1));

// ---- 音を重ねる。声の間はゲームの音を下げる ----
const ffmpeg = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const loudness = (args) => {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...args, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8' });
  const sum = r.stderr.slice(r.stderr.lastIndexOf('Summary:'));
  return { lufs: Number(/I:\s+(-?[\d.]+) LUFS/.exec(sum)[1]), peak: Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(sum)[1]) };
};
const narration = join(OUT, 'narration.wav');
ffmpeg([...starts.flatMap((s) => ['-i', join(VOICE, `${s.id}.wav`)]), '-filter_complex',
  `${starts.map((s, i) => `[${i}]adelay=${Math.round(s.at * 1000)}:all=1[a${i}]`).join(';')};${starts.map((_, i) => `[a${i}]`).join('')}amix=inputs=${starts.length}:normalize=0:duration=longest,apad,atrim=0:${duration},aformat=channel_layouts=stereo`,
  '-ar', '48000', narration]);
const raw = ['-f', 's16le', '-ar', '48000', '-ac', '2', '-i', join(OUT, 'game.pcm')];
const gameGain = -21 - loudness(raw).lufs;
const mix = join(OUT, 'mix.wav');
ffmpeg([...raw, '-i', narration, '-filter_complex',
  `[0]volume=${gameGain.toFixed(2)}dB[g];[1]asplit[v][key];[g][key]sidechaincompress=threshold=0.02:ratio=5:attack=30:release=350[d];[d][v]amix=inputs=2:normalize=0:duration=first,aresample=192000,alimiter=limit=0.79:level=false,aresample=48000`,
  mix]);

const video = join(SITE, 'assets/howto-wide.mp4');
ffmpeg(['-f', 'concat', '-safe', '0', '-i', join(OUT, 'frames.txt'), '-i', mix,
  '-vf', `fps=24,scale=${W * DPR}:${H * DPR}:flags=lanczos:in_range=full:out_range=tv,format=yuv420p`,
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-c:a', 'aac', '-b:a', '128k', '-t', String(duration), '-movflags', '+faststart', video]);
const posterAt = starts.find((s) => s.id === 'topic-0').at + 1;
ffmpeg(['-ss', String(posterAt), '-i', video, '-frames:v', '1', '-vf', 'scale=960:540', '-q:v', '4', join(SITE, 'assets/howto-wide.jpg')]);

const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const buttons = chapters.map((c) => `<button type="button" data-seek="${c.t}">${clock(c.t)} ${c.label}</button>`).join('\n  ');
for (const page of ['index.html', 'play/index.html']) {
  const file = join(SITE, page);
  const html = readFileSync(file, 'utf8');
  assert.ok(html.includes('<!-- chapters -->'), `区切りを書く場所が無い: ${page}`);
  writeFileSync(file, html.replace(/<!-- chapters -->[\s\S]*?<!-- \/chapters -->/, `<!-- chapters -->\n  ${buttons}\n  <!-- /chapters -->`));
}

const size = statSync(video).size;
const report = { duration, bytes: size, voice: voice.voice, credit: voice.credit, gameAlone: loudness(raw), gameGainDb: gameGain, final: loudness(['-i', video]), chapters, OUT };
writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 1));
console.log(report);
assert.ok(size <= 20e6, `大きすぎる: ${size}`);
