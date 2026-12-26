// 建具表の「姿図」(扉や窓を正面から見た絵)・建具詳細図・矩計図から、3Dの細部に使う形と寸法を読み取る。
//   姿図は、実寸の縮尺で描かれた線なので、建具表の幅×高さと同じ大きさの四角を探し、その中の線を、ガラス・ガラリ・扉1枚ごとの範囲に分ける。
// 長さは、実寸(mm)。姿図の中の座標は、枠の左下を 0,0 とする(右が x、上が z)。
const EPS = 6;
const half = (s) => String(s ?? "").normalize("NFKC");
const uniq = (list, eps = 4) => {
  const out = [];
  for (const v of [...list].sort((a, b) => a - b)) if (!out.length || v - out.at(-1) > eps) out.push(v);
  return out;
};
const mode = (list) => {
  const n = new Map();
  for (const v of list) n.set(v, (n.get(v) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
};

/** 姿図の見出し「LD-1a、1b、1c」「SD-16、35」を、記号の並びにする。見出しでない文字は null。 */
export function labelKeys(text) {
  const m = half(text).trim().match(/^([A-Z]{2,3})-(\d{1,3}[A-Za-z]{0,2}(?:\s*[、,・]\s*(?:[A-Z]{2,3}-)?\d{1,3}[A-Za-z]{0,2})*)$/);
  return m ? m[2].split(/[、,・]/).map((s) => (/[A-Z]{2,3}-/.test(s) ? s.trim() : `${m[1]}-${s.trim()}`)) : null;
}

/** 同じ直線の上で続く線を、つなぐ。list: [{ at, a, b }](at: 線の位置、a〜b: 区間) */
function joinRuns(list) {
  const out = [];
  for (const q of [...list].sort((p, r) => p.at - r.at || p.a - r.a)) {
    const l = out.findLast((r) => Math.abs(r.at - q.at) <= 2 && q.a <= r.b + 8 && q.b >= r.a - 8);
    if (l) { l.a = Math.min(l.a, q.a); l.b = Math.max(l.b, q.b); }
    else out.push({ ...q });
  }
  return out;
}
const covers = (runs, at, a, b, eps = EPS) => runs.some((r) => Math.abs(r.at - at) <= eps && r.a <= a + eps && r.b >= b - eps);

/** 線の集まりから、幅 w × 高さ h の四角のうち、見出し(x, y)にいちばん近いものを探す。 */
function findFrame(H, V, w, h, x, y) {
  let best = null;
  const xs = uniq(V.map((r) => r.at), 1), ys = uniq(H.map((r) => r.at), 1);
  for (const x0 of xs) for (const x1 of xs) {
    if (Math.abs(x1 - x0 - w) > EPS) continue;
    for (const y1 of ys) for (const y0 of ys) {
      if (Math.abs(y1 - y0 - h) > EPS || y1 > y + 400) continue;
      if (!covers(H, y0, x0, x1) || !covers(H, y1, x0, x1) || !covers(V, x0, y0, y1) || !covers(V, x1, y0, y1)) continue;
      const d = Math.abs(x0 - x) + Math.abs(y - y1);
      if (!best || d < best.d) best = { d, x0, y0, x1, y1 };
    }
  }
  return best;
}

/** 大きさを数字で書いていない姿図(「W」「H」とだけ書いたもの)などのために、見出しのすぐ下の四角を探す。幅と高さは、あとで合わせる。 */
function findAnyFrame(H, V, w, h, x, y) {
  const xs = uniq(V.map((r) => r.at), 1), ys = uniq(H.map((r) => r.at), 1), all = [];
  if (xs.length > 60 || ys.length > 60) return null;
  for (const x0 of xs) for (const x1 of xs) for (const y0 of ys) for (const y1 of ys) {
    if (x1 - x0 < 300 || y1 - y0 < 300 || y1 > y + 400 || x0 < x - 300) continue;
    if (covers(H, y0, x0, x1) && covers(H, y1, x0, x1) && covers(V, x0, y0, y1) && covers(V, x1, y0, y1)) all.push({ x0, y0, x1, y1 });
  }
  if (!all.length) return null;
  const near = all.filter((f) => Math.abs(f.y1 - f.y0 - h) <= EPS && Math.abs(f.x1 - f.x0 - w) < w * 0.15).sort((p, q) => p.x1 - p.x0 - (q.x1 - q.x0));
  if (near.length) return near[0];
  // 見出しに近い(左上の角が同じ)もののうち、いちばん大きい四角。縦横の比が大きくちがうものは、別の物
  const d = (f) => Math.abs(f.x0 - x) + Math.abs(y - f.y1), min = Math.min(...all.map(d));
  const f = all.filter((q) => d(q) < min + 60).sort((p, q) => (q.x1 - q.x0) * (q.y1 - q.y0) - (p.x1 - p.x0) * (p.y1 - p.y0))[0], r = ((f.x1 - f.x0) / (f.y1 - f.y0)) * (h / w);
  return r > 0.75 && r < 1.34 ? f : null;
}

/** 読んだ姿図を、建具表の大きさに合わせる。 */
function fitTo(fig, w, h) {
  const k = w / fig.w, m = h / fig.h;
  if (Math.abs(k - 1) < 0.01 && Math.abs(m - 1) < 0.01) return fig;
  return { ...fig, w, h, panes: fig.panes.map((p) => [Math.round(p[0] * k), Math.round(p[1] * m), Math.round(p[2] * k), Math.round(p[3] * m), p[4]]), leaves: fig.leaves.map((l) => ({ ...l, x0: Math.round(l.x0 * k), x1: Math.round(l.x1 * k), z0: Math.round(l.z0 * m), z1: Math.round(l.z1 * m) })) };
}

/** 四角の中を、線で囲まれた範囲に分ける。戻り値: 四角い範囲 [x0,z0,x1,z1] の並び。 */
function regions(H, V, w, h) {
  const U = uniq([0, w, ...V.map((r) => r.at), ...H.flatMap((r) => [r.a, r.b])].filter((v) => v > -3 && v < w + 3)), Z = uniq([0, h, ...H.map((r) => r.at), ...V.flatMap((r) => [r.a, r.b])].filter((v) => v > -3 && v < h + 3));
  const nu = U.length - 1, nz = Z.length - 1;
  if (nu < 1 || nz < 1 || nu * nz > 20000) return [];
  const id = new Int32Array(nu * nz).fill(-1), out = [];
  const wallV = (i, j) => covers(V, U[i], Z[j], Z[j + 1], 4), wallH = (i, j) => covers(H, Z[j], U[i], U[i + 1], 4);
  for (let s = 0; s < id.length; s++) {
    if (id[s] >= 0) continue;
    const n = out.length, stack = [s];
    let i0 = nu, i1 = 0, j0 = nz, j1 = 0, count = 0;
    id[s] = n;
    while (stack.length) {
      const c = stack.pop(), i = c % nu, j = (c - i) / nu;
      count += 1;
      i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
      const go = (d, open) => { if (open && id[d] < 0) { id[d] = n; stack.push(d); } };
      if (i > 0) go(c - 1, !wallV(i, j));
      if (i < nu - 1) go(c + 1, !wallV(i + 1, j));
      if (j > 0) go(c - nu, !wallH(i, j));
      if (j < nz - 1) go(c + nu, !wallH(i, j + 1));
    }
    const box = [U[i0], Z[j0], U[i1 + 1], Z[j1 + 1]];
    if (count === (i1 - i0 + 1) * (j1 - j0 + 1)) out.push(box);
    else {
      // 小さな金物などで、すみが欠けた四角も、大きければ四角とみなす
      let area = 0;
      for (let c = 0; c < id.length; c++) if (id[c] === n) area += (U[(c % nu) + 1] - U[c % nu]) * (Z[Math.floor(c / nu) + 1] - Z[Math.floor(c / nu)]);
      const bw = box[2] - box[0], bh = box[3] - box[1];
      out.push(bw > 300 && bh > 300 && area > bw * bh * 0.85 ? Object.assign(box, { rough: true }) : null);
    }
  }
  // 中に別の四角(ガラスなど)があるものは、欠けた四角ではなく、ガラスのまわりの板
  return out.filter((q) => q && !(q.rough && out.some((p) => p && p !== q && p[2] - p[0] >= 80 && p[3] - p[1] >= 80 && inside(q, (p[0] + p[2]) / 2, (p[1] + p[3]) / 2))));
}

/** 同じ長さで、同じ間隔に並ぶ横線(ガラリの羽根)を見つけ、取り除く。 */
function takeLouvers(H, V) {
  const frame = (r) => V.some((v) => (Math.abs(v.at - r.a) < EPS || Math.abs(v.at - r.b) < EPS) && (Math.abs(v.a - r.at) < EPS || Math.abs(v.b - r.at) < EPS)); // 四角の上下の辺は、羽根ではない
  const groups = new Map(), louvers = [], used = new Set();
  for (const r of H) {
    const k = `${Math.round(r.a / 6)}|${Math.round(r.b / 6)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  for (const g of groups.values()) {
    g.sort((p, q) => p.at - q.at);
    const steps = g.slice(1).map((r, i) => r.at - g[i].at), step = [...steps].sort((p, q) => p - q)[steps.length >> 1];
    if (g.length < 6 || step > 160) continue;
    let run = [g[0]];
    const flush = () => {
      if (run.length >= 6) {
        louvers.push([run[0].a, run[0].at - step, run[0].b, run.at(-1).at + step]);
        for (const r of run) if (!frame(r)) used.add(r);
      }
    };
    for (let i = 1; i < g.length; i++) {
      if (Math.abs(g[i].at - run.at(-1).at - step) < step * 0.3) run.push(g[i]);
      else { flush(); run = [g[i]]; }
    }
    flush();
  }
  return { louvers, rest: H.filter((r) => !used.has(r)) };
}

const inside = (p, x, z, eps = 2) => x > p[0] - eps && x < p[2] + eps && z > p[1] - eps && z < p[3] + eps;

/** 姿図1つを、扉・ガラス・ガラリに分ける。lines: 実寸mmの線 [x1,y1,x2,y2]、frame: 枠の四角、notes: 近くの文字 */
export function readFigure(lines, frame, notes = []) {
  const { x0, y0 } = frame, w = Math.round(frame.x1 - x0), h = Math.round(frame.y1 - y0);
  let H = [], V = [];
  const slants = [];
  for (const [ax, ay, bx, by] of lines) {
    const p = [ax - x0, ay - y0, bx - x0, by - y0];
    if (Math.min(p[0], p[2]) < -4 || Math.max(p[0], p[2]) > w + 4 || Math.min(p[1], p[3]) < -4 || Math.max(p[1], p[3]) > h + 4) continue;
    const dx = Math.abs(p[0] - p[2]), dz = Math.abs(p[1] - p[3]);
    if (dz <= 2 && dx > 8) H.push({ at: (p[1] + p[3]) / 2, a: Math.min(p[0], p[2]), b: Math.max(p[0], p[2]) });
    else if (dx <= 2 && dz > 8) V.push({ at: (p[0] + p[2]) / 2, a: Math.min(p[1], p[3]), b: Math.max(p[1], p[3]) });
    else if (dx > 8 && dz > 8) slants.push(p);
  }
  H = joinRuns(H);
  V = joinRuns(V);
  const { louvers, rest } = takeLouvers(H, V);
  // 開き戸の印: 丁番の側の1点から、反対側の上下の角へ引いた2本線
  const leaves = [], used = new Set();
  slants.forEach((p, i) => slants.forEach((q, j) => {
    if (j <= i) return;
    for (const [a, b] of [[p.slice(0, 2), p.slice(2)], [p.slice(2), p.slice(0, 2)]]) for (const [c, d] of [[q.slice(0, 2), q.slice(2)], [q.slice(2), q.slice(0, 2)]]) {
      if (Math.hypot(a[0] - c[0], a[1] - c[1]) > EPS || Math.abs(b[0] - d[0]) > EPS || Math.abs(b[0] - a[0]) < 180) continue;
      const lo = Math.min(b[1], d[1]), hi = Math.max(b[1], d[1]);
      if (hi - lo < 280 || Math.abs((lo + hi) / 2 - a[1]) > (hi - lo) * 0.1) continue;
      const leaf = { x0: Math.round(Math.min(a[0], b[0])), x1: Math.round(Math.max(a[0], b[0])), z0: Math.round(lo), z1: Math.round(hi), h: a[0] < b[0] ? -1 : 1 };
      if (!leaves.some((l) => Math.abs(l.x0 - leaf.x0) < 40 && Math.abs(l.x1 - leaf.x1) < 40)) leaves.push(leaf);
      used.add(i).add(j);
    }
  }));
  const marks = slants.filter((_, i) => !used.has(i)), panes = [];
  // 囲まれた四角。となりの四角の中にあるもの(戸の框と、その中のガラス)は、内側だけを使う
  const boxes = regions(rest, V, w, h).filter((q) => q[2] - q[0] >= 80 && q[3] - q[1] >= 80);
  for (const q of boxes) {
    if (louvers.some((l) => inside(q, (l[0] + l[2]) / 2, (l[1] + l[3]) / 2))) {
      panes.push([...q, "louver"]);
      continue;
    }
    const mine = marks.filter((m) => inside(q, (m[0] + m[2]) / 2, (m[1] + m[3]) / 2)), W = q[2] - q[0], Z = q[3] - q[1];
    const cross = mine.filter((m) => Math.abs(m[0] - m[2]) > W * 0.85 && Math.abs(m[1] - m[3]) > Z * 0.85).length >= 2;
    const glass = mine.filter((m) => { const n = Math.hypot(m[0] - m[2], m[1] - m[3]); return n > 40 && n < 420 && Math.abs(Math.abs(m[0] - m[2]) - Math.abs(m[1] - m[3])) < n * 0.25; }).length;
    const fix = notes.some((t) => /^FIX$/.test(t.s) && inside(q, t.x - x0 + 60, t.y - y0));
    const leaf = leaves.find((l) => Math.abs(l.x0 - q[0]) < 30 && Math.abs(l.x1 - q[2]) < 30 && Math.abs(l.z0 - q[1]) < 30 && Math.abs(l.z1 - q[3]) < 30);
    if (leaf && !glass) continue; // 扉そのもの
    panes.push([...q, fix ? "fix" : cross ? "cross" : glass >= 12 ? "frost" : glass >= 2 ? "glass" : "blank"]);
  }
  // 引戸: 上の枠(レール)が、枠の外まで延びている
  const reach = (side) => lines.some(([ax, ay, bx, by]) => Math.abs(ay - by) < 2 && Math.abs(ay - frame.y1) < 40 && (side > 0 ? Math.max(ax, bx) > frame.x1 + 60 && Math.max(ax, bx) < frame.x1 + w * 1.4 && Math.min(ax, bx) < frame.x1 - w * 0.4 : Math.min(ax, bx) < x0 - 60 && Math.min(ax, bx) > x0 - w * 1.4 && Math.max(ax, bx) > x0 + w * 0.4));
  // 床の線: 枠の下にあって、枠より左右に長い線
  const floors = lines.filter(([ax, ay, bx, by]) => Math.abs(ay - by) < 2 && Math.min(ax, bx) < x0 - 200 && Math.max(ax, bx) > frame.x1 + 200 && ay < y0 + 10 && ay > y0 - 1600).map((l) => y0 - l[1]);
  const slide = reach(1) ? 1 : reach(-1) ? -1 : 0;
  return { w, h, panes: panes.map((p) => [...p.slice(0, 4).map(Math.round), p[4]]), leaves, ...(slide ? { slide } : {}), floor: floors.length ? Math.max(0, Math.round(Math.min(...floors))) : 0 };
}

/**
 * 建具表の姿図を、記号ごとに読む。
 * texts: textsOf の結果(実寸mm)、sizes: readSchedule の結果(記号 → {w,h})、use(文字): その見出しを使うか(改修前/後の見分け)
 * 戻り値: Map(記号 → readFigure の結果)
 */
export function readFigures(entities, scale, texts, sizes, { isVisible = () => true, use = () => true } = {}) {
  const lines = [], out = new Map();
  for (const e of entities) if (e && e.type === "LINE" && isVisible(e)) lines.push([e.x1 * scale, e.y1 * scale, e.x2 * scale, e.y2 * scale]);
  for (const t of texts) {
    const keys = labelKeys(t.s);
    if (!keys || !use(t)) continue;
    const seen = new Map();
    for (const key of keys) {
      const size = sizes.get(key);
      if (!size || out.has(key)) continue;
      const id = `${size.w}x${size.h}`;
      if (!seen.has(id)) {
        const X0 = t.x - 1500, X1 = t.x + size.w * 1.6 + 3500, Y0 = t.y - size.h - 4500, Y1 = t.y + 800;
        const near = lines.filter((l) => Math.min(l[0], l[2]) > X0 && Math.max(l[0], l[2]) < X1 && Math.min(l[1], l[3]) > Y0 && Math.max(l[1], l[3]) < Y1);
        const H = joinRuns(near.filter((l) => Math.abs(l[1] - l[3]) < 2).map((l) => ({ at: (l[1] + l[3]) / 2, a: Math.min(l[0], l[2]), b: Math.max(l[0], l[2]) })));
        const V = joinRuns(near.filter((l) => Math.abs(l[0] - l[2]) < 2).map((l) => ({ at: (l[0] + l[2]) / 2, a: Math.min(l[1], l[3]), b: Math.max(l[1], l[3]) })));
        const f = findFrame(H, V, size.w, size.h, t.x, t.y) ?? findAnyFrame(H, V, size.w, size.h, t.x, t.y);
        seen.set(id, f ? fitTo(readFigure(near, f, texts.filter((q) => q.x > f.x0 - 500 && q.x < f.x1 && q.y > f.y0 && q.y < f.y1)), size.w, size.h) : null);
      }
      if (seen.get(id)) out.set(key, seen.get(id));
    }
  }
  return out;
}

const HANDLES = [[/^レバ/, "lever"], [/^ケース/, "case"], [/^押し?棒/, "bar"], [/^押し?板/, "plate"], [/^引き?手/, "pull"], [/^(ノブ|握り)/, "lever"]];
/** 建具表の1行(記号の右に並ぶ文字)から、材質・取手・ドアクローザー・見込・戸の形を読む。 */
export function readHardware(cells) {
  const out = {}, has = (re) => cells.find((s) => re.test(s));
  const mat = has(/製|軽量/);
  if (mat) out.mat = /ステンレス/.test(mat) ? "sus" : /アルミ/.test(mat) ? "al" : /木/.test(mat) ? "wood" : /鋼/.test(mat) ? "steel" : undefined;
  for (const [re, name] of HANDLES) if (!out.handle && has(re)) out.handle = name;
  if (has(/^(DC|HC|CN)$/)) out.closer = true;
  if (has(/^(TH|PH)$/)) out.hinges = true;
  const form = has(/戸|枠$|間仕切/);
  if (form) {
    out.form = /引き?違/.test(form) ? "double-slide" : /引き?戸|引戸|吊/.test(form) ? "slide" : /両開/.test(form) ? "double" : /親子/.test(form) ? "uneven" : /片開/.test(form) ? "single" : /方枠/.test(form) ? "frame" : undefined;
    if (/ガラリ戸|ガラリ付/.test(form)) out.louver = true;
  }
  if (has(/^E型/)) out.outer = true; // 壁の外側に付く引戸
  if (cells.includes("F")) out.frost = true; // 型板ガラス
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

/** 窓の建具詳細図から、窓の納まり(外へ out・枠の見込 depth・室内へ in)を読む。横に「125 70 150」と並ぶ寸法。左が外。 */
export function readSash(texts) {
  if (!texts.some((t) => /額縁/.test(t.s)) || !texts.some((t) => /水切/.test(t.s))) return null;
  const nums = texts.filter((t) => /^\d{2,3}$/.test(t.s)).map((t) => ({ ...t, v: Number(t.s) })), got = [];
  for (const m of nums) {
    if (m.v < 60 || m.v > 130) continue;
    const row = nums.filter((t) => t !== m && Math.abs(t.y - m.y) < m.h * 0.6 && Math.abs(t.x - m.x) < m.h * 14);
    const l = row.filter((t) => t.x < m.x).sort((a, b) => b.x - a.x)[0], r = row.filter((t) => t.x > m.x).sort((a, b) => a.x - b.x)[0];
    if (l && r && l.v >= 40 && l.v <= 300 && r.v >= 50 && r.v <= 400) got.push(`${l.v},${m.v},${r.v}`);
  }
  const hit = mode(got);
  if (!hit) return null;
  const [out, depth, inn] = hit.split(",").map(Number);
  return { out, depth, in: inn };
}

/** 矩計図・詳細図の文字から、巾木の高さと、窓の上のブラインドボックスの大きさを読む。 */
export function readTrim(texts) {
  const base = [], box = [];
  for (const { s } of texts) {
    if (/撤去/.test(s)) continue;
    const b = s.match(/(?:^|[^A-Z])(?:VB|WB|巾木|幅木)\s*[::]?\s*H\s*=?\s*(\d{2,3})/);
    if (b && !/バルコニー|外部|屋上/.test(s)) base.push(Number(b[1]));
    const c = s.match(/(?:ブラインド|カーテン)\s*(?:ボックス|BOX).*?W\s*=?\s*(\d{2,3})\s*[x×X*]\s*H\s*=?\s*(\d{2,3})/i);
    if (c) box.push(`${c[1]},${c[2]}`);
  }
  const b = mode(box)?.split(",").map(Number);
  return { base: mode(base) ?? null, blind: b ? { w: b[0], h: b[1] } : null };
}
