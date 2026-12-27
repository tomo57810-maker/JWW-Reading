// 配管の高さを、図面の注記から決める。
//   「特記なき配管は全て床下配管とする」「ピット配管とする」→ その図面の管は、床下(u)。「(天井配管)」「(天井内)」と書き添えた管だけ、天井(c)。「床上コロガシ」は、床の上(f)。
//   注記のない図面は、決めない(画面の「床下の配管」の印に従う)。
const mk0 = (x1, y1, x2, y2) => {
  const len = Math.hypot(x2 - x1, y2 - y1) || 1e-9;
  return { x1, y1, x2, y2, len, ux: (x2 - x1) / len, uy: (y2 - y1) / len };
};
/** 点から線分まで: 位置 t と、直線からの離れ off。 */
const project0 = (r, x, y) => ({ t: (x - r.x1) * r.ux + (y - r.y1) * r.uy, off: Math.abs(-(x - r.x1) * r.uy + (y - r.y1) * r.ux) });

const UNDER = /(床下|ピット|土間下?)(内)?(埋設)?配管/, ALL = /特記|全て|すべて|全部|とする/;

/** 図面の管が、床下か。"u"=床下、null=書いていない。texts: 図面の文字([{s}]) */
export function levelOfSheet(texts) {
  if (texts.some((t) => UNDER.test(t.s) && (ALL.test(t.s) || t.s.length < 14))) return "u";
  // ガス・給水: バルブ・コックが「床上+100止め」なら、管は床下から立ち上がっている
  return texts.some((t) => /床上\s*\+?\s*\d+\s*(mm)?\s*止/.test(t.s)) ? "u" : null;
}

/** 管のそばの書き添え: 天井(c)・床上(f)・床下(u)。 */
const noteOf = (s) => (s.length > 24 || ALL.test(s) ? null : /天井(内|裏|配管|露出|吊)/.test(s) ? "c" : /床上.*(コロガシ|ころがし|転がし|露出)/.test(s) ? "f" : UNDER.test(s) ? "u" : null);

/**
 * 網に、高さの区分(level)を付ける。書き添えのある管は、高さの変わる所(turns・立管)までを、別の網に分ける。
 * lines: 引出線をさがす線([{x1,y1,x2,y2}] 実寸mm)
 */
export function applyLevels(nets, texts, lines, scale, level = levelOfSheet(texts)) {
  const fixed = (n) => n.system.duct || ["ref", "drain"].includes(n.system.key); // ダクト・冷媒・ドレンは、いつも天井の中
  let out = level ? nets.map((n) => (fixed(n) ? n : { ...n, level })) : nets;
  for (const t of texts) {
    const to = noteOf(t.s);
    if (!to || to === level) continue;
    const hit = edgeOf(out, t, lines, scale);
    if (!hit || fixed(hit.net)) continue;
    out = out.flatMap((n) => (n === hit.net ? split(n, hit.i, to) : [n]));
  }
  return out;
}

/** 書き添えの指す管: 引出線の先の管。引出線がなければ、すぐ横の管。 */
function edgeOf(nets, t, lines, scale) {
  const tips = [];
  for (const l of lines) {
    const q = mk0(l.x1, l.y1, l.x2, l.y2), p = project0(q, t.cx, t.cy);
    if (Math.abs(q.ux * t.ux + q.uy * t.uy) < 0.99 || q.len < t.w * 0.5 || q.len > t.w * 4 || p.off > t.h * 1.8 || p.t < -t.w * 0.3 || p.t > q.len + t.w * 0.3) continue;
    // 下線の端と、そこから折れた線の先
    for (const [x, y] of [[l.x1, l.y1], [l.x2, l.y2]]) {
      tips.push([x, y]);
      for (const k of lines) for (const [a, b, c, d] of [[k.x1, k.y1, k.x2, k.y2], [k.x2, k.y2, k.x1, k.y1]]) if (k !== l && Math.hypot(a - x, b - y) < 30) tips.push([c, d]);
    }
  }
  let best = null;
  const look = (x, y, tol) => {
    for (const net of nets) net.edges.forEach(([a, b], i) => {
      const [ax, ay] = net.nodes[a], [bx, by] = net.nodes[b], e = mk0(ax * scale, ay * scale, bx * scale, by * scale), p = project0(e, x, y);
      const d = Math.hypot(p.off, Math.max(0, -p.t, p.t - e.len));
      if (d < tol && (!best || d < best.d)) best = { net, i, d };
    });
  };
  for (const [x, y] of tips) look(x, y, 60);
  if (!best) look(t.cx, t.cy, t.h * 2);
  return best;
}

/** 辺 i から、高さの変わる所までを、別の網にする。 */
function split(net, i, level) {
  const stop = new Set([...(net.turns ?? []), ...net.risers.map((r) => r[0])]), mine = new Set([i]), stack = [i];
  while (stack.length) {
    const k = stack.pop();
    for (const n of net.edges[k].slice(0, 2)) if (!stop.has(n)) net.edges.forEach((e, j) => {
      if (!mine.has(j) && (e[0] === n || e[1] === n)) {
        mine.add(j);
        stack.push(j);
      }
    });
  }
  const pick = (own) => {
    const index = new Map(), nodes = [], id = (n) => (index.has(n) || (index.set(n, nodes.length), nodes.push(net.nodes[n])), index.get(n));
    const edges = net.edges.filter((_, j) => mine.has(j) === own).map(([a, b, d]) => [id(a), id(b), d]);
    const has = (n) => index.has(n), dia = (n) => Math.max(...edges.filter((e) => e[0] === n || e[1] === n).map((e) => e[2]));
    return { nodes, edges, has, id, dia };
  };
  const A = pick(true), B = pick(false);
  if (!B.edges.length) return [{ ...net, level }];
  const make = (P, extra, risers) => {
    const len = P.edges.reduce((s, [a, b]) => s + Math.hypot(P.nodes[a][0] - P.nodes[b][0], P.nodes[a][1] - P.nodes[b][1]), 0);
    return { ...net, ...extra, nodes: P.nodes, edges: P.edges, risers, turns: (net.turns ?? []).filter(P.has).map(P.id), len: (net.len * len) / (lenOf(net) || 1) };
  };
  const both = net.nodes.map((_, n) => n).filter((n) => A.has(n) && B.has(n));
  // 2つの高さをつなぐ、たての管
  const joint = both.map((n) => [A.id(n), Math.min(A.dia(A.id(n)), B.dia(B.id(n))), net.level ?? "?"]);
  const keep = (P) => net.risers.filter(([n]) => P.has(n) && !both.includes(n)).map(([n, ...r]) => [P.id(n), ...r]);
  return [make(A, { level }, [...keep(A), ...joint]), make(B, {}, keep(B))];
}
const lenOf = (net) => net.edges.reduce((s, [a, b]) => s + Math.hypot(net.nodes[a][0] - net.nodes[b][0], net.nodes[a][1] - net.nodes[b][1]), 0);

/** 系統の、その区分での高さ。level がなければ、under(画面の「床下の配管」の印)に従う。 */
export const heightOf = (sys, level, under = false) => (level === "f" ? 100 : (level ?? (under ? "u" : "c")) === "u" ? sys.zu : level === "c" && sys.z < 0 ? 2600 : sys.z);
export const LEVEL_NAMES = { u: "床下", c: "天井", f: "床上" };
