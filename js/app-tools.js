// 測定・注釈・図形の編集・書き出し・保存の画面まわり。図面を開いたとき onOpened() を呼ぶ。
import { AnnotationStore } from "./annotations.js";
import { drawAnnotations } from "./annotation-render.js";
import { SnapIndex } from "./geometry.js";
import { ToolController, SHAPE_MODES, ATTR_MODES } from "./tools.js";
import { LineCommands } from "./line-commands.js";
import { aciToCss } from "./aci.js";
import { EditStore } from "./edits.js";
import { ObjectTool } from "./object-tool.js";
import { makeJpegPdf } from "./pdf.js";
import { batchToPdf } from "./batch-pdf.js";
import { prepareFigure } from "./figure-import.js";
import { buildDxf } from "./dxf-export.js";
import { PartStore, isPartSource } from "./parts3d.js";
import { followers, inverseXf, isMovable, movePart, planRealign } from "./parts-follow.js";
import { askColor, colorSummary } from "./color-dialog.js";
import { setup3d } from "./app-3d.js";
import { detectWalls } from "./wall-detect.js";
import { readDxfText } from "../vendor/ezjww.mjs";

const $ = (id) => document.getElementById(id);
const el0 = (sel) => document.querySelector(sel);

const finePointer = typeof matchMedia === "function" && matchMedia("(pointer: fine)").matches;
// 指示のうしろに付ける、点の取り方(Jw_cadの (L)free (R)Read と同じ)
const HOW = finePointer ? "左クリック=自由な点 右クリック=端点に合わせる" : "タップ=近くの端点に合う 長押し=自由な点";
const SHAPE_STEPS = { line: ["始点", "終点"], arrow: ["根元", "先端"], rect: ["1つめの角", "向かいの角"], circle: ["中心", "円周上の点"] };

const prefs = {
  get(key, fallback) {
    try {
      return localStorage.getItem(`jww-reading.${key}`) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`jww-reading.${key}`, value);
    } catch {
      // 保存できない環境では、毎回の既定値で動く
    }
  },
};

/** 変更の有無の判定に使う、保存内容の核(注釈・縮尺・図形の編集記録)。 */
export function coreOf(snap) {
  return JSON.stringify({ items: snap?.items ?? [], scale: snap?.settings?.scale ?? null, ops: snap?.edits?.ops ?? [], parts: snap?.parts?.items ?? [] });
}

export function setupTools({ viewer, getModel, getFileName, storage, ensureLayerVisible = () => {} }) {
  const el = {
    bar: $("tools"), ctrl: $("ctrl"), scale: $("scale"), hint: $("tool-hint"), how: $("tool-how"), confirm: $("t-confirm"),
    base: $("t-base"), stretch: $("t-stretch"), num: $("t-num"), shapeNum: $("t-shape-num"), save: $("t-save"),
    off: $("off"), offTitle: $("off-title"), offHint: $("off-hint"), offDx: $("off-dx"), offDy: $("off-dy"), offDxLabel: $("off-dx-label"), offDyRow: $("off-dy-row"),
    add: $("t-add"), color: $("t-color"), lock: $("t-lock"), fixPos: $("t-fixpos"), rl: $("t-rl"), rr: $("t-rr"), big: $("t-big"), small: $("t-small"),
    done: $("t-done"), cancel: $("t-cancel"), copy: $("t-copy"), edit: $("t-edit"), del: $("t-del"), undo: $("t-undo"), exportBtn: $("t-export"),
    txt: $("txt"), txtInput: $("txt-input"), txtTitle: $("txt-title"), txtSizeRow: $("txt-size-row"), txtSize: $("txt-size"), resume: $("resume"),
    aOpts: $("a-opts"), wTrace: $("w-trace"), pOpts: $("p-opts"), pick: $("t-pick"), attrInfo: $("attr-info"), attrChip: $("attr-chip"), attrReset: $("t-attr-reset"),
    lOpts: $("l-opts"), rOpts: $("r-opts"), cOpts: $("c-opts"), oOpts: $("o-opts"), kOpts: $("k-opts"), eOpts: $("e-opts"),
    oDist: $("o-d"), oBoth: $("o-both"), oAgain: $("o-again"), kSplit: $("k-split"), eBase: $("e-base"),
    autoWall: $("t-autowall"), wOpts: $("w-opts"), wH: $("w-h"), wT: $("w-t"), wZ: $("w-z"), wA: $("w-a"), to3d: $("t-3d"),
    ex: $("ex"), exMsg: $("ex-msg"), exOverlay: $("ex-overlay"), exAutosave: $("ex-autosave"), exDraft: $("ex-draft"),
  };

  let storeKey = null; // 図面ごとの保存先(中身のSHA-256)。保存した状態=storeKey、下書き=draft:storeKey
  let snapIndex = null;
  let edits = null; // 図面の図形の編集記録(図面を開くたびに作る)
  let unloadedParts = null; // 読み込めなかった保存済みの3D部品(そのまま持ち続ける)
  let sourceBytes = null; // 開いている図面の原本(DXFへの書き出しに使う)
  let sourceIsDxf = false; // 原本がDXFのとき、DXFへの書き出しは未対応
  let unloadedEdits = null; // 読み込めなかった保存済みの編集(上書きして失わないよう、そのまま持ち続ける)
  let savedCore = coreOf(null); // 最後に保存した状態の核。いまの状態と違えば「未保存」
  let loading = false; // 図面を開く途中(読み込みによる変化は、変更として扱わない)
  let autosave = prefs.get("autosave", "off") === "on";
  let keepDraft = prefs.get("draft", "on") === "on";
  let flashText = "";
  let flashTimer = 0;
  let afterTimer = 0;
  const history = []; // 「戻す」の順序: "ann"(注釈) / "edit"(図形の編集)

  el.exAutosave.checked = autosave;
  el.exDraft.checked = keepDraft;

  const flash = (text) => {
    flashText = text;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      flashText = "";
      document.body.classList.remove("flashing");
      syncUi();
    }, 3500);
    document.body.classList.add("flashing");
    syncUi();
  };

  const snapshot = () => ({
    app: "JWW-Reading",
    version: 1,
    file: storeKey ? { key: storeKey } : null,
    settings: store.settings,
    items: store.items,
    edits: edits && (edits.ops.length > 0 || !unloadedEdits) ? edits.toJSON() : (unloadedEdits ?? null),
    parts: edits && (parts.list.length > 0 || !unloadedParts) ? parts.toJSON(edits.baseCount) : (unloadedParts ?? null),
  });

  const isDirty = () => coreOf(snapshot()) !== savedCore;

  /** 最後に保存した状態として、端末に書く。下書きは、不要になるので消す。 */
  async function commitSave({ quiet = false } = {}) {
    if (!storeKey) return;
    const snap = snapshot();
    const ok = await storage.set(storeKey, snap);
    if (!ok) {
      flash("保存できませんでした(この端末で、保存が許可されていません)");
      return;
    }
    await storage.delete(`draft:${storeKey}`);
    savedCore = coreOf(snap);
    updateSaveButton();
    if (!quiet) flash("保存しました");
  }

  async function writeDraft() {
    if (!storeKey) return;
    if (isDirty()) await storage.set(`draft:${storeKey}`, snapshot());
    else await storage.delete(`draft:${storeKey}`);
  }

  function updateSaveButton() {
    const dirty = isDirty();
    el.save.classList.toggle("dirty", dirty);
  }

  /** 変更があったとき: 未保存の表示を更新し、設定に応じて、自動保存または下書きを残す。 */
  function afterChange() {
    if (loading) return;
    clearTimeout(afterTimer);
    afterTimer = setTimeout(() => {
      updateSaveButton();
      if (autosave) commitSave({ quiet: true });
      else if (keepDraft) writeDraft();
    }, 300);
  }

  const textRects = new Map(); // 画面に描いたコメントの四角(選ぶときの当たり判定用)
  const refreshMarks = () => snapIndex?.setMarks(store.items.filter((i) => i.kind === "mark").map((i) => i.at));
  const store = new AnnotationStore(() => {
    viewer.redraw();
    afterChange();
    refreshMarks(); // 基準点は、寸法や移動の吸着の対象にする
    syncUi(); // 取り消しなどで、選んでいた注釈がなくなったときに、ボタンの表示を合わせる
  });
  store.onCheckpoint = () => history.push("ann");
  const parts = new PartStore(() => {
    afterChange();
    three.refresh();
    checkPosition();
    syncUi();
  }); // 3D部品(平面図の図形に、高さなどをつけたもの)
  parts.onAdd = () => history.push("part");

  // ---- 固定・ズレの直し ----
  // 固定: もとの図面を動かせなくする。3Dの部品がある図面は、はじめから固定する(「固定」を押して外した図面は、外したまま)
  const isLocked = () => {
    const v = storeKey ? prefs.get(`lock.${storeKey}`, "") : "";
    return v ? v === "on" : parts.list.length > 0;
  };
  let realign = null; // 3Dの壁が図面とずれているときの、直し方
  let checkTimer = 0;
  function checkPosition() {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(() => {
      const had = Boolean(realign);
      realign = edits && !loading ? planRealign({ parts: parts.list, edits, scale: getScale(), recognize: () => three.readWalls() }) : null;
      if (had !== Boolean(realign)) syncUi();
    }, 500);
  }
  function fixPosition() {
    const plan = realign;
    if (!plan) return;
    realign = null;
    if (plan.type === "drawing") objectTool.restorePosition(plan.ops);
    else parts.update(isMovable, (p) => movePart(p, plan.xf));
    syncUi();
  }

  const getScale = () => {
    const n = Math.round(Number(el.scale.value));
    return Number.isFinite(n) && n >= 1 ? n : 100;
  };

  const objectTool = new ObjectTool({
    viewer,
    edits: null,
    getSnap: () => snapIndex,
    getScale: () => getScale(),
    askOffset: (title, hint, opts) => askOffset(title, hint, opts),
    onState: () => syncUi(),
    onNotice: (msg) => flash(msg),
    onMove: (ids, xf) => {
      if (!parts.list.length) return [];
      const moved = followers(parts.list, ids.map((i) => edits.entities[i]), getScale());
      parts.follow(moved, (p) => movePart(p, xf));
      return moved;
    },
    onUnmove: (op) => {
      if (!parts.list.length || op.alone) return;
      // いま動かした図形の上にある部品だけを戻す(前の版で図形だけが動いたときは、部品は元の場所にあるので、動かさない)
      let back = followers(parts.list, op.ids.map((i) => edits.entities[i]), getScale());
      if (!op.partIds && back.length < parts.list.length / 2) back = []; // 追従の記録がない移動で、少しだけ重なるのは、たまたま重なった部品
      parts.follow([...back, ...(op.partIds ?? [])], (p) => movePart(p, inverseXf(op.xf)));
    },
  });

  const inputNum = (id) => {
    const v = $(id).value;
    return v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
  };
  // 複線・コーナー・伸縮
  const lines = new LineCommands({
    viewer,
    objectTool,
    getScale,
    snapPoint: (point) => tools.snapPoint(point),
    getStyle: () => tools.lineStyle,
    getDistance: () => inputNum("o-d") ?? 0,
    onNotice: (msg) => msg && flash(msg),
    // パソコンの左クリックで線を選んだら、間隔をすぐ打てるようにする(右クリックは、前回の間隔のまま。Jw_cadと同じ)
    onPicked: (point) => {
      if (!point.free) return;
      el.oDist.focus();
      el.oDist.select();
    },
    onState: () => syncUi(),
  });

  const tools = new ToolController({
    viewer,
    store,
    objectTool,
    lineCommands: lines,
    getShapeOptions: () => ({ ortho: $("l-ortho").checked, angle: inputNum("l-angle"), length: inputNum("l-len") ?? 0, w: inputNum("r-w") ?? 0, h: inputNum("r-h") ?? 0, radius: inputNum("c-r") ?? 0 }),
    getScale,
    getSnap: () => snapIndex,
    getDrawStyle: () => {
      const w = getModel()?.writeLayer;
      if (w) ensureLayerVisible(w.key); // 描き足した図形が、隠れたレイヤに入って見えなくならないようにする
      return w ? { layer: w.key, color: w.color } : {};
    },
    getWallParams: () => wallParams(),
    onWall: ({ path, closed }) => makeWall(path, closed),
    onTapWall: (at, tol) => three.tapWall(at, tol),
    onTapPipe: (at, tol) => three.tapPipe(at, tol),
    askText: (at, initial) => askText(at, initial),
    askDrawText: ({ initial, height }) => askDrawText(initial, height),
    onNotice: (msg) => flash(msg),
    askOffset: (title, hint, opts) => askOffset(title, hint, opts),
    getTextRect: (id) => textRects.get(id) ?? null,
    onState: () => syncUi(),
  });

  viewer.overlay = (frame) => {
    three.drawOver2d(frame);
    if (!frame.forExport) textRects.clear();
    const snap = tools.mode === "select" ? objectTool.snapHit : tools.snap;
    drawAnnotations(frame, { items: store.items, draft: tools.draft ?? tools.ghost, snap, selectedId: tools.selectedId, rects: textRects });
    if (tools.mode === "select") objectTool.drawOverlay(frame);
    else if (tools.editsLine) lines.drawOverlay(frame);
  };

  /**
   * 横・縦の距離(実寸mm)を入力してもらう。やめたら null。
   * single を指定すると、1つの数値だけを聞く(例: 円の半径)。このとき、返す値は dx に入る。
   */
  function askOffset(title, hint = "", { single = "" } = {}) {
    return new Promise((resolve) => {
      el.offTitle.textContent = title;
      el.offHint.textContent = hint;
      el.offDxLabel.textContent = single || "横(→が+)";
      el.offDyRow.hidden = Boolean(single);
      el.offDx.value = "0";
      el.offDy.value = "0";
      el.off.addEventListener(
        "close",
        () => {
          if (el.off.returnValue !== "ok") return resolve(null);
          const dx = Number(el.offDx.value);
          const dy = single ? 0 : Number(el.offDy.value);
          resolve(Number.isFinite(dx) && Number.isFinite(dy) ? { dx, dy } : null);
        },
        { once: true }
      );
      el.off.returnValue = "cancel";
      el.off.showModal();
      el.offDx.focus();
      el.offDx.select();
    });
  }

  /** 文字入力のダイアログ。withSize のとき、文字の高さも聞く。やめたら null。 */
  function openTextDialog({ title, initial = "", height = null }) {
    return new Promise((resolve) => {
      el.txtTitle.textContent = title;
      el.txtInput.value = initial;
      el.txtSizeRow.hidden = height === null;
      if (height !== null) el.txtSize.value = String(+height.toFixed(2));
      el.txt.addEventListener(
        "close",
        () => resolve(el.txt.returnValue === "ok" ? { text: el.txtInput.value, height: Number(el.txtSize.value) } : null),
        { once: true }
      );
      el.txt.returnValue = "cancel";
      el.txt.showModal();
      el.txtInput.focus();
    });
  }

  async function askText(at, initial = "") {
    const r = await openTextDialog({ title: "コメント", initial });
    return r ? r.text : null;
  }

  /** 図面に描く文字の入力(内容と高さ)。 */
  function askDrawText(initial, height) {
    return openTextDialog({ title: "文字を描き足す", initial, height });
  }

  /** 「戻す」: 作図中の点 → 直前の操作(注釈・図形の編集のうち、新しいほう)の順に戻す。 */
  function undoLast() {
    if (tools.mode === "select" && objectTool.stepBack()) return;
    if (tools.editsLine && lines.undoStep()) return viewer.redraw();
    if (tools.undoDraft()) return;
    const kind = history.pop();
    if (kind === "part") parts.undo();
    else if (kind === "edit") objectTool.undo();
    else if (kind === "ann") store.undo();
    else if (!objectTool.undo()) store.undo();
    syncUi();
  }

  /** いま何をするかの案内: [指示, 点の取り方]。1つの操作ごとに変える(Jw_cadの左下の案内と同じ)。 */
  function guideText() {
    const n = tools.draft?.item.points?.length ?? 0;
    const more = (first) => [n ? `次の点を指示(いま${n}点)。終わったら「完了」` : first, HOW];
    if (SHAPE_STEPS[tools.mode]) return [tools.picking ? "同じ色・線種にしたい線を指示してください" : `${SHAPE_STEPS[tools.mode][n ? 1 : 0]}を指示してください`, tools.picking ? "" : HOW];
    if (tools.editsLine) return [lines.hint(), lines.how(finePointer)];
    switch (tools.mode) {
      case "select": return selectGuide();
      case "mark": return ["基準にする点を指示してください", HOW];
      case "dim": return [n ? "測る終点を指示してください" : "測る始点を指示してください", HOW];
      case "area": return more("面積を測る角を、順に指示してください");
      case "route": return more("測る道すじを、順に指示してください");
      case "ctext": return tools.picking ? ["同じ大きさ・色にしたい文字を指示してください", ""] : ["文字を書く位置を指示してください", HOW];
      case "wall": return tools.wallTrace ? more("壁の線を、順に指示してください") : ["壁を押すと起こします。もう一度押すと外します", "まとめて起こすなら「自動」"];
      case "pipe": return ["配管の線を押すと、つながった管を起こします", "まとめて起こすなら「自動」"];
      case "pen": return ["なぞって書いてください", ""];
      case "text": return ["コメントを置く位置を指示してください", ""];
      case "erase": return ["消す図形を指示してください", ""];
      default: return finePointer ? ["左のボタンから、コマンドを選んでください", "ドラッグ=画面を動かす ホイール=拡大・縮小"] : ["下のボタンから、コマンドを選んでください", "指1本=動かす 2本=拡大・縮小"];
    }
  }

  function selectGuide() {
    const bm = objectTool.baseMove, st = objectTool.stretch, word = objectTool.plan === "copy" || bm?.copy ? "複写" : "移動";
    if (bm) {
      if (bm.stage === "base") return [`${word}の基点を指示してください`, finePointer ? HOW : "選んだ図形の、端点か中点をタップ"];
      return [bm.placed ? "続けて複写先を指示(「取消」で終わり)" : `${word}先の点を指示してください`, HOW];
    }
    if (st) return [st.stage === "window" ? "動かす側を、ドラッグで囲んでください" : "動かしたら「完了」を押してください", st.stage === "window" ? "" : "ドラッグか「数値で決める」で動かす"];
    if (objectTool.rubber) return ["範囲の終点を指示してください", "左クリック=文字を除く 右クリック=文字を含む"];
    if (objectTool.hasSelection) {
      const c = objectTool.selection.length <= 200 ? colorSummary(edits.entities, objectTool.selection) : "";
      const info = `${objectTool.selection.length.toLocaleString()}個を選択中${c ? `(${c})` : ""}`;
      return [info, objectTool.plan ? "よければ「選択確定」を押してください" : objectTool.frozen ? "固定中(もとの図面は動かせません)" : "ドラッグでも動かせます"];
    }
    if (tools.selected) return ["書き込みを選択中。ドラッグで動かせます", ""];
    return [`${objectTool.plan ? `${word}する` : ""}範囲を指示してください`, finePointer ? "クリック2回かドラッグで囲む 線の上を押すと1本だけ" : "ドラッグで囲む タップで1本だけ"];
  }

  function syncUi() {
    objectTool.locked = isLocked();
    const mode = tools.mode, select = mode === "select", bm = select ? objectTool.baseMove : null, st = select ? objectTool.stretch : null;
    const plan = select ? (bm ? (bm.copy ? "copy" : "move") : objectTool.plan) : null;
    const show = (e, on) => (e.hidden = !on);
    el.lock.setAttribute("aria-pressed", String(objectTool.locked));
    show(el.fixPos, realign);
    for (const b of document.querySelectorAll("[data-tool]")) b.setAttribute("aria-pressed", String(b.dataset.tool === mode && !plan));
    for (const b of document.querySelectorAll("[data-cmd]")) b.setAttribute("aria-pressed", String(b.dataset.cmd === plan));

    // コマンドごとの選択肢
    show($("z-opts"), mode === "move");
    show(el.lOpts, mode === "line" || mode === "arrow");
    show(el.rOpts, mode === "rect");
    show(el.cOpts, mode === "circle");
    show(el.oOpts, mode === "offset");
    show(el.kOpts, mode === "corner");
    show(el.eOpts, mode === "trim");
    show(el.wOpts, mode === "wall");
    show(el.pOpts, mode === "pipe");
    el.oBoth.disabled = !lines.first;
    el.oAgain.disabled = !lines.last?.side || Boolean(lines.first);
    el.kSplit.setAttribute("aria-pressed", String(lines.split));
    el.eBase.textContent = lines.base !== null ? "基準線をやめる" : "基準線にする";
    el.eBase.setAttribute("aria-pressed", String(lines.base !== null));
    el.eBase.disabled = !lines.first && lines.base === null;
    for (const b of document.querySelectorAll("[data-wall-how]")) b.setAttribute("aria-pressed", String((b.dataset.wallHow === "trace") === tools.wallTrace));
    show(el.wTrace, tools.wallTrace);
    const attrMode = ATTR_MODES.includes(mode) || mode === "offset";
    show(el.aOpts, attrMode);
    if (attrMode) {
      show(el.pick, mode !== "offset"); // 複線は、指示した線と紛れるので、属性取得は「線」で行う
      el.pick.setAttribute("aria-pressed", String(tools.picking));
      el.attrInfo.textContent = tools.attrSummary();
      el.attrChip.style.background = aciToCss(tools.currentColor, viewer.dark);
      show(el.attrReset, tools.lineAttr || tools.textAttr);
    }

    // 作図の途中・選んだものへの操作
    const info = tools.draftInfo, drafting = tools.drafting, shaping = tools.shapeDrafting;
    const counted = drafting && mode !== "dim"; // 点の数を決めずに続けるもの(面積・ルート・壁)
    show(el.done, counted || st?.stage === "offset");
    el.done.disabled = st ? st.dx === 0 && st.dy === 0 : !info || info.count < (info.kind === "area" ? 3 : 2);
    show(el.cancel, drafting || shaping || bm || st);
    show(el.shapeNum, shaping && tools.draft.item.points.length === 1 && mode !== "circle");
    const busy = Boolean(bm || st), note = select ? tools.selected : null, objSel = select && objectTool.hasSelection;
    const planning = Boolean(plan) && !bm;
    show(el.confirm, planning && objSel);
    show(el.num, bm || st?.stage === "offset");
    show(el.edit, note?.kind === "text");
    show(el.copy, !busy && !planning && (note || objSel));
    show(el.del, !busy && !planning && (note || objSel));
    show(el.add, select && !busy);
    el.add.setAttribute("aria-pressed", String(objectTool.additive));
    show(el.color, select && !busy && !planning);
    show(el.autoWall, select && !busy && !planning);
    for (const b of [el.rl, el.rr, el.big, el.small, el.base, el.stretch]) show(b, objSel && !busy && !planning && !objectTool.frozen);
    show(el.to3d, objSel && !busy && !planning);

    const [text, how] = edits ? guideText() : ["", ""];
    el.hint.textContent = flashText || text;
    el.how.textContent = flashText ? "" : how;
    document.dispatchEvent(new Event("jww:sync"));
  }

  for (const b of document.querySelectorAll("[data-tool]")) b.addEventListener("click", () => {
    if (three.view === "3d") three.setView("2d"); // 図面を指示するコマンドは、2Dで行う
    tools.setMode(b.dataset.tool);
  });
  for (const b of document.querySelectorAll("[data-wall-how]")) b.addEventListener("click", () => {
    tools.cancel();
    tools.wallTrace = b.dataset.wallHow === "trace";
    syncUi();
  });
  viewer.onSwipeBack = () => tools.setMode("move"); // 右から左へのスワイプ: どのコマンドからも「画面」に戻る
  // キー操作: Esc・Ctrl+Z=戻る(Jw_cadと同じ)、Delete=選んだ図形を消去
  document.addEventListener("keydown", (ev) => {
    if (!edits || document.body.dataset.menu || document.querySelector("dialog[open]")) return;
    if (ev.target instanceof Element && ev.target.closest("input, textarea, select, [contenteditable]")) return;
    if (ev.key === "Escape" || ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && ev.key.toLowerCase() === "z")) {
      ev.preventDefault();
      undoLast();
    } else if (ev.key === "Delete" && tools.mode === "select" && (objectTool.hasSelection || tools.selected)) {
      ev.preventDefault();
      if (objectTool.hasSelection) objectTool.delete();
      else tools.deleteSelected();
    }
  });
  // 「移動」「複写」: 選んであれば、すぐ基点の指示へ。なければ、範囲選択から
  for (const b of document.querySelectorAll("[data-cmd]")) b.addEventListener("click", () => {
    if (!edits) return;
    if (three.view === "3d") three.setView("2d");
    if (tools.mode !== "select" || tools.selected) tools.setMode("select");
    objectTool.beginPlace(b.dataset.cmd);
    viewer.redraw();
  });
  el.confirm.addEventListener("click", () => objectTool.confirmPlan());
  el.oDist.value = prefs.get("o.d", el.oDist.value);
  el.oDist.addEventListener("input", () => {
    prefs.set("o.d", el.oDist.value);
    viewer.redraw();
  });
  // 入力欄で Enter: 図面の指示に戻る
  el.ctrl.addEventListener("keydown", (ev) => (ev.key === "Enter" || ev.key === "Escape") && ev.target.matches("input") && ev.target.blur());
  el.oBoth.addEventListener("click", () => {
    lines.makeOffset(null);
    viewer.redraw();
  });
  el.oAgain.addEventListener("click", () => {
    lines.repeatOffset();
    viewer.redraw();
  });
  el.kSplit.addEventListener("click", () => {
    lines.split = !lines.split;
    lines.first = null;
    syncUi();
    viewer.redraw();
  });
  el.eBase.addEventListener("click", () => {
    lines.toggleBase();
    viewer.redraw();
  });
  el.pick.addEventListener("click", () => tools.togglePick());
  el.attrReset.addEventListener("click", () => tools.resetAttr());
  const objBusy = () => Boolean(objectTool.baseMove || objectTool.stretch);
  el.done.addEventListener("click", () => (objBusy() ? objectTool.finish() : tools.finish()));
  el.cancel.addEventListener("click", () => {
    if (!objBusy()) return tools.cancel();
    objectTool.plan = null;
    objectTool.cancelModes();
  });
  el.base.addEventListener("click", () => objectTool.beginPlace("move"));
  el.stretch.addEventListener("click", () => {
    objectTool.plan = null;
    objectTool.beginStretch();
  });
  el.num.addEventListener("click", () => (objectTool.baseMove ? objectTool.askPlaceOffset() : objectTool.askStretchOffset()));
  el.shapeNum.addEventListener("click", () => tools.askShapeNumbers());
  el.undo.addEventListener("click", undoLast);
  el.save.addEventListener("click", () => commitSave());
  el.copy.addEventListener("click", () => (objectTool.hasSelection ? objectTool.beginPlace("copy") : tools.copySelected()));
  el.del.addEventListener("click", () => (objectTool.hasSelection ? objectTool.delete() : tools.deleteSelected()));
  el.add.addEventListener("click", () => {
    objectTool.additive = !objectTool.additive;
    syncUi();
  });
  el.fixPos.addEventListener("click", fixPosition);
  el.lock.addEventListener("click", () => {
    if (!storeKey) return;
    objectTool.cancelModes();
    prefs.set(`lock.${storeKey}`, isLocked() ? "off" : "on");
    syncUi();
    viewer.redraw();
  });
  el.color.addEventListener("click", async () => {
    const ids = objectTool.colorScope();
    if (!ids.length) return flash("表示中の図形がありません。レイヤを表示してください");
    const r = await askColor({ entities: edits.entities, ids, selected: objectTool.hasSelection, dark: viewer.dark });
    if (r) objectTool.recolor(r.ids, r.to);
  });
  el.rl.addEventListener("click", () => objectTool.rotateBy(90));
  el.rr.addEventListener("click", () => objectTool.rotateBy(-90));
  el.big.addEventListener("click", () => objectTool.scaleBy(1.25));
  el.small.addEventListener("click", () => objectTool.scaleBy(0.8));
  el.edit.addEventListener("click", () => tools.editSelectedText());
  el.to3d.addEventListener("click", () => makePart());
  el.autoWall.addEventListener("click", () => autoSelectWalls());
  el.scale.addEventListener("change", () => {
    store.settings.scale = getScale();
    afterChange();
    three.invalidate();
    three.refresh();
  });
  el.exportBtn.addEventListener("click", () => {
    el.exMsg.textContent = "";
    el.exAutosave.checked = autosave;
    el.exDraft.checked = keepDraft;
    el.ex.showModal();
  });
  el.ex.querySelector("[data-ex-close]").addEventListener("click", () => el.ex.close());

  // ---- 3D ----
  const p3 = { dlg: $("p3"), hint: $("p3-hint"), kind: $("p3-kind"), z0: $("p3-z0"), h: $("p3-h"), t: $("p3-t"), d: $("p3-d"), label: $("p3-label"), z0Label: $("p3-z0-label"), hLabel: $("p3-h-label"), tRow: $("p3-t-row"), dRow: $("p3-d-row"), nc: $("p3-nc"), ncRow: $("p3-nc-row") };
  const p3Defaults = {
    wall: { z0: 0, h: 2700, t: 0, d: 50 },
    pipe: { z0: 2500, h: 1000, t: 0, d: 50 },
  };
  const syncP3 = () => {
    const wall = p3.kind.value === "wall";
    p3.z0Label.textContent = wall ? "下端の高さ" : "配管の中心の高さ";
    p3.hLabel.textContent = wall ? "高さ" : "立上りの長さ(平面図の円のとき)";
    p3.tRow.hidden = !wall;
    p3.dRow.hidden = wall;
    p3.ncRow.hidden = !wall || !p3.hasRound; // 円弧・円が選択に含まれる壁のときだけ、除外の選択肢を出す
  };
  p3.kind.addEventListener("change", () => {
    const d = JSON.parse(prefs.get(`p3.${p3.kind.value}`, "null")) ?? p3Defaults[p3.kind.value];
    p3.z0.value = d.z0;
    p3.h.value = d.h;
    p3.t.value = d.t;
    p3.d.value = d.d;
    syncP3();
  });

  /** 選んでいる図形を、3D部品にする(種類・高さなどを聞く)。 */
  async function makePart() {
    let ids = objectTool.selection.filter((i) => isPartSource(edits?.entities[i]));
    const hasRound = ids.some((i) => edits.entities[i].type !== "LINE");
    p3.hasRound = hasRound;
    if (ids.length === 0) {
      flash("線・円弧・円を選んでください(文字などは3Dにできません)");
      return;
    }
    p3.hint.textContent = `選んだ線・円弧・円 ${ids.length}個を、3Dの部品にします。`;
    p3.kind.dispatchEvent(new Event("change"));
    p3.label.value = "";
    const ok = await new Promise((resolve) => {
      p3.dlg.addEventListener("close", () => resolve(p3.dlg.returnValue === "ok"), { once: true });
      p3.dlg.returnValue = "cancel";
      p3.dlg.showModal();
    });
    if (!ok) return;
    const kind = p3.kind.value;
    if (kind === "wall" && p3.nc.checked) ids = ids.filter((i) => edits.entities[i].type === "LINE");
    if (ids.length === 0) return flash("壁にできる線がありません(円弧・円は除外されました)");
    const num = (el_, fallback) => (Number.isFinite(Number(el_.value)) && el_.value !== "" ? Number(el_.value) : fallback);
    const vals = { z0: num(p3.z0, 0), h: num(p3.h, 0), t: Math.max(0, num(p3.t, 0)), d: num(p3.d, 50) };
    if (kind === "wall" && !(vals.h > 0)) return flash("高さは、0より大きい数にしてください");
    if (kind === "pipe" && !(vals.d > 0)) return flash("外径は、0より大きい数にしてください");
    prefs.set(`p3.${kind}`, JSON.stringify(vals));
    const first = edits.entities[ids[0]];
    parts.add({
      kind, ids, z0: vals.z0, h: vals.h, ...(kind === "wall" ? { thick: vals.t } : { dia: vals.d }),
      color: kind === "pipe" && Number.isInteger(first?.color) ? first.color : 7, label: p3.label.value.trim(), // 壁は、元の線の色に関係なく、灰色
    });
  }

  /** 画面に見えている範囲から、壁らしい線(厚みの合う平行な2本線)を探して、選ぶ。条件は、ダイアログで変えられる。 */
  async function autoSelectWalls() {
    if (!edits) return;
    const aw = { dlg: $("aw"), min: $("aw-min"), max: $("aw-max"), len: $("aw-len"), ortho: $("aw-ortho"), skip: $("aw-skip") };
    aw.min.value = prefs.get("aw.min", "60");
    aw.max.value = prefs.get("aw.max", "400");
    aw.len.value = prefs.get("aw.len", "400");
    aw.ortho.checked = prefs.get("aw.ortho", "on") === "on";
    aw.skip.checked = prefs.get("aw.skip", "on") === "on";
    const ok = await new Promise((resolve) => {
      aw.dlg.addEventListener("close", () => resolve(aw.dlg.returnValue === "ok"), { once: true });
      aw.dlg.returnValue = "cancel";
      aw.dlg.showModal();
    });
    if (!ok) return;
    const num = (input, fallback) => (input.value !== "" && Number(input.value) > 0 ? Number(input.value) : fallback);
    const minThickMm = num(aw.min, 60);
    const maxThickMm = Math.max(minThickMm, num(aw.max, 400));
    const minLenMm = num(aw.len, 400);
    prefs.set("aw.min", String(minThickMm));
    prefs.set("aw.max", String(maxThickMm));
    prefs.set("aw.len", String(minLenMm));
    prefs.set("aw.ortho", aw.ortho.checked ? "on" : "off");
    prefs.set("aw.skip", aw.skip.checked ? "on" : "off");
    const w = viewer.canvas.clientWidth, h = viewer.canvas.clientHeight;
    const a = viewer.toWorld(0, 0), b = viewer.toWorld(w, h);
    const bounds = { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), y0: Math.min(a.y, b.y), y1: Math.max(a.y, b.y) };
    const r = detectWalls(edits.entities, {
      scale: getScale(), bounds, isVisible: (e) => !viewer.hiddenLayers.has(e.layer),
      minThickMm, maxThickMm, minLenMm, orthoOnly: aw.ortho.checked, skipLayers: aw.skip.checked,
    });
    objectTool.select(r.ids);
    flash(r.ids.length === 0
      ? `壁らしい線が、見えている範囲に見つかりません(厚み${minThickMm}〜${maxThickMm}mm)。壁を拡大するか、条件を変えてください`
      : `壁らしい線 ${r.ids.length}本(${r.pairs}組)を選びました。違う線は「追加選択」で外せます。続けて「3D化」`);
  }

  // 壁をなぞって起こす(「壁3D」)。高さ・厚みなどは、画面の入力欄から読む
  for (const [key, input] of [["w.h", el.wH], ["w.t", el.wT], ["w.z", el.wZ], ["w.a", el.wA]]) {
    input.value = prefs.get(key, input.value);
    input.addEventListener("change", () => {
      prefs.set(key, input.value);
      if (tools.draft?.item.kind === "wall") tools.draft.item.thick = wallParams().thick; // 作図中の帯の太さに反映
      viewer.redraw();
    });
  }
  function wallParams() {
    const n = (input, fallback) => (input.value !== "" && Number.isFinite(Number(input.value)) ? Number(input.value) : fallback);
    return { height: n(el.wH, 2700), thick: Math.max(0, n(el.wT, 150)), z0: n(el.wZ, 0), align: el.wA.value };
  }

  function makeWall(path, closed) {
    const w = wallParams();
    if (!(w.height > 0)) return flash("壁の高さは、0より大きい数にしてください");
    parts.add({ kind: "wall", ids: [], path, closed, z0: w.z0, h: w.height, thick: w.thick, align: w.align, color: 7, label: "" });
  }

  const three = setup3d({
    getFileName, viewer, parts, getModel, getScale, prefs, flash, wallParams,
    getEdits: () => edits,
    setMode: (m) => tools.setMode(m),
    getMode: () => tools.mode,
    undo: undoLast,
  });

  // ---- 保存の設定 ----
  el.exAutosave.addEventListener("change", () => {
    autosave = el.exAutosave.checked;
    prefs.set("autosave", autosave ? "on" : "off");
    if (autosave) commitSave({ quiet: true }); // オンにした時点の状態を、保存する
    else afterChange();
  });
  el.exDraft.addEventListener("change", async () => {
    keepDraft = el.exDraft.checked;
    prefs.set("draft", keepDraft ? "on" : "off");
    if (!keepDraft && storeKey) await storage.delete(`draft:${storeKey}`);
    else afterChange();
  });
  $("ex-revert").addEventListener("click", async () => {
    if (!storeKey) return;
    if (!isDirty()) {
      el.exMsg.textContent = "保存してから、変更はありません";
      return;
    }
    if (!confirm("最後に保存した状態に戻します。保存していない変更は、失われます。よろしいですか?")) return;
    const saved = await storage.get(storeKey);
    applySnapshot(saved);
    await storage.delete(`draft:${storeKey}`);
    updateSaveButton();
    el.exMsg.textContent = saved ? "最後に保存した状態に戻しました" : "保存した状態がないため、原本の状態に戻しました";
  });

  // ---- 書き出し ----
  function deliver(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  const baseName = () => (getFileName() || "図面").replace(/\.(jww|jwc)$/i, "");

  async function exportPdf(longSidePx) {
    const model = getModel();
    if (!model?.bounds) return;
    el.exMsg.textContent = "PDFを作っています…";
    await new Promise((r) => setTimeout(r, 30)); // 表示を更新させる
    const canvas = document.createElement("canvas");
    try {
      const b = model.bounds;
      const marginMm = 5;
      const pageW = b.x1 - b.x0 + marginMm * 2;
      const pageH = b.y1 - b.y0 + marginMm * 2;
      const pxPerMm = longSidePx / Math.max(pageW, pageH);
      canvas.width = Math.max(1, Math.round(pageW * pxPerMm));
      canvas.height = Math.max(1, Math.round(pageH * pxPerMm));
      viewer.renderToCanvas(canvas, { withOverlay: el.exOverlay.checked, marginPx: marginMm * pxPerMm });
      const blob = await new Promise((resolve, reject) => canvas.toBlob((x) => (x ? resolve(x) : reject(new Error("画像を作れませんでした"))), "image/jpeg", 0.92));
      const jpeg = new Uint8Array(await blob.arrayBuffer());
      const pdf = makeJpegPdf({ jpeg, widthPx: canvas.width, heightPx: canvas.height, pageWidthMm: pageW, pageHeightMm: pageH, title: baseName() });
      deliver(new Blob([pdf], { type: "application/pdf" }), `${baseName()}${el.exOverlay.checked && store.items.length ? "_注釈" : ""}.pdf`);
      el.exMsg.textContent = `PDFを保存しました(${(pdf.length / 1024 / 1024).toFixed(1)} MB、${Math.round(pageW)}×${Math.round(pageH)} mm)`;
    } catch (err) {
      el.exMsg.textContent = `PDFを作れませんでした: ${err?.message ?? err}。「標準」で試してください。`;
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  /** 複数の図面を、順にPDFにする(注釈・編集は含まない)。report は、経過と結果を出す関数。 */
  let batching = false;
  async function batchPdf(files, { onePdf = true, hi = false, report = (t) => { el.exMsg.textContent = t; } } = {}) {
    if (batching) {
      report("まとめて書き出している最中です。終わってから、もう一度お試しください");
      return;
    }
    batching = true;
    try {
      const r = await batchToPdf(files, { onePdf, longSidePx: hi ? 7000 : 4000, onProgress: (done, total, name) => report(`PDFにしています… ${Math.min(done + 1, total)}/${total} 「${name}」`) });
      for (const o of r.outputs) {
        deliver(o.blob, o.name);
        await new Promise((res) => setTimeout(res, 400)); // 続けて保存するとき、ブラウザが取りこぼさないよう間を空ける
      }
      const bad = r.failed.length ? `。作れなかった図面 ${r.failed.length}件: ${r.failed.map((f) => `${f.name}(${f.reason})`).join("、")}` : "";
      report(r.outputs.length ? `PDFを保存しました(${r.pages}図面${onePdf ? "を1つのPDFに" : "を、図面ごとのPDFに"})${bad}` : `PDFを作れませんでした${bad}`);
    } catch (err) {
      report(`PDFを作れませんでした: ${err?.message ?? err}`);
    } finally {
      batching = false;
    }
  }
  $("ex-batch-file").addEventListener("change", (ev) => {
    const files = [...ev.target.files];
    ev.target.value = "";
    if (files.length) batchPdf(files, { onePdf: $("ex-batch-one").checked, hi: $("ex-batch-hi").checked });
  });

  /**
   * 別の図面(トイレなどの図形)の図形を、開いている図面へ取り込み、選んだ状態にする(動かす・回す・拡大するは、すぐできる)。
   * fig: 取り込み元のモデル、at: 置く位置(用紙mm)、factor: 倍率
   */
  function importFigure(fig, { at, factor = 1 }) {
    if (!edits) return { ok: false, reason: "図面が開かれていません" };
    const host = getModel();
    const layer = host?.writeLayer?.key ?? host?.groups?.[0]?.layers?.[0]?.key;
    const r = prepareFigure(fig.entities, { target: at, factor, layer });
    if (!r.entities.length) return { ok: false, reason: r.skipped ? "取り込める図形(線・円・円弧・文字・点・塗り)がありません" : "図形がありません" };
    tools.setMode("select");
    const before = edits.entities.length;
    objectTool.addEntities(r.entities);
    if (layer !== undefined) ensureLayerVisible(layer); // 取り込んだ図形が、隠れたレイヤに入って見えなくならないようにする
    objectTool.select(r.entities.map((_, k) => before + k));
    return { ok: true, count: r.entities.length, skipped: r.skipped, layer };
  }

  async function exportDxf() {
    if (!edits || !sourceBytes) return;
    if (sourceIsDxf) {
      el.exMsg.textContent = "DXFから開いた図面の、DXF書き出しは未対応です(PDF・注釈JSONは使えます)";
      return;
    }
    el.exMsg.textContent = "DXFを作っています…";
    await new Promise((r) => setTimeout(r, 30)); // 表示を更新させる
    try {
      const { text, count, skipped } = buildDxf(readDxfText(sourceBytes), edits.entities);
      deliver(new Blob([text], { type: "application/dxf" }), `${baseName()}${edits.ops.length ? "_編集済" : ""}.dxf`);
      el.exMsg.textContent = `DXFを保存しました(図形 ${count.toLocaleString()}個、${(text.length / 1024 / 1024).toFixed(1)} MB)` + (skipped ? `。書き出せない図形が${skipped}個ありました` : "");
    } catch (err) {
      el.exMsg.textContent = `DXFを作れませんでした: ${err?.message ?? err}`;
    }
  }

  $("ex-dxf").addEventListener("click", exportDxf);
  $("ex-pdf").addEventListener("click", () => exportPdf(4000));
  $("ex-pdf-hi").addEventListener("click", () => exportPdf(7000));
  $("ex-json").addEventListener("click", () => {
    const json = JSON.stringify(snapshot(), null, 2);
    deliver(new Blob([json], { type: "application/json" }), `${baseName()}_注釈.json`);
    el.exMsg.textContent = `注釈 ${store.items.length}件を保存しました`;
  });
  $("ex-json-file").addEventListener("change", async (ev) => {
    const f = ev.target.files[0];
    ev.target.value = "";
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (data?.app !== "JWW-Reading") throw new Error("このアプリの注釈ファイルではありません");
      const r = applySnapshot(data);
      afterChange();
      el.exMsg.textContent = `注釈 ${store.items.length}件を読み込みました` + (r.ok ? "" : `(図形の編集は、${r.reason}ため読み込めませんでした)`);
    } catch (err) {
      el.exMsg.textContent = `読み込めませんでした: ${err?.message ?? err}`;
    }
  });
  $("ex-reset-edits").addEventListener("click", () => {
    if (!edits || edits.ops.length === 0) {
      el.exMsg.textContent = "図形の編集はありません";
      return;
    }
    if (confirm(`図形の編集 ${edits.ops.length}件を、すべて元に戻します。よろしいですか?`)) {
      objectTool.clearSelection();
      edits.clear();
      for (let i = history.length - 1; i >= 0; i--) if (history[i] === "edit") history.splice(i, 1);
      objectTool.refresh();
      el.exMsg.textContent = "図形の編集を元に戻しました";
    }
  });
  $("ex-clear").addEventListener("click", () => {
    if (store.items.length === 0 || confirm(`注釈 ${store.items.length}件をすべて消します。よろしいですか?`)) {
      store.clear();
      el.exMsg.textContent = "注釈を消しました";
    }
  });

  $("ex-clear-marks").addEventListener("click", () => {
    const marks = store.items.filter((i) => i.kind === "mark");
    if (marks.length === 0) {
      el.exMsg.textContent = "基準点はありません";
      return;
    }
    if (confirm(`基準点 ${marks.length}個を、すべて消します。よろしいですか?`)) {
      store.checkpoint();
      store.items = store.items.filter((i) => i.kind !== "mark");
      store.touch();
      el.exMsg.textContent = "基準点を消しました(「戻す」で元に戻せます)";
    }
  });

  /** 保存データ(または null=原本のまま)を、いまの図面に当てはめる。 */
  function applySnapshot(snap) {
    loading = true;
    try {
      store.load(snap ?? { items: [] });
      const r = edits ? edits.load(snap?.edits) : { ok: true };
      unloadedEdits = r.ok ? null : snap?.edits;
      const pr = edits ? parts.load(snap?.parts, edits.baseCount) : { ok: true };
      unloadedParts = pr.ok ? null : snap?.parts;
      history.length = 0;
      objectTool.clearSelection();
      objectTool.refresh();
      el.scale.value = store.settings.scale ?? getModel()?.writeScale ?? 100;
      syncUi();
      return r;
    } finally {
      loading = false;
    }
  }

  /** 保存していない作業(下書き)があるとき、続きから再開するかを選んでもらう。 */
  function askResume(hasSaved) {
    return new Promise((resolve) => {
      $("resume-saved").textContent = hasSaved ? "保存した状態で開く" : "最初の状態で開く(編集なし)";
      el.resume.addEventListener("close", () => resolve(el.resume.returnValue || "saved"), { once: true });
      el.resume.returnValue = "";
      el.resume.showModal();
    });
  }

  // アプリを閉じる・隠すときにも、下書きを確実に残す
  const flushDraft = () => {
    if (!loading && !autosave && keepDraft) writeDraft();
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flushDraft();
  });
  window.addEventListener("pagehide", flushDraft);
  window.addEventListener("beforeunload", (ev) => {
    if (isDirty() && !keepDraft && !autosave) ev.preventDefault(); // 一時保存がオフのときだけ、未保存の警告
  });

  return {
    store,
    tools,
    batchPdf,
    importFigure,
    parts,
    three,
    /** レイヤの表示が変わったとき: 3Dの床の図面も合わせる。 */
    layersChanged: () => three.refresh(),
    get dirty() {
      return isDirty();
    },
    /** 図面を開いたとき: 吸着用の点を作り、保存済みの注釈・図形の編集(または下書き)を呼び戻す。 */
    async onOpened(model, file, bytes, key) {
      loading = true;
      try {
        tools.setMode("move");
        objectTool.clearSelection();
        storeKey = key;
        sourceBytes = bytes;
        sourceIsDxf = model.source === "dxf";
        for (const b of document.querySelectorAll("[data-view-btn]")) b.disabled = false;
        three.reset();
        snapIndex = new SnapIndex(model.entities);
        let snapTimer = 0;
        edits = new EditStore(model.entities, (e) => {
          viewer.entities = e.entities;
          three.invalidate();
          clearTimeout(snapTimer);
          snapTimer = setTimeout(() => {
            snapIndex = new SnapIndex(e.entities); // 編集後の端点・中点に吸着する(番号を保つため、nullも含めて渡す)
            refreshMarks();
          }, 200);
          afterChange();
          checkPosition();
        });
        edits.onAdd = () => history.push("edit");
        objectTool.edits = edits;
        const saved = await storage.get(key);
        const draft = await storage.get(`draft:${key}`);
        const r = applySnapshot(saved);
        savedCore = coreOf(snapshot()); // 保存した状態(なければ、原本のまま)
        if (!r.ok) flash(`保存済みの図形の編集は、${r.reason}ため、読み込めませんでした`);
        viewer.setEntities(edits.entities);
        el.bar.hidden = false;
        el.save.disabled = el.exportBtn.disabled = false;
        el.ctrl.hidden = false;
        if (draft && coreOf(draft) !== savedCore) {
          const choice = await askResume(Boolean(saved));
          if (choice === "resume") applySnapshot(draft);
          else if (choice === "original") applySnapshot(null);
          if (choice === "saved") await storage.delete(`draft:${key}`);
        } else if (draft) {
          await storage.delete(`draft:${key}`);
        }
      } finally {
        loading = false;
      }
      refreshMarks();
      realign = null;
      checkPosition();
      syncUi();
      updateSaveButton();
      syncUi();
    },
  };
}
