// 建築図の一式(平面詳細図・天井伏図・建具表・矩計図・断面図)から、いまの図面の3Dに使う寸法を読み取る。
//   どの図面を使うかは、名前(種類・階・改修前/後)で決める。位置は、部屋番号の文字の並びで合わせる(階のちがう図面とは、部屋番号が合わないので、まちがえない)。
// 長さは、ことわりのない限り実寸(mm)。
import { readFigures, readHardware, readSash, readTrim } from "./joinery.js";
import { mirrorFigure } from "./figure.js";
import { alignWalls, dropOutside, mergeWalls } from "./wall-merge.js";
import { findColumns, recognizeWalls } from "./wall-recognize.js";

const half = (s) => String(s ?? "").normalize("NFKC");

/** 名前や表題から、階を読む。ピット=0、塔屋・屋上=99。 */
export function floorsOf(text) {
  const s = half(text), out = new Set();
  for (const m of s.matchAll(/((?:\d{1,2}|ピット|屋上|塔屋)(?:\s*階)?(?:\s*[・、,~〜～\-−]\s*(?:\d{1,2}|ピット|屋上)(?:\s*階)?)*)\s*階/g)) {
    const range = m[1].match(/^\s*(\d{1,2})\s*(?:階)?\s*[~〜～\-−]\s*(\d{1,2})\s*(?:階)?\s*$/);
    if (range) for (let i = Number(range[1]); i <= Number(range[2]) && i < 60; i++) out.add(i);
    else for (const n of m[1].matchAll(/\d{1,2}/g)) out.add(Number(n[0]));
    if (/ピット/.test(m[1])) out.add(0);
  }
  for (const m of s.matchAll(/(\d{1,2})\s*階?\s*[~〜～・、,\-−]\s*R\s*階/g)) out.add(Number(m[1])); // 7~R階
  if (/塔屋|屋上|(^|[^A-Z])R\s*階/.test(s)) out.add(99);
  return out;
}

/** 改修前・改修後。両方が書いてある、または、どちらも書いていないときは null。 */
export function phaseOf(text) {
  const s = half(text), a = /改修前|既存図|現況/.test(s), b = /改修後/.test(s);
  return a === b ? null : a ? "before" : "after";
}

/** 図面の種類。名前だけで決める。使わない種類は null、名前から分からないものは "unknown"。 */
export function kindOf(name) {
  const s = half(name);
  if (/共通事項/.test(s)) return null;
  if (/天井伏/.test(s)) return "ceiling";
  if (/建具表/.test(s)) return "schedule";
  if (/建具詳細/.test(s)) return "sash";
  if (/矩計|断面図/.test(s)) return "section";
  if (/法規|仮設|求積|仕様書|仕上表|立面|位置図|配置図|外構|展開|部分詳細|リスト|共通事項|区分表|構造|伏図|軸組|防水/.test(s)) return null;
  if (/空調|換気|衛生|給水|給湯|排水|電気|照明|電灯|消火|ガス|ダクト|配管|制御|計装|監視|冷蔵|弱電|防災|防火区画/.test(s)) return null;
  if (/平面詳細/.test(s)) return "detail";
  if (/平面図|キープラン/.test(s)) return "plan";
  return "unknown";
}

/**
 * 渡された図面のうち、いまの図面に関係するものを選ぶ。
 * files: [{ name }]、now: { floors: Set, phase }。戻り値: { use: [{ file, kind }], skipped: 数 }
 */
export function chooseFiles(files, now) {
  const use = [];
  for (const file of files) {
    const kind = files.length === 1 ? kindOf(file.name) ?? "unknown" : kindOf(file.name);
    if (!kind) continue;
    if (files.length > 1) {
      const phase = phaseOf(file.name), floors = floorsOf(file.name.replace(/^.*?_/, (m) => (/階/.test(m) ? m : "")));
      if (phase && now.phase && phase !== now.phase) continue;
      if (kind !== "schedule" && kind !== "section" && kind !== "sash" && floors.size && now.floors.size && ![...floors].some((f) => now.floors.has(f))) continue;
    }
    use.push({ file, kind });
  }
  const order = ["detail", "unknown", "plan", "ceiling", "section", "schedule", "sash"];
  use.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  return { use, skipped: files.length - use.length };
}

/** 図面の文字を集める(実寸mm。大きさ h も実寸)。同じ所に重ねて書いた文字は、1つにする。 */
export function textsOf(entities, scale, isVisible = () => true) {
  const seen = new Set(), out = [];
  for (const e of entities) {
    if (!e || e.type !== "TEXT" || !e.content || !isVisible(e)) continue;
    const s = half(e.content).trim();
    if (!s) continue;
    const k = `${s}|${Math.round(e.x * 5)}|${Math.round(e.y * 5)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ s, x: e.x * scale, y: e.y * scale, h: (e.height || 0) * scale });
  }
  return out;
}

/** 1枚の中に「改修前」「改修後」の図が並ぶとき、その場所がどちらの図か(すぐ上にある見出しで決める)。 */
export function phaseMap(texts) {
  const heads = texts.filter((t) => t.s.length < 24 && phaseOf(t.s)).map((t) => ({ ...t, phase: phaseOf(t.s) }));
  const both = heads.some((t) => t.phase === "before") && heads.some((t) => t.phase === "after");
  if (!both) return () => null;
  // 見出しが横に並ぶ(左右に分かれた図)か、縦に並ぶか
  const A = heads.filter((t) => t.phase === "before"), B = heads.filter((t) => t.phase === "after");
  const side = A.some((a) => B.some((b) => Math.abs(a.y - b.y) < a.h * 2 && Math.abs(a.x - b.x) > a.h * 8));
  return (x, y) => {
    let best = null;
    for (const t of heads) {
      const d = side ? Math.abs(t.x - x) : t.y + t.h * 1.5 - y;
      if (d < 0) continue;
      if (!best || d < best.d) best = { d, phase: t.phase };
    }
    return best?.phase ?? null;
  };
}

const ROOM = /^\d{3,4}(-\d{1,2})?$/;
const mode = (list) => {
  const n = new Map();
  for (const v of list) n.set(v, (n.get(v) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
};

/** 部屋番号の並びで、ずれ(other に足す量)を見つける。同じ紙に何階か描いてあるときは、階ごとに見つける。 */
export function alignByRooms(baseTexts, otherTexts, { max = 3, min = 4 } = {}) {
  let A = baseTexts.filter((t) => ROOM.test(t.s));
  const B = otherTexts.filter((t) => ROOM.test(t.s));
  const byName = new Map();
  for (const t of B) {
    if (!byName.has(t.s)) byName.set(t.s, []);
    byName.get(t.s).push(t);
  }
  const out = [];
  while (out.length < max) {
    const votes = new Map(), cell = 1500;
    for (const p of A) for (const q of byName.get(p.s) ?? []) {
      const dx = p.x - q.x, dy = p.y - q.y;
      // 升目の境目で分かれないように、となりにも入れる
      for (const i of [0, 1]) for (const j of [0, 1]) {
        const k = `${Math.floor(dx / cell + i / 2)},${Math.floor(dy / cell + j / 2)},${i}${j}`;
        if (!votes.has(k)) votes.set(k, []);
        votes.get(k).push({ p, dx, dy });
      }
    }
    const best = [...votes.values()].sort((a, b) => new Set(b.map((v) => v.p)).size - new Set(a.map((v) => v.p)).size)[0];
    const hit = best ? new Set(best.map((v) => v.p)) : new Set();
    if (hit.size < min) break;
    const med = (l) => l.sort((a, b) => a - b)[l.length >> 1];
    const at = { dx: med(best.map((v) => v.dx)), dy: med(best.map((v) => v.dy)), rooms: hit.size, box: boxOf([...hit]) };
    out.push(at);
    A = A.filter((t) => !hit.has(t) && !(t.x > at.box[0] && t.x < at.box[2] && t.y > at.box[1] && t.y < at.box[3]));
  }
  return out;
}
/** 部屋番号で合わせた位置を、柱の並びで正確にする(部屋番号は、図面ごとに書く場所が少しちがうため)。A・B: 柱の中心 [[x,y], …](実寸mm) */
export function refineByColumns(A, B, at, reach = 1200) {
  const all = [];
  for (const [px, py] of A) for (const [qx, qy] of B) {
    const x = px - qx, y = py - qy;
    if (Math.abs(x - at.dx) < reach && Math.abs(y - at.dy) < reach) all.push([x, y]);
  }
  let best = [];
  for (const p of all) {
    const near = all.filter((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 80);
    if (near.length > best.length) best = near;
  }
  if (best.length < 4) return at;
  return { ...at, dx: best.reduce((n, q) => n + q[0], 0) / best.length, dy: best.reduce((n, q) => n + q[1], 0) / best.length };
}
const centers = (columns, scale) => columns.map((c) => [0, 1].map((i) => (c.poly.reduce((n, p) => n + p[i], 0) / c.poly.length) * scale));

const boxOf = (ts, pad = 0) => [Math.min(...ts.map((t) => t.x)) - pad, Math.min(...ts.map((t) => t.y)) - pad, Math.max(...ts.map((t) => t.x)) + pad, Math.max(...ts.map((t) => t.y)) + pad];

const toNum = (s) => Number(String(s).replace(/,/g, ""));

/**
 * 下がり天井: 凡例に「斜線の四角 CH=2200」のように書いてあるとき、同じ斜線が引いてある所を集める。
 * 戻り値: { boxes: [{ ch, box: [x0,y0,x1,y1], pitch: 斜線の間隔 }], legend: 凡例の文字の集まり }(実寸mm)
 */
export function readHatched(entities, scale, texts, phase, isVisible = () => true) {
  const at = phaseMap(texts), kinds = new Map(), boxes = [], legend = new Set();
  for (const e of entities) {
    if (!e || e.type !== "LINE" || !isVisible(e)) continue;
    const x1 = e.x1 * scale, y1 = e.y1 * scale, x2 = e.x2 * scale, y2 = e.y2 * scale, L = Math.hypot(x2 - x1, y2 - y1);
    if (L < 60 || L > 6000) continue;
    const deg = Math.round(((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI + 360) % 180);
    if (deg % 90 < 20 || deg % 90 > 70) continue;
    const k = `${e.layer}|${e.color}|${deg}`;
    if (!kinds.has(k)) kinds.set(k, []);
    const c = Math.cos((deg * Math.PI) / 180), n = Math.sin((deg * Math.PI) / 180), s = [x1 * c + y1 * n, x2 * c + y2 * n];
    kinds.get(k).push({ x0: Math.min(x1, x2), y0: Math.min(y1, y2), x1: Math.max(x1, x2), y1: Math.max(y1, y2), d: (-(x1 + x2) * n + (y1 + y2) * c) / 2, s0: Math.min(...s), s1: Math.max(...s) });
  }
  const pitchOf = (l) => {
    const d = l.map((q) => q.d).sort((a, b) => a - b), step = d.slice(1).map((v, i) => v - d[i]).filter((v) => v > 20).sort((a, b) => a - b);
    return step[step.length >> 1] ?? 0;
  };
  const rules = texts.filter((t) => /特記なき|特記無き/.test(t.s));
  for (const t of texts) {
    const m = t.s.match(/^CH\s*=?\s*(\d,?\d{3})/i), p = at(t.x, t.y);
    if (!m || (p && phase && p !== phase)) continue;
    if (!rules.some((r) => Math.abs(r.x - t.x) < t.h * 40 && Math.abs(r.y - t.y) < t.h * 40)) continue; // 図の中の「CH=」ではなく、凡例のもの
    for (const list of kinds.values()) {
      const key = list.filter((q) => q.x1 < t.x && q.x0 > t.x - t.h * 8 && q.y0 > t.y - t.h && q.y1 < t.y + t.h * 2);
      const pitch = key.length >= 3 ? pitchOf(key) : 0;
      if (!pitch) continue;
      legend.add(t);
      // 同じ斜線のうち、となり合うものを、ひとまとまりにする
      const rest = list.filter((q) => !key.includes(q) && (at(q.x0, q.y0) ?? phase) === phase).sort((a, b) => a.d - b.d), group = rest.map((_, i) => i);
      const root = (i) => (group[i] === i ? i : (group[i] = root(group[i])));
      rest.forEach((a, i) => {
        for (let j = i + 1; j < rest.length && rest[j].d - a.d < pitch * 1.3; j++) {
          const b = rest[j];
          if (b.d - a.d > pitch * 0.5 && Math.min(a.s1, b.s1) - Math.max(a.s0, b.s0) > -pitch * 0.5) group[root(j)] = root(i);
        }
      });
      const sets = new Map();
      rest.forEach((q, i) => sets.set(root(i), [...(sets.get(root(i)) ?? []), q]));
      for (const g of sets.values()) if (g.length >= 2) boxes.push({ ch: toNum(m[1]), pitch, box: [Math.min(...g.map((q) => q.x0)), Math.min(...g.map((q) => q.y0)), Math.max(...g.map((q) => q.x1)), Math.max(...g.map((q) => q.y1))] });
      break;
    }
  }
  return { boxes, legend };
}

/** 天井伏図の文字から、天井の高さを読む。戻り値: { marks: [{x,y,ch}](ch: mm、直天井は "slab"), base: 特記なき限りの高さ } */
export function readCeilings(texts, phase) {
  const at = phaseMap(texts), marks = [];
  let base = null;
  for (const t of texts) {
    const p = at(t.x, t.y);
    if (p && phase && p !== phase) continue;
    const m = t.s.match(/CH\s*=?\s*(\d,?\d{3})/i);
    if (/特記なき|特記無き/.test(t.s)) {
      if (m) base = toNum(m[1]);
      continue;
    }
    if (m && t.s.length < 16) marks.push({ x: t.x, y: t.y, ch: toNum(m[1]) });
    else if (/^直天井?$/.test(t.s) || /^直天$/.test(t.s)) marks.push({ x: t.x, y: t.y, ch: "slab" });
  }
  return { marks, base };
}

const TYPE = /^(AW|AG|AD|LD|LH|SD|SH|SW|SSH|SSW|SSD|SF|SSF|PT|WD|WH|TD|KD)$/;
const NO = /^\d{1,3}[A-Za-z]{0,2}$/;

/** 丸の中に「番号」と「種類」を上下に書いた、建具の記号を集める。 */
export function readSymbols(texts) {
  const nos = texts.filter((t) => NO.test(t.s)), out = [];
  for (const t of texts) {
    const one = t.s.match(/^([A-Z]{2,3})\s*-\s*(\d{1,3}[A-Za-z]{0,2})$/);
    if (one && TYPE.test(one[1])) out.push({ key: `${one[1]}-${one[2]}`, type: one[1], x: t.x, y: t.y, h: t.h });
    if (!TYPE.test(t.s)) continue;
    let best = null;
    for (const n of nos) {
      const dx = Math.abs(n.x - t.x), dy = n.y - t.y;
      if (dy < t.h * 0.3 || dy > t.h * 1.6 || dx > t.h * 1.5) continue;
      if (!best || dy + dx < best.d) best = { d: dy + dx, n };
    }
    if (best) out.push({ key: `${t.s}-${best.n.s}`, type: t.s, x: t.x, y: (t.y + best.n.y) / 2, h: t.h });
  }
  return out;
}

/** 建具表の「■撤去」「■新設」「■改修」の見出しから、その場所が、いまの図面(改修前/後)のものかを調べる関数を作る。 */
export function schedulePhase(texts, phase = "after") {
  const heads = texts.filter((t) => /^■(撤去|新設|既存)$/.test(t.s)), want = phase === "before" ? /撤去|既存/ : /新設/;
  return (k) => {
    const h = heads.filter((t) => t.x <= k.x + k.h && t.y > k.y).sort((a, b) => b.x - a.x)[0];
    return h ? want.test(h.s) : false;
  };
}

/** 建具表から、記号ごとの幅と高さ・金物・材質を読む。記号の右の「幅・高さ・見込」の、縦に並んだ数字を使う。 */
export function readSchedule(texts, phase = "after") {
  const good = schedulePhase(texts, phase);
  const out = new Map(), nums = texts.filter((t) => /^\d{1,2},?\d{3}$|^\d{3}$/.test(t.s));
  const forms = texts.filter((t) => /窓|戸|FIX|ガラリ$/.test(t.s) && t.s.length < 24), panels = texts.filter((t) => /パネル$/.test(t.s) && t.s.length < 16);
  /** 姿図の寸法: 上から「欄間・中の枠・下の窓」と並び、足すと全体の高さになる3つ。 */
  const transomOf = (key, H) => {
    for (const t of texts) if (t.s === key) {
      const v = nums.concat(texts.filter((q) => /^\d{2}$/.test(q.s))).filter((q) => q.x > t.x - t.h && q.x < t.x + t.h * 2.5 && q.y < t.y && q.y > t.y - t.h * 4.5).sort((p, q) => q.y - p.y).map((q) => toNum(q.s));
      for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) for (let n = j + 1; n < v.length; n++) if (v[i] + v[j] + v[n] === H && v[j] <= 200 && v[i] < v[n]) return { h: v[i], bar: v[j] };
    }
    return null;
  };
  for (const k of readSymbols(texts)) {
    const row = nums.filter((t) => t.x > k.x + k.h && t.x < k.x + k.h * 9 && Math.abs(t.y - k.y) < k.h * 1.45 && t.h > k.h * 0.75).sort((a, b) => b.y - a.y);
    if (row.length < 2) continue;
    const W = toNum(row[0].s), H = toNum(row[1].s);
    if (row[0].y - row[1].y < k.h * 0.5 || W < 300 || W > 12000 || H < 300 || H > 5000) continue;
    const ok = good(k);
    if (out.has(k.key) && (!ok || out.get(k.key).ok)) continue;
    const size = { w: W, h: H, ok };
    // 同じ行の文字(材質・形式・取手など)。となりの列の表までは見ない
    const cells = texts.filter((t) => t.x > row[0].x && t.x < k.x + k.h * 48 && Math.abs(t.y - k.y) < k.h * 1.45).sort((a, b) => a.x - b.x).map((t) => t.s);
    const hw = readHardware(cells), dep = row[2] ? toNum(row[2].s) : 0;
    if (dep >= 40 && dep <= 500) hw.dep = dep;
    if (Object.keys(hw).length) size.hw = hw;
    if (/^A[WG]$/.test(k.type)) {
      const near = (l) => l.filter((t) => t.x > row[0].x && t.x < k.x + k.h * 17 && Math.abs(t.y - k.y) < k.h * 1.45).sort((a, b) => Math.abs(a.y - k.y) - Math.abs(b.y - k.y))[0]?.s ?? "";
      const f = near(forms), top = /欄間|ガラリ付/.test(f) ? transomOf(k.key, H) : null;
      const form = /引違|引き違|片引/.test(f) ? "slide" : /辷|滑|開き/.test(f) ? "swing" : /嵌め殺し|はめ殺し|FIX/.test(f) ? "fix" : /ガラリ/.test(f) ? "louver" : null;
      if (form) size.form = form;
      if (top) size.transom = { ...top, kind: /ガラリ/.test(f) ? "louver" : near(panels) ? "panel" : "glass" };
    }
    out.set(k.key, size);
  }
  return out;
}

/** 断面図・矩計図から、階高(階 → mm)と、窓の下端・高さを読む。 */
export function readSection(texts, phase) {
  const at = phaseMap(texts), T = texts.filter((t) => { const p = at(t.x, t.y); return !p || !phase || p === phase; });
  const levels = T.map((t) => ({ ...t, f: Number(t.s.match(/^(\d{1,2})FL$/)?.[1]) || (/^(RFL|RSL)$/.test(t.s) ? 98 : 0) })).filter((t) => t.f);
  const heights = new Map(), got = new Map();
  for (const a of levels) for (const b of levels) {
    if (a.f === 98 || b.y <= a.y || Math.abs(a.x - b.x) > a.h * 2) continue;
    if (b.f !== a.f + 1 && !(b.f === 98 && !levels.some((c) => c.f === a.f + 1) && !levels.some((c) => c.f === 98 && c.y > a.y && c.y < b.y && Math.abs(c.x - a.x) < a.h * 2))) continue;
    const h = Math.round((b.y - a.y) / 50) * 50;
    if (h < 2400 || h > 7000) continue;
    if (!got.has(a.f)) got.set(a.f, []);
    got.get(a.f).push(h);
  }
  for (const [f, l] of got) heights.set(f, mode(l));
  // 窓: 床から「窓の下端までの高さ」「窓の高さ」が、縦に続けて書いてある所。室内側(CH= に近い)の寸法を使う
  const chs = T.filter((t) => /^CH\s*=/.test(t.s)), dims = T.filter((t) => /^\d{0,2},?\d{3}$/.test(t.s)).map((t) => ({ ...t, v: toNum(t.s) }));
  const found = [];
  if (chs.length) for (const a of dims) {
    if (a.v < 500 || a.v > 1400) continue;
    for (const b of dims) {
      if (b.v < 600 || b.v > 2400 || b.y <= a.y || Math.abs(a.x - b.x) > a.h * 0.5 || Math.abs(b.y - a.y - (a.v + b.v) / 2) > 160) continue;
      const foot = a.y - a.v / 2;
      if (!levels.some((l) => Math.abs(l.y - foot) < 700)) continue;
      const ch = chs.map((c) => ({ d: Math.abs(c.x - a.x), y: c.y, ch: toNum(c.s.match(/(\d,?\d{3})/)?.[1] ?? 0) })).filter((c) => c.y > foot && c.y < foot + 4000).sort((p, q) => p.d - q.d)[0];
      if (!ch || a.v + b.v > ch.ch) continue;
      found.push({ sill: a.v, h: b.v, d: ch.d });
    }
  }
  const near = Math.min(...found.map((f) => f.d));
  const w = mode(found.filter((f) => f.d < near + 300).map((f) => `${f.sill},${f.h}`));
  const [sill, wh] = w ? w.split(",").map(Number) : [];
  return { heights, window: w ? { sill, top: sill + wh } : null, trim: readTrim(T) };
}

/** 図面の表題(いちばん下にある、種類の分かる短い文字)から、種類を決める。名前から分からない図面に使う。 */
export function kindFromTexts(texts) {
  const t = texts.filter((q) => q.s.length < 45 && /天井伏図|建具表|建具詳細図|矩計図|断面図|平面詳細図|平面図/.test(q.s)).sort((a, b) => a.y - b.y)[0];
  return t ? { kind: kindOf(t.s), title: t.s } : null;
}

/** 工事の範囲の外(黒く塗った所)の三角形・四角形(実寸mm)。天井の高さが書いていない部屋を見分けるため。 */
export function darkAreas(entities, scale) {
  const out = [];
  for (const e of entities) {
    if (!e || e.type !== "SOLID" || !/工事外|範囲外|対象外/.test(e.layer)) continue;
    const p = [[e.x1, e.y1], [e.x2, e.y2], [e.x4 ?? e.x3, e.y4 ?? e.y3], [e.x3, e.y3]].map((q) => q.map((v) => v * scale));
    out.push(p);
  }
  return out;
}

const inQuad = (p, x, y) => {
  // SOLID は、点の並びがねじれていることがあるので、三角形2つで調べる
  const tri = (a, b, c) => {
    const s = (u, v) => (v[0] - u[0]) * (y - u[1]) - (v[1] - u[1]) * (x - u[0]);
    const d = [s(a, b), s(b, c), s(c, a)];
    return d.some((v) => v !== 0) && (d.every((v) => v >= 0) || d.every((v) => v <= 0));
  };
  return tri(p[0], p[1], p[2]) || tri(p[0], p[2], p[3]) || tri(p[0], p[1], p[3]) || tri(p[1], p[2], p[3]);
};

/**
 * 壁と柱で囲まれた範囲(部屋)を見つける。walls・columns は用紙mm。開口は、ふさいで考える。
 * 戻り値: { rooms: [{ id, area(m2) }], at(x, y): 実寸mmの点の部屋番号(なければ 0), rects(id): [[x0,y0,x1,y1], …](実寸mm) }
 */
export function findRooms(walls, columns, scale) {
  const seg = walls.map((w) => ({ x1: w.x1 * scale, y1: w.y1 * scale, x2: w.x2 * scale, y2: w.y2 * scale, t: w.thick }));
  const cols = columns.map((c) => c.poly.map(([x, y]) => [x * scale, y * scale]));
  const none = { rooms: [], at: () => 0, rects: () => [] };
  if (seg.length < 3) return none;
  const xs = seg.flatMap((q) => [q.x1, q.x2]), ys = seg.flatMap((q) => [q.y1, q.y2]);
  const bx = xs.reduce((a, b) => Math.min(a, b)) - 1500, by = ys.reduce((a, b) => Math.min(a, b)) - 1500;
  const W0 = xs.reduce((a, b) => Math.max(a, b)) + 1500 - bx, H0 = ys.reduce((a, b) => Math.max(a, b)) + 1500 - by;
  const c = Math.max(50, Math.sqrt((W0 * H0) / 4e6)), W = Math.ceil(W0 / c), H = Math.ceil(H0 / c), N = W * H;
  const solid = new Uint8Array(N); // 1: 壁・柱
  const fill = (poly) => {
    // 凸な多角形を、行ごとに塗る
    const y0 = Math.max(0, Math.floor((Math.min(...poly.map((p) => p[1])) - by) / c)), y1 = Math.min(H - 1, Math.floor((Math.max(...poly.map((p) => p[1])) - by) / c));
    for (let j = y0; j <= y1; j++) {
      let a = Infinity, b = -Infinity;
      for (const y of [by + j * c, by + (j + 0.5) * c, by + (j + 1) * c]) for (let k = 0; k < poly.length; k++) {
        const [px, py] = poly[k], [qx, qy] = poly[(k + 1) % poly.length];
        if (py === qy) {
          if (Math.abs(py - y) <= c / 2) { a = Math.min(a, px, qx); b = Math.max(b, px, qx); }
        } else if ((py - y) * (qy - y) <= 0) {
          const x = px + ((qx - px) * (y - py)) / (qy - py);
          a = Math.min(a, x); b = Math.max(b, x);
        }
      }
      for (let i = Math.max(0, Math.floor((a - bx) / c)); i <= Math.min(W - 1, Math.floor((b - bx) / c)); i++) solid[j * W + i] = 1;
    }
  };
  for (const q of seg) {
    const L = Math.hypot(q.x2 - q.x1, q.y2 - q.y1) || 1, ux = (q.x2 - q.x1) / L, uy = (q.y2 - q.y1) / L, h = q.t / 2;
    fill([[q.x1 - uy * h, q.y1 + ux * h], [q.x2 - uy * h, q.y2 + ux * h], [q.x2 + uy * h, q.y2 - ux * h], [q.x1 + uy * h, q.y1 - ux * h]]);
  }
  for (const p of cols) fill(p);
  // 壁のつなぎ目の小さなすき間から、部屋どうしがつながらないように、少し太らせてから塗り分ける
  const grow = (src, n) => {
    let a = src;
    for (let k = 0; k < n; k++) {
      const b = a.slice();
      for (let i = W; i < N - W; i++) if (!a[i] && (a[i - 1] || a[i + 1] || a[i - W] || a[i + W])) b[i] = 1;
      a = b;
    }
    return a;
  };
  const fat = grow(solid, Math.round(200 / c)), label = new Int32Array(N), rooms = [], stack = [];
  const flood = (i0, id) => {
    let n = 0;
    stack.push(i0);
    label[i0] = id;
    while (stack.length) {
      const i = stack.pop(), x = i % W;
      n += 1;
      if (x > 0 && !fat[i - 1] && !label[i - 1]) { label[i - 1] = id; stack.push(i - 1); }
      if (x < W - 1 && !fat[i + 1] && !label[i + 1]) { label[i + 1] = id; stack.push(i + 1); }
      if (i >= W && !fat[i - W] && !label[i - W]) { label[i - W] = id; stack.push(i - W); }
      if (i < N - W && !fat[i + W] && !label[i + W]) { label[i + W] = id; stack.push(i + W); }
    }
    return n;
  };
  if (!fat[0]) flood(0, -1); // 建物の外
  const outer = label.slice();
  for (let i = 0; i < N; i++) if (!fat[i] && !label[i]) {
    const id = rooms.length + 1;
    rooms.push({ id, cells: flood(i, id) });
  }
  // 太らせた分を戻し、さらに壁の中へ少し入れる(壁との間に、すき間が見えないように)
  let edge = [];
  for (let i = 0; i < N; i++) if (label[i]) edge.push(i);
  const steps = Math.round(200 / c) + 1;
  for (let k = 0; k < steps + 1; k++) {
    const next = [];
    for (const i of edge) for (const j of [i - 1, i + 1, i - W, i + W, i - W - 1, i - W + 1, i + W - 1, i + W + 1]) {
      if (j < 0 || j >= N || label[j] || (solid[j] && k < steps)) continue;
      label[j] = label[i];
      next.push(j);
    }
    edge = k === steps - 1 ? [...Array(N).keys()].filter((i) => label[i] && !solid[i]) : next;
  }
  const count = new Map();
  for (let i = 0; i < N; i++) if (label[i] > 0) count.set(label[i], (count.get(label[i]) ?? 0) + 1);
  const cellAt = (x, y) => {
    const i = Math.floor((x - bx) / c), j = Math.floor((y - by) / c);
    return i < 0 || j < 0 || i >= W || j >= H ? 0 : Math.max(0, label[j * W + i]);
  };
  return {
    /** 点が、建物の外か(壁の中・壁のすぐ横は、まわりで決める)。 */
    outside(x, y) {
      const i = Math.floor((x - bx) / c), j = Math.floor((y - by) / c), r = Math.round(300 / c);
      if (i < 0 || j < 0 || i >= W || j >= H) return true;
      let out = 0, inn = 0;
      for (let v = Math.max(0, j - r); v <= Math.min(H - 1, j + r); v++) for (let u = Math.max(0, i - r); u <= Math.min(W - 1, i + r); u++) {
        if (outer[v * W + u] < 0) out += 1;
        else if (outer[v * W + u] > 0) inn += 1;
      }
      return out > inn;
    },
    /** 点から (dx,dy) の向き(長さ1)へ far まで進む間に、壁・柱があるか。廊下(向かいに壁がある)と、建物の外を見分ける。 */
    faces(x, y, dx, dy, far = 8000) {
      for (let d = 0; d <= far; d += c) {
        const i = Math.floor((x + dx * d - bx) / c), j = Math.floor((y + dy * d - by) / c);
        if (i < 0 || j < 0 || i >= W || j >= H) return false;
        if (solid[j * W + i]) return true;
      }
      return false;
    },
    /** 四角の辺のうち、同じ部屋の中を通る所(下がり天井の、段の位置)。戻り値: [[x1,y1,x2,y2], …] */
    steps(id, [x0, y0, x1, y1]) {
      const out = [], d = c * 1.5;
      const side = (n, at) => {
        let from = null;
        for (let k = 0; k <= n; k++) {
          const [p, inside, beyond] = k < n ? at(k + 0.5) : [null, false, false];
          if (p && inside && beyond) from ??= k;
          else if (from !== null) {
            const a = at(from)[0], b = at(k)[0];
            if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 150) out.push([...a, ...b]);
            from = null;
          }
        }
      };
      const hit = (x, y) => cellAt(x, y) === id, nx = Math.max(1, Math.round((x1 - x0) / c)), ny = Math.max(1, Math.round((y1 - y0) / c));
      for (const [y, s] of [[y0, 1], [y1, -1]]) side(nx, (k) => { const x = x0 + ((x1 - x0) * k) / nx; return [[x, y], hit(x, y + s * d), hit(x, y - s * d)]; });
      for (const [x, s] of [[x0, 1], [x1, -1]]) side(ny, (k) => { const y = y0 + ((y1 - y0) * k) / ny; return [[x, y], hit(x + s * d, y), hit(x - s * d, y)]; });
      return out;
    },
    rooms: rooms.map((r) => ({ id: r.id, area: ((count.get(r.id) ?? 0) * c * c) / 1e6 })).filter((r) => r.area >= 0.8),
    /** 点の部屋。壁の上のときは、近くを見る。 */
    at(x, y) {
      for (const d of [0, 200, 400]) for (const [i, j] of d ? [[d, 0], [-d, 0], [0, d], [0, -d]] : [[0, 0]]) {
        const id = cellAt(x + i, y + j);
        if (id) return id;
      }
      return 0;
    },
    within: (id, x, y) => cellAt(x, y) === id,
    /** 部屋の中の点を、およそ step おきに。 */
    samples(id, step = 400) {
      const out = [], k = Math.max(1, Math.round(step / c));
      for (let j = 0; j < H; j += k) for (let i = 0; i < W; i += k) if (label[j * W + i] === id) out.push([bx + (i + 0.5) * c, by + (j + 0.5) * c]);
      return out;
    },
    /** 人が入れる広さがあるか(バルコニーの細い帯・壁のすき間を除く)。 */
    wide(id, need = 1100) {
      const k = Math.ceil(need / c), run = new Int32Array(W); // その行までに、たてに続いている数
      for (let j = 0; j < H; j++) {
        let n = 0;
        for (let i = 0; i < W; i++) {
          run[i] = label[j * W + i] === id ? run[i] + 1 : 0;
          n = run[i] >= k ? n + 1 : 0;
          if (n >= k) return true;
        }
      }
      return false;
    },
    /** 壁で閉じていない所(廊下・ホールなど)の点を含む、いちばん大きい四角。blocked(x,y): 使えない所。 */
    openRect(x, y, blocked = () => false) {
      const i0 = Math.floor((x - bx) / c), j0 = Math.floor((y - by) / c);
      if (i0 < 0 || j0 < 0 || i0 >= W || j0 >= H) return null;
      const g = Math.floor(1500 / c), i1 = W - 1 - g, j1 = H - 1 - g; // 建物(壁のある範囲)の中だけ
      const free = (i, j) => i >= g && j >= g && i <= i1 && j <= j1 && !solid[j * W + i] && label[j * W + i] <= 0 && !blocked(bx + (i + 0.5) * c, by + (j + 0.5) * c);
      if (!free(i0, j0)) return null;
      // 上下それぞれの行で、点のある列から左右に、どこまで空いているか
      const scan = (dir) => {
        const rows = [];
        let l = i0 - W, r = i0 + W;
        for (let j = j0; free(i0, j); j += dir) {
          let a = i0, b = i0;
          while (a - 1 >= l && free(a - 1, j)) a--;
          while (b + 1 <= r && free(b + 1, j)) b++;
          l = a; r = b;
          rows.push([a, b]);
          if (rows.length * c > 40000) break;
        }
        return rows;
      };
      const up = scan(1), down = scan(-1);
      let best = null;
      for (let u = 0; u < up.length; u++) for (let d = 0; d < down.length; d++) {
        const a = Math.max(up[u][0], down[d][0]), b = Math.min(up[u][1], down[d][1]), area = (b - a + 1) * (u + d + 1);
        if (!best || area > best.area) best = { area, a, b, u, d };
      }
      const inset = 2 * c; // 壁の中へ、少し入れる
      // 廊下の端が1か所あいているのは、よい。2か所以上あいているなら、建物の外
      const edge = [best.a <= g, best.b >= i1, j0 + best.u >= j1, j0 - best.d <= g].filter(Boolean).length;
      return edge > 1 ? null : [bx + best.a * c - inset, by + (j0 - best.d) * c - inset, bx + (best.b + 1) * c + inset, by + (j0 + best.u + 1) * c + inset];
    },
    rects(id) {
      // 行ごとの帯を、同じ幅が続くかぎり、たてにまとめる
      const out = [];
      let open = new Map();
      for (let j = 0; j <= H; j++) {
        const now = new Map();
        for (let i = 0; j < H && i < W; i++) {
          if (label[j * W + i] !== id) continue;
          const a = i;
          while (i < W && label[j * W + i] === id) i++;
          const k = a + "," + i;
          now.set(k, open.get(k) ?? [a, i, j]);
        }
        for (const [k, [a, b, j0]] of open) if (!now.has(k)) out.push([bx + a * c, by + j0 * c, bx + b * c, by + j * c]);
        open = now;
      }
      return out;
    },
  };
}

/** 四角 r から、四角 q と重なる所を除いた残り。 */
function cutRect(r, q) {
  const x0 = Math.max(r[0], q[0]), y0 = Math.max(r[1], q[1]), x1 = Math.min(r[2], q[2]), y1 = Math.min(r[3], q[3]);
  if (x0 >= x1 || y0 >= y1) return [r];
  return [[r[0], r[1], x0, r[3]], [x1, r[1], r[2], r[3]], [x0, r[1], x1, y0], [x0, y1, x1, r[3]]].filter((k) => k[2] > k[0] && k[3] > k[1]);
}

const grids = new WeakMap();
/** 塗りの三角形・四角形の中かどうかを、速く調べる関数。 */
function grid(quads) {
  if (grids.has(quads)) return grids.get(quads);
  const cell = 4000, map = new Map();
  for (const p of quads) {
    const x = p.map((q) => q[0]), y = p.map((q) => q[1]);
    for (let i = Math.floor(Math.min(...x) / cell); i <= Math.floor(Math.max(...x) / cell); i++) for (let j = Math.floor(Math.min(...y) / cell); j <= Math.floor(Math.max(...y) / cell); j++) {
      const k = i + "," + j;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(p);
    }
  }
  const fn = (x, y) => map.get(Math.floor(x / cell) + "," + Math.floor(y / cell))?.some((p) => inQuad(p, x, y)) ?? false;
  grids.set(quads, fn);
  return fn;
}

const NO_CEILING = /^(PS|EPS|DS|MS|PDS|EV\d*|ELV|.*階段.*|吹抜け?|.*バルコニー.*|屋外.*|.*ピット|.*シャフト)([(\d].*)?$/;

/**
 * 部屋ごとの天井を決める。
 * sheets: [{ marks, base, dark, box }](いまの図面の座標。実寸mm)、texts: 部屋名などの文字、storey(x,y): 階高
 * 戻り値: { list: [{ ch, rects }], written: 高さが書いてあった部屋, general: 「特記なき限り」の部屋, slab: 直天井, unknown: 高さの分からない部屋 }
 */
export function planCeilings(rooms, sheets, texts) {
  const out = { list: [], written: 0, general: 0, slab: 0, unknown: 0, low: 0 };
  const byRoom = new Map();
  const put = (id, k, v) => {
    if (!byRoom.has(id)) byRoom.set(id, { marks: [], names: [] });
    byRoom.get(id)[k].push(v);
  };
  const open = [];
  for (const s of sheets) for (const m of s.marks) {
    const id = rooms.at(m.x, m.y);
    if (id) {
      put(id, "marks", m.ch);
      continue;
    }
    if (m.ch === "slab") continue;
    // 廊下・ホールなど、壁で閉じていない所。工事の範囲の外へは広げない
    const dark = grid(s.dark);
    const q = rooms.openRect(m.x, m.y, (x, y) => dark(x, y));
    if (q) open.push({ ch: m.ch, q, size: (q[2] - q[0]) * (q[3] - q[1]) });
  }
  // 重なる所は、小さいほう(その場所だけの高さ)を優先する
  open.sort((a, b) => a.size - b.size);
  open.forEach((o, i) => {
    let rects = [o.q];
    for (const p of open.slice(0, i)) rects = rects.flatMap((r) => cutRect(r, p.q));
    rects = rects.filter((r) => r[2] - r[0] > 300 && r[3] - r[1] > 300);
    if (!rects.length) return;
    out.list.push({ ch: o.ch, rects });
    out.written += 1;
  });
  for (const t of texts) {
    const id = NO_CEILING.test(t.s) ? rooms.at(t.x, t.y) : 0;
    if (id) put(id, "names", t.s);
  }
  for (const r of rooms.rooms) {
    const got = byRoom.get(r.id), pts = rooms.samples(r.id);
    if (!pts.length) continue;
    const inBox = (s) => pts.filter(([x, y]) => x > s.box[0] && x < s.box[2] && y > s.box[1] && y < s.box[3]).length > pts.length * 0.6;
    const sheet = sheets.find(inBox);
    let ch = got?.marks.length ? mode(got.marks) : null;
    // 小さい室(PS・EPSなど)は、名前で見分ける。広い所は、中に縦穴の名前があっても、部屋として扱う
    if (ch === null && got?.names.length && r.area < 40) ch = "slab";
    if (ch === null && !rooms.wide(r.id)) continue; // 細い帯(バルコニー・壁のすき間)
    if (ch === null && sheet) {
      const isDark = grid(sheet.dark), dark = pts.filter(([x, y]) => isDark(x, y)).length;
      if (dark <= pts.length * 0.15 && sheet.base) {
        ch = sheet.base;
        out.general += 1;
      }
    } else if (typeof ch === "number") out.written += 1;
    if (ch === "slab") out.slab += 1;
    else if (ch === null) out.unknown += 1;
    let rects = rooms.rects(r.id);
    // 下がり天井: 斜線の範囲だけを低くし、まわりの天井との間に、段の立ち上がりを付ける
    for (const s of sheets) for (const l of s.low ?? []) {
      const box = [...l.box];
      // 斜線は、角の手前で終わる。壁までのすき間が、斜線の間隔より小さければ、壁まで延ばす
      for (const [k, sign] of [[0, -1], [1, -1], [2, 1], [3, 1]]) {
        const x = (box[0] + box[2]) / 2, y = (box[1] + box[3]) / 2, p = (d) => (k % 2 ? [x, box[k] + sign * d] : [box[k] + sign * d, y]);
        for (let d = 0; d <= l.pitch * 1.6; d += 50) if (!rooms.within(r.id, ...p(d))) {
          box[k] += sign * d;
          break;
        }
      }
      const part = rects.map((q) => [Math.max(q[0], box[0]), Math.max(q[1], box[1]), Math.min(q[2], box[2]), Math.min(q[3], box[3])]).filter((q) => q[2] - q[0] > 1 && q[3] - q[1] > 1);
      if (part.reduce((n, q) => n + (q[2] - q[0]) * (q[3] - q[1]), 0) < 2e5) continue;
      rects = rects.flatMap((q) => cutRect(q, box));
      out.list.push({ ch: l.ch, rects: part, low: true, steps: rooms.steps(r.id, box), top: typeof ch === "number" ? ch : null });
      out.low += 1;
    }
    if (typeof ch === "number" && rects.length) out.list.push({ ch, rects });
  }
  return out;
}

/**
 * 建具の記号を、いちばん合う開口に結びつけ、建具表の寸法から、開口ごとの高さを決める。
 * walls: 用紙mm の壁(書き換えない)、symbols: [{key,type,x,y}](実寸mm)、schedule: 記号 → {w,h}、sill: 窓の下端
 * 戻り値: { walls, matched: 結びついた開口の数 }
 */
export function applyDoors(walls, scale, symbols, schedule, sill = 900) {
  const out = walls.map((w) => ({ ...w, openings: w.openings.map((o) => ({ ...o })) })), pairs = [];
  out.forEach((w) => {
    const x1 = w.x1 * scale, y1 = w.y1 * scale, L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) * scale || 1;
    const ux = (w.x2 * scale - x1) / L, uy = (w.y2 * scale - y1) / L;
    for (const o of w.openings) {
      if (o.type === "gap") continue;
      const m = (o.a + o.b) / 2, cx = x1 + ux * m, cy = y1 + uy * m, width = o.b - o.a;
      for (const s of symbols) {
        const size = schedule.get(s.key);
        if (!size || Math.abs(s.x - cx) > 5000 || Math.abs(s.y - cy) > 5000) continue;
        const win = /^A[WG]$/.test(s.type), glass = /^SS|^PT|^AD/.test(s.type);
        if (win ? o.type !== "window" && o.type !== "glass" : o.type === "window" && !glass) continue;
        const along = Math.abs((s.x - cx) * ux + (s.y - cy) * uy), across = Math.abs(-(s.x - cx) * uy + (s.y - cy) * ux), dw = Math.abs(width - size.w);
        // 図面の開口は、枠・親子扉の分だけ広く描かれることがある。狭いほうへは、あまりずれない
        if (dw > (width > size.w ? Math.max(Math.min(550, size.w * 0.6), size.w * 0.3) : Math.max(200, size.w * 0.15)) || along > width / 2 + 1300 || across > (win ? 5000 : 2600)) continue;
        pairs.push({ o, s, size, win, cost: along * 1.5 + across + dw * 4 });
      }
    }
  });
  pairs.sort((p, q) => p.cost - q.cost);
  const usedO = new Set(), usedS = new Set();
  for (const { o, s, size, win } of pairs) {
    if (usedO.has(o) || usedS.has(s)) continue;
    usedO.add(o);
    usedS.add(s);
    o.key = s.key;
    o.sill = win ? sill : size.fig?.floor > 50 ? size.fig.floor : 0; // 点検口などは、姿図で床から上がっている
    o.top = o.sill + size.h;
    if (size.fig) o.fig = size.fig;
    if (size.hw) o.hw = size.hw;
    if (size.form) o.form = size.form;
    if (size.transom) o.transom = size.transom;
  }
  // 玄関などの大きなガラスの建具は、図面では何枚かに分かれている。1つの記号を、その幅の中の開口すべてに使う
  const big = symbols.filter((q) => /^SS/.test(q.type) && !usedS.has(q) && schedule.get(q.key)?.w >= 3000);
  const group = new Map();
  for (const w of big.length ? out : []) {
    const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1, ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L;
    for (const o of w.openings) {
      if (o.type !== "glass" || usedO.has(o)) continue;
      const m = (o.a + o.b) / 2, cx = w.x1 * scale + ux * m, cy = w.y1 * scale + uy * m;
      const near = big.map((q) => ({ q, along: Math.abs((q.x - cx) * ux + (q.y - cy) * uy), across: Math.abs(-(q.x - cx) * uy + (q.y - cy) * ux) }))
        .filter((k) => k.along < schedule.get(k.q.key).w / 2 && k.across < 2600).sort((p, q) => p.across - q.across)[0];
      if (!near) continue;
      usedO.add(o);
      const size = schedule.get(near.q.key);
      Object.assign(o, { key: near.q.key, sill: 0, top: size.h, ...(size.hw ? { hw: size.hw } : {}) });
      if (!size.fig) continue;
      // 姿図のうち、この開口に当たる範囲(記号の並びの端から測る)
      if (!group.has(near.q)) group.set(near.q, []);
      group.get(near.q).push({ o, w, fig: size.fig, s0: (w.x1 * ux + w.y1 * uy) * scale + o.a, s1: (w.x1 * ux + w.y1 * uy) * scale + o.b });
    }
  }
  for (const list of group.values()) placeFigure(list, out, scale);
  return { walls: out, matched: usedO.size };
}

/** 何枚にも分かれたガラスの建具に、1つの姿図を割り当てる。左右は、姿図の開き戸と、平面図の戸の場所が合うほうにする。 */
function placeFigure(list, walls, scale) {
  const lo = Math.min(...list.map((g) => g.s0)), hi = Math.max(...list.map((g) => g.s1)), fig = list[0].fig, k = fig.w / (hi - lo);
  if (!(k > 0.8 && k < 1.25)) return; // 平面図の幅と合わない
  let flip = false;
  const leaf = fig.leaves[0], w = list[0].w, L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1, ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L;
  if (leaf) {
    const doors = walls.flatMap((v) => v.openings.filter((o) => o.leaves).map((o) => {
      const l = Math.hypot(v.x2 - v.x1, v.y2 - v.y1) || 1, m = (o.a + o.b) / 2, x = v.x1 * scale + ((v.x2 - v.x1) / l) * m, y = v.y1 * scale + ((v.y2 - v.y1) / l) * m;
      return { s: x * ux + y * uy, d: -(x - w.x1 * scale) * uy + (y - w.y1 * scale) * ux };
    })).filter((p) => Math.abs(p.d) < 400 && p.s > lo && p.s < hi), at = lo + (leaf.x0 + leaf.x1) / 2 / k;
    if (doors.length) flip = Math.abs(doors[0].s - at) > Math.abs(doors[0].s - (lo + hi - at));
  }
  const f = flip ? mirrorFigure(fig) : fig;
  for (const g of list) Object.assign(g.o, { fig: f, part: [Math.round((g.s0 - lo) * k), Math.round((g.s1 - lo) * k)] });
}

/** 窓の外の側・額縁や水切りの寸法・巾木など、部屋の内と外で決まる細部を付ける。 */
export function addTrim(walls, columns, scale, rooms, { sash = null, blind = null, base = null } = {}) {
  const outAt = (w, s, d) => {
    const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1, ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L;
    const x = w.x1 * scale + ux * s - uy * d, y = w.y1 * scale + uy * s + ux * d, side = Math.sign(d);
    return rooms.outside(x, y) && !rooms.faces(x, y, -uy * side, ux * side);
  };
  const more = walls.map((w) => {
    const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) * scale, far = w.thick / 2 + 450, n = Math.max(1, Math.round(L / 1000));
    const ext = [1, -1].filter((side) => Array.from({ length: n }, (_, i) => outAt(w, ((i + 0.5) * L) / n, side * far)).filter(Boolean).length > n / 2);
    const openings = w.openings.map((o) => {
      if (o.type !== "window") return o;
      const m = (o.a + o.b) / 2, out = [1, -1].filter((side) => outAt(w, m, side * far));
      if (out.length !== 1) return o;
      return { ...o, side: out[0], ...(sash ? { sash } : {}), ...(sash && blind ? { blind } : {}) };
    });
    return { ...w, openings, ...(base ? { base } : {}), ...(base && ext.length ? { ext } : {}) };
  });
  const cols = !base ? columns : columns.map((c) => {
    const p = c.poly.map((q) => q.map((v) => v * scale)), mx = p.reduce((n, q) => n + q[0], 0) / p.length, my = p.reduce((n, q) => n + q[1], 0) / p.length;
    const ext = p.map((q, i) => {
      const r = p[(i + 1) % p.length], x = (q[0] + r[0]) / 2, y = (q[1] + r[1]) / 2, l = Math.hypot(x - mx, y - my) || 1;
      const nx = (x - mx) / l, ny = (y - my) / l;
      return rooms.outside(x + nx * 450, y + ny * 450) && !rooms.faces(x + nx * 450, y + ny * 450, nx, ny) ? i : -1;
    }).filter((i) => i >= 0);
    return { ...c, base, ...(ext.length ? { ext } : {}) };
  });
  return { walls: more, columns: cols };
}

/** いまの図面の、階と改修前/後。名前から読めなければ、図面の中の部屋番号(101 → 1階)と表題から決める。 */
export function describeNow(name, texts) {
  const floors = floorsOf(name);
  if (!floors.size) {
    const n = new Map();
    for (const t of texts) if (ROOM.test(t.s)) {
      const f = Math.floor(Number(t.s.split("-")[0]) / 100);
      n.set(f, (n.get(f) ?? 0) + 1);
    }
    for (const [f, k] of n) if (k >= 4) floors.add(f);
  }
  return { floors, phase: phaseOf(name) ?? phaseOf(texts.filter((t) => /図/.test(t.s) && t.s.length < 45).map((t) => t.s).join(" ")) };
}

/** 1枚の図面から、要るものだけを読み取る(図形は残さない)。kind が "unknown" のときは、表題で決める。使わない図面なら null。 */
export function readSheet(name, model, kind, now) {
  const scale = model.writeScale || 100, isVisible = (e) => !model.initiallyHidden?.has(e.layer), texts = textsOf(model.entities, scale, isVisible), phase = now.phase ?? "after";
  let k = kind;
  if (k === "unknown") {
    const t = kindFromTexts(texts);
    k = t ? t.kind : "detail";
    if (!k || (t && phaseOf(t.title) && phaseOf(t.title) !== phase)) return null;
  }
  if (k === "schedule") {
    const sizes = readSchedule(texts, phase), use = schedulePhase(texts, phase);
    for (const [key, fig] of readFigures(model.entities, scale, texts, sizes, { isVisible, use })) sizes.get(key).fig = fig;
    return { name, kind: k, sizes };
  }
  if (k === "sash") {
    const sash = readSash(texts);
    return sash ? { name, kind: k, sash } : null;
  }
  if (k === "section") return { name, kind: k, ...readSection(texts, phase) };
  const at = phaseMap(texts), here = texts.filter((t) => { const p = at(t.x, t.y); return !p || p === phase; });
  const keep = here.filter((t) => ROOM.test(t.s) || NO_CEILING.test(t.s));
  const pillars = () => findColumns(model.entities, { scale, isVisible }).map((c) => [0, 1].map((i) => c.poly.reduce((n, p) => n + p[i], 0) / c.poly.length));
  if (k === "ceiling") {
    const hatched = readHatched(model.entities, scale, texts, phase, isVisible);
    return { name, kind: k, texts: keep, ...readCeilings(texts.filter((t) => !hatched.legend.has(t)), phase), low: hatched.boxes, pillars: pillars(), dark: darkAreas(model.entities, scale) };
  }
  const symbols = readSymbols(here).map(({ key, type, x, y }) => ({ key, type, x, y }));
  const names = new Map();
  for (const g of model.groups ?? []) for (const l of g.layers) if (l.key !== null) names.set(l.key, l.name || l.key);
  return { name, kind: k, texts: keep, symbols, scale, pillars: k === "plan" ? pillars() : [], walls: k === "detail" ? recognizeWalls(model.entities, { scale, isVisible, names }) : null };
}

const MATCH_OK = 0.85; // 壁の一致がこれより低い図面は、別の階のことが多い
const PAD = 7000;

/**
 * 読み取った図面(readSheet の結果)を、いまの図面の位置に合わせる。
 * base: recognizeWalls の結果、scale: いまの図面の縮尺、texts: いまの図面の文字(実寸mm)
 */
export function fitSet(sheets, base, scale, texts) {
  const out = { merges: [], far: [], ceilings: [], symbols: [], sizes: new Map(), storeys: new Map(), window: null, sash: null, base: null, blind: null, texts: [...texts], lost: [] };
  for (const s of sheets) if (s.walls) {
    const at = alignWalls(base, scale, s.walls, s.scale);
    if (!at || at.match < MATCH_OK) {
      out.far.push({ sheet: s, at });
      continue;
    }
    out.merges.push({ sheet: s, at });
    for (const t of s.texts) out.texts.push({ ...t, x: t.x + at.dx, y: t.y + at.dy });
    for (const q of s.symbols) out.symbols.push({ ...q, x: q.x + at.dx, y: q.y + at.dy });
  }
  for (const s of sheets) {
    if (s.kind === "schedule") for (const [k, v] of s.sizes) if (!out.sizes.has(k) || (v.ok && !out.sizes.get(k).ok)) out.sizes.set(k, v);
    if (s.kind === "section") {
      for (const [f, h] of s.heights) if (!out.storeys.has(f)) out.storeys.set(f, h);
      out.window ??= s.window;
      out.base ??= s.trim?.base ?? null;
      out.blind ??= s.trim?.blind ?? null;
    }
    if (s.kind === "sash") out.sash ??= s.sash;
    if (s.kind !== "plan" && s.kind !== "ceiling") continue;
    const list = alignByRooms(out.texts, s.texts);
    if (!list.length) out.lost.push(s.name);
    for (const rough of list) {
      const a = refineByColumns(centers(base.columns, scale), s.pillars, rough), box = [a.box[0] - PAD, a.box[1] - PAD, a.box[2] + PAD, a.box[3] + PAD];
      const move = (t) => ({ ...t, x: t.x + a.dx, y: t.y + a.dy }), inside = (t) => t.x > box[0] && t.x < box[2] && t.y > box[1] && t.y < box[3];
      if (s.symbols) out.symbols.push(...s.symbols.map(move).filter(inside));
      if (s.kind === "ceiling") out.ceilings.push({ base: s.base, marks: s.marks.map(move).filter(inside), low: s.low.map((l) => ({ ...l, box: [l.box[0] + a.dx, l.box[1] + a.dy, l.box[2] + a.dx, l.box[3] + a.dy] })), dark: s.dark.map((p) => p.map(([x, y]) => [x + a.dx, y + a.dy])), box });
    }
  }
  return out;
}

/** 階高を、場所ごとに決める関数。部屋番号(101 → 1階)で、どの階の図かを見分ける。 */
export function storeyAt(fit, floors) {
  const known = fit.texts.filter((t) => ROOM.test(t.s)).map((t) => ({ x: t.x, y: t.y, h: fit.storeys.get(Math.floor(Number(t.s.split("-")[0]) / 100)) })).filter((t) => t.h);
  const one = [...new Set([...floors].map((f) => fit.storeys.get(f)).filter(Boolean))];
  if (one.length === 1) return () => one[0];
  return (x, y) => {
    let best = null;
    for (const t of known) {
      const d = Math.hypot(t.x - x, t.y - y);
      if (!best || d < best.d) best = { d, h: t.h };
    }
    return best?.h ?? one[0] ?? null;
  };
}

/** 扉のない出入口の高さを、両側の天井(低いほう)までにする。扉の高さのままだと、実際にはない垂れ壁ができるため。 */
export function openToCeiling(walls, scale, list) {
  const usual = mode(list.filter((l) => !l.low).map((l) => l.ch));
  if (!usual) return walls;
  const at = (x, y) => list.find((l) => !l.low && l.rects.some((q) => x >= q[0] && x <= q[2] && y >= q[1] && y <= q[3]))?.ch;
  return walls.map((w) => {
    if (!w.openings.some((o) => o.type === "open")) return w;
    const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1, ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L;
    return { ...w, openings: w.openings.map((o) => {
      if (o.type !== "open" || o.top) return o;
      const m = (o.a + o.b) / 2, both = [];
      for (const side of [1, -1]) for (const far of [300, 800]) {
        const d = side * (w.thick / 2 + far), ch = at(w.x1 * scale + ux * m - uy * d, w.y1 * scale + uy * m + ux * d);
        if (ch) both.push(ch);
      }
      return { ...o, top: both.length ? Math.min(...both) : usual };
    }) };
  });
}

/** 合わせた結果を使って、いまの図面の壁を直し、天井を作る。r: 起こす壁(recognizeWalls の形)。 */
export function buildSet(fit, r, scale, sill) {
  let out = { walls: r.walls, columns: r.columns }, added = 0, opened = 0;
  for (const m of fit.merges) {
    const g = mergeWalls({ ...r, ...out }, scale, m.sheet.walls, m.sheet.scale, m.at), n = out.walls.length;
    const base = g.walls.slice(0, n), more = g.added ? dropOutside(base, g.columns, g.walls.slice(n), scale, findRooms(g.walls, g.columns, scale)) : [];
    out = { walls: [...base, ...more], columns: g.columns };
    added += more.length;
    opened += g.opened;
  }
  const doors = applyDoors(out.walls, scale, fit.symbols, fit.sizes, sill);
  const rooms = findRooms(out.walls, out.columns, scale), ceilings = fit.ceilings.length ? planCeilings(rooms, fit.ceilings, fit.texts) : null;
  const done = addTrim(ceilings ? openToCeiling(doors.walls, scale, ceilings.list) : doors.walls, out.columns, scale, rooms, fit);
  const drawn = done.walls.reduce((n, w) => n + w.openings.filter((o) => o.fig).length, 0);
  return { ...done, added, opened, matched: doors.matched, drawn, ceilings };
}

/** 記号の付いた窓・扉で、いちばん多い高さ(記号の付いていない窓・扉の、はじめの値にする)。 */
export function commonHeights(walls) {
  const ops = walls.flatMap((w) => w.openings).filter((o) => o.key);
  return { window: mode(ops.filter((o) => o.type === "window").map((o) => o.top)) ?? null, door: mode(ops.filter((o) => o.type === "door").map((o) => o.top)) ?? null };
}
