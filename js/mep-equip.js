// 図面から、機器(室内機・室外機・全熱交換器・制気口・ファン・給湯器など)と、衛生器具(便器・洗面器・流し台など)の場所・向き・大きさを読む。
//   図記号の形(四角・対角線・ひし形・丸い角)と実寸の大きさ、触れている配管・ダクトの系統、機器の記号(ACP-101 など)から決める。
// この中の長さは、すべて実寸mm。x・y は図面の右・上が+。向き rot は、器具の前(使う人・吹き出す側)が、図面の上を向くとき0(反時計回り、度)。
import { segmentsOf } from "./parts3d.js";
import { classOfPrefix, readTags, readTexts } from "./mep-symbols.js";

const EPS = 5;
/** 天井に付くもの。 */
const CEILING = new Set(["ac4", "ac1", "acH", "acW", "acD", "heu", "heuC", "fan", "cfan", "grille", "hatch"]);
const mid = (a, b) => (a + b) / 2;

/** 図形を、場所で引ける形にまとめる。 */
export class Field {
  constructor(entities, scale, isVisible) {
    this.segs = [];
    this.circles = [];
    this.solids = [];
    const seen = new Set();
    for (const e of entities) {
      if (!e || !isVisible(e)) continue;
      if (e.type === "CIRCLE") this.circles.push({ x: e.center_x * scale, y: e.center_y * scale, r: e.radius * scale, layer: e.layer });
      else if (e.type === "SOLID") {
        const p = [[e.x1, e.y1], [e.x2, e.y2], [e.x3, e.y3], [e.x4, e.y4]].filter((q) => q.every(Number.isFinite));
        if (p.length) this.solids.push({ x: (p.reduce((n, q) => n + q[0], 0) / p.length) * scale, y: (p.reduce((n, q) => n + q[1], 0) / p.length) * scale });
      } else if (e.type === "LINE" || e.type === "ARC") for (const g of segmentsOf(e)) {
        const s = { x1: g[0] * scale, y1: g[1] * scale, x2: g[2] * scale, y2: g[3] * scale, layer: e.layer, color: e.color };
        s.len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
        if (s.len < 1) continue;
        const a = `${Math.round(s.x1 / 3)},${Math.round(s.y1 / 3)}`, b = `${Math.round(s.x2 / 3)},${Math.round(s.y2 / 3)}`, k = a < b ? a + b : b + a;
        if (seen.has(k)) continue; // 同じ線の重ね描き
        seen.add(k);
        s.dir = Math.abs(s.y1 - s.y2) < EPS / 2 && s.len > 20 ? "h" : Math.abs(s.x1 - s.x2) < EPS / 2 && s.len > 20 ? "v" : "";
        this.segs.push(s);
      }
    }
    this.cell = 1000;
    this.grid = new Map();
    this.ends = new Map();
    for (const s of this.segs) {
      if (s.len < 6000) for (let i = Math.floor(Math.min(s.x1, s.x2) / 1000); i <= Math.floor(Math.max(s.x1, s.x2) / 1000); i++) for (let j = Math.floor(Math.min(s.y1, s.y2) / 1000); j <= Math.floor(Math.max(s.y1, s.y2) / 1000); j++) this.#put(this.grid, `${i},${j}`, s);
      this.#put(this.ends, `${Math.round(s.x1 / 10)},${Math.round(s.y1 / 10)}`, { s, end: 1 });
      this.#put(this.ends, `${Math.round(s.x2 / 10)},${Math.round(s.y2 / 10)}`, { s, end: 2 });
    }
  }
  #put(map, k, v) {
    const l = map.get(k);
    if (l) l.push(v);
    else map.set(k, [v]);
  }
  /** 点に端がある線。 */
  at(x, y, tol = EPS) {
    const out = [], i = Math.round(x / 10), j = Math.round(y / 10);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of this.ends.get(`${i + a},${j + b}`) ?? []) {
      const [px, py] = q.end === 1 ? [q.s.x1, q.s.y1] : [q.s.x2, q.s.y2];
      if (Math.abs(px - x) <= tol && Math.abs(py - y) <= tol) out.push(q);
    }
    return out;
  }
  /** 四角の中に、全体が入る線。 */
  inside(b, pad = 0) {
    const out = new Set();
    for (let i = Math.floor(b.x0 / 1000); i <= Math.floor(b.x1 / 1000); i++) for (let j = Math.floor(b.y0 / 1000); j <= Math.floor(b.y1 / 1000); j++) for (const s of this.grid.get(`${i},${j}`) ?? []) {
      if (Math.min(s.x1, s.x2) >= b.x0 - pad && Math.max(s.x1, s.x2) <= b.x1 + pad && Math.min(s.y1, s.y2) >= b.y0 - pad && Math.max(s.y1, s.y2) <= b.y1 + pad) out.add(s);
    }
    return [...out];
  }
}

export const boxOf = (x0, y0, x1, y1) => ({ x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: mid(x0, x1), cy: mid(y0, y1) });
export const within = (b, x, y, pad = 0) => x >= b.x0 - pad && x <= b.x1 + pad && y >= b.y0 - pad && y <= b.y1 + pad;

/** 4つの角がつながった四角(縦横に平行なもの)。 */
export function findRects(f) {
  const out = [], seen = new Set();
  const other = (q) => (q.end === 1 ? [q.s.x2, q.s.y2] : [q.s.x1, q.s.y1]);
  for (const s of f.segs) {
    if (s.dir !== "h" || s.len < 40 || s.len > 3200) continue;
    const x0 = Math.min(s.x1, s.x2), x1 = Math.max(s.x1, s.x2), y = s.y1;
    const up = f.at(x0, y).filter((q) => q.s.dir === "v" && q.s.len >= 40 && q.s.len <= 3200 && other(q)[1] > y);
    if (!up.length) continue;
    const up2 = f.at(x1, y).filter((q) => q.s.dir === "v" && other(q)[1] > y);
    for (const a of up) for (const b of up2) {
      if (Math.abs(a.s.len - b.s.len) > EPS * 1.5) continue;
      const y1 = other(a)[1];
      if (!f.at(x0, y1).some((q) => q.s.dir === "h" && Math.abs(other(q)[0] - x1) <= EPS * 1.5)) continue;
      const k = [x0, y, x1, y1].map((v) => Math.round(v / 8)).join();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ ...boxOf(x0, y, x1, y1), layer: s.layer, color: s.color });
    }
  }
  return out;
}

/** 角が離れている(丸めてある)四角。向かい合う、同じ長さの2本の横線と、その両端の縦線から。 */
function looseRects(f, min = 480, max = 1750, low = min, high = max) {
  const out = [], by = new Map(), vs = new Map(), seen = new Set(), push = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
  for (const s of f.segs) {
    if (s.dir === "h" && s.len > min && s.len < max) push(by, `${Math.round(Math.min(s.x1, s.x2) / 15)}|${Math.round(s.len / 15)}`, s);
    else if (s.dir === "v" && s.len > 60 && s.len < high) push(vs, Math.round(s.x1 / 30), s);
  }
  const side = (x, y0, y1) => {
    let n = 0;
    for (const i of [-1, 0, 1]) for (const v of vs.get(Math.round(x / 30) + i) ?? []) if (Math.abs(v.x1 - x) < 26 && Math.min(v.y1, v.y2) > y0 - 8 && Math.max(v.y1, v.y2) < y1 + 8) n += v.len;
    return n > (y1 - y0) * 0.27; // ほかの物の下に隠れて、線が切れていることもある
  };
  for (const [k, l] of by) {
    const [i, j] = k.split("|").map(Number), more = [];
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) more.push(...(by.get(`${i + a}|${j + b}`) ?? []));
    if (more.length > 60) continue; // 天井板の目地など、同じ線が並ぶ所
    for (const s of l) for (const q of more) {
      const h = q.y1 - s.y1, x0 = Math.min(s.x1, s.x2);
      if (h < low || h > high || q.layer !== s.layer || !side(x0, s.y1, q.y1) || !side(x0 + s.len, s.y1, q.y1)) continue;
      const b = boxOf(x0, s.y1, x0 + s.len, q.y1), key = [b.x0, b.y0, b.x1, b.y1].map((v) => Math.round(v / 30)).join();
      if (!seen.has(key)) seen.add(key), out.push(b);
    }
  }
  return out;
}

/** 曲線をふくむ、閉じた輪(便器・洗面器などの外形)。いちばん曲がりの少ない線を、両方の向きにたどる。 */
function findLoops(f) {
  const out = [], seen = new Set(), went = new Set(); // went: たどり終えた「線と向き」(同じ道は、二度たどらない)
  const next = (st) => {
    if (st.next !== undefined) return st.next;
    const { x, y, dx, dy, s } = st;
    let best = null;
    // 1mm未満の線は省いてあるので、つながりが見つからないときは、少し離れた端も見る
    for (const tol of [3, 9]) if (!best) for (const q of f.at(x, y, tol)) {
      if (q.s === s || q.s.len > 1300) continue;
      const [ex, ey] = q.end === 1 ? [q.s.x2, q.s.y2] : [q.s.x1, q.s.y1], l = Math.hypot(ex - x, ey - y) || 1;
      const turn = Math.acos(Math.max(-1, Math.min(1, ((ex - x) * dx + (ey - y) * dy) / l))) + (q.s.layer === s.layer && q.s.color === s.color ? 0 : 0.5);
      if (!best || turn < best.turn) best = { turn, q };
    }
    return (st.next = best && best.turn <= 1.75 ? stateOf(best.q.s, best.q.end) : null);
  };
  const states = new Map();
  /** 線 s を、端 from(1か2)から入って、反対の端へ進む。 */
  const stateOf = (s, from) => {
    if (!states.has(s)) states.set(s, []);
    const l = states.get(s);
    if (!l[from]) {
      const [ax, ay, x, y] = from === 1 ? [s.x1, s.y1, s.x2, s.y2] : [s.x2, s.y2, s.x1, s.y1];
      l[from] = { s, ax, ay, x, y, dx: (x - ax) / s.len, dy: (y - ay) / s.len };
    }
    return l[from];
  };
  for (const from of [1, 2]) for (const s0 of f.segs) {
    if (s0.len > 90 || s0.len < 2) continue;
    const walk = [], order = new Map();
    let st = stateOf(s0, from);
    while (st && !went.has(st)) {
      went.add(st);
      order.set(st, walk.length);
      walk.push(st);
      st = next(st);
    }
    if (!st || !order.has(st)) continue; // 行き止まり、または、前にたどった道に入った
    const path = walk.slice(order.get(st)).map((q) => [q.ax, q.ay]);
    if (path.length < 8) continue;
    const xs = path.map((p) => p[0]), ys = path.map((p) => p[1]), b = boxOf(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
    const k = [b.x0, b.y0, b.x1, b.y1].map((v) => Math.round(v / 12)).join();
    if (seen.has(k) || Math.max(b.w, b.h) > 1400) continue;
    seen.add(k);
    let area = 0;
    path.forEach((p, i) => {
      const q = path[(i + 1) % path.length];
      area += p[0] * q[1] - q[0] * p[1];
    });
    out.push({ ...b, path, fill: Math.abs(area) / 2 / (b.w * b.h || 1), layer: st.s.layer, n: path.length });
  }
  return out;
}

const SIDES = [["y1", 0, 1], ["x0", -1, 0], ["y0", 0, -1], ["x1", 1, 0]];
/** 外形の、四角の辺の上にある線の長さの割合。[上, 左, 下, 右] */
function sideCover(b, path) {
  return SIDES.map(([k, nx]) => {
    let n = 0;
    path.forEach((p, i) => {
      const q = path[(i + 1) % path.length], v = nx ? 0 : 1;
      if (Math.abs(p[v] - b[k]) < 4 && Math.abs(q[v] - b[k]) < 4) n += Math.abs(p[1 - v] - q[1 - v]);
    });
    return n / (nx ? b.h : b.w);
  });
}
export const angleOf = (fx, fy) => Math.round((Math.atan2(-fx, fy) * 180) / Math.PI);

/** 輪郭の、端から t(0〜1)の所の幅。axis 0: 横に進む。 */
function widthAt(path, b, axis, t) {
  const v = axis ? b.y0 + b.h * t : b.x0 + b.w * t, hit = [];
  path.forEach((p, i) => {
    const q = path[(i + 1) % path.length];
    if (p[axis] > v !== q[axis] > v) hit.push(p[1 - axis] + ((q[1 - axis] - p[1 - axis]) * (v - p[axis])) / (q[axis] - p[axis]));
  });
  return hit.length ? Math.max(...hit) - Math.min(...hit) : 0;
}

/** 衛生器具: 輪の形と大きさから。 */
function fixtureOf(b, f) {
  if (Math.min(b.w, b.h) < 150) return null;
  const cover = sideCover(b, b.path), L = Math.max(b.w, b.h), W = Math.min(b.w, b.h), axis = b.w >= b.h ? 0 : 1;
  const best = cover.indexOf(Math.max(...cover)), back = SIDES[best], front = [-back[1], -back[2]];
  const across = back[1] ? b.h : b.w, deep = back[1] ? b.w : b.h; // 壁に付く辺の幅と、出
  // 和風大便器: 細長く、両端が丸い。くびれのあるほうが、金隠し
  if (L > 560 && L < 800 && W > 220 && W < 360 && L / W > 1.9 && b.fill < 0.95) {
    const a = widthAt(b.path, b, axis, 0.06), z = widthAt(b.path, b, axis, 0.94), a2 = widthAt(b.path, b, axis, 0.14), z2 = widthAt(b.path, b, axis, 0.86);
    const low = a + a2 < z + z2; // 細いほう
    const dir = axis ? [0, low ? -1 : 1] : [low ? -1 : 1, 0];
    return { type: "squat", rot: angleOf(-dir[0], -dir[1]), w: W, d: L };
  }
  if (cover[best] < 0.8) {
    // 洋風大便器(便座の丸い形だけのもの): 長円
    if (L > 380 && L < 620 && W > 300 && W < 440 && L / W > 1.08 && b.fill > 0.72 && b.fill < 0.92) return { type: "toilet", bowl: true, axis, w: W, d: L };
    return null;
  }
  if (cover.filter((c) => c > 0.93).length >= 3) return null; // ただの四角
  const smooth = widthAt(b.path, b, back[1] ? 0 : 1, best === 0 || best === 3 ? 0.12 : 0.88) / across; // 前のほうの幅
  if (across > 260 && across < 480 && deep > 220 && deep < 460 && b.fill < 0.82 && smooth < 0.75 && deep / across < 1.25) return { type: "urinal", rot: angleOf(...front), w: across, d: deep };
  if (across > 300 && across < 480 && deep > 480 && deep < 830 && b.fill > 0.7 && b.fill < 0.97) return { type: "toilet", rot: angleOf(...front), w: across, d: deep };
  if (across > 300 && across < 750 && deep > 240 && deep < 560 && deep / across < 1.1 && b.fill > 0.84) {
    // 掃除流し: 奥に、細長い四角(水栓の付く立ち上がり)がある
    const strip = f.inside(b, 3).some((s) => (back[1] ? s.dir === "v" : s.dir === "h") && s.len > across * 0.85 && Math.abs((back[1] ? s.x1 : s.y1) - b[back[0]]) > 8 && Math.abs((back[1] ? s.x1 : s.y1) - b[back[0]]) < 60);
    return { type: strip && across > 420 ? "mopsink" : "basin", rot: angleOf(...front), w: across, d: deep };
  }
  return null;
}

const overlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/**
 * 機器・器具を読む。
 *   nets: 読み取った配管・ダクト(recognizePipes の nets。用紙mm)。walls: 読み取った壁(用紙mm)。table: 機器表(記号 → 種類・形式・能力)
 * 戻り値: [{ type, x, y(中心), rot, w(幅), d(奥行), key(ACP-101 など), info(機器表の行), … }](実寸mm)
 */
export function recognizeEquip(entities, { scale = 100, isVisible = () => true, names = new Map(), nets = [], walls = [], table = new Map(), bounds = null, field = null, plot = false } = {}) {
  const f = field ?? new Field(entities, scale, isVisible), rects = (f.rects ??= findRects(f)), loops = findLoops(f), texts = readTexts(entities, scale, isVisible);
  const out = [], K = scale;
  const layerName = (k) => names.get(k) ?? String(k ?? "");
  const put = (b, o) => {
    out.push({ x: b.cx, y: b.cy, rot: 0, w: b.w, d: b.h, ...o, box: b });
    return out.at(-1);
  };
  // 配管・ダクトの端(行き止まり)と、節点
  const nodes = nets.flatMap((n) => {
    const deg = new Map();
    for (const [a, b] of n.edges) {
      deg.set(a, (deg.get(a) ?? 0) + 1);
      deg.set(b, (deg.get(b) ?? 0) + 1);
    }
    return n.nodes.map(([x, y], i) => ({ x: x * K, y: y * K, net: n, i, end: deg.get(i) === 1, sys: n.system }));
  });
  const ends = nodes.filter((q) => q.end);
  const touch = (b, pad, ok) => ends.filter((q) => ok(q.sys) && within(b, q.x, q.y, pad));
  const isRef = (s) => s.key === "ref", isDuct = (s) => Boolean(s.duct);
  // 四角の、辺の真ん中を結ぶ斜線・対角線
  const link = (x1, y1, x2, y2, tol = 25) => f.at(x1, y1, 9).concat(tol > 9 ? near(x1, y1, tol) : []).some((q) => {
    const [ex, ey] = q.end === 1 ? [q.s.x2, q.s.y2] : [q.s.x1, q.s.y1];
    return Math.abs(ex - x2) < tol && Math.abs(ey - y2) < tol;
  });
  const near = (x, y, r) => {
    const l = [];
    for (let i = Math.round((x - r) / 10); i <= Math.round((x + r) / 10); i++) for (let j = Math.round((y - r) / 10); j <= Math.round((y + r) / 10); j++) for (const q of f.ends.get(`${i},${j}`) ?? []) l.push(q);
    return l;
  };
  const diagonals = (b) => [link(b.x0, b.y0, b.x1, b.y1), link(b.x0, b.y1, b.x1, b.y0)].filter(Boolean).length;
  const diamond = (b) => [[b.cx, b.y1, b.x1, b.cy], [b.x1, b.cy, b.cx, b.y0], [b.cx, b.y0, b.x0, b.cy], [b.x0, b.cy, b.cx, b.y1]].filter((q) => link(...q)).length === 4;
  const innerOf = (b) => rects.filter((r) => r !== b && r.x0 > b.x0 + 4 && r.x1 < b.x1 - 4 && r.y0 > b.y0 + 4 && r.y1 < b.y1 - 4);
  // 天井のものと、床のものは、図の上で重なってよい
  const free = (b, up = false) => !out.some((o) => CEILING.has(o.type) === up && overlap(o.box, b) > Math.min(b.w * b.h, o.box.w * o.box.h) * 0.4);
  const big = [...rects].sort((a, b) => b.w * b.h - a.w * a.h);

  // ---- 天井の機器 ----
  if (plot && plot !== "floor") plotCeiling();
  for (const b of big) {
    const L = Math.max(b.w, b.h), W = Math.min(b.w, b.h);
    if (W < 180 || L > 2600) continue;
    if (W >= 350 && L <= 2200 && diamond(b)) {
      // 全熱交換器: カセット形は、同じ中心の、向きのちがう四角が重なる
      //   (下の四角の線は、重なる所が消してあるので、はみ出した所の、辺と平行な線で見つける)
      if (!free(b, true)) continue;
      const wide = b.w >= b.h, rim = f.inside(boxOf(b.x0 - (wide ? 0 : 320), b.y0 - (wide ? 320 : 0), b.x1 + (wide ? 0 : 320), b.y1 + (wide ? 320 : 0)), 2).filter((s) => s.dir === (wide ? "h" : "v") && s.len > L * 0.4 && s.len < L * 0.92 && Math.abs(wide ? mid(s.x1, s.x2) - b.cx : mid(s.y1, s.y2) - b.cy) < 45)
        .map((s) => ({ s, d: Math.abs(wide ? s.y1 - b.cy : s.x1 - b.cx) })).filter((q) => q.d > W / 2 + 35).sort((p, q) => q.d - p.d)[0];
      const cross = rim ? (wide ? boxOf(b.cx - rim.s.len / 2, b.cy - rim.d, b.cx + rim.s.len / 2, b.cy + rim.d) : boxOf(b.cx - rim.d, b.cy - rim.s.len / 2, b.cx + rim.d, b.cy + rim.s.len / 2)) : null;
      const box = cross ? boxOf(Math.min(b.x0, cross.x0), Math.min(b.y0, cross.y0), Math.max(b.x1, cross.x1), Math.max(b.y1, cross.y1)) : b;
      const o = put(b, { type: cross ? "heuC" : "heu", rot: wide ? 0 : 90, w: L, d: W, ...(cross ? { panel: wide ? [cross.w, cross.h] : [cross.h, cross.w] } : {}) });
      o.box = box;
      continue;
    }
    if (W >= 520 && L <= 1200 && W / L > 0.88 && free(b, true) && insideBuilding(b.cx, b.cy)) {
      const inn = innerOf(b), core = inn.find((r) => Math.hypot(r.cx - b.cx, r.cy - b.cy) < 60 && r.w / b.w > 0.4 && r.w / b.w < 0.8 && Math.abs(r.w - r.h) < 80);
      const slots = inn.filter((r) => Math.min(r.w, r.h) < 160 && Math.max(r.w, r.h) > b.w * 0.35).length;
      if (core && slots >= 3 && !diagonals(core) && !plot) {
        put(b, { type: "ac4" });
        continue;
      }
    }
    if (L >= 650 && L <= 1900 && W >= 300 && W <= 950 && L / W > 1.2 && free(b, true)) {
      const hit = touch(b, 150, (s) => isRef(s) || s.key === "drain"), refs = hit.filter((q) => isRef(q.sys)).length;
      const inn = innerOf(b).filter((r) => Math.hypot(r.cx - b.cx, r.cy - b.cy) < 120 && r.w * r.h > b.w * b.h * 0.45);
      if ((inn.length ? hit.length : refs && hit.length > refs) && insideBuilding(b.cx, b.cy)) {
        // 吹き出すのは、中の四角の片側に線が引いてある側。線がなければ、配管の付く側の反対
        const q = hit.find((p) => isRef(p.sys)) ?? hit[0], wide = b.w >= b.h;
        const slot = inn.length ? f.inside(inn[0], 2).filter((s) => s.dir === (wide ? "h" : "v") && s.len > L * 0.7).map((s) => (wide ? s.y1 - b.cy : s.x1 - b.cx)).filter((d) => Math.abs(d) > W * 0.1 && Math.abs(d) < (wide ? inn[0].h : inn[0].w) / 2 - 15)[0] : null;
        if (slot) {
          put(b, { type: "ac1", rot: wide ? (slot > 0 ? 0 : 180) : slot > 0 ? -90 : 90, w: L, d: W });
          continue;
        }
        const side = Math.min(Math.abs(q.x - b.x0), Math.abs(q.x - b.x1)) / b.w, end = Math.min(Math.abs(q.y - b.y0), Math.abs(q.y - b.y1)) / b.h;
        const [nw, ns] = wallSides(b, wide);
        put(b, { type: "ac1", rot: wide ? (side < end ? ns < nw : q.y > b.cy) ? 180 : 0 : (end < side ? ns < nw : q.x > b.cx) ? 90 : -90, w: L, d: W });
        continue;
      }
    }
    // 天吊形・壁掛形などの室内機: 冷媒・ドレンの管の端が触れる四角
    if (L >= 600 && L <= 1900 && W >= 180 && W <= 950 && L / W > 1.2 && free(b, true) && touch(b, 60, isRef).length && !diagonals(b) && insideBuilding(b.cx, b.cy)) {
      const wide = b.w >= b.h, [hi, lo] = wallSides(b, wide);
      put(b, { type: W < 330 ? "acW" : "acH", rot: wide ? (hi < lo ? 180 : 0) : hi < lo ? 90 : -90, w: L, d: W });
      continue;
    }
    if (L <= 1700 && L >= 200) {
      // ファン: 片側の2つの角から、反対の辺の真ん中へ、斜線
      const tri = [[b.x0, b.y0, b.x0, b.y1, b.x1, b.cy, 1, 0], [b.x1, b.y0, b.x1, b.y1, b.x0, b.cy, -1, 0], [b.x0, b.y0, b.x1, b.y0, b.cx, b.y1, 0, 1], [b.x0, b.y1, b.x1, b.y1, b.cx, b.y0, 0, -1]].find((t) => link(t[0], t[1], t[4], t[5]) && link(t[2], t[3], t[4], t[5]));
      if (tri && free(b, true) && touch(b, 200, isDuct).length) {
        put(b, { type: "fan", rot: angleOf(tri[6], tri[7]), w: tri[6] ? b.h : b.w, d: tri[6] ? b.w : b.h });
        continue;
      }
    }
    if (L <= 1300 && L >= 130 && free(b, true)) {
      // 制気口: 四角の中の四角に、×(吹出口)か、斜線1本(吸込口)。1つの四角だけのときは、ダクトが付いているものだけ
      const core = innerOf(b).find((r) => Math.hypot(r.cx - b.cx, r.cy - b.cy) < 40 && r.w / b.w > 0.3 && r.h / b.h > 0.3 && diagonals(r));
      const n = core ? diagonals(core) : diagonals(b), duct = touch(b, 60, isDuct);
      // 天井換気扇: ダクトの端に付いた、斜線で塗った小さい四角
      if (L <= 460 && W >= 160 && W / L > 0.8 && touch(b, 60, isDuct).length && f.inside(b, 3).filter((s) => !s.dir && s.len > 40).length >= 3) {
        put(b, { type: "cfan" });
        continue;
      }
      if (!plot && n && (core ? duct.length || L <= 700 : duct.length) && !hasRound(core ?? b)) {
        put(b, { type: "grille", way: n === 2 ? "SA" : "RA", sys: duct[0]?.sys.sym ?? null, face: core ? [core.w, core.h] : [b.w * 0.8, b.h * 0.8] });
        continue;
      }
      if (!plot && n === 2 && !core && W / L > 0.95 && W >= 280 && L <= 620 && insideBuilding(b.cx, b.cy) && !hasRound(b)) put(b, { type: "hatch" });
    }
  }
  function hasRound(b) {
    return f.circles.some((c) => c.r > 25 && within(b, c.x, c.y)) || loops.some((l) => l.w > 60 && l.w < b.w && Math.abs(l.w - l.h) < 8 && within(b, l.cx, l.cy));
  }
  // 壁までの遠さ [上または右, 下または左]
  function wallSides(b, wide) {
    let hi = Infinity, lo = Infinity;
    for (const w of walls) {
      const flat = Math.abs(w.y1 - w.y2) < Math.abs(w.x1 - w.x2);
      if (flat !== wide) continue;
      const a0 = (wide ? Math.min(w.x1, w.x2) : Math.min(w.y1, w.y2)) * K, a1 = (wide ? Math.max(w.x1, w.x2) : Math.max(w.y1, w.y2)) * K, at = (wide ? w.y1 : w.x1) * K, c = wide ? b.cx : b.cy;
      if (c < a0 || c > a1) continue;
      const v = at - (wide ? b.cy : b.cx);
      if (v > 0) hi = Math.min(hi, v);
      else lo = Math.min(lo, -v);
    }
    return [hi, lo];
  }
  // 建物の中か(上下左右の4方向のうち、3方向以上に壁がある)
  function insideBuilding(x, y, need = 3) {
    if (!walls.length) return true;
    const n = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => walls.some((w) => {
      const x1 = w.x1 * K, y1 = w.y1 * K, x2 = w.x2 * K, y2 = w.y2 * K;
      return dx ? Math.min(y1, y2) <= y && Math.max(y1, y2) >= y && Math.max(y1, y2) - Math.min(y1, y2) > 1 && (mid(x1, x2) - x) * dx > 0 : Math.min(x1, x2) <= x && Math.max(x1, x2) >= x && Math.max(x1, x2) - Math.min(x1, x2) > 1 && (mid(y1, y2) - y) * dy > 0;
    }));
    return n.filter(Boolean).length >= need;
  }

  /** プロット図(CADの機器の図形): 角を落とした四角=天井カセット、短い口の付いた四角=全熱交換器・ファン、「VS300□」などの制気口。 */
  function plotCeiling() {
    const slant = (b) => [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].filter(([x, y]) => near2(b, x, y).length).length;
    const near2 = (b, x, y) => f.inside(boxOf(Math.min(x, b.cx), Math.min(y, b.cy), Math.max(x, b.cx), Math.max(y, b.cy))).filter((s) => !s.dir && s.len > 60 && s.len < 330 && Math.abs(Math.abs(s.x1 - s.x2) - Math.abs(s.y1 - s.y2)) < s.len * 0.2 && Math.abs(mid(s.x1, s.x2) - x) < b.w * 0.24 && Math.abs(mid(s.y1, s.y2) - y) < b.h * 0.24);
    const frames = [...big, ...looseRects(f)].sort((p, q) => q.w * q.h - p.w * p.h);
    // 全熱交換器(天井カセット形): 同じ中心の、向きのちがう2つの四角
    for (const b of frames) {
      if (b.w < 450 || b.h < 450 || Math.max(b.w, b.h) > 1700) continue;
      const q = frames.find((r) => Math.hypot(r.cx - b.cx, r.cy - b.cy) < 40 && ((r.w > b.w + 60 && r.h < b.h - 60) || (r.w < b.w - 60 && r.h > b.h + 60)) && Math.max(r.w, r.h) < 1700 && Math.min(r.w, r.h) > 420);
      if (!q || !free(b, true)) continue;
      const [body, face] = Math.max(b.w, b.h) >= Math.max(q.w, q.h) ? [b, q] : [q, b], wide = body.w >= body.h;
      put(body, { type: "heuC", rot: wide ? 0 : 90, w: Math.max(body.w, body.h), d: Math.min(body.w, body.h), panel: wide ? [face.w, face.h] : [face.h, face.w] }).box = boxOf(Math.min(b.x0, q.x0), Math.min(b.y0, q.y0), Math.max(b.x1, q.x1), Math.max(b.y1, q.y1));
    }
    for (const b of frames) {
      const L = Math.max(b.w, b.h), W = Math.min(b.w, b.h);
      if (L < 1050 && W > 700 && W / L > 0.95 && free(b, true) && slant(b) >= 3 && !diagonals(b)) put(b, { type: "ac4" });
    }
    // ダクトの口(先が細い、短い台形)。両側に2つずつなら全熱交換器、1つずつならストレートシロッコファン
    const mouths = [];
    for (const s of f.segs) {
      if (!s.dir || s.len < 80 || s.len > 420) continue;
      const h = s.dir === "h", [a, b] = (h ? s.x1 < s.x2 : s.y1 < s.y2) ? [[s.x1, s.y1], [s.x2, s.y2]] : [[s.x2, s.y2], [s.x1, s.y1]];
      const legs = ([x, y], k) => f.at(x, y, 9).filter((q) => q.s !== s && !q.s.dir && q.s.len > 35 && q.s.len < 150).map((q) => (q.end === 1 ? [q.s.x2 - x, q.s.y2 - y] : [q.s.x1 - x, q.s.y1 - y])).map(([u, v]) => (h ? [u * k, v] : [v * k, u])).filter(([out, up]) => out > -2 && out < 45 && Math.abs(up) > 30);
      const p = legs(a, -1)[0], q = legs(b, 1)[0];
      if (!p || !q || Math.abs(p[1] - q[1]) > 12) continue;
      const m = { x: mid(s.x1, s.x2), y: mid(s.y1, s.y2), h, up: -Math.sign(p[1]), base: Math.abs(p[1]) };
      if (!mouths.some((o) => o.h === h && o.up === m.up && Math.hypot(o.x - m.x, o.y - m.y) < 30)) mouths.push(m);
    }
    const pairs = [];
    for (const p of mouths) if (p.up > 0) for (const q of mouths) {
      if (q.up > 0 || q.h !== p.h) continue;
      const off = p.h ? Math.abs(p.x - q.x) : Math.abs(p.y - q.y), far = p.h ? p.y - q.y : p.x - q.x;
      if (off < 60 && far > 450 && far < 1900) pairs.push({ p, q, h: p.h, c: p.h ? mid(p.x, q.x) : mid(p.y, q.y), hi: (p.h ? p.y : p.x) - p.base, lo: (p.h ? q.y : q.x) + q.base });
    }
    const spent = new Set(), rectOf = (o, c0, c1) => (o.h ? boxOf(c0, o.lo, c1, o.hi) : boxOf(o.lo, c0, o.hi, c1));
    pairs.sort((a, b) => a.hi - a.lo - (b.hi - b.lo));
    for (const a of pairs) for (const b of pairs) {
      const gap = b.c - a.c;
      if (a.h !== b.h || gap < 250 || gap > 1000 || Math.abs(a.hi - b.hi) > 40 || Math.abs(a.lo - b.lo) > 40 || [a.p, a.q, b.p, b.q].some((m) => spent.has(m))) continue;
      const box = rectOf(a, a.c - 200, b.c + 200);
      if (!free(box, true)) continue;
      [a.p, a.q, b.p, b.q].forEach((m) => spent.add(m));
      put(box, { type: "heu", rot: a.h ? 90 : 0, w: a.hi - a.lo, d: gap + 400 });
    }
    for (const a of pairs) {
      if (spent.has(a.p) || spent.has(a.q)) continue;
      const box = rectOf(a, a.c - 190, a.c + 190);
      if (a.hi - a.lo > 1100 || out.some((o) => CEILING.has(o.type) && overlap(o.box, box) > 0)) continue;
      put(box, { type: "fan", rot: a.h ? 0 : -90, w: 380, d: a.hi - a.lo });
      spent.add(a.p).add(a.q);
    }
    // 制気口: 「VS300□」「GV600x200」「HS…」の文字の近くの四角
    for (const t of texts) {
      const m = t.s.match(/^(VHS|VS|HS|GVS|GV|KL|C2|E2|LD|BL)\s*-?\s*(\d{2,4})(?:\^?u?[□¨]|\s*[φx×X]\s*(\d{2,4})|$|\^)/);
      if (!m || (bounds && !within(bounds, t.cx, t.cy))) continue;
      const w = Number(m[2]), h = Number(m[3] ?? m[2]);
      if (w < 75 || w > 1500) continue;
      const gap = (b) => Math.hypot(Math.max(0, Math.abs(t.cx - b.cx) - (b.w + t.w) / 2), Math.max(0, Math.abs(t.cy - b.cy) - (b.h + t.h) / 2));
      const b = rects.filter((q) => ((Math.abs(q.w - w) < 25 && Math.abs(q.h - h) < 25) || (Math.abs(q.h - w) < 25 && Math.abs(q.w - h) < 25)) && gap(q) < 420).sort((p, q) => gap(p) - gap(q))[0];
      if (!b || out.some((o) => o.type === "grille" && Math.hypot(o.x - b.cx, o.y - b.cy) < 60)) continue;
      const box = rects.filter((q) => within(b, q.cx, q.cy, -Math.min(b.w, b.h) * 0.4) && q.w > b.w + 20 && q.h > b.h + 20 && q.w < b.w + 330 && q.h < b.h + 330).sort((p, q) => q.w - p.w)[0] ?? b;
      put(box, { type: "grille", way: /^(VHS|VS|C2|E2)$/.test(m[1]) ? "SA" : "RA", face: [b.w, b.h] });
    }
    // 点検口: 四角の中に、上を向いた三角
    for (const b of big) {
      const w = b.w, tri = [[b.x0, b.y0, b.cx, b.y1, b.x1, b.y0], [b.x0, b.y1, b.cx, b.y0, b.x1, b.y1], [b.x0, b.y0, b.x1, b.cy, b.x0, b.y1], [b.x1, b.y0, b.x0, b.cy, b.x1, b.y1]];
      if (w < 280 || w > 640 || Math.abs(b.h - w) > 20 || !free(b, true)) continue;
      if (texts.some((t) => within(b, t.cx, t.cy))) continue; // 「E」のあるものは、誘導灯
      if (tri.some((q) => link(q[0], q[1], q[2], q[3]) && link(q[4], q[5], q[2], q[3]))) put(b, { type: "hatch" });
    }
  }

  // 細かく描いた室内機(四角がきれいに閉じていないもの): 機器のレイヤの線のかたまりに、冷媒・ドレンの管が触れている
  for (const g of clusters(f.segs.filter((s) => /機器|室内機|空調機|エアコン/.test(layerName(s.layer)) && !/室外機/.test(layerName(s.layer)) && s.len < 2000), 15)) {
    const L = Math.max(g.w, g.h), W = Math.min(g.w, g.h);
    if (L < 600 || L > 1900 || W < 180 || W > 950 || !free(g, true) || !touch(g, 120, (s) => isRef(s) || s.key === "drain").length || !insideBuilding(g.cx, g.cy)) continue;
    const wide = g.w >= g.h, [hi, lo] = wallSides(g, wide);
    put(g, { type: W < 330 ? "acW" : "acH", rot: wide ? (hi < lo ? 180 : 0) : hi < lo ? 90 : -90, w: L, d: W });
  }

  if (plot === "ceiling") return finish();

  // ---- 屋外の機器 ----
  const packs = [];
  const outdoor = f.segs.filter((s) => /室外機/.test(layerName(s.layer)) && s.len < 1300);
  for (const g of clusters(outdoor, 25)) packs.push(g);
  for (const l of loops) if (l.fill > 0.93 && Math.max(l.w, l.h) > 550 && Math.max(l.w, l.h) < 1250 && Math.min(l.w, l.h) > 230 && Math.min(l.w, l.h) < 560 && Math.max(l.w, l.h) / Math.min(l.w, l.h) > 1.5 && touch(l, 700, isRef).length && !insideBuilding(l.cx, l.cy)) packs.push(l);
  for (const b0 of packs) {
    const L = Math.max(b0.w, b0.h), W = Math.min(b0.w, b0.h);
    if (L < 550 || L > 1500 || W < 230 || W > 700) continue;
    const body = loops.filter((l) => l.fill > 0.9 && within(b0, l.cx, l.cy) && l.w > b0.w * 0.7 && l.h > b0.h * 0.5).sort((p, q) => q.w * q.h - p.w * p.h)[0] ?? b0;
    if (!free(body)) continue;
    const wide = body.w >= body.h, [hi, lo] = wallSides(body, wide);
    // 後ろは、建物の壁に近いほう
    const back = hi === lo ? 0 : hi < lo ? 1 : -1;
    put(body, { type: "outdoor", rot: wide ? (back > 0 ? 180 : 0) : back > 0 ? 90 : -90, w: Math.max(body.w, body.h), d: Math.min(body.w, body.h) });
  }

  if (plot) plotFloor();
  /** プロット図の、床・壁の機器: バルコニーに並ぶ室外機、「16号」の給湯器、「ドラフトチャンバー」と書いた四角。 */
  function plotFloor() {
    const turned = { segs: f.segs.map((s) => ({ ...s, x1: s.y1, y1: s.x1, x2: s.y2, y2: s.x2, dir: s.dir === "h" ? "v" : s.dir === "v" ? "h" : "" })) };
    const packs = [...looseRects(f, 700, 1150, 270, 430), ...looseRects(turned, 700, 1150, 270, 430).map((b) => boxOf(b.y0, b.x0, b.y1, b.x1))].sort((p, q) => q.w * q.h - p.w * p.h);
    for (const b of packs) {
      if (insideBuilding(b.cx, b.cy, 4) /* バルコニーは、左右に仕切りの壁があるので、4方向とも壁のときだけ、屋内 */ || !free(b) || f.inside(b, 60).length < 12) continue;
      const wide = b.w >= b.h, [hi, lo] = wallSides(b, wide);
      if (Math.min(hi, lo) > 2500) continue;
      put(b, { type: "outdoor", rot: wide ? (hi < lo ? 180 : 0) : hi < lo ? 90 : -90, w: Math.max(b.w, b.h), d: Math.min(b.w, b.h) });
    }
    for (const t of texts) {
      if (/^\d{2}号$/.test(t.s)) {
        const g = clusters(f.inside(boxOf(t.cx - 900, t.cy - 900, t.cx + 900, t.cy + 900)).filter((s) => s.len < 520 && s.dir), 14).filter((q) => Math.max(q.w, q.h) > 330 && Math.max(q.w, q.h) < 640 && Math.min(q.w, q.h) > 120 && Math.min(q.w, q.h) < 340).sort((p, q) => Math.hypot(p.cx - t.cx, p.cy - t.cy) - Math.hypot(q.cx - t.cx, q.cy - t.cy))[0];
        if (!g || !free(g)) continue;
        const wide = g.w >= g.h, [hi, lo] = wallSides(g, wide);
        put(g, { type: "gheater", rot: wide ? (hi < lo ? 180 : 0) : hi < lo ? 90 : -90, w: Math.max(g.w, g.h), d: Math.min(g.w, g.h), tag: t.s, info: { cls: "gheater", name: t.s } });
      } else if (/^(ドラフト|ヒュームフード)/.test(t.s)) {
        const b = big.filter((q) => within(q, t.cx, t.cy) && Math.max(q.w, q.h) >= 800 && Math.max(q.w, q.h) <= 2700 && Math.min(q.w, q.h) >= 500 && Math.min(q.w, q.h) <= 1300).at(-1);
        if (!b || !free(b)) continue;
        const v = wallSides(b, true), u = wallSides(b, false), side = v.concat(u).indexOf(Math.min(...v, ...u)), face = [[0, -1], [0, 1], [-1, 0], [1, 0]][side] ?? [0, 1];
        put(b, { type: "hood", rot: angleOf(...face), w: face[0] ? b.h : b.w, d: face[0] ? b.w : b.h, desk: texts.some((q) => /卓上/.test(q.s) && within(b, q.cx, q.cy)) });
      }
    }
  }

  // ---- 給湯器・実験台など(四角の中に丸) ----
  const rounds = [...f.circles, ...loops.filter((l) => Math.abs(l.w - l.h) < 8 && l.fill > 0.72 && l.fill < 0.82).map((l) => ({ x: l.cx, y: l.cy, r: l.w / 2, layer: l.layer }))];
  const tags = readTags(texts, f.circles);
  for (const b of big) {
    const L = Math.max(b.w, b.h), W = Math.min(b.w, b.h);
    if (L > 3200 || W < 120 || !free(b)) continue;
    const inn = rounds.filter((c) => c.r >= 15 && c.r <= 90 && within(b, c.x, c.y, -c.r * 0.5));
    if (L >= 300 && L <= 760 && W >= 130 && W <= 420 && L / W > 1.2 && inn.length >= 2 && inn.every((c) => c.r > 30) && tags.some((t) => classOfPrefix(t.prefix) === "gheater" && Math.abs((b.w > b.h ? t.x - b.cx : t.y - b.cy)) < 900 && Math.hypot(t.x - b.cx, t.y - b.cy) < 9000)) {
      const wide = b.w >= b.h, [hi, lo] = wallSides(b, wide);
      put(b, { type: "gheater", rot: wide ? (hi < lo ? 180 : 0) : hi < lo ? 90 : -90, w: L, d: W });
      continue;
    }
    // ドラフトチャンバー・ラミナーテーブル: 中に、排気ダクトの端がある
    if (L >= 600 && L <= 3000 && W >= 450 && W <= 1250) {
      const ex = nodes.filter((q) => q.end && /^D?EA$/.test(q.sys.sym ?? "") && within(b, q.x, q.y, -20));
      if (ex.length && !innerOf(b).some((r) => r.w > b.w * 0.6)) {
        const tag = tags.filter((t) => ["hood", "bench"].includes(table.get(t.key)?.cls ?? classOfPrefix(t.prefix))).sort((p, q) => Math.hypot(p.x - b.cx, p.y - b.cy) - Math.hypot(q.x - b.cx, q.y - b.cy))[0];
        const v = wallSides(b, true), u = wallSides(b, false), m = Math.min(...v, ...u), side = v.concat(u).indexOf(m); // [上, 下, 右, 左]
        const face = [[0, -1], [0, 1], [-1, 0], [1, 0]][side] ?? [0, 1];
        put(b, { type: "hood", rot: angleOf(...face), w: face[0] ? b.h : b.w, d: face[0] ? b.w : b.h, near: tag });
        continue;
      }
    }
    // 流し台: 四角の天板の中に、排水の丸と、水槽の線
    if (L >= 420 && L <= 3000 && W >= 380 && W <= 900) {
      const drains = inn.filter((c) => c.r >= 20 && c.r <= 65), seg = f.inside(b, -4);
      const bowls = [];
      for (const c of drains) {
        const own = seg.filter((s) => s.len < Math.max(W, 700) && s.len > 3 && Math.abs(mid(s.x1, s.x2) - c.x) < 460 && Math.abs(mid(s.y1, s.y2) - c.y) < 460 && Math.hypot(mid(s.x1, s.x2) - c.x, mid(s.y1, s.y2) - c.y) > c.r * 1.3);
        const curved = own.filter((s) => s.len < 60).length;
        if (own.length < 8 || curved < 6) continue;
        const X = own.flatMap((s) => [s.x1, s.x2]), Y = own.flatMap((s) => [s.y1, s.y2]), q = boxOf(Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y));
        if (q.w < 220 || q.h < 220 || q.w > 900 || q.h > 900 || bowls.some((p) => overlap(p, q) > 0)) continue;
        bowls.push(Object.assign(q, { drain: c }));
      }
      // 排水の丸がない流し: 壁に付いた天板の中に、水槽の四角
      if (!bowls.length && Math.min(...wallSides(b, true).map((v) => v - b.h / 2), ...wallSides(b, false).map((v) => v - b.w / 2)) < 250 && free(b, true) && insideBuilding(b.cx, b.cy)) {
        const inn2 = innerOf(b).filter((r) => Math.min(r.w, r.h) > 250 && Math.max(r.w, r.h) < 950 && Math.min(r.w, r.h) > W * 0.45 && Math.min(r.w, r.h) < W * 0.92 && !diagonals(r));
        for (const r of inn2) if (!bowls.some((p) => overlap(p, r) > 0)) bowls.push(Object.assign(boxOf(r.x0, r.y0, r.x1, r.y1), { drain: { x: r.cx, y: r.cy } }));
        if (diagonals(b)) bowls.length = 0;
      }
      if (bowls.length && bowls.length <= 3) {
        // 後ろは、壁に近いほうの、長い辺
        const v = wallSides(b, true), u = wallSides(b, false), wide = b.w > b.h * 1.15 ? true : b.h > b.w * 1.15 ? false : null;
        const cand = [[v[0], 0, -1], [v[1], 0, 1], [u[0], -1, 0], [u[1], 1, 0]].filter((q) => wide === null || (q[1] ? !wide : wide)).sort((p, q) => p[0] - q[0])[0];
        const face = [cand[1], cand[2]], flip = face[0] ? b.h : b.w;
        const local = (x, y) => { const r = (angleOf(...face) * Math.PI) / 180, dx = x - b.cx, dy = y - b.cy; return [dx * Math.cos(r) + dy * Math.sin(r), -dx * Math.sin(r) + dy * Math.cos(r)]; };
        put(b, { type: "sink", rot: angleOf(...face), w: flip, d: face[0] ? b.w : b.h, bowls: bowls.map((q) => {
          const [s, d] = local(q.cx, q.cy), [ds, dd] = local(q.drain.x, q.drain.y);
          return [s, d, face[0] ? q.h : q.w, face[0] ? q.w : q.h, ds, dd].map(Math.round);
        }) });
      }
    }
  }

  for (const o of out) if (o.type === "sink") Object.assign(o, sinkKind(o));

  // ---- 便器・洗面器 ----
  const shapes = loops.map((l) => ({ l, fix: fixtureOf(l, f) })).filter((q) => q.fix).sort((p, q) => q.l.w * q.l.h - p.l.w * p.l.h);
  for (const { l, fix } of shapes) {
    if (!free(l) || !insideBuilding(l.cx, l.cy)) continue;
    if (fix.type === "toilet" && fix.bowl) {
      // 便座だけの形: タンク・壁のあるほうが、後ろ
      const s = wallSides(l, Boolean(fix.axis)), back = s[0] < s[1] ? 1 : -1;
      const tank = rects.find((r) => (fix.axis ? Math.abs(r.cx - l.cx) < 40 && Math.abs(r.cy - l.cy) < 520 : Math.abs(r.cy - l.cy) < 40 && Math.abs(r.cx - l.cx) < 520) && Math.max(r.w, r.h) < 620 && Math.min(r.w, r.h) > 100 && Math.min(r.w, r.h) < 320 && !within(l, r.cx, r.cy, -60));
      const dir = tank ? Math.sign(fix.axis ? tank.cy - l.cy : tank.cx - l.cx) : back, face = fix.axis ? [0, -dir] : [-dir, 0];
      if (!tank && Math.min(...s) > 700) continue; // 壁にもタンクにも付いていない丸
      put(l, { type: "toilet", rot: angleOf(...face), w: fix.w, d: fix.d, tank: Boolean(tank) });
      continue;
    }
    // プロット図のいすは、小便器に似た形: 便器は、後ろが壁に付いている物だけ
    if (plot && (fix.type === "urinal" || fix.type === "toilet") && Math.min(...wallSides(l, true).map((v) => v - l.h / 2), ...wallSides(l, false).map((v) => v - l.w / 2)) > 200) continue;
    put(l, fix);
  }
  // 洗面化粧台(線が切れ切れの記号): 壁から出る、同じ長さの2本の線の間に、鉢の曲線
  const sticks = f.segs.filter((s) => s.dir && s.len > 330 && s.len < 640);
  for (const a of sticks) for (const c of sticks) {
    if (a.dir !== c.dir || a.layer !== c.layer) continue;
    const v = a.dir === "v", gap = v ? c.x1 - a.x1 : c.y1 - a.y1;
    if (gap < 430 || gap > 1250 || Math.abs(a.len - c.len) > 40) continue;
    const b = boxOf(Math.min(a.x1, a.x2, c.x1, c.x2), Math.min(a.y1, a.y2, c.y1, c.y2), Math.max(a.x1, a.x2, c.x1, c.x2), Math.max(a.y1, a.y2, c.y1, c.y2));
    if (Math.abs((v ? b.h : b.w) - a.len) > 40 || !free(b)) continue;
    const seg = f.inside(b, -4), curve = seg.filter((s) => s.len < 60 && !s.dir).length;
    if (curve < 8 || seg.length > 200 || !insideBuilding(b.cx, b.cy) || onPipe(a) || onPipe(c)) continue;
    const s = wallSides(b, v), far = Math.min(...s) - (v ? b.h : b.w) / 2;
    if (far > 260) continue;
    const back = s[0] < s[1] ? 1 : -1, face = v ? [0, -back] : [-back, 0];
    put(b, { type: "vanity", rot: angleOf(...face), w: v ? b.w : b.h, d: v ? b.h : b.w });
  }

  /** 実験用流し(開いた脚の、ステンレスの流し)か、台所の流し台か。①器具の記号と器具表 ②近くの文字 ③部屋の名前、の順に決める。 */
  function sinkKind(o) {
    const d = (t) => Math.hypot(t.x - o.x, t.y - o.y), tag = tags.filter((t) => t.box && d(t) < 1800 && table.has(t.key)).sort((p, q) => d(p) - d(q))[0], name = tag ? table.get(tag.key).name : "";
    if (/流し/.test(name)) return { type: /実験/.test(name) ? "labsink" : "sink", sure: true, tag: tag.key };
    const gap = (t) => Math.hypot(Math.max(0, Math.abs(t.cx - o.x) - t.w / 2), Math.max(0, Math.abs(t.cy - o.y) - t.h / 2));
    const word = texts.filter((t) => /流し|キッチン/.test(t.s) && gap(t) < 1500).sort((p, q) => gap(p) - gap(q))[0];
    if (word) return { type: /実験/.test(word.s) ? "labsink" : "sink", sure: true };
    // 間に壁のない、いちばん近い部屋の名前
    const cut = (t) => walls.some((w) => cross(o.x, o.y, t.cx, t.cy, w.x1 * K, w.y1 * K, w.x2 * K, w.y2 * K));
    const room = texts.filter((t) => t.s.length < 16 && /(室|局|所|場|ホール|ラボ|lab)(\d{0,2}([\d-]{3,8})?|\(.*\))?$/i.test(t.s) && gap(t) < 9000).sort((p, q) => gap(p) - gap(q)).find((t) => !cut(t));
    return { type: room && /実験|研究室|飼育|検査|培養|測定|分析|解剖|洗浄|準備|lab|ラボ/i.test(room.s) ? "labsink" : "sink" };
  }
  function cross(ax, ay, bx, by, cx, cy, dx, dy) {
    const s = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
    return s(ax, ay, bx, by, cx, cy) * s(ax, ay, bx, by, dx, dy) < 0 && s(cx, cy, dx, dy, ax, ay) * s(cx, cy, dx, dy, bx, by) < 0;
  }

  /** 読み取った管・ダクトの線か。 */
  function onPipe(s) {
    const x = mid(s.x1, s.x2), y = mid(s.y1, s.y2);
    return nets.some((n) => n.edges.some(([i, j]) => {
      const [ax, ay] = n.nodes[i].map((v) => v * K), [bx, by] = n.nodes[j].map((v) => v * K), l = Math.hypot(bx - ax, by - ay) || 1, t = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l;
      return t > -20 && t < l + 20 && Math.abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) / l < 20;
    }));
  }
  // 屋内消火栓箱: 壁の中の四角に、対角線1本と、片側の塗り(平行な線)
  for (const b of big) {
    const L = Math.max(b.w, b.h), W = Math.min(b.w, b.h);
    if (L < 400 || L > 1300 || W < 100 || W > 400 || L / W < 1.8 || !free(b)) continue;
    if (diagonals(b) !== 1) continue;
    const tag = texts.find((t) => /^H-?\d+$/.test(t.s) && Math.hypot(t.cx - b.cx, t.cy - b.cy) < 1800);
    const fill = f.inside(b, 3).filter((s) => s.dir === (b.w >= b.h ? "h" : "v")).length;
    if (!tag && fill < 8) continue;
    const wide = b.w >= b.h, [hi, lo] = tag ? (wide ? [tag.cy > b.cy ? 1 : 0, tag.cy > b.cy ? 0 : 1] : [tag.cx > b.cx ? 1 : 0, tag.cx > b.cx ? 0 : 1]) : wallSides(b, wide);
    put(b, { type: "hydrant", rot: wide ? (hi > lo ? 0 : 180) : hi > lo ? -90 : 90, w: L, d: W, tag: tag?.s });
  }

  // ---- 記号(ACP-101 など)と、機器表の内容を結びつける ----
  const want = { ac4: "ac", ac1: "ac", acH: "ac", acW: "ac", outdoor: "ac", heu: "heu", heuC: "heu", fan: "fan", cfan: "fan", gheater: "gheater", hood: "hood" };
  const pairs = [];
  tags.forEach((t) => {
    const cls = table.get(t.key)?.cls ?? classOfPrefix(t.prefix);
    if (!cls) return;
    for (const o of out) {
      const w = want[o.type];
      if (!w || (w !== cls && !(w === "hood" && cls === "bench"))) continue;
      const dx = Math.abs(o.x - t.x), dy = Math.abs(o.y - t.y);
      if (Math.min(dx, dy) > 3000 || Math.max(dx, dy) > 16000) continue;
      pairs.push({ t, o, cost: Math.min(dx, dy) * 6 + Math.max(dx, dy), group: o.type === "outdoor" ? 1 : 0 });
    }
  });
  pairs.sort((p, q) => p.cost - q.cost);
  const got = new Set();
  for (const { t, o, group } of pairs) {
    const k = `${tags.indexOf(t)}|${group}`;
    if (o.key || got.has(k)) continue;
    got.add(k);
    o.key = t.key;
    if (table.has(t.key)) o.info = table.get(t.key);
    // 機器表に書いてある形式を、形の見た目より優先する
    const form = o.info?.form ?? "";
    if (o.type.startsWith("ac")) o.type = /カセット/.test(form) ? (o.info.way && o.info.way < 4 ? "ac1" : o.w / o.d < 1.15 ? "ac4" : o.type) : /^ac[14]$/.test(o.type) ? o.type : /天吊/.test(form) ? "acH" : /壁掛/.test(form) ? "acW" : /床置/.test(form) ? "acF" : /天井埋込/.test(form) ? "acD" : o.type;
  }
  for (const o of out) if (o.type === "hood" && !o.key && o.near) Object.assign(o, { key: o.near.key, info: table.get(o.near.key) });
  // 図の外の、説明の絵(要領図など): 記号の付いた機器ばかりの図面で、記号もダクトも付いていないもの
  for (const kind of ["heu", "fan"]) {
    const all = out.filter((o) => (want[o.type] ?? "") === kind), none = all.filter((o) => !o.key);
    if (none.length < all.length * 0.4) for (const o of none) out.splice(out.indexOf(o), 1);
  }
  return finish();
  function finish() {
    const list = bounds ? out.filter((o) => within(bounds, o.x, o.y)) : out;
    return list.map(({ near: _n, ...o }) => o);
  }
}

/** 外壁へ出たダクトの端(外気・排気)に付く、ベントキャップ。ダクトの端は、外壁の面まで延ばす。 */
export function ductEnds(nets, walls, equips, scale) {
  const out = [], K = scale, W = walls.map((w) => ({ x1: w.x1 * K, y1: w.y1 * K, x2: w.x2 * K, y2: w.y2 * K, t: w.thick }));
  /** 点から、向き(縦横だけ)へ進むとき、far までにある壁。いちばん近いもの。 */
  const hit = (x, y, dx, dy, from, far) => {
    let best = null;
    for (const w of W) {
      const flat = Math.abs(w.y1 - w.y2) < Math.abs(w.x1 - w.x2);
      if (flat !== Math.abs(dy) > 0.5) continue;
      const a = flat ? Math.min(w.x1, w.x2) : Math.min(w.y1, w.y2), b = flat ? Math.max(w.x1, w.x2) : Math.max(w.y1, w.y2), c = flat ? x : y;
      if (c < a - 50 || c > b + 50) continue;
      const v = flat ? (w.y1 - y) * dy : (w.x1 - x) * dx;
      if (v >= from && v <= far && (!best || v < best.v)) best = { v, w };
    }
    return best;
  };
  for (const n of nets) {
    if (!/^D?(OA|EA)$/.test(n.system.sym ?? "")) continue;
    const deg = new Map();
    for (const [a, b] of n.edges) for (const i of [a, b]) deg.set(i, (deg.get(i) ?? 0) + 1);
    for (const [a, b, dia] of n.edges) for (const [i, j] of [[a, b], [b, a]]) {
      if (deg.get(i) !== 1) continue;
      const [x, y] = n.nodes[i].map((v) => v * K), [px, py] = n.nodes[j].map((v) => v * K), L = Math.hypot(x - px, y - py);
      if (L < 100 || equips.some((e) => Math.hypot(Math.max(0, Math.abs(e.x - x) - e.w / 2), Math.max(0, Math.abs(e.y - y) - e.w / 2)) < 60)) continue;
      const dx = (x - px) / L, dy = (y - py) / L;
      if (Math.min(Math.abs(dx), Math.abs(dy)) > 0.05) continue;
      const ux = Math.round(dx), uy = Math.round(dy), wall = hit(x, y, ux, uy, -700, 500);
      if (!wall || hit(x, y, ux, uy, wall.v + wall.w.t / 2 + 50, 40000)) continue; // その先に、もう壁がない = 外壁
      const face = wall.v + wall.w.t / 2, at = [x + ux * face, y + uy * face];
      n.nodes[i] = at.map((v) => Math.round((v / K) * 1000) / 1000);
      out.push({ type: "ventcap", x: at[0], y: at[1], rot: angleOf(ux, uy), w: dia + 60, d: Math.round(dia * 0.7), dia });
    }
  }
  return out;
}

/** 近い線どうしを、ひとまとまりにして、囲む四角を返す。 */
function clusters(segs, gap) {
  const root = segs.map((_, i) => i), find = (i) => (root[i] === i ? i : (root[i] = find(root[i]))), grid = new Map(), cell = 200;
  const b = segs.map((s) => [Math.min(s.x1, s.x2) - gap, Math.min(s.y1, s.y2) - gap, Math.max(s.x1, s.x2) + gap, Math.max(s.y1, s.y2) + gap]);
  b.forEach((p, i) => {
    for (let x = Math.floor(p[0] / cell); x <= Math.floor(p[2] / cell); x++) for (let y = Math.floor(p[1] / cell); y <= Math.floor(p[3] / cell); y++) {
      const k = `${x},${y}`, l = grid.get(k);
      if (!l) grid.set(k, [i]);
      else {
        for (const j of l) if (b[j][0] < p[2] && b[j][2] > p[0] && b[j][1] < p[3] && b[j][3] > p[1]) root[find(i)] = find(j);
        l.push(i);
      }
    }
  });
  const m = new Map();
  b.forEach((p, i) => {
    const r = find(i), q = m.get(r);
    if (!q) m.set(r, [...p]);
    else for (const k of [0, 1]) {
      q[k] = Math.min(q[k], p[k]);
      q[k + 2] = Math.max(q[k + 2], p[k + 2]);
    }
  });
  return [...m.values()].map((q) => boxOf(q[0] + gap, q[1] + gap, q[2] - gap, q[3] - gap));
}
