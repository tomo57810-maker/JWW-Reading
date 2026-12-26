// 平面図から、壁・開口(扉・窓)・柱を読み取り、3Dの壁の形(箱)にする。
// 壁の描かれ方: 仕上げ線・下地線・躯体線が、何重にも平行に並び、扉や窓の所で切れている。
// 手順: ①壁が描かれているレイヤを選ぶ(名前と、線の並び方の両方で) ②平行に並ぶ線を1つの束にまとめ、いちばん外側の面で箱にする
//       ③同じ列に並ぶ箱の間のすき間を、扉・窓の開口にする ④×印の四角を柱にする ⑤ばらばらの短い箱(家具など)を除く
// 長さは、すべて実寸(mm)で扱う。戻り値の座標は、用紙mm。

import { findArcs, findDoors } from "./door-arcs.js";

const WALL_NAME = /lgs|壁|wall|scfn|躯体|(^|[^a-z])rc([^a-z]|$)|仕上|間仕切|パーティション|partition|alc|ブロック|(^|[^a-z])cb([^a-z]|$)/i;
const NOT_WALL_NAME = /hatch|hatc|ハッチ|ﾊｯﾁ|寸法|dim|芯|cent|文字|text|name|note|title|titl|図枠|枠|waku|記号|シンボル|symbol|schc|補助|hojo|目地|見え|visi|viup|viul|階段|stai|手摺|手すり|家具|furn|天井|cerh|void|elv|昇降|矢印|yaji|給水|給湯|排水|通気|ガス|汚水|雨水|冷媒|ダクト|duct|配管|機器|器具|衛生|w\.?p\.?t|柱/i;
const WINDOW_NAME = /wind|窓|サッシ|sash|aw\b/i;
const DOOR_NAME = /(^|[^a-z])dw|door|扉|建具|ドア/i;
const COLUMN_NAME = /柱|column|(^|[^a-z])col([^a-z]|$)/i;

const DEFAULTS = {
  minThick: 50, // 壁とみなす厚みの下限
  maxThick: 420, // 上限(躯体+断熱+下地)
  maxGapInWall: 270, // 1枚の壁の中で、となり合う線の間隔の上限
  minLen: 90, // 残す壁の長さの下限
  maxOpening: 3200, // 開口とみなす、すき間の上限
  minNetwork: 1800, // つながった壁の合計が、これより短いかたまりは、壁としない(家具・記号)
};

const MIN_RUN = 950; // これより短い線ばかりのレイヤは、機器・記号・ハッチ
const MAX_RUN = 13000; // 壁の線1本の、ふつうの長さの上限

/** 実線か(壁の面は実線。一点鎖線・点線・補助線は、通り芯・隠れ線など)。 */
const isSolidLine = (t) => !t || t === "CONTINUOUS" || t === "BYLAYER";

/** 調べる線を集め、実寸mmにする。 */
function collectLines(entities, { scale, bounds, isVisible, anyLineType = false }) {
  const out = [];
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || e.type !== "LINE" || !isVisible(e) || !(anyLineType || isSolidLine(e.line_type))) continue;
    if (bounds && (Math.max(e.x1, e.x2) < bounds.x0 || Math.min(e.x1, e.x2) > bounds.x1 || Math.max(e.y1, e.y2) < bounds.y0 || Math.min(e.y1, e.y2) > bounds.y1)) continue;
    const x1 = e.x1 * scale, y1 = e.y1 * scale, x2 = e.x2 * scale, y2 = e.y2 * scale;
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 15) continue;
    let a = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    if (a < 0) a += 180;
    if (a >= 179.95) a -= 180;
    out.push({ i, layer: e.layer ?? "", x1, y1, x2, y2, len, a });
  }
  return out;
}

const angDiff = (a, b) => {
  const d = Math.abs(a - b) % 180;
  return Math.min(d, 180 - d);
};

/** 図面の中の、主な向き(度)を見つける。長い線が、その向きに十分あるものだけ。 */
function mainDirections(lines) {
  const bin = new Map();
  let total = 0;
  for (const l of lines) {
    if (l.len < 300) continue;
    const k = Math.round(l.a * 5) % 900; // 0.2度きざみ
    const o = bin.get(k) ?? { len: 0, sum: 0 };
    o.len += l.len;
    o.sum += (l.a > 179.9 ? l.a - 180 : l.a) * l.len;
    bin.set(k, o);
    total += l.len;
  }
  const dirs = [];
  for (const [, o] of [...bin].sort((p, q) => q[1].len - p[1].len)) {
    if (dirs.length >= 10 || o.len < Math.max(3000, Math.min(6000, total * 0.004))) break;
    const a = o.sum / o.len;
    if (dirs.every((d) => angDiff(d, a) > 0.6)) dirs.push(a);
  }
  return dirs.map((a) => (Math.abs(a) < 0.05 ? 0 : Math.abs(a - 90) < 0.05 ? 90 : a));
}

/** 向きごとの座標(s: 線に沿った位置、d: 線に直角な位置)に直す。 */
function toFrame(lines, deg) {
  const t = (deg * Math.PI) / 180, c = Math.cos(t), n = Math.sin(t);
  const segs = [];
  for (const l of lines) {
    if (angDiff(l.a, deg) > 0.5) continue;
    const s1 = l.x1 * c + l.y1 * n, s2 = l.x2 * c + l.y2 * n;
    const d = (-(l.x1 + l.x2) * n + (l.y1 + l.y2) * c) / 2;
    segs.push({ d, a: Math.min(s1, s2), b: Math.max(s1, s2), l });
  }
  return { deg, c, n, segs };
}

/** 同じ直線の上で、つながっている・重なっている線を、1本にする。 */
function mergeCollinear(segs, join = 8) {
  const S = [...segs].sort((p, q) => p.d - q.d || p.a - q.a);
  const out = [];
  let i = 0;
  while (i < S.length) {
    let j = i + 1;
    while (j < S.length && S[j].d - S[i].d <= 1.5) j++;
    const row = S.slice(i, j).sort((p, q) => p.a - q.a);
    let cur = { d: row[0].d, a: row[0].a, b: row[0].b };
    for (let k = 1; k < row.length; k++) {
      if (row[k].a <= cur.b + join) cur.b = Math.max(cur.b, row[k].b);
      else {
        out.push(cur);
        cur = { d: row[k].d, a: row[k].a, b: row[k].b };
      }
    }
    out.push(cur);
    i = j;
  }
  return out;
}

/**
 * レイヤごとに、壁が描かれていそうかの点数をつける。
 * paired: 壁の厚みだけ離れた平行線がある割合、repeat: 同じ間隔で何本も並ぶ割合(階段・ハッチ・タイル)
 */
export function scoreLayers(entities, { scale = 100, bounds = null, isVisible = () => true, names = new Map() } = {}) {
  const lines = collectLines(entities, { scale, bounds, isVisible });
  const byLayer = new Map();
  for (const l of lines) {
    if (!byLayer.has(l.layer)) byLayer.set(l.layer, []);
    byLayer.get(l.layer).push(l);
  }
  const dirs = mainDirections(lines);
  const out = [];
  for (const [layer, ls] of byLayer) {
    const all = ls.reduce((n, l) => n + l.len, 0);
    let long = 0, paired = 0, repeat = 0, sq = 0;
    for (const deg of dirs) {
      const S = mergeCollinear(toFrame(ls, deg).segs).filter((q) => q.b - q.a >= 200);
      for (let i = 0; i < S.length; i++) {
        const A = S[i], len = A.b - A.a;
        long += len;
        sq += len * len;
        const gaps = [[], []];
        for (const dir of [1, -1]) {
          for (let j = i + dir; j >= 0 && j < S.length; j += dir) {
            const t = Math.abs(S[j].d - A.d);
            if (t > 1300) break;
            const ov = Math.min(A.b, S[j].b) - Math.max(A.a, S[j].a);
            if (ov > 0.5 * Math.min(len, S[j].b - S[j].a) && ov > 120) gaps[dir > 0 ? 0 : 1].push(t);
          }
        }
        if (gaps.some((g) => g.some((t) => t >= 50 && t <= 350))) paired += len;
        // 同じ間隔(60mm以上)で4本以上、続けて並ぶ
        const seq = [...gaps[1].map((t) => -t).reverse(), 0, ...gaps[0]];
        let run = 1, best = 1;
        for (let k = 2; k < seq.length; k++) {
          const g1 = seq[k] - seq[k - 1], g0 = seq[k - 1] - seq[k - 2];
          run = g1 > 40 && Math.abs(g1 - g0) < 3 ? run + 1 : 1;
          best = Math.max(best, run);
        }
        if (best >= 4) repeat += len;
      }
    }
    out.push({
      layer, name: names.get(layer) ?? layer, count: ls.length, len: all, long, paired: long > 0 ? paired / long : 0, repeat: long > 0 ? repeat / long : 0, straight: all > 0 ? long / all : 0,
      run: long > 0 ? sq / long : 0, // 1本の線の、ふつうの長さ(長さで重みをつけた平均)。壁は扉や角で切れるので短い。見えがかり・軒先は長い
      fill: 0,
    });
  }
  // 窓: ほかのレイヤの壁の「切れ目」を、同じ列で埋めている箱の割合
  const cand = out.filter((s) => s.paired >= 0.85 && s.repeat < 0.3 && s.long >= 8000 && s.run < MAX_RUN);
  if (cand.length > 1) {
    const opt = { ...DEFAULTS, mixed: false };
    const total = new Map(), filled = new Map();
    for (const deg of dirs) {
      const all = cand.flatMap((s) => boxesInFrame(toFrame(byLayer.get(s.layer), deg), opt).map((q) => ({ ...q, layer: s.layer }))).sort((p, q) => p.d0 - q.d0);
      for (let i = 0; i < all.length; i++) {
        const q = all[i], len = q.b - q.a;
        total.set(q.layer, (total.get(q.layer) ?? 0) + len);
        let left = false, right = false, cover = 0;
        for (const dir of [1, -1]) {
          for (let j = i + dir; j >= 0 && j < all.length && Math.abs(all[j].d0 - q.d0) < 450; j += dir) {
            const p = all[j];
            if (p.layer === q.layer || Math.min(p.d1, q.d1) - Math.max(p.d0, q.d0) < 0.4 * Math.min(p.d1 - p.d0, q.d1 - q.d0)) continue;
            cover = Math.max(cover, Math.min(p.b, q.b) - Math.max(p.a, q.a));
            if (Math.abs(p.b - q.a) < 120) left = true;
            if (Math.abs(p.a - q.b) < 120) right = true;
          }
        }
        if (left && right && cover < 0.3 * len) filled.set(q.layer, (filled.get(q.layer) ?? 0) + len);
      }
    }
    for (const s of cand) s.fill = (filled.get(s.layer) ?? 0) / (total.get(s.layer) || 1);
  }
  return out;
}

/** 壁のレイヤ・窓のレイヤ・扉のレイヤを選ぶ。 */
export function pickLayers(scores) {
  const usable = scores.filter((s) => s.long >= 8000);
  // 同じ図面の中で、名前が頼りになるか: 名前が壁らしいレイヤに、実際に壁の線が入っている
  const named = usable.filter((s) => WALL_NAME.test(s.name) && !NOT_WALL_NAME.test(s.name) && s.paired >= 0.45 && s.repeat < 0.35);
  const shapeOk = (s) => s.paired >= 0.88 && s.repeat < 0.3 && s.straight > 0.5 && s.run < MAX_RUN && s.run > MIN_RUN && s.fill < 0.4;
  const most = Math.max(0, ...usable.filter(shapeOk).map((s) => s.long));
  const namedOk = named.some((s) => s.paired >= 0.85 && s.long >= Math.max(20000, most * 0.4));
  const byShape = usable.filter((s) => shapeOk(s) && !(namedOk && NOT_WALL_NAME.test(s.name)) && !(namedOk && (WINDOW_NAME.test(s.name) || DOOR_NAME.test(s.name))));
  let walls = namedOk ? named : byShape;
  let mixed = false;
  if (walls.length === 0) {
    // 1つのレイヤに、壁も家具も入っている図面: いちばん線の多いレイヤから拾う
    const cand = usable.filter((s) => s.paired >= 0.3 && s.repeat < 0.6 && !NOT_WALL_NAME.test(s.name)).sort((p, q) => q.long * q.paired - p.long * p.paired);
    walls = cand.length ? cand.filter((s) => s.long * s.paired >= cand[0].long * cand[0].paired * 0.4) : [];
    mixed = walls.length > 0;
  }
  return {
    walls: walls.map((s) => s.layer),
    // 名前は、壁のレイヤ名が正しいと分かった図面でだけ使う(名前と中身がずれた図面がある)
    windows: usable.filter((s) => (namedOk ? WINDOW_NAME.test(s.name) : s.fill >= 0.6 && s.run > MIN_RUN)).map((s) => s.layer),
    doors: namedOk ? scores.filter((s) => DOOR_NAME.test(s.name)).map((s) => s.layer) : [],
    mixed,
    namedOk,
  };
}

/** 1つの向きについて、平行な線の束から、壁の箱を作る。 */
function boxesInFrame(frame, opt) {
  const S = mergeCollinear(frame.segs).filter((q) => q.b - q.a >= (opt.mixed ? 250 : 40));
  if (S.length < 2) return [];
  const cuts = [...new Set(S.flatMap((q) => [Math.round(q.a), Math.round(q.b)]))].sort((p, q) => p - q);
  const starts = [...S].sort((p, q) => p.a - q.a);
  let active = [], si = 0;
  const open = [], done = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    const a = cuts[k], b = cuts[k + 1], mid = (a + b) / 2;
    while (si < starts.length && starts[si].a <= mid) active.push(starts[si++]);
    active = active.filter((q) => q.b >= mid);
    const ds = active.map((q) => q.d).sort((p, q) => p - q);
    const groups = [];
    let i = 0;
    while (i < ds.length) {
      let j = i + 1;
      while (j < ds.length && ds[j] - ds[j - 1] <= opt.maxGapInWall) j++;
      splitGroup(ds.slice(i, j), opt, groups);
      i = j;
    }
    for (let m = open.length - 1; m >= 0; m--) {
      const o = open[m];
      const g = groups.find((q) => !q.used && Math.abs(q.d0 - o.d0) < 1.5 && Math.abs(q.d1 - o.d1) < 1.5);
      if (g) {
        g.used = true;
        o.b = b;
      } else {
        done.push(o);
        open.splice(m, 1);
      }
    }
    for (const g of groups) if (!g.used) open.push({ d0: g.d0, d1: g.d1, n: g.n, a, b });
  }
  done.push(...open);
  return smooth(done, opt);
}

/** となり合う線の束を、壁の厚みに収まるように分ける。 */
function splitGroup(ds, opt, out) {
  if (ds.length < 2) return;
  const w = ds[ds.length - 1] - ds[0];
  if (w < opt.minThick) return;
  if (opt.mixed && ds.length > 8) return; // ハッチなど
  if (w <= opt.maxThick) {
    out.push({ d0: ds[0], d1: ds[ds.length - 1], n: ds.length });
    return;
  }
  // 壁として残る厚みの合計が、いちばん大きくなる所で分ける(同じなら、いちばん広いすき間で)
  let at = 1, best = -1;
  for (let i = 1; i < ds.length; i++) {
    const left = ds[i - 1] - ds[0], right = ds[ds.length - 1] - ds[i];
    const v = (left >= opt.minThick ? left : 0) + (right >= opt.minThick ? right : 0) - (left > opt.maxThick || right > opt.maxThick ? 30 : 0) + (ds[i] - ds[i - 1]) * 0.01;
    if (opt.mixed ? ds[i] - ds[i - 1] > best : v > best) {
      best = opt.mixed ? ds[i] - ds[i - 1] : v;
      at = i;
    }
  }
  splitGroup(ds.slice(0, at), opt, out);
  splitGroup(ds.slice(at), opt, out);
}

/** 続いている箱の、細かい段差をならす。短い切れ端は、となりの箱の面に合わせる。 */
function smooth(boxes, opt) {
  let list = boxes.filter((q) => q.b - q.a > 0.5).sort((p, q) => p.a - q.a || p.d0 - q.d0);
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    const byEnd = new Map();
    for (const q of list) {
      const k = Math.round(q.b);
      if (!byEnd.has(k)) byEnd.set(k, []);
      byEnd.get(k).push(q);
    }
    const dead = new Set();
    for (const q of list) {
      if (dead.has(q)) continue;
      for (const p of byEnd.get(Math.round(q.a)) ?? []) {
        if (dead.has(p) || p === q) continue;
        const ov = Math.min(p.d1, q.d1) - Math.max(p.d0, q.d0);
        if (ov < 0.5 * Math.min(p.d1 - p.d0, q.d1 - q.d0)) continue;
        const lp = p.b - p.a, lq = q.b - q.a;
        const step = Math.max(Math.abs(p.d0 - q.d0), Math.abs(p.d1 - q.d1));
        if (!(step <= 3 || (step <= 40 && Math.min(lp, lq) < 600) || Math.min(lp, lq) < 130)) continue;
        // 長いほうの面に合わせて、1つにする
        const main = lp >= lq ? p : q;
        q.a = p.a;
        q.d0 = main.d0;
        q.d1 = main.d1;
        q.n = Math.max(p.n, q.n);
        dead.add(p);
        changed = true;
        break;
      }
    }
    list = list.filter((q) => !dead.has(q));
    if (!changed) break;
  }
  return list.filter((q) => q.b - q.a >= opt.minLen);
}

const boxCorners = (f, a, b, d0, d1) => [[a, d0], [b, d0], [b, d1], [a, d1]].map(([s, d]) => [s * f.c - d * f.n, s * f.n + d * f.c]);

/** 四角(4点)どうしが、近づいているか(tol以内)。回転した四角どうしは、分離軸で調べる。 */
function touches(A, B, tol) {
  for (const P of [A, B]) {
    for (let i = 0; i < 2; i++) {
      const ex = P[i + 1][0] - P[i][0], ey = P[i + 1][1] - P[i][1], L = Math.hypot(ex, ey) || 1;
      const nx = ex / L, ny = ey / L;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const [x, y] of A) { const v = x * nx + y * ny; a0 = Math.min(a0, v); a1 = Math.max(a1, v); }
      for (const [x, y] of B) { const v = x * nx + y * ny; b0 = Math.min(b0, v); b1 = Math.max(b1, v); }
      if (a1 + tol < b0 || b1 + tol < a0) return false;
    }
  }
  return true;
}

/** 近くのものを、すばやく探すための格子。 */
export class Grid {
  constructor(cell = 1500) {
    this.cell = cell;
    this.map = new Map();
    this.n = 0;
  }
  #each(x0, y0, x1, y1, fn) {
    for (let cx = Math.floor(x0 / this.cell); cx <= Math.floor(x1 / this.cell); cx++) for (let cy = Math.floor(y0 / this.cell); cy <= Math.floor(y1 / this.cell); cy++) fn(cx * 100003 + cy);
  }
  add(item, x0, y0, x1, y1) {
    this.#each(x0, y0, x1, y1, (k) => {
      if (!this.map.has(k)) this.map.set(k, []);
      this.map.get(k).push(item);
    });
  }
  find(x0, y0, x1, y1) {
    const out = new Set();
    this.#each(x0, y0, x1, y1, (k) => this.map.get(k)?.forEach((v) => out.add(v)));
    return out;
  }
}

const bboxOf = (pts, pad = 0) => [Math.min(...pts.map((p) => p[0])) - pad, Math.min(...pts.map((p) => p[1])) - pad, Math.max(...pts.map((p) => p[0])) + pad, Math.max(...pts.map((p) => p[1])) + pad];

/** 柱: 四角の対角線どうしが、中央で交わる(×印)。450〜1300mm角で、縦横の比が1.6以下。 */
export function findColumns(entities, { scale, bounds = null, isVisible = () => true, names = new Map() }) {
  // 四角の中に「EV」「PS」などと書いてあるものは、柱でない
  const marks = [];
  for (const e of entities) if (e && e.type === "TEXT" && isVisible(e) && /^\s*(EV|ＥＶ|PS|ＰＳ|EPS|ＥＰＳ|DS|ＤＳ|DW|SK|吹抜|昇降|ELV)/i.test(e.content ?? "")) marks.push([e.x * scale, e.y * scale]);
  const diag = collectLines(entities, { scale, bounds, isVisible, anyLineType: true }).filter((l) => {
    const m = Math.min(l.a, Math.abs(l.a - 90), 180 - l.a);
    return l.len > 550 && l.len < 2100 && m > 25;
  });
  const anyNamed = diag.some((l) => COLUMN_NAME.test(names.get(l.layer) ?? l.layer));
  const byMid = new Map();
  for (const l of diag) {
    const mx = (l.x1 + l.x2) / 2, my = (l.y1 + l.y2) / 2;
    const k = `${Math.round(mx / 20)},${Math.round(my / 20)}`;
    if (!byMid.has(k)) byMid.set(k, []);
    byMid.get(k).push({ ...l, mx, my });
  }
  const out = [];
  const near = (k) => {
    const [x, y] = k.split(",").map(Number);
    const r = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) r.push(...(byMid.get(`${x + dx},${y + dy}`) ?? []));
    return r;
  };
  for (const [k, ls] of byMid) {
    for (const p of ls) {
      for (const q of near(k)) {
        if (q.i <= p.i || Math.abs(p.len - q.len) > 25 || angDiff(p.a, q.a) < 40 || Math.hypot(p.mx - q.mx, p.my - q.my) > 25) continue;
        const pts = [[p.x1, p.y1], [q.x1, q.y1], [p.x2, p.y2], [q.x2, q.y2]];
        const w = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]), h = Math.hypot(pts[2][0] - pts[1][0], pts[2][1] - pts[1][1]);
        if (Math.min(w, h) < 400 || Math.max(w, h) > 1350 || Math.max(w, h) / Math.min(w, h) > 1.6) continue;
        if (anyNamed && !COLUMN_NAME.test(names.get(p.layer) ?? p.layer) && Math.min(w, h) < 600) continue;
        if (out.some((c) => Math.hypot(c.cx - p.mx, c.cy - p.my) < 200)) continue;
        if (marks.some(([x, y]) => Math.abs(x - p.mx) < Math.max(w, h) * 0.6 && Math.abs(y - p.my) < Math.max(w, h) * 0.6)) continue;
        out.push({ poly: pts, cx: p.mx, cy: p.my, w, h });
      }
    }
  }
  // 大きさは、図面の中でだいたいそろっている。ふつうの大きさより、ずっと大きい・小さいものは除く
  const size = out.map((c) => Math.sqrt(c.w * c.h)).sort((p, q) => p - q)[Math.floor(out.length / 2)];
  return out.length < 6 ? out : out.filter((c) => Math.sqrt(c.w * c.h) < size * 1.35 && Math.sqrt(c.w * c.h) > size * 0.68);
}

/**
 * 壁・開口・柱を読み取る。
 * entities: 編集後の図形(消した図形は null)。names: レイヤの内部名 → 画面に出る名前。layers: 壁のレイヤ(省略すると自動)。
 * 戻り値: { walls: [{x1,y1,x2,y2,thick,openings:[{a,b,type}]}](用紙mmの芯線と、実寸mmの厚み。a,bは始点からの実寸mm),
 *          columns: [{poly}](用紙mm), layers, mixed }
 */
export function recognizeWalls(entities, { scale = 100, bounds = null, isVisible = () => true, names = new Map(), layers = null, openings = true, columns = true, ...over } = {}) {
  const scores = scoreLayers(entities, { scale, bounds, isVisible, names });
  const pick = pickLayers(scores);
  const wallLayers = new Set(layers ?? pick.walls);
  const mixed = layers ? scores.some((s) => wallLayers.has(s.layer) && s.paired < 0.8 && s.long > 8000 && !WALL_NAME.test(s.name)) : pick.mixed;
  const opt = { ...DEFAULTS, ...over, mixed };
  if (mixed) opt.maxThick = Math.min(opt.maxThick, 330);
  const arcs = openings ? findArcs(entities, { scale, isVisible }) : [];
  const all = withoutLeaves(collectLines(entities, { scale, bounds, isVisible }), arcs); // 開いた扉の線は、壁の面と見まちがえるので、先に除く
  let wallLines = all.filter((l) => wallLayers.has(l.layer));
  const dirs = mainDirections(wallLines);
  const cols = columns ? findColumns(entities, { scale, bounds, isVisible, names }) : [];
  // 名前が頼りにならない図面: 平行線の割合が中くらいのレイヤ(塗り・隠れ線もまざる既存の壁)のうち、見つけた壁につながるものを足す
  if (!layers && !mixed) {
    let base = boxesOf(wallLines, dirs, opt);
    const more = scores
      .filter((s) => !wallLayers.has(s.layer) && s.long >= 25000 && s.paired >= 0.42 && s.run >= 1400 && s.run <= MAX_RUN && s.repeat <= 0.2 && s.fill < 0.4 && !(pick.namedOk && NOT_WALL_NAME.test(s.name)))
      .map((s) => ({ layer: s.layer, boxes: boxesOf(all.filter((l) => l.layer === s.layer), dirs, opt) }));
    for (let pass = 0; pass < 2; pass++) {
      for (const m of more) {
        if (wallLayers.has(m.layer)) continue;
        m.joined = joinedRatio(m.boxes, base);
        if (m.joined < 0.32) continue;
        wallLayers.add(m.layer);
        base = base.concat(m.boxes);
      }
    }
    if (wallLayers.size > pick.walls.length) wallLines = all.filter((l) => wallLayers.has(l.layer));
  }
  // 壁の一部だけが、ほかの物といっしょのレイヤに入っている図面: そのレイヤの中の、壁につながる「何重にも線のある箱」の線を足す
  if (!mixed && !layers) wallLines = wallLines.concat(partialWalls(all, scores, wallLayers, boxesOf(wallLines, dirs, opt), cols, dirs, opt, pick));
  if (mixed) wallLines = dropRepeats(wallLines, dirs);
  let boxes = dropCrossed(boxesOf(wallLines, dirs, opt));
  boxes = absorbInside(boxes);
  boxes = keepNetworks(boxes, cols, opt);
  if (mixed) boxes = dropStubs(boxes, cols);
  boxes = joinCorners(boxes, cols);
  let doors = [];
  if (openings) {
    const got = doorsOf(boxes, cols, dirs, all, wallLines, arcs, collectLines(entities, { scale, bounds, isVisible, anyLineType: true }));
    doors = got.doors;
    if (got.stubs.length) boxes = joinCorners(absorbInside([...boxes, ...got.stubs]), cols);
  }
  const sashes = openings ? findSashes(all, dirs) : [];
  const walls = openings ? joinOpenings(boxes, cols, entities, { scale, bounds, isVisible, names, all, wallLayers, pick, opt, doors, sashes }) : boxes.map((q) => ({ ...q, openings: [] }));
  if (openings && !mixed) walls.push(...findScreens({ all, every: collectLines(entities, { scale, bounds, isVisible, anyLineType: true }), walls, cols, dirs, wallLayers }));
  // 窓の中に、前後にずれた2枚の戸の線があれば、引違い窓
  for (const q of walls) for (const o of q.openings) if (o.type === "window" && sashes.some((s) => s.fi === q.fi && s.d0 > q.d0 - 60 && s.d1 < q.d1 + 60 && Math.min(s.b, o.b) - Math.max(s.a, o.a) > 0.8 * Math.max(o.b - o.a, s.b - s.a))) o.form = "slide";
  // 扉の開く向き(丁番の側・開く側)を、開口の中の割合で控える
  const leavesOf = (q, o) => {
    if (o.type !== "door") return null;
    const w = o.b - o.a, mine = doors.filter((d) => d.fi === q.fi && d.d > q.d0 - 150 && d.d < q.d1 + 150 && d.a > o.a - 150 && d.b < o.b + 150).flatMap((d) => d.leaves);
    if (!mine.length || mine.reduce((n, l) => n + l.b - l.a, 0) < w * 0.6) return null;
    const r = (v) => Math.round(Math.max(0, Math.min(1, (v - o.a) / w)) * 1000) / 1000;
    const ls = mine.map((l) => ({ u0: r(l.a), u1: r(l.b), h: l.h, side: l.side })).sort((p, n) => p.u0 - n.u0);
    ls[0].u0 = 0;
    ls.at(-1).u1 = 1;
    return ls;
  };
  const k = 1 / scale;
  return {
    walls: walls.map((q) => {
      const m = (q.d0 + q.d1) / 2, f = q.f;
      return {
        x1: (q.a * f.c - m * f.n) * k, y1: (q.a * f.n + m * f.c) * k, x2: (q.b * f.c - m * f.n) * k, y2: (q.b * f.n + m * f.c) * k,
        thick: Math.round((q.d1 - q.d0) * 10) / 10,
        openings: q.openings.map((o) => ({ a: Math.round(o.a - q.a), b: Math.round(o.b - q.a), type: o.type, ...(o.form ? { form: o.form } : {}), ...((l) => (l ? { leaves: l } : {}))(leavesOf(q, o)) })),
      };
    }),
    columns: cols.map((c) => ({ poly: c.poly.map(([x, y]) => [x * k, y * k]) })),
    layers: [...wallLayers],
    scores,
    mixed,
  };
}

/**
 * 壁のレイヤにない、壁と壁の間の仕切り:
 *  - ガラスの壁(風除室・玄関。枠2本とガラスの線が、自動ドアの所で切れながら、壁から壁まで続く)→ 全体をガラスの開口にした壁
 *  - 壁の続きの2本線(扉のない出入口の、上の垂れ壁)→ 通り抜けの開口にした壁
 */
function findScreens({ all, every: lines0, walls, cols, dirs, wallLayers }) {
  const solids = new Grid();
  for (const q of walls) {
    const pts = boxCorners(q.f, q.a, q.b, q.d0, q.d1);
    solids.add({ pts, q }, ...bboxOf(pts));
  }
  for (const c of cols) solids.add({ pts: c.poly }, ...bboxOf(c.poly));
  const byLayer = new Map();
  for (const l of lines0) { // 垂れ壁は、点線・破線で描かれていることが多い
    if (wallLayers.has(l.layer) || l.len < 40) continue;
    if (!byLayer.has(l.layer)) byLayer.set(l.layer, []);
    byLayer.get(l.layer).push(l);
  }
  const out = [];
  dirs.forEach((deg, fi) => {
    const every = toFrame(all.filter((l) => l.len > 150 && l.len < 9000), deg).segs;
    const rows = new Grid(500);
    for (const q of every) rows.add(q, q.a, q.d, q.b, q.d);
    for (const lines of byLayer.values()) {
      const f = toFrame(lines, deg);
      if (f.segs.length < 2) continue;
      const S = mergeCollinear(f.segs).filter((q) => q.b - q.a > 550);
      // 枠の2本: 両端のそろう、60〜230mm 離れた線
      const strips = [];
      const near = new Grid(500);
      for (const q of S) near.add(q, q.a, q.d, q.a, q.d);
      for (const p of S) for (const q of near.find(p.a - 40, p.d + 60, p.a + 40, p.d + 230)) {
        const w = q.d - p.d;
        if (w < 60 || w > 230 || Math.abs(q.a - p.a) > 40 || Math.abs(q.b - p.b) > 40) continue;
        const a = Math.min(p.a, q.a), b = Math.max(p.b, q.b);
        strips.push({ a, b, d0: p.d, d1: q.d });
      }
      strips.sort((p, q) => p.a - q.a);
      const byRow = new Map(); // 同じ列(直角方向の位置が近い)の候補
      for (const s of strips) for (const k of [-1, 0, 1]) {
        const r = Math.round(s.d0 / 12) + k;
        if (!byRow.has(r)) byRow.set(r, []);
        byRow.get(r).push(s);
      }
      // 間に、ガラスの線があるか
      const isGlass = (s) => {
        let mid = 0;
        for (const m of rows.find(s.a, s.d0, s.b, s.d1)) if (m.d > s.d0 + 15 && m.d < s.d1 - 15) mid += Math.max(0, Math.min(m.b, s.b) - Math.max(m.a, s.a));
        return mid > 0.7 * (s.b - s.a);
      };
      const used = new Set();
      for (const s of strips) {
        if (used.has(s)) continue;
        used.add(s);
        const c = { fi, f, a: s.a, b: s.b, d0: s.d0, d1: s.d1, parts: [s] };
        for (const q of byRow.get(Math.round(s.d0 / 12)) ?? []) {
          if (used.has(q) || Math.abs(q.d0 - c.d0) > 12 || Math.abs(q.d1 - c.d1) > 12 || q.a < c.b - 40 || q.a - c.b > 4000) continue;
          const gap = q.a - c.b;
          if (gap > 200) {
            // 自動ドア: 枠のすぐ横を、閉じた戸の線がふさいでいる
            const cover = [...rows.find(c.b, c.d0 - 300, q.a, c.d1 + 300)].filter((m) => m.d > c.d0 - 300 && m.d < c.d1 + 300).map((m) => [Math.max(m.a, c.b), Math.min(m.b, q.a)]).filter(([x, y]) => y - x > 100).sort((x, y) => x[0] - y[0]);
            let at = c.b, sum = 0;
            for (const [x, y] of cover) if (y > at) { sum += y - Math.max(x, at); at = y; }
            if (sum < 0.8 * gap) continue;
          }
          used.add(q);
          c.parts.push(q);
          c.b = Math.max(c.b, q.b);
        }
        const len = c.b - c.a, m = (c.d0 + c.d1) / 2;
        if (len > 16000 || (c.parts.length === 1 && len > 9000)) continue;
        const box = boxCorners(f, c.a + 60, c.b - 60, c.d0, c.d1);
        const hits = (end) => {
          const e = boxCorners(f, end - 90, end + 90, c.d0, c.d1);
          return [...solids.find(...bboxOf(e))].filter((p) => touches(e, p.pts, 0));
        };
        const A = hits(c.a), B = hits(c.b);
        if (!A.length || !B.length) continue;
        // もう壁がある所(平行な壁の中や、すぐ横)は、足さない
        if ([...solids.find(...bboxOf(box, 150))].some((p) => p.q && p.q.fi === fi && Math.min(p.q.b, c.b) - Math.max(p.q.a, c.a) > 0.25 * len && p.q.d1 > c.d0 - 120 && p.q.d0 < c.d1 + 120)) continue;
        if (out.some((o) => o.fi === fi && Math.abs((o.d0 + o.d1) / 2 - m) < 250 && Math.min(o.b, c.b) - Math.max(o.a, c.a) > 0.25 * len)) continue;
        const inline = [...A, ...B].some((p) => p.q && p.q.fi === fi && Math.abs((p.q.d0 + p.q.d1) / 2 - m) < 100);
        const glass = c.parts.every(isGlass);
        let openings;
        if (glass && len > 1500 && c.d1 - c.d0 < 160) {
          openings = [];
          let at = c.a;
          for (const p of c.parts) {
            if (p.a - at > 200) openings.push({ a: at, b: p.a, type: "glass" });
            openings.push({ a: Math.max(p.a, openings.at(-1)?.b ?? p.a), b: p.b, type: "glass" });
            at = p.b;
          }
        } else if (c.parts.length === 1 && inline && len > 700 && len < 4000) openings = [{ a: c.a, b: c.b, type: "open" }];
        else continue;
        out.push({ fi, f, a: c.a, b: c.b, d0: c.d0, d1: c.d1, openings });
      }
    }
  });
  // 階段・溝のふたなど、同じ物が短い間隔でくり返すものは、ガラスの壁ではない
  const isGlassWall = (q) => q.openings[0].type === "glass";
  return out.filter((q) => !isGlassWall(q) || !out.some((p) => p !== q && p.fi === q.fi && isGlassWall(p) && Math.abs(p.d0 - q.d0) < 700 && Math.min(p.b, q.b) - Math.max(p.a, q.a) > 0.5 * (q.b - q.a)));
}

/** 引違い窓: 同じ長さの2枚のガラスの線が、少しずれた2つの列に、左右に並ぶ。 */
function findSashes(all, dirs) {
  const out = [];
  dirs.forEach((deg, fi) => {
    const S = mergeCollinear(toFrame(all.filter((l) => l.len > 250 && l.len < 1800), deg).segs).filter((q) => q.b - q.a > 350 && q.b - q.a < 1700);
    const grid = new Grid(500);
    for (const q of S) grid.add(q, q.a, q.d, q.a, q.d);
    for (const p of S) {
      for (const q of grid.find(p.b - 90, p.d - 70, p.b + 90, p.d + 70)) {
        const step = Math.abs(p.d - q.d), lp = p.b - p.a, lq = q.b - q.a;
        if (step < 12 || step > 70 || Math.abs(q.a - p.b) > 90 || Math.abs(lp - lq) > 0.12 * lp) continue;
        const a = p.a, b = q.b, d0 = Math.min(p.d, q.d), d1 = Math.max(p.d, q.d);
        const same = out.find((o) => o.fi === fi && Math.abs(o.a - a) < 60 && Math.abs(o.b - b) < 60 && Math.abs(o.d0 - d0) < 120);
        const diff = Math.abs(lp - lq) / lp;
        if (same) {
          same.n += 1;
          same.diff = Math.min(same.diff, diff);
        } else out.push({ fi, a, b, d0, d1, n: 1, diff });
      }
    }
  });
  // 重なる候補は、2枚の長さがよくそろうものを選ぶ(窓のわきの壁の線と、組にしてしまうのを防ぐ)
  const pick = [];
  for (const o of out.sort((p, q) => p.diff - q.diff || q.n - p.n)) if (!pick.some((p) => p.fi === o.fi && Math.abs(p.d0 - o.d0) < 200 && Math.min(p.b, o.b) - Math.max(p.a, o.a) > 100)) pick.push(o);
  return pick;
}

/** 扉の円弧の中心と、弧の端を結ぶ線(開いた扉・閉じた扉の線)を除く。 */
function withoutLeaves(lines, arcs) {
  if (!arcs.length) return lines;
  const grid = new Grid(1000);
  for (const k of arcs) grid.add(k, k.cx, k.cy, k.cx, k.cy);
  const at = (x, y, p) => Math.hypot(x - p[0], y - p[1]) < 45;
  // 同じ長さの線が、壁の厚みだけ離れて並ぶもの(扉のすぐ横にある短い壁の両面)は、開いた扉ではないので残す
  const mid = new Grid(1000);
  for (const l of lines) if (l.len >= 230 && l.len <= 1800) mid.add(l, (l.x1 + l.x2) / 2, (l.y1 + l.y2) / 2, (l.x1 + l.x2) / 2, (l.y1 + l.y2) / 2);
  const isWallPair = (l) => {
    const ux = (l.x2 - l.x1) / l.len, uy = (l.y2 - l.y1) / l.len, mx = (l.x1 + l.x2) / 2, my = (l.y1 + l.y2) / 2;
    return [...mid.find(mx - 220, my - 220, mx + 220, my + 220)].some((q) => {
      if (q === l || q.layer !== l.layer || Math.abs(q.len - l.len) > 5) return false;
      const dx = (q.x1 + q.x2) / 2 - mx, dy = (q.y1 + q.y2) / 2 - my, gap = Math.abs(dy * ux - dx * uy);
      return gap > 75 && gap < 220 && Math.abs(dx * ux + dy * uy) < 5 && Math.abs(ux * (q.y2 - q.y1) - uy * (q.x2 - q.x1)) < 5;
    });
  };
  return lines.filter((l) => {
    if (l.len < 230 || l.len > 3400) return true;
    // 1本の線が、背中合わせの2枚の扉を兼ねているとき
    const mx = (l.x1 + l.x2) / 2, my = (l.y1 + l.y2) / 2;
    for (const k of grid.find(mx - 45, my - 45, mx + 45, my + 45)) if (at(mx, my, [k.cx, k.cy]) && Math.abs(l.len - 2 * k.r) < 90 && [k.p, k.q].some((p) => at(l.x1, l.y1, p) || at(l.x2, l.y2, p))) return false;
    for (const [cx, cy, x, y] of [[l.x1, l.y1, l.x2, l.y2], [l.x2, l.y2, l.x1, l.y1]]) for (const k of grid.find(cx - 45, cy - 45, cx + 45, cy + 45)) if (at(cx, cy, [k.cx, k.cy]) && (at(x, y, k.p) || at(x, y, k.q))) return isWallPair(l);
    return true;
  });
}

/** 壁のレイヤに選ばれなかったレイヤから、壁らしい箱(仕上げ・下地・躯体の線が3本以上)で、見つけた壁や柱につながるものの線を集める。 */
function partialWalls(all, scores, wallLayers, base, cols, dirs, opt, pick) {
  const cand = scores.filter((s) => !wallLayers.has(s.layer) && s.long >= 8000 && s.paired >= 0.42 && s.repeat <= 0.3 && s.straight > 0.5 && s.run >= 900 && s.run <= MAX_RUN && s.fill < 0.4 && !(pick.namedOk && NOT_WALL_NAME.test(s.name)) && !WINDOW_NAME.test(s.name));
  const out = [];
  for (const s of cand) {
    const lines = all.filter((l) => l.layer === s.layer && l.len >= 40);
    const boxes = boxesOf(lines, dirs, opt).filter((q) => q.d1 - q.d0 >= 80 && q.b - q.a >= 100);
    const items = [...base.map((q) => ({ pts: q.pts, base: true })), ...cols.map((c) => ({ pts: c.poly, base: true })), ...boxes.map((q) => ({ pts: q.pts, q }))];
    const grid = new Grid();
    items.forEach((it) => grid.add(it, ...bboxOf(it.pts, 150)));
    const strong = (q) => q.n >= 3;
    const ok = new Set();
    // 壁・柱から始めて、3本以上の線でできた箱を、順にたどる
    let wave = items.filter((it) => it.base);
    while (wave.length) {
      const next = [];
      for (const it of wave) for (const p of grid.find(...bboxOf(it.pts, 150))) {
        if (p.base || ok.has(p) || !strong(p.q) || !touches(it.pts, p.pts, 150)) continue; // 角では、線の端が壁の厚みほど食い違うので、広めに見る
        ok.add(p);
        next.push(p);
      }
      wave = next;
    }
    // 2本だけの箱は、両端が、いま認めた箱につながるときだけ
    for (const it of items) {
      if (it.base || ok.has(it) || strong(it.q)) continue;
      const q = it.q;
      if ([q.a, q.b].every((end) => {
        const e = boxCorners(q.f, end - 60, end + 60, q.d0, q.d1);
        return [...grid.find(...bboxOf(e))].some((p) => p !== it && ok.has(p) && touches(e, p.pts, 0));
      })) it.weak = true;
    }
    const use = items.filter((it) => ok.has(it) || it.weak).map((it) => it.q);
    const found = new Set();
    for (const f of new Set(use.map((q) => q.f))) {
      const mine = use.filter((q) => q.f === f);
      for (const g of f.segs) {
        let on = 0;
        for (const q of mine) if (g.d >= q.d0 - 2 && g.d <= q.d1 + 2) on += Math.max(0, Math.min(g.b, q.b) - Math.max(g.a, q.a));
        if (on > 0.5 * (g.b - g.a)) found.add(g.l);
      }
    }
    out.push(...found);
  }
  return out;
}

/** 扉の印から、扉の位置を決める。扉のわきの壁が短すぎて拾えていないときは、その壁を補う。 */
function doorsOf(boxes, cols, dirs, all, wallLines, arcs, every) {
  const frames = dirs.map((deg, fi) => ({ ...toFrame([], deg), fi }));
  for (const q of boxes) frames[q.fi].f = q.f;
  const grid = new Grid(1000);
  for (const l of all) grid.add(l, Math.min(l.x1, l.x2), Math.min(l.y1, l.y2), Math.max(l.x1, l.x2), Math.max(l.y1, l.y2));
  const leaves = new Grid(1000); // 開いた扉の線は、点線・破線で描かれていることもある
  for (const l of every) if (l.len > 230 && l.len < 2200) leaves.add(l, Math.min(l.x1, l.x2), Math.min(l.y1, l.y2), Math.max(l.x1, l.x2), Math.max(l.y1, l.y2));
  const wallSet = new Set(wallLines);
  const byFi = frames.map((f) => boxes.filter((q) => q.fi === f.fi));
  const solid = (fi, s0, s1, d) => {
    if (s1 <= s0) return 0;
    let n = 0;
    for (const q of byFi[fi]) if (d > q.d0 - 130 && d < q.d1 + 130) n = Math.max(n, Math.min(q.b, s1) - Math.max(q.a, s0));
    return Math.max(0, n) / (s1 - s0);
  };
  const face = (fi, s, sign, d) => {
    const f = frames[fi], s0 = Math.min(s + sign * 10, s + sign * 60), s1 = Math.max(s + sign * 10, s + sign * 60);
    for (const l of grid.find(...bboxOf(boxCorners(f, s0, s1, d - 320, d + 320)))) {
      if (angDiff(l.a, f.deg) > 0.5) continue;
      const p = l.x1 * f.c + l.y1 * f.n, q = l.x2 * f.c + l.y2 * f.n, e = (-(l.x1 + l.x2) * f.n + (l.y1 + l.y2) * f.c) / 2;
      if (Math.abs(e - d) < 320 && Math.min(Math.max(p, q), s1) - Math.max(Math.min(p, q), s0) > 15) return true;
    }
    return false;
  };
  const doors = findDoors(arcs, { frames, findLines: (...b) => leaves.find(...b), solid, face });
  const solids = new Grid();
  for (const q of boxes) solids.add(q, ...bboxOf(q.pts, 5));
  for (const c of cols) solids.add({ pts: c.poly, col: true }, ...bboxOf(c.poly, 5));
  const stubs = [];
  for (const o of doors) {
    if (o.cut) continue;
    const f = frames[o.fi];
    const row = byFi[o.fi].filter((q) => o.d > q.d0 - 130 && o.d < q.d1 + 130);
    const left = row.find((q) => q.b > o.a - 200 && q.b < o.a + 130), right = row.find((q) => q.a < o.b + 200 && q.a > o.b - 130);
    if (left && right) continue;
    // 扉の両わきの、壁の面の線(扉の面に近いもの)から、壁の厚みを決める
    let band = left ?? right;
    if (!band) {
      const find = (onlyWall) => {
        const ds = [];
        for (const [s0, s1] of [[o.a - 90, o.a - 10], [o.b + 10, o.b + 90]]) {
          const box = bboxOf(boxCorners(f, s0, s1, o.d - 330, o.d + 330));
          for (const l of grid.find(...box)) {
            if ((onlyWall && !wallSet.has(l)) || angDiff(l.a, f.deg) > 0.5) continue;
            const p = l.x1 * f.c + l.y1 * f.n, q = l.x2 * f.c + l.y2 * f.n, d = (-(l.x1 + l.x2) * f.n + (l.y1 + l.y2) * f.c) / 2;
            if (Math.min(Math.max(p, q), s1) - Math.max(Math.min(p, q), s0) > 15 && Math.abs(d - o.d) < 320) ds.push(d);
          }
        }
        ds.sort((p, q) => p - q);
        let i = ds.findIndex((d) => Math.abs(d - o.d) < 130), j = i;
        if (i < 0) return null;
        while (i > 0 && ds[i] - ds[i - 1] <= 230 && ds[j] - ds[i - 1] <= 320) i--;
        while (j < ds.length - 1 && ds[j + 1] - ds[j] <= 230 && ds[j + 1] - ds[i] <= 320) j++;
        return ds[j] - ds[i] < 50 ? null : { d0: ds[i], d1: ds[j] };
      };
      band = find(true) ?? find(false) ?? (o.leaf ? { d0: o.d - 50, d1: o.d + 50, guess: true } : null);
      if (!band) continue;
    }
    const mine = [];
    for (const [has, s, sign] of [[left, o.a, -1], [right, o.b, 1]]) {
      if (has) continue;
      const probe = boxCorners(f, Math.min(s, s + sign * 700), Math.max(s, s + sign * 700), band.d0 - 15, band.d1 + 15);
      let best = null;
      for (const p of solids.find(...bboxOf(probe))) {
        if (p.fi === o.fi || !touches(probe, p.pts, 0)) continue;
        const vs = p.pts.map(([x, y]) => x * f.c + y * f.n), lo = Math.min(...vs), hi = Math.max(...vs);
        const g = sign > 0 ? lo - s : s - hi, depth = hi - lo;
        if (g > -130 - (p.col ? 0 : depth) && (best === null || g < best.g)) best = { g, end: s + sign * (Math.max(g, 0) + (p.col ? 60 : Math.min(depth, 420))) };
      }
      if (!best || (band.guess && best.g > 150)) continue;
      if (best.g > 150) {
        // 離れているときは、間に壁の面の線があるときだけ
        const m = s + (sign * best.g) / 2, box = bboxOf(boxCorners(f, m - 5, m + 5, band.d0 - 5, band.d1 + 5));
        if (![...grid.find(...box)].some((l) => {
          const p = l.x1 * f.c + l.y1 * f.n, q = l.x2 * f.c + l.y2 * f.n, d = (-(l.x1 + l.x2) * f.n + (l.y1 + l.y2) * f.c) / 2;
          return angDiff(l.a, f.deg) < 0.5 && Math.min(p, q) < m && Math.max(p, q) > m && d > band.d0 - 5 && d < band.d1 + 5;
        })) continue;
      }
      const a = Math.min(s, best.end), b = Math.max(s, best.end), g = f.f ?? f;
      mine.push({ d0: band.d0, d1: band.d1, n: 2, a, b, f: g, fi: o.fi, pts: boxCorners(g, a, b, band.d0, band.d1), stub: true });
    }
    // 両わきがそろうときだけ、補う(片側だけの壁は、扉にならない)
    if ((left || right ? 1 : 0) + mine.length >= 2) stubs.push(...mine);
  }
  return { doors, stubs };
}

/** 同じ間隔(150〜400mm)で4本以上並ぶ、同じくらいの長さの短い線(階段の段・棚)を除く。 */
function dropRepeats(lines, dirs) {
  const bad = new Set();
  for (const deg of dirs) {
    const S = toFrame(lines, deg).segs.filter((q) => q.b - q.a > 500 && q.b - q.a < 3500).sort((p, q) => p.d - q.d);
    const grid = new Grid(500);
    S.forEach((q, i) => grid.add(i, q.a, q.d, q.a, q.d));
    for (const q of S) {
      const same = (d) => [...grid.find(q.a - 60, d - 6, q.a + 60, d + 6)].map((i) => S[i]).find((p) => Math.abs(p.d - d) < 6 && Math.abs(p.a - q.a) < 60 && Math.abs(p.b - q.b) < 60);
      for (const j of grid.find(q.a - 60, q.d + 150, q.a + 60, q.d + 400)) {
        const g = S[j].d - q.d;
        if (g < 150 || g > 400 || Math.abs(S[j].a - q.a) > 60 || Math.abs(S[j].b - q.b) > 60) continue;
        const run = [q];
        for (let k = 1; k < 30; k++) {
          const p = same(q.d + g * k);
          if (!p) break;
          run.push(p);
        }
        if (run.length >= 4) for (const p of run) bad.add(p.l);
      }
    }
  }
  return lines.filter((l) => !bad.has(l));
}

/** 線の集まりから、全部の向きの箱を作る。 */
function boxesOf(lines, dirs, opt) {
  return dirs.flatMap((deg, fi) => {
    const f = toFrame(lines, deg);
    return boxesInFrame(f, opt).map((q) => ({ ...q, f, fi, pts: boxCorners(f, q.a, q.b, q.d0, q.d1) }));
  });
}

/** 箱の長さのうち、もとの壁(base)に、端がつながっているか、重なっているものの割合。 */
function joinedRatio(boxes, base) {
  const grid = new Grid();
  for (const p of base) grid.add(p, ...bboxOf(p.pts));
  let sum = 0, ok = 0;
  for (const q of boxes) {
    const len = q.b - q.a;
    if (len < 400) continue;
    sum += len;
    for (const end of [q.a, q.b]) {
      const e = boxCorners(q.f, end - 80, end + 80, q.d0, q.d1);
      if ([...grid.find(...bboxOf(e))].some((p) => touches(e, p.pts, 0))) {
        ok += len;
        break;
      }
    }
  }
  return sum > 0 ? ok / sum : 0;
}

/** 直交する壁の「厚みの中」にできた、見かけの箱を除く(壁の小口の短い線どうしが、束に見えたもの)。 */
function dropCrossed(boxes) {
  const grid = new Grid();
  for (const q of boxes) grid.add(q, ...bboxOf(q.pts));
  return boxes.filter((q) => {
    const len = q.b - q.a, th = q.d1 - q.d0;
    if (len >= th * 1.15) return true; // 壁は、厚みより長い
    for (const p of grid.find(...bboxOf(q.pts))) {
      if (p === q || p.fi === q.fi || p.b - p.a <= len) continue;
      // ほかの長い壁の厚みの中に、ほとんど入っている、ずんぐりした箱
      const s = q.pts.map(([x, y]) => x * p.f.c + y * p.f.n), d = q.pts.map(([x, y]) => -x * p.f.n + y * p.f.c);
      const s0 = Math.min(...s), s1 = Math.max(...s), d0 = Math.min(...d), d1 = Math.max(...d);
      const in_ = Math.max(0, Math.min(s1, p.b) - Math.max(s0, p.a)) * Math.max(0, Math.min(d1, p.d1) - Math.max(d0, p.d0));
      if (in_ > 0.5 * (s1 - s0) * (d1 - d0)) return false;
    }
    return len >= 150;
  });
}

/** 同じ向きの、ほかの箱に含まれる箱を除く。 */
function absorbInside(boxes) {
  const grid = new Grid();
  for (const q of boxes) grid.add(q, ...bboxOf(q.pts));
  const dead = new Set();
  for (const q of boxes) {
    for (const p of grid.find(...bboxOf(q.pts))) {
      if (p === q || dead.has(p) || p.fi !== q.fi) continue;
      if (q.a >= p.a - 5 && q.b <= p.b + 5 && q.d0 >= p.d0 - 5 && q.d1 <= p.d1 + 5) {
        dead.add(q);
        break;
      }
    }
  }
  return boxes.filter((q) => !dead.has(q));
}

/** つながった壁の合計が短いかたまり(家具・記号・凡例)を除く。柱につながるものは残す。 */
function keepNetworks(boxes, cols, opt) {
  const items = [...boxes.map((q) => ({ q, pts: q.pts, len: q.b - q.a })), ...cols.map((c) => ({ q: null, pts: c.poly, len: opt.mixed ? 4000 : opt.minNetwork }))];
  const parent = items.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const grid = new Grid();
  items.forEach((it, i) => grid.add(i, ...bboxOf(it.pts, 60)));
  items.forEach((it, i) => {
    for (const j of grid.find(...bboxOf(it.pts, 60))) if (j < i && find(i) !== find(j) && touches(it.pts, items[j].pts, 60)) parent[find(i)] = find(j);
  });
  // 扉・窓で切れていても、同じ列に面をそろえて並ぶ壁どうしは、つながっているとみる
  const rowKey = new Map();
  items.forEach((it, i) => {
    if (!it.q) return;
    const k = `${it.q.fi},${Math.round((it.q.d0 + it.q.d1) / 100)}`;
    if (!rowKey.has(k)) rowKey.set(k, []);
    rowKey.get(k).push(i);
  });
  items.forEach((it, i) => {
    if (!it.q) return;
    const q = it.q, m = Math.round((q.d0 + q.d1) / 100);
    for (const k of [m - 1, m, m + 1]) for (const j of rowKey.get(`${q.fi},${k}`) ?? []) {
      const p = items[j].q;
      if (j === i || Math.abs(p.d0 - q.d0) > 30 || Math.abs(p.d1 - q.d1) > 30 || Math.max(p.a - q.b, q.a - p.b) > (opt.mixed ? 1500 : opt.maxOpening)) continue;
      if (opt.mixed && Math.max(p.b - p.a, q.b - q.a) < 1500) continue;
      if (find(i) !== find(j)) parent[find(i)] = find(j);
    }
  });
  const sum = new Map(), count = new Map();
  items.forEach((it, i) => {
    const r = find(i);
    sum.set(r, (sum.get(r) ?? 0) + it.len);
    count.set(r, (count.get(r) ?? 0) + 1);
  });
  const need = opt.mixed ? 4000 : opt.minNetwork;
  return items.filter((it, i) => it.q && ((sum.get(find(i)) >= need && (!opt.mixed || count.get(find(i)) >= 2)))).map((it) => it.q);
}

/** 家具もまざる図面で、壁から出っぱった短い箱(流し・棚)を除く: 900mm未満で、どちらかの端が、何にもつながらないもの。 */
function dropStubs(boxes, cols) {
  const grid = new Grid();
  for (const q of boxes) grid.add(q, ...bboxOf(q.pts, 30));
  for (const c of cols) grid.add({ pts: c.poly }, ...bboxOf(c.poly, 30));
  return boxes.filter((q) => {
    // 柱に触れない、とても長い1本の箱は、バルコニーの手すり・ひさし
    if (q.b - q.a > 12000 && cols.length > 3 && !cols.some((c) => touches(q.pts, c.poly, 100))) return false;
    if (q.b - q.a >= 900) return true;
    // 同じ列の、面のそろった壁の続き(扉と扉の間など)は、残す
    if (boxes.some((p) => p !== q && p.fi === q.fi && p.b - p.a > 900 && Math.abs(p.d0 - q.d0) < 20 && Math.abs(p.d1 - q.d1) < 20 && Math.max(p.a - q.b, q.a - p.b) < 2200)) return true;
    return [q.a, q.b].every((end) => {
      const e = boxCorners(q.f, end - 60, end + 60, q.d0, q.d1);
      return [...grid.find(...bboxOf(e))].some((p) => p !== q && touches(e, p.pts, 0));
    });
  });
}

/** 壁の端が、直交する壁(柱)の手前・途中で止まっているとき、相手の向こう側の面まで延ばして、角をすき間なくつなぐ。 */
function joinCorners(boxes, cols) {
  const grid = new Grid();
  for (const q of boxes) grid.add(q, ...bboxOf(q.pts, 5));
  for (const c of cols) grid.add({ col: c, pts: c.poly }, ...bboxOf(c.poly, 5));
  const next = boxes.map((q) => ({ ...q }));
  boxes.forEach((q, qi) => {
    const reach = Math.max(60, (q.d1 - q.d0) * 0.5);
    for (const end of ["a", "b"]) {
      const s = q[end], sign = end === "a" ? -1 : 1;
      // 出隅では、2枚の壁が内側の角の点だけで接する(角の四角が欠ける)ので、厚みの外側へも少し広げて探す
      const probe = boxCorners(q.f, Math.min(s, s + sign * reach), Math.max(s, s + sign * reach), q.d0 - 30, q.d1 + 30);
      let best = null;
      for (const p of grid.find(...bboxOf(probe))) {
        if (p === q || (p.f && p.fi === q.fi) || !touches(probe, p.pts, 0)) continue;
        // 相手の四角を、自分の向きに投影して、端の面を求める。向こう側の面の手前までに収める
        const vs = p.pts.map(([x, y]) => x * q.f.c + y * q.f.n);
        const far = sign > 0 ? Math.max(...vs) : Math.min(...vs);
        const depth = Math.max(...vs) - Math.min(...vs);
        if (depth > 1400) continue; // ほぼ平行な相手
        if ((far - s) * sign > 0 && (far - s) * sign < 700 && (best === null || (far - best) * sign > 0)) best = far;
      }
      if (best !== null) next[qi][end] = best;
    }
    next[qi].pts = boxCorners(q.f, next[qi].a, next[qi].b, q.d0, q.d1);
  });
  return next;
}

/** 同じ列に並ぶ箱を、すき間を開口(扉・窓)として、1枚の壁にまとめる。 */
/** 引戸: 部屋の角までの、人が通る幅のすき間を、ちょうど同じ長さの線(戸)がふさいでいる。 */
function slidingDoor(f, a, b, d0, d1, ev) {
  if (b - a < 750 || b - a > 1400) return false;
  for (const l of ev.find(...bboxOf(boxCorners(f, a, b, d0 - 120, d1 + 120)))) {
    if (angDiff(l.a, f.deg) > 0.5) continue;
    const p = l.x1 * f.c + l.y1 * f.n, q = l.x2 * f.c + l.y2 * f.n, d = (-(l.x1 + l.x2) * f.n + (l.y1 + l.y2) * f.c) / 2;
    if (d > d0 - 120 && d < d1 + 120 && Math.abs(Math.min(p, q) - a) < 45 && Math.abs(Math.max(p, q) - b) < 45) return true;
  }
  return false;
}

function joinOpenings(boxes, cols, entities, { scale, bounds, isVisible, names, all, wallLayers, pick, opt, doors, sashes = [] }) {
  // 開口の証拠にする線・円弧(壁のレイヤ以外も含む)
  const winLayers = new Set(pick.windows), doorLayers = new Set(pick.doors);
  const ev = new Grid(1000);
  for (const l of all) if (l.len < 6000) ev.add(l, Math.min(l.x1, l.x2), Math.min(l.y1, l.y2), Math.max(l.x1, l.x2), Math.max(l.y1, l.y2));
  const owner = new Map(); // 扉の円弧・開いた扉の線 → その扉
  for (const o of doors) for (const i of o.ids) owner.set(i, o);
  const arcs = new Grid(1000);
  for (const e of entities) {
    if (!e || e.type !== "ARC" || !isVisible(e)) continue;
    const r = e.radius * scale;
    if (r < 350 || r > 1700) continue;
    const x = e.center_x * scale, y = e.center_y * scale;
    arcs.add({ x, y, r }, x - 50, y - 50, x + 50, y + 50);
  }
  const wallGrid = new Grid();
  for (const q of boxes) wallGrid.add(q, ...bboxOf(q.pts));
  for (const c of cols) wallGrid.add({ pts: c.poly, col: true }, ...bboxOf(c.poly));

  const rows = [...boxes].sort((p, q) => p.fi - q.fi || p.a - q.a);
  const used = new Set();
  const out = [];
  for (const start of rows) {
    if (used.has(start)) continue;
    used.add(start);
    const w = { ...start, openings: [] };
    for (;;) {
      // いまの終わりから先で、面のそろう、いちばん近い箱
      let next = null;
      for (const q of rows) {
        if (used.has(q) || q.fi !== w.fi || q.b <= w.b + 5 || q.a < w.a) continue; // 角で延ばした分だけ重なる箱も、続きとしてつなぐ
        if (q.a - w.b > opt.maxOpening) continue;
        const ov = Math.min(q.d1, w.d1) - Math.max(q.d0, w.d0);
        const tw = w.d1 - w.d0, tq = q.d1 - q.d0;
        if (ov < 0.6 * Math.min(tw, tq)) continue;
        const same = (p) => Math.abs(p.d0 - w.d0) <= 25 && Math.abs(p.d1 - w.d1) <= 25;
        if (!next || Math.max(q.a, w.b) < Math.max(next.a, w.b) || (Math.max(q.a, w.b) === Math.max(next.a, w.b) && same(q) && !same(next))) next = q;
      }
      if (!next) break;
      const sameFace = Math.abs(next.d0 - w.d0) <= 25 && Math.abs(next.d1 - w.d1) <= 25;
      const gap = next.a - w.b;
      if (gap <= 60) {
        if (!sameFace) break; // 厚みの違う壁は、別の壁にする
        w.b = next.b;
        used.add(next);
        continue;
      }
      // すき間に、直交する壁や柱があれば、そこは開口でない
      const probe = boxCorners(w.f, w.b + 25, next.a - 25, Math.max(w.d0, next.d0) + 5, Math.min(w.d1, next.d1) - 5);
      let blocked = false;
      if (gap > 80) for (const p of wallGrid.find(...bboxOf(probe))) if (p !== start && p.fi !== w.fi && touches(probe, p.pts, 0)) { blocked = true; break; }
      if (blocked) break;
      // 両わきが、直交する壁に突き当たっているすき間は、部屋や廊下の幅のことが多い。枠や扉の線があるときだけ、開口にする
      const atWall = (end) => {
        const e = boxCorners(w.f, end - 40, end + 40, w.d0 + 5, w.d1 - 5);
        return [...wallGrid.find(...bboxOf(e))].some((p) => !p.col && p.fi !== w.fi && p.b - p.a > 800 && touches(e, p.pts, 0));
      };
      const between = atWall(w.b) && atWall(next.a);
      const type = openingType(w.f, w.b, next.a, Math.min(w.d0, next.d0), Math.max(w.d1, next.d1), { ev, arcs, winLayers, doorLayers, wallLayers, mixed: opt.mixed, between, doors, owner, fi: w.fi });
      if (!type) break;
      const o = { a: w.b, b: next.a, type };
      if (sameFace) {
        w.openings.push(o);
        w.b = next.b;
        used.add(next);
        continue;
      }
      // 面がそろわないとき(厚みが違う): 開口は、いまの壁につけて、次の壁は別の壁として続ける
      w.openings.push(o);
      w.b = next.a;
      break;
    }
    out.push(w);
  }
  // 壁の端と、直交する壁・柱の間の扉(部屋のすみの扉): 扉の線があるときだけ、開口として、相手の面まで壁を延ばす
  const added = out.flatMap((w) => w.openings.map((o) => ({ fi: w.fi, m: (w.d0 + w.d1) / 2, a: o.a, b: o.b })));
  for (const w of out) {
    for (const end of ["a", "b"]) {
      const sign = end === "a" ? -1 : 1, s = w[end], reach = 2300;
      const probe = boxCorners(w.f, Math.min(s + sign * 30, s + sign * reach), Math.max(s + sign * 30, s + sign * reach), w.d0 + 10, w.d1 - 10);
      let hit = Infinity, corner = false;
      for (const p of wallGrid.find(...bboxOf(probe))) {
        if (!touches(probe, p.pts, 0)) continue;
        const vs = p.pts.map(([x, y]) => x * w.f.c + y * w.f.n);
        const near = sign > 0 ? Math.min(...vs) - s : s - Math.max(...vs);
        if (near < hit) {
          hit = near;
          // 相手の壁が、ここで曲がり角になっている(突き抜けていない)
          const ds = p.pts.map(([x, y]) => -x * w.f.n + y * w.f.c);
          corner = !p.col && (Math.abs(Math.min(...ds) - w.d0) < 180 || Math.abs(Math.max(...ds) - w.d1) < 180);
        }
      }
      if (hit < 500 || hit > reach) continue;
      const a = sign > 0 ? s : s - hit, b = sign > 0 ? s + hit : s;
      const type = openingType(w.f, a, b, w.d0, w.d1, { ev, arcs, winLayers, doorLayers, wallLayers, mixed: opt.mixed, between: false, strict: true, doors, owner, fi: w.fi }) ?? (!opt.mixed && corner && slidingDoor(w.f, a, b, w.d0, w.d1, ev) ? "door" : null);
      if (!type) continue;
      // 同じ所を、向かい側の壁からも開口にしない
      const m = (w.d0 + w.d1) / 2;
      if (added.some((o) => o.fi === w.fi && Math.abs(o.m - m) < 250 && Math.min(o.b, b) - Math.max(o.a, a) > 200)) continue;
      added.push({ fi: w.fi, m, a, b });
      w.openings.push({ a, b, type });
      w[end] = sign > 0 ? b : a;
    }
    // 扉の所も切れずに続いている壁は、扉の幅だけ切り抜く
    for (const o of doors) {
      if (!o.cut || o.fi !== w.fi || o.d < w.d0 - 130 || o.d > w.d1 + 130 || o.a < w.a - 30 || o.b > w.b + 30) continue;
      const a = Math.max(o.a, w.a), b = Math.min(o.b, w.b);
      if (!w.openings.some((p) => Math.min(p.b, b) - Math.max(p.a, a) > 0)) w.openings.push({ a, b, type: "door" });
    }
    // 引違い窓の線が中にある壁は、窓として抜く
    for (const o of sashes) {
      if (o.fi !== w.fi || o.d0 < w.d0 - 2 || o.d1 > w.d1 + 2 || o.a < w.a - 60 || o.b > w.b + 60) continue;
      const a = Math.max(o.a, w.a), b = Math.min(o.b, w.b);
      if (!w.openings.some((p) => Math.min(p.b, b) - Math.max(p.a, a) > 0)) w.openings.push({ a, b, type: "window" });
    }
    w.openings.sort((p, q) => p.a - q.a);
  }
  return out;
}

/** すき間が、窓か扉か、ただの通り抜けか、開口でないかを決める。 */
function openingType(f, a, b, d0, d1, { ev, arcs, winLayers, doorLayers, wallLayers, mixed, between, strict = false, doors, owner, fi }) {
  const w = b - a;
  if (w < 250) return "gap"; // 目地・小さなすき間
  const mine = (o) => o.fi === fi && o.d > d0 - 150 && o.d < d1 + 150 && o.a > a - 150 && o.b < b + 150;
  const sum = doors.reduce((n, o) => n + (mine(o) ? o.b - o.a : 0), 0);
  if (sum > w * (strict ? 0.75 : 0.3)) return "door";
  const pts = boxCorners(f, a, b, d0 - 30, d1 + 30);
  let along = 0, full = 0, win = 0, door = 0, leaf = 0, curve = 0;
  for (const l of ev.find(...bboxOf(pts, w * 0.2 + 200))) {
    const s1 = l.x1 * f.c + l.y1 * f.n, s2 = l.x2 * f.c + l.y2 * f.n, e1 = -l.x1 * f.n + l.y1 * f.c, e2 = -l.x2 * f.n + l.y2 * f.c;
    const own = owner.get(l.i); // ほかの扉のものと分かっている線は、証拠にしない
    if (own && !mine(own)) continue;
    const lo = Math.min(s1, s2), hi = Math.max(s1, s2), el = Math.min(e1, e2), eh = Math.max(e1, e2);
    const inBand = el >= d0 - 40 && eh <= d1 + 40;
    const cover = Math.min(hi, b) - Math.max(lo, a);
    if (inBand && eh - el < 5 && cover > w * 0.35) {
      along += 1;
      if (cover > w * 0.85) full += 1;
      if (winLayers.has(l.layer)) win += cover / w;
    }
    if (doorLayers.has(l.layer) && lo > a - w - 100 && hi < b + w + 100 && eh > d0 - 60 && el < d1 + 60) door += 1;
    // 開いた扉の1枚: 開口の端から、壁に直角に、開口の幅(片開き)か半分(両開き)だけ延びる線
    if (hi - lo < 60 && eh - el > 350 && (Math.abs(lo - a) < 260 || Math.abs(hi - b) < 260) && eh - el > w * 0.33 && eh - el < w * 1.15 + 60 && (Math.abs(el - d1) < 200 || Math.abs(eh - d0) < 200 || (el < d1 && eh > d1 + 300) || (eh > d0 && el < d0 - 300)) && (mixed || !wallLayers.has(l.layer))) leaf += 1;
    // 扉の円弧が、短い線に分けて描かれているとき: 開口のわきの、斜めの短い線の数を数える
    if (l.len < 420 && Math.min(l.a, Math.abs(l.a - 90), 180 - l.a) > 8 && (el > d1 || eh < d0) && lo > a - 60 && hi < b + 60) curve += 1;
  }
  let arc = false;
  for (const c of arcs.find(...bboxOf(pts, 120))) {
    const s = c.x * f.c + c.y * f.n, d = -c.x * f.n + c.y * f.c;
    if ((Math.abs(s - a) < 130 || Math.abs(s - b) < 130) && d > d0 - 130 && d < d1 + 130 && c.r < w * 1.25 + 80) arc = true;
  }
  if (strict) return win >= 1.5 ? "window" : null; // 扉は、円弧から決めた扉(上の doors)だけ
  if (between && w > 700 && full < 2 && !(arc && leaf > 0)) return null;
  if (win >= 1 && door === 0) return "window";
  if (door > 0 || leaf > 0 || arc || curve >= 4) return "door";
  if (along >= 3) return "window"; // 枠とガラスの線が、すき間を渡っている
  if (along >= 1) return w <= 1500 || full >= 2 ? "door" : null; // 引戸・三方枠・大きな点検口
  return w <= 2100 ? "open" : null; // 何も描かれていない広いすき間は、廊下など
}
