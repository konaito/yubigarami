const PAGE = { cards: "A4 portrait", a4: "A4 portrait", a3: "A3 portrait" };
function select(mode) {
  document.body.dataset.mode = mode;
  // @page は要素で切り替えられないので、style ごと差し替える。
  document.getElementById("page-size").textContent = `@page { size: ${PAGE[mode]}; margin: 8mm; }`;
  for (const b of document.querySelectorAll("[data-select]")) b.setAttribute("aria-pressed", b.dataset.select === mode);
}
for (const b of document.querySelectorAll("[data-select]")) b.addEventListener("click", () => select(b.dataset.select));
document.getElementById("print").addEventListener("click", () => window.print());
select("cards");
