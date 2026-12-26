// ほかの図面(建築図)から読み取った壁・柱を、いまの図面に重ねて、足りない壁と開口だけを足す。
// 位置は、柱の並びで合わせる(図面ごとに、図枠の中の位置・縮尺がちがってもよい。向きは同じであること)。長さは、ことわりのない限り実寸(mm)。

const colsOf = (r, scale) => r.columns.map((c) => ({ x: (c.poly.reduce((n, p) => n + p[0], 0) / c.poly.length) * scale, y: (c.poly.reduce((n, p) => n + p[1], 0) / c.poly.length) * scale }));
const wallsOf = (r, scale) =>
  r.walls.map((w) => {
    const x1 = w.x1 * scale, y1 = w.y1 * scale, x2 = w.x2 * scale, y2 = w.y2 * scale, L = Math.hypot(x2 - x1, y2 - y1) || 1;
    return { x1, y1, x2, y2, L, ux: (x2 - x1) / L, uy: (y2 - y1) / L, thick: w.thick, openings: w.openings };
  });

/** 壁の中身を 100mm の升目にする(開口は除かない)。 */
function cellsOf(walls, dx = 0, dy = 0, cell = 100) {
  const S = new Set();
  for (const w of walls) for (let s = 25; s < w.L; s += 50) for (let d = -w.thick / 2 + 10; d <= w.thick / 2 - 10; d += 50) S.add(Math.floor((w.x1 + dx + w.ux * s - w.uy * d) / cell) + "," + Math.floor((w.y1 + dy + w.uy * s + w.ux * d) / cell));
  return S;
}

/**
 * ずれ(other の座標に足す量)を見つける。柱どうしの差で、いちばん多くそろうものから調べ、壁の重なりで決める。
 * 戻り値: { dx, dy, cols: そろった柱の数, match: いまの壁のうち、重なった割合(0〜1) } か null
 */
export function alignWalls(base, baseScale, other, otherScale) {
  const A = colsOf(base, baseScale), B = colsOf(other, otherScale);
  if (A.length < 4 || B.length < 4) return null;
  const votes = new Map();
  for (const p of A) for (const q of B) {
    const k = Math.round((p.x - q.x) / 60) + "," + Math.round((p.y - q.y) / 60);
    const o = votes.get(k) ?? { n: 0, x: 0, y: 0 };
    o.n += 1;
    o.x += p.x - q.x;
    o.y += p.y - q.y;
    votes.set(k, o);
  }
  const top = [...votes.values()].sort((p, q) => q.n - p.n).slice(0, 14).filter((o) => o.n >= 4);
  const wa = wallsOf(base, baseScale), wb = wallsOf(other, otherScale), C = cellsOf(wa);
  let best = null;
  for (const o of top) {
    // そろった柱だけで、ずれを平均しなおす(升目の境目で分かれた分を含める)
    let dx = o.x / o.n, dy = o.y / o.n, n = 0;
    for (let pass = 0; pass < 2; pass++) {
      let sx = 0, sy = 0;
      n = 0;
      for (const p of A) {
        const q = B.find((b) => Math.hypot(b.x + dx - p.x, b.y + dy - p.y) < 90);
        if (q) {
          sx += p.x - q.x;
          sy += p.y - q.y;
          n += 1;
        }
      }
      if (!n) break;
      dx = sx / n;
      dy = sy / n;
    }
    if (n < 4) continue;
    let hit = 0;
    for (const k of cellsOf(wb, dx, dy)) if (C.has(k)) hit += 1;
    if (best && hit <= best.hit) continue;
    // 割合は、ほかの図面が重なる範囲の、いまの壁に対して(1階分だけの図面でもよいように)
    const xs = wb.flatMap((w) => [w.x1 + dx, w.x2 + dx]), ys = wb.flatMap((w) => [w.y1 + dy, w.y2 + dy]);
    const X0 = Math.min(...xs) / 100 - 3, X1 = Math.max(...xs) / 100 + 3, Y0 = Math.min(...ys) / 100 - 3, Y1 = Math.max(...ys) / 100 + 3;
    let all = 0;
    for (const k of C) {
      const [x, y] = k.split(",").map(Number);
      if (x > X0 && x < X1 && y > Y0 && y < Y1) all += 1;
    }
    best = { dx, dy, cols: n, match: hit / (all || 1), hit };
  }
  return best;
}

/**
 * いまの壁に、ほかの図面の壁のうち「まだ壁のない所」だけを足す。いまの壁の、開口のない所には、ほかの図面の扉・窓も移す。
 * 戻り値: { walls, columns, added: 足した壁の数, opened: 足した開口の数 }(用紙mm。recognizeWalls と同じ形)
 */
export function mergeWalls(base, baseScale, other, otherScale, { dx, dy }) {
  const wa = wallsOf(base, baseScale), wb = wallsOf(other, otherScale).map((w) => ({ ...w, x1: w.x1 + dx, y1: w.y1 + dy, x2: w.x2 + dx, y2: w.y2 + dy }));
  const pillars = base.columns.map((c) => c.poly.map(([x, y]) => [x * baseScale, y * baseScale]));
  const walls = base.walls.map((w) => ({ ...w, openings: [...w.openings] }));
  // いまの図面に描かれている範囲(ほかの図面にだけある階・凡例などは、足さない)
  const xs = wa.flatMap((w) => [w.x1, w.x2]), ys = wa.flatMap((w) => [w.y1, w.y2]), pad = 1500;
  const box = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
  const k = 1 / baseScale, out = [];
  let opened = 0;
  const glass = wa.filter((q) => q.openings.some((o) => o.type === "glass"));
  for (const w of wb) {
    // 玄関などのガラスの壁は、図面によって位置が少しちがうことがある。すぐ横に、二重に足さない
    if (glass.some((q) => {
      if (Math.abs(q.ux * w.uy - q.uy * w.ux) > 0.02) return false;
      const s1 = (w.x1 - q.x1) * q.ux + (w.y1 - q.y1) * q.uy, s2 = (w.x2 - q.x1) * q.ux + (w.y2 - q.y1) * q.uy;
      return Math.abs(-(w.x1 - q.x1) * q.uy + (w.y1 - q.y1) * q.ux) < 1200 && Math.min(q.L, Math.max(s1, s2)) - Math.max(0, Math.min(s1, s2)) > 0.5 * w.L;
    })) continue;
    if (Math.max(w.x1, w.x2) < box[0] || Math.min(w.x1, w.x2) > box[2] || Math.max(w.y1, w.y2) < box[1] || Math.min(w.y1, w.y2) > box[3]) continue;
    const cover = []; // この壁の、もう壁がある区間
    wa.forEach((q, i) => {
      if (Math.abs(q.ux * w.uy - q.uy * w.ux) > 0.02) {
        // 直交する壁・斜めの壁と重なる所は、区間に数えない(角は、つながったままにする)
        return;
      }
      const mid = -((q.x1 + q.x2) / 2 - w.x1) * w.uy + ((q.y1 + q.y2) / 2 - w.y1) * w.ux;
      if (Math.abs(mid) > (q.thick + w.thick) / 2 + 40) return;
      const s1 = (q.x1 - w.x1) * w.ux + (q.y1 - w.y1) * w.uy, s2 = (q.x2 - w.x1) * w.ux + (q.y2 - w.y1) * w.uy;
      const a = Math.max(0, Math.min(s1, s2)), b = Math.min(w.L, Math.max(s1, s2));
      if (b - a < 1) return;
      cover.push([a, b]);
      if (Math.abs(mid) > 120) return;
      // 開口を移す
      for (const o of w.openings) {
        if (o.type === "gap" || o.b - o.a < 500 || o.a < a - 60 || o.b > b + 60) continue;
        const at = (s) => (s1 < s2 ? s - s1 : s1 - s);
        const p = Math.max(0, Math.min(at(o.a), at(o.b))), r = Math.min(q.L, Math.max(at(o.a), at(o.b)));
        if (r - p < 400 || walls[i].openings.some((e) => Math.min(e.b, r) - Math.max(e.a, p) > 0)) continue;
        // 壁の進む向きが逆なら、扉の向きも逆にする
        const leaves = s1 < s2 ? o.leaves : o.leaves?.map((l) => ({ u0: 1 - l.u1, u1: 1 - l.u0, h: -l.h, side: -l.side })).reverse();
        walls[i].openings.push({ ...o, a: Math.round(p), b: Math.round(r), ...(leaves ? { leaves } : {}) });
        walls[i].openings.sort((e, f) => e.a - f.a);
        opened += 1;
      }
    });
    for (const poly of pillars) {
      // 柱の中は、壁がなくてよい
      const s = poly.map(([x, y]) => (x - w.x1) * w.ux + (y - w.y1) * w.uy), d = poly.map(([x, y]) => -(x - w.x1) * w.uy + (y - w.y1) * w.ux);
      if (Math.min(...d) > w.thick / 4 || Math.max(...d) < -w.thick / 4) continue;
      const a = Math.max(0, Math.min(...s)), b = Math.min(w.L, Math.max(...s));
      if (b > a) cover.push([a, b]);
    }
    cover.sort((p, q) => p[0] - q[0]);
    let s = 0;
    const free = [];
    for (const [a, b] of cover) {
      if (a - s > 350) free.push([s, a]);
      s = Math.max(s, b);
    }
    if (w.L - s > 350) free.push([s, w.L]);
    for (const [a, b] of free) {
      const ops = w.openings.map((o) => ({ ...o, a: Math.round(Math.max(o.a, a) - a), b: Math.round(Math.min(o.b, b) - a) })).filter((o) => o.b - o.a > 100);
      out.push({ x1: (w.x1 + w.ux * a) * k, y1: (w.y1 + w.uy * a) * k, x2: (w.x1 + w.ux * b) * k, y2: (w.y1 + w.uy * b) * k, thick: w.thick, openings: ops });
    }
  }
  // 柱: いまの図面にないものだけ
  const mine = colsOf(base, baseScale), theirs = colsOf(other, otherScale);
  const columns = other.columns.filter((c, i) => {
    const x = theirs[i].x + dx, y = theirs[i].y + dy;
    return x > box[0] && x < box[2] && y > box[1] && y < box[3] && !mine.some((p) => Math.hypot(p.x - x, p.y - y) < 500);
  }).map((c) => ({ poly: c.poly.map(([x, y]) => [(x * otherScale + dx) * k, (y * otherScale + dy) * k]) }));
  return { walls: [...walls, ...out], columns: [...base.columns, ...columns], added: out.length, opened };
}

/**
 * 足した壁のうち、建物の壁でないもの(バルコニーの手すり・スロープの立上り・渡り廊下のふちなど)を除く。
 * 平面図では、どれも壁と同じ2本線なので、場所で見分ける。
 *   残す: いまの壁の、まっすぐの続き(図面の切れ目・戸の所など)
 *   除く: ほとんどが開口だけのもの(戸のない出入口・くぼんだ所の戸を2回数えたもの)。柱の仕上げや、流し台の背のように、壁・柱にはり付いた短いもの。
 *         両側とも建物の外にあるもの。片側が外で、反対側のすぐ内に、平行な壁か柱があるもの(外壁の、さらに外側)
 * base: いまの図面の壁(用紙mm)、added: 足した壁、rooms: findRooms の結果(base と added の全部で作ったもの)
 */
export function dropOutside(base, columns, added, scale, rooms) {
  const wa = wallsOf({ walls: base }, scale), wb = wallsOf({ walls: added }, scale), polys = columns.map((c) => c.poly.map(([x, y]) => [x * scale, y * scale]));
  const local = (w, [x, y]) => [(x - w.x1) * w.ux + (y - w.y1) * w.uy, -(x - w.x1) * w.uy + (y - w.y1) * w.ux];
  const straight = (w, q) => Math.abs(q.ux * w.uy - q.uy * w.ux) < 0.02;
  const next = wb.map((w) => wa.some((q) => {
    if (!straight(w, q)) return false;
    const [s1, d] = local(w, [q.x1, q.y1]), [s2] = local(w, [q.x2, q.y2]), gap = Math.max(Math.min(s1, s2) - w.L, -Math.max(s1, s2));
    return Math.abs(d) < 80 && gap < 1300 && Math.abs(q.thick - w.thick) < 160;
  }));
  const solid = [...wa, ...wb.filter((_, i) => next[i])];
  // 平行な壁 q の、w から見た区間と、面どうしのすき間
  const beside = (w, q) => {
    const a = local(w, [q.x1, q.y1]), b = local(w, [q.x2, q.y2]), s0 = Math.min(a[0], b[0]), s1 = Math.max(a[0], b[0]), d = (a[1] + b[1]) / 2;
    return { s0, s1, flip: a[0] > b[0], len: Math.min(s1, w.L) - Math.max(s0, 0), gap: Math.abs(d) - (w.thick + q.thick) / 2 };
  };
  // 端が、ほかの壁か柱に届いているか
  const joined = (p, i) => [...wa, ...wb.filter((_, j) => j !== i)].some((q) => {
    const [s, d] = local(q, p);
    return s > -150 && s < q.L + 150 && Math.abs(d) < q.thick / 2 + 150;
  }) || polys.some((v) => {
    const x = v.map((c) => c[0]), y = v.map((c) => c[1]);
    return p[0] > Math.min(...x) - 150 && p[0] < Math.max(...x) + 150 && p[1] > Math.min(...y) - 150 && p[1] < Math.max(...y) + 150;
  });
  const useless = (w, i) => {
    if (w.L < 500 && !(joined([w.x1, w.y1], i) && joined([w.x2, w.y2], i))) return true; // 途中で終わる、短い出っぱり
    const whole = added[i].openings.find((o) => o.b - o.a > 0.9 * w.L);
    if (whole?.type === "open") return true;
    if (whole?.type === "door" && base.some((v, j) => {
      const q = wa[j];
      if (!straight(w, q)) return false;
      const r = beside(w, q);
      return r.gap > 100 && r.gap < 1500 && v.openings.some((o) => {
        const [a, b] = r.flip ? [r.s1 - o.b, r.s1 - o.a] : [r.s0 + o.a, r.s0 + o.b];
        return o.type === "door" && Math.min(b, w.L) - Math.max(a, 0) > 0.7 * (b - a);
      });
    })) return true;
    if (w.L < 1500 && !next[i] && wa.some((q) => straight(w, q) && beside(w, q).len > 0.6 * w.L && beside(w, q).gap > -60 && beside(w, q).gap < 250)) return true;
    return w.thick < 90 && polys.some((p) => {
      const l = p.map((v) => local(w, v)), s = l.map((v) => v[0]), d = l.map((v) => v[1]);
      return Math.min(w.L, Math.max(...s)) - Math.max(0, Math.min(...s)) > 0.6 * w.L && Math.min(...d) < w.thick / 2 + 60 && Math.max(...d) > -w.thick / 2 - 60;
    });
  };
  return added.filter((_, i) => {
    if (useless(wb[i], i)) return false;
    if (next[i]) return true;
    const w = wb[i], n = Math.max(3, Math.round(w.L / 700));
    // その側の、壁から少し離れた点が、建物の外にある割合
    const out = [1, -1].map((side) => {
      let k = 0;
      for (let j = 0; j < n; j++) {
        const s = ((j + 0.5) * w.L) / n, d = side * (w.thick / 2 + 300);
        if (rooms.outside(w.x1 + w.ux * s - w.uy * d, w.y1 + w.uy * s + w.ux * d)) k += 1;
      }
      return k / n > 0.6;
    });
    if (out[0] && out[1]) return false;
    if (!out[0] && !out[1]) return true;
    const side = out[0] ? -1 : 1, cover = []; // 建物の側に、平行な壁か柱がある区間
    const put = (ss, ds) => {
      const near = Math.min(...ds.map((d) => d * side));
      if (near > w.thick / 2 - 60 && near < 1500) cover.push([Math.max(0, Math.min(...ss)), Math.min(w.L, Math.max(...ss))]);
    };
    for (const q of solid) if (straight(w, q)) {
      const a = local(w, [q.x1, q.y1]), b = local(w, [q.x2, q.y2]), d = (a[1] + b[1]) / 2;
      put([a[0], b[0]], [d - q.thick / 2, d + q.thick / 2]);
    }
    for (const p of polys) {
      const l = p.map((v) => local(w, v));
      put(l.map((v) => v[0]), l.map((v) => v[1]));
    }
    let len = 0, s = 0;
    for (const [a, b] of cover.filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0])) {
      len += Math.max(0, b - Math.max(a, s));
      s = Math.max(s, b);
    }
    return len < 0.6 * w.L;
  });
}
