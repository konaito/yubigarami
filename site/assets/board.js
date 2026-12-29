// 盤と組の定義は design/02_components.md 第1節と一致させる。
const GROUPS = {
  "あ": { color: "#d32f2f", bg: "#fdecec", mark: '<circle cx="50" cy="50" r="42"/>' },
  "か": { color: "#e8710a", bg: "#fff0e0", mark: '<path d="M50 8 94 88H6Z"/>' },
  "さ": { color: "#e0b400", bg: "#fff9d6", mark: '<path d="M12 12h76v76H12z"/>' },
  "た": { color: "#2e7d32", bg: "#e8f5e9", mark: '<path d="M50 4 94 50 50 96 6 50Z"/>' },
  "な": { color: "#1e9fd6", bg: "#e3f6fd", mark: '<path d="m50 4 11.5 33H96L68 57.5 79 92 50 71 21 92 32 57.5 4 37h34.500Z"/>' },
  "は": { color: "#1a46b8", bg: "#e7ecfa", mark: '<path d="M36 6h28v30h30v28H64v30H36V64H6V36h30Z"/>' },
  "ま": { color: "#7b1fa2", bg: "#f4e8f8", mark: '<path d="M50 91C18 66 5 50 5 32 5 18 16 9 28 9c9 0 18 5 22 14 4-9 13-14 22-14 12 0 23 9 23 23 0 18-13 34-45 59Z"/>' },
  "ら": { color: "#795548", bg: "#f2ece9", mark: '<path d="M62 6a45 45 0 1 0 30 68A38 38 0 0 1 62 6Z"/>' },
};
const BOARD = ["なあかさまな", "またらはたあ", "さは空空らか", "から空空はさ", "あたはらたま", "なまさかあな"];

function markSvg(group, cls) {
  const g = GROUPS[group];
  return `<svg class="${cls || ""}" viewBox="0 0 100 100" fill="${g.color}" aria-hidden="true">${g.mark}</svg>`;
}

function cellHtml(ch) {
  if (ch === "空") return '<div class="cell empty" aria-label="空き地"></div>';
  return `<div class="cell" style="background:${GROUPS[ch].bg}" aria-label="${ch}の組">` +
    `<span class="flip">${ch}</span>${markSvg(ch)}<span>${ch}</span></div>`;
}

// data-board="all" は盤全体。"行,列"（0 か 3）はそこから 3×3 の分割。
for (const el of document.querySelectorAll("[data-board]")) {
  const part = el.dataset.board;
  const [r, c] = part === "all" ? [0, 0] : part.split(",").map(Number);
  const n = part === "all" ? 6 : 3;
  el.innerHTML = BOARD.slice(r, r + n).map((row) => [...row].slice(c, c + n).map(cellHtml).join("")).join("");
}
for (const el of document.querySelectorAll("[data-mark]")) el.innerHTML = markSvg(el.dataset.mark, "mark");
