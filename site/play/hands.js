// 盤の上に、2つの手と指を SVG で描く。見た目だけで、判定はしない（判定は rules.js）。
// あなたの手は盤の下から（青緑）、CPU の手は盤の上から（赤紫）伸びる。
const NS = 'http://www.w3.org/2000/svg';
const SHORT = ['親', '人', '中', '薬', '小'];
// 手のひらの中の、指の付け根の横位置（盤の幅に対する割合）。上から見た右手と、向かい合う右手
const BASE_X = [[0.26, 0.38, 0.5, 0.62, 0.74], [0.74, 0.62, 0.5, 0.38, 0.26]];

function el(tag, attrs, parent) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  parent.append(n);
  return n;
}

let drawn = new Set();

/** 新しいゲームでは、前の指を「もう置いた指」と数えない */
export function resetHands() {
  drawn = new Set();
}

/**
 * players: [{ fingers }]、chosen: { player, finger }（これから置く指）
 * 画面の無い所（試験）では何もしない。
 */
export function drawHands(svg, board, players, chosen) {
  if (!document.createElementNS || !board?.clientWidth || !svg) return;
  const w = board.clientWidth;
  const h = board.clientHeight;
  const pad = board.offsetTop; // 盤の上下の、手のひらを置く余白
  const unit = Math.min(w, h) / 6;
  svg.setAttribute('viewBox', `0 ${-pad} ${w} ${h + pad * 2}`);
  svg.replaceChildren();
  const now = new Set();
  const tips = []; // 指先は、どの指の胴よりも上に描く
  players.forEach((p, i) => {
    const side = i === 0 ? 'you' : 'cpu';
    const held = p.fingers.filter((c) => c !== null).length;
    const g = el('g', { class: `hand ${side} strain-${held}` }, svg);
    const edge = i === 0 ? h + pad : -pad; // 画面の端の側
    const dir = i === 0 ? -1 : 1; // 盤へ向かう向き
    const thick = Math.max(12, unit * 0.34);
    el('rect', { class: 'palm', x: w * 0.19, width: w * 0.62, y: i === 0 ? edge - pad * 0.6 : edge, height: pad * 0.6, rx: pad * 0.3 }, g);
    p.fingers.forEach((cell, f) => {
      const x = w * BASE_X[i][f];
      const knuckle = edge + dir * pad * 0.6;
      const isChosen = chosen?.player === i && chosen.finger === f;
      if (cell === null) {
        // 使っていない指は、手のひらから少しだけ出す。次に置く指は伸びて光る
        const len = pad * (isChosen ? 0.55 : 0.2);
        el('line', { class: `stub${isChosen ? ' chosen' : ''}`, x1: x, y1: knuckle, x2: x, y2: knuckle + dir * len, 'stroke-width': thick }, g);
        el('text', { class: 'stub-name', x, y: knuckle - dir * pad * 0.1 }, g).textContent = SHORT[f];
        return;
      }
      const key = `${i}-${f}-${cell}`;
      now.add(key);
      const fresh = drawn.has(key) ? '' : ' fresh';
      const target = board.children[cell];
      const tx = target.offsetLeft - board.offsetLeft + target.offsetWidth / 2;
      const ty = target.offsetTop - board.offsetTop + target.offsetHeight / 2;
      // 指どうしが交差して、絡んで見えるように、付け根からまっすぐ出てから先で曲げる
      const c1y = knuckle + (ty - knuckle) * 0.55;
      const c2x = tx + (x - tx) * 0.35;
      const c2y = ty - dir * unit * 0.9;
      const d = `M ${x} ${knuckle} C ${x} ${c1y}, ${c2x} ${c2y}, ${tx} ${ty}`;
      const finger = el('g', { class: `finger${fresh}` }, g);
      for (const [cls, width] of [['edge', thick + 6], ['skin', thick], ['shine', thick * 0.22]]) el('path', { class: cls, d, 'stroke-width': width, pathLength: 1 }, finger);
      const top = el('g', { class: `hand ${side} strain-${held}` }, svg);
      tips.push(top);
      const tip = el('g', { class: 'tip', transform: `translate(${tx} ${ty})` }, el('g', { class: `finger${fresh}` }, top));
      const r = Math.max(11, unit * 0.27);
      el('circle', { class: 'pad', r }, tip);
      const angle = (Math.atan2(ty - c2y, tx - c2x) * 180) / Math.PI + 90;
      el('ellipse', { class: 'nail', cx: 0, cy: -r * 0.55, rx: r * 0.42, ry: r * 0.34, transform: `rotate(${angle})` }, tip);
      el('text', { class: 'tip-name', y: r * 0.36, 'font-size': r * 1.05 }, tip).textContent = SHORT[f];
    });
  });
  svg.append(...tips);
  drawn = now;
}
