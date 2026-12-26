// 平面図の図形(線・円弧・円)を、3Dの部品にする。
// 部品は「どの図形を」「どの高さで」だけを持ち、形は、いまの図形(移動・編集後)から、そのつど作る。原本のJWWは変わらない。
//   壁・躯体: 線を、高さぶん押し出す(厚みを指定すると、箱になる)。円は円柱。
//   壁(なぞって作成): 平面図の上をなぞった折れ線(path)を、厚み・高さの壁にする。図形とは結びつかず、なぞった点を持つ。
//   配管: 線を、円筒にする(中心の高さと外径を指定)。円は、その位置の立上り管。

//   壁(自動): 図面から読み取った壁の芯線(seg)と、扉・窓の開口(openings)。柱は、四角(poly)を、高さぶん立ち上げる。
//   配管(網): 節点(nodes)と辺(edges: [節点, 節点, 口径A])。曲がりは、曲げた管(エルボ)でつなぐ。立管(risers)は、risersTo の高さまで。
import { buildDoor, buildOpenFrame, buildScreen, buildWindow } from "./fittings3d.js";
import { buildEquip, equipName, EQUIP_TYPES } from "./equip3d.js";
import { liquidFor, liquidOuter, odOf, outerOf } from "./pipe-systems.js";

//   天井(自動): 部屋ごとの四角(rects: [[点×4], …])を、天井の高さ(z0)に置く。下がり天井(low)は、まわりの天井との段(steps: [[点, 点], …])を、top の高さまで立ち上げる。
//   窓の形(openings の form): slide=引違い・swing=開き・fix=はめ殺し・louver=ガラリ。transom: 上の欄間 { h, bar: 下の枠の高さ, kind: glass・panel・louver }。
//   扉・窓の細部(openings の fig: 姿図・hw: 金物と材質・leaves: 平面図の扉の向き・sash: 窓の納まり・side: 外の側・blind)は fittings3d.js が形にする。
//   壁の細部: base=巾木の高さ、ext=建物の外になる側(1: 進む向きの左、-1: 右。巾木を付けない)。clear=この部品だけ透明にする。
//   配管の網のうち、duct: true はダクト(口径=外径mm)、liq があるものは冷媒(ガス管と液管の2本)。risers の3つ目は、その立管だけの、先の高さ。
//   機器・器具(equip): 種類(type)・場所(at)・向き(rot)・幅と奥行(w・d。実寸mm)から、equip3d.js が形を作る。
export const PART_KINDS = { wall: "壁・躯体", pipe: "配管", ceiling: "天井", equip: "機器・器具" };
const ARC_STEP_DEG = 10; // 円弧を、この角度ごとの直線に分ける

export class PartStore {
  constructor(onChange = () => {}) {
    this.list = [];
    this.past = [];
    this.onChange = onChange;
    this.onAdd = () => {};
  }

  #id() {
    return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  }

  /** 変える前の並びを、「戻す」のために控える。 */
  #keep() {
    this.past.push(this.list);
    if (this.past.length > 100) this.past.shift();
  }

  add(part) {
    return this.addMany([part])[0];
  }

  /** いくつかの部品を、1回の操作として足す。replace: 先に除く部品を選ぶ関数。 */
  addMany(parts, { replace = null } = {}) {
    const made = parts.map((p) => ({ ...p, id: this.#id() }));
    this.#keep();
    this.list = [...(replace ? this.list.filter((p) => !replace(p)) : this.list), ...made];
    this.onAdd(made[0]);
    this.onChange();
    return made;
  }

  remove(id) {
    return this.removeWhere((p) => p.id === id) > 0;
  }

  /** 条件に合う部品を、1回の操作として消す。消した数を返す。 */
  removeWhere(fn) {
    const next = this.list.filter((p) => !fn(p));
    const n = this.list.length - next.length;
    if (n === 0) return 0;
    this.#keep();
    this.list = next;
    this.onAdd(null);
    this.onChange();
    return n;
  }

  /** 条件に合う部品の値を変える(元の部品は書き換えず、差し替える)。 */
  update(fn, patch) {
    if (!this.list.some(fn)) return false;
    this.#keep();
    this.list = this.list.map((p) => (fn(p) ? { ...p, ...(typeof patch === "function" ? patch(p) : patch) } : p));
    this.onAdd(null);
    this.onChange();
    return true;
  }

  /** 図形の移動についていく部品を動かす。図形の操作の一部なので、「戻す」の控えは取らない(図形のほうの取り消しで、逆に動かす)。 */
  follow(ids, move) {
    const set = new Set(ids);
    if (!this.list.some((p) => set.has(p.id))) return;
    this.list = this.list.map((p) => (set.has(p.id) ? move(p) : p));
    this.onChange();
  }

  /** 直前の操作(足す・消す・変える)を取り消す。 */
  undo() {
    if (this.past.length === 0) {
      if (this.list.length === 0) return false;
      this.list = this.list.slice(0, -1); // 読み込んだ部品は、最後の1つから消す
    } else this.list = this.past.pop();
    this.onChange();
    return true;
  }

  toJSON(baseCount) {
    return { baseCount, items: this.list };
  }

  /** 保存データを読み込む。図形の数が違うと、番号がずれるので読み込まない。 */
  load(data, baseCount) {
    this.list = [];
    this.past = [];
    if (!data || !Array.isArray(data.items) || data.items.length === 0) {
      this.onChange();
      return { ok: true, count: 0 };
    }
    if (data.baseCount !== baseCount) {
      this.onChange();
      return { ok: false, reason: "図形の数が一致しません" };
    }
    this.list = data.items.filter(isValidPart);
    this.onChange();
    return { ok: true, count: this.list.length };
  }
}

const nums = (a, n) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
const isNet = (p) =>
  Array.isArray(p.nodes) && p.nodes.length >= 2 && p.nodes.every((q) => nums(q, 2)) &&
  Array.isArray(p.edges) && p.edges.length >= 1 && p.edges.every((e) => nums(e, 3) && p.nodes[e[0]] && p.nodes[e[1]] && e[2] > 0) &&
  Array.isArray(p.risers) && p.risers.every((r) => (nums(r, 2) || nums(r, 3)) && p.nodes[r[0]]) && (p.dz === undefined || nums(p.dz, p.nodes.length));
const isPath = (path) => Array.isArray(path) && path.length >= 2 && path.every((q) => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite));

export function isValidPart(p) {
  return Boolean(
    p && typeof p.id === "string" && Object.hasOwn(PART_KINDS, p.kind) && Array.isArray(p.ids) && p.ids.every(Number.isInteger) &&
      (p.kind !== "equip" || (EQUIP_TYPES.includes(p.type) && nums(p.at, 2) && Number.isFinite(p.rot) && p.w > 0 && p.d > 0)) &&
      (p.path === undefined || (p.kind === "wall" && isPath(p.path))) &&
      (p.seg === undefined || (p.kind === "wall" && nums(p.seg, 4) && p.thick > 0 && Array.isArray(p.openings) && p.openings.every((o) => o && Number.isFinite(o.a) && Number.isFinite(o.b) && (o.fig === undefined || (Array.isArray(o.fig?.panes) && Array.isArray(o.fig.leaves) && o.fig.w > 0 && o.fig.h > 0))))) &&
      (p.kind !== "ceiling" || (Array.isArray(p.rects) && p.rects.length > 0 && p.rects.every((q) => isPath(q) && q.length === 4) && (p.steps === undefined || (Array.isArray(p.steps) && p.steps.every((q) => isPath(q) && q.length === 2) && Number.isFinite(p.top))))) &&
      (p.poly === undefined || (p.kind === "wall" && isPath(p.poly) && p.poly.length >= 3)) && (p.nodes === undefined || (p.kind === "pipe" && isNet(p))) &&
      Number.isFinite(p.z0) && (p.h === undefined || Number.isFinite(p.h)) && (p.dia === undefined || Number.isFinite(p.dia)) && (p.thick === undefined || Number.isFinite(p.thick))
  );
}

/** 3Dにできる図形か(線・円弧・円)。 */
export const isPartSource = (e) => Boolean(e) && (e.type === "LINE" || e.type === "ARC" || e.type === "CIRCLE");

/** 円弧を、折れ線(点の列)にする。 */
function arcPoints(e) {
  let a0 = e.start_angle;
  let a1 = e.end_angle;
  while (a1 <= a0) a1 += 360;
  const n = Math.max(2, Math.ceil((a1 - a0) / ARC_STEP_DEG));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
    pts.push([e.center_x + e.radius * Math.cos(t), e.center_y + e.radius * Math.sin(t)]);
  }
  return pts;
}

/** 線と円弧を、直線の部分(用紙mm)の並びにする。円は含めない。 */
export function segmentsOf(e) {
  if (e.type === "LINE") return [[e.x1, e.y1, e.x2, e.y2]];
  if (e.type === "ARC") {
    const p = arcPoints(e);
    return p.slice(1).map((q, i) => [p[i][0], p[i][1], q[0], q[1]]);
  }
  return [];
}

/**
 * 部品から、3Dの形を作る。座標はメートル、Yが上(高さ)、Zは、平面図の下向き(平面図のYの逆)。
 * scale: 縮尺の分母(用紙mm → 実寸mm)。 entities: 編集後の図形(消した図形は null)。
 * 戻り値: { quads: [{c: [[x,y,z]×4], color, part, mat}], cyls: [{a, b, r, color, part}], spheres: [{c, r, color, part}],
 *          tubes: [{pts: [[x,y,z]…], r, color, part}], lines: [[p,q]…](壁の輪郭線。ほかの壁の中に隠れる所は除いてある), fitLines: 扉・窓の輪郭線, clearLines: 透明にした壁の輪郭線, ceilLines: 下がり天井の輪郭線 }
 * mat: "glass"(ガラス)・"frost"(曇りガラス)・"door"(塗装の扉と枠)・"wood"・"sus"(ステンレス)・"frame"(アルミの枠)・"panel"(複合パネル)・"trim"(額縁・ブラインドボックス)・"hard"(取手などの金物)・"base"(巾木)・"ceiling"・"ceilingLow"(下がり天井)・"ceilingStep"(その段)。なければ、ふつうの面。
 */
export function buildScene(parts, entities, { scale = 100 } = {}) {
  const s = scale / 1000; // 用紙mm → 実寸m
  const P = (x, y, zmm) => [x * s, zmm / 1000, -y * s];
  const out = { quads: [], cyls: [], spheres: [], tubes: [], lines: [], fitLines: [], clearLines: [], ceilLines: [], equipLines: [] };
  const solids = []; // 自動の壁・柱: 輪郭線を、互いに重なる所で切り取るため
  for (const part of parts) {
    const color = part.color ?? 7;
    const meta = { color, part: part.id, kind: part.kind, ...(part.clear ? { clear: true } : {}) };
    if (part.kind === "equip") {
      buildEquip(part, { P, out: { ...out, fitLines: out.equipLines }, meta, scale });
      continue;
    }
    const sources = part.ids.map((i) => entities[i]).filter(isPartSource);
    if (part.rects) {
      for (const q of part.rects) out.quads.push({ c: q.map(([x, y]) => P(x, y, part.z0)), ...meta, mat: part.low ? "ceilingLow" : "ceiling" });
      for (const [[x1, y1], [x2, y2]] of part.steps ?? []) {
        const a = P(x1, y1, part.z0), b = P(x2, y2, part.z0), c = P(x2, y2, part.top), d = P(x1, y1, part.top);
        out.quads.push({ c: [a, b, c, d], ...meta, mat: "ceilingStep" });
        out.ceilLines.push([a, b], [b, c], [c, d], [d, a]);
      }
      continue;
    }
    if (part.seg || part.poly) {
      if (part.seg) buildWall(part, scale, P, out, solids, meta);
      else buildPillar(part, P, out, solids, meta);
      continue;
    }
    if (part.nodes) {
      buildPipes(part, P, out, meta);
      continue;
    }
    if (part.kind === "wall") {
      meta.outline = true; // 面の輪郭線を出す
      const z0 = part.z0;
      const z1 = part.z0 + (part.h ?? 2700);
      const half = (part.thick ?? 0) > 0 ? part.thick / scale / 2 : 0; // 厚みの半分(用紙mm)
      // 面(厚み0)または箱(厚みあり)を、1本の線ぶん作る。offset: 線の左(+)・右(-)へずらす量(用紙mm)
      const wallBox = (x1, y1, x2, y2, offset = 0) => {
        const len = Math.hypot(x2 - x1, y2 - y1);
        if (len === 0) return;
        const nx = -(y2 - y1) / len;
        const ny = (x2 - x1) / len;
        if (half === 0) {
          const ox = nx * offset, oy = ny * offset;
          out.quads.push({ c: [P(x1 + ox, y1 + oy, z0), P(x2 + ox, y2 + oy, z0), P(x2 + ox, y2 + oy, z1), P(x1 + ox, y1 + oy, z1)], ...meta });
          return;
        }
        const cx = nx * offset, cy = ny * offset; // 芯のずれ
        const b = [[x1 + cx + nx * half, y1 + cy + ny * half], [x2 + cx + nx * half, y2 + cy + ny * half], [x2 + cx - nx * half, y2 + cy - ny * half], [x1 + cx - nx * half, y1 + cy - ny * half]];
        const lo = b.map(([x, y]) => P(x, y, z0));
        const hi = b.map(([x, y]) => P(x, y, z1));
        for (let k = 0; k < 4; k++) out.quads.push({ c: [lo[k], lo[(k + 1) % 4], hi[(k + 1) % 4], hi[k]], ...meta });
        out.quads.push({ c: hi, ...meta }, { c: lo, ...meta });
      };
      for (const e of sources) {
        if (e.type === "CIRCLE") {
          out.cyls.push({ a: P(e.center_x, e.center_y, z0), b: P(e.center_x, e.center_y, z1), r: e.radius * s, cap: true, ...meta });
          continue;
        }
        for (const [x1, y1, x2, y2] of segmentsOf(e)) wallBox(x1, y1, x2, y2);
      }
      if (part.path) {
        // なぞった折れ線: 厚みがあるとき、角の外側がすき間にならないよう、つなぎ目の側を、厚みの半分だけ延ばす
        const pts = part.path;
        const n = pts.length;
        const last = part.closed ? n : n - 1;
        const off = part.align === "left" ? half : part.align === "right" ? -half : 0;
        for (let i = 0; i < last; i++) {
          let [x1, y1] = pts[i];
          let [x2, y2] = pts[(i + 1) % n];
          const len = Math.hypot(x2 - x1, y2 - y1);
          if (len === 0) continue;
          const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
          if (half > 0) {
            if (part.closed || i > 0) { x1 -= ux * half; y1 -= uy * half; }
            if (part.closed || i < last - 1) { x2 += ux * half; y2 += uy * half; }
          }
          wallBox(x1, y1, x2, y2, off);
        }
      }
    } else {
      const r = (part.dia ?? 50) / 2 / 1000;
      const seen = new Set();
      const joint = (x, y, z) => {
        const key = `${x.toFixed(3)},${y.toFixed(3)},${z}`;
        if (seen.has(key)) return;
        seen.add(key);
        out.spheres.push({ c: P(x, y, z), r, ...meta });
      };
      for (const e of sources) {
        if (e.type === "CIRCLE") {
          // 平面図の円は、その位置の立上り管(中心の高さから、立上りの長さぶん)
          out.cyls.push({ a: P(e.center_x, e.center_y, part.z0), b: P(e.center_x, e.center_y, part.z0 + (part.h ?? 1000)), r, cap: false, ...meta });
          joint(e.center_x, e.center_y, part.z0);
          joint(e.center_x, e.center_y, part.z0 + (part.h ?? 1000));
          continue;
        }
        for (const [x1, y1, x2, y2] of segmentsOf(e)) {
          if (x1 === x2 && y1 === y2) continue;
          out.cyls.push({ a: P(x1, y1, part.z0), b: P(x2, y2, part.z0), r, cap: false, ...meta });
          joint(x1, y1, part.z0);
          joint(x2, y2, part.z0);
        }
      }
    }
  }
  trimLines(solids, P, out);
  return out;
}

export const WALL_DEFAULTS = { h: 2700, doorTop: 2000, sill: 900, windowTop: 2000 };

/** 自動で読み取った壁: 開口の所は、扉なら上の垂れ壁、窓なら腰壁と垂れ壁だけを残す。 */
function buildWall(part, scale, P, out, solids, meta) {
  const [x1, y1, x2, y2] = part.seg;
  const L = Math.hypot(x2 - x1, y2 - y1); // 用紙mm
  if (!(L > 0)) return;
  const ux = (x2 - x1) / L, uy = (y2 - y1) / L, half = part.thick / scale / 2;
  const at = (s, d) => [x1 + ux * s - uy * d, y1 + uy * s + ux * d];
  const z0 = part.z0, z1 = z0 + (part.h ?? WALL_DEFAULTS.h);
  const solid = { boxes: [], edges: [], order: solids.length, clear: part.clear };
  const box = (a, b, lo, hi, capA, capB) => {
    if (b - a < 1e-6 || hi - lo < 1) return;
    const f = [at(a, half), at(b, half), at(b, -half), at(a, -half)];
    solid.boxes.push({ f, z0: lo, z1: hi });
    const p = f.map(([x, y]) => P(x, y, lo)), q = f.map(([x, y]) => P(x, y, hi));
    for (const k of [0, 1, 2, 3]) if ((k !== 1 || capB) && (k !== 3 || capA)) out.quads.push({ c: [p[k], p[(k + 1) % 4], q[(k + 1) % 4], q[k]], ...meta });
    out.quads.push({ c: q, ...meta }, { c: p, ...meta });
  };
  const line = (p, q, za, zb) => solid.edges.push([p, q, za, zb]);
  const clampTop = (z) => Math.min(z1, z0 + Math.max(0, z));
  const ops = part.openings
    .filter((o) => o.type !== "gap")
    .map((o) => {
      const a = Math.max(0, o.a / scale), b = Math.min(L, o.b / scale);
      // 開口に、建具表から読んだ高さ(sill・top)があれば、それを使う。なければ、壁ごとの値
      const lo = o.type === "window" ? clampTop(o.sill ?? part.sill ?? WALL_DEFAULTS.sill) : o.sill > 0 ? clampTop(o.sill) : z0; // 点検口の扉などは、床から上がっている
      const hi = clampTop(o.top ?? (o.type === "window" || o.type === "glass" ? (part.windowTop ?? WALL_DEFAULTS.windowTop) : (part.doorTop ?? WALL_DEFAULTS.doorTop)));
      return { ...o, a, b, lo, hi: Math.max(lo, hi) };
    })
    .filter((o) => o.b - o.a > 1e-6 && o.hi > o.lo)
    .sort((p, q) => p.a - q.a);
  let s = 0;
  const floor = []; // 床に接している区間
  for (const o of ops) {
    if (o.a > s) {
      box(s, o.a, z0, z1, true, true);
      floor.push([s, o.a]);
    }
    if (o.lo > z0) {
      box(o.a, o.b, z0, o.lo, o.a <= 0, o.b >= L);
      floor.push([o.a, o.b]);
    }
    box(o.a, o.b, o.hi, z1, o.a <= 0, o.b >= L);
    // 開口の輪郭
    for (const d of [half, -half]) {
      const p = at(o.a, d), q = at(o.b, d);
      if (o.a > 0) line(p, p, o.lo, o.hi);
      if (o.b < L) line(q, q, o.lo, o.hi);
      line(p, q, o.hi, o.hi);
      if (o.lo > z0) line(p, q, o.lo, o.lo);
    }
    for (const e of [o.a, o.b]) {
      line(at(e, half), at(e, -half), o.hi, o.hi);
      line(at(e, half), at(e, -half), o.lo, o.lo);
    }
    // 扉・窓(寸法は、実寸mmで渡す)
    const f = { ...o, a: o.a * scale, b: o.b * scale }, ctx = { at, P, out, meta, k: 1 / scale, thick: part.thick, z0 };
    if (o.type === "window") buildWindow(f, ctx);
    else if (o.type === "glass" || o.part) buildScreen(f, ctx);
    else if (o.type === "open") {
      if (o.hw?.form === "frame") buildOpenFrame(f, ctx);
    } else buildDoor(f, ctx);
    s = Math.max(s, o.b);
  }
  if (s < L) {
    box(s, L, z0, z1, true, true);
    floor.push([s, L]);
  }
  // 巾木: 床に接している所の、部屋の側
  if (part.base > 0) for (const side of [1, -1]) if (!part.ext?.includes(side)) for (const [a, b] of floor) {
    const d0 = side * half, d1 = side * (half + 5 / scale), hi = Math.min(z0 + part.base, z1), p = at(a, d1), q = at(b, d1), r = at(b, d0), u = at(a, d0);
    out.quads.push({ c: [P(...p, z0), P(...q, z0), P(...q, hi), P(...p, hi)], ...meta, mat: "base" }, { c: [P(...p, hi), P(...q, hi), P(...r, hi), P(...u, hi)], ...meta, mat: "base" });
  }
  for (const d of [half, -half]) {
    line(at(0, d), at(L, d), z1, z1);
    for (const [a, b] of floor) line(at(a, d), at(b, d), z0, z0);
  }
  for (const e of [0, L]) {
    const o = ops.find((k) => (e === 0 ? k.a <= 0 : k.b >= L));
    line(at(e, half), at(e, -half), z1, z1);
    if (!o) line(at(e, half), at(e, -half), z0, z0);
    for (const d of [half, -half]) {
      if (!o) line(at(e, d), at(e, d), z0, z1);
      else {
        line(at(e, d), at(e, d), o.hi, z1);
        if (o.lo > z0) line(at(e, d), at(e, d), z0, o.lo);
      }
    }
  }
  solids.push(solid);
}

/** 柱: 四角を、高さぶん立ち上げる。 */
function buildPillar(part, P, out, solids, meta) {
  const z0 = part.z0, z1 = z0 + (part.h ?? WALL_DEFAULTS.h), n = part.poly.length;
  const lo = part.poly.map(([x, y]) => P(x, y, z0)), hi = part.poly.map(([x, y]) => P(x, y, z1));
  const solid = { boxes: [{ f: part.poly, z0, z1 }], edges: [], order: solids.length, clear: part.clear };
  let area = 0;
  for (let k = 0; k < n; k++) area += part.poly[k][0] * part.poly[(k + 1) % n][1] - part.poly[(k + 1) % n][0] * part.poly[k][1];
  for (let k = 0; k < n; k++) {
    const m = (k + 1) % n;
    if (part.base > 0 && !part.ext?.includes(k)) {
      // 巾木(ext: 建物の外を向いている辺の番号)
      const [ax, ay] = part.poly[k], [bx, by] = part.poly[m], l = Math.hypot(bx - ax, by - ay) || 1, g = ((area > 0 ? 1 : -1) * 0.005) / l, zt = Math.min(z0 + part.base, z1);
      const p = [P(ax, ay, z0), P(bx, by, z0), P(bx, by, zt), P(ax, ay, zt)].map(([x, y, z]) => [x + (by - ay) * g, y, z + (bx - ax) * g]);
      out.quads.push({ c: p, ...meta, mat: "base" });
    }
    out.quads.push({ c: [lo[k], lo[m], hi[m], hi[k]], ...meta });
    solid.edges.push([part.poly[k], part.poly[m], z0, z0], [part.poly[k], part.poly[m], z1, z1], [part.poly[k], part.poly[k], z0, z1]);
  }
  for (let k = 1; k + 1 < n; k += 2) {
    const e = Math.min(k + 2, n - 1);
    out.quads.push({ c: [hi[0], hi[k], hi[k + 1], hi[e]], ...meta }, { c: [lo[0], lo[k], lo[k + 1], lo[e]], ...meta });
  }
  solids.push(solid);
}

const TRIM_EPS = 0.02; // 用紙mm

/** 線分 p→q のうち、凸な四角 f の中に入る区間 [t0,t1](eps: 四角を広げる量)。なければ null。 */
function insideRange(p, q, f, eps) {
  let t0 = 0, t1 = 1, area = 0;
  for (let i = 0; i < f.length; i++) {
    const [ax, ay] = f[i], [bx, by] = f[(i + 1) % f.length];
    area += ax * by - bx * ay;
  }
  const sign = area > 0 ? 1 : -1;
  for (let i = 0; i < f.length; i++) {
    const [ax, ay] = f[i], [bx, by] = f[(i + 1) % f.length];
    const L = Math.hypot(bx - ax, by - ay);
    if (L === 0) continue;
    const nx = (-(by - ay) / L) * sign, ny = ((bx - ax) / L) * sign; // 内向き
    const dp = (p[0] - ax) * nx + (p[1] - ay) * ny + eps, dq = (q[0] - ax) * nx + (q[1] - ay) * ny + eps;
    if (dp < 0 && dq < 0) return null;
    if (dp < 0) t0 = Math.max(t0, dp / (dp - dq));
    else if (dq < 0) t1 = Math.min(t1, dp / (dp - dq));
    if (t0 >= t1 && !(p[0] === q[0] && p[1] === q[1])) return null;
  }
  return [t0, t1];
}

/** 壁どうしが重なる所の、中に隠れる輪郭線を切り取って、出す。 */
function trimLines(solids, P, all) {
  const cell = 25, grid = new Map();
  const span = (pts) => [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
  const cells = (b, fn) => {
    for (let i = Math.floor((b[0] - 1) / cell); i <= Math.floor((b[2] + 1) / cell); i++) for (let j = Math.floor((b[1] - 1) / cell); j <= Math.floor((b[3] + 1) / cell); j++) fn(`${i},${j}`);
  };
  for (const s of solids) for (const b of s.boxes) {
    const it = { ...b, order: s.order };
    cells(span(b.f), (k) => {
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(it);
    });
  }
  for (const s of solids) {
    const out = { lines: s.clear ? all.clearLines : all.lines };
    for (const [p, q, za, zb] of s.edges) {
      const near = new Set();
      cells(span([p, q]), (k) => grid.get(k)?.forEach((b) => b.order !== s.order && near.add(b)));
      const upright = p[0] === q[0] && p[1] === q[1];
      if (upright) {
        // たての線: ほかの壁の中か、面の途中にあれば消す(角と角が合う所は残す)
        let parts = [[za, zb]];
        for (const b of near) {
          if (!insideRange(p, q, b.f, TRIM_EPS)) continue;
          if (b.f.some((c) => Math.hypot(c[0] - p[0], c[1] - p[1]) < TRIM_EPS * 1.5) && b.order > s.order) continue;
          if (b.f.some((c) => Math.hypot(c[0] - p[0], c[1] - p[1]) < TRIM_EPS * 1.5) && b.z0 <= za && b.z1 >= zb) {
            // 同じ角を、両方が描くことになるので、片方だけにする
            parts = [];
            break;
          }
          parts = parts.flatMap(([a, c]) => (b.z1 <= a || b.z0 >= c ? [[a, c]] : [[a, b.z0], [b.z1, c]].filter(([u, v]) => v - u > 1)));
        }
        for (const [a, c] of parts) out.lines.push([P(p[0], p[1], a), P(p[0], p[1], c)]);
        continue;
      }
      let parts = [[0, 1]];
      for (const b of near) {
        if (b.z0 > za + 0.5 || b.z1 < za - 0.5) continue;
        const r = insideRange(p, q, b.f, b.order < s.order ? TRIM_EPS : -TRIM_EPS);
        if (!r || r[1] - r[0] < 1e-6) continue;
        parts = parts.flatMap(([a, c]) => (r[1] <= a || r[0] >= c ? [[a, c]] : [[a, r[0]], [r[1], c]].filter(([u, v]) => v - u > 1e-4)));
        if (!parts.length) break;
      }
      const mid = (t) => P(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, za);
      for (const [a, c] of parts) out.lines.push([mid(a), mid(c)]);
    }
  }
}

const v3 = {
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  add: (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
};
const unit = (a) => {
  const n = v3.len(a) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
};
const ELBOW_STEPS = 6;

/** 配管の網。冷媒は、ガス管と液管の2本を並べる。 */
function buildPipes(part, P, out, meta) {
  if (part.duct) return buildNet(part, P, out, { ...meta, mat: "duct" }, (a) => outerOf(part, a));
  buildNet(part, P, out, meta, (a) => outerOf(part, a));
  if (part.sys !== "ref") return;
  const liq = (a) => liquidOuter(part.liq?.[a] ?? liquidFor(a)), wide = Math.max(...part.edges.map((e) => outerOf(part, e[2]) + liq(e[2]))) / 2 + 4;
  // どの向きの管でも、となりに並ぶように、ななめに少しずらす
  const k = (wide * 1.12) / Math.SQRT2 / 1000;
  buildNet(part, (x, y, z) => v3.add(P(x, y, z), [k, k, k]), out, meta, liq);
}

/** 管の網: まっすぐな管と、曲がり(エルボ)・分かれ目(T字)。od: 口径 → 外径(mm)。 */
function buildNet(part, P, out, meta, od) {
  const pts = part.nodes.map(([x, y], i) => P(x, y, part.z0 + (part.dz?.[i] ?? 0)));
  const segs = part.edges.map(([a, b, A]) => ({ a, b, r: od(A) / 2000 }));
  for (const [n, A, own] of part.risers) {
    const to = (own ?? part.risersTo ?? 100) - (part.z0 + (part.dz?.[n] ?? 0));
    if (Math.abs(to) < 30) continue;
    pts.push(v3.add(pts[n], [0, to / 1000, 0]));
    segs.push({ a: n, b: pts.length - 1, r: od(A) / 2000 });
  }
  const at = pts.map(() => []);
  segs.forEach((s) => {
    s.len = v3.len(v3.sub(pts[s.b], pts[s.a]));
    s.cut = { a: 0, b: 0 };
    at[s.a].push({ s, end: "a" });
    at[s.b].push({ s, end: "b" });
  });
  const away = ({ s, end }) => unit(end === "a" ? v3.sub(pts[s.b], pts[s.a]) : v3.sub(pts[s.a], pts[s.b]));
  at.forEach((ends, n) => {
    if (ends.length === 2 && ends[0].s.len > 0 && ends[1].s.len > 0) {
      const [p, q] = ends, u = away(p), w = away(q);
      const turn = Math.PI - Math.acos(Math.max(-1, Math.min(1, v3.dot(u, w)))); // 曲がる角度
      const r = Math.max(p.s.r, q.s.r), bend = part.duct ? 2 : 3; // 曲がりの半径(管の半径の何倍か)
      if (turn > 0.03 && turn < 2.8) {
        const t = Math.min(r * bend * Math.tan(turn / 2), p.s.len * 0.45, q.s.len * 0.45);
        p.s.cut[p.end] = t;
        q.s.cut[q.end] = t;
        const R = t / Math.tan(turn / 2);
        const c0 = v3.add(pts[n], u, t), c1 = v3.add(pts[n], w, t);
        const mid = unit(v3.add(u, w)), center = v3.add(pts[n], mid, Math.hypot(t, R));
        const e0 = v3.sub(c0, center), e1 = v3.sub(c1, center);
        const path = [];
        for (let k = 0; k <= ELBOW_STEPS; k++) {
          const f = k / ELBOW_STEPS, a = Math.sin((1 - f) * turn) / Math.sin(turn), b = Math.sin(f * turn) / Math.sin(turn);
          path.push(v3.add(center, [e0[0] * a + e1[0] * b, e0[1] * a + e1[1] * b, e0[2] * a + e1[2] * b]));
        }
        out.tubes.push({ pts: path, r: r * (part.duct ? 1 : 1.04), ...meta });
      } else if (Math.abs(p.s.r - q.s.r) < 1e-6) return;
      else out.spheres.push({ c: pts[n], r, ...meta });
    } else if (ends.length > 2) out.spheres.push({ c: pts[n], r: Math.max(...ends.map((e) => e.s.r)) * 1.12, ...meta });
  });
  for (const s of segs) {
    if (!(s.len > 0)) continue;
    const u = unit(v3.sub(pts[s.b], pts[s.a]));
    if (s.len - s.cut.a - s.cut.b < 1e-5) continue;
    out.tubes.push({ pts: [v3.add(pts[s.a], u, s.cut.a), v3.add(pts[s.b], u, -s.cut.b)], r: s.r, ...meta });
  }
}

/** 部品が、いまの図形のどれにも対応しなくなったか(すべて消した、など)。 */
export function isEmptyPart(part, entities) {
  if (part.path || part.seg || part.poly || part.nodes || part.rects || part.kind === "equip") return false;
  return !part.ids.some((i) => isPartSource(entities[i]));
}

/** 部品の説明(一覧に出す文)。 */
export function describePart(part) {
  if (part.kind === "equip") return `${part.label || equipName(part.type)}: 高さ${Math.round(part.z0)}mm・幅${Math.round(part.w)}mm・奥行${Math.round(part.d)}mm`;
  if (part.rects) return `${part.label || "天井"}: 高さ${part.z0}mm`;
  if (part.seg) return `${part.label || "壁"}: 下端${part.z0}mm・高さ${part.h}mm・厚み${Math.round(part.thick)}mm`;
  if (part.poly) return `${part.label || "柱"}: 下端${part.z0}mm・高さ${part.h}mm`;
  if (part.nodes) {
    const a = [...new Set(part.edges.map((e) => e[2]))].sort((p, q) => p - q);
    return part.duct || part.sys === "ref" ? `${part.label}: 中心高さ${part.z0}mm・${part.duct ? "径" : "管の外径"}${a.join("・")}` : `${part.label || "配管"}: 中心高さ${part.z0}mm・口径${a.join("・")}A`;
  }
  const n = part.ids.length;
  if (part.path) return `${part.label || "壁"}: なぞって作成(${part.path.length}点${part.closed ? "・閉じる" : ""})、下端${part.z0}mm・高さ${part.h}mm・厚み${part.thick}mm`;
  if (part.kind === "wall") return `${part.label || "壁・躯体"}: ${n}図形、下端${part.z0}mm・高さ${part.h}mm${part.thick > 0 ? `・厚み${part.thick}mm` : ""}`;
  return `${part.label || "配管"}: ${n}図形、中心高さ${part.z0}mm・外径${part.dia}mm`;
}
