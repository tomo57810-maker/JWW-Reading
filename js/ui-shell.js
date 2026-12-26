// 画面の外枠: メニュー、いまのコマンドの表示、携帯の分類の切り替え、キー操作、操作の一覧。
// メニューの項目は、画面にある同じボタンを押すのと同じ(target)。無いものだけ、ここで行う(run)。
import { decorate, icon } from "./icons.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

const tool = (name) => `#tools [data-tool="${name}"]`;
/** メニューの中身。free: 図面を開いていなくても使える。 */
const MENUS = [
  { label: "ファイル", items: [
    { label: "図面を開く", icon: "open", target: "#file", free: true },
    { label: "最近の図面", icon: "recent", target: "#recent-btn", free: true },
    { label: "OneDriveから開く", icon: "cloud", target: "#od-btn", free: true },
    "-",
    { label: "保存", icon: "save", target: "#t-save", key: "Ctrl+S" },
    { label: "書き出し(PDF・DXF)", icon: "export", target: "#t-export" },
  ] },
  { label: "編集", items: [
    { label: "戻る(取り消し)", icon: "undo", target: "#t-undo", key: "Esc" },
    "-",
    { label: "範囲選択", icon: "range", target: tool("select"), key: "Y" },
    { label: "移動", icon: "move", target: '[data-cmd="move"]', key: "M" },
    { label: "複写", icon: "copy", target: '[data-cmd="copy"]', key: "C" },
    { label: "消去", icon: "erase", target: tool("erase"), key: "D" },
    { label: "複線", icon: "offset", target: tool("offset"), key: "F" },
    { label: "コーナー", icon: "corner", target: tool("corner"), key: "V" },
    { label: "伸縮", icon: "trim", target: tool("trim"), key: "T" },
    "-",
    { label: "線・文字の色を変える", icon: "color", run: "color" },
    { label: "図面を固定する", icon: "lock", target: "#t-lock" },
  ] },
  { label: "表示", items: [
    { label: "全体", icon: "fit", target: "#fit", key: "Home" },
    { label: "拡大", icon: "zoomin", run: "zoomIn", key: "PageUp" },
    { label: "縮小", icon: "zoomout", run: "zoomOut", key: "PageDown" },
    { label: "前の表示に戻す(前倍率)", icon: "back", run: "zoomBack" },
    "-",
    { label: "平面図(2D)", icon: "view2d", target: '[data-view-btn="2d"]' },
    { label: "立体(3D)", icon: "iso", target: '[data-view-btn="3d"]' },
    { label: "2Dと3Dを並べる", icon: "split", target: '[data-view-btn="split"]' },
    "-",
    { label: "レイヤの一覧", icon: "layers", target: "#layers-btn" },
  ] },
  { label: "作図", items: [
    { label: "線", icon: "line", target: tool("line"), key: "H" },
    { label: "矩形", icon: "rect", target: tool("rect"), key: "B" },
    { label: "円", icon: "circle", target: tool("circle"), key: "E" },
    { label: "矢印", icon: "arrow", target: tool("arrow") },
    { label: "文字", icon: "text", target: tool("ctext"), key: "A" },
  ] },
  { label: "測定・書込み", items: [
    { label: "寸法を測る", icon: "dim", target: tool("dim"), key: "S" },
    { label: "面積を測る", icon: "area", target: tool("area") },
    { label: "ルートの長さを測る", icon: "route", target: tool("route") },
    "-",
    { label: "基準点", icon: "mark", target: tool("mark") },
    { label: "赤ペン", icon: "pen", target: tool("pen") },
    { label: "コメント", icon: "comment", target: tool("text") },
  ] },
  { label: "3D", items: [
    { label: "壁を自動で起こす", icon: "wall", target: '#v3d-bar [data-auto="wall"]' },
    { label: "配管・機器を自動で起こす", icon: "pipe", target: '#v3d-bar [data-auto="pipe"]' },
    { label: "壁を1枚ずつ起こす", icon: "wall", target: tool("wall") },
    { label: "配管を1本ずつ起こす", icon: "pipe", target: tool("pipe") },
    "-",
    { label: "表示する種類(配管・機器など)", icon: "layers3", run: "show" },
    { label: "壁を透明にする", icon: "xray", run: "clear" },
    { label: "回す・動かす速さ", icon: "speed", run: "speed" },
  ] },
  { label: "設定", items: [
    { label: "背景の白・黒を切り替え", icon: "theme", target: "#theme", free: true },
    { label: "3Dの速さ", icon: "speed", run: "speed" },
    { label: "保存の仕方", icon: "save", target: "#t-export" },
  ] },
  { label: "ヘルプ", items: [{ label: "操作の一覧(マウス・キー)", icon: "help", run: "help", free: true }] },
];

const MOUSE = [
  ["左クリック", "自由な位置に点を打つ (L)"],
  ["右クリック", "近くの端点・中点に合わせる (R)"],
  ["両ボタンを押して右下へ", "囲んだ所を拡大"],
  ["両ボタンを押して左上へ", "縮小"],
  ["両ボタンを押して右上へ", "全体を表示"],
  ["両ボタンを押して左下へ", "前の表示に戻す"],
  ["両ボタンを同時にクリック", "その位置を画面の中央へ"],
  ["ホイール", "回すと拡大・縮小、押して動かすと画面が動く"],
];
const TOUCH = [
  ["タップ", "近くの端点に合わせて点を打つ"],
  ["長押し", "自由な位置に点を打つ"],
  ["2本指", "拡大・縮小、画面を動かす"],
  ["右から左へ払う", "いまのコマンドをやめる"],
];
const MORE_KEYS = [["矢印キー", "画面を動かす"], ["Delete", "選んだ図形を消す"]];

/**
 * @param {object} o
 * @param {import("./viewer.js").Viewer} o.viewer
 * @param {object} o.toolkit setupTools の戻り値
 */
export function setupShell({ viewer, toolkit }) {
  decorate();
  const wide = matchMedia("(min-width: 1000px)");
  const isOpen = () => Boolean(viewer.model);
  const actions = {
    zoomIn: () => viewer.zoomStep(1.5),
    zoomOut: () => viewer.zoomStep(1 / 1.5),
    zoomBack: () => viewer.backView(),
    speed: () => toolkit.three.openSpeed(),
    show: () => toolkit.three.openShow(),
    clear: () => toolkit.three.openClear(),
    color: () => {
      if (toolkit.tools.mode !== "select") document.querySelector(tool("select")).click();
      $("t-color").click();
    },
    help: () => showHelp(),
  };
  $("z-in").addEventListener("click", actions.zoomIn);
  $("z-out").addEventListener("click", actions.zoomOut);
  $("z-back").addEventListener("click", actions.zoomBack);
  const run = (it) => {
    if (!it.free && !isOpen()) return;
    if (it.run) actions[it.run]();
    else document.querySelector(it.target)?.click();
  };

  // ---- メニュー(幅の広い画面は、上に並べる。狭い画面は、☰ の中) ----
  const bar = $("menubar"), drawer = $("drawer");
  let openAt = -1;
  const itemButton = (it, done) => {
    const b = el("button", { type: "button", className: "mi", disabled: !it.free && !isOpen() }, icon(it.icon), el("span", { className: "mi-name", textContent: it.label }));
    if (it.key) b.append(el("kbd", { textContent: it.key }));
    b.addEventListener("click", () => {
      done();
      run(it);
    });
    return b;
  };
  const closeMenu = () => {
    openAt = -1;
    delete document.body.dataset.menu;
    bar.querySelector(".menu-pop")?.remove();
    for (const b of bar.children) b.setAttribute("aria-expanded", "false");
  };
  const openMenu = (i) => {
    closeMenu();
    openAt = i;
    document.body.dataset.menu = "open";
    const btn = bar.children[i];
    btn.setAttribute("aria-expanded", "true");
    const pop = el("div", { className: "menu-pop" }, ...MENUS[i].items.map((it) => (it === "-" ? el("hr") : itemButton(it, closeMenu))));
    pop.style.left = `${btn.offsetLeft}px`;
    bar.append(pop);
  };
  MENUS.forEach((m, i) => {
    const b = el("button", { type: "button", className: "mb", textContent: m.label });
    b.setAttribute("aria-expanded", "false");
    b.addEventListener("click", () => (openAt === i ? closeMenu() : openMenu(i)));
    b.addEventListener("pointerenter", (ev) => ev.pointerType === "mouse" && openAt >= 0 && openAt !== i && openMenu(i));
    bar.append(b);
  });
  document.addEventListener("pointerdown", (ev) => openAt >= 0 && !bar.contains(ev.target) && closeMenu(), true);
  wide.addEventListener("change", closeMenu);
  $("menu-btn").addEventListener("click", () => {
    const close = () => drawer.close();
    $("drawer-body").replaceChildren(...MENUS.map((m) => el("section", {}, el("h3", { textContent: m.label }), ...m.items.filter((it) => it !== "-").map((it) => itemButton(it, close)))));
    drawer.showModal();
    $("drawer-body").scrollTop = 0;
  });
  // 枠の外を押したら閉じる
  drawer.addEventListener("click", (ev) => ev.target === drawer && drawer.close());
  drawer.querySelector("[data-close]").addEventListener("click", () => drawer.close());

  // ---- 操作の一覧 ----
  const help = $("help");
  function showHelp() {
    const table = (title, rows) => el("section", {}, el("h3", { textContent: title }), el("dl", {}, ...rows.flatMap(([a, b]) => [el("dt", { textContent: a }), el("dd", { textContent: b })])));
    const keys = MENUS.flatMap((m) => m.items).filter((it) => it.key).map((it) => [it.key, it.label]);
    const parts = [table("マウス(Jw_cadと同じ)", MOUSE), table("指(携帯・タブレット)", TOUCH), table("キー", [...keys, ...MORE_KEYS])];
    if (!matchMedia("(pointer: fine)").matches) parts.unshift(parts.splice(1, 1)[0]); // 指で使う端末は、指の説明を先に
    $("help-body").replaceChildren(...parts);
    help.showModal();
    $("help-body").scrollTop = 0;
  }
  help.querySelector("[data-close]").addEventListener("click", () => help.close());

  // ---- キー(割り当ては、Jw_cadの標準と同じ) ----
  const byKey = new Map(MENUS.flatMap((m) => m.items).filter((it) => it.key).map((it) => [it.key.toLowerCase(), it]));
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && openAt >= 0) return void closeMenu();
    if (!isOpen() || ev.altKey || document.querySelector("dialog[open]")) return;
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") {
      ev.preventDefault();
      $("t-save").click();
      return;
    }
    if (ev.ctrlKey || ev.metaKey || ev.isComposing || ev.key === "Escape") return;
    // 選択肢の数の欄に居るときも、英字のキーならコマンドを始める(数の欄には、英字は要らない)
    const inNumber = ev.target instanceof HTMLInputElement && ev.target.type === "number" && Boolean(ev.target.closest("#ctrl")) && /^[a-z]$/i.test(ev.key);
    if (inNumber) ev.target.blur();
    else if (ev.target instanceof Element && ev.target.closest("input, textarea, select, [contenteditable]")) return;
    const step = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[ev.key];
    const on3d = toolkit.three.view === "3d";
    if (step && !on3d) {
      const k = ev.shiftKey ? 0.1 : 0.4;
      viewer.panBy(step[0] * viewer.canvas.clientWidth * k, step[1] * viewer.canvas.clientHeight * k);
    } else {
      const it = byKey.get(ev.key.toLowerCase());
      if (!it || (on3d && it.run)) return;
      run(it);
    }
    ev.preventDefault();
  });

  // ---- いまのコマンドの名前と、携帯の分類 ----
  const tools = $("tools"), tabs = [...tools.querySelectorAll("[data-tab]")];
  const showTab = (name) => {
    tools.dataset.tab = name;
    for (const t of tabs) t.setAttribute("aria-selected", String(t.dataset.tab === name));
  };
  for (const t of tabs) t.addEventListener("click", () => showTab(t.dataset.tab));
  showTab("edit");
  let current = null;
  const sync = () => {
    const b = [...tools.querySelectorAll("[data-tool], [data-cmd]")].find((x) => x.getAttribute("aria-pressed") === "true");
    if (!b || b === current) return;
    current = b;
    $("guide").classList.toggle("news", !isOpen()); // コマンドを選んだら、知らせより指示を優先する
    $("cmd").replaceChildren(icon(b.dataset.icon), el("span", { textContent: b.querySelector("span:last-child").textContent }));
    const sec = b.closest("[data-sec]");
    if (sec) showTab(sec.dataset.sec);
  };
  document.addEventListener("jww:sync", sync);
  sync();

  // 携帯: 図面を開いたとき・失敗したときなどの知らせを、案内の行に、しばらく出す
  const guide = $("guide");
  let timer = 0;
  new MutationObserver(() => {
    clearTimeout(timer);
    guide.classList.toggle("news", Boolean($("status").textContent));
    timer = setTimeout(() => guide.classList.toggle("news", !isOpen()), 7000);
  }).observe($("status"), { childList: true, characterData: true, subtree: true });
}
