// 3Dの画面まわり: 2D・3D・並べるの切り替え、壁と配管の自動・タップでの3D化、3Dでの選択と手直し、2Dの上に部品を重ねる表示。
import { buildScene, describePart, WALL_DEFAULTS } from "./parts3d.js";
import { View3D } from "./view3d.js";
import { recognizeWalls } from "./wall-recognize.js";
import { buildSet, chooseFiles, commonHeights, describeNow, fitSet, readSheet, storeyAt, textsOf } from "./building-set.js";
import { loadModel, DRAWING_NAME_RE } from "./load-drawing.js";
import { listDrawings, signIn, splitPaths } from "./explorer-link.js";
import { remoteDrawing } from "./remote-drop.js";
import { recognizePipes, findPipeLayers, slopeHeights, systemOf, PIPE_SYSTEMS, PIPE_OD } from "./pipe-recognize.js";
import { heightOf, levelOfSheet, LEVEL_NAMES } from "./pipe-level.js";
import { outerOf } from "./pipe-systems.js";
import { COPPER, readTexts } from "./mep-symbols.js";
import { buildMep, CATEGORIES, categoryOf, EQUIP_GROUPS, groupOfEquip, mergeMep } from "./mep-build.js";
import { chooseMep, isSheetKind, mepKindOf, readMepPlan, readMepSheet, readMepText } from "./mep-set.js";
import { placeEquip } from "./equip3d.js";
import { equipName } from "./equip-catalog.js";
import { cornersOf } from "./parts-follow.js";
import { pickEntity } from "./edits.js";
import { aciToCss } from "./aci.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
const SIZES = Object.keys(PIPE_OD).map(Number).filter((a) => a !== 30 && a !== 10);
const DUCTS = [75, 100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500, 600];
/** 口径の選択肢と、書き方(ダクトは径、冷媒はガス管の外径)。 */
const sizesOf = (p) => (p.duct ? DUCTS : p.sys === "ref" ? COPPER : SIZES);
const sizeName = (p, a) => (p.duct ? `${a}φ` : p.sys === "ref" ? `φ${a}` : `${a}A`);

/**
 * deps: viewer, parts(PartStore), getEdits(), getModel(), getScale(), prefs, flash(案内), wallParams(), setMode(mode), getMode(), undo()(直前の操作を取り消す)
 */
export function setup3d({ getFileName = () => "", viewer, parts, getEdits, getModel, getScale, prefs, flash, wallParams, setMode, getMode, undo }) {
  const v3 = {
    root: $("v3d"), canvas: $("v3d-canvas"), info: $("v3d-info"), plan: $("v3d-plan"), ceil: $("v3d-ceil"), xray: $("v3d-xray"), list: $("v3d-list"), parts: $("v3d-parts"),
    listBtn: $("v3d-list-btn"), empty: $("v3d-empty"), edit: $("v3d-edit"), work: document.querySelector(".work"),
  };
  let view = "2d"; // 2d / 3d / split
  let view3d = null;
  let selected = null; // 3Dで選んでいる部品の番号
  let slopePick = false; // 勾配の、下流の点を待っている
  let stale = true; // 部品や図面が変わって、3Dを作り直す必要がある

  const isVisible = (e) => !viewer.hiddenLayers.has(e.layer);
  const names = () => {
    const m = new Map();
    for (const g of getModel()?.groups ?? []) for (const l of g.layers) if (l.key !== null) m.set(l.key, l.name || l.key);
    return m;
  };
  const num = (input, fallback) => (input.value !== "" && Number.isFinite(Number(input.value)) ? Number(input.value) : fallback);
  const openDialog = (dlg) =>
    new Promise((resolve) => {
      dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok"), { once: true });
      dlg.returnValue = "cancel";
      dlg.showModal();
    });

  /** 時間のかかる処理の間、「読み取っています…」を出す。 */
  async function busy(text, fn) {
    const b = $("busy"), was = b.textContent;
    b.textContent = text;
    b.hidden = false;
    await new Promise((r) => setTimeout(r, 40)); // 表示を更新させる
    try {
      return fn();
    } finally {
      b.hidden = true;
      b.textContent = was;
    }
  }

  function screenBounds() {
    const a = viewer.toWorld(0, 0), b = viewer.toWorld(viewer.canvas.clientWidth, viewer.canvas.clientHeight);
    return { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), y0: Math.min(a.y, b.y), y1: Math.max(a.y, b.y) };
  }

  // 図面全体の読み取り結果は、図面・レイヤの表示・縮尺が変わるまで、使い回す
  let cache = { key: "", walls: null, pipes: null };
  let version = 0;
  const cacheOf = () => {
    const key = [version, getScale(), [...viewer.hiddenLayers].sort().join("|")].join("#");
    if (cache.key !== key) cache = { key, walls: null, pipes: null, own: null };
    return cache;
  };
  const wallsOfAll = () => (cacheOf().walls ??= recognizeWalls(getEdits().entities, { scale: getScale(), isVisible, names: names() }));

  // ほかの設備図・電気図・プロット図から読み取ったもの(別の図面を開くと、忘れる)。books: 凡例・機器表、sheets: 平面図ごとの配管と機器、skip: 使わない平面図の名前
  let mep = null;
  /** 配管・ダクトと、機器・器具(この図面と、読み取った設備図を合わせたもの)。 */
  const pipesOfAll = () => {
    const c = cacheOf(), id = mep?.id ?? 0, sheets = mep?.at === version ? mep.sheets.filter((s) => !mep.skip.has(s.name)) : [], key = [id, ...sheets.map((s) => s.name)].join("|");
    if (c.pipes?.key === key) return c.pipes;
    const base = wallsOfAll();
    if (c.own?.id !== id) c.own = { id, ...readMepPlan({ entities: getEdits().entities, scale: getScale(), isVisible, names: names(), title: getFileName(), walls: base.walls, columns: base.columns, books: mep?.books ?? [] }) };
    return (c.pipes = { key, sized: c.own.sized, ...mergeMep([c.own, ...sheets], getScale()) });
  };

  // ---- 壁 ----
  const wallHeights = () => ({ z0: wallParams().z0, h: wallParams().height, doorTop: Number(prefs.get("wa.door", String(WALL_DEFAULTS.doorTop))), sill: Number(prefs.get("wa.sill", String(WALL_DEFAULTS.sill))), windowTop: Number(prefs.get("wa.win", String(WALL_DEFAULTS.windowTop))) });
  const wallPart = (w, hgt) => ({ kind: "wall", ids: [], seg: [w.x1, w.y1, w.x2, w.y2].map((v) => Math.round(v * 1000) / 1000), thick: w.thick, openings: w.openings, ...trimOf(w), ...hgt, color: 7, label: "", auto: true });
  const trimOf = (q) => ({ ...(q.base ? { base: q.base } : {}), ...(q.ext ? { ext: q.ext } : {}) }); // 巾木の高さと、付けない側
  const pillarPart = (c, hgt) => ({ kind: "wall", ids: [], poly: c.poly.map((p) => p.map((v) => Math.round(v * 1000) / 1000)), ...trimOf(c), z0: hgt.z0, h: hgt.h, color: 7, label: "柱", auto: true });
  const ceilingPart = (c, z0, h) => {
    const k = getScale(), v = (n) => Math.round((n / k) * 1000) / 1000;
    return { kind: "ceiling", ids: [], rects: c.rects.map(([x0, y0, x1, y1]) => [[v(x0), v(y0)], [v(x1), v(y0)], [v(x1), v(y1)], [v(x0), v(y1)]]), z0: z0 + c.ch, color: 7, label: c.low ? "下がり天井" : "天井", auto: true,
      // 段: まわりの天井まで。まわりが直天井(天井なし)なら、上の階の床の下(階高から200mm下)まで
      ...(c.low ? { low: true, steps: c.steps.map(([x1, y1, x2, y2]) => [[v(x1), v(y1)], [v(x2), v(y2)]]), top: Math.max(z0 + c.ch, z0 + (c.top ?? h - 200)) } : {}) };
  };

  // 建築図の一式から読み取ったもの(壁・天井・建具・階高)。別の図面を開くと、忘れる
  let set = null; // { sheets, total, failed, now, at: 位置を合わせたときの図面の版, fit }
  let reading = 0; // 続けて選んだときは、最後のものだけを使う
  const comma = (v) => v.toLocaleString("ja-JP");
  const nowTexts = () => textsOf(getEdits().entities, getScale(), isVisible);
  const fitNow = (base) => {
    if (set.at !== version) Object.assign(set, { fit: fitSet(set.sheets, base, getScale(), nowTexts()), at: version });
    return set.fit;
  };
  const autoFilled = new Map(); // 建築図の値を入れた欄 → その値(手で直したかどうかを見分ける)

  /** 読み取った結果を、画面に書く。図面に書いてあった高さは、上の入力欄にも入れる。 */
  function showSet(base) {
    const row = $("wa-other-row"), on = $("wa-other-on"), msg = $("wa-other-msg");
    row.hidden = true;
    on.checked = false;
    showMepLine();
    if (!set) return void msg.replaceChildren();
    const fit = fitNow(base), out = [], sill = fit.window?.sill ?? null;
    const res = buildSet(fit, base, getScale(), sill ?? num($("wa-sill"), WALL_DEFAULTS.sill));
    const c = res.ceilings, used = fit.merges.length + fit.ceilings.length + fit.symbols.length + fit.storeys.size;
    if (fit.merges.length) out.push(`壁: 足りない壁 ${res.added}・開口 ${res.opened} を足せます`);
    if (c) {
      const hs = [...new Set(c.list.filter((l) => !l.low).map((l) => l.ch))].sort((p, q) => p - q);
      if (c.list.length) out.push(`天井: ${c.list.filter((l) => !l.low).length}か所(高さ ${hs.map(comma).join("・")})${c.slab ? `、直天井など ${c.slab}か所は天井なし` : ""}`);
      if (c.low) out.push(`下がり天井: ${c.low}か所(高さ ${[...new Set(c.list.filter((l) => l.low).map((l) => l.ch))].map(comma).join("・")})`);
      if (c.unknown) out.push(`天井の高さが図面にない部屋: ${c.unknown}か所(工事の範囲外など。天井は作りません)`);
    }
    if (res.matched) out.push(`扉・窓: ${res.matched}か所に、建具表の寸法を使います${res.drawn ? `(うち ${res.drawn}か所は、姿図のとおりにガラスや割りを作ります)` : ""}`);
    const trims = [fit.sash ? "窓の額縁・水切り" : "", fit.sash && fit.blind ? "ブラインドボックス" : "", fit.base ? `巾木(高さ ${fit.base})` : ""].filter(Boolean);
    if (trims.length) out.push(`細部: ${trims.join("・")}`);
    const storey = storeyAt(fit, set.now.floors), levels = [...set.now.floors].filter((f) => fit.storeys.has(f)).sort((p, q) => p - q);
    if (levels.length) out.push(`壁の高さ: 階高 ${levels.map((f) => `${f}階 ${comma(fit.storeys.get(f))}`).join("・")}`);
    for (const f of fit.far) out.push(`「${f.sheet.name}」は、いまの図面と位置が合わないので使いません${f.at ? `(壁の一致 ${Math.round(f.at.match * 100)}%。別の階の図面かもしれません)` : ""}`);
    if (fit.lost.length) out.push(`部屋番号が合わず、使えなかった図面: ${fit.lost.length}枚`);
    if (set.failed.length) out.push(`読み取れなかった図面: ${set.failed.join("、")}`);
    const head = set.total > 1 ? `${set.total}枚のうち、関係する ${set.sheets.length}枚を使いました。` : "";
    if (!set.sheets.length && mep?.at === version) return void msg.replaceChildren(); // 設備図だけを読んだとき
    msg.replaceChildren(head || (used ? "" : "使える内容が見つかりませんでした。同じ建物・同じ階の建築図を選んでください。"), el("ul", {}, ...out.map((t) => el("li", { textContent: t }))));
    if (!used) return;
    row.hidden = false;
    on.checked = true;
    // 入力欄: 図面から分かった値を入れる
    const typical = commonHeights(res.walls), b = base.walls[0];
    const values = { "wa-h": levels.length && b ? storey(b.x1 * getScale(), b.y1 * getScale()) : null, "wa-sill": sill, "wa-win": typical.window ?? fit.window?.top ?? null, "wa-door": typical.door };
    autoFilled.clear();
    for (const [id, v] of Object.entries(values)) if (v) {
      $(id).value = v;
      autoFilled.set(id, v);
    }
  }

  /** 渡された建築図(何枚でも)から、いまの図面に関係するものだけを選んで、読み取る。 */
  async function readSet(files) {
    const msg = $("wa-other-msg"), ok = $("wa").querySelector(".primary"), mine = ++reading;
    const drawings = files.filter((f) => DRAWING_NAME_RE.test(f.name));
    if (!drawings.length) return void (msg.textContent = files.length ? `「${files[0].name}」は使えません。使えるのは .jww / .jwc / .dxf です。` : "ファイルを受け取れませんでした。");
    set = null;
    $("wa-other-row").hidden = true;
    ok.disabled = true; // 読み終わる前に起こして、足し忘れるのを防ぐ
    const at = version, stop = () => at !== version || mine !== reading;
    try {
      const base = wallsOfAll(), now = describeNow(getFileName(), nowTexts());
      const equipment = drawings.filter((f) => mepKindOf(f.name)), arch = drawings.filter((f) => !equipment.includes(f));
      const { use } = chooseFiles(arch, now), sheets = [], failed = [];
      for (const [i, { file, kind }] of use.entries()) {
        // 階高と窓の高さが、もう分かっていれば、残りの断面図・矩計図は読まない
        if (kind === "section" && sheets.some((s) => s.window) && sheets.some((s) => s.heights?.size)) continue;
        if (kind === "sash" && sheets.some((s) => s.sash)) continue; // 窓の納まりは、1枚で足りる
        for (const next of use.slice(i, i + 3)) next.file.prepare?.(); // エクスプローラーから受け取った図面は、少し先まで取り始めておく
        msg.textContent = `読み取っています… ${i + 1}/${use.length}枚目「${file.name}」`;
        await new Promise((r) => setTimeout(r, 40));
        try {
          const model = await openSheet(file); // エクスプローラーに届かない・期限切れなら、残りも同じなので、ここでやめて、わけを出す
          if (stop()) return;
          const s = readSheet(file.name, model, kind, now);
          if (s) sheets.push(s);
        } catch (err) {
          if (err?.stopAll) throw err;
          failed.push(file.name);
        }
        if (stop()) return;
      }
      if (equipment.length && !(await readEquipment(equipment, now, (t) => (msg.textContent = t), stop))) return;
      msg.textContent = "位置を合わせています…";
      msg.scrollIntoView({ block: "nearest" });
      await new Promise((r) => setTimeout(r, 40));
      set = { sheets, total: arch.length, failed, now, at: -1, fit: null };
      showSet(base);
    } catch (err) {
      if (mine === reading) msg.textContent = `読み取れませんでした: ${err?.message ?? err}`;
    } finally {
      if (mine === reading) ok.disabled = false;
    }
  }
  /** 1つの図面を取り寄せて開く。 */
  async function openSheet(file) {
    let bytes;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch (err) {
      if (file.remote) throw Object.assign(err, { stopAll: true });
      throw err;
    }
    return (await loadModel(file.name, bytes)).model;
  }
  /** 設備図(機器表・凡例・平面図)を読んで、mep に入れる。途中でやめたら false。 */
  async function readEquipment(files, now, say, stop) {
    const use = chooseMep(files, now, getFileName()), books = [], plans = [], sheets = [], failed = [];
    let room = matchMedia("(pointer: fine)").matches && (navigator.deviceMemory ?? 8) >= 8 ? 1200000 : 400000; // 開いたまま覚えておく図形の数。超えた分は、使うときに開き直す(端末が重くならないように)
    for (const [i, { file, kind }] of use.entries()) {
      for (const next of use.slice(i, i + 3)) next.file.prepare?.();
      say(`図面を読み取っています… ${i + 1}/${use.length}枚目「${file.name}」`);
      await new Promise((r) => setTimeout(r, 40));
      try {
        const model = await openSheet(file);
        if (stop()) return false;
        // 平面図にも凡例があることがある。全部の凡例・機器表を先に集めてから、平面図の配管を読む
        const book = readMepText(file.name, readTexts(model.entities, model.writeScale || 1));
        if (isSheetKind(kind)) {
          room -= model.entities.length;
          plans.push({ file, kind, model: room > 0 ? model : null, book });
        }
        else books.push(book);
      } catch (err) {
        if (err?.stopAll) throw err;
        failed.push(file.name);
      }
      if (stop()) return false;
    }
    const base = wallsOfAll(), baseTexts = nowTexts(), all = [...books, ...plans.map((p) => p.book)];
    for (const [i, p] of plans.entries()) {
      say(`3Dにする準備をしています… ${i + 1}/${plans.length}枚目「${p.file.name}」`);
      await new Promise((r) => setTimeout(r, 40));
      try {
        const model = p.model ?? (await openSheet(p.file));
        if (stop()) return false;
        sheets.push(readMepSheet(p.file.name, model, { base, scale: getScale(), baseTexts, books: all.filter((b) => b !== p.book), kind: p.kind === "unknown" ? null : p.kind }));
        p.model = null;
      } catch (err) {
        if (err?.stopAll) throw err;
        failed.push(p.file.name);
      }
      if (stop()) return false;
    }
    mep = { id: ++mepNo, at: version, skip: new Set(), books: all, sheets: sheets.filter((s) => !s.lost), lost: sheets.filter((s) => s.lost).map((s) => s.name), failed, used: books.length + sheets.length };
    return true;
  }
  let mepNo = 0;
  /** 読んだ設備図の、まとめの文。 */
  const mepText = () => {
    if (mep?.at !== version) return "";
    const books = mep.used - mep.sheets.length - mep.lost.length, l = [[mep.sheets.length ? `平面図 ${mep.sheets.length}枚` : "", books ? `機器表・凡例 ${books}枚` : ""].filter(Boolean).join("と、")].filter(Boolean).map((t) => `${t}を使います。`);
    if (mep.lost.length) l.push(`位置が合わず、使えなかった図面: ${mep.lost.join("、")}`);
    if (mep.failed.length) l.push(`読み取れなかった図面: ${mep.failed.join("、")}`);
    return l.join(" ");
  };
  function showMepLine() {
    const on = mep?.at === version && mep.used > 0;
    $("wa-mep-row").hidden = !on;
    $("wa-mep-on").checked = on;
    $("wa-mep-msg").textContent = on ? mepText() : "";
  }

  /** エクスプローラーのログイン。やめたら null。 */
  function askLogin(user) {
    return new Promise((resolve) => {
      const dlg = $("xl"), form = dlg.querySelector("form"), ok = $("xl-ok");
      let result = null;
      $("xl-user").value = user;
      $("xl-pass").value = "";
      $("xl-msg").textContent = "";
      form.onsubmit = async (ev) => {
        ev.preventDefault(); // 違ったときに、閉じないように
        const name = $("xl-user").value.trim(), pass = $("xl-pass").value;
        if (!name || !pass) return void ($("xl-msg").textContent = "ユーザー名とパスワードを入れてください");
        ok.disabled = true;
        $("xl-msg").textContent = "接続しています…";
        try {
          const key = await signIn(name, pass);
          if (!dlg.open) return;
          result = { key, user: name };
          dlg.close();
        } catch (err) {
          $("xl-msg").textContent = err.message;
        } finally {
          ok.disabled = false;
        }
      };
      $("xl-no").onclick = () => dlg.close();
      dlg.addEventListener("close", () => {
        $("xl-pass").value = "";
        resolve(result);
      }, { once: true });
      dlg.showModal();
      (user ? $("xl-pass") : $("xl-user")).focus();
    });
  }

  /** フォルダ(か図面)のパスから、中の図面を集める。say に、進み具合と、だめなわけを出す。集められなければ null。 */
  async function drawingsAt(paths, say) {
    say("フォルダの中の図面を調べています…");
    try {
      const got = await listDrawings(paths, askLogin);
      if (!got) return void say("接続をやめたので、読んでいません。");
      if (!got.targets.length) return void say(got.more ? "フォルダが多すぎて、図面を見つけられませんでした。図面が入っているフォルダのパスを貼り付けてください。" : "フォルダの中に、図面(.jww / .jwc / .dxf)がありません。");
      say("");
      return got.targets.map((t) => remoteDrawing(t));
    } catch (err) {
      return void say(err?.message ?? String(err));
    }
  }
  let pathBusy = false;
  /** id: "wa"(壁の画面)か "pa"(配管・機器の画面)。read: 集めた図面を読む関数。 */
  async function readPaths(id, text, read) {
    const paths = splitPaths(text), msg = $(`${id}-other-msg`), go = $(`${id}-path-go`), ok = $(id).querySelector(".primary");
    if (!paths.length) return void (msg.textContent = "フォルダのパスを貼り付けてから、「読む」を押してください。");
    if (pathBusy) return;
    pathBusy = true;
    go.disabled = true;
    const at = version, mine = ++reading;
    ok.disabled = true;
    try {
      const list = await drawingsAt(paths, (t) => {
        if (mine !== reading) return;
        msg.textContent = t;
        msg.scrollIntoView({ block: "nearest" }); // 小さい画面では、欄の下に隠れるため
      });
      if (mine !== reading || at !== version || !$(id).open) return;
      if (list) read(list);
    } finally {
      if (mine === reading) ok.disabled = false; // read に進んだときは、そちらが戻す
      pathBusy = false;
      go.disabled = false;
    }
  }
  for (const [id, read] of [["wa", readSet], ["pa", (files) => readMepFiles(files)]]) {
    const box = $(`${id}-path`), file = $(`${id}-other-file`);
    $(`${id}-path-go`).addEventListener("click", () => readPaths(id, box.value, read));
    box.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter" || ev.isComposing) return;
      ev.preventDefault();
      readPaths(id, box.value, read);
    });
    box.addEventListener("paste", () => setTimeout(() => readPaths(id, box.value, read))); // 貼り付けたら、そのまま読む
    $(`${id}-other`).addEventListener("click", () => file.click());
    file.addEventListener("change", (ev) => {
      const files = [...ev.target.files];
      ev.target.value = "";
      if (files.length) read(files);
    });
  }

  /** files: いっしょに読み取る建築図(画面にドラッグされたもの)。 */
  async function autoWalls(files = null) {
    if (!getEdits()) return;
    const all = await busy("壁を読み取っています…", wallsOfAll);
    const wa = { dlg: $("wa"), layers: $("wa-layers"), h: $("wa-h"), z: $("wa-z"), door: $("wa-door"), sill: $("wa-sill"), win: $("wa-win"), open: $("wa-open"), col: $("wa-col"), msg: $("wa-msg"), more: $("wa-more") };
    const hgt = wallHeights();
    wa.h.value = hgt.h;
    wa.z.value = hgt.z0;
    wa.door.value = hgt.doorTop;
    wa.sill.value = hgt.sill;
    wa.win.value = hgt.windowTop;
    const doors = all.walls.reduce((n, w) => n + w.openings.filter((o) => o.type === "door" || o.type === "open").length, 0);
    const wins = all.walls.reduce((n, w) => n + w.openings.filter((o) => o.type === "window" || o.type === "glass").length, 0);
    wa.msg.textContent = all.walls.length
      ? `壁 ${all.walls.length}・扉などの開口 ${doors}・窓 ${wins}・柱 ${all.columns.length} が見つかりました。`
      : "壁が見つかりませんでした。下の「壁のレイヤ」で、壁が描かれているレイヤに印を付けてください。";
    wa.more.open = all.walls.length === 0;
    const chosen = new Set(all.layers);
    const rows = all.scores.filter((s) => chosen.has(s.layer) || (s.long > 4000 && s.paired > 0.25)).sort((p, q) => chosen.has(q.layer) - chosen.has(p.layer) || q.long - p.long).slice(0, 30);
    wa.layers.replaceChildren(...rows.map((s) => {
      const box = el("input", { type: "checkbox", checked: chosen.has(s.layer) });
      box.dataset.layer = s.layer;
      return el("label", { className: "opt" }, box, el("span", { className: "grow", textContent: s.name }), el("span", { className: "lcount", textContent: `${Math.round(s.long / 1000)}m` }));
    }));
    autoFilled.clear();
    showSet(all);
    if (files) readSet(files);
    if (!(await openDialog(wa.dlg))) return;
    const picked = [...wa.layers.querySelectorAll("input:checked")].map((b) => b.dataset.layer);
    const h = num(wa.h, 2700);
    if (!(h > 0)) return flash("壁の高さは、0より大きい数にしてください");
    $("w-h").value = h;
    $("w-h").dispatchEvent(new Event("change"));
    $("w-z").value = num(wa.z, 0);
    $("w-z").dispatchEvent(new Event("change"));
    prefs.set("wa.door", String(num(wa.door, WALL_DEFAULTS.doorTop)));
    prefs.set("wa.sill", String(num(wa.sill, WALL_DEFAULTS.sill)));
    prefs.set("wa.win", String(num(wa.win, WALL_DEFAULTS.windowTop)));
    const near = wa.dlg.querySelector("input[name=wa-area]:checked").value === "screen";
    const same = picked.length === chosen.size && picked.every((k) => chosen.has(k));
    let r = same ? all : await busy("壁を読み取っています…", () => recognizeWalls(getEdits().entities, { scale: getScale(), isVisible, names: names(), layers: picked }));
    const heights = wallHeights(), plain = () => heights.h;
    let ceilings = [], heightAt = plain;
    if (set && !$("wa-other-row").hidden && $("wa-other-on").checked) {
      const fit = fitNow(all), res = await busy("建築図を反映しています…", () => buildSet(fit, r, getScale(), heights.sill));
      r = { ...r, walls: res.walls, columns: res.columns };
      ceilings = res.ceilings?.list ?? [];
      // 階によって階高がちがうときは、場所ごとに決める(欄の数字を手で直したときは、その数字)
      if (autoFilled.get("wa-h") === heights.h) {
        const at = storeyAt(fit, set.now.floors);
        heightAt = (x, y) => at(x * getScale(), y * getScale()) ?? heights.h;
      }
    }
    let walls = r.walls, cols = wa.col.checked ? r.columns : [];
    if (near) {
      const b = screenBounds();
      const hit = (xs, ys) => Math.max(...xs) >= b.x0 && Math.min(...xs) <= b.x1 && Math.max(...ys) >= b.y0 && Math.min(...ys) <= b.y1;
      walls = walls.filter((w) => hit([w.x1, w.x2], [w.y1, w.y2]));
      cols = cols.filter((c) => hit(c.poly.map((p) => p[0]), c.poly.map((p) => p[1])));
      ceilings = ceilings.map((c) => ({ ...c, rects: c.rects.filter((q) => hit([q[0], q[2]].map((v) => v / getScale()), [q[1], q[3]].map((v) => v / getScale()))) })).filter((c) => c.rects.length);
    }
    if (!walls.length && !cols.length) return flash("壁が見つかりませんでした。壁のレイヤを選び直すか、「なぞる」で描いてください");
    const at = (x, y) => ({ ...heights, h: heightAt(x, y) });
    const made = [
      ...walls.map((w) => wallPart(wa.open.checked ? w : { ...w, openings: [] }, at((w.x1 + w.x2) / 2, (w.y1 + w.y2) / 2))),
      ...cols.map((c) => pillarPart(c, at(...c.poly[0]))),
      ...ceilings.map((c) => ceilingPart(c, heights.z0, at(c.rects[0][0] / getScale(), c.rects[0][1] / getScale()).h)),
    ];
    // 前に自動で作った壁・柱は、置き換える(なぞった壁や、手で作った部品は残す)
    hide.delete("wall");
    parts.addMany(made, { replace: (p) => p.auto && (p.kind === "wall" || p.kind === "ceiling") });
    if (!$("wa-mep-row").hidden && $("wa-mep-on").checked) {
      const all = await busy("配管・機器を起こしています…", pipesOfAll), rows = systemsOf(all.nets);
      raiseMep(all, { zOf: (s, n) => pipePrefs(s, n.level).z, on: () => true, near, risersTo: Number(prefs.get("pa.top", "100")), known: rows });
    }
    await setView("3d");
  }

  /** 点(用紙mm)に、いちばん近い壁。 */
  function nearestWall(list, x, y, tol) {
    let best = null;
    for (const w of list) {
      const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
      if (!L) continue;
      const ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L;
      const s = (x - w.x1) * ux + (y - w.y1) * uy, d = Math.abs(-(x - w.x1) * uy + (y - w.y1) * ux) - w.thick / getScale() / 2;
      const off = Math.max(0, d, -s, s - L);
      if (off <= tol && (!best || off < best.off)) best = { w, off };
    }
    return best?.w ?? null;
  }
  const inPoly = (poly, x, y) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (poly[i][1] > y !== poly[j][1] > y && x < ((poly[j][0] - poly[i][0]) * (y - poly[i][1])) / (poly[j][1] - poly[i][1]) + poly[i][0]) c = !c;
    return c;
  };

  /** 2Dで、壁をタップ: 壁を1枚起こす。もう起こしてある壁なら、外す。 */
  async function tapWall({ x, y }, tol) {
    showSort("wall");
    const segs = parts.list.filter((p) => p.seg).map((p) => ({ p, x1: p.seg[0], y1: p.seg[1], x2: p.seg[2], y2: p.seg[3], thick: p.thick }));
    const pillar = parts.list.find((p) => p.poly && inPoly(p.poly, x, y));
    const had = pillar ?? nearestWall(segs, x, y, 0)?.p;
    if (had) {
      parts.remove(had.id);
      return;
    }
    const all = cacheOf().walls ?? (await busy("壁を読み取っています…", wallsOfAll));
    const hgt = wallHeights();
    const col = all.columns.find((c) => inPoly(c.poly, x, y));
    if (col) return void parts.add(pillarPart(col, hgt));
    let w = nearestWall(all.walls, x, y, tol);
    if (!w) {
      // 自動で選んだレイヤに、その壁がない: タップした線のレイヤも加えて、まわりだけを読み直す
      const E = getEdits().entities, i = pickEntity(E, x, y, tol * 1.5, (e) => e.type === "LINE" && isVisible(e));
      if (i >= 0) {
        const m = 9000 / getScale();
        const r = recognizeWalls(E, { scale: getScale(), isVisible, names: names(), layers: [...new Set([...all.layers, E[i].layer])], bounds: { x0: x - m, x1: x + m, y0: y - m, y1: y + m }, minNetwork: 300 });
        w = nearestWall(r.walls, x, y, tol);
      }
    }
    if (!w) return flash("ここには、壁の2本線が見つかりません。壁の線の上をタップするか、「なぞる」で描いてください");
    parts.add(wallPart(w, hgt));
  }

  // ---- 配管 ----
  /** 起こしてある天井の、いちばん多い高さ。なければ 2700。 */
  const usualCeiling = () => {
    const n = new Map();
    for (const p of parts.list) if (p.rects && !p.low) for (const q of p.rects) n.set(p.z0, (n.get(p.z0) ?? 0) + Math.abs((q[1][0] - q[0][0]) * (q[2][1] - q[1][1])));
    return [...n].sort((p, q) => q[1] - p[1])[0]?.[0] ?? 2700;
  };
  /** その場所(実寸mm)の、起こしてある天井の高さ。 */
  const ceilingAt = (x, y) => {
    const k = getScale(), px = x / k, py = y / k;
    let z = null;
    for (const p of parts.list) if (p.rects && p.rects.some((q) => px >= Math.min(q[0][0], q[2][0]) && px <= Math.max(q[0][0], q[2][0]) && py >= Math.min(q[0][1], q[2][1]) && py <= Math.max(q[0][1], q[2][1]))) z = Math.min(z ?? Infinity, p.z0);
    return z;
  };
  /** level: 図面の注記から分かった区分(u=床下・c=天井・f=床上)。注記がなければ、under(画面の「床下の配管」の印)に従う。 */
  const pipePrefs = (sys, level, under = false) => {
    // 天井の中の管は、天井の高さに合わせて上げ下げする(はじめの値は、天井 2700 のときのもの)
    const z = heightOf(sys, level, under), base = { z: z > 2000 ? z + usualCeiling() - 2700 : z, a: sys.a };
    try {
      return { ...base, ...JSON.parse(prefs.get(prefKey(sys, level, under), "null")) };
    } catch {
      return base;
    }
  };
  const prefKey = (sys, level, under) => `pa.${sys.key}.${level ?? (under ? "u" : "c")}`;
  const toParts = (nets, equips, zOf, risersTo) => buildMep({ nets, equips }, { scale: getScale(), zOf, ceilingAt, usual: usualCeiling(), risersTo });
  const rowKey = (n) => (n.level ? `${n.system.key}|${n.level}` : n.system.key);
  /** 網を、系統ごと(注記のある図面の管は、床下・天井ごと)にまとめる(長い順)。 */
  function systemsOf(nets) {
    const bySys = new Map();
    for (const n of nets) {
      const o = bySys.get(rowKey(n)) ?? { key: rowKey(n), level: n.level, system: n.system, nets: [], len: 0, color: n.system.color ?? n.color };
      o.nets.push(n);
      o.len += n.len;
      bySys.set(o.key, o);
    }
    return [...bySys.values()].sort((p, q) => Boolean(p.system.duct) - Boolean(q.system.duct) || q.len - p.len);
  }
  /** 配管・ダクト・機器を部品にして、前に自動で起こしたものと置き換える。on(系統の行の key・機器の種類のまとまりの key): 起こすか。作った数を返す。 */
  function raiseMep(all, { zOf, on, near, risersTo, known }) {
    const b = screenBounds(), k = getScale(), hit = (x, y) => !near || (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1);
    const nets = all.nets.filter((n) => on(rowKey(n)) && n.nodes.some(([x, y]) => hit(x, y))), equips = all.equips.filter((e) => hit(e.x / k, e.y / k));
    const got = toParts(nets, equips, zOf, risersTo), made = [...got.pipes, ...got.equips.filter((p) => on(groupOfEquip(p.type).key))];
    if (!made.length) return 0;
    const seen = new Set(known.map((o) => o.system.key)), used = new Set(known.filter((o) => on(o.key)).map((o) => o.system.key));
    const had = new Set(all.equips.map((e) => groupOfEquip(e.type).key)), old = (key, now) => on(key) || (!near && !now.has(key)); // 前に起こして、今度の図面にはない物も、消す
    for (const p of made) hide.delete(sortOf(p)); // 起こした物が、隠れたままにならないように
    parts.addMany(made, { replace: (p) => p.auto && ((p.kind === "pipe" && (used.has(p.sys) || (!near && !seen.has(p.sys)))) || (p.kind === "equip" && old(groupOfEquip(p.type).key, had))) });
    return made.length;
  }

  // ---- 種類ごとの表示(配管だけ隠す・機器だけ見る)。部品は消さず、見せ方だけを変える ----
  const SORTS = [...CATEGORIES, { key: "wall", name: "壁・天井" }];
  const sortOf = (p) => categoryOf(p) ?? "wall";
  const hide = new Set(); // 隠している種類
  const shown = (p) => !p.off && !hide.has(sortOf(p));
  const setHide = (keys) => {
    hide.clear();
    for (const k of keys) hide.add(k);
    refresh();
  };
  /** 隠している種類を、見えるように戻す。 */
  const showSort = (...keys) => keys.map((k) => hide.delete(k)).some(Boolean) && refresh();
  function renderShow() {
    const n = new Map();
    for (const p of parts.list) n.set(sortOf(p), (n.get(sortOf(p)) ?? 0) + 1);
    const have = SORTS.filter((c) => n.has(c.key)), toggle = (text, on, fn) => {
      const b = button(text, fn);
      b.setAttribute("aria-pressed", String(on));
      return b;
    };
    const only = (key) => have.every((c) => hide.has(c.key) === (c.key !== key)), quick = [["equip", "機器だけ"], ["pipe", "配管だけ"], ["elec", "電気だけ"]].filter(([k]) => n.has(k) && have.length > 1);
    $("v3d-show-quick").replaceChildren(toggle("全部", !have.some((c) => hide.has(c.key)), () => setHide([])), ...quick.map(([k, text]) => toggle(text, only(k), () => setHide(SORTS.map((c) => c.key).filter((q) => q !== k)))));
    $("v3d-show-sorts").replaceChildren(...have.map((c) => {
      const on = el("input", { type: "checkbox", checked: !hide.has(c.key) });
      on.addEventListener("change", () => setHide(on.checked ? [...hide].filter((k) => k !== c.key) : [...hide, c.key]));
      return el("label", { className: "check" }, on, el("span", { textContent: c.name }));
    }));
    $("v3d-show-btn").classList.toggle("on", have.some((c) => hide.has(c.key)));
  }

  let refill = null; // 開いている画面の、一覧を作り直す
  /** 「配管・機器を自動で起こす」の画面で、ほかの設備図を読む。 */
  async function readMepFiles(files) {
    const msg = $("pa-other-msg"), ok = $("pa-ok"), mine = ++reading, at = version, stop = () => at !== version || mine !== reading || !refill;
    const drawings = files.filter((f) => DRAWING_NAME_RE.test(f.name)), use = chooseMep(drawings, describeNow(getFileName(), nowTexts()), getFileName());
    if (!drawings.length) return void (msg.textContent = files.length ? `「${files[0].name}」は使えません。使えるのは .jww / .jwc / .dxf です。` : "ファイルを受け取れませんでした。");
    if (!use.length) return void (msg.textContent = "使える図面(空調・換気・衛生・消火・ガス・計装・電気の平面図、プロット図、機器表、凡例)が、ありませんでした。階や、改修前・後がちがう図面は使いません。建築図は「壁を自動で起こす」の画面で読めます。");
    ok.disabled = true;
    try {
      if (!(await readEquipment(drawings, describeNow(getFileName(), nowTexts()), (t) => (msg.textContent = t), stop))) return;
      msg.textContent = "まとめています…";
      await new Promise((r) => setTimeout(r, 40));
      refill?.();
    } catch (err) {
      if (mine === reading) msg.textContent = `読み取れませんでした: ${err?.message ?? err}`;
    } finally {
      if (mine === reading) ok.disabled = !$("pa-rows").children.length;
    }
  }

  /** files: いっしょに読み取る設備図(画面にドラッグされたもの)。 */
  async function autoPipes(files = null) {
    if (!getEdits()) return;
    const E = getEdits().entities;
    let all = await busy("配管・機器を読み取っています…", pipesOfAll), list = [], groups = [];
    const pa = { dlg: $("pa"), rows: $("pa-rows"), msg: $("pa-msg"), under: $("pa-under"), top: $("pa-top"), ok: $("pa-ok"), sheets: $("pa-sheets") };
    const offs = new Set(); // 印を外した行(一覧を作り直しても、覚えておく)
    pa.under.checked = false;
    pa.top.value = prefs.get("pa.top", "100");
    const rowsNow = () => [...pa.rows.querySelectorAll(".pa-row")];
    /** 使う図面の一覧。外すと、その図面にだけ描いてある物は、3Dにしない。 */
    const fillSheets = () => {
      const on = mep?.at === version && mep.sheets.length > 0;
      $("pa-sheets-box").hidden = !on;
      if (!on) return;
      const only = $("pa-only");
      only.checked = mep.sheets.every((s) => mep.skip.has(s.name));
      only.onchange = () => {
        mep.skip = new Set(only.checked ? mep.sheets.map((s) => s.name) : []);
        refill?.();
      };
      pa.sheets.replaceChildren(...mep.sheets.map((s) => {
        const box = el("input", { type: "checkbox", checked: !mep.skip.has(s.name) }), len = Math.round(s.nets.reduce((n, o) => n + o.len, 0) / 1000);
        box.addEventListener("change", () => {
          if (box.checked) mep.skip.delete(s.name);
          else mep.skip.add(s.name);
          refill?.();
        });
        return el("label", { className: "opt" }, box, el("span", { className: "grow", textContent: s.name.replace(/\.[a-z]+$/i, "") }), el("span", { className: "lcount", textContent: [len ? `${len}m` : "", s.equips.length ? `${s.equips.length}個` : ""].filter(Boolean).join("・") || "なし" }));
      }));
    };
    const fill = () => {
      list = systemsOf(all.nets);
      pa.under.closest("label").hidden = !list.some((o) => !o.level && o.system.z !== o.system.zu); // 注記から床下・天井が分かっている管だけなら、いらない
      groups = EQUIP_GROUPS.map((g) => ({ ...g, n: all.equips.filter((e) => g.types.includes(e.type)).length })).filter((g) => g.n);
      const m = (l) => Math.round(l.reduce((n, o) => n + o.len, 0) / 1000), pipes = list.filter((o) => !o.system.duct), ducts = list.filter((o) => o.system.duct), n = (...cats) => groups.reduce((q, g) => q + (cats.includes(g.cat) ? g.n : 0), 0);
      const found = [pipes.length ? `配管 ${m(pipes)}m` : "", ducts.length ? `ダクト ${m(ducts)}m` : "", n("equip") ? `機器・器具 ${n("equip")}個` : "", n("elec") ? `リモコン・電気 ${n("elec")}個` : "", n("furn") ? `実験台・家具 ${n("furn")}個` : ""].filter(Boolean);
      pa.msg.textContent = found.length ? `${found.join("・")} が見つかりました。` : "配管・機器が見つかりません。下の「図面をまとめて読む」で、設備図などから足せます。レイヤが非表示なら「レイヤ一覧」で表示してください。「タップ」なら、線を1本ずつ配管にできます。";
      $("pa-other-msg").textContent = mepText();
      pa.ok.disabled = !found.length;
      fillSheets();
      const box = (key) => {
        const on = el("input", { type: "checkbox", checked: !offs.has(key) });
        on.addEventListener("change", () => (on.checked ? offs.delete(key) : offs.add(key)));
        return on;
      };
      const kinds = groups.map((g) => {
        const on = box(g.key);
        return Object.assign(el("label", { className: "opt pa-row" }, on, el("span", { className: "grow", textContent: g.name }), el("span", { className: "lcount", textContent: `${g.n}個` })), { group: g, on });
      });
      const lines = list.map((o) => {
        const d = pipePrefs(o.system, o.level, pa.under.checked), name = `${o.system.name}${o.level ? `(${LEVEL_NAMES[o.level]})` : ""}`;
        const on = box(o.key), z = el("input", { type: "number", step: "any", value: d.z, inputMode: "decimal", ariaLabel: `${name}の高さ(mm)` });
        const chip = el("i", { className: "chip" });
        chip.style.background = aciToCss(o.color, false);
        const row = el("label", { className: "opt pa-row" }, on, chip, el("span", { className: "grow two" }, el("span", { textContent: o.system.name }), el("span", { className: "lcount", textContent: `${o.level ? `${LEVEL_NAMES[o.level]}・` : ""}${Math.round(o.len / 1000)}m` })), z, el("span", { className: "lcount", textContent: "mm" }));
        Object.assign(row, { sys: o, on, z, was: d.z });
        return row;
      });
      // 配管・ダクト・機器・電気・家具に分けて並べる。見出しの印で、まとめて入/切
      const catOf = (r) => r.group?.cat ?? (r.sys.system.duct ? "duct" : "pipe"), rows = [...lines, ...kinds];
      pa.rows.replaceChildren(...CATEGORIES.flatMap((c) => {
        const mine = rows.filter((r) => catOf(r) === c.key);
        if (!mine.length) return [];
        const all = el("input", { type: "checkbox" }), sync = () => {
          all.checked = mine.some((r) => r.on.checked);
          all.indeterminate = all.checked && mine.some((r) => !r.on.checked);
        };
        all.addEventListener("change", () => {
          for (const r of mine) if (r.on.checked !== all.checked) r.on.click();
          sync();
        });
        for (const r of mine) r.on.addEventListener("change", sync);
        sync();
        return [el("label", { className: "opt pa-head" }, all, el("strong", { className: "grow", textContent: c.name })), ...mine];
      }));
    };
    fill();
    pa.under.onchange = fill;
    refill = () => {
      all = pipesOfAll();
      fill();
    };
    if (files) readMepFiles(files);
    const go = await openDialog(pa.dlg);
    refill = null;
    if (!go) return;
    const near = pa.dlg.querySelector("input[name=pa-area]:checked").value === "screen", risersTo = num(pa.top, 100);
    prefs.set("pa.top", String(risersTo));
    const zs = new Map(), used = new Set();
    for (const row of rowsNow()) {
      if (row.on.checked) used.add(row.group?.key ?? row.sys.key);
      if (!row.sys) continue;
      const z = num(row.z, row.was);
      zs.set(row.sys.key, z);
      if (z !== row.was) prefs.set(prefKey(row.sys.system, row.sys.level, pa.under.checked), JSON.stringify({ z })); // 直した高さだけ、覚えておく
    }
    if (!raiseMep(all, { zOf: (s, n) => zs.get(rowKey(n)) ?? pipePrefs(s, n.level, pa.under.checked).z, on: (k) => used.has(k), near, risersTo, known: list })) return flash("3Dにするものがありません(見えている範囲にないか、印が付いていません)");
    if (!v3.xray.checked) {
      v3.xray.checked = true; // 壁の向こうの配管が見えるように
      applyClear();
    }
    await setView("3d");
  }

  /** 2Dで、配管の線をタップ: つながった管をまとめて起こす。もう起こしてあれば、外す。 */
  async function tapPipe({ x, y }, tol) {
    const dist = (p) => Math.min(...p.edges.map(([a, b]) => {
      const [x1, y1] = p.nodes[a], [x2, y2] = p.nodes[b], L2 = (x2 - x1) ** 2 + (y2 - y1) ** 2 || 1;
      const t = Math.max(0, Math.min(1, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / L2));
      return Math.hypot(x1 + (x2 - x1) * t - x, y1 + (y2 - y1) * t - y);
    }));
    const E = getEdits().entities;
    const all = cacheOf().pipes ?? (await busy("配管・機器を読み取っています…", pipesOfAll)), k = getScale();
    // 機器・器具の上をタップ: その機器を起こす。もう起こしてあれば、外す
    const near = all.nets.some((n) => dist(n) <= tol * 0.6), on = parts.list.filter((p) => p.at && shown(p) && inPoly(cornersOf(p, k), x, y)).sort((p, q) => p.w * p.d - q.w * q.d)[0];
    if (on && !near) return void parts.remove(on.id);
    const eq = near ? null : all.equips.filter((e) => inPoly(cornersOf({ at: [e.x / k, e.y / k], rot: e.rot, w: e.w, d: e.d }, k), x, y)).sort((p, q) => p.w * p.d - q.w * q.d)[0];
    if (eq) {
      const made = toParts([], [eq], () => 0, 100).equips;
      for (const p of made) hide.delete(sortOf(p));
      return void parts.addMany(made);
    }
    const had = parts.list.filter((p) => p.nodes).map((p) => ({ p, d: dist(p) })).filter((q) => q.d <= tol).sort((p, q) => p.d - q.d)[0];
    let net = all.nets.map((n) => ({ n, d: dist(n) })).filter((q) => q.d <= tol).sort((p, q) => p.d - q.d)[0];
    if (had && (!net || had.d <= net.d + 0.01)) {
      parts.remove(had.p.id);
      return;
    }
    if (!net) {
      // レイヤ名から系統が分からない線: タップした線のレイヤを、配管として読む
      const i = pickEntity(E, x, y, tol, (e) => (e.type === "LINE" || e.type === "ARC") && isVisible(e));
      if (i >= 0) {
        const name = names().get(E[i].layer) ?? "";
        const system = systemOf(name) ?? { key: "other", name: name || "配管", a: 25, z: 2700, zu: -300 };
        const r = recognizePipes(E, { scale: getScale(), isVisible, names: names(), picks: [{ layer: E[i].layer, system }], near: { x, y, tol }, minNet: 200 });
        if (r.nets[0]) net = { n: { ...r.nets[0], ...(levelOfSheet(nowTexts()) ? { level: levelOfSheet(nowTexts()) } : {}) } };
      }
    }
    if (!net) return flash("ここには、配管の線が見つかりません。配管の線の上をタップしてください");
    const z = $("p-z").value === "" ? null : num($("p-z"), 2700);
    showSort("pipe", "duct");
    parts.addMany(toParts([net.n], all.equips, (s, n) => z ?? pipePrefs(s, n.level).z, Number(prefs.get("pa.top", "100"))).pipes);
  }

  // ---- 2D・3D の切り替え ----
  const planCenter = () => {
    const w = viewer.canvas.clientWidth, h = viewer.canvas.clientHeight, c = viewer.toWorld(w / 2, h / 2), s = getScale() / 1000;
    return { x: c.x * s, z: -c.y * s, width: (w / viewer.view.s) * s };
  };

  function refresh() {
    stale = true;
    viewer.redraw();
    if (view === "2d" || !view3d?.renderer) return;
    rebuild();
  }

  function rebuild() {
    stale = false;
    const scale = getScale(), E = getEdits().entities;
    if (selected && !parts.list.some((p) => p.id === selected && shown(p))) selected = null;
    view3d.setParts(buildScene(parts.list.filter(shown), E, { scale }));
    view3d.setPlan(E, { scale, hidden: viewer.hiddenLayers, visible: v3.plan.checked });
    view3d.select(selected);
    v3.empty.hidden = parts.list.length > 0;
    $("v3d-ceil-row").hidden = !parts.list.some((p) => p.kind === "ceiling");
    renderShow();
    renderList();
    renderEdit();
  }

  let switching = 0;
  let cameFrom = null; // 2Dで見ていた場所(3Dのカメラを置いたら、消す)
  async function setView(next) {
    if (!getEdits() && next !== "2d") return;
    const me = ++switching;
    const prev = view;
    if (prev === "2d") cameFrom = planCenter(); // 準備中にもう一度切り替えても、見る場所を忘れないように、置くまで持っておく
    view = next;
    v3.work.dataset.view = next;
    document.body.dataset.view = next;
    for (const b of document.querySelectorAll("[data-view-btn]")) b.setAttribute("aria-pressed", String(b.dataset.viewBtn === next));
    if (next === "2d") {
      v3.root.hidden = true;
      if (prev !== "2d" && view3d?.renderer) {
        // 3Dで見ていた場所を、2Dに映す
        const p = view3d.planView(), s = getScale() / 1000;
        view3d.stop();
        requestAnimationFrame(() => {
          const w = viewer.canvas.clientWidth, h = viewer.canvas.clientHeight;
          const k = Math.min(Math.max((w * s) / p.width, viewer.fitScale * 0.5), viewer.fitScale * 60);
          viewer.view = { s: k, tx: w / 2 - (p.x / s) * k, ty: h / 2 + (-p.z / s) * k };
          viewer.redraw();
        });
      }
      return;
    }
    v3.root.hidden = false;
    v3.info.textContent = "3Dを準備しています…";
    try {
      view3d ??= new View3D(v3.canvas);
      view3d.onPick = onPick;
      view3d.setSpeed(speedNow());
      await view3d.init();
      if (me !== switching) return;
      view3d.walls = wallsNow();
      view3d.ceiling = v3.ceil.checked;
      view3d.resize();
      if (stale || !view3d.pickables.length) rebuild();
      showInfo();
      const from = cameFrom;
      cameFrom = null;
      if (from) {
        // 2Dで見ていた場所を、真上から見た所から、斜めへ傾ける。図面の外まで見えているときは、部品の全体に合わせる
        const b = view3d.bounds;
        const off = b && (from.x < b.x0 - 5 || from.x > b.x1 + 5 || from.z < b.z0 - 5 || from.z > b.z1 + 5);
        if (off || (b && from.width > (b.x1 - b.x0) * 1.6)) view3d.setView("iso");
        else view3d.lookFromPlan(from);
      }
      view3d.start();
    } catch (err) {
      v3.info.textContent = `3Dを表示できませんでした: ${err?.message ?? err}`;
    }
  }

  function showInfo() {
    v3.info.textContent = parts.list.length === 0 ? "" : "指1本で回す・2本で拡大。タップで選んで、高さなどを直す";
  }

  // ---- 3Dでの選択と手直し ----
  function onPick(hit) {
    if (slopePick && selected) {
      const p = parts.list.find((q) => q.id === selected);
      slopePick = false;
      if (hit?.id === selected && p?.nodes) {
        const s = getScale() / 1000, ratio = Math.max(10, num($("ve-slope") ?? { value: "" }, 100));
        parts.update((q) => q.id === p.id, { dz: slopeHeights(p, getScale(), { x: hit.at.x / s, y: -hit.at.z / s }, ratio), slope: ratio });
        return;
      }
      renderEdit();
      return;
    }
    selected = hit?.id ?? null;
    view3d.select(selected);
    renderEdit();
  }

  const field = (label, value, onChange, unit = "mm") => {
    const input = el("input", { type: "number", step: "any", value, inputMode: "decimal", ariaLabel: label });
    input.addEventListener("change", () => {
      const v = Number(input.value);
      if (input.value !== "" && Number.isFinite(v)) onChange(v, input);
    });
    return el("label", {}, label, input, unit);
  };
  const button = (text, fn) => {
    const b = el("button", { type: "button", className: "btn small", textContent: text });
    b.addEventListener("click", fn);
    return b;
  };

  function renderEdit() {
    const p = parts.list.find((q) => q.id === selected);
    v3.edit.hidden = !p;
    if (!p) return;
    const me = (q) => q.id === p.id;
    const set = (patch) => parts.update(me, patch);
    const rows = [el("strong", { textContent: p.label || (p.kind === "pipe" ? "配管" : "壁") })];
    if (p.kind === "equip") {
      const kinds = el("select", { ariaLabel: "種類" });
      for (const g of EQUIP_GROUPS) for (const t of g.types) kinds.append(el("option", { value: t, textContent: equipName(t), selected: t === p.type }));
      kinds.addEventListener("change", () => set({ h: undefined, base: undefined, ...placeEquip({ type: kinds.value, w: p.w, d: p.d }, { ceiling: ceilingAt(p.at[0] * getScale(), p.at[1] * getScale()) ?? usualCeiling(), duct: usualCeiling() + 250 }), type: kinds.value, label: `${equipName(kinds.value)}${p.key ? ` ${p.key}` : ""}` }));
      rows.push(el("label", {}, "種類", kinds), field("高さ", p.z0, (v) => set({ z0: v })), field("幅", p.w, (v) => v > 0 && set({ w: v })), field("奥行", p.d, (v) => v > 0 && set({ d: v })));
      rows.push(button("90°回す", () => set({ rot: (p.rot + 90) % 360 })));
      const g = groupOfEquip(p.type);
      rows.push(button("同じ種類を全部この高さに", () => parts.update((q) => q.kind === "equip" && groupOfEquip(q.type) === g, { z0: p.z0 })));
    } else if (p.kind === "ceiling") rows.push(field("天井の高さ", p.z0, (v) => set({ z0: v })));
    else if (p.kind === "wall") {
      rows.push(field("高さ", p.h ?? 2700, (v) => v > 0 && set({ h: v })), field("下端", p.z0, (v) => set({ z0: v })));
      if (p.thick > 0) rows.push(field("厚み", Math.round(p.thick), (v) => v > 0 && set({ thick: v })));
      // 建具表から読んだ寸法(開口ごと)。直すと、その開口だけが変わる
      const own = (p.openings ?? []).filter((o) => o.top !== undefined && o.type !== "gap");
      for (const o of own.slice(0, 6)) {
        const patch = (v) => set({ openings: p.openings.map((q) => (q === o ? { ...q, ...v } : q)) });
        if (o.type === "window") rows.push(field(`${o.key ?? "窓"} 下`, o.sill ?? 0, (v) => patch({ sill: v })));
        rows.push(field(`${o.key ?? "開口"} 上`, o.top, (v) => v > 0 && patch({ top: v })));
      }
      if (p.openings?.some((o) => o.top === undefined && (o.type === "door" || o.type === "open"))) rows.push(field("扉の高さ", p.doorTop ?? WALL_DEFAULTS.doorTop, (v) => v > 0 && set({ doorTop: v })));
      if (p.openings?.some((o) => o.top === undefined && o.type === "glass") && !p.openings.some((o) => o.type === "window")) rows.push(field("ガラスの上", p.windowTop ?? WALL_DEFAULTS.windowTop, (v) => v > 0 && set({ windowTop: v })));
      if (p.openings?.some((o) => o.top === undefined && o.type === "window")) rows.push(field("窓の下", p.sill ?? WALL_DEFAULTS.sill, (v) => set({ sill: v })), field("窓の上", p.windowTop ?? WALL_DEFAULTS.windowTop, (v) => set({ windowTop: v })));
      rows.push(button(p.clear ? "透明をやめる" : "この壁を透明に", () => {
        set({ clear: p.clear ? undefined : true });
        view3d.select((selected = null)); // 選んだ印を消して、透明になった所が見えるようにする
        renderEdit();
      }));
      if (p.openings?.some((o) => o.type !== "gap")) rows.push(button("開口をふさぐ", () => set({ openings: [] })));
      if (p.seg || p.poly) rows.push(button("この高さを全部の壁に", () => parts.update((q) => q.kind === "wall" && (q.seg || q.poly), { h: p.h, z0: p.z0, ...(p.seg ? { doorTop: p.doorTop, sill: p.sill, windowTop: p.windowTop } : {}) })));
    } else {
      rows.push(field("中心の高さ", p.z0, (v) => set({ z0: v })));
      if (p.nodes) {
        const now = [...new Set(p.edges.map((e) => e[2]))];
        const sel = el("select", { ariaLabel: "口径" });
        if (now.length > 1) sel.append(el("option", { value: "", textContent: [...now].sort((a, b) => a - b).map((a) => sizeName(p, a)).join("・") }));
        for (const a of [...new Set([...sizesOf(p), ...now])].sort((q, r) => q - r)) sel.append(el("option", { value: String(a), textContent: sizeName(p, a) }));
        sel.value = now.length > 1 ? "" : String(now[0]);
        sel.addEventListener("change", () => {
          const a = Number(sel.value);
          if (a > 0) set({ edges: p.edges.map(([i, j]) => [i, j, a]), risers: p.risers.map(([i, , to]) => (to === undefined ? [i, a] : [i, a, to])), sized: true });
        });
        rows.push(el("label", {}, "口径", sel));
        if (p.risers.length) rows.push(field("立管の先", p.risersTo ?? 100, (v) => set({ risersTo: v })));
        const slope = field("勾配 1/", p.slope ?? 100, () => {}, "");
        slope.querySelector("input").id = "ve-slope";
        rows.push(slope, button(slopePick ? "下流の端をタップ…" : "勾配を付ける", () => {
          slopePick = !slopePick;
          renderEdit();
        }));
        if (p.dz) rows.push(button("水平に戻す", () => set({ dz: undefined, slope: undefined })));
        rows.push(button("同じ系統を全部この高さに", () => parts.update((q) => q.sys === p.sys && q.level === p.level && Boolean(q.nodes), { z0: p.z0, risersTo: p.risersTo })));
      } else rows.push(field("外径", p.dia ?? 50, (v) => v > 0 && set({ dia: v })));
    }
    if (p.src) rows.push(el("span", { className: "note src", textContent: `描いてある図面: ${p.src.replace(/\.[a-z]+$/i, "")}` }));
    rows.push(button("消す", () => {
      parts.remove(p.id);
      selected = null;
      renderEdit();
    }));
    rows.push(button("閉じる", () => onPick(null)));
    v3.edit.replaceChildren(...rows);
  }

  /** 部品の一覧: 種類・系統ごとにまとめて、出す/隠す・消す。手で作った部品は、1つずつ。 */
  function renderList() {
    const groups = new Map();
    for (const p of parts.list) {
      const key = p.auto ? (p.nodes ? p.label : p.at ? groupOfEquip(p.type).name : p.rects ? (p.low ? "下がり天井" : "天井") : p.poly ? "柱" : "壁") : p.id;
      const g = groups.get(key) ?? { name: p.auto ? key : describePart(p), sort: sortOf(p), items: [] };
      g.items.push(p);
      groups.set(key, g);
    }
    const line = (g) => {
      const ids = new Set(g.items.map((p) => p.id));
      const on = el("input", { type: "checkbox", checked: g.items.some((p) => !p.off), ariaLabel: `${g.name}を表示` });
      on.addEventListener("change", () => {
        for (const p of parts.list) if (ids.has(p.id)) p.off = on.checked ? undefined : true; // 表示だけの切り替え(「戻す」の対象にしない)
        parts.onChange();
      });
      return el("li", { className: "row-part" }, el("label", {}, on, el("span", { textContent: g.items.length > 1 ? `${g.name} ${g.items.length}個` : g.name })), button("消す", () => {
        if (g.items.length > 1 && !confirm(`${g.name} ${g.items.length}個を消します。よろしいですか?(「戻る」で元に戻せます)`)) return;
        parts.removeWhere((p) => ids.has(p.id));
      }));
    };
    // 種類ごとに分けて並べる。見出しの印で、まとめて表示/非表示
    v3.parts.replaceChildren(...SORTS.flatMap((c) => {
      const mine = [...groups.values()].filter((g) => g.sort === c.key);
      if (!mine.length) return [];
      const on = el("input", { type: "checkbox", checked: !hide.has(c.key), ariaLabel: `${c.name}を表示` });
      on.addEventListener("change", () => setHide(on.checked ? [...hide].filter((k) => k !== c.key) : [...hide, c.key]));
      return [el("li", { className: "row-part head" }, el("label", {}, on, el("strong", { textContent: c.name }))), ...(hide.has(c.key) ? [] : mine.map(line))];
    }));
    if (parts.list.length === 0) v3.parts.append(el("li", { className: "note", textContent: "部品はありません" }));
  }

  // ---- 2Dの上に、部品を重ねる ----
  function drawOver2d({ ctx, view: v, dpr, forExport }) {
    if (forExport || parts.list.length === 0) return;
    const S = (x, y) => [x * v.s + v.tx, v.ty - y * v.s];
    const scale = getScale(), mode = getMode();
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.setLineDash([]);
    ctx.globalAlpha = mode === "wall" || mode === "pipe" ? 0.55 : 0.3; // 3D化している最中は、はっきり
    const poly = (pts) => pts.forEach(([x, y], i) => (i ? ctx.lineTo(...S(x, y)) : ctx.moveTo(...S(x, y))));
    ctx.fillStyle = "#f08a24";
    ctx.beginPath();
    for (const p of parts.list) {
      if (!shown(p) || p.kind !== "wall") continue;
      if (p.poly) {
        poly(p.poly);
        ctx.closePath();
      } else if (p.seg) {
        const [x1, y1, x2, y2] = p.seg, L = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / L, uy = (y2 - y1) / L, h = p.thick / scale / 2;
        let s = 0;
        const solid = (a, b) => {
          if (b <= a) return;
          poly([[a, h], [b, h], [b, -h], [a, -h]].map(([t, d]) => [x1 + ux * t - uy * d, y1 + uy * t + ux * d]));
          ctx.closePath();
        };
        for (const o of p.openings) {
          if (o.type === "gap") continue;
          solid(s, o.a / scale);
          s = o.b / scale;
        }
        solid(s, L);
      }
    }
    ctx.fill();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const p of parts.list) {
      if (!shown(p)) continue;
      if (p.kind === "wall" && p.path) {
        ctx.strokeStyle = "#f08a24";
        ctx.lineWidth = Math.max(3, (p.thick / scale) * v.s);
        ctx.beginPath();
        poly(p.path);
        if (p.closed) ctx.closePath();
        ctx.stroke();
      } else if (p.nodes) {
        ctx.strokeStyle = aciToCss(p.color, false);
        ctx.lineWidth = Math.max(5, (outerOf(p, p.edges[0][2]) / scale) * v.s);
        ctx.beginPath();
        for (const [a, b] of p.edges) poly([p.nodes[a], p.nodes[b]]);
        ctx.stroke();
      } else if (p.at) {
        ctx.fillStyle = "#c026d3";
        ctx.beginPath();
        poly(cornersOf(p, scale));
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // ---- 操作の速さ(1〜10。標準は、回す4・動かす5・拡大縮小5) ----
  const SPEEDS = [["rotate", $("v3d-rot"), 4, 10], ["pan", $("v3d-pan"), 5, 5], ["zoom", $("v3d-zoom"), 5, 5]]; // 名前・つまみ・標準・倍率1になる目盛り
  const speedNow = () => Object.fromEntries(SPEEDS.map(([name, input, , unit]) => [name, Number(input.value) / unit]));
  const applySpeed = () => {
    for (const [, input] of SPEEDS) input.nextElementSibling.textContent = input.value;
    view3d?.setSpeed(speedNow());
  };
  for (const [name, input, std] of SPEEDS) {
    input.value = prefs.get(`v3d.${name}`, String(std));
    input.addEventListener("input", () => {
      prefs.set(`v3d.${name}`, input.value);
      applySpeed();
    });
  }
  applySpeed();
  const speedBtn = $("v3d-speed-btn");
  const showSpeed = (on) => {
    $("v3d-speed").hidden = !on;
    speedBtn.setAttribute("aria-pressed", String(on));
    if (on) $("v3d-clear").hidden = true;
    if (on) openShow(false);
  };
  // ---- 表示する種類(配管・機器など) ----
  const showBtn = $("v3d-show-btn");
  function openShow(on) {
    $("v3d-show").hidden = !on;
    showBtn.setAttribute("aria-pressed", String(on));
    if (!on) return;
    $("v3d-clear").hidden = true;
    showSpeed(false);
    renderShow();
  }
  showBtn.addEventListener("click", () => openShow($("v3d-show").hidden));
  $("v3d-show-close").addEventListener("click", () => openShow(false));
  speedBtn.addEventListener("click", () => showSpeed($("v3d-speed").hidden));
  $("v3d-speed-close").addEventListener("click", () => showSpeed(false));
  $("v3d-speed-reset").addEventListener("click", () => {
    for (const [name, input, std] of SPEEDS) {
      input.value = String(std);
      prefs.set(`v3d.${name}`, String(std));
    }
    applySpeed();
  });

  // ---- 壁を透明にする(タイルで入/切。透明度は、つまみで変える。1枚だけは、壁を選んで「この壁を透明に」) ----
  const clear = { box: $("v3d-clear"), range: $("v3d-alpha"), fit: $("v3d-alpha-fit"), one: $("v3d-alpha-one") };
  clear.range.value = prefs.get("v3d.clear", "85");
  clear.fit.checked = prefs.get("v3d.clearFit", "") === "1";
  const wallsNow = () => (v3.xray.checked ? { alpha: 1 - Number(clear.range.value) / 100, fittings: clear.fit.checked } : { alpha: 1, fittings: false });
  const applyClear = () => {
    clear.range.nextElementSibling.textContent = `${clear.range.value}%`;
    if (view3d?.renderer) view3d.setWalls(wallsNow());
  };
  const showClear = (on) => {
    clear.box.hidden = !on;
    clear.one.hidden = !parts.list.some((p) => p.clear);
    if (on) {
      showSpeed(false);
      openShow(false);
    }
  };
  for (const [input, key] of [[clear.range, "v3d.clear"], [clear.fit, "v3d.clearFit"]]) input.addEventListener("input", () => {
    prefs.set(key, input === clear.fit ? (input.checked ? "1" : "") : input.value);
    v3.xray.checked = true;
    applyClear();
  });
  $("v3d-alpha-off").addEventListener("click", () => {
    v3.xray.checked = false;
    applyClear();
    showClear(false);
  });
  $("v3d-alpha-close").addEventListener("click", () => showClear(false));
  clear.one.addEventListener("click", () => {
    parts.update((p) => p.clear, { clear: undefined });
    clear.one.hidden = true;
  });
  applyClear();

  // ---- ボタン ----
  for (const b of document.querySelectorAll("[data-view-btn]")) b.addEventListener("click", () => b.dataset.viewBtn !== view && setView(b.dataset.viewBtn));
  for (const b of document.querySelectorAll("[data-auto]")) b.addEventListener("click", () => (b.dataset.auto === "wall" ? autoWalls() : autoPipes()));
  for (const b of document.querySelectorAll("[data-tap]")) b.addEventListener("click", async () => {
    if (view === "3d") await setView("2d");
    setMode(b.dataset.tap);
  });
  for (const b of v3.root.querySelectorAll("[data-v3d-view]")) b.addEventListener("click", () => view3d?.setView(b.dataset.v3dView));
  $("fit").addEventListener("click", () => view !== "2d" && view3d?.setView("iso"));
  v3.plan.addEventListener("change", () => view3d?.renderer && getEdits() && view3d.setPlan(getEdits().entities, { scale: getScale(), hidden: viewer.hiddenLayers, visible: v3.plan.checked }));
  v3.xray.addEventListener("change", () => {
    applyClear();
    showClear(v3.xray.checked);
  });
  v3.ceil.addEventListener("change", () => view3d?.renderer && view3d.setCeiling(v3.ceil.checked));
  $("v3d-undo").addEventListener("click", undo);
  v3.listBtn.addEventListener("click", () => {
    v3.list.hidden = !v3.list.hidden;
    v3.listBtn.setAttribute("aria-pressed", String(!v3.list.hidden));
  });
  new ResizeObserver(() => view !== "2d" && view3d?.resize()).observe(v3.root);

  return {
    refresh,
    setView,
    /** 壁を透明にして、透明度の調節を開く・速さの調節を開く(2Dなら、3Dにしてから)。 */
    async openClear() {
      if (view === "2d") await setView("3d");
      v3.xray.checked = true;
      applyClear();
      showClear(true);
    },
    async openShow() {
      if (view === "2d") await setView("3d");
      openShow(true);
    },
    async openSpeed() {
      if (view === "2d") await setView("3d");
      showSpeed(true);
    },
    tapWall,
    tapPipe,
    /** 建築図がドラッグされた: 「壁を自動で起こす」の画面で読み取る(開いていなければ開く)。 */
    drawingsAt,
    /** 設備図だけなら「配管・機器」、建築図があれば「壁」の画面で読む。 */
    addWallsFrom: (files) => {
      if ($("wa").open) return readSet(files);
      if ($("pa").open) return readMepFiles(files);
      return files.every((f) => mepKindOf(f.name)) ? autoPipes(files) : autoWalls(files);
    },
    readWalls: () => wallsOfAll().walls,
    drawOver2d,
    view3d: () => view3d, // 検証用
    get view() {
      return view;
    },
    /** 図形の編集やレイヤの表示が変わったとき: 読み取り結果を捨てる。 */
    invalidate() {
      version += 1;
      stale = true;
    },
    /** 別の図面を開いたとき。 */
    reset() {
      set = null;
      mep = null;
      hide.clear();
      version += 1;
      stale = true;
      selected = null;
      slopePick = false;
      if (view !== "2d") setView("2d");
    },
    hasPipeLayers: () => findPipeLayers(getEdits()?.entities ?? [], { scale: getScale(), isVisible, names: names() }).length > 0,
    systems: PIPE_SYSTEMS,
  };
}
