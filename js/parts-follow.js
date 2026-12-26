// 図面の図形を動かしたとき、その図形から起こした3Dの部品(壁・柱・配管)も一緒に動かす。
// 図形の番号(ids)で結びついた部品は、もともと図形についていくので、ここでは扱わない。
import { applyToPoint } from "./edits.js";
import { Grid } from "./wall-recognize.js";

const TOL = 0.12; // 部品の線と図形の線が、重なっているとみなす距離(用紙mm)
const COVER = 0.4; // 部品の線の長さのうち、動かす線が重なっている割合が、これ以上なら、その線から起こした部品とみなす

/** 変換の逆(取り消し用)。 */
export const inverseXf = (xf) => ({ cx: xf.cx + xf.dx, cy: xf.cy + xf.dy, dx: -xf.dx, dy: -xf.dy, theta: -xf.theta, s: 1 / xf.s });

/** 自分の座標を持つ部品か(図形の番号では、ついていかない部品)。 */
const isFree = (p) => Boolean(p.seg || p.poly || p.nodes || p.path || p.rects || p.at);

/** 機器・器具の、平面図での四隅(用紙mm)。 */
export function cornersOf(p, scale) {
  const a = (p.rot * Math.PI) / 180, c = Math.cos(a) / scale, n = Math.sin(a) / scale;
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [(u * p.w) / 2, (v * p.d) / 2]).map(([s, d]) => [p.at[0] + c * s - n * d, p.at[1] + n * s + c * d]);
}

/** 部品のもとになった線(用紙mm)の候補: [[x1,y1,x2,y2], …] */
function linesOf(p, scale) {
  const pairs = (pts, closed) => pts.slice(closed ? 0 : 1).map((q, i) => (closed ? [...pts[(i + pts.length - 1) % pts.length], ...q] : [...pts[i], ...q]));
  if (p.rects) return []; // 天井は、線から起こしたものではない(followers で、部屋の壁と一緒に動かす)
  if (p.at) return pairs(cornersOf(p, scale), true);
  if (p.nodes) return p.edges.map(([a, b]) => [...p.nodes[a], ...p.nodes[b]]);
  if (p.poly) return pairs(p.poly, true);
  if (p.path) return pairs(p.path, p.closed);
  const [x1, y1, x2, y2] = p.seg, L = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / L, uy = (y2 - y1) / L, h = p.thick / scale / 2;
  const out = [];
  let s = 0;
  const solid = (a, b) => {
    if (b - a > 0.5) for (const d of [h, -h]) out.push([x1 + ux * a - uy * d, y1 + uy * a + ux * d, x1 + ux * b - uy * d, y1 + uy * b + ux * d]);
  };
  for (const o of p.openings ?? []) {
    solid(s, o.a / scale);
    s = o.b / scale;
  }
  solid(s, L);
  return out;
}

/** 線 q の長さのうち、grid の線が重なっている長さ。 */
function covered([x1, y1, x2, y2], grid) {
  const L = Math.hypot(x2 - x1, y2 - y1);
  if (L < 1e-6) return 0;
  const ux = (x2 - x1) / L, uy = (y2 - y1) / L, iv = [];
  for (const e of grid.find(Math.min(x1, x2) - TOL, Math.min(y1, y2) - TOL, Math.max(x1, x2) + TOL, Math.max(y1, y2) + TOL)) {
    const d1 = -(e.x1 - x1) * uy + (e.y1 - y1) * ux, d2 = -(e.x2 - x1) * uy + (e.y2 - y1) * ux;
    const s1 = (e.x1 - x1) * ux + (e.y1 - y1) * uy, s2 = (e.x2 - x1) * ux + (e.y2 - y1) * uy;
    if (Math.abs(s2 - s1) < 1e-6 || Math.abs(d2 - d1) > 0.05 * Math.abs(s2 - s1)) continue; // 平行でない線
    if (Math.min(Math.abs(d1), Math.abs(d2)) > TOL) continue;
    const a = Math.max(0, Math.min(s1, s2)), b = Math.min(L, Math.max(s1, s2));
    if (b > a) iv.push([a, b]);
  }
  iv.sort((p, q) => p[0] - q[0]);
  let sum = 0, end = 0;
  for (const [a, b] of iv) {
    if (b <= end) continue;
    sum += b - Math.max(a, end);
    end = b;
  }
  return sum;
}

/** 動かす図形(entities。動かす前の位置)から起こした部品の番号。 */
export function followers(parts, entities, scale) {
  const free = parts.filter(isFree);
  if (!free.length) return [];
  const grid = new Grid(15);
  for (const e of entities) if (e && e.type === "LINE") grid.add(e, Math.min(e.x1, e.x2), Math.min(e.y1, e.y2), Math.max(e.x1, e.x2), Math.max(e.y1, e.y2));
  const moved = new Set(free.filter((p) => {
    const lines = linesOf(p, scale);
    const total = lines.reduce((n, [a, b, c, d]) => n + Math.hypot(c - a, d - b), 0);
    return total > 0 && lines.reduce((n, q) => n + covered(q, grid), 0) >= COVER * total;
  }).map((p) => p.id));
  // 機器・器具: 曲線の記号は、四角の辺に線がないので、中の線が動くなら、一緒に動かす
  for (const p of free) if (p.at && !moved.has(p.id)) {
    const q = cornersOf(p, scale), xs = q.map((v) => v[0]), ys = q.map((v) => v[1]), b = [Math.min(...xs) - TOL, Math.min(...ys) - TOL, Math.max(...xs) + TOL, Math.max(...ys) + TOL];
    let n = 0;
    for (const e of grid.find(...b)) if (Math.min(e.x1, e.x2) >= b[0] && Math.max(e.x1, e.x2) <= b[2] && Math.min(e.y1, e.y2) >= b[1] && Math.max(e.y1, e.y2) <= b[3]) n += 1;
    if (n >= 5) moved.add(p.id);
  }
  // 天井と、ほかの設備図から足した配管・機器(この図面には、もとの線がない)は、まわりの壁の半分以上が動くとき、一緒に動かす
  const mids = parts.filter((p) => p.seg).map((p) => ({ id: p.id, x: (p.seg[0] + p.seg[2]) / 2, y: (p.seg[1] + p.seg[3]) / 2 }));
  for (const p of free) if (p.rects || (p.sheet && !moved.has(p.id))) {
    const pts = p.rects?.flat() ?? p.nodes ?? [p.at], m = (p.rects ? 500 : 3000) / scale, xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const x0 = Math.min(...xs) - m, x1 = Math.max(...xs) + m, y0 = Math.min(...ys) - m, y1 = Math.max(...ys) + m;
    const near = mids.filter((q) => q.x > x0 && q.x < x1 && q.y > y0 && q.y < y1);
    if (near.length && near.filter((q) => moved.has(q.id)).length >= near.length / 2) moved.add(p.id);
  }
  return free.filter((p) => moved.has(p.id)).map((p) => p.id);
}

const r6 = (v) => Math.round(v * 1e6) / 1e6; // 取り消したときに、もとの値へぴったり戻るように丸める

/** 部品を、図形と同じように動かした、新しい部品を返す。高さ(z)は変えない。 */
export function movePart(p, xf) {
  const pt = ([x, y]) => {
    const q = applyToPoint(xf, x, y);
    return [r6(q.x), r6(q.y)];
  };
  const out = { ...p };
  if (p.seg) {
    out.seg = [...pt(p.seg.slice(0, 2)), ...pt(p.seg.slice(2))];
    out.openings = p.openings?.map((o) => ({ ...o, a: r6(o.a * xf.s), b: r6(o.b * xf.s) }));
  }
  for (const k of ["poly", "nodes", "path"]) if (p[k]) out[k] = p[k].map(pt);
  if (p.rects) out.rects = p.rects.map((q) => q.map(pt));
  if (p.steps) out.steps = p.steps.map((q) => q.map(pt));
  if (p.at) Object.assign(out, { at: pt(p.at), rot: r6(p.rot + (xf.theta * 180) / Math.PI), w: r6(p.w * xf.s), d: r6(p.d * xf.s) });
  if (!p.nodes && p.thick > 0) out.thick = r6(p.thick * xf.s);
  return out;
}

/** 図面から起こした壁・柱(ズレを調べる対象)。 */
const wallsOf = (parts) => parts.filter((p) => p.auto && (p.seg || p.poly));
const fitOf = (walls, entities, scale) => (walls.length ? followers(walls, entities, scale).length / walls.length : 1);
const FIT_OK = 0.6, FIT_NG = 0.5;

/** 起こし直した壁と、いまの部品の壁を、長さ・向き・厚みで突き合わせ、いちばん多く一致する動かし方を選ぶ。 */
function offsetByVote(walls, now) {
  const info = ([x1, y1, x2, y2], thick) => {
    const L = Math.hypot(x2 - x1, y2 - y1);
    return { x: (x1 + x2) / 2, y: (y1 + y2) / 2, L, a: ((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI + 360) % 180, thick };
  };
  const A = walls.filter((p) => p.seg).map((p) => info(p.seg, p.thick)), B = now.map((w) => info([w.x1, w.y1, w.x2, w.y2], w.thick));
  const votes = new Map();
  for (const p of A) for (const q of B) {
    const da = Math.abs(p.a - q.a);
    if (Math.abs(p.L - q.L) > 0.03 || Math.abs(p.thick - q.thick) > 1 || Math.min(da, 180 - da) > 0.1) continue;
    const dx = q.x - p.x, dy = q.y - p.y, key = `${Math.round(dx * 5)},${Math.round(dy * 5)}`;
    const v = votes.get(key) ?? { n: 0, dx: 0, dy: 0 };
    v.n += 1;
    v.dx += dx;
    v.dy += dy;
    votes.set(key, v);
  }
  const best = [...votes.values()].sort((p, q) => q.n - p.n)[0];
  return best && best.n >= 3 ? { cx: 0, cy: 0, dx: best.dx / best.n, dy: best.dy / best.n, theta: 0, s: 1 } : null;
}

/**
 * 3Dの壁が図面とずれているかを調べ、直し方を返す。ずれていない・直し方が分からないときは null。
 *   { type: "drawing", ops: [{ ids, xf }] }  図面だけが動いた: 図面を元の位置へ戻す(色などの、ほかの編集は残る)
 *   { type: "parts", xf }                    それ以外: 部品を図面に合わせる
 * recognize: いまの図面から壁を読み取る関数(必要なときだけ呼ぶ)
 */
export function planRealign({ parts, edits, scale, recognize }) {
  const walls = wallsOf(parts);
  if (walls.length < 3 || fitOf(walls, edits.entities, scale) >= FIT_NG) return null;
  // 図面の大部分を動かした操作を、新しいほうから順にさかのぼり、壁も同じだけ動かすと重なるかを見る
  const bulk = edits.ops.map((op, k) => ({ op, k })).filter(({ op }) => op.type === "xform" && !op.partIds && op.ids.length >= edits.baseCount * 0.1);
  for (let i = bulk.length - 1; i >= 0; i--) {
    const seq = bulk.slice(i);
    if (fitOf(walls.map((p) => seq.reduce((q, { op }) => movePart(q, op.xf), p)), edits.entities, scale) < FIT_OK) continue;
    return {
      type: "drawing",
      ops: seq.reverse().map(({ op, k }) => {
        const later = edits.ops.slice(k + 1).flatMap((o) => o.newIds ?? []); // 動かしたあとに描き足した図形も、一緒に戻す
        return { ids: [...new Set([...op.ids, ...later])], xf: inverseXf(op.xf) };
      }),
    };
  }
  const xf = offsetByVote(walls, recognize());
  return xf && fitOf(walls.map((p) => movePart(p, xf)), edits.entities, scale) >= FIT_OK ? { type: "parts", xf } : null;
}

/** 自分の座標を持つ部品か(ズレを直すときに動かす対象)。 */
export const isMovable = isFree;
