import { init } from "../vendor/ezjww.mjs";
import { DRAWING_NAME_RE, loadModel } from "./load-drawing.js";
import { explainNotDrawing } from "./drawing.js";
import { Viewer } from "./viewer.js";
import { LayerPanel } from "./layer-panel.js";
import { LayerBar } from "./layer-bar.js";
import { OneDriveDialog } from "./onedrive-dialog.js";
import { CLIENT_ID, EXPLORER_HOSTS } from "./config.js";
import { countDragged, describePayload, fetchDrawing, pickDrawingUrl, pickDrawingUrls, remoteDrawing } from "./remote-drop.js";
import { setupTools } from "./app-tools.js";
import { setupShell } from "./ui-shell.js";
import { setupBackGuard } from "./back-guard.js";
import { LocalAnnotationStorage, fingerprintOf, storageKey } from "./annotations.js";
import { FileLibrary } from "./library.js";

setupBackGuard(() => document.body.dataset.menu && document.dispatchEvent(new Event("pointerdown"))); // 携帯の「戻る」で閉じない(開いているメニューだけ閉じる)

const $ = (id) => document.getElementById(id);
const els = {
  file: $("file"), name: $("name"), fit: $("fit"), layersBtn: $("layers-btn"), theme: $("theme"),
  stage: $("stage"), canvas: $("canvas"), empty: $("empty"), busy: $("busy"), status: $("status"),
  panel: $("panel"), panelClose: $("panel-close"), allOn: $("all-on"), allOff: $("all-off"),
  search: $("layer-search"), list: $("layer-list"), showEmpty: $("show-empty"),
};

const state = { model: null, fileName: "", key: null, dark: false };
const viewer = new Viewer(els.canvas);
const storage = new LocalAnnotationStorage();
const library = new FileLibrary(storage);
const layerPanel = new LayerPanel({
  list: els.list,
  search: els.search,
  showEmpty: els.showEmpty,
  onChange: (hidden) => {
    viewer.setHiddenLayers(hidden);
    toolkit.layersChanged();
    scheduleViewSave();
    layerBar.refresh();
  },
  // 「書込」を押したレイヤが、以後に描き足す図形・取り込む図形の入れ先になる
  onWrite: (layer) => setWriteLayer(layer),
});

/** 書込レイヤ(描き足す図形・取り込む図形の入れ先)を変える。レイヤ一覧・レイヤバーの両方から使う。 */
function setWriteLayer(layer, group = null) {
  if (!state.model || layer.key === null) return;
  state.model.writeLayer = { key: layer.key, color: layer.color ?? 7 };
  state.model.writeGroup = group?.index ?? layer.group ?? state.model.writeGroup;
  layerPanel.show(layer.key); // 隠れているレイヤなら、表示にする
  layerPanel.render();
  layerBar.refresh();
  updateWriteChip();
  scheduleViewSave();
  setStatus(`書込レイヤを「${layer.label} ${layer.name || "(名前なし)"}」にしました`);
}

// ---- 右のレイヤバー(Jw_cadと同じ 0〜F)と、ステータスバーの書込レイヤ ----
const layerBar = new LayerBar({
  root: $("lbar"),
  getModel: () => state.model,
  getHidden: () => layerPanel.hidden,
  setVisible: (keys, visible) => {
    const h = new Set(layerPanel.hidden);
    for (const k of keys) visible ? h.delete(k) : h.add(k);
    layerPanel.setHidden([...h]);
  },
  setWrite: (layer, group) => setWriteLayer(layer, group),
  openList: () => { els.panel.hidden = false; },
});
const wlChip = $("wl-chip");
function updateWriteChip() {
  const w = state.model?.writeLayer;
  const l = w && state.model.groups.flatMap((g) => g.layers).find((x) => x.key === w.key);
  wlChip.textContent = l ? `[${l.label || "書込"}] ${l.name || ""}`.trim() : "[書込なし]";
}
wlChip.addEventListener("click", () => { els.panel.hidden = !els.panel.hidden; });
const lbarToggle = $("lbar-toggle");
lbarToggle.addEventListener("click", () => {
  const on = document.querySelector(".work").classList.toggle("lbar-on");
  lbarToggle.setAttribute("aria-pressed", String(on));
});

const toolkit = setupTools({
  viewer,
  getModel: () => state.model,
  getFileName: () => state.fileName,
  storage,
  ensureLayerVisible: (key) => layerPanel.show(key),
});

// ---- 表示位置(拡大・移動)と、隠したレイヤを、図面ごとに端末へ残す(保存ボタンとは別。開き直したときに、同じ見え方に戻すため) ----
let viewTimer = 0;
function scheduleViewSave() {
  if (!state.key) return;
  clearTimeout(viewTimer);
  viewTimer = setTimeout(saveView, 800);
}
function saveView() {
  if (!state.key || !state.model) return;
  const { s, tx, ty } = viewer.view;
  storage.set(`view:${state.key}`, { s, tx, ty, hidden: [...layerPanel.hidden], write: state.model.writeLayer?.key ?? null }, "meta");
}
const zoomChip = $("zoom-chip");
viewer.onChange = (view) => {
  scheduleViewSave();
  if (state.model) zoomChip.textContent = `×${((view.s * 25.4) / 96).toFixed(2)}`; // 用紙の原寸を1とした、表示の倍率
};
viewer.onLongPress = () => setStatus("長押し: 自由点(吸着しません)。指を離すと、その位置に点を指示します");
document.addEventListener("visibilitychange", () => {
  if (document.hidden) saveView();
});
window.addEventListener("pagehide", saveView);

const wasmReady = init().catch((err) => {
  setStatus(`読み込み部品の準備に失敗しました: ${err.message}`);
  throw err;
});

function setStatus(text) {
  els.status.textContent = text;
}

async function openFile(file, { fromLibrary = false } = {}) {
  els.busy.hidden = false;
  try {
    await wasmReady;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const reason = explainNotDrawing(bytes);
    if (reason) {
      setStatus(reason);
      return;
    }
    const t0 = performance.now();
    const { model, isDxf } = await loadModel(file.name, bytes);
    const ms = Math.round(performance.now() - t0);
    const key = storageKey(await fingerprintOf(file.name, bytes));
    saveView(); // 開いていた図面の表示位置を、切り替える前に残す
    // 図面の控えを端末に残す(アプリを閉じても、続きから開けるように)
    const kept = fromLibrary ? await library.touch(key) : await library.remember(key, file.name, bytes);
    state.model = model;
    state.fileName = file.name;
    state.key = key;
    layerPanel.setModel(model);
    // 前回の、隠したレイヤと表示位置を呼び戻す
    const view = await storage.get(`view:${key}`, "meta");
    // 前回の書込レイヤ(いまもあるレイヤなら)
    if (view?.write && model.groups.some((g) => g.layers.some((l) => l.key === view.write))) {
      const wl = model.groups.flatMap((g) => g.layers).find((l) => l.key === view.write);
      model.writeLayer = { key: wl.key, color: wl.color ?? model.writeLayer?.color ?? 7 };
    }
    if (view?.hidden) layerPanel.setHidden(view.hidden.filter((k) => model.groups.some((g) => g.layers.some((l) => l.key === k))));
    viewer.setModel(model, new Set(layerPanel.hidden));
    els.name.textContent = els.name.title = file.name;
    await toolkit.onOpened(model, file, bytes, key);
    els.empty.hidden = true;
    $("sb-tools").hidden = false;
    layerPanel.render(); // 書込レイヤの印を、呼び戻した書込レイヤに合わせる
    layerBar.refresh();
    updateWriteChip();
    viewer.fit(); // ツールバーやレイヤバーが出て、図面の表示領域が変わったので合わせ直す
    if (view && Number.isFinite(view.s) && Number.isFinite(view.tx) && Number.isFinite(view.ty)) {
      viewer.view = { s: view.s, tx: view.tx, ty: view.ty };
      viewer.redraw();
    }
    els.fit.disabled = false;
    els.layersBtn.disabled = false;
    const unsupportedKinds = model.unsupportedTypes?.length ? `(${model.unsupportedTypes.join("・")})` : "";
    const unsupported = model.unsupported.length ? ` / 未対応の図形 ${model.unsupported.length}個${unsupportedKinds}は表示していません` : "";
    const dxfNote = isDxf ? ` / DXFとして読み込み(単位 ${model.unitScale === 1 ? "mm" : `×${model.unitScale}でmmに換算`})` : "";
    const keptNote = kept ? "" : " / この図面は、端末に控えを残せませんでした(次回は、開き直してください)";
    setStatus(`図形 ${model.entities.length.toLocaleString()}個 / レイヤ ${model.layerCount} / 読み込み ${ms}ms${dxfNote}${unsupported}${keptNote}`);
  } catch (err) {
    setStatus(`開けませんでした: ${err?.message ?? err}`);
  } finally {
    els.busy.hidden = true;
  }
}

// ---- 最近の図面(端末に控えがあるもの) ----
const recent = { dialog: $("recent"), list: $("recent-list") };

async function showRecent() {
  const items = await library.list();
  recent.list.replaceChildren();
  if (items.length === 0) {
    const li = document.createElement("li");
    li.className = "layer-none";
    li.textContent = "控えのある図面は、まだありません";
    recent.list.append(li);
  }
  for (const it of items) {
    const li = document.createElement("li");
    const open = document.createElement("button");
    open.type = "button";
    open.className = "od-item";
    const name = document.createElement("span");
    name.className = "od-name";
    name.textContent = it.name;
    const info = document.createElement("span");
    info.className = "lcount";
    info.textContent = `${(it.size / 1024 / 1024).toFixed(1)} MB · ${new Date(it.openedAt).toLocaleDateString("ja-JP")}`;
    const icon = document.createElement("span");
    icon.className = "od-icon";
    icon.textContent = "📐";
    open.append(icon, name, info);
    open.addEventListener("click", async () => {
      const rec = await library.load(it.key);
      recent.dialog.close();
      if (rec) openFile(new File([rec.bytes], rec.name), { fromLibrary: true });
    });
    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn small";
    del.textContent = "削除";
    del.addEventListener("click", async () => {
      if (!confirm(`「${it.name}」の控えを、この端末から削除します。注釈・図形の編集の保存も、あわせて削除されます。よろしいですか?`)) return;
      await library.remove(it.key);
      await storage.delete(it.key);
      await storage.delete(`draft:${it.key}`);
      await storage.delete(`view:${it.key}`, "meta");
      showRecent();
    });
    const row = document.createElement("div");
    row.style.display = "flex";
    row.style.gap = "8px";
    row.style.alignItems = "center";
    open.style.flex = "1";
    row.append(open, del);
    li.append(row);
    recent.list.append(li);
  }
  if (!recent.dialog.open) recent.dialog.showModal();
}
$("recent-btn").addEventListener("click", showRecent);
recent.dialog.querySelector("[data-recent-close]").addEventListener("click", () => recent.dialog.close());

els.file.addEventListener("change", () => {
  const f = els.file.files[0];
  if (f) openFile(f);
  els.file.value = "";
});
const oneDrive = new OneDriveDialog({ dialog: $("od"), onOpenFile: (file) => openFile(file), defaultClientId: CLIENT_ID });
$("od-btn").addEventListener("click", () => oneDrive.open());
// サインインの画面遷移から戻ってきたときは、続きの画面を自動で開く
if (/[#&](code|error)=/.test(location.hash)) oneDrive.open();

els.fit.addEventListener("click", () => viewer.showAll());
setupShell({ viewer, toolkit });
els.layersBtn.addEventListener("click", () => { els.panel.hidden = !els.panel.hidden; });
els.panelClose.addEventListener("click", () => { els.panel.hidden = true; });
els.allOn.addEventListener("click", () => layerPanel.setAll(true));
els.allOff.addEventListener("click", () => layerPanel.setAll(false));
els.theme.addEventListener("click", () => {
  state.dark = !state.dark;
  document.documentElement.dataset.theme = state.dark ? "dark" : "light";
  viewer.setDark(state.dark);
});

// ---- ドラッグ&ドロップ: 画面のどこにドロップしても開く(ブラウザが、ファイルを直接開いてしまうのを防ぐ) ----
// ファイルそのもの、または、別の窓のエクスプローラーが渡すファイルのアドレス(text/uri-list)
const hasFiles = (ev) => {
  if ([...(ev.dataTransfer?.types ?? [])].includes("Files") || $("wa").open || $("pa").open) return (ev.dataTransfer?.types?.length ?? 0) > 0; // ファイルは、入力欄の上でも受け取る(ブラウザが開いてしまうのを防ぐ)
  if (ev.target instanceof Element && ev.target.closest("input, textarea, [contenteditable]")) return false; // 入力欄への文字のドロップは、入力欄に任せる
  return (ev.dataTransfer?.types?.length ?? 0) > 0;
};
const payloadTexts = (dt) => {
  const get = (t) => { try { return dt.getData(t) || ""; } catch { return ""; } };
  return { "application/x-fb-drawings": get("application/x-fb-drawings"), "text/uri-list": get("text/uri-list"), "text/plain": get("text/plain"), "text/html": get("text/html") };
};
let dragDepth = 0;
window.addEventListener("dragenter", (ev) => {
  if (!hasFiles(ev)) return;
  ev.preventDefault();
  dragDepth += 1;
  els.stage.classList.add("drag");
  for (const id of ["wa", "pa"]) $(id).classList.add("drag");
  if (dragDepth === 1) setStatus(`ドラッグを検知しました(形式: ${[...ev.dataTransfer.types].join(", ")})`);
});
window.addEventListener("dragover", (ev) => {
  if (!hasFiles(ev)) return;
  ev.preventDefault();
  ev.dataTransfer.dropEffect = "copy";
});
window.addEventListener("dragleave", (ev) => {
  if (!hasFiles(ev)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    els.stage.classList.remove("drag");
    for (const id of ["wa", "pa"]) $(id).classList.remove("drag");
  }
});
window.addEventListener("drop", (ev) => {
  dragDepth = 0;
  els.stage.classList.remove("drag");
  for (const id of ["wa", "pa"]) $(id).classList.remove("drag");
  if (!hasFiles(ev)) return; // ファイルでないもの(文字・リンクなど)は、ここでは扱わない
  ev.preventDefault();
  const toWalls = $("wa").open || $("pa").open; // 「壁を自動で起こす」「配管・機器を自動で起こす」の画面では、3Dに使う図面として受け取る
  const say = (t) => (toWalls ? ($($("pa").open ? "pa-other-msg" : "wa-other-msg").textContent = t) : setStatus(t));
  if (!toWalls && document.querySelector("dialog[open]")) return; // 開いているダイアログの操作中は、図面を切り替えない
  const folders = [...(ev.dataTransfer.items ?? [])].map((i) => i.webkitGetAsEntry?.()).filter((e) => e?.isDirectory);
  const files = [...(ev.dataTransfer.files ?? [])].filter((f) => !folders.some((d) => d.name === f.name));
  const pos = { clientX: ev.clientX, clientY: ev.clientY };
  if (folders.length) {
    // フォルダごとのドラッグ: 中の図面を集める
    say("フォルダの中の図面を調べています…");
    Promise.all(folders.map((d) => filesInFolder(d))).then((lists) => {
      const all = [...files, ...lists.flat()];
      say("");
      if (!all.length) say("フォルダの中に、図面(.jww / .jwc / .dxf)がありません。");
      else if (toWalls) toolkit.three.addWallsFrom(all);
      else handleIncoming(all, pos);
    }, (err) => say(`フォルダを読めませんでした: ${err?.message ?? err}`));
    return;
  }
  if (files.length === 0) {
    // ファイルがなく、アドレスだけが落とされた(分割画面のエクスプローラーから)
    const texts = payloadTexts(ev.dataTransfer);
    const targets = pickDrawingUrls(Object.values(texts).join(" "), EXPLORER_HOSTS), [target] = targets;
    const get = (t) => { try { return ev.dataTransfer.getData(t); } catch { return ""; } };
    const dragged = countDragged(get("application/x-fb-paths"), get("application/x-fb-kinds"));
    if (dragged.folder) {
      // エクスプローラーのフォルダ: 場所(パス)だけが渡るので、中の図面をサーバーに聞く
      toolkit.three.drawingsAt(dragged.paths, say).then((list) => list && (toWalls ? toolkit.three.addWallsFrom(list) : handleIncoming(list, pos)));
      return;
    }
    if (targets.length < dragged.drawings) return void say(`選んだ図面 ${dragged.drawings}個のうち、${targets.length}個しか届きませんでした。エクスプローラーを一度閉じて開き直してから、もう一度ドラッグしてください。`);
    if (targets.length > 1 || (toWalls && target)) {
      // 中身は、使う図面だけを、あとで取りに行く
      const list = targets.map((t) => remoteDrawing(t));
      if (toWalls) toolkit.three.addWallsFrom(list);
      else handleIncoming(list, pos);
      return;
    }
    if (!target) {
      say(`図面のアドレスではないため、開きません。${describePayload([...ev.dataTransfer.types], texts)}`);
      return;
    }
    say(`エクスプローラーから「${target.name}」を取得しています…`);
    fetchDrawing(target).then((file) => handleIncoming([file], pos), (err) => say(err.message));
    return;
  }
  if (toWalls) {
    toolkit.three.addWallsFrom(files);
    return;
  }
  handleIncoming(files, pos);
});

/** フォルダの中(5段まで)の図面を集める。 */
async function filesInFolder(dir, depth = 0) {
  const reader = dir.createReader(), entries = [];
  for (;;) {
    const part = await new Promise((ok, ng) => reader.readEntries(ok, ng)); // 1回に100件までしか返らない
    if (!part.length) break;
    entries.push(...part);
  }
  const out = [];
  for (const e of entries) {
    if (e.isDirectory) {
      if (depth < 5) out.push(...(await filesInFolder(e, depth + 1)));
    } else if (DRAWING_NAME_RE.test(e.name)) out.push(await new Promise((ok, ng) => e.file(ok, ng)));
  }
  return out;
}

/** 選択のダイアログ。押したボタンの value(やめたときは null)と、倍率・「まとめる」の入力を返す。 */
function askChoice({ title, note, buttons, factor = false, one = false }) {
  const dlg = $("choice");
  $("choice-title").textContent = title;
  $("choice-note").textContent = note;
  $("choice-factor-row").hidden = !factor;
  $("choice-one-row").hidden = !one;
  const row = $("choice-buttons");
  row.replaceChildren(
    ...buttons.map((b) => {
      const btn = document.createElement("button");
      btn.className = `btn${b.primary ? " primary" : ""}`;
      btn.value = b.value ?? "";
      btn.textContent = b.label;
      if (b.value === null) btn.formNoValidate = true;
      return btn;
    })
  );
  dlg.returnValue = "";
  return new Promise((resolve) => {
    dlg.addEventListener(
      "close",
      () => {
        const f = Number.parseFloat($("choice-factor").value);
        resolve({ value: dlg.returnValue || null, factor: f > 0 ? f : 1, one: $("choice-one").checked });
      },
      { once: true }
    );
    dlg.showModal();
  });
}

/** 画面の位置(ドロップした場所)を、図面の座標(用紙mm)にする。画面の外なら、表示の中心。 */
function worldAt(pos) {
  const r = els.canvas.getBoundingClientRect();
  const inside = pos && pos.clientX >= r.left && pos.clientX <= r.right && pos.clientY >= r.top && pos.clientY <= r.bottom;
  return viewer.toWorld(inside ? pos.clientX - r.left : r.width / 2, inside ? pos.clientY - r.top : r.height / 2);
}

/** いまの書込レイヤの名前(選択のダイアログの説明用)。 */
function writeLayerName() {
  const w = state.model?.writeLayer;
  const l = w && state.model.groups.flatMap((g) => g.layers).find((x) => x.key === w.key);
  return l ? `${l.label} ${l.name || "(名前なし)"}`.trim() : "先頭のレイヤ";
}

/** 渡されたファイルを、図面として開くか、図形として取り込むか、まとめてPDFにするか。 */
async function handleIncoming(files, pos) {
  const drawings = files.filter((f) => DRAWING_NAME_RE.test(f.name));
  if (drawings.length === 0) {
    setStatus(files.length ? `「${files[0].name}」は開けません。開けるのは .jww / .jwc / .dxf です。` : "ファイルを受け取れませんでした。");
    return;
  }
  if (drawings.length >= 2) {
    const r = await askChoice({
      title: `${drawings.length}個の図面が渡されました`,
      note: `${state.model ? "建築図・設備図の一式なら、いまの図面の3Dに、足りない壁・天井・建具や、配管・ダクト・機器・器具を足せます。" : ""}順にPDFにするか、先頭の1つだけを図面として開くこともできます。PDFには、注釈・図形の編集は含まれません。`,
      one: true,
      buttons: [...(state.model ? [{ label: "いまの図面の3Dに使う", value: "walls" }] : []), { label: "順にPDFにする", value: "pdf", primary: true }, { label: "先頭の1つを図面として開く", value: "open" }, { label: "やめる", value: null }],
    });
    if (r.value === "pdf") toolkit.batchPdf(drawings, { onePdf: r.one, report: setStatus });
    else if (r.value === "walls") toolkit.three.addWallsFrom(drawings);
    else if (r.value === "open") {
      try {
        openFile(drawings[0].remote ? await drawings[0].load() : drawings[0]);
      } catch (err) {
        setStatus(err.message);
      }
    }
    return;
  }
  const f = drawings[0];
  if (!state.model) {
    openFile(f);
    return;
  }
  const r = await askChoice({
    title: `「${f.name}」をどうしますか`,
    note: `いま開いている図面「${state.fileName}」があります。別の図面として開くと、いまの図面は閉じます(保存していない作業は、「下書き」として残ります)。図形として取り込むと、いまの図面に、この中の図形が入ります(いまの書込レイヤ「${writeLayerName()}」に入り、選んだ状態になります。入れ先を変えるときは、レイヤの一覧で、レイヤの「書込」を押してから、もう一度ドラッグしてください)。`,
    factor: true,
    buttons: [{ label: "図形として取り込む", value: "figure", primary: true }, { label: "いまの図面の3Dに使う", value: "walls" }, { label: "図面として開く", value: "open" }, { label: "やめる", value: null }],
  });
  if (r.value === "open") {
    openFile(f);
    return;
  }
  if (r.value === "walls") {
    toolkit.three.addWallsFrom([f]);
    return;
  }
  if (r.value !== "figure") return;
  els.busy.hidden = false;
  try {
    const { model } = await loadModel(f.name, new Uint8Array(await f.arrayBuffer()));
    const res = toolkit.importFigure(model, { at: worldAt(pos), factor: r.factor });
    if (!res.ok) setStatus(`取り込めませんでした: ${res.reason}`);
    else setStatus(`「${f.name}」の図形 ${res.count.toLocaleString()}個を取り込みました(入れ先: ${writeLayerName()} / 倍率 ${r.factor}${res.skipped ? ` / 取り込めない種類の図形 ${res.skipped}個は除きました` : ""})。ドラッグで動かせます。「戻す」で取り消せます`);
  } catch (err) {
    setStatus(`取り込めませんでした: ${err?.message ?? err}`);
  } finally {
    els.busy.hidden = true;
  }
}

// ---- PWA: オフライン対応と、他のアプリからの「共有」受け取り ----
const SHARED_CACHE = "jww-reading-shared";

async function openSharedFile() {
  const params = new URLSearchParams(location.search);
  if (!params.has("shared")) return;
  params.delete("shared");
  const query = params.toString();
  history.replaceState(null, "", location.pathname + (query ? `?${query}` : "") + location.hash);
  try {
    const cache = await caches.open(SHARED_CACHE);
    const res = await cache.match(new URL("./__shared__", location.href).href);
    if (!res) {
      setStatus("共有されたファイルを受け取れませんでした。「開く」から選んでください。");
      return;
    }
    const name = decodeURIComponent(res.headers.get("x-file-name") ?? "shared.jww");
    const bytes = await res.arrayBuffer();
    await cache.delete(new URL("./__shared__", location.href).href); // 端末内の一時コピーはすぐ消す
    await openFile(new File([bytes], name));
  } catch (err) {
    setStatus(`共有されたファイルを開けませんでした: ${err?.message ?? err}`);
  }
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker
    .register("./sw.js")
    .then((reg) => {
      // アプリを開いたままでも、画面に戻ったときに、新しい版がないか確認する
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) reg.update().catch(() => {});
      });
    })
    .catch((err) => console.warn("Service Workerを登録できませんでした", err));
  let hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) {
      hadController = true; // 初めての登録は、更新ではない
      return;
    }
    // 新しい版に切り替わった。図面を開いていなければ自動で読み込み直し、開いていれば本人に選んでもらう
    if (!state.model) location.reload();
    else $("update").hidden = false;
  });
  $("update-btn").addEventListener("click", () => location.reload());
}
openSharedFile();

// エクスプローラーでタップした図面: ?src=<署名つきのアドレス> で開かれたとき、取りに行って開く
async function openFromSrc() {
  const params = new URLSearchParams(location.search);
  const raw = params.get("src");
  if (!raw) return;
  params.delete("src");
  const query = params.toString();
  history.replaceState(null, "", location.pathname + (query ? `?${query}` : "") + location.hash);
  const target = pickDrawingUrl(raw, EXPLORER_HOSTS);
  if (!target) {
    setStatus("図面のアドレスではないため、開きません。エクスプローラーを開き直してから、もう一度タップしてください");
    return;
  }
  setStatus(`エクスプローラーから「${target.name}」を取得しています…`);
  try {
    await openFile(await fetchDrawing(target));
  } catch (err) {
    setStatus(err.message);
  }
}
const hasSrc = new URLSearchParams(location.search).has("src");
openFromSrc();

// アプリを開いたとき、前回の図面があれば、自動で開く(共有で受け取った図面があるときは、そちらを優先する)
(async () => {
  if (hasSrc || new URLSearchParams(location.search).has("shared") || /[#&](code|error)=/.test(location.hash)) return;
  const last = await library.last();
  if (last && !state.model) {
    setStatus(`前回の図面を開いています: ${last.name}`);
    await openFile(new File([last.bytes], last.name), { fromLibrary: true });
  }
})();

// 検証用: ?debug を付けて開いたときだけ、画面から状態を確認できるようにする
if (new URLSearchParams(location.search).has("debug")) window.__jww = { state, viewer, toolkit };
