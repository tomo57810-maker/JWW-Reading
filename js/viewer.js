// Canvasに図面を描き、指(ピンチ・ドラッグ)やマウスで拡大・移動できるようにする。
import { aciToCss } from "./aci.js";
import { dashFor } from "./drawing.js";
import { transformEntity } from "./edits.js";

const MIN_LINE_PX = 0.8; // どこまで拡大縮小しても、線はこの太さ(CSS px)以上で描く
const MIN_TEXT_PX = 3.5; // これより小さい文字は描かない
const MAX_ZOOM_OVER_FIT = 400;

const TOUCH_PLACE_DELAY_MS = 120; // 点を置くモードで、指を離してから点を置くまでの待ち(2本目の指が来るかを見る)
const MULTI_TOUCH_GUARD_MS = 300; // 2本指の操作の直後、この間に触れた1本目の指は、ツールに渡さない
const SWIPE_BACK_MS = 700; // 右から左へのスワイプ(画面に戻る)とみなす、指が触れている時間の上限
const SWIPE_BACK_MIN_PX = 90; // 左へ動かす距離の下限
const LONG_PRESS_MS = 450; // 指の長押し(自由点)とみなす時間
const CHORD_PX = 8; // 両ボタンを押したまま、これより動かさなければ「両クリック」(その位置を中央へ)
const LONG_PRESS_MOVE_PX = 10; // これ以上指が動いたら、長押しではない

export class Viewer {
  constructor(canvas, onChange = () => {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.onChange = onChange;
    this.model = null;
    this.hiddenLayers = new Set();
    this.dark = false;
    this.view = { s: 1, tx: 0, ty: 0 }; // 画面x = 図x*s + tx、画面y = -図y*s + ty
    this.fitScale = 1;
    this.entities = null; // 編集を当てはめた図形の並び(nullを含む)。未設定なら、原本をそのまま使う
    this.excluded = new Set(); // 選択中で、いま別に描いている図形の番号(通常の描画から外す)
    this.floating = null; // 選択中の図形: { entities, scene, xf }。変換をかけて描く
    this.batches = [];
    this.texts = [];
    this.pointers = new Map();
    this.raf = 0;
    this.tool = null; // 注釈・測定のツール(down/move/up/cancel/hover を持つ)。nullなら、指で動かすだけ
    this.toolPointerId = null;
    this.pendingUp = null; // 指を離したあと、点を置くのを少し待っているもの
    this.toolFlags = {}; // いまの点の取り方(free=自由点 / read=読取点)
    this.toolDownAt = null;
    this.longPressTimer = 0;
    this.panPointerId = null; // 中ボタンで画面を動かしている指(マウス)
    this.panAt = null;
    this.chord = null; // マウスの両ボタンドラッグ(Jw_cadの拡大・縮小・全体・前倍率): { x0, y0, x, y, done }
    this.prevView = null; // 直前の表示(「前倍率」で戻る)
    this.wheelAt = 0;
    this.onSwipeBack = () => {}; // 右から左へのスワイプで、いまのコマンドをやめて「画面」に戻るとき
    this.onLongPress = () => {}; // 長押しで自由点に切り替わったとき
    this.multiAt = -Infinity; // 2本以上の指が触れていた、いちばん新しい時刻
    this.overlay = null; // 図面の上に、注釈などを描く関数 ({ ctx, view, dpr, width, height }) => void
    this.#bindEvents();
    new ResizeObserver(() => this.#resize()).observe(canvas);
    this.#resize();
  }

  /** 読み込んだ図面を表示する。 */
  /** 指が離れたとき、右から左へのスワイプか。ドラッグで操作するコマンド(選択・赤ペン)は、図面の右寄りから始めたときだけ。 */
  #isSwipeBack(p, now) {
    const s = this.swipe;
    this.swipe = null;
    if (!s || !this.tool || this.pointers.size > 1 || now - this.multiAt < MULTI_TOUCH_GUARD_MS) return false;
    const dx = p.x - s.x, dy = p.y - s.y;
    if (now - s.t > SWIPE_BACK_MS || dx > -SWIPE_BACK_MIN_PX || Math.abs(dy) > Math.abs(dx) * 0.6) return false;
    if (this.tool.mode === "select" && this.tool.objectTool?.bulkSelected) return true; // 図面のほとんどを選んだままの払いは、移動ではなく「画面」に戻る操作
    if (["select", "pen"].includes(this.tool.mode)) return s.x > this.#cssSize().width * 0.7;
    return true;
  }

  setModel(model, hiddenLayers = new Set()) {
    this.model = model;
    this.entities = model.entities;
    this.excluded = new Set();
    this.floating = null;
    this.hiddenLayers = hiddenLayers;
    this.#rebuild();
    this.fit();
  }

  setHiddenLayers(set) {
    this.hiddenLayers = set;
    this.#rebuild();
    this.#schedule();
  }

  setDark(dark) {
    this.dark = dark;
    this.#rebuild();
    this.#schedule();
  }

  /** 図面全体が画面に収まる表示にする。 */
  fit() {
    const b = this.model?.bounds;
    const { width: w, height: h } = this.#cssSize();
    if (!b || w === 0 || h === 0) return;
    const margin = 12;
    const bw = Math.max(b.x1 - b.x0, 1e-6);
    const bh = Math.max(b.y1 - b.y0, 1e-6);
    const s = Math.min((w - margin * 2) / bw, (h - margin * 2) / bh);
    this.fitScale = s;
    this.view = {
      s,
      tx: (w - bw * s) / 2 - b.x0 * s,
      ty: (h + bh * s) / 2 + b.y0 * s,
    };
    this.#schedule();
  }

  /** 画面上の点(sx, sy)を中心に、倍率をfactor倍する。 */
  zoomAt(sx, sy, factor) {
    const v = this.view;
    const s = Math.min(Math.max(v.s * factor, this.fitScale * 0.5), this.fitScale * MAX_ZOOM_OVER_FIT);
    const k = s / v.s;
    this.view = { s, tx: sx - (sx - v.tx) * k, ty: sy - (sy - v.ty) * k };
    this.#schedule();
  }

  /** いまの表示を、「前倍率」で戻れるように覚える。 */
  rememberView() {
    this.prevView = { ...this.view };
  }

  /** 前倍率: 直前の表示に戻す(もう一度で、元に戻る)。 */
  backView() {
    if (!this.prevView) return;
    [this.view, this.prevView] = [this.prevView, { ...this.view }];
    this.#schedule();
  }

  /** 画面の中央(または指した所)を中心に、拡大・縮小する。 */
  zoomStep(factor, at = null) {
    const { width, height } = this.#cssSize();
    this.rememberView();
    this.zoomAt(at?.x ?? width / 2, at?.y ?? height / 2, factor);
  }

  /** 画面の点を、中央に動かす。 */
  centerAt(sx, sy) {
    const { width, height } = this.#cssSize();
    this.rememberView();
    this.panBy(width / 2 - sx, height / 2 - sy);
  }

  panBy(dx, dy) {
    this.view = { ...this.view, tx: this.view.tx + dx, ty: this.view.ty + dy };
    this.#schedule();
  }

  /** 画面の四角で囲んだ範囲を、画面いっぱいに拡大する。 */
  zoomRect(x0, y0, x1, y1) {
    const { width, height } = this.#cssSize();
    const w = Math.max(Math.abs(x1 - x0), 1), h = Math.max(Math.abs(y1 - y0), 1), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    this.rememberView();
    this.zoomAt(cx, cy, Math.min(width / w, height / h));
    this.panBy(width / 2 - cx, height / 2 - cy);
  }

  /** 両ボタンドラッグの向きから、行う操作の名前(Jw_cadと同じ)。 */
  #chordName() {
    const dx = this.chord.x - this.chord.x0, dy = this.chord.y - this.chord.y0;
    if (Math.hypot(dx, dy) < CHORD_PX) return "移動";
    if (dy >= 0) return dx >= 0 ? "拡大" : "前倍率";
    return dx >= 0 ? "全体" : "縮小";
  }

  #runChord() {
    const c = this.chord, name = this.#chordName();
    c.done = true;
    if (name === "移動") this.centerAt(c.x0, c.y0);
    else if (name === "拡大") this.zoomRect(c.x0, c.y0, c.x, c.y);
    else if (name === "縮小") this.zoomStep(0.5, { x: c.x0, y: c.y0 });
    else if (name === "全体") this.showAll();
    else this.backView();
  }

  /** 全体を表示する(「前倍率」で戻れる)。 */
  showAll() {
    this.rememberView();
    this.fit();
  }

  /** 編集を当てはめた図形の並びに差し替える(nullは消された図形)。 */
  setEntities(list) {
    this.entities = list;
    this.#rebuild();
    this.#schedule();
  }

  /** 選択中の図形を、通常の描画から外して、別に(変換をかけて)描く。indicesが空なら解除。 */
  setFloating(indices) {
    this.excluded = new Set(indices);
    this.floating = indices.length
      ? { entities: indices.map((i) => this.entities[i]).filter(Boolean), xf: null, scene: null }
      : null;
    this.#rebuild(); // 選択中の図形の描画データも、ここで作られる
    this.#schedule();
  }

  /** 選択中の図形の、途中の姿(伸縮のプレビューなど)に差し替える。変換はかけない。 */
  setFloatingEntities(list) {
    if (!this.floating) return;
    this.floating.entities = list;
    this.floating.xf = null;
    this.floating.scene = this.#build(this.dark, list, null);
    this.#schedule();
  }

  /** 選択中の図形にかける変換(ドラッグ中の見た目)。nullなら、そのまま。 */
  setFloatTransform(xf, keep = false) {
    if (this.floating) Object.assign(this.floating, { xf, keep }); // keep: 元の位置にも描く(複写)
    this.#schedule();
  }

  /** 注釈などを変えたあとに、描き直す。 */
  redraw() {
    this.#schedule();
  }

  /** 画面の点を図面の座標(用紙mm)に変換する。 */
  toWorld(sx, sy) {
    const v = this.view;
    return { x: (sx - v.tx) / v.s, y: (v.ty - sy) / v.s };
  }

  #cssSize() {
    const r = this.canvas.getBoundingClientRect();
    return { width: r.width, height: r.height };
  }

  #resize() {
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = this.#cssSize();
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    this.#schedule();
  }

  #schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.#draw();
      this.onChange(this.view);
    });
  }

  /** 表示中のレイヤの図形を、色・太さ・線種ごとにまとめたPath2Dにする(拡大縮小のたびに作り直さない)。 */
  #rebuild() {
    const built = this.#build(this.dark, this.entities ?? this.model?.entities ?? [], this.excluded);
    this.batches = built.batches;
    this.texts = built.texts;
    if (this.floating) this.floating.scene = this.#build(this.dark, this.floating.entities, null);
  }

  /** 図形の並びから、色・太さ・線種ごとのPath2Dと、文字の一覧を作る。skipは、描かない図形の番号。 */
  #build(dark, entities, skip) {
    const batches = [];
    const texts = [];
    if (!this.model) return { batches, texts };
    const strokes = new Map();
    const fills = new Map();
    const strokeOf = (e) => {
      const lw = e.line_weight > 0 ? e.line_weight / 100 : 0;
      const key = `${e.color}|${lw}|${e.line_type}`;
      let b = strokes.get(key);
      if (!b) {
        b = { kind: "stroke", css: aciToCss(e.color, dark), lw, dash: dashFor(e.line_type), path: new Path2D() };
        strokes.set(key, b);
      }
      return b.path;
    };
    const fillOf = (e) => {
      let b = fills.get(e.color);
      if (!b) {
        b = { kind: "fill", css: aciToCss(e.color, dark), path: new Path2D() };
        fills.set(e.color, b);
      }
      return b.path;
    };
    for (let idx = 0; idx < entities.length; idx++) {
      const e = entities[idx];
      if (!e || (skip && skip.has(idx)) || this.hiddenLayers.has(e.layer)) continue;
      switch (e.type) {
        case "LINE": {
          const p = strokeOf(e);
          p.moveTo(e.x1, e.y1);
          p.lineTo(e.x2, e.y2);
          break;
        }
        case "ARC": {
          const p = strokeOf(e);
          const a0 = (e.start_angle * Math.PI) / 180;
          const a1 = (e.end_angle * Math.PI) / 180;
          p.moveTo(e.center_x + e.radius * Math.cos(a0), e.center_y + e.radius * Math.sin(a0));
          p.arc(e.center_x, e.center_y, e.radius, a0, a1, false);
          break;
        }
        case "CIRCLE": {
          const p = strokeOf(e);
          p.moveTo(e.center_x + e.radius, e.center_y);
          p.arc(e.center_x, e.center_y, e.radius, 0, Math.PI * 2);
          break;
        }
        case "SOLID": {
          // DXFのSOLIDは頂点の順が 1,2,4,3 で四角形になる
          const p = fillOf(e);
          // 同じ色の塗りは1つの形にまとめて塗る。右回りと左回りが重なると打ち消し合って抜けるので、左回りにそろえる
          const q = [[e.x1, e.y1], [e.x2, e.y2], [e.x4, e.y4], [e.x3, e.y3]];
          if (q.reduce((n, a, i) => n + a[0] * q[(i + 1) % 4][1] - q[(i + 1) % 4][0] * a[1], 0) < 0) q.reverse();
          p.moveTo(...q[0]);
          for (let i = 1; i < 4; i++) p.lineTo(...q[i]);
          p.closePath();
          break;
        }
        case "TEXT":
          if (e.content) {
            texts.push({
              x: e.x, y: e.y, ex: e.end_x, ey: e.end_y, h: e.height,
              rot: e.rotation ?? 0, content: e.content, css: aciToCss(e.color, dark),
            });
          }
          break;
        default:
          break;
      }
    }
    return { batches: [...fills.values(), ...strokes.values()], texts };
  }

  #draw() {
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = this.#cssSize();
    this.#renderScene(this.ctx, { view: this.view, dpr, width, height, dark: this.dark, scene: this });
    if (this.model && this.overlay) this.overlay({ ctx: this.ctx, view: this.view, dpr, width, height });
    if (this.chord && !this.chord.done) this.#drawChord(this.ctx, dpr);
  }

  /** 両ボタンドラッグの、囲む四角と、操作の名前。 */
  #drawChord(ctx, dpr) {
    const { x0, y0, x, y } = this.chord, name = this.#chordName();
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = ctx.fillStyle = "#e53935";
    ctx.lineWidth = 1.5;
    if (name === "拡大") ctx.strokeRect(x0, y0, x - x0, y - y0);
    ctx.font = 'bold 15px "BIZ UDPGothic", "Yu Gothic", sans-serif';
    ctx.textBaseline = "bottom";
    ctx.fillText(name, x0 + 4, y0 - 4);
    ctx.restore();
  }

  /**
   * 図面を、指定した大きさのcanvasに描く(PDF出力用)。画面の表示とは別に、白い紙・通常の色で描く。
   * @param {HTMLCanvasElement} canvas 描き込み先(widthとheightは呼び出し側で設定済み)
   */
  renderToCanvas(canvas, { bounds = this.model?.bounds, withOverlay = true, marginPx = null } = {}) {
    if (!this.model || !bounds) throw new Error("図面が開かれていません");
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    const bw = Math.max(bounds.x1 - bounds.x0, 1e-6);
    const bh = Math.max(bounds.y1 - bounds.y0, 1e-6);
    const m = marginPx ?? Math.min(w, h) * 0.02;
    const s = Math.min((w - m * 2) / bw, (h - m * 2) / bh);
    const view = { s, tx: (w - bw * s) / 2 - bounds.x0 * s, ty: (h + bh * s) / 2 + bounds.y0 * s };
    const scene = this.#build(false, this.entities ?? this.model.entities, null);
    this.#renderScene(ctx, { view, dpr: 1, width: w, height: h, dark: false, scene });
    if (withOverlay && this.overlay) this.overlay({ ctx, view, dpr: 1, width: w, height: h, forExport: true });
    return view;
  }

  #renderScene(ctx, { view, dpr, width, height, dark, scene }) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = dark ? "#111111" : "#ffffff";
    ctx.fillRect(0, 0, Math.round(width * dpr), Math.round(height * dpr));
    if (!this.model) return;

    ctx.setTransform(dpr * view.s, 0, 0, -dpr * view.s, dpr * view.tx, dpr * view.ty);
    ctx.lineCap = "butt";
    ctx.lineJoin = "round";
    const minLine = MIN_LINE_PX / view.s;
    for (const b of scene.batches) {
      if (b.kind === "fill") {
        ctx.fillStyle = b.css;
        ctx.fill(b.path);
      } else {
        ctx.strokeStyle = b.css;
        ctx.lineWidth = Math.max(b.lw, minLine);
        ctx.setLineDash(b.dash ?? []);
        ctx.stroke(b.path);
      }
    }
    ctx.setLineDash([]);
    this.#drawTexts(ctx, scene.texts, { view, dpr, width, height });
    if (scene === this) this.#drawFloating(ctx, { view, dpr, width, height });
  }

  /** 選択中の図形を、変換(移動・回転・拡大縮小)をかけて描く。 */
  #drawFloating(ctx, { view, dpr, width, height }) {
    const f = this.floating;
    if (!f?.scene) return;
    if (f.keep && f.xf) this.#drawFloatingAt(ctx, f.scene, null, { view, dpr, width, height });
    this.#drawFloatingAt(ctx, f.scene, f.xf, { view, dpr, width, height });
  }

  #drawFloatingAt(ctx, scene, xf, { view, dpr, width, height }) {
    const minLine = MIN_LINE_PX / view.s;
    ctx.setTransform(dpr * view.s, 0, 0, -dpr * view.s, dpr * view.tx, dpr * view.ty);
    ctx.save();
    if (xf) {
      ctx.translate(xf.cx + xf.dx, xf.cy + xf.dy);
      ctx.rotate(xf.theta);
      ctx.scale(xf.s, xf.s);
      ctx.translate(-xf.cx, -xf.cy);
    }
    const k = xf ? xf.s : 1;
    for (const b of scene.batches) {
      if (b.kind === "fill") {
        ctx.fillStyle = b.css;
        ctx.fill(b.path);
      } else {
        ctx.strokeStyle = b.css;
        ctx.lineWidth = Math.max(b.lw, minLine) / k;
        ctx.setLineDash((b.dash ?? []).map((d) => d));
        ctx.stroke(b.path);
      }
    }
    ctx.restore();
    ctx.setLineDash([]);
    const texts = xf
      ? scene.texts.map((t) => {
          const m = transformEntity({ type: "TEXT", x: t.x, y: t.y, end_x: t.ex, end_y: t.ey, height: t.h, rotation: t.rot }, xf);
          return { ...t, x: m.x, y: m.y, ex: m.end_x, ey: m.end_y, h: m.height, rot: m.rotation };
        })
      : scene.texts;
    this.#drawTexts(ctx, texts, { view, dpr, width, height });
  }

  #drawTexts(ctx, texts, { view, dpr, width: cw, height: ch }) {
    ctx.textBaseline = "alphabetic";
    for (const t of texts) {
      const px = t.h * view.s;
      if (px < MIN_TEXT_PX) continue;
      const sx = t.x * view.s + view.tx;
      const sy = -t.y * view.s + view.ty;
      if (sx < -px * 40 || sx > cw + px * 40 || sy < -px * 40 || sy > ch + px * 40) continue;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.translate(sx, sy);
      ctx.rotate((-t.rot * Math.PI) / 180);
      ctx.font = `${px}px "BIZ UDPGothic", "Noto Sans JP", "Yu Gothic", sans-serif`;
      ctx.fillStyle = t.css;
      // JWWの文字は幅が決まっているので、横方向を伸縮して合わせる
      const target = Math.hypot(t.ex - t.x, t.ey - t.y) * view.s;
      const natural = ctx.measureText(t.content).width;
      if (target > 0 && natural > 0) ctx.scale(Math.min(Math.max(target / natural, 0.3), 3), 1);
      ctx.fillText(t.content, 0, 0);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  #bindEvents() {
    const c = this.canvas;
    c.style.touchAction = "none";
    const local = (ev) => {
      const r = c.getBoundingClientRect();
      return { x: ev.clientX - r.left, y: ev.clientY - r.top };
    };
    // flags: { free: true } = 自由点(左クリック・長押し)、{ read: true } = 読取点(右クリック)。Jw_cadと同じ区別
    const toolPoint = (p, flags = this.toolFlags) => ({ sx: p.x, sy: p.y, world: this.toWorld(p.x, p.y), ...flags });
    c.addEventListener("contextmenu", (ev) => ev.preventDefault()); // 右クリックは、読取点に使う
    const clearLongPress = () => {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = 0;
    };
    // 点を置くモード(測定・作図)で、2本指の操作の前後に、うっかり点が打たれるのを防ぐ。
    //  ・指を離しても、すぐには点を置かない(少し待ち、その間に2本目の指が触れたら、置かない)
    //  ・2本指の操作の直後に触れた1本目の指は、ツールに渡さない(指を持ち替えた、とみなす)
    const placing = () => Boolean(this.tool?.placesPoints);
    const cancelPendingUp = () => {
      if (!this.pendingUp) return false;
      clearTimeout(this.pendingUp.timer);
      this.pendingUp = null;
      return true;
    };
    c.addEventListener("pointerdown", (ev) => {
      c.setPointerCapture(ev.pointerId);
      const now = performance.now();
      const p = local(ev);
      if (ev.pointerType === "mouse" && ev.button === 1) {
        // 中ボタンのドラッグは、どのモードでも画面を動かす
        ev.preventDefault();
        this.panPointerId = ev.pointerId;
        this.panAt = p;
        return;
      }
      this.pointers.set(ev.pointerId, p);
      if (this.pointers.size >= 2) this.multiAt = now;
      if (this.pointers.size >= 2 && (cancelPendingUp() || this.toolPointerId !== null)) {
        this.tool?.abort?.();
        this.toolPointerId = null;
        this.#schedule();
      } else if (this.tool && this.pointers.size === 1) {
        if (ev.pointerType === "touch" && placing() && now - this.multiAt < MULTI_TOUCH_GUARD_MS) return; // 2本指の直後の、持ち替え
        this.toolPointerId = ev.pointerId;
        this.toolFlags = ev.pointerType === "mouse" ? (ev.button === 2 ? { read: true } : { free: true }) : {};
        this.toolDownAt = p;
        this.swipe = ev.pointerType === "touch" ? { x: p.x, y: p.y, t: now } : null;
        this.tool.down(toolPoint(p));
        this.#schedule();
        if (ev.pointerType !== "mouse" && placing() && !this.tool.tapsPart) {
          // 指の長押しは、自由点(吸着しない)。Jw_cadの左クリックにあたる
          clearLongPress();
          const id = ev.pointerId;
          this.longPressTimer = setTimeout(() => {
            this.longPressTimer = 0;
            if (this.toolPointerId !== id) return;
            this.toolFlags = { free: true };
            this.tool.move?.(toolPoint(this.pointers.get(id) ?? p));
            navigator.vibrate?.(15);
            this.onLongPress();
            this.#schedule();
          }, LONG_PRESS_MS);
        }
      }
    });
    c.addEventListener("pointermove", (ev) => {
      const cur = local(ev);
      if (ev.pointerType === "mouse" && (this.chord || (ev.buttons & 3) === 3)) {
        // 左右のボタンを両方押している: Jw_cadの両ボタンドラッグ。押しかけのコマンドの操作は、取りやめる
        if (!this.chord) {
          this.chord = { x0: cur.x, y0: cur.y, x: cur.x, y: cur.y, done: false };
          if (this.toolPointerId !== null) this.tool?.abort?.();
          this.toolPointerId = null;
          this.pointers.delete(ev.pointerId);
        } else if (!this.chord.done) {
          if ((ev.buttons & 3) !== 3) this.#runChord(); // どちらかのボタンを離した
          else Object.assign(this.chord, cur);
        }
        this.#schedule();
        return;
      }
      if (ev.pointerId === this.panPointerId) {
        this.view = { ...this.view, tx: this.view.tx + cur.x - this.panAt.x, ty: this.view.ty + cur.y - this.panAt.y };
        this.panAt = cur;
        this.#schedule();
        return;
      }
      const prev = this.pointers.get(ev.pointerId);
      if (!prev) {
        if (this.tool?.hover && ev.pointerType === "mouse") { this.tool.hover(toolPoint(cur)); this.#schedule(); }
        return;
      }
      if (ev.pointerId === this.toolPointerId && this.pointers.size === 1) {
        if (this.longPressTimer && Math.hypot(cur.x - this.toolDownAt.x, cur.y - this.toolDownAt.y) > LONG_PRESS_MOVE_PX) clearLongPress(); // 動かしたら、長押しではない
        this.pointers.set(ev.pointerId, cur);
        this.tool.move(toolPoint(cur));
        this.#schedule();
        return;
      }
      if (this.pointers.size === 1 && !this.tool) {
        this.view = { ...this.view, tx: this.view.tx + cur.x - prev.x, ty: this.view.ty + cur.y - prev.y };
      } else if (this.pointers.size === 2) {
        this.multiAt = performance.now();
        const other = [...this.pointers.entries()].find(([id]) => id !== ev.pointerId)[1];
        const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
        const d1 = Math.hypot(cur.x - other.x, cur.y - other.y);
        const m0 = { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 };
        const m1 = { x: (cur.x + other.x) / 2, y: (cur.y + other.y) / 2 };
        this.view = { ...this.view, tx: this.view.tx + m1.x - m0.x, ty: this.view.ty + m1.y - m0.y };
        if (d0 > 0 && d1 > 0) this.zoomAt(m1.x, m1.y, d1 / d0);
      }
      this.pointers.set(ev.pointerId, cur);
      this.#schedule();
    });
    const end = (ev, cancelled) => {
      const p = local(ev);
      const now0 = performance.now();
      if (this.chord && ev.pointerType === "mouse") {
        if (!this.chord.done && !cancelled) this.#runChord();
        this.chord = null;
        this.#schedule();
        return;
      }
      if (ev.pointerId === this.panPointerId) {
        this.panPointerId = null;
        return;
      }
      if (ev.pointerId === this.toolPointerId) clearLongPress();
      if (this.pointers.size >= 2) this.multiAt = performance.now(); // 2本指の操作が終わった時刻
      if (ev.pointerId === this.toolPointerId) {
        this.toolPointerId = null;
        if (!cancelled && this.#isSwipeBack(p, now0)) {
          // 右から左へ、すばやく払った: 点は置かず、いまのコマンドをやめて「画面」に戻る
          this.onSwipeBack();
        } else if (cancelled) this.tool?.abort?.();
        else if (ev.pointerType === "touch" && placing()) {
          // すぐには置かず、少し待つ。その間に2本目の指が触れたら、2本指の操作とみなして、置かない
          const tool = this.tool;
          const flags = this.toolFlags;
          const timer = setTimeout(() => {
            this.pendingUp = null;
            tool.up(toolPoint(p, flags));
            this.#schedule();
          }, TOUCH_PLACE_DELAY_MS);
          this.pendingUp = { timer };
        } else this.tool?.up(toolPoint(p));
        this.#schedule();
      }
      this.pointers.delete(ev.pointerId);
    };
    c.addEventListener("pointerup", (ev) => end(ev, false));
    c.addEventListener("pointercancel", (ev) => end(ev, true));
    c.addEventListener(
      "wheel",
      (ev) => {
        ev.preventDefault();
        const p = local(ev);
        const now = performance.now();
        if (now - this.wheelAt > 800) this.rememberView(); // ホイールを回し始めたときの表示を、前倍率にする
        this.wheelAt = now;
        this.zoomAt(p.x, p.y, Math.exp(-ev.deltaY * 0.0015));
      },
      { passive: false }
    );
    c.addEventListener("dblclick", (ev) => {
      if (this.tool) return; // ツールを使っているときは、ダブルタップで拡大しない
      const p = local(ev);
      this.zoomAt(p.x, p.y, 2);
    });
  }
}
