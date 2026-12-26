// 機器・衛生器具の3Dの形。大きさは、図面の幅・奥行と、カタログの寸法(equip-catalog.js)から決める。
// 長さは実寸mm。s: 幅の向き(中心が0)、d: 奥行の向き(+が前=使う人の側・吹き出す側)、z: 床からの高さ。
import { tools } from "./fittings3d.js";
import { CATALOG, equipName, FURNITURE, outdoorSize, PLATES } from "./equip-catalog.js";

const W = "eqWhite", C = "eqCeramic", S = "eqSteel", D = "eqDark", I = "eqIvory", U = "eqSus", H = "eqChrome", G = "eqGlass", R = "eqRed", B = "eqBlue", Y = "eqYellow", L = "eqLamp", K = "eqGreen", M = "eqWood";

/** 曲面などを足した道具。 */
function kit(ctx) {
  const t = tools(ctx), { out, meta } = ctx;
  /** 輪(同じ数の点)を、下から順につなぐ。cap: 上下をふさぐ */
  const loft = (rings, mat, { top = false, bottom = false } = {}) => {
    const P = rings.map(([pts, z]) => pts.map(([s, d]) => t.pt(s, d, z)));
    for (let i = 1; i < P.length; i++) P[i].forEach((_, k) => {
      const m = (k + 1) % P[i].length;
      t.quad([P[i - 1][k], P[i - 1][m], P[i][m], P[i][k]], mat);
    });
    const lid = (l) => { for (let k = 1; k + 1 < l.length; k += 2) t.quad([l[0], l[k], l[k + 1], l[Math.min(k + 2, l.length - 1)]], mat); };
    if (top) lid(P.at(-1));
    if (bottom) lid(P[0]);
  };
  const tube = (pts, r, mat) => out.tubes.push({ pts: pts.map((p) => t.pt(...p)), r: r / 1000, ...meta, mat });
  /** 角を丸めた四角の輪。前(+d)側だけ丸めるときは rb = 0 */
  const round = (s0, s1, d0, d1, rf, rb = rf) => {
    const pts = [], arc = (cs, cd, r, a) => { for (let i = 0; i <= 6; i++) { const q = ((a + i * 15) * Math.PI) / 180; pts.push([cs + r * Math.cos(q), cd + r * Math.sin(q)]); } };
    arc(s1 - rf, d1 - rf, rf, 0);
    arc(s0 + rf, d1 - rf, rf, 90);
    arc(s0 + rb, d0 + rb, rb, 180);
    arc(s1 - rb, d0 + rb, rb, 270);
    return pts;
  };
  const oval = (cs, cd, rs, rf, rb = rf, n = 28) => Array.from({ length: n }, (_, i) => { const a = (i / n) * 2 * Math.PI, q = Math.sin(a); return [cs + rs * Math.cos(a), cd + (q > 0 ? rf : rb) * q]; });
  /** 穴のあいた天板。holes: [s0,d0,s1,d1] */
  const deck = (s0, s1, d0, d1, z0, z1, holes, mat) => {
    const ds = [...new Set([d0, d1, ...holes.flatMap((h) => [h[1], h[3]])])].filter((v) => v >= d0 && v <= d1).sort((a, b) => a - b);
    for (let i = 0; i + 1 < ds.length; i++) {
      const m = (ds[i] + ds[i + 1]) / 2;
      let s = s0;
      for (const c of [...holes.filter((h) => h[1] < m && h[3] > m).sort((a, b) => a[0] - b[0]), [s1, 0, s1, 0]]) {
        if (c[0] - s > 0.5) for (const z of [z0, z1]) t.quad([t.pt(s, ds[i], z), t.pt(c[0], ds[i], z), t.pt(c[0], ds[i + 1], z), t.pt(s, ds[i + 1], z)], mat);
        s = Math.max(s, c[2]);
      }
    }
    for (const [a, b, c, e] of [[s0, d0, s1, d0], [s1, d0, s1, d1], [s1, d1, s0, d1], [s0, d1, s0, d0]]) {
      t.quad([t.pt(a, b, z0), t.pt(c, e, z0), t.pt(c, e, z1), t.pt(a, b, z1)], mat);
      t.line([a, b, z1], [c, e, z1]);
    }
  };
  /** 四角い水槽(上があいた箱)。 */
  const tub = (s0, s1, d0, d1, z0, z1, mat, r = 45) => {
    loft([[round(s0 + 25, s1 - 25, d0 + 25, d1 - 25, r), z0], [round(s0 + 6, s1 - 6, d0 + 6, d1 - 6, r), z0 + 25], [round(s0, s1, d0, d1, r), z1]], mat, { bottom: true });
  };
  /** 蛇口。s,d: 付け根、z: 付け根の高さ、reach: 前へ出る長さ */
  const faucet = (s, d, z, reach = 150, up = 150) => {
    tube([[s, d, z], [s, d, z + up - 30], [s, d + 12, z + up - 8], [s, d + 35, z + up]], 11, H);
    tube([[s, d + 30, z + up], [s, d + reach - 20, z + up], [s, d + reach - 4, z + up - 8], [s, d + reach, z + up - 35]], 9, H);
    t.box(s - 20, s + 20, d - 20, d + 20, z, z + 12, H);
    t.box(s - 7, s + 7, d - 10, d + 55, z + up + 8, z + up + 18, H);
  };
  /** 細い横線の並ぶ格子(吸込口など)。下向きの面 */
  const slats = (s0, s1, d0, d1, z, step, mat, along = "s") => {
    if (along === "s") for (let d = d0 + step / 2; d < d1; d += step) t.box(s0, s1, d - step * 0.17, d + step * 0.17, z, z + 9, mat);
    else for (let s = s0 + step / 2; s < s1; s += step) t.box(s - step * 0.17, s + step * 0.17, d0, d1, z, z + 9, mat);
  };
  return { ...t, loft, tube, round, oval, deck, tub, faucet, slats };
}

const SHAPES = {
  /** 天井カセット(4方向): z0 が天井の面。パネルは天井の下、本体は天井の上 */
  ac4(p, t, z) {
    const c = CATALOG.ac4, w = p.w, h = w / 2, k = w / c.panel[0], T = c.panel[2], b = (c.body[0] * k) / 2, a = (c.intake * k) / 2, sl = (c.slot[0] * k) / 2, sw = c.slot[1] * k, e = 36 * k;
    t.box(-b, b, -b, b, z + 17, z + 17 + c.body[2], S, true);
    // パネル: 外の枠 → 吹出口の溝 → 中の吸込口
    t.loft([[t.round(-h + 14, h - 14, -h + 14, h - 14, 30), z - T], [t.round(-h, h, -h, h, 34), z - T * 0.45], [t.round(-h, h, -h, h, 34), z]], W, { bottom: true, top: true });
    for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const near = h - e - sw, far = h - e, box = (q0, q1, n, f, z0, z1, m) => (u ? t.box(Math.min(u * n, u * f), Math.max(u * n, u * f), q0, q1, z0, z1, m) : t.box(q0, q1, Math.min(v * n, v * f), Math.max(v * n, v * f), z0, z1, m));
      box(-sl, sl, near, far, z - T - 1.5, z - T + 1, D);
      box(-sl + 6, sl - 6, near + sw * 0.25, far - 6, z - T - 9, z - T - 2, W); // 風向きの羽根
    }
    t.box(-a, a, -a, a, z - T - 3, z - T, D);
    t.slats(-a + 8, a - 8, -a + 8, a - 8, z - T - 9, 26 * k, W);
    t.ring(-a, a, 0, 0, 0, 0, 0, W);
    for (const [q0, q1, r0, r1] of [[-a, a, -a, -a + 12], [-a, a, a - 12, a], [-a, -a + 12, -a, a], [a - 12, a, -a, a]]) t.box(q0, q1, r0, r1, z - T - 11, z - T, W);
  },
  ac1(p, t, z) {
    const c = CATALOG.ac1, w = p.w / 2, d = p.d / 2, T = c.panel[2], bw = w * 0.9, bd = d * 0.9;
    t.box(-bw, bw, -bd, bd, z + 5, z + 5 + c.body[2], S, true);
    t.loft([[t.round(-w + 8, w - 8, -d + 8, d - 8, 22), z - T], [t.round(-w, w, -d, d, 26), z]], W, { bottom: true, top: true });
    const s = w * 0.81, f = d - 60;
    t.box(-s, s, f - 92, f, z - T - 1.5, z - T + 1, D);
    t.box(-s + 6, s - 6, f - 70, f - 8, z - T - 9, z - T - 2, W);
    const g0 = -d + 70, g1 = Math.max(g0 + 80, f - 150);
    t.box(-s, s, g0, g1, z - T - 2, z - T, D);
    t.slats(-s + 6, s - 6, g0 + 6, g1 - 6, z - T - 8, 24, W);
  },
  acH(p, t, z) {
    const h = CATALOG.acH.h, w = p.w / 2, d = p.d / 2, top = z - 40, lo = top - h;
    // 前の下を、斜めに落とした箱
    const prof = [[-d, top], [-d, lo], [d - 190, lo], [d, lo + 110], [d, top]], side = (s) => prof.map(([y, q]) => t.pt(s, y, q));
    const a = side(-w), b = side(w);
    prof.forEach((_, i) => { const j = (i + 1) % prof.length; t.quad([a[i], a[j], b[j], b[i]], W); });
    for (const l of [a, b]) { t.quad([l[0], l[1], l[2], l[3]], W); t.quad([l[0], l[3], l[4], l[4]], W); }
    t.box(-w + 40, w - 40, -d + 60, d - 230, lo - 2, lo + 1, D);
    t.slats(-w + 46, w - 46, -d + 66, d - 236, lo - 8, 28, W);
    t.quad([t.pt(-w + 50, d - 160, lo + 15), t.pt(w - 50, d - 160, lo + 15), t.pt(w - 50, d - 28, lo + 92), t.pt(-w + 50, d - 28, lo + 92)].map((q) => [q[0], q[1] - 0.002, q[2]]), D);
    for (const s of [-w + 60, w - 60]) for (const y of [-d + 80, d - 80]) t.tube([[s, y, top], [s, y, z + 200]], 5, S);
  },
  acW(p, t, z) {
    const h = CATALOG.acW.h, w = p.w / 2, d = p.d / 2;
    t.loft([[t.round(-w, w, -d, d - 50, 20, 4), z], [t.round(-w, w, -d, d, 25, 4), z + 70], [t.round(-w, w, -d, d, 25, 4), z + h - 40], [t.round(-w, w, -d, d - 15, 20, 4), z + h]], W, { top: true, bottom: true });
    t.box(-w + 60, w - 60, d - 90, d - 45, z - 2, z + 6, D);
    t.line([-w, d + 1, z + 78], [w, d + 1, z + 78]);
  },
  acF(p, t, z) {
    const h = CATALOG.acF.h, w = p.w / 2, d = p.d / 2;
    t.box(-w, w, -d, d, z, z + h, W, true);
    for (const [a, b] of [[h - 380, h - 80], [120, 620]]) { t.box(-w + 50, w - 50, d, d + 2, z + a, z + b, D); for (let q = a + 15; q < b; q += 30) t.box(-w + 52, w - 52, d + 2, d + 10, z + q, z + q + 9, W); }
  },
  acD(p, t, z) {
    const h = CATALOG.acD.h, w = p.w / 2, d = p.d / 2;
    t.box(-w, w, -d, d, z + 60, z + 60 + h, S, true);
    t.box(-w * 0.85, w * 0.85, d, d + 80, z + 95, z + 25 + h, S, true);
  },
  /** 室外機: z0 が脚の下。前に羽根と網、後ろと左に熱交換器のひれ、右に配管のつなぎ口。下は、床の上の架台 */
  outdoor(p, t, z) {
    const { h } = p, w = p.w / 2, d = p.d / 2, f = h > 1000 ? 2 : 1, cx = p.w * -0.16, r = Math.min(p.w * 0.27, (h / f) * 0.36), lo = z + 25;
    t.loft([[t.round(-w, w, -d, d, 18), lo], [t.round(-w, w, -d, d, 18), z + h - 12], [t.round(-w - 6, w + 6, -d - 6, d + 6, 20), z + h - 12], [t.round(-w - 6, w + 6, -d - 6, d + 6, 20), z + h]], I, { top: true, bottom: true });
    for (let i = 0; i < f; i++) {
      const c = lo + ((h - 25) * (i + 0.5)) / f, ring = (q, y) => Array.from({ length: 28 }, (_, k) => { const a = (k / 28) * 2 * Math.PI; return t.pt(cx + q * Math.cos(a), y, c + q * Math.sin(a)); });
      const disc = ring(r, d + 1), mid = t.pt(cx, d + 1, c);
      disc.forEach((q, k) => { const m = disc[(k + 1) % 28]; t.quad([mid, q, m, m], D); });
      // 羽根3枚と、まわりの輪・網
      for (let k = 0; k < 3; k++) { const a = (k * 2 * Math.PI) / 3, b = a + 1.05, g = (q, n, y) => t.pt(cx + q * Math.cos(n), y, c + q * Math.sin(n)); t.quad([g(r * 0.18, a, d + 5), g(r * 0.92, a + 0.25, d + 5), g(r * 0.88, b, d + 9), g(r * 0.18, b, d + 9)], S); }
      for (const q of [0.25, 0.45, 0.65, 0.85, 1.04]) { const l = ring(r * q, d + 24); out3(t, l, q > 1 ? 7 : 2.5, I); }
      for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4 + 0.2, g = (q) => [cx + q * Math.cos(a), d + 24, c + q * Math.sin(a)]; t.tube([g(r * 0.12), g(r * 1.04)], 2.5, I); }
    }
    for (let q = lo + 40; q < z + h - 50; q += 42) { t.box(-w + 30, w - 60, -d - 3, -d + 1, q, q + 20, D); t.box(-w - 3, -w + 1, -d + 35, d - 35, q, q + 20, D); }
    t.line([w * 0.56, d + 1, lo], [w * 0.56, d + 1, z + h - 14]);
    // 配管のつなぎ口のカバー(右の横)と、脚
    t.box(w, w + 42, -d + 40, d - 60, lo + 60, lo + 330, I, true);
    for (const s of [-1, 1]) t.box(s * p.w * 0.315 - 25, s * p.w * 0.315 + 25, -d - 40, d + 40, z, z + 25, S, true);
    if (z - (p.base ?? 0) > 60) {
      // 架台(山形鋼)
      const g = p.base ?? 0;
      for (const y of [-d - 25, d + 25]) t.box(-w * 0.9, w * 0.9, y - 25, y + 25, z - 50, z, S, true);
      for (const s of [-w * 0.8, w * 0.8]) for (const y of [-d - 25, d + 25]) t.box(s - 20, s + 20, y - 20, y + 20, g, z - 50, S, true);
    }
  },
  heu(p, t, z) {
    const { h } = CATALOG.heu, w = p.w / 2, d = p.d / 2, lo = z - h / 2;
    t.box(-w, w, -d, d, lo, lo + h, S, true);
    t.box(-w * 0.35, w * 0.35, -d - 2, -d, lo + 60, lo + h - 60, D); // 制御箱の側
    for (const s of [-1, 1]) for (const y of [-1, 1]) {
      t.tube([[s * w, y * d * 0.62, z], [s * (w + 90), y * d * 0.62, z]], Math.min(p.spigot ?? 200, 200) / 2 + 6, S);
      t.box(s * (w - 100) - 25, s * (w - 100) + 25, y > 0 ? d : -d - 40, y > 0 ? d + 40 : -d, lo + h - 40, lo + h - 32, S);
      t.tube([[s * (w - 100), y * (d + 22), lo + h - 36], [s * (w - 100), y * (d + 22), lo + h + 250]], 5, S);
    }
  },
  heuC(p, t, z) {
    const c = CATALOG.heuC, w = p.w / 2, d = p.d / 2, [pw, pd] = (p.panel ?? [p.w * 0.65, p.d * 1.35]).map((v) => v / 2), T = c.panel;
    t.box(-w, w, -d, d, z + 5, z + 5 + c.h, S, true);
    const a = Math.min(pw, w * 0.95);
    t.loft([[t.round(-a + 8, a - 8, -pd + 8, pd - 8, 18), z - T], [t.round(-a, a, -pd, pd, 22), z]], W, { bottom: true, top: true });
    for (const s of [-1, 1]) {
      const y0 = s > 0 ? pd * 0.35 : -pd * 0.82, y1 = s > 0 ? pd * 0.82 : -pd * 0.35;
      t.box(-a * 0.82, a * 0.82, y0, y1, z - T - 2, z - T, D);
      t.slats(-a * 0.82 + 4, a * 0.82 - 4, y0 + 4, y1 - 4, z - T - 8, 24, W);
    }
  },
  fan(p, t, z) {
    const w = p.w / 2, d = p.d / 2, h = Math.min(CATALOG.fan.h, p.w * 1.1) / 2;
    t.box(-w, w, -d + 40, d - 40, z - h, z + h, S, true);
    for (const y of [-1, 1]) t.tube([[0, y * (d - 40), z], [0, y * (d + 20), z]], Math.min(w, h) * 0.75, S);
    t.box(w, w + 60, -60, 60, z - 60, z + 60, D);
    for (const s of [-1, 1]) for (const y of [-1, 1]) t.tube([[s * (w + 15), y * (d - 90), z + h - 20], [s * (w + 15), y * (d - 90), z + h + 200]], 5, S);
  },
  /** 天井換気扇: 天井の上の箱と、下のうすい格子 */
  cfan(p, t, z) {
    const w = Math.max(p.w, 240) / 2, d = Math.max(p.d, 240) / 2;
    t.box(-w * 0.85, w * 0.85, -d * 0.85, d * 0.85, z, z + CATALOG.cfan.h, S, true);
    t.loft([[t.round(-w + 14, w - 14, -d + 14, d - 14, 16), z - 24], [t.round(-w, w, -d, d, 20), z - 8], [t.round(-w, w, -d, d, 20), z]], W, { bottom: true, top: true });
    for (const q of [-1, 1]) t.box(-w * 0.75, w * 0.75, q * d * 0.72 - 10, q * d * 0.72 + 10, z - 26, z - 23, D);
    t.slats(-w * 0.75, w * 0.75, -d * 0.55, d * 0.55, z - 28, 32, W);
  },
  /** 制気口: z0 が天井の面。吹出口は四角い羽根の輪、吸込口は細い格子。外の四角は、天井の上の箱(チャンバー) */
  grille(p, t, z) {
    const [a, b] = (p.face ?? [p.w * 0.8, p.d * 0.8]).map((v) => v / 2);
    if (p.w / 2 > a + 15) t.box(-p.w / 2, p.w / 2, -p.d / 2, p.d / 2, z + 25, z + CATALOG.grille.box + 60, S, true);
    t.box(-a, a, -b, b, z - 3, z, D);
    if (p.way === "SA" && a / b < 1.4 && b / a < 1.4) for (let i = 0; i < 4; i++) {
      const q = 1 - i * 0.24, n = q - 0.14, u = (k, y) => [[-a * k, -b * k], [a * k, -b * k], [a * k, b * k], [-a * k, b * k]].map(([s, e]) => t.pt(s, e, z - y));
      const o = u(q, i ? 14 : 8), v = u(n, 3);
      o.forEach((c, k) => t.quad([c, o[(k + 1) % 4], v[(k + 1) % 4], v[k]], W));
      if (!i) { const e = u(1, 0); o.forEach((c, k) => t.quad([c, o[(k + 1) % 4], e[(k + 1) % 4], e[k]], W)); }
    } else {
      for (const [s0, s1, d0, d1] of [[-a, a, -b, -b + 22], [-a, a, b - 22, b], [-a, -a + 22, -b, b], [a - 22, a, -b, b]]) t.box(s0, s1, d0, d1, z - 11, z, W);
      t.slats(-a + 22, a - 22, -b + 22, b - 22, z - 10, 26, W, a >= b ? "s" : "d");
    }
  },
  hatch(p, t, z) {
    const w = p.w / 2, d = p.d / 2;
    for (const [s0, s1, d0, d1] of [[-w, w, -d, -d + 16], [-w, w, d - 16, d], [-w, -w + 16, -d, d], [w - 16, w, -d, d]]) t.box(s0, s1, d0, d1, z - 5, z + 1, U);
    t.box(-w + 18, w - 18, -d + 18, d - 18, z - 3, z, W);
    t.box(w * 0.7 - 12, w * 0.7 + 12, -12, 12, z - 6, z - 3, H);
  },
  damper(p, t, z) {
    const r = p.dia / 2, l = 110;
    t.tube([[0, -l, z], [0, l, z]], r + 14, S);
    for (const y of [-l, l]) t.tube([[0, y - 8, z], [0, y + 8, z]], r + 28, S);
    t.box(r + 10, r + 60, -35, 35, z - 35, z + 35, p.fire ? R : D);
    t.box(r + 60, r + 70, -8, 60, z - 8, z + 8, H);
  },
  /** ベントキャップ(深型): 外壁の面から前へ */
  ventcap(p, t, z) {
    const r = p.dia / 2, n = 16, arc = (q, y0) => Array.from({ length: n + 1 }, (_, i) => { const a = (i / n) * Math.PI; return [q * Math.cos(a), y0, z + q * Math.sin(a)]; });
    t.tube([[0, 0, z], [0, 12, z]], r + 28, U);
    const e = (r + 14), a = arc(e, 0), b = arc(e, r * 1.35), dn = -r * 0.9;
    const back = [[e, 0, z + dn], ...a, [-e, 0, z + dn]], face = [[e, r * 1.35, z + dn], ...b, [-e, r * 1.35, z + dn]];
    for (let i = 1; i < back.length; i++) t.quad([back[i - 1], back[i], face[i], face[i - 1]].map((q) => t.pt(...q)), U);
    const m = t.pt(0, r * 1.35, z);
    for (let i = 1; i < face.length; i++) { const u = t.pt(...face[i - 1]), v = t.pt(...face[i]); t.quad([m, u, v, v], U); }
    t.quad([m, t.pt(...face.at(-1)), t.pt(...face[0]), t.pt(...face[0])], U);
    t.box(-r, r, 14, r * 1.3, z + dn + 6, z + dn + 9, D);
  },
  gheater(p, t, z) {
    const { h } = p, w = p.w / 2, d = p.d / 2;
    t.loft([[t.round(-w, w, -d, d, 15, 3), z], [t.round(-w, w, -d, d, 15, 3), z + h]], I, { top: true, bottom: true });
    t.box(-w * 0.45, w * 0.45, d, d + 14, z + h - 110, z + h - 45, D); // 排気口
    for (let i = 0; i < 5; i++) t.box(-w * 0.6, w * 0.6, d, d + 2, z + 60 + i * 22, z + 70 + i * 22, D);
    [[-0.55, 11], [-0.2, 11], [0.15, 11], [0.55, 14]].forEach(([s, r]) => t.tube([[s * w, 0, z - 130], [s * w, 0, z]], r, H));
    t.box(-w * 0.85, w * 0.85, -d + 10, d - 10, z - 260, z - 2, I, true); // 配管カバー
  },
  /** ドラフトチャンバー: 台の上に、ガラスの上げ下げ窓のある作業室。上に排気のつなぎ */
  hood(p, t, z) {
    const { h } = p, c = CATALOG.hood, w = p.w / 2, d = p.d / 2, top = z + c.top, up = z + h, wall = 70;
    t.box(-w, w, -d, d - 60, z + 80, top - 40, W, true);
    t.box(-w + 30, w - 30, -d + 30, d - 120, z, z + 80, D);
    const n = p.w > 1000 ? 2 : 1;
    for (let i = 0; i < n; i++) { // 下の扉
      const a = -w + 25 + ((p.w - 50) * i) / n, b = a + (p.w - 50) / n - 6;
      t.box(a, b, d - 60, d - 42, z + 100, top - 60, W, true);
      const g = n > 1 ? (i ? a + 40 : b - 40) : b - 40;
      t.box(g - 5, g + 5, d - 42, d - 22, top - 260, top - 110, H);
    }
    t.box(-w, w, -d, d, top - 40, top, U, true); // 作業面
    t.box(-w, -w + wall, -d, d, top, up, W, true);
    t.box(w - wall, w, -d, d, top, up, W, true);
    t.box(-w + wall, w - wall, -d, -d + 40, top, up, W);
    t.box(-w + wall, w - wall, -d + 90, -d + 96, top + 60, up - 420, U); // 整流板
    t.box(-w + wall, w - wall, -d, d, up - 330, up, W, true);
    // 前の窓(半分あけた所)
    const s0 = -w + wall, s1 = w - wall, lo = top + 420, hi = up - 330;
    t.ring(s0, s1, d - 45, d - 25, lo, hi, 28, U);
    t.pane(s0 + 28, s1 - 28, d - 35, lo + 28, hi - 28, G);
    t.box(s0 + 60, s1 - 60, d - 25, d - 5, lo + 6, lo + 20, H);
    t.box(w - wall + 12, w - 14, d, d + 4, top + 250, top + 480, D); // 操作盤
    for (const q of [0, 1, 2]) t.box(-w + 20, -w + 48, d, d + 30, top + 120 + q * 90, top + 148 + q * 90, q === 0 ? "eqBlue" : q === 1 ? R : "eqYellow"); // 給水・ガスなどのコック
    const [ps, pd] = p.port ?? [0, -d * 0.1];
    t.tube([[ps, pd, up], [ps, pd, up + 90]], (p.dia ?? 200) / 2 + 8, S);
  },
  bench(p, t, z) {
    const h = CATALOG.bench.h, w = p.w / 2, d = p.d / 2;
    t.box(-w, w, -d, d, z + h - 60, z + h, U, true);
    for (let s = -w + 60; s < w - 40; s += 55) t.box(s, s + 14, -d + 90, d - 60, z + h, z + h + 1.5, D); // 吸い込む穴の列
    for (const s of [-w + 25, w - 25]) for (const y of [-d + 25, d - 25]) t.box(s - 20, s + 20, y - 20, y + 20, z, z + h - 60, U, true);
    t.box(-w, w, -d, -d + 60, z + h, z + h + 700, W, true);
    t.box(-w + 40, w - 40, -d + 60, d - 60, z + 180, z + h - 60, S, true);
  },
  /** 流し台: 白い台に、ステンレスの天板・水槽・水返し・蛇口 */
  sink(p, t, z) {
    const c = CATALOG.sink, w = p.w / 2, d = p.d / 2, top = z + c.h, T = 32;
    const holes = (p.bowls ?? [[0, 0, p.w * 0.5, p.d * 0.65, 0, 0]]).map(([s, y, a, b, ds, dd]) => {
      const q = [Math.max(-w + 30, s - a / 2), Math.max(-d + 50, y - b / 2), Math.min(w - 30, s + a / 2), Math.min(d - 30, y + b / 2)];
      return Object.assign(q, { drain: [Math.max(q[0] + 60, Math.min(q[2] - 60, ds)), Math.max(q[1] + 60, Math.min(q[3] - 60, dd))] });
    });
    t.box(-w + 4, w - 4, -d + 4, d - 20, z + 80, top - T - c.bowl - 15, W);
    for (const [s0, s1, d0, d1] of [[-w + 4, -w + 20, -d + 4, d - 20], [w - 20, w - 4, -d + 4, d - 20], [-w + 20, w - 20, -d + 4, -d + 20]]) t.box(s0, s1, d0, d1, top - T - c.bowl - 15, top - T, W);
    t.box(-w + 4, w - 4, -d + 40, d - 80, z, z + 80, D);
    const n = Math.max(1, Math.round(p.w / 480));
    for (let i = 0; i < n; i++) {
      const a = -w + 6 + ((p.w - 12) * i) / n, b = a + (p.w - 12) / n - 4;
      t.box(a, b, d - 20, d - 2, z + 86, top - T - 6, W, true);
      t.box((a + b) / 2 - 60, (a + b) / 2 + 60, d - 2, d + 16, top - T - 60, top - T - 48, H);
    }
    t.deck(-w, w, -d, d, top - T, top, holes, U);
    t.box(-w, w, -d, -d + 14, top, top + c.back, U, true);
    for (const q of holes) {
      t.tub(q[0], q[2], q[1], q[3], top - c.bowl, top, U);
      const [ds, dd] = q.drain;
      t.loft([[t.oval(ds, dd, 44, 44), top - c.bowl + 1], [t.oval(ds, dd, 40, 40), top - c.bowl + 3]], D, { top: true });
      t.faucet((q[0] + q[2]) / 2, Math.max(-d + 32, q[1] - 30), top, Math.min(220, (q[3] - q[1]) * 0.5 + 30), 210);
    }
  },
  /** 実験用流し: ステンレスの開いた脚の上に、深い水槽。前は水槽の覆い、下はすのこ棚。水栓は、3口の化学水栓と、レバーの混合栓 */
  labsink(p, t, z) {
    const c = CATALOG.labsink, w = p.w / 2, d = p.d / 2, top = z + (p.h ?? c.h), leg = 40, low = top - c.skirt;
    const own = p.bowls?.length ? p.bowls.map(([s, y, a, b, ds, dd]) => {
      const q = [Math.max(-w + 45, s - a / 2), Math.max(-d + 110, y - b / 2), Math.min(w - 45, s + a / 2), Math.min(d - 60, y + b / 2)];
      return Object.assign(q, { drain: [ds, dd] });
    }) : [Object.assign([-w + 45, -d + 125, w - 45, d - 75], { drain: [w - 145, -d + 230] })];
    // 脚・脚の先(高さを変えるねじ)・下の横木・すのこ棚
    const rows = p.w > 1350 ? [-w + leg / 2, 0, w - leg / 2] : [-w + leg / 2, w - leg / 2];
    for (const s of rows) for (const y of [-d + leg / 2, d - leg / 2]) {
      t.box(s - leg / 2, s + leg / 2, y - leg / 2, y + leg / 2, z + 45, low + 20, U, true);
      t.tube([[s, y, z], [s, y, z + 45]], 9, H);
      t.tube([[s, y, z], [s, y, z + 10]], 20, D);
    }
    for (const y of [-d + leg / 2, d - leg / 2]) t.box(-w + leg, w - leg, y - 12, y + 12, z + 138, z + 163, U);
    for (const s of [-w + leg / 2, w - leg / 2]) t.box(s - 12, s + 12, -d + leg, d - leg, z + 138, z + 163, U);
    const n = Math.max(4, Math.round((p.d - 80) / 75));
    for (let i = 0; i < n; i++) { const y = -d + 50 + ((p.d - 100) * (i + 0.5)) / n; t.box(-w + 20, w - 20, y - 16, y + 16, z + 163, z + 170, U); }
    // 天板と、水槽の覆い(前と横)、後ろの水返し
    t.deck(-w, w, -d, d, top - 45, top, own, U);
    for (const [s0, s1, d0, d1] of [[-w, w, d - 14, d], [-w, -w + 14, -d, d - 14], [w - 14, w, -d, d - 14], [-w + 14, w - 14, -d, -d + 14]]) t.box(s0, s1, d0, d1, low, top - 45, U, d1 === d);
    t.box(-w, w, -d, -d + 25, top, top + c.back, U, true);
    for (const q of own) {
      t.tub(q[0], q[2], q[1], q[3], top - c.bowl, top, U, 30);
      const ds = Math.max(q[0] + 75, Math.min(q[2] - 75, q.drain[0])), dd = Math.max(q[1] + 75, Math.min(q[3] - 75, q.drain[1]));
      t.loft([[t.oval(ds, dd, 57, 57), top - c.bowl + 1], [t.oval(ds, dd, 52, 52), top - c.bowl + 4]], D, { top: true });
      // 排水のトラップ
      t.tube([[ds, dd, top - c.bowl], [ds, dd, top - c.bowl - 170]], 45, S);
      t.tube([[ds, dd, top - c.bowl - 110], [ds, dd - 70, top - c.bowl - 110], [ds, dd - 95, top - c.bowl - 135], [ds, dd - 95, z + 5]], 22, S);
    }
    const m = own[0], mid = (m[0] + m[2]) / 2, y0 = -d + 65, wide = p.w >= 800;
    // 3口の化学水栓: 高い柱の上に、左右と中央の細い口
    const s0 = wide ? mid - (m[2] - m[0]) * 0.24 : mid, hi = top + 300;
    t.loft([[t.oval(s0, y0, 26, 26), top], [t.oval(s0, y0, 22, 22), top + 18]], H, { top: true });
    t.tube([[s0, y0, top], [s0, y0, hi]], 13, H);
    for (const [u, v] of [[-1, 0.25], [1, 0.25], [0, 1]]) {
      const x = (k) => s0 + u * k, y = (k) => y0 + v * k;
      t.tube([[s0, y0, hi - (v === 1 ? 0 : 60)], [x(70), y(70), hi - (v === 1 ? 0 : 60)], [x(105), y(105), hi - (v === 1 ? 20 : 80)], [x(115), y(115), hi - (v === 1 ? 75 : 135)]], 8, H);
      t.box(x(48) - 14, x(48) + 14, y(48) - 14, y(48) + 14, hi - (v === 1 ? -8 : 52), hi - (v === 1 ? -26 : 34), D); // 開け閉めの取っ手
    }
    // レバーの混合栓
    if (wide) {
      const s1 = mid + (m[2] - m[0]) * 0.22;
      t.loft([[t.oval(s1, y0, 27, 27), top], [t.oval(s1, y0, 24, 24), top + 120]], H, { top: true });
      t.tube([[s1, y0, top + 95], [s1, y0 + 90, top + 140], [s1, y0 + 175, top + 150], [s1, y0 + 190, top + 125]], 11, H);
      t.box(s1 - 9, s1 + 9, y0 - 20, y0 + 75, top + 122, top + 136, H);
    }
  },
  // ---- 壁・天井に付く小さな物。壁の物は z0 が中心の高さで、-d 側が壁の面。天井の物は z0 が天井の面 ----
  outlet(p, t, z) {
    const m = p.em ? R : I, w = 35;
    if (p.ceil) {
      t.box(-w, w, -60, 60, z - 9, z, W, true);
      for (const y of [-24, 24]) { t.box(-15, 15, y - 15, y + 15, z - 12, z - 9, m); for (const s of [-6, 6]) t.box(s - 1.5, s + 1.5, y - 5, y + 5, z - 13, z - 12, D); }
      return;
    }
    const a = -p.d / 2, f = a + 8;
    t.box(-w, w, a, f, z - 60, z + 60, W, true);
    for (const y of [-22, 22]) {
      t.box(-16, 16, f, f + 2.5, z + y - 16, z + y + 16, m, true);
      for (const s of [-6, 6]) t.box(s - 1.5, s + 1.5, f + 2.5, f + 3.2, z + y - 1, z + y + 9, D);
      t.box(-3, 3, f + 2.5, f + 3.2, z + y - 11, z + y - 5, D);
    }
    if (p.wp) { // 防雨のふた
      t.box(-44, 44, a, a + 48, z + 45, z + 72, I, true);
      for (const s of [-44, 40]) t.box(s, s + 4, a, a + 48, z - 30, z + 45, I);
      t.box(-40, 40, a + 42, a + 48, z - 10, z + 45, I);
    }
  },
  lan(p, t, z) { jack(p, t, z, B, "square"); },
  tel(p, t, z) { jack(p, t, z, Y, "square"); },
  tv(p, t, z) { jack(p, t, z, S, "round"); },
  switch(p, t, z) {
    const a = -p.d / 2, f = a + 8, n = p.n ?? 1, cols = Math.ceil(n / 3), w = p.w / 2;
    t.box(-w, w, a, f, z - 60, z + 60, W, true);
    for (let i = 0; i < n; i++) {
      const c = Math.floor(i / 3), rows = Math.min(3, n - c * 3), h = 66 / rows, x = (c - (cols - 1) / 2) * 46, y = z + 33 - h * ((i % 3) + 0.5);
      t.box(x - 20, x + 20, f, f + 4, y - h / 2 + 1, y + h / 2 - 1, I, true);
      t.box(x + 10, x + 14, f + 4, f + 5, y - 2, y + 2, K);
    }
  },
  remote(p, t, z) {
    const w = p.w / 2, a = -p.d / 2, f = p.d / 2, h = 60;
    t.box(-w, w, a, f, z - h, z + h, W, true);
    t.box(-w * 0.78, w * 0.78, f, f + 1.5, z + h * 0.05, z + h * 0.78, p.of === "center" ? B : D, true); // 画面
    const n = p.of === "center" ? 6 : 3;
    for (let i = 0; i < n; i++) { const s = -w * 0.78 + (w * 1.56 * (i + 0.5)) / n; t.box(s - 10, s + 10, f, f + 3, z - h * 0.55, z - h * 0.2, i ? S : { vent: K, water: R }[p.of] ?? B); }
  },
  light(p, t, z) {
    const w = p.w / 2, d = p.d / 2;
    t.box(-w, w, -d, d, z - 22, z, W, true);
    t.loft([[t.round(-w + 6, w - 6, -d * 0.55, d * 0.55, Math.min(18, d * 0.4)), z - 62], [t.round(-w + 2, w - 2, -d * 0.78, d * 0.78, Math.min(18, d * 0.5)), z - 42], [t.round(-w + 2, w - 2, -d * 0.82, d * 0.82, Math.min(18, d * 0.5)), z - 22]], L, { bottom: true });
  },
  speaker(p, t, z) {
    const r = p.w / 2;
    t.loft([[t.oval(0, 0, r - 14, r - 14), z - 12], [t.oval(0, 0, r, r), z - 5], [t.oval(0, 0, r, r), z]], W, { bottom: true });
    t.loft([[t.oval(0, 0, r - 26, r - 26), z - 13], [t.oval(0, 0, r - 26, r - 26), z - 12]], S, { bottom: true });
    for (const q of [0.25, 0.45, 0.65]) t.ringTube(t.oval(0, 0, r * q, r * q).map(([s, y]) => t.pt(s, y, z - 14)), 2, D);
  },
  sensor(p, t, z) {
    const r = p.w / 2;
    t.loft(p.heat ? [[t.oval(0, 0, r * 0.45, r * 0.45), z - 32], [t.oval(0, 0, r * 0.95, r * 0.95), z - 16], [t.oval(0, 0, r, r), z]] : [[t.oval(0, 0, r * 0.62, r * 0.62), z - 45], [t.oval(0, 0, r * 0.66, r * 0.66), z - 24], [t.oval(0, 0, r, r), z - 16], [t.oval(0, 0, r, r), z]], W, { bottom: true });
    if (!p.heat) t.ringTube(t.oval(0, 0, r * 0.67, r * 0.67).map(([s, y]) => t.pt(s, y, z - 32)), 3, D);
    t.box(r * 0.78, r * 0.86, -3, 3, z - 18, z - 14, R);
  },
  motion(p, t, z) {
    const r = p.w / 2;
    t.loft([[t.oval(0, 0, r, r), z - 6], [t.oval(0, 0, r, r), z]], W, { bottom: true });
    t.loft([[t.oval(0, 0, r * 0.12, r * 0.12), z - 34], [t.oval(0, 0, r * 0.36, r * 0.36), z - 26], [t.oval(0, 0, r * 0.5, r * 0.5), z - 6]], I, { bottom: true });
  },
  wap(p, t, z) {
    const w = p.w / 2;
    t.loft([[t.round(-w + 16, w - 16, -w + 16, w - 16, 28), z - 38], [t.round(-w, w, -w, w, 40), z - 22], [t.round(-w, w, -w, w, 40), z]], W, { bottom: true });
    t.box(-14, 14, -4, 4, z - 40, z - 37, B);
  },
  gascock(p, t, z) {
    const a = -p.d / 2;
    t.tube([[0, a, z], [0, a + 6, z]], 26, H);
    t.tube([[0, a, z], [0, a + 45, z], [0, a + 60, z + 6], [0, a + 78, z + 30]], 11, Y);
    t.tube([[0, a + 78, z + 30], [0, a + 95, z + 58]], 8, H);
    t.box(-28, 28, a + 38, a + 48, z + 14, z + 22, R);
  },
  // ---- 実験台・家具・物品(床に置く物)。z0 が床 ----
  labbench(p, t, z) {
    const w = p.w / 2, d = p.d / 2, top = z + p.h, n = Math.max(1, Math.round(p.w / 600)), both = p.d > 1100;
    t.box(-w, w, -d, d, top - 30, top, D, true);
    for (const s of [-w + 30, w - 30]) for (const y of [-d + 30, d - 30]) t.box(s - 20, s + 20, y - 20, y + 20, z, top - 30, W, true);
    for (const y of both ? [-1, 1] : [1]) for (let i = 0; i < n; i++) {
      const a = -w + 55 + ((p.w - 110) * i) / n, b = a + (p.w - 110) / n - 12, f = d - 40, in0 = both ? 20 : -d + 40;
      if (i % 2 === 1 && n > 1) continue; // ひざの入る所
      t.box(a, b, Math.min(y * in0, y * f), Math.max(y * in0, y * f), z + 90, top - 40, W, true);
      for (let k = 0; k < 3; k++) t.box((a + b) / 2 - 50, (a + b) / 2 + 50, Math.min(y * f, y * (f + 14)), Math.max(y * f, y * (f + 14)), top - 110 - k * 190, top - 98 - k * 190, S);
    }
    t.box(-w + 50, w - 50, -8, 8, z + 120, z + 160, W);
  },
  desk(p, t, z) {
    const w = p.w / 2, d = p.d / 2, top = z + p.h;
    t.box(-w, w, -d, d, top - 28, top, M, true);
    for (const s of [-w + 25, w - 25]) for (const y of [-d + 25, d - 25]) t.box(s - 15, s + 15, y - 15, y + 15, z, top - 28, S);
    if (p.w > 900 && p.d < 1000) t.box(w - 440, w - 45, -d + 40, d - 40, z + 60, top - 32, W, true);
    if (p.d < 1000) t.box(-w + 40, w - 40, -d + 15, -d + 27, z + 300, top - 28, W);
  },
  cabinet(p, t, z) {
    const w = p.w / 2, d = p.d / 2, h = p.h, n = Math.max(1, Math.round(p.w / 450));
    t.box(-w, w, -d, d - 18, z, z + h, W, true);
    if (p.d < 130) return; // ついたて
    for (let i = 0; i < n; i++) {
      const a = -w + 6 + ((p.w - 12) * i) / n, b = a + (p.w - 12) / n - 5, parts = h > 1300 ? [[z + 40, z + h * 0.45], [z + h * 0.45 + 6, z + h - 8]] : [[z + 30, z + h - 8]];
      for (const [z0, z1] of parts) {
        t.box(a, b, d - 18, d, z0, z1, W, true);
        const s = i % 2 ? a + 30 : b - 30;
        t.box(s - 6, s + 6, d, d + 14, (z0 + z1) / 2 - 50, (z0 + z1) / 2 + 50, S);
      }
    }
  },
  chair(p, t, z) {
    const r = Math.min(p.w, p.d, 560) / 2, seat = z + Math.min(440, p.h * 0.55), up = z + p.h;
    t.loft([[t.round(-r * 0.8, r * 0.8, -r * 0.75, r * 0.85, 50), seat - 50], [t.round(-r * 0.85, r * 0.85, -r * 0.8, r * 0.9, 60), seat]], B, { top: true, bottom: true });
    if (p.h > 550) t.box(-r * 0.72, r * 0.72, -r * 0.92, -r * 0.78, seat + 90, up, B, true);
    if (p.h > 550) t.tube([[0, -r * 0.4, seat - 30], [0, -r * 0.95, seat - 10], [0, -r * 0.95, seat + 140]], 12, D);
    t.tube([[0, 0, z + 70], [0, 0, seat - 50]], 22, S);
    for (let i = 0; i < 5; i++) { const a = (i * 2 * Math.PI) / 5 + 0.3; t.tube([[0, 0, z + 80], [Math.cos(a) * r * 0.85, Math.sin(a) * r * 0.85, z + 55], [Math.cos(a) * r * 0.85, Math.sin(a) * r * 0.85, z]], 14, D); }
  },
  fridge(p, t, z) {
    const w = p.w / 2, d = p.d / 2, h = p.h, s = z + (h > 1200 ? h * 0.38 : h * 0.98);
    t.box(-w, w, -d, d - 50, z + 30, z + h, I, true);
    t.box(-w + 20, w - 20, -d + 20, d - 70, z, z + 30, D);
    for (const [a, b] of h > 1200 ? [[z + 40, s], [s + 8, z + h]] : [[z + 40, z + h]]) { t.box(-w, w, d - 45, d - 10, a, b, W, true); t.box(w - 60, w - 45, d - 10, d + 18, Math.max(a + 40, b - 420), b - 60 > a + 60 ? b - 60 : b - 20, S); }
  },
  sofa(p, t, z) {
    const w = p.w / 2, d = p.d / 2, seat = z + Math.min(400, p.h * 0.62);
    t.box(-w, w, -d, d, z + 60, seat, D, true);
    t.box(-w + 10, w - 10, -d + 150, d, seat, seat + 40, S, true);
    if (p.h > 500) t.box(-w, w, -d, -d + 150, seat, z + p.h, D, true);
    for (const s of [-w + 60, w - 60]) for (const y of [-d + 60, d - 60]) t.box(s - 20, s + 20, y - 20, y + 20, z, z + 60, S);
  },
  device(p, t, z) {
    const w = p.w / 2, d = p.d / 2;
    t.box(-w, w, -d, d, z, z + p.h, I, true);
    t.box(-w * 0.8, w * 0.8, d, d + 3, z + p.h * 0.72, z + p.h * 0.92, D);
  },
  basin(p, t, z) {
    const c = CATALOG.basin, w = p.w / 2, d = p.d / 2, top = z + c.rim, r = Math.min(w, d) * 0.55, m = Math.max(28, p.d * 0.1);
    const out = (k, e) => t.round(-w * k, w * k, -d, -d + p.d * e, r * k, 6);
    t.loft([[out(0.45, 0.5), top - c.h], [out(0.8, 0.82), top - c.h * 0.6], [out(0.98, 0.98), top - 40], [out(1, 1), top - 8], [out(0.985, 0.985), top], [t.round(-w + m, w - m, -d + m * 2.4, d - m, r * 0.8, r * 0.6), top], [t.round(-w * 0.55, w * 0.55, -d * 0.3, d * 0.55, r * 0.5), top - 105], [t.round(-w * 0.2, w * 0.2, -d * 0.1, d * 0.3, 20), top - 125]], C, { top: true, bottom: true });
    t.faucet(0, -d + m * 1.2, top, m * 2.6 + 20, 110);
    t.tube([[0, d * 0.1, top - c.h], [0, d * 0.1, top - 330], [0, d * 0.02, top - 372], [0, -d * 0.18, top - 372], [0, -d * 0.3, top - 330], [0, -d * 0.45, top - 300], [0, -d, top - 300]], 16, H); // 排水のトラップ
  },
  vanity(p, t, z) {
    const c = CATALOG.vanity, w = p.w / 2, d = p.d / 2, top = z + c.h, a = w * 0.8, b0 = -d + 110, b1 = d - 45;
    t.box(-w, w, -d, d - 25, z + 60, top - 190, W);
    t.box(-w + 10, w - 10, -d + 20, d - 70, z, z + 60, D);
    for (const s of [-1, 1]) {
      t.box(s < 0 ? -w + 2 : 3, s < 0 ? -3 : w - 2, d - 25, d - 7, z + 64, top - 60, W, true);
      t.box(s * 30 - 5, s * 30 + 5, d - 7, d + 12, top - 240, top - 130, H);
    }
    t.deck(-w, w, -d, d, top - 45, top, [[-a, b0, a, b1]], C);
    t.tub(-a, a, b0, b1, top - 170, top, C, 70);
    t.loft([[t.oval(0, (b0 + b1) / 2, 24, 24), top - 169], [t.oval(0, (b0 + b1) / 2, 22, 22), top - 167]], H, { top: true });
    t.faucet(0, -d + 55, top, 150, 130);
    // 鏡と棚
    t.box(-w, w, -d, -d + 60, top + 120, z + c.mirror, W, true);
    t.box(-w + 25, w - 25, -d + 60, -d + 64, top + 160, z + c.mirror - 110, "eqMirror");
    t.box(-w + 60, w - 60, -d + 60, -d + 110, z + c.mirror - 80, z + c.mirror - 25, C, true); // 照明
  },
  mopsink(p, t, z) {
    const w = p.w / 2, d = p.d / 2, top = z + CATALOG.mopsink.rim;
    const o = (k, e) => t.round(-w * k, w * k, -d, -d + p.d * e, 90 * k, 8);
    t.loft([[o(0.55, 0.6), z], [o(0.5, 0.55), z + 180], [o(0.85, 0.9), top - 230], [o(1, 1), top - 30], [o(1, 1), top], [t.round(-w + 40, w - 40, -d + 70, d - 40, 70), top], [t.round(-w * 0.6, w * 0.6, -d * 0.45, d * 0.5, 50), top - 210]], C, { top: true });
    t.box(-w, w, -d, -d + 40, top, top + 130, C, true);
    t.tube([[0, -d + 40, top + 330], [0, -d + 130, top + 330], [0, -d + 150, top + 315], [0, -d + 150, top + 270]], 11, H);
    t.box(-22, 22, -d + 20, -d + 45, top + 305, top + 355, H);
    for (const y of [d - 12]) t.tube([[-w * 0.7, y, top + 8], [w * 0.7, y, top + 8]], 9, H);
  },
  /** 小便器(壁掛): 背の板から、受けが前へ出る */
  urinal(p, t, z) {
    const c = CATALOG.urinal, tall = p.d > 340, w = p.w / 2, d = p.d / 2, lo = tall ? z : z + c.z, up = z + (tall ? c.tall : c.z + c.h), H0 = up - lo, lip = lo + (tall ? 330 : H0 * 0.33);
    const o = (k, e, r = 0.45) => t.round(-w * k, w * k, -d, -d + p.d * e, Math.min(w * k, p.d * e) * r, 6);
    t.loft([[o(0.5, 0.55), lo], [o(0.72, 0.85, 0.7), lo + H0 * 0.12], [o(0.8, 1, 0.8), lip], [o(0.74, 0.94, 0.8), lip + 12]], C, { bottom: true });
    // 受けの内側と、背の板
    t.loft([[o(0.74, 0.94, 0.8), lip + 12], [t.oval(0, d * 0.05, w * 0.55, d * 0.6, d * 0.5), lip + 4], [t.oval(0, 0, w * 0.35, d * 0.35), lip - 80]].map(([q, y], i) => [i ? q : t.oval(0, -d + p.d * 0.52, w * 0.72, p.d * 0.42, p.d * 0.46), y]), C, { bottom: false });
    t.loft([[t.round(-w * 0.8, w * 0.8, -d, -d + p.d * 0.3, 20, 4), lip - 20], [t.round(-w, w, -d, -d + p.d * 0.34, 30, 4), lip + H0 * 0.3], [t.round(-w, w, -d, -d + p.d * 0.4, 40, 4), up - 40], [t.round(-w * 0.94, w * 0.94, -d, -d + p.d * 0.32, 40, 4), up]], C, { top: true, bottom: true });
    t.loft([[t.oval(0, 0, 26, 26), lip - 79], [t.oval(0, 0, 22, 22), lip - 74]], H, { top: true });
    t.box(-45, 45, -d, -d + 25, up + 130, up + 250, W, true); // 自動洗浄のセンサー
    t.box(-9, 9, -d + 25, -d + 27, up + 180, up + 200, D);
    t.tube([[0, -d + 30, up - 5], [0, -d + 30, up + 60], [0, -d + 5, up + 90]], 12, H);
  },
  /** 和風大便器: ふちは床の高さ。後ろ(-d)側に、金隠し */
  squat(p, t, z) {
    const c = CATALOG.squat, w = p.w / 2, d = p.d / 2;
    const o = (k, z1) => [t.oval(0, 0, w * k, d * k, d * k, 32), z1];
    t.loft([o(0.62, z - c.deep), o(0.86, z - 60), o(1, z), o(1, z + 14), o(0.94, z + 20), o(0.72, z + 18), [t.oval(0, 0, w * 0.6, d * 0.72, d * 0.72, 32), z - 40], [t.oval(0, d * 0.05, w * 0.42, d * 0.55, d * 0.5, 32), z - 90]], C, { top: true });
    // 金隠し: 丸い板が、前へかぶさる
    const n = 14, prof = [[0, 0], [0.35, 0.6], [0.75, 0.95], [1.15, 0.9], [1.35, 0.72]];
    const rows = prof.map(([y, q], j) => Array.from({ length: n + 1 }, (_, i) => { const a = (i / n) * Math.PI, k = j === 4 ? 0.82 : 1; return t.pt(w * 0.86 * k * Math.cos(a), -d + 20 + y * w - (j === 0 ? 0 : 6), z + 18 + c.hood * q * Math.sin(a) ** 0.8); }));
    for (let j = 1; j < rows.length; j++) for (let i = 0; i < n; i++) t.quad([rows[j - 1][i], rows[j - 1][i + 1], rows[j][i + 1], rows[j][i]], C);
    t.tube([[0, -d - 70, z], [0, -d - 70, z + 720]], 14, H); // 洗浄弁の管
    t.box(-28, 28, -d - 100, -d - 40, z + 700, z + 790, H);
    t.box(-6, 6, -d - 45, -d + 20, z + 742, z + 752, H);
  },
  /** 洋風大便器: 便座・ふた・(奥行があれば)タンク */
  toilet(p, t, z) {
    const c = CATALOG.toilet, w = Math.min(p.w, 440) / 2, d = p.d / 2, tank = p.tank || p.d > 640, back = p.tank ? -d : -d + (tank ? 190 : 60), rim = z + c.rim, cy = back + (d - back) * 0.45, rf = d - cy, rb = cy - back;
    const o = (k, e = k) => t.oval(0, cy, w * k, rf * e, rb * e);
    t.loft([[t.oval(0, cy - 30, w * 0.58, rf * 0.6, rb * 0.9), z], [t.oval(0, cy - 30, w * 0.52, rf * 0.52, rb * 0.9), z + 130], [o(0.8, 0.86), rim - 130], [o(0.95), rim - 30], [o(0.95), rim], [o(0.62, 0.66), rim], [o(0.45, 0.5), rim - 110], [o(0.25, 0.28), rim - 190]], C, { top: true });
    t.loft([[o(1), rim + 2], [o(1), rim + 20], [o(0.66, 0.7), rim + 22], [o(0.62, 0.66), rim + 2]], W);
    const y0 = p.tank ? -d - 190 : -d;
    // 開いたふた
    const lid = t.oval(0, 0, w * 0.96, rf + rb, 0.001, 28).filter(([, y]) => y >= 0), hinge = back + 45;
    for (const off of [0, -16]) for (let i = 1; i + 1 < lid.length; i++) t.quad([lid[0], lid[i], lid[i + 1], lid[i + 1]].map(([s, y]) => t.pt(s, hinge - 40 - y * 0.12 + off, rim + 30 + y * 0.9)), W);
    if (tank) {
      t.box(-w * 0.8, w * 0.8, y0 + 100, back + 60, z + 120, rim - 10, C);
      t.loft([[t.round(-w, w, y0, y0 + 185, 30, 8), rim - 10], [t.round(-w * 1.05, w * 1.05, y0, y0 + 190, 32, 8), z + c.tank - 25], [t.round(-w * 1.07, w * 1.07, y0, y0 + 195, 32, 8), z + c.tank - 25], [t.round(-w * 1.05, w * 1.05, y0, y0 + 190, 32, 8), z + c.tank]], C, { top: true, bottom: true });
      t.box(-w - 24, -w - 2, y0 + 80, y0 + 130, z + c.tank - 90, z + c.tank - 72, H);
    } else {
      t.tube([[0, -d + 25, rim - 20], [0, -d + 25, z + 780]], 14, H);
      t.box(-28, 28, -d, -d + 55, z + 760, z + 850, H);
    }
  },
  hydrant(p, t, z) {
    const c = CATALOG.hydrant, w = p.w / 2, d = p.d / 2, h = p.h ?? c.h;
    t.box(-w, w, -d, d, z, z + h, W, true);
    t.box(-w + 20, w - 20, d, d + 14, z + 20, z + h * 0.72, W, true);
    t.box(-w + 20, w - 20, d, d + 12, z + h * 0.74, z + h - 20, W, true);
    t.loft([[t.oval(0, 0, 1, 1), 0], [t.oval(0, 0, 1, 1), 0]], R);
    t.tube([[-w * 0.4, d + 12, z + h * 0.87], [-w * 0.4, d + 45, z + h * 0.87]], 38, R); // 赤い表示灯
    t.tube([[w * 0.1, d + 12, z + h * 0.87], [w * 0.1, d + 24, z + h * 0.87]], 42, R); // 発信機
    t.box(w * 0.7 - 10, w * 0.7 + 10, d + 14, d + 34, z + h * 0.35, z + h * 0.35 + 130, H);
  },
};
/** 差し込み口のプレート(LAN・電話・テレビ)。mark: 見分けの色 */
function jack(p, t, z, mark, form) {
  if (p.ceil) {
    t.box(-35, 35, -60, 60, z - 9, z, W, true);
    t.box(-9, 9, -8, 8, z - 11, z - 9, D);
    t.box(-13, 13, 14, 20, z - 11, z - 9, mark);
    return;
  }
  const a = -p.d / 2, f = a + 8;
  t.box(-35, 35, a, f, z - 60, z + 60, W, true);
  t.box(-17, 17, f, f + 2.5, z - 20, z + 20, I, true);
  if (form === "round") {
    t.tube([[0, f, z], [0, f + 12, z]], 6, H);
    t.box(-13, 13, f + 2.5, f + 3.5, z + 10, z + 15, mark);
  } else {
    t.box(-8, 8, f + 2.5, f + 3.2, z - 9, z + 6, D);
    t.box(-13, 13, f + 2.5, f + 3.5, z + 10, z + 15, mark);
  }
}
/** 点の輪に沿った、細い管(閉じた輪)。 */
function out3(t, pts, r, mat) {
  t.ringTube(pts, r, mat);
}

export const EQUIP_TYPES = Object.keys(SHAPES);

/** 機器・器具1つの形を足す。part: { type, at(用紙mm), rot, w, d, h, z0, … } */
export function buildEquip(part, ctx) {
  const { P, out, meta, scale } = ctx, a = (part.rot * Math.PI) / 180, c = Math.cos(a), n = Math.sin(a), [x, y] = part.at;
  const at = (s, d) => [x + c * s - n * d, y + n * s + c * d];
  const t = kit({ at, P, out, meta, k: 1 / scale });
  // 種類だけを変えたときなど、値のない所は、カタログの値にする
  const p = { ...part, dia: part.dia ?? Math.min(part.w, part.d), h: part.h ?? CATALOG[part.type]?.h ?? (part.type === "outdoor" ? outdoorSize(0, part.w).h : 700) };
  t.ringTube = (pts, r, mat) => out.tubes.push({ pts: [...pts, pts[0]], r: r / 1000, ...meta, mat, thin: true });
  SHAPES[part.type]?.(p, t, part.z0);
}

/** 高さなどの、はじめの値を決める。ceiling: その場所の天井の高さ(mm)、duct: ダクトの中心の高さ */
export function placeEquip(e, { ceiling = 2700, duct = 2950, floor = 0 } = {}) {
  const c = CATALOG[e.type] ?? {}, kw = e.info?.kw ?? 0;
  if (e.type === "outdoor") {
    const s = outdoorSize(kw, e.w);
    // 奥行・幅は図面の値。図面が大ざっぱなとき(カタログと2割以上ちがう)は、カタログの値
    const near = (v, w) => (Math.abs(v - w) / w < 0.2 ? v : w);
    return { z0: floor + c.stand, base: floor, h: s.h, w: near(e.w, s.w), d: near(e.d, s.d) };
  }
  if (["ac4", "ac1", "acH", "acD", "heuC", "cfan", "grille", "hatch"].includes(e.type)) return { z0: ceiling };
  if (e.type === "ventcap" || e.type === "damper") return { z0: duct };
  if (e.type === "heu" || e.type === "fan") return { z0: Math.max(duct, ceiling + 180) };
  if (e.type === "acW") return { z0: floor + Math.min(c.z, ceiling - c.h - 80) };
  if (e.type === "gheater") return { z0: floor + c.z, h: e.w > 420 && /24号|32号/.test(e.info?.name ?? "") ? c.h : c.small };
  if (e.type === "hood") return e.info?.cls === "bench" ? { z0: floor, type: "bench" } : { z0: floor, h: Math.min(c.h, ceiling - 50) };
  if (e.type === "hydrant") return { z0: floor + c.z, h: c.h };
  if (e.ceil || ["light", "speaker", "sensor", "motion", "wap"].includes(e.type)) return { z0: ceiling, ceil: true };
  if (PLATES.has(e.type) || e.type === "gascock") return { z0: floor + (e.z ?? c.z) };
  if (e.type === "labsink") return { z0: floor, h: c.h };
  if (FURNITURE.has(e.type)) return { z0: floor, h: e.h ?? c.h };
  return { z0: floor };
}
export { equipName };
