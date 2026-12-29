// site/play の実際の画面で ?seed=13 の対局を操作し、字幕と印を付けて録画する。
// 使い方は README.md。要るもの: Node 22 以上、ffmpeg、Chrome、Noto Sans JP（OFL）
import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const { CHROME, CAPTION_FONT } = process.env;
assert.ok(CHROME && CAPTION_FONT, 'CHROME と CAPTION_FONT を指定する');
const SITE = fileURLToPath(new URL('../../site', import.meta.url));
const OUT = process.env.OUT ?? mkdtempSync(join(tmpdir(), 'howto-'));
const FRAMES = join(OUT, 'frames');
rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(FRAMES, { recursive: true });
const W = 390, APP = 715, H = 845, DPR = 2;

const STAGE = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Cap; src: url(/__font.ttf); font-weight: 100 900; }
html,body { margin:0; width:${W}px; height:${H}px; overflow:hidden; background:#05030f; }
iframe { border:0; width:${W}px; height:${APP}px; display:block; }
#cap { box-sizing:border-box; height:${H - APP}px; border-top:4px solid #ffd23f; display:flex; align-items:center; justify-content:center; text-align:center; font:700 21px/1.55 Cap; color:#fff; white-space:pre; }
.ring { position:fixed; box-sizing:border-box; border:4px solid #fff; outline:4px solid #ff2d55; border-radius:12px; pointer-events:none; animation:p .8s infinite alternate; }
.tap { position:fixed; width:54px; height:54px; margin:-27px; border-radius:50%; background:#ffffffaa; border:3px solid #ff2d55; pointer-events:none; animation:t .6s forwards; }
@keyframes p { to { outline-width:8px; } } @keyframes t { from { transform:scale(.4); } to { transform:scale(1.2); opacity:0; } }
</style><iframe src="/play/?seed=13"></iframe><div id="cap"></div>`;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/__stage.html') return res.writeHead(200, { 'content-type': 'text/html' }).end(STAGE);
  if (path === '/__font.ttf') return res.end(readFileSync(CAPTION_FONT));
  let file = resolve(SITE, `.${path}`);
  if (path.endsWith('/')) file = join(file, 'index.html');
  if (!file.startsWith(SITE + sep) || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': `${TYPES[extname(file)] ?? 'application/octet-stream'}; charset=utf-8` }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), 'howto-chrome-'));
const chrome = spawn(CHROME, ['--headless=new', `--force-device-scale-factor=${DPR}`, '--window-size=500,1000', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--mute-audio', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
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
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text);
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
  const APPDOC = `document.querySelector('iframe').contentDocument`;
  const app = (body) => js(`((d) => { ${body} })(${APPDOC})`);
  const until = async (cond, ms = 20000) => {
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
  await sleep(500);
  await js(`document.fonts.load('700 21px Cap', 'あ字').then((f) => { if (!f.length) throw new Error('字幕のフォントを読めない'); })`);
  await until(`d?.getElementById('start') && !d.getElementById('start').disabled`);
  await app(`localStorage.setItem('yubigarami-se', '0'); localStorage.setItem('yubigarami-bgm', '0')`);

  const frames = [];
  onFrame = ({ data, sessionId, metadata }) => {
    const file = join(FRAMES, `${String(frames.length).padStart(5, '0')}.jpg`);
    writeFileSync(file, Buffer.from(data, 'base64'));
    frames.push({ t: metadata.timestamp * 1000, file });
    send('Page.screencastFrameAck', { sessionId });
  };
  await send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: W * DPR, maxHeight: H * DPR });
  const t0 = Date.now();
  const captions = [];
  const showBoard = () => app(`d.getElementById('table').scrollIntoView({ block: 'end' })`);
  const showPanel = () => app(`d.getElementById('timebar').scrollIntoView({ block: 'start' })`);
  const unmark = () => js(`document.querySelectorAll('.ring').forEach((e) => e.remove())`);
  /** sel に当たる要素を囲む。複数なら全部 */
  const mark = async (...sels) => {
    await unmark();
    const rects = await app(`const els = ${JSON.stringify(sels)}.flatMap((s) => [...d.querySelectorAll(s)]);
      els[0]?.scrollIntoView({ block: els[0].closest('#table') ? 'center' : 'nearest' });
      return els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });`);
    assert.ok(rects.length, `印を付ける先が無い: ${sels}`);
    await js(`for (const [x, y, w, h] of ${JSON.stringify(rects)}) { const e = document.createElement('div'); e.className = 'ring';
      e.style.cssText = 'left:' + (x - 3) + 'px;top:' + (y - 3) + 'px;width:' + (w + 6) + 'px;height:' + Math.min(h + 6, ${APP} - y + 3) + 'px'; document.body.append(e); }`);
  };
  const say = async (text, seconds, ...sels) => {
    captions.push({ at: (Date.now() - t0) / 1000, seconds, text });
    await js(`document.getElementById('cap').textContent = ${JSON.stringify(text)}`);
    const fits = await js(`(() => { const c = document.getElementById('cap'); return c.scrollWidth <= c.clientWidth && c.scrollHeight <= c.clientHeight; })()`);
    assert.ok(fits, `字幕がはみ出す: ${text}`);
    assert.ok(await app(`return d.querySelector('header').scrollWidth <= d.documentElement.clientWidth && d.getElementById('se-toggle').getBoundingClientRect().right <= d.documentElement.clientWidth`), 'ヘッダーがはみ出す');
    if (sels.length) await mark(...sels);
    else await unmark();
    await sleep(seconds * 820);
  };
  const click = async (find) => {
    await unmark();
    await until(find);
    const [x, y] = await app(`const e = ${find}; e.scrollIntoView({ block: 'nearest' }); d.defaultView.__hit = false; e.addEventListener('click', () => { d.defaultView.__hit = true; }, { once: true }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
    await js(`(() => { const e = document.createElement('div'); e.className = 'tap'; e.style.left = '${x}px'; e.style.top = '${y}px'; document.body.append(e); setTimeout(() => e.remove(), 650); })()`);
    await sleep(350);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    assert.ok(await app('return d.defaultView.__hit'), `押せていない: ${find}`);
    await sleep(300);
  };
  const button = (label) => `[...d.querySelectorAll('button')].find((b) => b.textContent.startsWith(${JSON.stringify(label)}) && b.offsetParent)`;
  const place = async () => {
    const label = await app(`return d.querySelector('#board button.open').getAttribute('aria-label')`);
    const cell = `d.querySelector('#board button[aria-label=${JSON.stringify(label)}]')`;
    await showBoard();
    await click(cell);
    await sleep(400);
    await click(cell);
  };
  const type = async (word) => {
    await app(`const i = d.getElementById('word'); d.getElementById('timebar').scrollIntoView({ block: 'start' }); i.focus(); i.select();`);
    for (const c of word) {
      await send('Input.insertText', { text: c });
      await sleep(300);
    }
    await mark('#word', '#preview');
  };
  const panelSays = (t) => `d.getElementById('panel').textContent.includes(${JSON.stringify(t)})`;
  const line = (t) => `[...d.querySelectorAll('#panel ul li')].find((l) => l.textContent.includes(${JSON.stringify(t)}))`;
  const markLine = async (text, seconds, needle) => {
    await app(`${line(needle)}.setAttribute('data-mark', '1')`);
    await say(text, seconds, '#panel li[data-mark]');
    await app(`d.querySelectorAll('#panel li[data-mark]').forEach((l) => l.removeAttribute('data-mark'))`);
  };

  // 1手番目: あなた
  await say('しりとりで相手の指を追いつめる\n対戦ゲーム「ゆびがらみ」', 3.5);
  await say('CPU との実際の対局で説明します\n8周して、点が多い方の勝ち', 3.5);
  await click(button('CPU と遊ぶ'));
  await until(button('使わずに時計を返す'));
  await sleep(2200);
  await say('まん中の大きな字が「受けた字」\n最初は始まり札の「な」', 3.8, '.center .letter');
  const finger = await app(`return d.querySelector('#panel p b').textContent`);
  await say(`使う指はサイコロで決まる\nこの番は「${finger}」`, 3.5, '#panel p b');
  await say('光るマスは「な」の組で\nこの指が届くマス', 3.8, '#board button.open');
  await say('時計を返すと、持ち時間が減り始める\n(画面では60秒。実物は30秒)', 4, '#panel button.primary');
  await click(button('使わずに時計を返す'));
  await say('光るマスを2回押して指を置く\n置いた指は、もう離せない', 3, '#board button.open');
  await place();
  await sleep(1200);
  await say('指を置いたまま\n「な」で始まる名詞を言う(打つ)', 2.2, '#word');
  await type('なす');
  await say('最後の字「す」が、相手の\n言葉の頭と指の行き先になる', 4.5, '#preview');
  await click(button('言う'));
  await until(button('伏せない'));
  await say('札を1枚、伏せて渡せる\n「しばり」は次の言葉が4文字以上', 4.5, '#panel button:nth-of-type(n+2)');
  await click(button('「しばり」を伏せる'));
  await showBoard();

  // 2手番目: CPU
  await say('CPU の番。伏せ札をめくると「しばり」\n置くのは「す」の さ の組', 3.5);
  await until(button('次へ'));
  await markLine('CPU は4文字の「すわっぷ」で返した\n次の字は「ぷ」', 4.5, 'すわっぷ');
  await click(button('次へ'));

  // 3手番目: あなた。6の目は指を選ぶ
  await until(button('親指'));
  await markLine('CPU の伏せ札は守り札の「なかま」\n何も起きない。これが「はったり」', 4.8, 'はったり');
  await say('サイコロの6は、好きな指を選べる', 3, '#panel button');
  await click(button('親指'));
  await until(button('使わずに時計を返す'));
  await say('受けた「ぷ」は は の組\n濁点や丸は外して始めてもよい', 4.2, '#board button.open');
  await click(button('使わずに時計を返す'));
  await place();
  await sleep(700);
  await type('ふね');
  await sleep(900);
  await click(button('言う'));
  await until(button('伏せない'));
  await say('守り札を伏せて渡すのも手\n相手には中身が見えない', 3.8, '#panel button:nth-of-type(n+2)');
  await click(button('「なかま」を伏せる'));
  await showBoard();

  // 4手番目: CPU が崩れる
  await say('CPU の番。こちらが伏せた「なかま」も\nめくると、ただのはったり', 3.5);
  await until(button('次へ'));
  await markLine('CPU は言葉が間に合わず「崩れ」\n指を全部失う', 4.2, '崩れた');
  await say('時間切れ、指が届かない、\n「ん」で終わる言葉などが「崩れ」', 4.2);
  await say('崩れると、字を渡した側に点\n指の数(置く1本も数える)の分で\n2から4点。今回は2点', 5.2, '.plate.you .pts');
  await click(button('次へ'));

  // 5手番目: あなた。ほどく、渡せない字
  await until(button('ほどく'));
  await sleep(600);
  await say('指が2本以上なら、番の初めに\n「ほどく」と指を離して点にできる', 4.5, '#panel button');
  await say('2本で2点、3本で5点、4本で9点\nためるほど大きいが、苦しくなる', 5, '#panel p:not(.todo)');
  await click(button('ほどく'));
  await say('2点を獲得。指は全部自由になった', 3.2, '.plate.you');
  await until(button('使わずに時計を返す'));
  await say('相手が崩れた次の番は\n始まり札から。今回は「き」', 3.5, '.center .letter');
  await click(button('使わずに時計を返す'));
  await place();
  await sleep(500);
  await type('きつね');
  await sleep(500);
  await click(button('言う'));
  await until(panelSays('渡せません'));
  await say('直近3回に渡った字で終わる言葉は\n使えない。言い直す', 4.8, '#panel .banned', '#panel .msg');
  await type('きのこ');
  await sleep(700);
  await click(button('言う'));
  await until(button('伏せない'));
  await say('これを繰り返して8周\n点が多い方の勝ち', 3.8, '.plate.you .pts', '.plate.cpu .pts');
  await say('ためて、ほどいて、相手を崩す\nさあ、遊んでみよう', 3.8);

  const end = Date.now();
  await send('Page.stopScreencast');
  const log = await app(`return [...d.querySelectorAll('#log li')].map((l) => l.textContent).reverse()`);
  for (const t of ['あなた「なす」', 'CPU「すわっぷ', 'あなた「ふね」', 'CPUが崩れた（言葉が間に合わない）→ あなたに2点', 'あなたが2本ほどいて 2点', 'あなた「きのこ」'])
    assert.ok(log.some((l) => l.includes(t)), `台本とずれた: ${t}\n${log.join('\n')}`);
  assert.deepEqual(errors, []);
  ws.close();

  const list = frames.map((f, i) => `file '${f.file}'\nduration ${((frames[i + 1]?.t ?? end) - f.t) / 1000}`).join('\n') + `\nfile '${frames.at(-1).file}'\n`;
  writeFileSync(join(OUT, 'frames.txt'), list);
  writeFileSync(join(OUT, 'captions.json'), JSON.stringify(captions, null, 1));
  writeFileSync(join(OUT, 'log.txt'), log.join('\n'));
  const video = join(SITE, 'assets/howto.mp4');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', join(OUT, 'frames.txt'), '-vf', 'fps=15,scale=720:1560:flags=lanczos:in_range=full:out_range=tv,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '26', '-an', '-movflags', '+faststart', video]);
  const posterAt = captions.find((c) => c.text.startsWith('光るマスは')).at + 1;
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-ss', String(posterAt), '-i', video, '-frames:v', '1', '-vf', 'scale=360:780', '-q:v', '5', join(SITE, 'assets/howto-poster.jpg')]);
  console.log(`frames ${frames.length}, ${((end - t0) / 1000).toFixed(1)}s, OUT ${OUT}`);
} finally {
  chrome.kill();
  server.close();
}
