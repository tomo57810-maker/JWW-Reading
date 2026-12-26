// 線の編集の計算(複線・コーナー・伸縮・切断)。Jw_cadの同じ名前のコマンドに合わせる。座標は用紙mm。
// どれも、元の図形は変えず、新しい図形を返す。

const EPS = 1e-9;
const rad = (d) => (d * Math.PI) / 180;
const norm360 = (d) => ((d % 360) + 360) % 360;

export const isLineKind = (e) => e?.type === "LINE" || e?.type === "ARC" || e?.type === "CIRCLE";

const angleAt = (e, p) => norm360((Math.atan2(p.y - e.center_y, p.x - e.center_x) * 180) / Math.PI);
const spanOf = (e) => norm360(e.end_angle - e.start_angle) || 360;
const pointAt = (e, deg) => ({ x: e.center_x + e.radius * Math.cos(rad(deg)), y: e.center_y + e.radius * Math.sin(rad(deg)) });

/** 複線: 図形 e から、指した点 side のある側へ、dist だけ離れた図形。作れなければ null。円・円弧は、同じ中心で半径だけを変える。 */
export function offsetEntity(e, dist, side) {
  if (!(dist > 0)) return null;
  if (e.type === "LINE") {
    const dx = e.x2 - e.x1, dy = e.y2 - e.y1, len = Math.hypot(dx, dy);
    if (len < EPS) return null;
    const s = dx * (side.y - e.y1) - dy * (side.x - e.x1) >= 0 ? 1 : -1; // 線の左側なら +1
    const nx = (-dy / len) * dist * s, ny = (dx / len) * dist * s;
    return { ...e, x1: e.x1 + nx, y1: e.y1 + ny, x2: e.x2 + nx, y2: e.y2 + ny };
  }
  if (e.type === "ARC" || e.type === "CIRCLE") {
    const out = Math.hypot(side.x - e.center_x, side.y - e.center_y) >= e.radius;
    const radius = e.radius + (out ? dist : -dist);
    return radius > EPS ? { ...e, radius } : null;
  }
  return null;
}

/** 両側の複線(作れる側だけ)。 */
export function offsetBoth(e, dist) {
  if (e.type === "LINE") {
    const nx = -(e.y2 - e.y1), ny = e.x2 - e.x1;
    return [1, -1].map((k) => offsetEntity(e, dist, { x: e.x1 + nx * k, y: e.y1 + ny * k })).filter(Boolean);
  }
  if (e.type !== "ARC" && e.type !== "CIRCLE") return [];
  return [offsetEntity(e, dist, { x: e.center_x + e.radius * 2, y: e.center_y }), offsetEntity(e, dist, { x: e.center_x, y: e.center_y })].filter(Boolean);
}

/** 点 p に近い、図形の上の点(線は、延長した上も含む)。 */
export function projectOn(e, p) {
  if (e.type === "LINE") {
    const dx = e.x2 - e.x1, dy = e.y2 - e.y1, l2 = dx * dx + dy * dy;
    if (l2 < EPS) return { x: e.x1, y: e.y1 };
    const t = ((p.x - e.x1) * dx + (p.y - e.y1) * dy) / l2;
    return { x: e.x1 + dx * t, y: e.y1 + dy * t };
  }
  return pointAt(e, angleAt(e, p));
}

/** 2つの図形(延長した線・円)が交わる点。 */
export function crossings(a, b) {
  if (a.type !== "LINE" && b.type === "LINE") return crossings(b, a);
  if (a.type === "LINE" && b.type === "LINE") {
    const ax = a.x2 - a.x1, ay = a.y2 - a.y1, bx = b.x2 - b.x1, by = b.y2 - b.y1;
    const det = ax * by - ay * bx;
    if (Math.abs(det) <= 1e-7 * Math.hypot(ax, ay) * Math.hypot(bx, by)) return []; // 平行
    const t = ((b.x1 - a.x1) * by - (b.y1 - a.y1) * bx) / det;
    return [{ x: a.x1 + ax * t, y: a.y1 + ay * t }];
  }
  if (a.type === "LINE") {
    const f = projectOn(a, { x: b.center_x, y: b.center_y });
    const h = Math.hypot(f.x - b.center_x, f.y - b.center_y);
    if (h > b.radius + 1e-6) return [];
    const len = Math.hypot(a.x2 - a.x1, a.y2 - a.y1) || 1, k = Math.sqrt(Math.max(0, b.radius * b.radius - h * h));
    const ux = (a.x2 - a.x1) / len, uy = (a.y2 - a.y1) / len;
    return [{ x: f.x + ux * k, y: f.y + uy * k }, { x: f.x - ux * k, y: f.y - uy * k }];
  }
  const dx = b.center_x - a.center_x, dy = b.center_y - a.center_y, d = Math.hypot(dx, dy);
  if (d < EPS || d > a.radius + b.radius + 1e-6 || d < Math.abs(a.radius - b.radius) - 1e-6) return [];
  const m = (a.radius * a.radius - b.radius * b.radius + d * d) / (2 * d), h = Math.sqrt(Math.max(0, a.radius * a.radius - m * m));
  const x = a.center_x + (dx * m) / d, y = a.center_y + (dy * m) / d;
  return [{ x: x - (dy * h) / d, y: y + (dx * h) / d }, { x: x + (dy * h) / d, y: y - (dx * h) / d }];
}

const nearestOf = (pts, p) => pts.reduce((best, q) => (!best || Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(best.x - p.x, best.y - p.y) ? q : best), null);

/**
 * 伸縮: 図形 e の、指示した側(click のある側)を残して、点 at まで縮める・伸ばす。できなければ null。
 * 線の端が、at より手前にしかないときは、その端を at まで伸ばす。
 */
export function trimToPoint(e, click, at) {
  if (e.type === "LINE") {
    const p = projectOn(e, at), dx = e.x2 - e.x1, dy = e.y2 - e.y1, len = Math.hypot(dx, dy);
    if (len < EPS) return null;
    const pos = (q) => ((q.x - e.x1) * dx + (q.y - e.y1) * dy) / len;
    const tp = pos(p), side = pos(click) >= tp ? 1 : -1;
    const d1 = (0 - tp) * side, d2 = (len - tp) * side; // 指示した側へ、どれだけ離れているか
    if (Math.max(d1, d2) < 1e-6) return null;
    return d1 >= d2 ? { ...e, x2: p.x, y2: p.y } : { ...e, x1: p.x, y1: p.y };
  }
  if (e.type === "ARC") {
    const a = angleAt(e, at), span = spanOf(e), ta = norm360(a - e.start_angle), tc = norm360(angleAt(e, click) - e.start_angle);
    if (ta > 1e-6 && ta < span) return tc <= ta ? { ...e, end_angle: a } : { ...e, start_angle: a };
    return ta - span <= 360 - ta ? { ...e, end_angle: a } : { ...e, start_angle: a }; // 弧の外: 近いほうの端を伸ばす
  }
  return null;
}

/** 伸縮(基準線まで)。基準線(または、その延長)と交わる点まで。交わらなければ null。 */
export function trimToEntity(e, click, base) {
  const at = nearestOf(crossings(e, base), click);
  return at && trimToPoint(e, click, at);
}

/**
 * コーナー: 2つの線を、交わる点までつなぐ。それぞれ、指示した側が残る。
 * 同じ直線の上にある2本は、1本につなぐ(2つめは null)。つなげなければ null。
 */
export function cornerOf(a, clickA, b, clickB) {
  if (a.type === "LINE" && b.type === "LINE" && !crossings(a, b).length) {
    const len = Math.hypot(a.x2 - a.x1, a.y2 - a.y1) || 1, ux = (a.x2 - a.x1) / len, uy = (a.y2 - a.y1) / len;
    const off = (x, y) => Math.abs((x - a.x1) * uy - (y - a.y1) * ux);
    if (off(b.x1, b.y1) > 0.02 || off(b.x2, b.y2) > 0.02) return null; // 平行で、離れている
    const pts = [[a.x1, a.y1], [a.x2, a.y2], [b.x1, b.y1], [b.x2, b.y2]].map(([x, y]) => ({ x, y, t: (x - a.x1) * ux + (y - a.y1) * uy })).sort((p, q) => p.t - q.t);
    return [{ ...a, x1: pts[0].x, y1: pts[0].y, x2: pts[3].x, y2: pts[3].y }, null];
  }
  const at = nearestOf(crossings(a, b), { x: (clickA.x + clickB.x) / 2, y: (clickA.y + clickB.y) / 2 });
  if (!at) return null;
  const na = trimToPoint(a, clickA, at), nb = trimToPoint(b, clickB, at);
  return na && nb ? [na, nb] : null;
}

/** 切断: 点 at の所で、2つに分ける。端に近すぎる・分けられない図形は null。 */
export function splitEntity(e, at) {
  if (e.type === "LINE") {
    const p = projectOn(e, at), len = Math.hypot(e.x2 - e.x1, e.y2 - e.y1);
    const t = ((p.x - e.x1) * (e.x2 - e.x1) + (p.y - e.y1) * (e.y2 - e.y1)) / (len || 1);
    if (t < 0.05 || t > len - 0.05) return null;
    return [{ ...e, x2: p.x, y2: p.y }, { ...e, x1: p.x, y1: p.y }];
  }
  if (e.type === "ARC") {
    const a = angleAt(e, at), t = norm360(a - e.start_angle);
    if (t < 0.05 || t > spanOf(e) - 0.05) return null;
    return [{ ...e, end_angle: a }, { ...e, start_angle: a }];
  }
  return null;
}

/**
 * 2点目の向き・長さをそろえる(線の「水平・垂直」「傾き」「寸法」)。
 * o: { ortho, angle(度。nullなら自由), length(用紙mm。0なら自由) }
 */
export function constrainLine(a, p, { ortho = false, angle = null, length = 0 } = {}) {
  const vx = p.x - a.x, vy = p.y - a.y;
  let x = vx, y = vy;
  if (ortho || angle !== null) {
    const base = ortho ? [0, 90, 180, 270] : [];
    const dirs = angle === null ? base : ortho ? [...base, ...base.map((d) => d + angle)] : [angle, angle + 180];
    let best = null;
    for (const d of dirs) {
      const ux = Math.cos(rad(d)), uy = Math.sin(rad(d)), t = vx * ux + vy * uy;
      if (!best || t > best.t) best = { t, ux, uy };
    }
    x = best.ux * best.t;
    y = best.uy * best.t;
  }
  const len = Math.hypot(x, y);
  if (length > 0 && len > EPS) {
    x *= length / len;
    y *= length / len;
  }
  return { x: a.x + x, y: a.y + y };
}
