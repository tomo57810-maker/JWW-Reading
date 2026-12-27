// 平面図の単線の配管を読み取り、つながった管(節点と辺の網)にする。
// 配管の描かれ方: 1本の管が、短い線の集まり(一点鎖線を分解したもの)で描かれ、「C」「VC」などの文字の所で切れ、
//   継手の短い直交線・バルブの記号・立管の丸が付く。口径は、引出線つきの文字(例「50、65、100」)で書かれる。
// 手順: ①レイヤ名から系統を決める ②同じ直線の上の切れ端をつなぐ ③継手・記号の短線を除く ④端どうし・T字をつなぐ ⑤口径を文字から読む
// 長さは実寸(mm)で扱い、戻り値の座標は用紙mm。

import { readLegend, readRefSizes, readTexts, copper, symbolReader } from "./mep-symbols.js";
import { liquidFor, odOf, PIPE_OD, PIPE_SYSTEMS } from "./pipe-systems.js";
export { odOf, PIPE_OD, PIPE_SYSTEMS };
const NOT_PIPE = /立上|立下|文字|名称|器具|機器|機番|記号|凡例|シンボル|ハッチ|hatch|寸法|ダクト|duct|据付|湯器|溝|側溝|竪樋|縦樋|樋|目皿|配線|ケーブル|電気|電灯|弱電/i;

export function systemOf(name) {
  if (!name || NOT_PIPE.test(name)) return null;
  return PIPE_SYSTEMS.find((s) => s.rx.test(name)) ?? null;
}

const clean = (t) => (t ?? "").normalize("NFKC").trim();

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

/** 継手の印(管に直交する短い線)を見分ける。となりの管の印と、一直線に並ぶことが多いので、1本の管としてつながないようにする。 */
function markTicks(lines) {
  const grid = new Grid(500), tips = new Grid(300), cand = new Set();
  for (const l of lines) {
    grid.addLine(l, l.x1, l.y1, l.x2, l.y2);
    for (const [x, y] of [[l.x1, l.y1], [l.x2, l.y2]]) tips.add({ x, y, l }, x, y, x, y);
  }
  for (const l of lines) {
    if (l.len > 330 || l.len < 40 || l.corner) continue;
    const mx = (l.x1 + l.x2) / 2, my = (l.y1 + l.y2) / 2;
    if ([...grid.find(mx, my, 40)].some((q) => {
      if (q === l || q.len < l.len || Math.abs(q.ux * l.ux + q.uy * l.uy) > 0.3) return false;
      const t = crossT(l, q), p = project(q, mx, my);
      return t !== null && Math.abs(t - l.len / 2) < l.len * 0.16 && p.t > -20 && p.t < q.len + 20;
    })) cand.add(l);
  }
  // 一点鎖線などの切れ端は、前後に、同じ向きの線が続く
  for (const l of cand) {
    const dash = [[l.x1, l.y1], [l.x2, l.y2]].some(([x, y]) => [...tips.find(x, y, 150)].some((p) => p.l !== l && !cand.has(p.l) && p.l.len > 40 && Math.abs(p.l.ux * l.uy - p.l.uy * l.ux) < 0.03 && project(l, p.x, p.y).off < 6 && Math.hypot(p.x - x, p.y - y) < 150));
    l.tick = !dash;
  }
}

/** 弁・コックの記号(とがった三角)の線を除く。長さの同じ2本が、するどい角度で出会う形は、管にはない。 */
export function dropArrows(lines) {
  const tips = new Grid(200), out = new Set();
  const cand = lines.filter((l) => l.len > 90 && l.len < 650);
  for (const l of cand) for (const [x, y, k] of [[l.x1, l.y1, 1], [l.x2, l.y2, -1]]) tips.add({ x, y, l, ux: l.ux * k, uy: l.uy * k }, x, y, x, y);
  for (const l of cand) for (const [x, y, k] of [[l.x1, l.y1, 1], [l.x2, l.y2, -1]]) for (const p of tips.find(x, y, 4)) {
    if (p.l === l || Math.hypot(p.x - x, p.y - y) > 4 || Math.abs(p.l.len - l.len) > l.len * 0.04) continue;
    const c = p.ux * l.ux * k + p.uy * l.uy * k;
    if (c > 0.35 && c < 0.985) out.add(l).add(p.l);
  }
  return out.size ? lines.filter((l) => !out.has(l)) : lines;
}

/** 同じ直線の上の切れ端を、1本の管につなぐ。texts: 文字の位置と大きさ(文字の所の切れ目をつなぐため)。rounds: 立管の丸(丸の所で切れている管は、丸へつながる)。 */
function mergeRuns(lines, texts, rounds = []) {
  markTicks(lines);
  const marks = new Grid(500);
  rounds.forEach((c) => marks.add(c, c.x, c.y, c.x, c.y));
  const atRound = (x, y) => [...marks.find(x, y, 220)].some((c) => Math.hypot(c.x - x, c.y - y) < c.r + 45);
  // 曲がり角: 向きの違う、長い線の端があるところ。ここでは、すき間を越えてつながない
  const ends = new Grid(500);
  for (const l of lines) if (l.len > 250 || l.corner) for (const [x, y] of [[l.x1, l.y1], [l.x2, l.y2]]) ends.add({ x, y, l }, x, y, x, y);
  const turnsAt = (x, y, l) => [...ends.find(x, y, 30)].some((p) => p.l !== l && Math.hypot(p.x - x, p.y - y) < 30 && Math.abs(p.l.ux * l.uy - p.l.uy * l.ux) > 0.2);
  const groups = new Map();
  for (const l of lines) {
    if (l.tick) continue;
    let a = (Math.atan2(l.uy, l.ux) * 180) / Math.PI;
    if (a < 0) a += 180;
    const k = `${Math.round(a) % 180}${l.style ? `|${l.style}` : ""}`; // 1度きざみ(文字から見つけた管は、線種ごと)
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(l);
  }
  const out = lines.filter((l) => l.tick).map((l) => ({ ...l, parts: 1 }));
  for (const [name, ls] of groups) {
    const deg = parseInt(name, 10);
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
        out.push({ ...mk(x1, y1, x2, y2, [...cur.colors].sort((p, q) => q[1] - p[1])[0][0]), parts: cur.parts, style: ls[0].style });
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
            // 切れ目が、文字の大きさに見合うときだけ、つなぐ
            if (!atRound(ex, ey) && !atRound(sx, sy)) join = [...texts.find(mx, my, 700)].some((p) => {
              const f = Math.abs(p.ux * c + p.uy * n), side = Math.sqrt(1 - Math.min(1, f * f)), along = p.w * f + p.h * side, off = Math.abs(-(p.x - mx) * n + (p.y - my) * c);
              return gap < along + p.h * 2.6 && Math.abs((p.x - mx) * c + (p.y - my) * n) < gap / 2 && off < (p.w * side + p.h * f) / 2 + p.h;
            });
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

/** 点の並びに、円を当てはめる(最小二乗)。 */
function fitCircle(pts) {
  const mx = pts.reduce((n, p) => n + p[0], 0) / pts.length, my = pts.reduce((n, p) => n + p[1], 0) / pts.length;
  let suu = 0, svv = 0, suv = 0, su3 = 0, sv3 = 0;
  for (const [x, y] of pts) {
    const u = x - mx, v = y - my, w = u * u + v * v;
    suu += u * u; svv += v * v; suv += u * v; su3 += u * w; sv3 += v * w;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1) return null;
  const uc = (su3 * svv - sv3 * suv) / (2 * det), vc = (sv3 * suu - su3 * suv) / (2 * det);
  return { x: mx + uc, y: my + vc, r: Math.sqrt(uc * uc + vc * vc + (suu + svv) / pts.length) };
}

/** 短い線に分けて描かれた円・円弧(立管の記号)を見つけ、円にする。使った線は除く。open: 一部が切れた円(管の高さが変わる所の記号)。 */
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
    const ends = (i) => [[tiny[i].x1, tiny[i].y1], [tiny[i].x2, tiny[i].y2]], offOf = (i, c) => Math.max(...ends(i).map(([x, y]) => Math.abs(Math.hypot(x - c.x, y - c.y) - c.r)));
    const accept = (part, { x: cx, y: cy, r }) => {
      // 円のまわりを、どれだけ描いてあるか
      const span = new Set(part.map((i) => Math.floor(((Math.atan2((tiny[i].y1 + tiny[i].y2) / 2 - cy, (tiny[i].x1 + tiny[i].x2) / 2 - cx) / Math.PI + 1) * 12)) % 24));
      part.forEach((k) => used.add(tiny[k]));
      if (!circles.some((c) => Math.hypot(c.x - cx, c.y - cy) < 25)) circles.push({ x: cx, y: cy, r, open: span.size < 22 });
    };
    // 円につながった管の切れ端が混ざっているときは、いちばん外れた線から除いて、やり直す
    let part = group, fit = null;
    for (let k = 0; k < 6 && part.length >= 5; k++) {
      fit = fitCircle(part.flatMap(ends));
      if (!fit) break;
      const off = part.map((i) => offOf(i, fit)), worst = Math.max(...off);
      if (worst <= 4) break;
      fit = null;
      part = part.filter((_, i) => off[i] !== worst);
    }
    if (fit && fit.r >= 25 && fit.r <= 170 && part.length >= group.length * 0.6) {
      accept(part, fit);
      continue;
    }
    // となりの円と、ふれ合って描いてある(管が何本も並ぶ所): 1つずつ見つける
    let left = group, seed = 7;
    const pick = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let round = 0; round < 8 && left.length >= 15; round++) {
      let best = null;
      for (let k = 0; k < 120; k++) {
        const c = fitCircle([0, 1, 2].flatMap(() => ends(left[pick(left.length)])));
        if (!c || !(c.r >= 25 && c.r <= 170)) continue;
        const inn = left.filter((i) => offOf(i, c) < 3);
        if (inn.length >= 12 && (!best || inn.length > best.length)) best = inn;
      }
      const c = best && fitCircle(best.flatMap(ends));
      if (!c || !(c.r >= 25 && c.r <= 170) || best.some((i) => offOf(i, c) > 4)) break;
      const wide = new Set(best.map((i) => Math.floor(((Math.atan2(tiny[i].y1 - c.y, tiny[i].x1 - c.x) / Math.PI + 1) * 12)) % 24)).size;
      if (wide < 14) break; // 半分より少ない: 丸めた角など
      accept(best, c);
      const got = new Set(best);
      left = left.filter((i) => !got.has(i));
    }
  }
  return used.size ? lines.filter((l) => !used.has(l)) : lines;
}

/** 丸めた曲がり角(短い線に分けて描かれた円弧)を、とがった角にもどす。角の両側の管が、1つの点で出会うようにするため。 */
export function sharpenCorners(lines) {
  const tiny = lines.filter((l) => l.len < 70);
  if (tiny.length < 3) return lines;
  const key = (x, y) => `${Math.round(x)},${Math.round(y)}`;
  const at = new Map();
  tiny.forEach((l) => [[l.x1, l.y1], [l.x2, l.y2]].forEach(([x, y]) => {
    const k = key(x, y);
    if (!at.has(k)) at.set(k, []);
    at.get(k).push(l);
  }));
  const near = (x, y, me) => {
    const out = [], cx = Math.round(x), cy = Math.round(y);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const l of at.get(`${cx + i},${cy + j}`) ?? []) if (l !== me && !out.includes(l)) out.push(l);
    return out;
  };
  const used = new Set(), made = [];
  const turn = (a, b) => (Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]) * 180) / Math.PI;
  for (const s of tiny) {
    if (used.has(s)) continue;
    // 端から端まで、同じ向きに少しずつ曲がる並びをたどる
    const chain = [{ l: s, p: [s.x1, s.y1], q: [s.x2, s.y2], u: [s.ux, s.uy] }];
    let sign = 0;
    const grow = (front) => {
      for (;;) {
        const e = front ? chain[0] : chain[chain.length - 1], tip = front ? e.p : e.q;
        const next = near(tip[0], tip[1], e.l).filter((l) => !used.has(l) && !chain.some((c) => c.l === l));
        if (next.length !== 1) return;
        const l = next[0], same = Math.hypot(l.x1 - tip[0], l.y1 - tip[1]) < 3;
        const p = same ? [l.x1, l.y1] : [l.x2, l.y2], q = same ? [l.x2, l.y2] : [l.x1, l.y1];
        const it = front ? { l, p: q, q: p } : { l, p, q };
        it.u = [(it.q[0] - it.p[0]) / l.len, (it.q[1] - it.p[1]) / l.len];
        const a = front ? turn(it.u, e.u) : turn(e.u, it.u);
        if (Math.abs(a) > 35 || Math.abs(a) < 0.5 || (sign && Math.sign(a) !== sign)) return;
        sign = Math.sign(a);
        if (front) chain.unshift(it);
        else chain.push(it);
      }
    };
    grow(false);
    grow(true);
    if (chain.length < 3) continue;
    let sum = 0;
    for (let i = 1; i < chain.length; i++) sum += Math.abs(turn(chain[i - 1].u, chain[i].u));
    if (sum < 20 || sum > 125) continue; // 円・立管の記号は、そのまま
    const A = chain[0], B = chain[chain.length - 1], den = A.u[0] * B.u[1] - A.u[1] * B.u[0];
    if (Math.abs(den) < 0.1) continue;
    const t = ((B.q[0] - A.p[0]) * B.u[1] - (B.q[1] - A.p[1]) * B.u[0]) / den, x = A.p[0] + A.u[0] * t, y = A.p[1] + A.u[1] * t;
    if (!(t > 0) || t > 900) continue;
    chain.forEach((c) => used.add(c.l));
    for (const l of [mk(A.p[0], A.p[1], x, y, s.color), mk(x, y, B.q[0], B.q[1], s.color)]) made.push(Object.assign(l, { corner: true, style: s.style }));
  }
  return used.size ? [...lines.filter((l) => !used.has(l)), ...made] : lines;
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

/** 管と立管の丸から、節点と辺の網を作る。bridge: ほかの管と交差する所で切ってある管を、つなぐ。 */
function buildNets(runs, circles, bridge = false) {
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
  if (bridge) {
    // どこにもつながっていない端から、まっすぐ先(交差する管の向こう)にある、別の管の端
    const tips = new Grid(500);
    runs.forEach((r) => [0, 1].forEach((k) => tips.add({ r, k, x: k ? r.x2 : r.x1, y: k ? r.y2 : r.y1 }, k ? r.x2 : r.x1, k ? r.y2 : r.y1, k ? r.x2 : r.x1, k ? r.y2 : r.y1)));
    for (const r of runs) for (const k of [0, 1]) {
      if (!r.free[k]) continue;
      const x = k ? r.x2 : r.x1, y = k ? r.y2 : r.y1, ux = k ? r.ux : -r.ux, uy = k ? r.uy : -r.uy;
      let best = null;
      for (const p of tips.find(x + ux * 250, y + uy * 250, 400)) {
        if (p.r === r) continue;
        const f = (p.x - x) * ux + (p.y - y) * uy, off = Math.abs(-(p.x - x) * uy + (p.y - y) * ux);
        if (f < 10 || f > 520 || off > 40 || (best && f >= best.f)) continue;
        const crossed = [...grid.find(x + (ux * f) / 2, y + (uy * f) / 2, f / 2 + 60)].some((q) => {
          if (q === r || q === p.r || q.len < 300) return false;
          const t = crossT({ x1: x, y1: y, ux, uy }, q);
          return t !== null && t > 0 && t < f && project(q, x + ux * t, y + uy * t).t > -20 && project(q, x + ux * t, y + uy * t).t < q.len + 20;
        });
        if (crossed) best = { f, p };
      }
      if (!best) continue;
      r.free[k] = best.p.r.free[best.p.k] = false;
      const t = crossT(r, best.p.r);
      if (t !== null && Math.abs(t - (k ? r.len : 0)) < 600) {
        const m = node(r.x1 + r.ux * t, r.y1 + r.uy * t, 2);
        union(m, r.end[k]);
        union(m, best.p.r.end[best.p.k]);
      } else union(r.end[k], best.p.r.end[best.p.k]);
    }
  }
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

/** 「50、65、100」「200φ」「32.Ⓑ」のような口径の文字を、引出線をたどって、管に当てはめる。refSizes: 冷媒の記号(Ⓐなど)ごとの太さ。 */
function readSizes(entities, allEdges, { scale, isVisible, bounds, refSizes = new Map() }) {
  const texts = [], rings = [];
  if (refSizes.size) for (const e of entities) if (e?.type === "CIRCLE" && isVisible(e)) rings.push([e.center_x * scale, e.center_y * scale, e.radius * scale]);
  const ring = (e, h) => {
    const x = ((e.x + (e.end_x ?? e.x)) / 2) * scale, y = e.y * scale;
    return rings.some(([a, b, r]) => r > h * 0.5 && r < h * 2 && Math.hypot(a - x, b - y) < r);
  };
  for (const e of entities) {
    if (!e || e.type !== "TEXT" || !isVisible(e)) continue;
    const t = clean(e.content).replace(/[.、,]$/, "");
    const phi = [...t.matchAll(/(\d{2,4})\s*[φΦø]|[φΦø]\s*(\d{2,4})/g)].map((m) => Number(m[1] ?? m[2]));
    if (refSizes.has(t) && (/[①-⑳]/.test(t) || ring(e, (e.height || 2.5) * scale))) texts.push({ e, nums: [refSizes.get(t).gas], kind: "ref" });
    else if (phi.length && phi.every((v) => v >= 50 && v <= 2000) && t.length < 24) {
      const n = Number(t.match(/[φΦø]\s*[×x]\s*(\d)$/)?.[1] ?? 1);
      texts.push({ e, nums: phi.length === 1 ? new Array(n).fill(phi[0]) : phi, kind: "duct" });
    } else if (/^φ?\d{1,2}\.\d{1,2}\s*[φ/×x・-]+\s*φ?\d{1,2}\.\d{1,2}φ?$/.test(t)) {
      const v = t.match(/\d{1,2}\.\d{1,2}/g).map((q) => copper(Number(q)));
      if (v.every(Boolean)) texts.push({ e, nums: [Math.max(...v)], kind: "ref" });
    } else if (/^\d{2,3}([、,・\/ ]+\d{2,3})*$/.test(t)) {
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
  const lined = new Map(); // 同じ下線の上に並ぶ文字(「32.」「Ⓑ」「Ⓑ」)は、まとめて読む
  const give = (hits, sizes, order = (q) => q) => {
    // 種類(冷媒・ダクト・ほか)ごとに、読む順に当てはめる
    let n = 0;
    for (const kind of ["ref", "duct", undefined]) {
      const hs = hits.filter((q) => q.g.kind === kind), ns = sizes.filter((q) => q.kind === kind);
      if (!hs.length || !ns.length || (hs.length !== ns.length && new Set(ns.map((q) => q.v)).size > 1)) continue;
      order(hs).forEach((q, i) => {
        q.g.edge.nominal = ns[Math.min(i, ns.length - 1)].v;
        n += 1;
      });
    }
    assigned += n;
    return n;
  };
  for (const { e, nums, tag, kind } of texts) {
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
    if (under && (kind || refSizes.size)) {
      const k = under.l;
      if (!lined.has(k)) lined.set(k, { ux, uy, items: [] });
      lined.get(k).items.push({ s: cx * ux + cy * uy, nums, kind, cx, cy, h, w });
      continue;
    }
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
      if (q.g.kind !== kind) return;
      q.g.edge.nominal = nums[i];
      assigned += 1;
    });
  }
  for (const [l, { ux, uy, items }] of lined) {
    items.sort((p, q) => p.s - q.s);
    const sizes = items.flatMap((q) => q.nums.map((v) => ({ v, kind: q.kind })));
    const along = crossing(l).sort((p, q) => (p.x - q.x) * ux + (p.y - q.y) * uy), legs = [];
    for (const [ex, ey] of [[l.x1, l.y1], [l.x2, l.y2]]) for (const q of lines.find(ex, ey, 30)) {
      if (q === l || q.layer !== l.layer || Math.abs(q.ux * l.ux + q.uy * l.uy) > 0.97 || q.len < 90) continue;
      if (Math.min(Math.hypot(q.x1 - ex, q.y1 - ey), Math.hypot(q.x2 - ex, q.y2 - ey)) < 30) legs.push(crossing(q).sort((a, b) => Math.hypot(b.x - ex, b.y - ey) - Math.hypot(a.x - ex, a.y - ey)));
    }
    if ([along, ...legs].some((h) => h.length && give(h, sizes))) continue;
    // 下線に見えたものが、管そのもの(管のすぐ上に書いた口径)
    if (sizes.length !== 1) continue;
    const t = items[0];
    let best = null;
    for (const g of grid.find(t.cx, t.cy, t.h * 2.2 + 100)) {
      if (Math.abs(g.ux * ux + g.uy * uy) < 0.95 || g.kind !== t.kind) continue;
      const p = project(g, t.cx, t.cy);
      if (p.t > -100 && p.t < g.len + 100 && p.off < t.h * 1.8 && (!best || p.off < best.off)) best = { g, off: p.off };
    }
    if (best) {
      best.g.edge.nominal = sizes[0].v;
      assigned += 1;
    }
  }
  return assigned;
}

/** 線の途中に書いた文字(R・D・SA など)の両側にある線: どの線種(レイヤと色)が、管・ダクトか。 */
function findLettered(entities, letters, { scale, isVisible, bounds }) {
  const styles = new Map();
  if (!letters.length) return styles;
  const ends = new Grid(500);
  for (const e of entities) {
    if (!e || e.type !== "LINE" || !isVisible(e) || outside(e, bounds)) continue;
    const l = mk(e.x1 * scale, e.y1 * scale, e.x2 * scale, e.y2 * scale, e.color);
    if (l.len < 60) continue;
    l.style = `${e.layer}|${e.color}`;
    ends.add({ x: l.x1, y: l.y1, ux: l.ux, uy: l.uy, l }, l.x1, l.y1, l.x1, l.y1);
    ends.add({ x: l.x2, y: l.y2, ux: -l.ux, uy: -l.uy, l }, l.x2, l.y2, l.x2, l.y2);
  }
  for (const t of letters) {
    let pick = null;
    for (const [ux, uy, w] of [[t.ux, t.uy, t.w], [-t.uy, t.ux, t.h]]) {
      const side = { 1: null, "-1": null };
      for (const p of ends.find(t.cx, t.cy, w / 2 + t.h * 2.2)) {
        const f = (p.x - t.cx) * ux + (p.y - t.cy) * uy, off = Math.abs(-(p.x - t.cx) * uy + (p.y - t.cy) * ux), k = Math.sign(f) || 1;
        // 文字から遠ざかる向きに、のびる線
        if (off > t.h * 0.5 || Math.abs(f) > w / 2 + t.h * 2 || Math.abs(f) < w * 0.3 || (p.ux * ux + p.uy * uy) * k < 0.98) continue;
        if (!side[k] || Math.abs(f) < side[k].f) side[k] = { f: Math.abs(f), p };
      }
      const got = [side[1], side[-1]].filter(Boolean);
      if (got.length > (pick?.length ?? 0)) pick = got;
    }
    for (const g of pick ?? []) {
      const s = styles.get(g.p.l.style) ?? { n: 0, both: 0, lines: 0, keys: new Map(), layer: g.p.l.style.slice(0, g.p.l.style.lastIndexOf("|")) };
      s.n += 1;
      if (pick.length === 2 && pick[0].p.l.style === pick[1].p.l.style) s.both += 0.5;
      s.keys.set(t.system.key, (s.keys.get(t.system.key) ?? 0) + 1);
      styles.set(g.p.l.style, s);
    }
  }
  // 線の途中にある文字が、1つもない線種や、ほかの線種にくらべて、ごく少ない線種(たまたま文字が重なった、機器や壁の線)は、除く
  const top = new Map();
  for (const s of styles.values()) for (const [k, n] of s.keys) top.set(k, Math.max(top.get(k) ?? 0, s.both ? n : 0));
  for (const e of entities) if (e?.type === "LINE") {
    const s = styles.get(`${e.layer}|${e.color}`);
    if (s) s.lines += 1;
  }
  for (const [k, s] of styles) if (s.both < 1 || (s.n < s.lines * 0.05 && ![...s.keys].some(([q, n]) => n >= top.get(q) * 0.25))) styles.delete(k);
  return styles;
}

/** 文字から見つけた管に、端と端でつながる、同じレイヤの別の色の線を足す(色だけを間違えて描いた所)。 */
function addTouching(lines, rest) {
  const ends = new Grid(200), put = (l) => [[l.x1, l.y1], [l.x2, l.y2]].forEach(([x, y]) => ends.add({ x, y }, x, y, x, y));
  const touch = (x, y) => [...ends.find(x, y, 8)].some((p) => Math.hypot(p.x - x, p.y - y) < 8);
  lines.forEach(put);
  let left = rest;
  for (let pass = 0; pass < 12 && left.length; pass++) {
    const next = left.filter((l) => touch(l.x1, l.y1) || touch(l.x2, l.y2));
    if (!next.length) break;
    next.forEach((l) => {
      lines.push(l);
      put(l);
    });
    const got = new Set(next);
    left = left.filter((l) => !got.has(l));
  }
}

/** 管(辺)ごとに、いちばん近い文字の系統を決める。文字のない網は、fallback の系統(null なら捨てる)。 */
function labelEdges(net, letters, fallback) {
  const E = net.edges, grid = new Grid();
  for (const e of E) {
    const p = net.nodes[e.a], q = net.nodes[e.b];
    e.line = mk(p.x, p.y, q.x, q.y, 0);
    grid.addLine(e, p.x, p.y, q.x, q.y);
    e.system = null;
    e.far = Infinity;
  }
  const queue = [];
  for (const t of letters) {
    let best = null;
    for (const e of grid.find(t.cx, t.cy, t.w + t.h * 2)) {
      const p = project(e.line, t.cx, t.cy), over = Math.max(0, -p.t, p.t - e.line.len);
      if (p.off > t.h * 0.75 || over > t.w / 2 + t.h * 2) continue;
      const d = p.off + over;
      if (!best || d < best.d) best = { e, d };
    }
    if (best && best.d < best.e.far) queue.push({ e: best.e, d: best.d, s: t.system });
  }
  const at = new Map();
  for (const e of E) for (const n of [e.a, e.b]) {
    if (!at.has(n)) at.set(n, []);
    at.get(n).push(e);
  }
  while (queue.length) {
    let k = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i].d < queue[k].d) k = i;
    const { e, d, s } = queue.splice(k, 1)[0];
    if (d >= e.far) continue;
    e.far = d;
    e.system = s;
    for (const n of [e.a, e.b]) for (const f of at.get(n)) {
      const to = d + e.len / 2 + f.len / 2 + (f.run.color === e.run.color ? 0 : 3000); // 線の色が変わる所は、別の管のことが多い
      if (to < f.far) queue.push({ e: f, d: to, s });
    }
  }
  for (const e of E) if (!e.system) {
    e.system = fallback(e);
    e.guess = true; // 文字が付いていない(同じ線種の、ほかの管から決めた)
  }
  net.edges = E.filter((e) => e.system);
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
 * reader: 線の途中の文字 → 系統(mep-symbols.js の symbolReader)。省略すると、この図面の凡例から作る。false なら、文字を使わない。
 * 戻り値: { nets: [{ system, layer, color, nodes: [[x,y]](用紙mm), edges: [[a,b,口径]], risers: [[節点, 口径]], len(実寸mm) }], sized: 口径を読めた数 }
 */
export function recognizePipes(entities, { scale = 100, bounds = null, isVisible = () => true, names = new Map(), picks = null, near = null, minNet = 700, sizes = true, reader = null, refSizes = null } = {}) {
  let list = picks ?? findPipeLayers(entities, { scale, bounds, isVisible, names }).map(({ layer, system }) => ({ layer, system }));
  // 線の途中の文字
  const words = picks || reader === false ? [] : readTexts(entities, scale, isVisible), legend = readLegend(words), read = reader || symbolReader([legend.map]);
  const own = new Set(legend.at), letters = [];
  for (const t of words) {
    const system = !own.has(t) && t.s.length <= 4 ? read(t.s) : null;
    if (system) letters.push({ ...t, system });
  }
  const styles = findLettered(entities, letters, { scale, isVisible, bounds });
  // 名前で配管と分かるレイヤでも、その系統の文字が、ほかのレイヤの線にだけ付いているときは、使わない(レイヤ名と中身が違う図面)
  const lettered = new Map();
  for (const s of styles.values()) for (const k of s.keys.keys()) lettered.set(k, (lettered.get(k) ?? new Set()).add(s.layer));
  if (styles.size) list = list.filter((p) => !lettered.has(p.system.key) || lettered.get(p.system.key).has(p.layer));
  const wanted = new Map(list.map((p) => [p.layer, p]));
  const loose = new Set([...styles].filter(([, s]) => !wanted.has(s.layer)).map(([k]) => k)); // 文字だけから分かった線種
  const looseLayers = new Set([...loose].map((k) => styles.get(k).layer)), spare = [];
  // 文字のない切れ端は、同じ線種のほとんどが1つの系統なら、その系統とみる
  const usual = new Map([...styles].map(([k, s]) => {
    const [key, n] = [...s.keys].sort((p, q) => q[1] - p[1])[0], all = [...s.keys.values()].reduce((p, q) => p + q, 0);
    return [k, n >= all * 0.8 ? letters.find((t) => t.system.key === key).system : null];
  }));
  const LOOSE = "*文字";
  const lines = new Map(), circles = new Map(), rounds = [], bits = [];
  const looseColors = new Set([...loose].map((k) => k.slice(k.lastIndexOf("|") + 1)));
  const texts = new Grid(1000);
  for (const e of entities) {
    if (!e || !isVisible(e)) continue;
    if (e.type === "TEXT") {
      const t = clean(e.content);
      if (!t || t.length > 6) continue;
      const x = ((e.x + (e.end_x ?? e.x)) / 2) * scale, y = ((e.y + (e.end_y ?? e.y)) / 2) * scale;
      const a = ((e.rotation ?? 0) * Math.PI) / 180, h = (e.height || 2.5) * scale;
      texts.add({ x, y, h, w: Math.max(h * 0.6, Math.hypot((e.end_x ?? e.x) - e.x, (e.end_y ?? e.y) - e.y) * scale), ux: Math.cos(a), uy: Math.sin(a) }, x, y, x, y);
      continue;
    }
    if (loose.size && e.type === "CIRCLE" && e.radius * scale >= 25 && e.radius * scale <= 170) {
      // 立管の印とみなすのは、管と同じ色・同じレイヤの丸か、立管のレイヤの丸だけ。ほかの丸(流しの排水口・機器の記号)は、管の端に近くても、立管ではない
      const sure = RISER.test(names.get(e.layer) ?? e.layer) || looseColors.has(String(e.color)) || looseLayers.has(e.layer);
      rounds.push({ x: e.center_x * scale, y: e.center_y * scale, r: e.radius * scale, sure });
    }
    if (loose.size && e.type === "LINE" && RISER.test(names.get(e.layer) ?? e.layer) && !loose.has(`${e.layer}|${e.color}`) && Math.hypot(e.x2 - e.x1, e.y2 - e.y1) * scale < 48) bits.push(mk(e.x1 * scale, e.y1 * scale, e.x2 * scale, e.y2 * scale, e.color));
    if (loose.has(`${e.layer}|${e.color}`) && e.type === "LINE" && !outside(e, bounds)) {
      const l = mk(e.x1 * scale, e.y1 * scale, e.x2 * scale, e.y2 * scale, e.color);
      if (l.len >= 2) {
        l.style = `${e.layer}|${e.color}`;
        if (!lines.has(LOOSE)) lines.set(LOOSE, []);
        lines.get(LOOSE).push(l);
      }
      continue;
    }
    if (looseLayers.has(e.layer) && e.type === "LINE" && !outside(e, bounds)) {
      const l = mk(e.x1 * scale, e.y1 * scale, e.x2 * scale, e.y2 * scale, e.color);
      if (l.len >= 2) spare.push(Object.assign(l, { style: `${e.layer}|${e.color}` }));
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
  if (spare.length) addTouching(lines.get(LOOSE), notLeaders(spare, words));
  if (bits.length) {
    const arcs = [];
    polyCircles(bits, arcs);
    rounds.push(...arcs.map((c) => ({ ...c, sure: true })));
  }
  const merged = [], allRounds = rounds.filter((c) => c.sure), slashed = slashFinder(entities, scale, isVisible);
  // 系統の札を引き出した線・上下の階の図を結ぶ線は、建物の向きから30度・60度などのきりのよい角度で引く。管ではないので除く
  const dirOf = (ux, uy) => ((((Math.atan2(uy, ux) * 180) / Math.PI) % 45) + 45) % 45;
  let facing = null; // 建物の向き(長い線の、いちばん多い向き。45度おき)
  const straight = (runs) => {
    if (facing === null) {
      const by = new Map();
      for (const e of entities) if (e?.type === "LINE" && isVisible(e)) {
        const l = mk(e.x1 * scale, e.y1 * scale, e.x2 * scale, e.y2 * scale), k = Math.round(dirOf(l.ux, l.uy)) % 45;
        if (l.len > 1000) by.set(k, (by.get(k) ?? 0) + l.len);
      }
      facing = [...by].sort((p, q) => q[1] - p[1])[0]?.[0] ?? 0;
    }
    return runs.filter((r) => r.len < 600 || ![15, 30].some((v) => Math.abs(((dirOf(r.ux, r.uy) - facing + 45) % 45) - v) < 1));
  };
  for (const [layer, ls] of lines) {
    const rounds = layer === LOOSE ? joinRounds(loose.size ? allRounds : []) : [...(circles.get(layer) ?? [])];
    const plain = polyCircles(sharpenCorners(dropArrows(ls)), rounds);
    for (let i = rounds.length - 1; i >= 0; i--) if (slashed(rounds[i])) rounds.splice(i, 1);
    const runs = mergeRuns(plain, texts, rounds);
    const tint = new Map();
    for (const r of runs) if (r.len > 600) tint.set(r.color, (tint.get(r.color) ?? 0) + r.len);
    merged.push({ layer, rounds, runs, main: [...tint].sort((p, q) => q[1] - p[1])[0]?.[0] });
  }
  // ほかの系統の色で描かれた長い管は、その系統に入れる(レイヤの入れまちがい)
  for (const m of merged) {
    if (m.layer === LOOSE) continue;
    m.runs = m.runs.filter((r) => {
      if (r.color === m.main) return true;
      if (r.color === 7 && m.main !== undefined) return false; // 黒(白)の線は、枠・引出線・表
      if (r.len < 600) return true;
      const to = merged.filter((q) => q !== m && q.layer !== LOOSE && q.main === r.color);
      if (to.length !== 1) return true;
      to[0].runs.push(r);
      return false;
    });
  }
  const all = [];
  for (const { layer, rounds, runs: raw } of merged) {
    const runs = dropTicks(straight(raw)), net = buildNets(runs, rounds, layer === LOOSE);
    pruneStubs(net);
    const system = wanted.get(layer)?.system ?? null;
    labelEdges(net, letters, (e) => system ?? usual.get(e.run.style) ?? null);
    all.push({ layer, net });
  }
  // 口径の文字を、全部の系統の管と照らし合わせる
  const flat = [];
  for (const { net } of all) {
    for (const e of net.edges) {
      const p = net.nodes[e.a], q = net.nodes[e.b], s = e.system;
      flat.push({ ...mk(p.x, p.y, q.x, q.y, 0), edge: e, drain: s.drain || s.key.startsWith("vent"), kind: s.duct ? "duct" : s.key === "ref" ? "ref" : undefined });
    }
  }
  const pairs = new Map([...(refSizes ?? []), ...readRefSizes(words)]);
  const sized = sizes ? readSizes(entities, flat, { scale, isVisible, bounds, refSizes: pairs }) : 0;
  const nets = [];
  for (const { layer, net: whole } of all) for (const key of new Set(whole.edges.map((e) => e.system.key))) {
    const net = { ...whole, edges: whole.edges.filter((e) => e.system.key === key) }, system = net.edges[0].system;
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
      // 一部が切れた円で、管が通りぬけている所は、高さが少し変わるだけ(どこまで上下するかは、平面図からは分からない)
      const rs = net.risers.filter((c) => c.used && inNet.has(net.find(c.n)) && !(c.open && edges.filter((e) => e.a === net.find(c.n) || e.b === net.find(c.n)).length > 1));
      if (len < (rs.length ? minNet * 0.5 : minNet)) continue;
      // 小さな四角だけの輪は、機器(給湯器など)の外形
      if (len < 4000 && edges.length >= 4 && edges.every((e) => [e.a, e.b].every((n) => edges.filter((f) => f.a === n || f.b === n).length === 2))) continue;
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
      // 高さの変わる所(一部が切れた円。管は通りぬけている)
      const turns = [...new Set(net.risers.filter((c) => c.used && c.open && inNet.has(net.find(c.n)) && index.has(net.find(c.n))).map((c) => id(net.find(c.n))))].filter((n) => !seen.has(n));
      const liq = system.key === "ref" ? Object.fromEntries(E.map((e) => [e[2], [...pairs.values()].find((p) => p.gas === e[2])?.liq ?? liquidFor(e[2])])) : null;
      nets.push({ layer, system, ...(liq ? { liq } : {}), color: [...colors].sort((p, q) => q[1] - p[1])[0][0], nodes, edges: E, risers: R, ...(turns.length ? { turns } : {}), len, known, ...(edges.every((e) => e.guess) ? { guess: true } : {}) });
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

/** 立管の印を描くレイヤの名前。 */
const RISER = /立[上下]|立て?管|竪管/;

/** 中心を、管と違う向きの線がななめに通る丸(ダンパー・壁を通るスリーブの記号)を見分ける。 */
function slashFinder(entities, scale, isVisible) {
  const mids = new Grid(500);
  for (const e of entities) {
    if (!e || e.type !== "LINE" || !isVisible(e)) continue;
    const l = mk(e.x1 * scale, e.y1 * scale, e.x2 * scale, e.y2 * scale, e.color);
    if (l.len < 60 || l.len > 1100) continue;
    const x = (l.x1 + l.x2) / 2, y = (l.y1 + l.y2) / 2;
    mids.add({ x, y, l }, x, y, x, y);
  }
  return (c) => {
    // 十字の線は、機器との接続口の印。ななめの線だけを見る
    return [...mids.find(c.x, c.y, 40)].some((p) => Math.hypot(p.x - c.x, p.y - c.y) < c.r * 0.3 && p.l.len > c.r * 2.15 && p.l.len < c.r * 6 && Math.min(Math.abs(p.l.ux), Math.abs(p.l.uy)) > 0.25);
  };
}

/** 口径などの文字の下線(引出線)を除く。 */
function notLeaders(lines, words) {
  const grid = new Grid(1000);
  for (const t of words) if (/\d/.test(t.s)) grid.add(t, t.cx, t.cy, t.cx, t.cy);
  return lines.filter((l) => l.len < 300 || ![...grid.find((l.x1 + l.x2) / 2, (l.y1 + l.y2) / 2, l.len / 2 + 600)].some((t) => {
    const p = project(l, t.cx, t.cy);
    return Math.abs(l.ux * t.ux + l.uy * t.uy) > 0.99 && p.off > t.h * 0.3 && p.off < t.h * 1.5 && p.t > t.w * 0.25 && p.t < l.len - t.w * 0.25 && l.len < t.w * 3;
  }));
}

/** 同じ中心の円を、1つにする(いちばん大きい半径)。 */
function joinRounds(list) {
  const grid = new Grid(200), out = [];
  for (const c of list) {
    const same = [...grid.find(c.x, c.y, 25)].find((q) => Math.hypot(q.x - c.x, q.y - c.y) < 25);
    if (same) {
      same.r = Math.max(same.r, c.r);
      same.open &&= c.open;
    } else {
      const q = { ...c };
      out.push(q);
      grid.add(q, q.x, q.y, q.x, q.y);
    }
  }
  return out;
}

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
