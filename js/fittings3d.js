// 扉・窓・ガラスの建具・三方枠を、枠・框・ガラス・取手・丁番・額縁・水切りなどの部品に分けて、3Dの形にする。
// 寸法は、建具表・姿図・建具詳細図から読んだ値(joinery.js)を使い、図面にない所だけ、ふつうの寸法(下の STD)を使う。
// ここの中の長さは、すべて実寸mm。s: 壁に沿った位置、d: 厚みの向き(壁の芯が0。壁の進む向きの左が+)、z: 高さ。
import { mirrorFigure } from "./figure.js";

export const STD = {
  winFrame: 45, winDepth: 70, stile: 45, sash: 30, // 窓の枠の見付・見込、戸の框の見付・見込
  casing: 25, casingOut: 15, drip: 125, dripOut: 20, casingIn: 150, // 額縁の見付・壁からの出、水切りの出・外壁からの出、額縁の見込
  doorFrame: 25, stop: 15, frameOut: 10, // 扉の枠の見付・戸当り・壁からの出
  leaf: { steel: 40, sus: 40, al: 40, wood: 36 }, // 扉の厚み
  handleZ: 1000, backset: 60, // 取手の高さ・扉の端からの位置
};
const GAP = 3; // 扉と枠のすき間

/** 1つの開口の中で使う、箱・面・線を作る道具。mm で指定する。 */
export function tools({ at, P, out, meta, k }) {
  const pt = (s, d, z) => P(...at(s * k, d * k), z);
  const quad = (c, mat) => out.quads.push({ c, ...meta, mat });
  const line = (a, b) => out.fitLines.push([pt(...a), pt(...b)]);
  /** 箱。outline: 前後の面のふちに線を引く */
  const box = (s0, s1, d0, d1, z0, z1, mat, outline = false) => {
    if (s1 - s0 < 0.5 || z1 - z0 < 0.5 || Math.abs(d1 - d0) < 0.5) return;
    const p = [[s0, d0], [s1, d0], [s1, d1], [s0, d1]], lo = p.map(([s, d]) => pt(s, d, z0)), hi = p.map(([s, d]) => pt(s, d, z1));
    for (let i = 0; i < 4; i++) quad([lo[i], lo[(i + 1) % 4], hi[(i + 1) % 4], hi[i]], mat);
    quad(hi, mat);
    quad(lo, mat);
    if (outline) for (const d of [d0, d1]) rim(s0, s1, d, z0, z1);
  };
  const rim = (s0, s1, d, z0, z1) => {
    line([s0, d, z0], [s1, d, z0]);
    line([s1, d, z0], [s1, d, z1]);
    line([s1, d, z1], [s0, d, z1]);
    line([s0, d, z1], [s0, d, z0]);
  };
  const pane = (s0, s1, d, z0, z1, mat = "glass") => {
    if (s1 - s0 > 1 && z1 - z0 > 1) quad([pt(s0, d, z0), pt(s1, d, z0), pt(s1, d, z1), pt(s0, d, z1)], mat);
  };
  /** 四角い輪(枠・框)。bottom が false のときは、下の横材がない三方の枠 */
  const ring = (s0, s1, d0, d1, z0, z1, w, mat, { bottom = true } = {}) => {
    box(s0, s0 + w, d0, d1, z0, z1, mat);
    box(s1 - w, s1, d0, d1, z0, z1, mat);
    box(s0 + w, s1 - w, d0, d1, z1 - w, z1, mat);
    if (bottom) box(s0 + w, s1 - w, d0, d1, z0, z0 + w, mat);
    for (const d of [d0, d1]) {
      rim(s0, s1, d, z0, z1);
      rim(s0 + w, s1 - w, d, bottom ? z0 + w : z0, z1 - w);
    }
  };
  /** 穴のあいた板(扉・ガラスの建具の框)。holes: [s0,z0,s1,z1] */
  const slab = (s0, s1, d0, d1, z0, z1, holes, mat) => {
    const hs = holes.map((h) => [Math.max(s0, h[0]), Math.max(z0, h[1]), Math.min(s1, h[2]), Math.min(z1, h[3])]).filter((h) => h[2] - h[0] > 5 && h[3] - h[1] > 5);
    const zs = [...new Set([z0, z1, ...hs.flatMap((h) => [h[1], h[3]])])].sort((a, b) => a - b);
    for (let i = 0; i + 1 < zs.length; i++) {
      // 高さごとに、穴と穴の間の板
      const m = (zs[i] + zs[i + 1]) / 2, cut = hs.filter((h) => h[1] < m && h[3] > m).sort((a, b) => a[0] - b[0]);
      let s = s0;
      for (const c of [...cut, [s1, 0, s1, 0]]) {
        if (c[0] - s > 0.5) for (const d of [d0, d1]) quad([pt(s, d, zs[i]), pt(c[0], d, zs[i]), pt(c[0], d, zs[i + 1]), pt(s, d, zs[i + 1])], mat);
        s = Math.max(s, c[2]);
      }
    }
    const edge = (a, b, c, d) => {
      for (const [p, q] of [[[a, b], [c, b]], [[c, b], [c, d]], [[c, d], [a, d]], [[a, d], [a, b]]]) quad([pt(p[0], d0, p[1]), pt(q[0], d0, q[1]), pt(q[0], d1, q[1]), pt(p[0], d1, p[1])], mat);
      for (const y of [d0, d1]) rim(a, c, y, b, d);
    };
    edge(s0, z0, s1, z1);
    for (const h of hs) edge(...h);
  };
  /** ガラリの羽根(ななめ)。side: 外(下がる)側 */
  const louver = (s0, s1, d0, d1, z0, z1, mat, side = 1) => {
    const n = Math.max(1, Math.min(24, Math.round((z1 - z0) / 60))), step = (z1 - z0) / n, a = side > 0 ? d1 : d0, b = side > 0 ? d0 : d1;
    for (let i = 0; i < n; i++) {
      const z = z0 + i * step;
      for (const t of [0, 5]) quad([pt(s0, a, z + t + 2), pt(s1, a, z + t + 2), pt(s1, b, z + t + step * 0.8), pt(s0, b, z + t + step * 0.8)], mat);
      line([s0, a, z + 4], [s1, a, z + 4]);
    }
  };
  return { pt, quad, line, box, rim, pane, ring, slab, louver };
}

const wide = (l) => l.x1 - l.x0;

/** 姿図は、扉のどちら側から見た絵か決まっていないので、平面図の扉の向き(丁番の側・親子の大きいほう)に合わせて、左右を入れ替える。 */
export function orient(fig, leaves) {
  if (!fig || !leaves?.length || !fig.leaves.length) return fig;
  const big = (list, w) => list.reduce((m, l) => (w(l) > w(m) ? l : m));
  if (fig.leaves.length === 1 || leaves.length === 1) {
    const f = big(fig.leaves, wide), p = big(leaves, (l) => l.u1 - l.u0);
    return f.h === p.h ? fig : mirrorFigure(fig);
  }
  const f = big(fig.leaves, wide), p = big(leaves, (l) => l.u1 - l.u0);
  if (p.u1 - p.u0 < 0.56 || wide(f) < fig.w * 0.56) return fig; // 同じ幅の両開き
  return (f.x0 + f.x1) / 2 < fig.w / 2 === (p.u0 + p.u1) / 2 < 0.5 ? fig : mirrorFigure(fig);
}

/** となり合う同じ幅の範囲を、1枚のガラスにまとめる(姿図の矢印などの線で、分かれて見えることがある)。 */
function lites(panes) {
  const out = panes.map((p) => [...p]);
  for (let i = 0; i < out.length; i++) for (let j = out.length - 1; j >= 0; j--) {
    if (i === j || !out[i] || !out[j]) continue;
    const a = out[i], b = out[j];
    if (Math.abs(a[0] - b[0]) < 4 && Math.abs(a[2] - b[2]) < 4 && (Math.abs(a[3] - b[1]) < 4 || Math.abs(b[3] - a[1]) < 4) && (a[4] === "glass" || b[4] === "glass")) {
      out[i] = [a[0], Math.min(a[1], b[1]), a[2], Math.max(a[3], b[3]), "glass"];
      out.splice(j, 1);
      if (j < i) i -= 1;
      j = out.length;
    }
  }
  return out;
}

/**
 * 扉1か所。o: { a, b, lo, hi(mm), fig, hw, leaves }、thick: 壁の厚み
 *   leaves(平面図から): [{ u0, u1(開口の中の位置 0〜1), h: 丁番の側 -1/1, side: 開く側 -1/1 }]
 */
export function buildDoor(o, ctx) {
  const t = tools(ctx), { thick, z0: floor } = ctx, hw = o.hw ?? {}, W = o.b - o.a, H = o.hi - o.lo;
  const steel = hw.mat === "sus" ? "sus" : hw.mat === "al" ? "frame" : hw.mat === "wood" ? "wood" : "door";
  if (W < 200 || H < 200) return t.box(o.a, o.b, -20, 20, o.lo, o.hi, steel, true);
  const FF = STD.doorFrame, dep = hw.dep && Math.abs(hw.dep - thick) < 120 ? hw.dep : thick + STD.frameOut * 2, h = dep / 2, raised = o.lo - floor > 30;
  // 引戸
  const slide = hw.form === "slide" || o.form === "slide";
  const T = STD.leaf[hw.mat] ?? 40;
  t.ring(o.a, o.b, -h, h, o.lo, o.hi, FF, steel, { bottom: raised });
  const a = o.a + FF, b = o.b - FF, zb = o.lo + (raised ? FF + GAP : 8), zt = o.hi - FF - GAP, clear = b - a;
  let fig = slide ? o.fig : orient(o.fig, o.leaves);
  // 扉1枚ごとの範囲
  let list;
  if (slide) list = [{ s0: a - 15, s1: b + 15, h: 0, side: hw.outer ? 1 : 0 }];
  else if (fig?.leaves.length) list = fig.leaves.map((l) => ({ s0: a + (clear * l.x0) / fig.w, s1: a + (clear * l.x1) / fig.w, h: l.h }));
  else if (o.leaves?.length) list = o.leaves.map((l) => ({ s0: a + clear * l.u0, s1: a + clear * l.u1, h: l.h }));
  else if (hw.form === "double" || (!hw.form && clear > 1350)) list = [{ s0: a, s1: a + clear / 2, h: -1 }, { s0: a + clear / 2, s1: b, h: 1 }];
  else list = [{ s0: a, s1: b, h: hw.form === "single" ? -1 : 0 }];
  list.sort((p, q) => p.s0 - q.s0);
  const side = o.leaves?.[0]?.side ?? 1;
  const main = list.reduce((m, l) => (l.s1 - l.s0 > m.s1 - m.s0 + 20 ? l : m));
  const holes = fig ? lites(fig.panes).filter((p) => p[4] !== "cross" && p[2] - p[0] < fig.w * 0.9).map((p) => [a + (clear * p[0]) / fig.w, o.lo + (H * p[1]) / fig.h, a + (clear * p[2]) / fig.w, o.lo + (H * p[3]) / fig.h, p[4]]) : [];
  if (!holes.length && hw.louver) for (const l of list) holes.push([l.s0 + 50, zb + 50, l.s1 - 50, zt - 50, "louver"]);
  for (const l of list) {
    const s0 = l.s0 + (slide ? 0 : GAP / 2), s1 = l.s1 - (slide ? 0 : GAP / 2);
    // 開く側の面に、扉の面をそろえる。引戸は、壁の中(または外側)
    const d1 = slide ? (hw.outer ? h + T + 8 : T / 2) : side > 0 ? h - 4 : -h + 4 + T, d0 = d1 - T, mid = (d0 + d1) / 2;
    const mine = holes.filter((p) => (p[0] + p[2]) / 2 > s0 && (p[0] + p[2]) / 2 < s1 && p[3] - p[1] > 30);
    t.slab(s0, s1, d0, d1, zb, zt, mine, steel);
    for (const p of mine) {
      if (p[4] === "louver") t.louver(p[0], p[2], d0 + 4, d1 - 4, p[1], p[3], steel, side);
      else {
        t.pane(p[0], p[2], mid, p[1], p[3], hw.frost ? "frost" : "glass");
        for (const [f0, f1] of [[d0 - 3, d0 + 6], [d1 - 6, d1 + 3]]) { // 押縁
          const w = 10;
          t.box(p[0], p[0] + w, f0, f1, p[1], p[3], steel);
          t.box(p[2] - w, p[2], f0, f1, p[1], p[3], steel);
          t.box(p[0] + w, p[2] - w, f0, f1, p[1], p[1] + w, steel);
          t.box(p[0] + w, p[2] - w, f0, f1, p[3] - w, p[3], steel);
        }
      }
    }
    if (slide) {
      // 押棒(両面)と、上のレールのカバー
      const free = fig?.slide > 0 ? s0 : s1, dir = fig?.slide > 0 ? 1 : -1, s = free + dir * (15 + STD.backset), c = Math.min(floor + STD.handleZ, zt - 400);
      for (const f of [-1, 1]) {
        const y = f > 0 ? d1 : d0;
        t.box(s - 12, s + 12, y + f * 35, y + f * 55, c - 300, c + 300, "hard");
        for (const z of [c - 260, c + 236]) t.box(s - 8, s + 8, Math.min(y, y + f * 35), Math.max(y, y + f * 35), z, z + 24, "hard");
      }
      if (hw.outer) {
        const go = fig?.slide ?? 1, w = W * 0.95;
        t.box(o.a - (go < 0 ? w : 30), o.b + (go > 0 ? w : 30), h, h + T + 35, o.hi - 10, o.hi + 130, steel, true);
      }
      continue;
    }
    // 戸当り(枠の出っぱり)は、扉の裏側
    const stopD = side > 0 ? [-h + 6, d0 - 2] : [d1 + 2, h - 6];
    if (l === list[0]) t.box(a, a + STD.stop, ...stopD, zb, zt, steel);
    if (l === list.at(-1)) t.box(b - STD.stop, b, ...stopD, zb, zt, steel);
    t.box(l.s0 + (l === list[0] ? STD.stop : 0), l.s1 - (l === list.at(-1) ? STD.stop : 0), ...stopD, zt - STD.stop, zt + GAP, steel);
    if (!l.h) continue;
    const hinge = l.h < 0 ? l.s0 : l.s1, free = l.h < 0 ? l.s1 : l.s0, face = side > 0 ? d1 : d0;
    for (const z of [zb + 200, (zb + zt) / 2, zt - 250]) t.box(hinge - 7, hinge + 7, face + side * -2, face + side * 12, z, z + 100, "hard"); // 丁番は3か所
    if (l === main) {
      const s = free + l.h * STD.backset, z = floor + STD.handleZ > zb + 150 && floor + STD.handleZ < zt - 100 ? floor + STD.handleZ : (zb + zt) / 2;
      handle(t, hw.handle ?? "lever", s, l.h, d0, d1, z);
      if (hw.closer) {
        const c = hinge - l.h * 170, y0 = face, y1 = face + side * 48;
        t.box(c - 120, c + 120, Math.min(y0, y1), Math.max(y0, y1), zt - 95, zt - 35, "hard", true);
        t.box(Math.min(c, c - l.h * 230), Math.max(c, c - l.h * 230), Math.min(y0 + side * 18, y0 + side * 30), Math.max(y0 + side * 18, y0 + side * 30), zt - 33, zt - 22, "hard");
      }
    }
  }
}

/** 取手。s: 位置、dir: 丁番のある向き(レバーの延びる向き)、d0〜d1: 扉の厚み */
function handle(t, kind, s, dir, d0, d1, z) {
  for (const f of [-1, 1]) {
    const y = f > 0 ? d1 : d0, put = (s0, s1, u0, u1, z0, z1) => t.box(Math.min(s0, s1), Math.max(s0, s1), Math.min(y + f * u0, y + f * u1), Math.max(y + f * u0, y + f * u1), z0, z1, "hard");
    if (kind === "lever") {
      put(s - 22, s + 22, 0, 6, z - 110, z + 60); // 台座
      put(s - 9, s + 9, 6, 48, z - 9, z + 9);
      put(s - 9, s + dir * 125, 40, 56, z - 9, z + 9);
      put(s - 11, s + 11, 6, 16, z - 80, z - 58); // 鍵穴・つまみ
    } else if (kind === "case") {
      put(s - 30, s + 30, 0, 5, z - 60, z + 60);
      put(s - 18, s + 18, 5, 14, z - 40, z + 20);
    } else if (kind === "plate") put(s - 50, s + 50, 0, 6, z - 150, z + 150);
    else if (kind === "pull") put(s - 22, s + 22, 0, 4, z - 60, z + 60);
    else {
      put(s - 12, s + 12, 35, 55, z - 250, z + 250);
      put(s - 8, s + 8, 0, 35, z - 215, z - 195);
      put(s - 8, s + 8, 0, 35, z + 195, z + 215);
    }
  }
}

/** 三方枠(扉のない出入口の枠)。 */
export function buildOpenFrame(o, ctx) {
  const t = tools(ctx), h = ctx.thick / 2 + 15;
  t.ring(o.a, o.b, -h, h, o.lo, o.hi, 25, o.hw?.mat === "sus" ? "sus" : "door", { bottom: false });
}

/** 玄関などのガラスの建具。o.part: 姿図のうち、この開口に当たる範囲 [x0, x1]。姿図がなければ、枠とガラスだけ。 */
export function buildScreen(o, ctx) {
  const t = tools(ctx), mat = o.hw?.mat === "al" ? "frame" : "sus", W = o.b - o.a, D = Math.min(o.hw?.dep ?? 70, Math.max(ctx.thick, 70)) / 2;
  if (!o.fig || !o.part) {
    if (W < 200) return t.pane(o.a, o.b, 0, o.lo, o.hi);
    t.ring(o.a, o.b, -D, D, o.lo, o.hi, 40, mat);
    return t.pane(o.a + 40, o.b - 40, 0, o.lo + 40, o.hi - 40);
  }
  const f = o.fig, [x0, x1] = o.part, k = W / (x1 - x0), m = (o.hi - o.lo) / f.h, S = (x) => o.a + (x - x0) * k, Z = (z) => o.lo + z * m;
  const panes = lites(f.panes).filter((p) => p[4] !== "blank" && p[4] !== "cross");
  const cut = (p) => [Math.max(o.a, S(p[0])), Z(p[1]), Math.min(o.b, S(p[2])), Z(p[3]), p[4]];
  const leaves = f.leaves.map((l) => ({ ...l, s0: S(l.x0), s1: S(l.x1), z0: Z(l.z0), z1: Z(l.z1) })).filter((l) => l.s1 > o.a + 20 && l.s0 < o.b - 20);
  const inLeaf = (p) => leaves.some((l) => (p[0] + p[2]) / 2 > l.s0 && (p[0] + p[2]) / 2 < l.s1 && (p[1] + p[3]) / 2 < l.z1);
  const mine = panes.map(cut).filter((p) => p[2] - p[0] > 20);
  t.slab(o.a, o.b, -D, D, o.lo, o.hi, [...mine.filter((p) => !inLeaf(p)), ...leaves.map((l) => [l.s0, l.z0, l.s1, l.z1])], mat);
  for (const p of mine.filter((q) => !inLeaf(q))) t.pane(p[0], p[2], 0, p[1], p[3], p[4] === "frost" ? "frost" : "glass");
  for (const l of leaves) {
    const inn = mine.filter(inLeaf).filter((p) => (p[0] + p[2]) / 2 > l.s0 && (p[0] + p[2]) / 2 < l.s1);
    t.slab(Math.max(o.a, l.s0 + GAP), Math.min(o.b, l.s1 - GAP), -20, 20, l.z0 + 8, l.z1 - GAP, inn, mat);
    for (const p of inn) t.pane(p[0], p[2], 0, p[1], p[3]);
    const free = l.h < 0 ? l.s1 : l.s0;
    handle(t, o.hw?.handle ?? "bar", free + l.h * STD.backset, l.h, -20, 20, ctx.z0 + STD.handleZ);
  }
}

/**
 * 窓。o: { a, b, lo, hi(mm), form, transom, fig, sash: { out, depth, in }, side: 外の側 -1/1/0, blind: { w, h } }
 *   形は、姿図の割り(fig)があればそれで、なければ form(引違い・開き・はめ殺し・ガラリ)で決める。
 */
export function buildWindow(o, ctx) {
  const t = tools(ctx), { thick } = ctx, F = STD.winFrame, ST = STD.stile, SA = STD.sash;
  const wideW = o.b - o.a, high = o.hi - o.lo, e = o.side ?? 0;
  if (wideW < 250 || high < 250) {
    if (wideW < 120 || high < 120) return t.pane(o.a, o.b, 0, o.lo, o.hi);
    t.ring(o.a, o.b, -35, 35, o.lo, o.hi, 25, "frame");
    return t.pane(o.a + 25, o.b - 25, 0, o.lo + 25, o.hi - 25);
  }
  // 厚みの中の位置: 外壁の面から、水切りの出だけ内へ入った所に、枠の外の面がくる
  const D = Math.min(o.sash?.depth ?? STD.winDepth, Math.max(thick, 60)), half = thick / 2;
  const set = e && o.sash ? Math.min(Math.max(0, o.sash.out - STD.dripOut), Math.max(0, (thick - D) * 0.75)) : (thick - D) / 2;
  const c = e ? e * (half - set - D / 2) : 0, d0 = c - D / 2, d1 = c + D / 2;
  t.ring(o.a, o.b, d0, d1, o.lo, o.hi, F, "frame");
  const a = o.a + F, b = o.b - F, z0 = o.lo + F, louverSide = e || 1;
  let z1 = o.hi - F;
  const tr = o.transom && o.transom.h + o.transom.bar < high - 300 ? o.transom : null, low = tr ? o.hi - tr.h - tr.bar : o.hi;
  if (tr) {
    const top = o.hi - tr.h;
    t.box(a, b, d0, d1, low, top, "frame", true);
    // 欄間の割り(姿図の、上のほうの四角)
    const cols = (o.fig?.panes ?? []).filter((p) => p[1] > o.fig.h - tr.h - 20 && p[2] - p[0] < o.fig.w * 0.9).map((p) => [o.a + (p[0] / o.fig.w) * wideW, o.a + (p[2] / o.fig.w) * wideW]).sort((p, q) => p[0] - q[0]);
    const cells = cols.length > 1 ? cols : [[o.a, o.b]];
    cells.forEach(([u, v], i) => {
      const s0 = i ? u : a, s1 = i === cells.length - 1 ? b : v;
      if (i) t.box(cells[i - 1][1], u, d0, d1, top, z1, "frame", true); // 方立
      if (tr.kind === "panel") {
        t.box(s0, s1, c - 13, c + 13, top, z1, "panel", true); // 複合パネル t26
        for (const y of [-1, 1]) { // 押縁
          t.box(s0, s0 + 12, c + y * 13, c + y * 24, top, z1, "frame");
          t.box(s1 - 12, s1, c + y * 13, c + y * 24, top, z1, "frame");
          t.box(s0, s1, c + y * 13, c + y * 24, top, top + 12, "frame");
          t.box(s0, s1, c + y * 13, c + y * 24, z1 - 12, z1, "frame");
        }
      } else if (tr.kind === "louver") t.louver(s0, s1, d0 + 8, d1 - 8, top, z1, "frame", louverSide);
      else t.pane(s0, s1, c, top, z1);
    });
    z1 = low;
  }
  const mid = (a + b) / 2;
  const cellsOf = () => (o.fig?.panes ?? []).filter((p) => p[3] < o.fig.h * (tr ? (low - o.lo) / high : 1) + 30 && p[3] - p[1] > 300 && p[2] - p[0] < o.fig.w * 0.9).sort((p, q) => p[0] - q[0]);
  const cells = cellsOf();
  const mat = (p) => (p?.[4] === "frost" ? "frost" : "glass");
  /** 障子1枚(框とガラス) */
  const sash = (s0, s1, d, glass = "glass") => {
    t.ring(s0, s1, d - SA / 2, d + SA / 2, z0, z1, ST, "frame");
    t.pane(s0 + ST, s1 - ST, d, z0 + ST, z1 - ST, glass);
  };
  if (o.form === "slide") {
    // 引違い: 室内から見て右の戸が、手前(室内側)
    const inn = e ? -e : 1, off = SA * 0.6;
    const nearA = inn > 0; // 室内が d の正の側のとき、右は a の側
    sash(a, mid + ST / 2, (nearA ? inn : -inn) * off + c, mat(cells[0]));
    sash(mid - ST / 2, b, (nearA ? -inn : inn) * off + c, mat(cells[1] ?? cells[0]));
    const y = c + inn * (off + SA / 2), z = (z0 + z1) / 2; // クレセント(鍵)
    t.box(mid - 14, mid + 14, Math.min(y, y + inn * 12), Math.max(y, y + inn * 12), z - 40, z + 40, "hard");
    t.box(mid - 6, mid + 6, Math.min(y + inn * 12, y + inn * 30), Math.max(y + inn * 12, y + inn * 30), z - 10, z + 45, "hard");
  } else if (o.form === "swing") {
    const n = cells.length > 1 ? cells : wideW > 1100 ? [null, null] : [null], step = (b - a) / n.length;
    n.forEach((p, i) => {
      const s0 = a + step * i, s1 = s0 + step, inn = e ? -e : 1;
      if (i) t.box(s0 - 20, s0 + 20, d0, d1, z0, z1, "frame", true); // 方立
      const u = s0 + (i ? 20 : 0), v = s1 - (i < n.length - 1 ? 20 : 0);
      if (p?.[4] === "fix") return t.pane(u, v, c, z0, z1);
      sash(u, v, c, mat(p));
      const y = c + inn * (SA / 2), s = i ? v - ST / 2 : u + ST / 2; // ハンドル
      t.box(s - 10, s + 10, Math.min(y, y + inn * 28), Math.max(y, y + inn * 28), (z0 + z1) / 2 - 60, (z0 + z1) / 2 + 60, "hard");
    });
  } else if (o.form === "louver") t.louver(a, b, d0 + 6, d1 - 6, z0, z1, "frame", louverSide);
  else if (cells.length > 1 && !o.form) {
    cells.forEach((p, i) => {
      const s0 = i ? o.a + (p[0] / o.fig.w) * wideW : a, s1 = i === cells.length - 1 ? b : o.a + (p[2] / o.fig.w) * wideW;
      if (i) t.box(o.a + (cells[i - 1][2] / o.fig.w) * wideW, s0, d0, d1, z0, z1, "frame", true);
      t.pane(s0, s1, c, z0, z1, mat(p));
    });
  } else t.pane(a, b, c, z0, z1, mat(cells[0]));
  if (!e || !o.sash) return;
  // 額縁・膳板(室内側)
  const inFace = c - (e * D) / 2, inEnd = -e * (half + STD.casingOut), lo = Math.min(inFace, inEnd), hi = Math.max(inFace, inEnd);
  if (hi - lo > 15) t.ring(o.a, o.b, lo, hi, o.lo, o.hi, STD.casing, "trim");
  // 水切り(外側。外へ向かって下がる)
  const y0 = c + (e * D) / 2, y1 = e * (half + STD.dripOut), z = o.lo + F * 0.5, drop = Math.abs(y1 - y0) * 0.2, g = [[o.a, z], [o.b, z]];
  for (const u of [0, 14]) t.quad([t.pt(g[0][0], y0, z - u), t.pt(g[1][0], y0, z - u), t.pt(g[1][0], y1, z - drop - u), t.pt(g[0][0], y1, z - drop - u)], "frame");
  t.quad([t.pt(o.a, y1, z - drop), t.pt(o.b, y1, z - drop), t.pt(o.b, y1, z - drop - 24), t.pt(o.a, y1, z - drop - 24)], "frame");
  t.line([o.a, y1, z - drop], [o.b, y1, z - drop]);
  // ブラインドボックス(窓の上、室内側。下が開いた箱)
  if (o.blind && wideW > 900) {
    const b0 = inEnd, b1 = inEnd - e * o.blind.w, s0 = o.a - 175, s1 = o.b + 175, zb = low - 10, zt = zb + o.blind.h, r = (p, q) => [Math.min(p, q), Math.max(p, q)];
    t.box(s0, s1, ...r(b1, b1 - e * 12), zb, zt, "trim", true);
    t.box(s0, s1, ...r(b0, b1), zt - 12, zt, "trim");
    t.box(s0, s0 + 12, ...r(b0, b1), zb, zt, "trim");
    t.box(s1 - 12, s1, ...r(b0, b1), zb, zt, "trim");
  }
}
