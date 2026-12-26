// 電気図(電灯・コンセント・弱電・拡声・火災報知)・計装図・プロット図・物品図から、壁や天井に付く小さな物と、実験台・家具を読む。
//   コンセント・LAN・電話・テレビ・スイッチ・照明・スピーカー・感知器・無線AP・リモコン・ガスコックと、「名前・W・D・H」の書いてある家具。
//   レイヤ名によらず、図記号の形(JIS C 0303 の形)と実寸の大きさで決める。図面の記号は、実物より大きく描いてあるので、大きさは実物の値にして、いちばん近い壁の面に付ける。
// 長さは実寸mm。向き rot は、mep-equip.js と同じ(前が図面の上を向くとき0)。
import { angleOf, boxOf, Field, findRects, within } from "./mep-equip.js";
import { readTexts } from "./mep-symbols.js";

/** 取り付け高さ(床から中心まで)の、ふつうの値。図面に「H:1300」などがあれば、それを使う。 */
export const ELEC_Z = { outlet: 300, lan: 300, tel: 300, tv: 300, switch: 1300, remote: 1300, remoteHigh: 1500, gascock: 100, speakerW: 2300 };
const mid = (a, b) => (a + b) / 2, hyp = Math.hypot;

/** 壁と柱の、面(線分と、外向きの向き)。 */
function facesOf(walls, columns, K) {
  const out = [];
  const put = (x1, y1, x2, y2, nx, ny) => out.push({ x1, y1, len: hyp(x2 - x1, y2 - y1), ux: (x2 - x1) / (hyp(x2 - x1, y2 - y1) || 1), uy: (y2 - y1) / (hyp(x2 - x1, y2 - y1) || 1), nx, ny });
  for (const w of walls) {
    const x1 = w.x1 * K, y1 = w.y1 * K, x2 = w.x2 * K, y2 = w.y2 * K, L = hyp(x2 - x1, y2 - y1), t = (w.thick ?? 100) / 2;
    if (L < 60) continue;
    const nx = -(y2 - y1) / L, ny = (x2 - x1) / L;
    for (const s of [1, -1]) put(x1 + nx * t * s, y1 + ny * t * s, x2 + nx * t * s, y2 + ny * t * s, nx * s, ny * s);
  }
  for (const c of columns) {
    const p = c.poly.map(([x, y]) => [x * K, y * K]), cx = p.reduce((n, q) => n + q[0], 0) / p.length, cy = p.reduce((n, q) => n + q[1], 0) / p.length;
    p.forEach(([x1, y1], i) => {
      const [x2, y2] = p[(i + 1) % p.length], L = hyp(x2 - x1, y2 - y1);
      if (L < 60) return;
      let nx = -(y2 - y1) / L, ny = (x2 - x1) / L;
      if ((mid(x1, x2) - cx) * nx + (mid(y1, y2) - cy) * ny < 0) [nx, ny] = [-nx, -ny];
      put(x1, y1, x2, y2, nx, ny);
    });
  }
  return out;
}

/** 点から、いちばん近い壁の面。dir: 壁のある向き(分かっているとき)。 */
function faceNear(faces, x, y, reach, dir = null) {
  let best = null;
  for (const back of [30, dir ? 60 : 130]) if (!best) for (const f of faces) {
    if (dir && -(f.nx * dir[0] + f.ny * dir[1]) < 0.7) continue;
    const dx = x - f.x1, dy = y - f.y1, t = dx * f.ux + dy * f.uy, v = dx * f.nx + dy * f.ny;
    if (v < -back || v > reach || t < -120 || t > f.len + 120) continue;
    const d = Math.abs(v) + Math.max(0, -t, t - f.len) * 2 + (v < 0 ? 60 : 0);
    if (!best || d < best.d) best = { f, d, v, t: Math.max(0, Math.min(f.len, t)) };
  }
  return best;
}

/** 平行な線の組か。戻り値: 線の向き(度、0〜180)か null。 */
const angOf = (s) => (((Math.atan2(s.y2 - s.y1, s.x2 - s.x1) * 180) / Math.PI) % 180 + 180) % 180;
const near180 = (a, b, tol = 6) => Math.min(Math.abs(a - b), 180 - Math.abs(a - b)) < tol;

/** 丸の中の線から、何の記号かを決める。 */
function readCircle(c, segs, inner) {
  const r = c.r, L = segs.map((s) => ({ s, a: angOf(s), len: s.len }));
  if (inner.length) {
    const q = inner.find((i) => i.r > r * 0.25 && i.r < r * 0.62);
    if (!q) return null;
    const fill = segs.filter((s) => hyp(mid(s.x1, s.x2) - c.x, mid(s.y1, s.y2) - c.y) < q.r && s.len < q.r * 2.1).length;
    return { type: fill >= 3 ? "tel" : "tv" };
  }
  // 正三角形: スピーカー
  if (r >= 110 && r <= 320) {
    const tri = L.filter((q) => q.len > r * 1.2 && q.len < r * 1.85);
    if (tri.length >= 3) {
      const a = [...new Set(tri.map((q) => Math.round(q.a / 10) * 10 % 180))];
      if (a.length === 3 && a.every((v) => a.filter((w) => w !== v).every((w) => near180(Math.abs(v - w), 60, 12) || near180(Math.abs(v - w), 120, 12)))) return { type: "speaker" };
    }
  }
  // 平行な弦2本(中心をはさんで対称)
  const off = (s) => { const a = (angOf(s) * Math.PI) / 180; return -(mid(s.x1, s.x2) - c.x) * Math.sin(a) + (mid(s.y1, s.y2) - c.y) * Math.cos(a); };
  const long = L.filter((q) => q.len > r * 1.25).map((q) => ({ ...q, off: off(q.s) }));
  const even = L.filter((q) => near180(q.a, L[0]?.a ?? 0)).length;
  // 平行線で塗った小さい丸: スイッチ
  if (r >= 38 && r <= 130 && L.length >= 3 && even === L.length && L.length <= 14 && !(L.length === 2)) return { type: "switch" };
  if (r < 80 || r > 270) return null;
  for (const p of long) for (const q of long) {
    if (p === q || p.off >= q.off || !near180(p.a, q.a) || Math.abs(p.off + q.off) > r * 0.22 || q.off - p.off < r * 0.4 || q.off - p.off > r * 1.3) continue;
    if (Math.abs(p.off) < r * 0.15) continue;
    // 弦と直角の短い線がある側に、壁がある
    const a = (p.a * Math.PI) / 180, marks = L.filter((k) => near180(k.a, (p.a + 90) % 180) && k.len < r * 1.5).map((k) => (mid(k.s.x1, k.s.x2) - c.x) * Math.cos(a) + (mid(k.s.y1, k.s.y2) - c.y) * Math.sin(a));
    const m = marks.length ? marks.reduce((n, v) => n + v, 0) / marks.length : 0;
    const slant = L.some((k) => !near180(k.a, p.a) && !near180(k.a, (p.a + 90) % 180) && k.len > r * 0.3); // 斜線で塗った物は、保安回路
    return { type: "outlet", dir: Math.abs(m) > r * 0.4 ? [Math.cos(a) * Math.sign(m), Math.sin(a) * Math.sign(m)] : null, marked: marks.length > 0, em: slant, axis: [Math.cos(a), Math.sin(a)] };
  }
  return null;
}

const FURN = [
  [/^(両[面袖]|片袖|平|OA)?(机|デスク)/, "desk"], [/実験台|作業台|クリーンベンチ台/, "labbench"], [/冷蔵庫|フリーザ|冷凍庫|保冷庫/, "fridge"], [/いす|イス|椅子|チェア|スツール/, "chair"], [/ソファ|ベッド/, "sofa"],
  [/キャビネット|ロッカー|書庫|書棚|本棚|棚|ラック|ボックス|ワゴン|収納|金庫|パーティション|ホワイトボード|キャビ/, "cabinet"], [/机|デスク|テーブル|台$/, "desk"],
];
const furnType = (name) => FURN.find(([rx]) => rx.test(name))?.[1] ?? "device";
/** 名前の頭の、番号・印を取る。 */
const plain = (s) => s.replace(/^[*＊・\s]*(\(?\d{1,3}\)|[①-⑳]|\d{1,2}(?=[ぁ-んァ-ヶ一-龠]))?/, "").trim();

/**
 * 小さな物を読む。
 *   only: "remote" なら、リモコンだけ(計装・制御の図面)。plot: プロット図。walls・columns: 用紙mm
 * 戻り値: [{ type, x, y, rot, w, d, z(床から中心まで。なければ種類の値), ceil(天井に付く), … }]
 */
export function recognizeElec(entities, { scale = 100, isVisible = () => true, walls = [], columns = [], bounds = null, only = "", plot = false, lamps = false, field = null } = {}) {
  const f = field ?? new Field(entities, scale, isVisible), K = scale, texts = readTexts(entities, scale, isVisible), faces = facesOf(walls, columns, K), rects = (f.rects ??= findRects(f)), out = [];
  const inside = (x, y) => !bounds || within(bounds, x, y);
  // 近い文字を引く表
  const cell = 1000, grid = new Map();
  for (const t of texts) {
    const k = `${Math.floor(t.cx / cell)},${Math.floor(t.cy / cell)}`, l = grid.get(k);
    if (l) l.push(t);
    else grid.set(k, [t]);
  }
  const textsNear = (x, y, r) => {
    const l = [];
    for (let i = Math.floor((x - r) / cell); i <= Math.floor((x + r) / cell); i++) for (let j = Math.floor((y - r) / cell); j <= Math.floor((y + r) / cell); j++) for (const t of grid.get(`${i},${j}`) ?? []) {
      const d = hyp(Math.max(0, Math.abs(t.cx - x) - (Math.abs(t.uy) < 0.5 ? t.w : t.h) / 2), Math.max(0, Math.abs(t.cy - y) - (Math.abs(t.uy) < 0.5 ? t.h : t.w) / 2));
      if (d <= r) l.push({ t, d });
    }
    return l.sort((p, q) => p.d - q.d);
  };
  const inText = (x, y, r) => textsNear(x, y, r).filter(({ t }) => Math.abs(t.cx - x) < r && Math.abs(t.cy - y) < r).map((q) => q.t);

  /** 壁の面に付ける。付ける壁がなければ null。 */
  const onWall = (o, reach, dir = null, along = 0) => {
    const at = faceNear(faces, o.x, o.y, reach, dir) ?? (dir ? faceNear(faces, o.x, o.y, reach) : null);
    if (!at) return null;
    const { f: q, t } = at, d = o.d ?? 14, u = t + along;
    return Object.assign(o, { x: q.x1 + q.ux * u + (q.nx * d) / 2, y: q.y1 + q.uy * u + (q.ny * d) / 2, rot: angleOf(q.nx, q.ny), d, face: q, along: u });
  };

  // ---- 丸の記号 ----
  const seen = new Set(), circles = [];
  for (const c of f.circles) {
    const k = [c.x, c.y, c.r].map((v) => Math.round(v / 8)).join();
    if (c.r < 38 || c.r > 330 || seen.has(k) || !inside(c.x, c.y)) continue;
    seen.add(k);
    circles.push(c);
  }
  const cgrid = new Map();
  for (const c of circles) {
    const k = `${Math.floor(c.x / 500)},${Math.floor(c.y / 500)}`, l = cgrid.get(k);
    if (l) l.push(c);
    else cgrid.set(k, [c]);
  }
  const roundsNear = (x, y, r) => {
    const l = [];
    for (let i = Math.floor((x - r) / 500); i <= Math.floor((x + r) / 500); i++) for (let j = Math.floor((y - r) / 500); j <= Math.floor((y + r) / 500); j++) for (const c of cgrid.get(`${i},${j}`) ?? []) if (hyp(c.x - x, c.y - y) <= r) l.push(c);
    return l;
  };
  const marks = [];
  for (const c of circles) {
    const same = roundsNear(c.x, c.y, 15).filter((q) => q !== c);
    if (same.some((q) => q.r > c.r)) continue; // 二重丸の、内側の丸
    const segs = f.inside(boxOf(c.x - c.r, c.y - c.r, c.x + c.r, c.y + c.r), c.r * 0.06).filter((s) => hyp(s.x1 - c.x, s.y1 - c.y) < c.r * 1.08 && hyp(s.x2 - c.x, s.y2 - c.y) < c.r * 1.08);
    const word = inText(c.x, c.y, c.r * 0.7).filter((t) => t.h < c.r * 2.2 && t.s.length <= 4).map((t) => t.s).join("");
    let m = null;
    if (word) {
      if (word === "L" && c.r >= 80 && c.r <= 270 && segs.filter((s) => s.len > c.r * 1.2).length < 2) m = { type: "lan" };
      else if (word === "L") m = { type: "lan" };
      else if (word === "S" && c.r <= 260) m = { type: "sensor", ceil: true };
      else if (word === "R" && c.r >= 80 && c.r <= 260) m = { type: "remoteV" };
      else continue;
    } else if (segs.length <= 40) m = readCircle(c, segs, same);
    if (!m || (only === "remote" && m.type !== "remoteV") || (!only && m.type === "remoteV")) continue;
    marks.push({ ...m, x: c.x, y: c.y, r: c.r });
  }

  // 四角で囲んだ・くっついて並ぶ記号は、1つのプレートの列にする
  const plates = marks.filter((m) => ["outlet", "lan", "tel", "tv"].includes(m.type)), used = new Set();
  const boxes = rects.filter((b) => Math.min(b.w, b.h) < 640 && Math.max(b.w, b.h) < 2400).sort((p, q) => p.w * p.h - q.w * q.h), groups = [];
  for (const b of boxes) {
    const l = plates.filter((m) => !used.has(m) && within(b, m.x, m.y, -m.r * 0.5) && Math.min(b.w, b.h) < m.r * 3.4);
    if (!l.length || Math.max(b.w, b.h) > l.length * l[0].r * 3 + 120) continue;
    l.forEach((m) => used.add(m));
    groups.push({ list: l, x: b.cx, y: b.cy, wide: b.w >= b.h });
  }
  for (const m of plates) if (!used.has(m)) groups.push({ list: [m], x: m.x, y: m.y });
  for (const g of groups) {
    const dir = g.list.find((m) => m.dir)?.dir ?? null, r = g.list[0].r;
    const loose = g.list.length === 1 && g.list[0].type === "outlet" && !g.list[0].marked;
    // 壁の印のないコンセント: 天井に付く物(プロット図の天井、リーラーなど)
    const spot = onWall({ x: g.x, y: g.y, d: 12 }, loose ? r * 1.6 : r * 4 + 250, dir);
    if (!spot && dir && !loose) {
      // 近くに、読み取れた壁がない: 記号の、壁の印のある側に置く
      const side = [-dir[1], dir[0]];
      g.list.forEach((m, i) => out.push({ type: m.type, x: g.x + dir[0] * r + side[0] * (i - (g.list.length - 1) / 2) * 76, y: g.y + dir[1] * r + side[1] * (i - (g.list.length - 1) / 2) * 76, rot: angleOf(-dir[0], -dir[1]), w: 70, d: 12, em: m.em, r: m.r, sx: m.x, sy: m.y }));
      continue;
    }
    if (!spot) {
      const up = textsNear(g.x, g.y, 900).some(({ t }) => /天井/.test(t.s));
      for (const m of g.list) if (m.type !== "outlet" || loose) out.push({ type: m.type, x: m.x, y: m.y, rot: 0, w: 70, d: 70, ceil: true, sure: up, em: m.em, r: m.r });
      continue;
    }
    // 並びの順(壁に沿った向き)
    const { face } = spot, along = (m) => m.x * face.ux + m.y * face.uy;
    const list = [...g.list].sort((p, q) => along(p) - along(q) || q.y - p.y);
    list.forEach((m, i) => {
      const s = (i - (list.length - 1) / 2) * 76;
      out.push({ type: m.type, x: spot.x + face.ux * s, y: spot.y + face.uy * s, rot: spot.rot, w: 70, d: 12, em: m.em, r: m.r, face, along: spot.along + s, sx: m.x, sy: m.y, ...(list.length > 1 ? { gang: list.length } : {}) });
    });
  }
  // スイッチ: くっついて並ぶ丸は、1枚のプレート
  const sw = marks.filter((m) => m.type === "switch"), left = new Set(sw);
  for (const a of sw) {
    if (!left.has(a)) continue;
    const l = [a];
    left.delete(a);
    for (let i = 0; i < l.length; i++) for (const b of [...left]) if (hyp(b.x - l[i].x, b.y - l[i].y) < (a.r + b.r) * 1.25) {
      l.push(b);
      left.delete(b);
    }
    const x = l.reduce((n, m) => n + m.x, 0) / l.length, y = l.reduce((n, m) => n + m.y, 0) / l.length, n = Math.ceil(l.length / 3);
    const spot = onWall({ type: "switch", x, y, w: 24 + 46 * n, d: 12, n: l.length, r: a.r, sx: x, sy: y }, a.r * 2 * l.length + 450);
    if (spot) out.push(spot);
  }
  const remotes = [];
  for (const m of marks) {
    if (m.type === "speaker") {
      out.push({ type: "speaker", x: m.x, y: m.y, rot: 0, w: 220, d: 220, ceil: true });
    } else if (m.type === "sensor") out.push({ type: "sensor", x: m.x, y: m.y, rot: 0, w: 100, d: 100, ceil: true });
    else if (m.type === "remoteV") remotes.push({ type: "remote", x: m.x, y: m.y, w: 120, d: 20, of: "vent" });
  }

  // ---- リモコン(四角・ひし形の中の文字) ----
  for (const t of texts) {
    if (!inside(t.cx, t.cy) || Math.abs(t.uy) > 0.2 && Math.abs(t.ux) > 0.2) continue;
    const of = plot ? { AR: "ac", HR: "vent" }[t.s] : null, any = t.s === "R" || t.s === "SCR" || of;
    if (!any) continue;
    const b = rects.filter((q) => within(q, t.cx, t.cy) && Math.max(q.w, q.h) < Math.max(480, t.h * 4) && Math.min(q.w, q.h) > t.h * 0.9).sort((p, q) => p.w * p.h - q.w * q.h)[0];
    if (b && (of || only === "remote") && Math.max(b.w, b.h) / Math.min(b.w, b.h) < (t.s === "SCR" ? 4 : 1.6)) {
      // 四角の、太く塗った側が、壁
      const side = [["x", b.x0, -1, 0, "v"], ["x", b.x1, 1, 0, "v"], ["y", b.y0, 0, -1, "h"], ["y", b.y1, 0, 1, "h"]].map(([k, at, dx, dy, d]) => ({ dir: [dx, dy], n: f.inside(b, 4).filter((s) => s.dir === d && Math.abs(s[`${k}1`] - at) < Math.min(b.w, b.h) * 0.24 && s.len > Math.min(b.w, b.h) * 0.8).length })).sort((p, q) => q.n - p.n);
      remotes.push({ type: "remote", x: b.cx, y: b.cy, w: t.s === "SCR" ? 180 : 120, d: 20, of: of ?? (t.s === "SCR" ? "center" : "ac"), dir: side[0].n >= 3 && side[0].n > side[1].n * 2 ? side[0].dir : null });
      continue;
    }
    // ひし形: 給湯器のリモコン
    if (t.s === "R" && (only === "remote" || plot)) {
      const l = f.inside(boxOf(t.cx - 320, t.cy - 320, t.cx + 320, t.cy + 320)).filter((s) => s.len > 90 && s.len < 360 && near180(angOf(s) % 90, 45, 3) && Math.abs(hyp(mid(s.x1, s.x2) - t.cx, mid(s.y1, s.y2) - t.cy) - s.len / 2) < 25);
      if (l.length < 4) continue;
      remotes.push({ type: "remote", x: t.cx, y: t.cy, w: 120, d: 20, of: "water", alone: true });
    }
  }
  // 近くに並ぶリモコンは、同じ壁に付ける
  const wait = new Set(remotes);
  for (const a of remotes) {
    if (!wait.has(a)) continue;
    const l = [a];
    wait.delete(a);
    if (!a.alone) for (let i = 0; i < l.length; i++) for (const b of [...wait]) if (!b.alone && hyp(b.x - l[i].x, b.y - l[i].y) < 620) {
      l.push(b);
      wait.delete(b);
    }
    const dir = l.find((o) => o.dir)?.dir ?? null, cost = (q, reach) => l.reduce((n, o) => { const h = faceNear([q], o.x, o.y, reach); return n + (h ? h.d : 1e6); }, 0);
    const pick = (list, reach) => list.map((q) => ({ q, c: cost(q, reach) })).sort((p, q) => p.c - q.c)[0];
    let best = dir ? pick(faces.filter((q) => -(q.nx * dir[0] + q.ny * dir[1]) > 0.7), 1100) : null;
    if (!best || best.c >= 1e6) best = pick(faces, 1500);
    for (const o of l) {
      const h = best && faceNear([best.q], o.x, o.y, 1500), sx = o.x, sy = o.y;
      const q = h ? best.q : null, spot = q ? { ...o, x: q.x1 + q.ux * h.t + q.nx * 10, y: q.y1 + q.uy * h.t + q.ny * 10, rot: angleOf(q.nx, q.ny), face: q, along: h.t } : onWall({ ...o }, 1500);
      if (!spot) continue;
      const { dir: _d, alone: _a, ...rest } = spot;
      out.push({ ...rest, sx, sy });
    }
  }

  if (only !== "remote") {
    // ---- 天井の物: 照明・感知器・無線AP・熱線センサ ----
    if (lamps) out.push(...findLamps(f, faces, inside));
    for (const t of texts) {
      if (!inside(t.cx, t.cy) || !["S", "AP"].includes(t.s)) continue;
      const b = rects.filter((q) => within(q, t.cx, t.cy) && Math.max(q.w, q.h) < (t.s === "AP" ? 700 : 420) && Math.min(q.w, q.h) > t.h * 1.05).sort((p, q) => p.w * p.h - q.w * q.h)[0];
      if (b && t.s === "AP") out.push({ type: "wap", x: b.cx, y: b.cy, rot: 0, w: 220, d: 220, ceil: true });
      else if (b && b.w / b.h < 1.6 && b.h / b.w < 1.6) out.push({ type: "sensor", x: b.cx, y: b.cy, rot: 0, w: 100, d: 100, ceil: true });
      else if (t.s === "S") {
        // 下向きの三角の中の S: 熱線センサ
        const l = f.inside(boxOf(t.cx - 420, t.cy - 420, t.cx + 420, t.cy + 420)).filter((s) => s.len > 150 && s.len < 800 && hyp(mid(s.x1, s.x2) - t.cx, mid(s.y1, s.y2) - t.cy) < s.len * 0.42);
        if (l.some((s) => s.dir === "h") && l.filter((s) => !s.dir && near180(angOf(s), 60, 14)).length && l.filter((s) => !s.dir && near180(angOf(s), 120, 14)).length) out.push({ type: "motion", x: t.cx, y: t.cy, rot: 0, w: 100, d: 100, ceil: true });
      }
    }
    // 熱の感知器: 丸の上を、横線で切った形
    for (const e of entities) if (e?.type === "ARC" && isVisible(e)) {
      const r = (e.radius ?? 0) * K, x = e.center_x * K, y = e.center_y * K, sweep = (((e.end_angle - e.start_angle) % 360) + 360) % 360;
      if (r < 70 || r > 190 || sweep < 215 || sweep > 325 || !inside(x, y)) continue;
      const half = r * Math.sin((((360 - sweep) / 2) * Math.PI) / 180) * 2;
      if (f.inside(boxOf(x - r, y - r, x + r, y + r), 6).some((s) => Math.abs(s.len - half) < 14)) out.push({ type: "sensor", heat: true, x, y, rot: 0, w: 100, d: 100, ceil: true });
    }
    // ---- ガスコック: 「床上:100」の近くの、小さい丸 ----
    if (plot) for (const t of texts) {
      const m = t.s.match(/^床上[::]?(\d{2,4})$/);
      if (!m || !inside(t.cx, t.cy)) continue;
      const c = f.circles.filter((q) => q.r >= 30 && q.r <= 90 && hyp(q.x - t.cx, q.y - t.cy) < 900 && !sw.some((s) => hyp(s.x - q.x, s.y - q.y) < 20)).sort((p, q) => hyp(p.x - t.cx, p.y - t.cy) - hyp(q.x - t.cx, q.y - t.cy))[0];
      if (!c || out.some((o) => o.type === "gascock" && hyp(o.sx - c.x, o.sy - c.y) < 60)) continue;
      out.push(onWall({ type: "gascock", x: c.x, y: c.y, w: 60, d: 110, z: Number(m[1]), sx: c.x, sy: c.y }, 400) ?? { type: "gascock", x: c.x, y: c.y, rot: 0, w: 60, d: 110, z: Number(m[1]) });
    }
    out.push(...furniture(texts, rects, inside, plot));
  }

  // ---- 近くの文字: 高さ・防雨・保安回路 ----
  const small = out.filter((o) => o.sx !== undefined);
  const nearest = (x, y, reach, ok) => small.filter(ok).map((o) => ({ o, d: hyp(o.sx - x, o.sy - y) })).filter((q) => q.d < reach).sort((p, q) => p.d - q.d)[0]?.o;
  for (const t of texts) {
    const h = t.s.match(/^\(?H[::=]?(\d{3,4})\)?$/), wp = /^WP$/.test(t.s), g = /^\(?G\)?$/.test(t.s);
    if (!h && !wp && !g) continue;
    // 文字の幅のぶん、近づけて測る
    const x0 = t.cx - t.w / 2, x1 = t.cx + t.w / 2, x = (o) => Math.max(x0, Math.min(x1, o.sx));
    const o = small.filter((q) => q.type !== "gascock" && (!wp && !g || q.type === "outlet")).map((q) => ({ q, d: hyp(q.sx - x(q), q.sy - t.cy) })).filter((q) => q.d < Math.max(520, (q.q.r ?? 100) * 3.2)).sort((p, q) => p.d - q.d)[0]?.q;
    if (!o) continue;
    for (const q of small) if (q === o || (o.gang && q.gang === o.gang && q.face === o.face && Math.abs(q.along - o.along) < o.gang * 80)) {
      if (h) q.z = Number(h[1]);
      if (wp) q.wp = true;
      if (g) q.em = true;
    }
  }
  // リモコン: スイッチの上なら 1500、なければ 1300。同じ壁で重なる物は、横にずらす
  for (const o of out) if (o.type === "remote" && o.z === undefined) o.z = out.some((q) => q.type === "switch" && hyp(q.x - o.x, q.y - o.y) < 900) ? ELEC_Z.remoteHigh : ELEC_Z.remote;
  const byFace = new Map();
  for (const o of out) if (o.face && o.type !== "gascock") byFace.set(o.face, [...(byFace.get(o.face) ?? []), o]);
  for (const l of byFace.values()) {
    l.sort((p, q) => p.along - q.along);
    for (let i = 1; i < l.length; i++) for (let j = i - 1; j >= 0; j--) {
      const a = l[j], b = l[i];
      if (Math.abs(zOf(a) - zOf(b)) > 130) continue;
      const need = (a.w + b.w) / 2 + 4 - (b.along - a.along);
      if (need > 0) {
        b.along += need;
        b.x += b.face.ux * need;
        b.y += b.face.uy * need;
      }
    }
  }
  return out.map(({ face: _f, along: _a, sx: _x, sy: _y, r: _r, gang: _g, sure: _s, ...o }) => ({ ...o, box: boxOf(o.x - o.w / 2, o.y - o.w / 2, o.x + o.w / 2, o.y + o.w / 2) }));
}
/** 細長い器具(ベースライト): 長さのそろった、近い2本の平行な線。同じ大きさが、いくつもある物だけ。 */
function findLamps(f, faces, inside) {
  const by = new Map(), all = [], out = [];
  for (const s of f.segs) if (s.dir && s.len > 1080 && s.len < 1500) {
    const h = s.dir === "h", a = Math.min(h ? s.x1 : s.y1, h ? s.x2 : s.y2), v = h ? s.y1 : s.x1, k = `${s.dir}|${Math.round(a / 40)}`;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push({ h, a, v, len: s.len });
  }
  for (const [k, l] of by) {
    const [d, i] = k.split("|"), more = [...l, ...(by.get(`${d}|${Number(i) + 1}`) ?? [])];
    for (const p of l) for (const q of more) {
      const gap = Math.abs(q.v - p.v);
      if (p === q || gap < 50 || gap > 330 || Math.abs(p.a - q.a) > 12 || Math.abs(p.len - q.len) > 12) continue;
      const v0 = Math.min(p.v, q.v), b = p.h ? boxOf(p.a, v0, p.a + p.len, v0 + gap) : boxOf(v0, p.a, v0 + gap, p.a + p.len);
      if (inside(b.cx, b.cy)) all.push(Object.assign(b, { kind: `${Math.round(p.len / 30)}|${Math.round(gap / 15)}`, gap, p, q }));
    }
  }
  const count = new Map();
  for (const b of all) count.set(b.kind, (count.get(b.kind) ?? 0) + 1);
  /** 同じ間隔で、3つ以上続いて並んでいるか。 */
  const chain = (b) => all.filter((q) => q !== b && Math.abs(q.gap - b.gap) < 15 && (b.p.h ? Math.abs(q.cx - b.cx) < 15 && Math.abs(Math.abs(q.cy - b.cy) - b.gap) < 15 : Math.abs(q.cy - b.cy) < 15 && Math.abs(Math.abs(q.cx - b.cx) - b.gap) < 15)).length > 0;
  const hit = (b, q) => {
    if ((Math.abs(q.ux) > 0.7) !== b.w > b.h) return null;
    const dx = b.cx - q.x1, dy = b.cy - q.y1, t = dx * q.ux + dy * q.uy, v = dx * q.nx + dy * q.ny;
    return t > 0 && t < q.len && v <= 110 && v > -300 ? { v } : null;
  };
  // 一列に並んだ器具は、途切れのある壁のように見える: 壁の面が器具の幅と同じで、その壁の線の大半を、同じ大きさの器具が占めるなら、壁ではない
  const lampRow = (q) => {
    if (q.row !== undefined) return q.row;
    const on = all.filter((b) => count.get(b.kind) >= 4 && Math.abs((hit(b, q)?.v ?? 9e9) + b.gap / 2) < 12), seen = new Map(on.map((b) => [Math.round((b.w > b.h ? b.cx : b.cy) / 50), b]));
    const long = [...seen.values()].reduce((n, b) => n + b.p.len, 0);
    return (q.row = long > 0 && f.inside(boxOf(Math.min(q.x1, q.x1 + q.ux * q.len) - 5, Math.min(q.y1, q.y1 + q.uy * q.len) - 5, Math.max(q.x1, q.x1 + q.ux * q.len) + 5, Math.max(q.y1, q.y1 + q.uy * q.len) + 5), 6).filter((l) => l.dir && l.len > 60 && (l.dir === "h") === (Math.abs(q.ux) > 0.7)).reduce((n, l) => n + l.len, 0) < long * 1.25);
  };
  const inWall = (b) => faces.some((q) => hit(b, q) && !lampRow(q));
  for (const b of all.sort((p, q) => q.gap - p.gap)) {
    if (count.get(b.kind) < 4 || chain(b) /* 階段の段・棚 */ || out.some((q) => within(q, b.cx, b.cy, 60)) || inWall(b)) continue;
    out.push(b);
  }
  // 1つだけ離れている物は、器具ではない(壁や枠の切れ端)
  return out.filter((b) => out.some((q) => q !== b && q.kind === b.kind && hyp(q.cx - b.cx, q.cy - b.cy) < 5000)).map((b) => ({ type: "light", x: b.cx, y: b.cy, rot: b.w >= b.h ? 0 : 90, w: Math.max(b.w, b.h), d: Math.max(80, b.gap), ceil: true }));
}
const zOf = (o) => o.z ?? ELEC_Z[o.type] ?? 0;

/** 「名前・W1200・D750・H850」と書いた四角(家具・実験台・物品)。プロット図では「1200×1510」と書いた四角も。 */
function furniture(texts, rects, inside, plot) {
  const out = [], W = /^W\s*[=:]?\s*(\d{3,4})$/, num = (rx) => (t) => t.s.match(rx);
  const D = num(/^D\s*[=:]?\s*(\d{2,4})$/), H = num(/^H\s*[=:]?\s*(\d{3,4})$/);
  const cols = texts.filter((t) => !W.test(t.s) && Math.abs(t.uy) < 0.1), rowOf = (t, i, ok) => cols.filter((q) => Math.abs(q.cx - t.cx) < Math.max(t.w, q.w) * 0.6 && Math.abs(t.cy - i * t.h * 1.35 - q.cy) < t.h * 0.75 && ok(q)).sort((p, q) => Math.abs(p.cx - t.cx) - Math.abs(q.cx - t.cx))[0];
  /** 書いてある大きさと合う四角。 */
  const boxFor = (x, y, w, d) => rects.filter((b) => within(b, x, y, 60) && (Math.abs(b.w - w) < w * 0.12 + 20 && Math.abs(b.h - d) < d * 0.15 + 20 || Math.abs(b.h - w) < w * 0.12 + 20 && Math.abs(b.w - d) < d * 0.15 + 20)).sort((p, q) => hyp(p.cx - x, p.cy - y) - hyp(q.cx - x, q.cy - y))[0];
  for (const t of texts) {
    const m = t.s.match(W);
    if (!m || !inside(t.cx, t.cy) || Math.abs(t.uy) > 0.1) continue;
    const d = rowOf(t, 1, D), h = d ? rowOf(t, 2, H) : rowOf(t, 1, H), name = rowOf(t, -1, (q) => /[ぁ-んァ-ヶ一-龠A-Za-z]{2,}/.test(q.s));
    if (!d || !name) continue;
    const w = Number(m[1]), dd = Number(D(d)[1]), b = boxFor(t.cx, mid(t.cy, d.cy), w, dd);
    if (!b) continue;
    const label = plain(name.s), type = furnType(label), wide = Math.abs(b.w - w) <= Math.abs(b.h - w);
    if (/流し|洗面/.test(label) || out.some((o) => o.src === b)) continue;
    out.push({ type, name: label, x: b.cx, y: b.cy, rot: wide ? 0 : 90, w, d: dd, h: h ? Number(H(h)[1]) : undefined, src: b });
  }
  if (plot) for (const t of texts) {
    const m = t.s.match(/^(\d{3,4})\s*[×xX]\s*(\d{3,4})$/);
    if (!m || !inside(t.cx, t.cy)) continue;
    const w = Number(m[1]), d = Number(m[2]);
    if (w < 400 || d < 400) continue;
    const b = boxFor(t.cx, t.cy, w, d);
    if (!b || out.some((o) => o.src === b)) continue;
    const wide = Math.abs(b.w - w) <= Math.abs(b.h - w);
    out.push({ type: "labbench", x: b.cx, y: b.cy, rot: wide ? 0 : 90, w, d, src: b });
  }
  return out.map(({ src: _s, ...o }) => o);
}
