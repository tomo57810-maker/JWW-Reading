// 図面の図形を動かしたとき、その図形から起こした3Dの部品(壁・柱・配管)も一緒に動かす。
// 図形の番号(ids)で結びついた部品は、もともと図形についていくので、ここでは扱わない。
import { applyToPoint } from "./edits.js";
import { Grid } from "./wall-recognize.js";

const TOL = 0.12; // 部品の線と図形の線が、重なっているとみなす距離(用紙mm)
const COVER = 0.4; // 部品の線の長さのうち、動かす線が重なっている割合が、これ以上なら、その線から起こした部品とみなす

/** 変換の逆(取り消し用)。 */
export const inverseXf = (xf) => ({ cx: xf.cx + xf.dx, cy: xf.cy + xf.dy, dx: -xf.dx, dy: -xf.dy, theta: -xf.theta, s: 1 / xf.s });

/** 自分の座標を持つ部品か(図形の番号では、ついていかない部品)。 */
const isFree = (p) => Boolean(p.seg || p.poly || p.nodes || p.path);

/** 部品のもとになった線(用紙mm)の候補: [[x1,y1,x2,y2], …] */
function linesOf(p, scale) {
  const pairs = (pts, closed) => pts.slice(closed ? 0 : 1).map((q, i) => (closed ? [...pts[(i + pts.length - 1) % pts.length], ...q] : [...pts[i], ...q]));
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
  return free.filter((p) => {
    const lines = linesOf(p, scale);
    const total = lines.reduce((n, [a, b, c, d]) => n + Math.hypot(c - a, d - b), 0);
    return total > 0 && lines.reduce((n, q) => n + covered(q, grid), 0) >= COVER * total;
  }).map((p) => p.id);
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
  if (!p.nodes && p.thick > 0) out.thick = r6(p.thick * xf.s);
  return out;
}
