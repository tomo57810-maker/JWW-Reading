// 線を直すコマンド「複線」「コーナー」「伸縮」の、手順と画面の表示。操作の順は、Jw_cadに合わせる。
import { pickEntity } from "./edits.js";
import { cornerOf, isLineKind, offsetBoth, offsetEntity, projectOn, splitEntity, trimToEntity, trimToPoint } from "./line-tools.js";

export const LINE_MODES = ["offset", "corner", "trim"];
const PICK_PX = 14; // 線を指示するときの許容距離(画面px)
const TAP_PX = 12;
const LOCKED = "固定中のため、もとの図面の線は変えられません。「固定」を押して外してください";

export class LineCommands {
  /**
   * @param {object} o
   * @param {object} o.viewer
   * @param {object} o.objectTool 図形の編集(記録と、固定の状態)
   * @param {() => number} o.getScale 縮尺の分母
   * @param {(point: object) => ({x:number,y:number}|null)} o.snapPoint 指した点(自由点・読取点)
   * @param {() => object} o.getStyle 書き足す線の属性(レイヤ・色・線種)
   * @param {() => number} o.getDistance 複線の間隔(実寸mm)
   */
  constructor({ viewer, objectTool, getScale, snapPoint, getStyle, getDistance, onNotice = () => {}, onPicked = () => {}, onState = () => {} }) {
    Object.assign(this, { viewer, objectTool, getScale, snapPoint, getStyle, getDistance, onNotice, onPicked, onState });
    this.split = false; // コーナー: 「切断」を押しているか
    this.reset("");
  }

  reset(mode) {
    this.mode = mode;
    this.first = null; // 指示した線 { id, at }
    this.base = null; // 伸縮の基準線の番号
    this.hoverId = -1;
    this.cursor = null;
    this.last = null; // 直前の複線 { id, side }
    if (mode !== "corner") this.split = false;
  }

  get entities() {
    return this.objectTool?.edits?.entities ?? [];
  }

  #ent(ref) {
    const e = this.entities[typeof ref === "number" ? ref : ref?.id];
    return isLineKind(e) ? e : null;
  }

  #pick(point) {
    const ok = (e) => isLineKind(e) && !this.viewer.hiddenLayers?.has(e.layer);
    return pickEntity(this.entities, point.world.x, point.world.y, PICK_PX / this.viewer.view.s, ok);
  }

  #isLocked(id) {
    return Boolean(this.objectTool.locked) && id < this.objectTool.edits.baseCount;
  }

  get distance() {
    return this.getDistance() / this.getScale();
  }

  /** いま、線を選ぶ段階か(位置や向きを決める段階ではない)。 */
  get picking() {
    return !this.first || this.mode === "corner";
  }

  hint() {
    if (this.mode === "offset") return this.first ? "複線を引く側を指示してください" : "複線にする線を指示してください";
    if (this.mode === "corner") {
      if (this.split) return "切断する位置を、線の上で指示してください";
      return this.first ? "2本目の線を指示してください(残す側)" : "1本目の線を指示してください(残す側)";
    }
    if (this.base !== null) return "基準線まで伸縮する線を指示(残す側)";
    return this.first ? "伸縮する位置を指示してください" : "伸縮する線を指示してください(残す側)";
  }

  /** 指示のうしろに付ける、ボタンの説明。 */
  how(fine) {
    if (this.mode === "offset") return "";
    if (this.mode === "corner") return this.first || this.split || !fine ? "" : "右クリック=線を切断";
    if (this.first) return fine ? "左=自由な点 右=端点に合わせる" : "タップ=近くの端点に合う 長押し=自由な点";
    return fine ? "右クリック=基準線にする" : "";
  }

  hover(point) {
    this.cursor = point.world;
    this.hoverId = this.picking ? this.#pick(point) : -1;
  }

  up(point, movedPx) {
    this.cursor = null;
    this.hoverId = -1;
    if (this.picking && movedPx > TAP_PX) return;
    if (this.mode === "offset") this.#offset(point);
    else if (this.mode === "corner") this.#corner(point);
    else this.#trim(point);
    this.onState();
  }

  #need(id) {
    if (id >= 0) return true;
    this.onNotice("線がありません。線の上を指示してください");
    return false;
  }

  #offset(point) {
    if (!this.first) {
      const id = this.#pick(point);
      if (!this.#need(id)) return;
      this.first = { id, at: point.world };
      this.onPicked(point);
      return;
    }
    this.makeOffset(point.world, { join: Boolean(point.read) });
  }

  /** 複線を作る。side: 引く側の点(null なら両側)。join: 直前の複線と、角をつなぐ。 */
  makeOffset(side, { join = false } = {}) {
    const src = this.#ent(this.first);
    if (!src) return void (this.first = null);
    if (!(this.distance > 0)) return this.onNotice("複線の間隔を、0より大きい数で入れてください");
    const style = this.getStyle();
    const made = (side ? [offsetEntity(src, this.distance, side)] : offsetBoth(src, this.distance)).filter(Boolean);
    if (!made.length) return this.onNotice("半径より大きい間隔のため、内側には引けません");
    const added = made.map((e) => ({ ...e, ...style }));
    const prev = join && side && this.last ? this.#ent(this.last.id) : null;
    const mid = (e, p) => projectOn(e, p);
    const joined = prev ? cornerOf(prev, mid(prev, this.last.at), added[0], mid(added[0], this.first.at)) : null;
    if (join && !joined) this.onNotice(this.last ? "直前の複線とは交わらないため、つながずに引きました" : "");
    const op = joined && joined[1]
      ? this.objectTool.replace([this.last.id], [joined[0]], [joined[1]])
      : this.objectTool.replace([], [], added);
    this.last = { id: op.newIds.at(-1), at: this.first.at, side, src: this.first };
    this.first = null;
    this.onState();
  }

  /** 連続: 直前の複線から、同じ間隔・同じ側に、もう1本。 */
  repeatOffset() {
    const l = this.last, e = l && this.#ent(l.id);
    if (!e || !l.side) return;
    // 元の線から見て、複線のある側へ進む
    const src = this.#ent(l.src), a = src ? projectOn(src, l.at) : l.at, b = projectOn(e, l.at);
    const side = { x: b.x + (b.x - a.x), y: b.y + (b.y - a.y) };
    this.first = { id: l.id, at: b };
    this.makeOffset(side);
  }

  #corner(point) {
    const id = this.#pick(point);
    if (!this.#need(id)) return;
    if (this.#isLocked(id)) return this.onNotice(LOCKED);
    if (this.split || point.read) {
      const parts = splitEntity(this.entities[id], point.world);
      if (!parts) return this.onNotice(this.entities[id].type === "CIRCLE" ? "円は切断できません" : "端に近すぎて、切断できません");
      this.objectTool.replace([id], [parts[0]], [parts[1]]);
      return;
    }
    if (!this.first) {
      if (this.entities[id].type === "CIRCLE") return this.onNotice("円は、コーナーにできません。線か円弧を指示してください");
      this.first = { id, at: point.world };
      return;
    }
    const a = this.#ent(this.first);
    if (!a || id === this.first.id) return void (this.first = null);
    const r = cornerOf(a, this.first.at, this.entities[id], point.world);
    if (!r) return this.onNotice("2本の線が交わらない(平行・円など)ため、コーナーにできません");
    this.objectTool.replace([this.first.id, id], r);
    this.first = null;
  }

  #trim(point) {
    if (this.first) {
      const e = this.#ent(this.first), at = this.snapPoint(point);
      if (!at) return this.onNotice("読取点がありません(自由な位置は、左クリックで指示します)");
      const r = e && trimToPoint(e, this.first.at, at);
      if (e && !r) return this.onNotice("その位置には、伸縮できません");
      if (r) this.objectTool.replace([this.first.id], [r]);
      this.first = null;
      return;
    }
    const id = this.#pick(point);
    if (!this.#need(id)) return;
    if (point.read) return this.setBase(id); // Jw_cadは右ダブルクリック。1回目で決まるので、2回押しても同じ
    if (this.#isLocked(id)) return this.onNotice(LOCKED);
    if (this.entities[id].type === "CIRCLE") return this.onNotice("円は伸縮できません。線か円弧を指示してください");
    const base = this.base !== null && id !== this.base ? this.#ent(this.base) : null;
    if (!base) {
      this.first = { id, at: point.world };
      return;
    }
    const r = trimToEntity(this.entities[id], point.world, base);
    if (!r) return this.onNotice("基準線と交わらないため、伸縮できません");
    this.objectTool.replace([id], [r]);
  }

  /** 伸縮の基準線を決める。 */
  setBase(id) {
    this.base = id;
    this.first = null;
  }

  /** 「基準線」ボタン: 指示した線を基準線にする(指示していなければ、いまの基準線を外す)。 */
  toggleBase() {
    if (this.first) this.setBase(this.first.id);
    else this.base = null;
    this.onState();
  }

  /** 1つ前の段階に戻る。戻れたら true。 */
  undoStep() {
    if (this.first) this.first = null;
    else if (this.base !== null) this.base = null;
    else return false;
    this.onState();
    return true;
  }

  /** 指示した線・これからできる線を、図面の上に描く。 */
  drawOverlay({ ctx, view, dpr, forExport }) {
    if (forExport) return;
    const S = (x, y) => [x * view.s + view.tx, view.ty - y * view.s];
    const stroke = (e, color, width, dash = []) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash);
      ctx.beginPath();
      if (e.type === "LINE") {
        ctx.moveTo(...S(e.x1, e.y1));
        ctx.lineTo(...S(e.x2, e.y2));
      } else {
        const full = e.type === "CIRCLE", a0 = full ? 0 : (-e.start_angle * Math.PI) / 180, a1 = full ? Math.PI * 2 : (-e.end_angle * Math.PI) / 180;
        ctx.arc(...S(e.center_x, e.center_y), e.radius * view.s, a0, a1, !full);
      }
      ctx.stroke();
    };
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = "round";
    const hover = this.#ent(this.hoverId), first = this.#ent(this.first), base = this.base === null ? null : this.#ent(this.base);
    if (base) stroke(base, "rgba(216,27,96,0.75)", 5);
    if (hover && this.hoverId !== this.base) stroke(hover, "rgba(30,136,229,0.45)", 7);
    if (first) stroke(first, "rgba(239,108,0,0.75)", 6);
    const c = this.cursor;
    let ghosts = [];
    if (this.mode === "offset" && first && this.distance > 0) ghosts = c ? [offsetEntity(first, this.distance, c)] : [];
    else if (this.mode === "trim" && first && c) ghosts = [trimToPoint(first, this.first.at, this.snapPoint({ world: c }) ?? c)];
    else if (this.mode === "trim" && base && hover && hover !== base && c) ghosts = [trimToEntity(hover, c, base)];
    else if (this.mode === "corner" && first && hover && hover !== first && c) ghosts = cornerOf(first, this.first.at, hover, c) ?? [];
    for (const g of ghosts) if (g) stroke(g, "#e53935", 2, [7, 5]);
    ctx.restore();
  }
}
