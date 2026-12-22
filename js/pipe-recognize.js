// 平面図の単線の配管を読み取り、つながった管(節点と辺の網)にする。
// 配管の描かれ方: 1本の管が、短い線の集まり(一点鎖線を分解したもの)で描かれ、「C」「VC」などの文字の所で切れ、
//   継手の短い直交線・バルブの記号・立管の丸が付く。口径は、引出線つきの文字(例「50、65、100」)で書かれる。
// 手順: ①レイヤ名から系統を決める ②同じ直線の上の切れ端をつなぐ ③継手・記号の短線を除く ④端どうし・T字をつなぐ ⑤口径を文字から読む
// 長さは実寸(mm)で扱い、戻り値の座標は用紙mm。

/** 系統ごとの、名前の見分け方と初期値。z: 天井配管のときの中心高さ、zu: 床下配管のときの中心高さ(いずれも床=0、mm)。a: 口径(A)。 */
export const PIPE_SYSTEMS = [
  { key: "vent", name: "通気", rx: /通気|vent/i, a: 50, z: 2600, zu: -350, color: 134, drain: false },
  { key: "waste", name: "雑排水", rx: /雑排|雑用排|実験.*排水|厨房排水/, a: 65, z: -500, zu: -500, color: 92, drain: true },
  { key: "soil", name: "汚水", rx: /汚水|汚物|排水/, a: 100, z: -500, zu: -500, color: 212, drain: true },
  { key: "rain", name: "雨水", rx: /雨水/, a: 100, z: 2700, zu: -500, color: 150, drain: true },
  { key: "hot", name: "給湯", rx: /給湯|湯管|返湯/, a: 20, z: 2700, zu: -250, color: 32, drain: false },
  { key: "water", name: "給水", rx: /給水|上水|井水|市水|中水|雑用水/, a: 25, z: 2700, zu: -250, color: 150, drain: false },
  { key: "gas", name: "ガス", rx: /ガス|ｶﾞｽ|gas/i, a: 20, z: 2800, zu: -200, color: 1, drain: false },
  { key: "fire", name: "消火", rx: /消火|スプリンクラ|ｽﾌﾟﾘﾝｸﾗ/, a: 50, z: 2800, zu: -250, color: 1, drain: false },
  { key: "hvac", name: "冷温水・冷媒", rx: /冷温水|冷水|温水|冷却水|冷媒|蒸気|ドレン/, a: 32, z: 2700, zu: -250, color: 140, drain: false },
];
const NOT_PIPE = /立上|立下|文字|名称|器具|機器|機番|記号|凡例|シンボル|ハッチ|hatch|寸法|ダクト|duct|据付|湯器/i;

/** 呼び径(A) → 外径(mm)。JIS G 3452 の値。 */
export const PIPE_OD = { 10: 17.3, 13: 17.3, 15: 21.7, 20: 27.2, 25: 34.0, 30: 42.7, 32: 42.7, 40: 48.6, 50: 60.5, 65: 76.3, 75: 89.1, 80: 89.1, 100: 114.3, 125: 139.8, 150: 165.2, 200: 216.3, 250: 267.4, 300: 318.5 };
export const odOf = (a) => PIPE_OD[a] ?? Math.max(10, a * 1.1);

export function systemOf(name) {
  if (!name || NOT_PIPE.test(name)) return null;
  return PIPE_SYSTEMS.find((s) => s.rx.test(name)) ?? null;
}

const clean = (t) => (t ?? "").normalize("NFKC").trim();

/** 図面に「床下配管」と書いてあるか。 */
export function isUnderFloor(entities) {
  return entities.some((e) => e && e.type === "TEXT" && /床下配管|床下ﾋﾟｯﾄ|床下ピット/.test(e.content ?? ""));
}

/** 配管らしいレイヤの一覧: [{layer, name, system, len(実寸mm)}] */
export function findPipeLayers(entities, { scale = 100, bounds = null, isVisible = () => true, names = new Map() } = {}) {
  const len = new Map();
  for (const e of entities) {
    if (!e || e.type !== "LINE" || !isVisible(e) || outside(e, bounds)) continue;
    len.set(e.layer, (len.get(e.layer) ?? 0) + Math.hypot(e.x2 - e.x1, e.y2 - e.y1) * scale);
  }
  const out = [];
  for (const [layer, n] of len) {
    const name = names.get(layer) ?? layer;
    const system = systemOf(name);
    if (system && n > 1000) out.push({ layer, name, system, len: n });
  }
  return out.sort((p, q) => q.len - p.len);
}

const outside = (e, b) => Boolean(b) && (Math.max(e.x1, e.x2) < b.x0 || Math.min(e.x1, e.x2) > b.x1 || Math.max(e.y1, e.y2) < b.y0 || Math.min(e.y1, e.y2) > b.y1);

class Grid {
  constructor(cell = 1000) {
    this.cell = cell;
    this.map = new Map();
  }
  add(v, x0, y0, x1, y1) {
    const c = this.cell;
    for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++) for (let j = Math.floor(y0 / c); j <= Math.floor(y1 / c); j++) {
      const k = i * 100003 + j;
      if (!this.map.has(k)) this.map.set(k, []);
      this.map.get(k).push(v);
    }
  }
  /** 斜めの長い線は、通るマスだけに入れる。 */
  addLine(v, x1, y1, x2, y2) {
    const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / this.cell));
    for (let i = 0; i < n; i++) {
      const ax = x1 + ((x2 - x1) * i) / n, ay = y1 + ((y2 - y1) * i) / n, bx = x1 + ((x2 - x1) * (i + 1)) / n, by = y1 + ((y2 - y1) * (i + 1)) / n;
      this.add(v, Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by));
    }
  }
  find(x, y, r) {
    const c = this.cell, out = new Set();
    for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++) for (let j = Math.floor((y - r) / c); j <= Math.floor((y + r) / c); j++) this.map.get(i * 100003 + j)?.forEach((v) => out.add(v));
    return out;
  }
}

/** 点(x,y)から線分rまで: 位置t(実寸mm)と距離。 */
function project(r, x, y) {
  const t = (x - r.x1) * r.ux + (y - r.y1) * r.uy;
  return { t, off: Math.abs(-(x - r.x1) * r.uy + (y - r.y1) * r.ux) };
}

/** 2つの直線の交点の、r上の位置。平行なら null。 */
function crossT(r, q) {
  const den = r.ux * q.uy - r.uy * q.ux;
  if (Math.abs(den) < 0.05) return null;
  return ((q.x1 - r.x1) * q.uy - (q.y1 - r.y1) * q.ux) / den;
}

const mk = (x1, y1, x2, y2, color) => {
  const len = Math.hypot(x2 - x1, y2 - y1) || 1e-9;
  return { x1, y1, x2, y2, len, ux: (x2 - x1) / len, uy: (y2 - y1) / len, color };
};

/** 同じ直線の上の切れ端を、1本の管につなぐ。texts: 文字の位置(文字の所の切れ目をつなぐため)。 */
function mergeRuns(lines, texts) {
  // 曲がり角: 向きの違う、長い線の端があるところ。ここでは、すき間を越えてつながない
  const ends = new Grid(500);
  for (const l of lines) if (l.len > 250) for (const [x, y] of [[l.x1, l.y1], [l.x2, l.y2]]) ends.add({ x, y, l }, x, y, x, y);
  const turnsAt = (x, y, l) => [...ends.find(x, y, 30)].some((p) => p.l !== l && Math.hypot(p.x - x, p.y - y) < 30 && Math.abs(p.l.ux * l.uy - p.l.uy * l.ux) > 0.2);
  const groups = new Map();
  for (const l of lines) {
    let a = (Math.atan2(l.uy, l.ux) * 180) / Math.PI;
    if (a < 0) a += 180;
    const k = Math.round(a) % 180; // 1度きざみ
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(l);
  }
  const out = [];
  for (const [deg, ls] of groups) {
    const best = ls.reduce((p, q) => (q.len > p.len ? q : p));
    let t = Math.atan2(best.uy, best.ux);
    if (Math.abs(deg % 90) === 0 && best.len < 100) t = (deg * Math.PI) / 180;
    const c = Math.cos(t), n = Math.sin(t);
    const S = ls.map((l) => {
      const s1 = l.x1 * c + l.y1 * n, s2 = l.x2 * c + l.y2 * n;
      return { l, d: (-(l.x1 + l.x2) * n + (l.y1 + l.y2) * c) / 2, a: Math.min(s1, s2), b: Math.max(s1, s2) };
    }).sort((p, q) => p.d - q.d);
    let i = 0;
    while (i < S.length) {
      let j = i + 1;
      while (j < S.length && S[j].d - S[j - 1].d < 4 && S[j].d - S[i].d < 10) j++;
      const row = S.slice(i, j).sort((p, q) => p.a - q.a);
      i = j;
      let cur = { a: row[0].a, b: row[0].b, d: row[0].d, w: row[0].b - row[0].a, last: row[0].l, colors: new Map(), parts: 1 };
      const at = (s, d) => [s * c - d * n, s * n + d * c];
      const tint = (o, q) => o.colors.set(q.l.color, (o.colors.get(q.l.color) ?? 0) + (q.b - q.a));
      const close = () => {
        const [x1, y1] = at(cur.a, cur.d), [x2, y2] = at(cur.b, cur.d);
        out.push({ ...mk(x1, y1, x2, y2, [...cur.colors].sort((p, q) => q[1] - p[1])[0][0]), parts: cur.parts });
      };
      tint(cur, row[0]);
      for (let k = 1; k < row.length; k++) {
        const q = row[k], gap = q.a - cur.b;
        let join = gap <= 40;
        if (!join && gap <= 1700) {
          const [ex, ey] = at(cur.b, cur.d), [sx, sy] = at(q.a, q.d);
          const free = !turnsAt(ex, ey, cur.last) && !turnsAt(sx, sy, q.l);
          if (free && gap <= 420) join = true;
          else if (free) {
            const mx = (ex + sx) / 2, my = (ey + sy) / 2;
            join = [...texts.find(mx, my, 700)].some((p) => Math.hypot(p.x - mx, p.y - my) < Math.max(450, gap * 0.4));
          }
        }
        if (join) {
          if (q.b > cur.b) {
            cur.b = q.b;
            cur.last = q.l;
          }
          cur.parts += 1;
          tint(cur, q);
        } else {
          close();
          cur = { a: q.a, b: q.b, d: q.d, last: q.l, colors: new Map(), parts: 1 };
          tint(cur, q);
        }
      }
      close();
    }
  }
  return out;
}

/** 短い線に分けて描かれた円・円弧(立管の記号)を見つけ、円にする。使った線は除く。 */
function polyCircles(lines, circles) {
  const tiny = lines.filter((l) => l.len < 48);
  if (tiny.length < 5) return lines;
  const key = (x, y) => `${Math.round(x)},${Math.round(y)}`;
  const at = new Map();
  tiny.forEach((l, i) => {
    for (const k of [key(l.x1, l.y1), key(l.x2, l.y2)]) {
      if (!at.has(k)) at.set(k, []);
      at.get(k).push(i);
    }
  });
  const seen = new Set(), used = new Set();
  const around = (x, y) => {
    const r = [], cx = Math.round(x), cy = Math.round(y);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) r.push(...(at.get(`${cx + i},${cy + j}`) ?? []));
    return r;
  };
  for (let i = 0; i < tiny.length; i++) {
    if (seen.has(i)) continue;
    const group = [], stack = [i];
    seen.add(i);
    while (stack.length) {
      const k = stack.pop(), l = tiny[k];
      group.push(k);
      for (const j of [...around(l.x1, l.y1), ...around(l.x2, l.y2)]) if (!seen.has(j)) {
        seen.add(j);
        stack.push(j);
      }
    }
    if (group.length < 5) continue;
    // 円の当てはめ(最小二乗)
    const pts = group.flatMap((k) => [[tiny[k].x1, tiny[k].y1], [tiny[k].x2, tiny[k].y2]]);
    const mx = pts.reduce((n, p) => n + p[0], 0) / pts.length, my = pts.reduce((n, p) => n + p[1], 0) / pts.length;
    let suu = 0, svv = 0, suv = 0, su3 = 0, sv3 = 0;
    for (const [x, y] of pts) {
      const u = x - mx, v = y - my, w = u * u + v * v;
      suu += u * u; svv += v * v; suv += u * v; su3 += u * w; sv3 += v * w;
    }
    const det = suu * svv - suv * suv;
    if (Math.abs(det) < 1) continue;
    const uc = (su3 * svv - sv3 * suv) / (2 * det), vc = (sv3 * suu - su3 * suv) / (2 * det);
    const cx = mx + uc, cy = my + vc, r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / pts.length);
    if (!(r >= 25 && r <= 170)) continue;
    if (pts.some(([x, y]) => Math.abs(Math.hypot(x - cx, y - cy) - r) > 4)) continue;
    group.forEach((k) => used.add(tiny[k]));
    if (!circles.some((c) => Math.hypot(c.x - cx, c.y - cy) < 25)) circles.push({ x: cx, y: cy, r });
  }
  return used.size ? lines.filter((l) => !used.has(l)) : lines;
}

/** 管の途中に、中央で直交・交差する短い線(継手・バルブの記号)を除く。 */
function dropTicks(runs) {
  const grid = new Grid();
  runs.forEach((r) => grid.addLine(r, r.x1, r.y1, r.x2, r.y2));
  return runs.filter((r) => {
    if (r.len > 330) return true;
    const mx = (r.x1 + r.x2) / 2, my = (r.y1 + r.y2) / 2;
    for (const q of grid.find(mx, my, 60)) {
      if (q === r || q.len < r.len * 1.2) continue;
      const t = crossT(r, q);
      if (t === null || t < r.len * 0.25 || t > r.len * 0.75) continue;
      const p = project(q, r.x1 + r.ux * t, r.y1 + r.uy * t);
      if (p.t > -45 && p.t < q.len + 45) return false;
    }
    return true;
  });
}

/** 管と立管の丸から、節点と辺の網を作る。 */
function buildNets(runs, circles) {
  const JOIN = 48;
  const grid = new Grid();
  runs.forEach((r) => {
    r.at = [];
    grid.addLine(r, r.x1, r.y1, r.x2, r.y2);
  });
  const nodes = [], parent = [];
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const node = (x, y, rank) => {
    nodes.push({ x, y, rank });
    parent.push(parent.length);
    return nodes.length - 1;
  };
  const union = (a, b) => {
    const p = find(a), q = find(b);
    if (p === q) return;
    if (nodes[p].rank >= nodes[q].rank) parent[q] = p;
    else parent[p] = q;
  };
  const on = (r, t, n) => r.at.push({ t, n });
  const risers = circles.map((c) => ({ ...c, n: node(c.x, c.y, 3), used: false }));
  const rgrid = new Grid();
  risers.forEach((c) => rgrid.add(c, c.x, c.y, c.x, c.y));
  for (const r of runs) {
    r.end = [node(r.x1, r.y1, 0), node(r.x2, r.y2, 0)];
    on(r, 0, r.end[0]);
    on(r, r.len, r.end[1]);
    r.free = [true, true];
  }
  runs.forEach((r) => {
    for (const k of [0, 1]) {
      const x = k ? r.x2 : r.x1, y = k ? r.y2 : r.y1;
      // 立管の丸の、縁または中で終わる
      let hit = null;
      for (const c of rgrid.find(x, y, 220)) {
        const d = Math.hypot(c.x - x, c.y - y);
        if (d < c.r + 45 && (!hit || d < hit.d)) hit = { c, d };
      }
      if (hit) {
        hit.c.used = true;
        hit.c.runs = (hit.c.runs ?? 0) + 1;
        const p = project(r, hit.c.x, hit.c.y);
        hit.c.foot = { x: r.x1 + r.ux * p.t, y: r.y1 + r.uy * p.t };
        r.free[k] = false;
        union(r.end[k], hit.c.n);
        continue;
      }
      for (const q of grid.find(x, y, JOIN)) {
        if (q === r) continue;
        const p = project(q, x, y);
        if (p.off > JOIN || p.t < -JOIN || p.t > q.len + JOIN) continue;
        r.free[k] = false;
        const t = crossT(r, q);
        if (p.t < JOIN || p.t > q.len - JOIN) {
          // 端どうし: 角。直線の交点を、節点にする
          const e = p.t < JOIN ? 0 : 1;
          q.free[e] = false;
          if (t !== null && Math.abs(t - (k ? r.len : 0)) < 160) {
            const m = node(r.x1 + r.ux * t, r.y1 + r.uy * t, 2);
            union(m, r.end[k]);
            union(m, q.end[e]);
          } else union(r.end[k], q.end[e]);
        } else {
          // 管の途中に突き当たる: T字
          const tq = t !== null ? crossT(q, r) : p.t;
          const m = node(q.x1 + q.ux * tq, q.y1 + q.uy * tq, 2);
          on(q, tq, m);
          union(m, r.end[k]);
        }
      }
    }
    // 管の途中にある、立管の丸
    for (const c of risers) {
      if (Math.abs(c.x - r.x1) > r.len + 200 || Math.abs(c.y - r.y1) > r.len + 200) continue;
      const p = project(r, c.x, c.y);
      if (p.off < 15 && p.t > c.r + 45 && p.t < r.len - c.r - 45) {
        c.used = true;
        on(r, p.t, c.n);
      }
    }
  });
  // 管が1本だけの立管は、管の直線の上に置く(記号の中心が、少しずれて描かれていることがある)
  for (const c of risers) if (c.runs === 1 && find(c.n) === c.n) Object.assign(nodes[c.n], c.foot);
  const edges = [];
  const seen = new Set();
  for (const r of runs) {
    const A = r.at.sort((p, q) => p.t - q.t);
    for (let i = 1; i < A.length; i++) {
      const a = find(A[i - 1].n), b = find(A[i].n);
      if (a === b) continue;
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      if (seen.has(k)) continue;
      seen.add(k);
      edges.push({ a, b, len: Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y), run: r, nominal: 0 });
    }
  }
  return { nodes, find, edges, risers };
}

/** 行き止まりの短い切れ端(矢印・記号の残り)を、くり返し除く。 */
function pruneStubs(net) {
  const deg = new Map();
  const isRiser = new Set(net.risers.filter((c) => c.used).map((c) => net.find(c.n)));
  const count = () => {
    deg.clear();
    for (const e of net.edges) for (const n of [e.a, e.b]) deg.set(n, (deg.get(n) ?? 0) + 1);
  };
  for (let pass = 0; pass < 3; pass++) {
    count();
    const n = net.edges.length;
    net.edges = net.edges.filter((e) => {
      const fa = deg.get(e.a) === 1 && !isRiser.has(e.a), fb = deg.get(e.b) === 1 && !isRiser.has(e.b);
      return !(e.len < 170 && (fa || fb));
    });
    if (net.edges.length === n) break;
  }
}

/** 「50、65、100」のような口径の文字を、引出線をたどって、管に当てはめる。 */
function readSizes(entities, allEdges, { scale, isVisible, bounds }) {
  const texts = [];
  for (const e of entities) {
    if (!e || e.type !== "TEXT" || !isVisible(e)) continue;
    const t = clean(e.content);
    if (/^\d{2,3}([、,・\/ ]+\d{2,3})*$/.test(t)) {
      const nums = t.split(/[、,・\/ ]+/).map(Number);
      if (nums.every((v) => PIPE_OD[v])) texts.push({ e, nums });
    } else {
      const m = /^(COA|COB|CO|GV|BV|CV)(\d{2,3})/.exec(t);
      if (m && PIPE_OD[+m[2]]) texts.push({ e, nums: [+m[2]], tag: m[1] });
    }
  }
  if (!texts.length || !allEdges.length) return 0;
  // 引出線: 管のレイヤ以外の、細い線(黒など)。縦・横・斜め
  const lines = new Grid();
  for (const e of entities) {
    if (!e || e.type !== "LINE" || !isVisible(e) || outside(e, bounds)) continue;
    const l = mk(e.x1 * scale, e.y1 * scale, e.x2 * scale, e.y2 * scale, e.color);
    if (l.len < 100 || l.len > 9000) continue;
    l.layer = e.layer;
    lines.addLine(l, l.x1, l.y1, l.x2, l.y2);
  }
  const grid = new Grid();
  for (const g of allEdges) grid.addLine(g, g.x1, g.y1, g.x2, g.y2);
  const crossing = (l) => {
    const hits = [];
    const n = Math.max(1, Math.ceil(l.len / 900)), seen = new Set();
    for (let i = 0; i <= n; i++) for (const g of grid.find(l.x1 + (l.x2 - l.x1) * (i / n), l.y1 + (l.y2 - l.y1) * (i / n), 500)) {
      if (seen.has(g)) continue;
      seen.add(g);
      const t = crossT(l, g);
      if (t === null || t < -70 || t > l.len + 70 || Math.abs(l.ux * g.ux + l.uy * g.uy) > 0.5) continue;
      const tg = crossT(g, l);
      if (tg < -60 || tg > g.len + 60) continue;
      hits.push({ g, x: l.x1 + l.ux * t, y: l.y1 + l.uy * t });
    }
    // 同じ管(同じ直線の上の、となりの辺)に、二重に当たったものは1つにする
    return hits.filter((h, i) => !hits.slice(0, i).some((k) => Math.hypot(k.x - h.x, k.y - h.y) < 12));
  };
  let assigned = 0;
  for (const { e, nums, tag } of texts) {
    const x = e.x * scale, y = e.y * scale, h = (e.height || 2.5) * scale, rot = ((e.rotation ?? 0) * Math.PI) / 180;
    const w = Math.hypot((e.end_x ?? e.x) - e.x, (e.end_y ?? e.y) - e.y) * scale || h * 0.8 * clean(e.content).length;
    const ux = Math.cos(rot), uy = Math.sin(rot);
    const cx = x + (ux * w) / 2, cy = y + (uy * w) / 2;
    if (tag) {
      // 掃除口・バルブの記号の口径: いちばん近い管の端
      let best = null;
      for (const g of grid.find(cx, cy, 900)) {
        if (tag.startsWith("CO") ? !g.drain : g.drain) continue;
        const p = project(g, cx, cy);
        const t = Math.max(0, Math.min(g.len, p.t));
        const d = Math.hypot(g.x1 + g.ux * t - cx, g.y1 + g.uy * t - cy);
        if (d < 900 && (!best || d < best.d)) best = { g, d };
      }
      if (best && !best.g.edge.nominal) best.g.edge.hint = nums[0];
      continue;
    }
    // 文字の下線: 文字と平行で、すぐ下にある線
    let under = null;
    for (const l of lines.find(cx, cy, w / 2 + h * 2)) {
      if (Math.abs(l.ux * ux + l.uy * uy) < 0.99 || l.len < w * 0.5) continue;
      const p = project(l, cx, cy);
      if (p.off > h * 1.6 || p.t < -w * 0.3 || p.t > l.len + w * 0.3) continue;
      const below = -(l.x1 - cx) * uy + (l.y1 - cy) * ux;
      if (below > h * 0.6) continue;
      if (!under || p.off < under.off) under = { l, off: p.off };
    }
    let hits = [];
    if (under) {
      // 下線そのものが管を横切るとき: 文字の向きに、読む順。下線の端から直角に折れた線が横切るとき: 折れ曲がりから遠いほうから、読む順
      const along = crossing(under.l).sort((p, q) => (p.x - q.x) * ux + (p.y - q.y) * uy);
      const legs = [];
      for (const [ex, ey] of [[under.l.x1, under.l.y1], [under.l.x2, under.l.y2]]) {
        for (const l of lines.find(ex, ey, 30)) {
          if (l === under.l || l.layer !== under.l.layer || Math.abs(l.ux * under.l.ux + l.uy * under.l.uy) > 0.2 || l.len < 90) continue;
          if (Math.min(Math.hypot(l.x1 - ex, l.y1 - ey), Math.hypot(l.x2 - ex, l.y2 - ey)) >= 30) continue;
          legs.push(crossing(l).sort((p, q) => Math.hypot(q.x - ex, q.y - ey) - Math.hypot(p.x - ex, p.y - ey)));
        }
      }
      hits = legs.find((q) => q.length === nums.length) ?? along;
    } else if (nums.length === 1) {
      // 引出線がなく、管のすぐ横に書いてある
      let best = null;
      for (const g of grid.find(cx, cy, h * 2.2 + 100)) {
        if (Math.abs(g.ux * ux + g.uy * uy) < 0.95) continue;
        const p = project(g, cx, cy);
        if (p.t > -100 && p.t < g.len + 100 && p.off < h * 1.8 && (!best || p.off < best.off)) best = { g, off: p.off };
      }
      if (best) hits = [{ g: best.g, x: cx, y: cy }];
    }
    if (hits.length === 0 || hits.length !== nums.length) continue;
    hits.forEach((q, i) => {
      q.g.edge.nominal = nums[i];
      assigned += 1;
    });
  }
  return assigned;
}

/** 口径の分かった辺から、つながった辺へ、近い順に広げる。 */
function spreadSizes(edges, fallback) {
  const at = new Map();
  for (const e of edges) for (const n of [e.a, e.b]) {
    if (!at.has(n)) at.set(n, []);
    at.get(n).push(e);
  }
  const dist = new Map();
  let queue = [];
  for (const kind of ["nominal", "hint"]) {
    for (const e of edges) if (e[kind] && !(dist.has(e))) {
      e.nominal = e[kind];
      e.known = kind === "nominal";
      dist.set(e, 0);
      queue.push(e);
    }
  }
  while (queue.length) {
    queue.sort((p, q) => dist.get(p) - dist.get(q));
    const e = queue.shift();
    for (const n of [e.a, e.b]) for (const f of at.get(n)) {
      if (dist.has(f)) continue;
      dist.set(f, dist.get(e) + e.len + f.len);
      f.nominal = e.nominal;
      queue.push(f);
    }
  }
  for (const e of edges) if (!e.nominal) e.nominal = fallback;
}

/**
 * 配管を読み取る。
 * picks: [{layer, system}](省略すると、レイヤ名から自動)。near: {x,y}(用紙mm)を指定すると、その点を通る1つの網だけを返す。
 * 戻り値: { nets: [{ system, layer, color, nodes: [[x,y]](用紙mm), edges: [[a,b,口径]], risers: [[節点, 口径]], len(実寸mm) }], sized: 口径を読めた数 }
 */
export function recognizePipes(entities, { scale = 100, bounds = null, isVisible = () => true, names = new Map(), picks = null, near = null, minNet = 700, sizes = true } = {}) {
  const list = picks ?? findPipeLayers(entities, { scale, bounds, isVisible, names }).map(({ layer, system }) => ({ layer, system }));
  const wanted = new Map(list.map((p) => [p.layer, p]));
  const lines = new Map(), circles = new Map();
  const texts = new Grid(1000);
  for (const e of entities) {
    if (!e || !isVisible(e)) continue;
    if (e.type === "TEXT") {
      const t = clean(e.content);
      if (!t || t.length > 6) continue;
      const x = ((e.x + (e.end_x ?? e.x)) / 2) * scale, y = ((e.y + (e.end_y ?? e.y)) / 2) * scale;
      texts.add({ x, y }, x, y, x, y);
      continue;
    }
    if (!wanted.has(e.layer)) continue;
    if (e.type === "LINE" && !outside(e, bounds)) {
      const l = mk(e.x1 * scale, e.y1 * scale, e.x2 * scale, e.y2 * scale, e.color);
      if (l.len < 2) continue;
      if (!lines.has(e.layer)) lines.set(e.layer, []);
      lines.get(e.layer).push(l);
    } else if (e.type === "CIRCLE") {
      const r = e.radius * scale;
      if (r < 25 || r > 170 || (bounds && (e.center_x < bounds.x0 || e.center_x > bounds.x1 || e.center_y < bounds.y0 || e.center_y > bounds.y1))) continue;
      if (!circles.has(e.layer)) circles.set(e.layer, []);
      const c = { x: e.center_x * scale, y: e.center_y * scale, r };
      // 同心の二重丸は、1つにする
      const same = circles.get(e.layer).find((q) => Math.hypot(q.x - c.x, q.y - c.y) < 25);
      if (same) same.r = Math.max(same.r, r);
      else circles.get(e.layer).push(c);
    }
  }
  const merged = [];
  for (const [layer, ls] of lines) {
    const rounds = [...(circles.get(layer) ?? [])];
    const runs = mergeRuns(polyCircles(ls, rounds), texts);
    const tint = new Map();
    for (const r of runs) if (r.len > 600) tint.set(r.color, (tint.get(r.color) ?? 0) + r.len);
    merged.push({ layer, rounds, runs, main: [...tint].sort((p, q) => q[1] - p[1])[0]?.[0] });
  }
  // ほかの系統の色で描かれた長い管は、その系統に入れる(レイヤの入れまちがい)
  for (const m of merged) {
    m.runs = m.runs.filter((r) => {
      if (r.color === m.main) return true;
      if (r.color === 7 && m.main !== undefined) return false; // 黒(白)の線は、枠・引出線・表
      if (r.len < 600) return true;
      const to = merged.filter((q) => q !== m && q.main === r.color);
      if (to.length !== 1) return true;
      to[0].runs.push(r);
      return false;
    });
  }
  const all = [];
  for (const { layer, rounds, runs: raw } of merged) {
    const { system } = wanted.get(layer);
    const runs = dropTicks(raw);
    const net = buildNets(runs, rounds);
    pruneStubs(net);
    all.push({ layer, system, net });
  }
  // 口径の文字を、全部の系統の管と照らし合わせる
  const flat = [];
  for (const { net, system } of all) {
    for (const e of net.edges) {
      const p = net.nodes[e.a], q = net.nodes[e.b];
      flat.push({ ...mk(p.x, p.y, q.x, q.y, 0), edge: e, drain: system.drain || system.key === "vent" });
    }
  }
  const sized = sizes ? readSizes(entities, flat, { scale, isVisible, bounds }) : 0;
  const nets = [];
  for (const { layer, system, net } of all) {
    // つながったかたまりに分ける
    const comp = new Map();
    const parent = new Map();
    const find = (n) => {
      if (!parent.has(n)) parent.set(n, n);
      while (parent.get(n) !== n) n = parent.get(n);
      return n;
    };
    for (const e of net.edges) parent.set(find(e.a), find(e.b));
    for (const e of net.edges) {
      const k = find(e.a);
      if (!comp.has(k)) comp.set(k, []);
      comp.get(k).push(e);
    }
    for (const edges of comp.values()) {
      const len = edges.reduce((n, e) => n + e.len, 0);
      const inNet = new Set(edges.flatMap((e) => [e.a, e.b]));
      const rs = net.risers.filter((c) => c.used && inNet.has(net.find(c.n)));
      if (len < (rs.length ? minNet * 0.5 : minNet)) continue;
      const fallback = system.a;
      const known = edges.some((e) => e.nominal || e.hint);
      spreadSizes(edges, fallback);
      const index = new Map(), nodes = [];
      const id = (n) => {
        if (!index.has(n)) {
          index.set(n, nodes.length);
          nodes.push([round(net.nodes[n].x / scale), round(net.nodes[n].y / scale)]);
        }
        return index.get(n);
      };
      const colors = new Map();
      const E = edges.map((e) => {
        colors.set(e.run.color, (colors.get(e.run.color) ?? 0) + e.len);
        return [id(e.a), id(e.b), e.nominal];
      });
      const seen = new Set();
      const R = rs.map((c) => [id(net.find(c.n)), Math.max(...edges.filter((e) => e.a === net.find(c.n) || e.b === net.find(c.n)).map((e) => e.nominal), 0) || fallback]).filter(([n]) => !seen.has(n) && seen.add(n));
      nets.push({ layer, system, color: [...colors].sort((p, q) => q[1] - p[1])[0][0], nodes, edges: E, risers: R, len, known });
    }
  }
  if (near) {
    const d = (net) => Math.min(...net.edges.map(([a, b]) => {
      const p = net.nodes[a], q = net.nodes[b];
      const r = mk(p[0], p[1], q[0], q[1]);
      const t = Math.max(0, Math.min(r.len, project(r, near.x, near.y).t));
      return Math.hypot(r.x1 + r.ux * t - near.x, r.y1 + r.uy * t - near.y);
    }));
    const best = nets.map((net) => ({ net, d: d(net) })).sort((p, q) => p.d - q.d)[0];
    return { nets: best && best.d <= (near.tol ?? 3) ? [best.net] : [], sized };
  }
  return { nets, sized };
}

const round = (v) => Math.round(v * 1000) / 1000;

/** 下流にする点から、つながりに沿って勾配(1/n)を付ける。戻り値: 節点ごとの、下流からの上がり(実寸mm)。 */
export function slopeHeights(net, scale, at, ratio) {
  const n = net.nodes.length;
  const near = net.nodes.map(([x, y], i) => [Math.hypot(x - at.x, y - at.y), i]).sort((p, q) => p[0] - q[0])[0][1];
  const adj = Array.from({ length: n }, () => []);
  for (const [a, b] of net.edges) {
    const L = Math.hypot(net.nodes[a][0] - net.nodes[b][0], net.nodes[a][1] - net.nodes[b][1]) * scale;
    adj[a].push([b, L]);
    adj[b].push([a, L]);
  }
  const dist = new Array(n).fill(Infinity), done = new Array(n).fill(false);
  dist[near] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0) break;
    done[u] = true;
    for (const [v, L] of adj[u]) if (dist[u] + L < dist[v]) dist[v] = dist[u] + L;
  }
  return dist.map((d) => (d === Infinity ? 0 : Math.round((d / ratio) * 10) / 10));
}
