// 平面図の扉の印(4分の1の円弧と、開いた扉の線)を読み取る。壁の切れ目が扉かどうかの判断と、扉の両わきの短い壁を補うのに使う。
// 長さは、すべて実寸(mm)。

/** 90度前後の円弧を集める。JWWの円弧は短い線に分けて読み込まれるので、続く線をつないで円に戻す。 */
export function findArcs(entities, { scale, isVisible = () => true }) {
  const out = [];
  const push = (cx, cy, r, p, q, ids) => {
    if (r >= 280 && r <= 1700 && !out.some((a) => Math.abs(a.cx - cx) < 5 && Math.abs(a.cy - cy) < 5 && Math.abs(a.r - r) < 5 && Math.hypot(a.p[0] - p[0], a.p[1] - p[1]) < 20)) out.push({ cx, cy, r, p, q, ids });
  };
  let run = [], ids = [];
  const flush = () => {
    const R = run, I = ids;
    run = [];
    ids = [];
    if (R.length < 4) return;
    const P = [[R[0].x1 * scale, R[0].y1 * scale], ...R.map((e) => [e.x2 * scale, e.y2 * scale])];
    const a = P[0], b = P[P.length >> 1], c = P[P.length - 1];
    const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
    if (Math.abs(d) < 1) return;
    const sq = (p) => (p[0] - a[0]) ** 2 + (p[1] - a[1]) ** 2;
    const cx = a[0] + (sq(b) * (c[1] - a[1]) + sq(c) * (a[1] - b[1])) / d, cy = a[1] + (sq(b) * (a[0] - c[0]) + sq(c) * (b[0] - a[0])) / d;
    const r = Math.hypot(a[0] - cx, a[1] - cy);
    if (!P.every((p) => Math.abs(Math.hypot(p[0] - cx, p[1] - cy) - r) < r * 0.02 + 3)) return;
    let sweep = 0;
    for (let i = 1; i < P.length; i++) {
      const t = Math.atan2(P[i][1] - cy, P[i][0] - cx) - Math.atan2(P[i - 1][1] - cy, P[i - 1][0] - cx);
      sweep += Math.atan2(Math.sin(t), Math.cos(t));
    }
    sweep = Math.abs((sweep * 180) / Math.PI);
    if (sweep >= 78 && sweep <= 98) push(cx, cy, r, a, c, I);
    else if (sweep >= 172 && sweep <= 188) {
      // 180度開く扉(防火戸など): 半円を、2つの4分の1の円弧として調べる(閉じた側は、壁の様子で決まる)
      const t = Math.atan2(b[1] - cy, b[0] - cx), u = Math.atan2(a[1] - cy, a[0] - cx), s = Math.sin(t - u) > 0 ? 1 : -1;
      const m = [cx + r * Math.cos(u + (s * Math.PI) / 2), cy + r * Math.sin(u + (s * Math.PI) / 2)];
      push(cx, cy, r, a, m, I);
      push(cx, cy, r, m, c, I);
    }
  };
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (e && e.type === "ARC" && isVisible(e)) {
      flush();
      const sweep = (((e.end_angle - e.start_angle) % 360) + 360) % 360;
      if (sweep < 78 || sweep > 98) continue;
      const r = e.radius * scale, cx = e.center_x * scale, cy = e.center_y * scale;
      const at = (deg) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)];
      push(cx, cy, r, at(e.start_angle), at(e.end_angle), [i]);
      continue;
    }
    if (!e || e.type !== "LINE" || !isVisible(e) || Math.hypot(e.x2 - e.x1, e.y2 - e.y1) * scale > 450) {
      flush();
      continue;
    }
    const l = run[run.length - 1];
    if (l && (l.layer !== e.layer || Math.abs(l.x2 - e.x1) > 1e-3 || Math.abs(l.y2 - e.y1) > 1e-3)) flush();
    run.push(e);
    ids.push(i);
  }
  flush();
  return out;
}

const near = (a, b) => {
  const d = Math.abs(a - b) % 180;
  return Math.min(d, 180 - d);
};

/**
 * 円弧から扉を決める。開いた扉の線があるほうの向きが「開いた側」、もう一方が、閉じたときの位置(壁の向き)。
 * frames: 壁の向き [{fi, c, n, deg}]、findLines(x0,y0,x1,y1): 近くの線、solid(fi, s0, s1, d): その範囲が壁で埋まっている割合、
 * face(fi, s, sign, d): 位置 s の外側に、壁の面の線があるか
 * 戻り値: [{ fi, a, b, d, ids, leaves }](a〜b: 壁に沿った位置、d: 壁に直角な位置、leaves: 扉1枚ごとの { a, b, h: 丁番の側 -1=a / 1=b, side: 開く側 })
 */
export function findDoors(arcs, { frames, findLines, solid, face }) {
  const doors = [];
  // 両開きの扉: 丁番どうしが向かい合い、扉の幅の合計だけ離れている円弧。閉じる向きは、相手のほう
  const mate = (C, r, f, sign) => arcs.some((m) => {
    const s = (m.cx - C[0]) * f.c + (m.cy - C[1]) * f.n, d = -(m.cx - C[0]) * f.n + (m.cy - C[1]) * f.c;
    return Math.abs(d) < 60 && Math.abs(m.r - r) < r * 0.05 && Math.abs(s * sign - r - m.r) < 90;
  });
  for (const k of arcs) {
    const C = [k.cx, k.cy];
    const opts = [[k.p, k.q], [k.q, k.p]].map(([closed, open]) => {
      const deg = (Math.atan2(closed[1] - C[1], closed[0] - C[0]) * 180) / Math.PI;
      const f = frames.find((g) => near(g.deg, deg) < 2.5);
      const leafDeg = (Math.atan2(open[1] - C[1], open[0] - C[0]) * 180) / Math.PI;
      const leaf = [];
      // 開いた扉の線: 開いた先(または、その反対側)で終わる線。壁の厚みを通りぬけて描かれていることもある
      for (const [x, y] of [open, [2 * C[0] - open[0], 2 * C[1] - open[1]]]) {
        for (const l of findLines(x - 60, y - 60, x + 60, y + 60)) {
          if (l.len < k.r * 0.85 || l.len > k.r + 450 || near(l.a, leafDeg) > 3 || leaf.includes(l.i)) continue;
          const e1 = Math.hypot(l.x1 - x, l.y1 - y), e2 = Math.hypot(l.x2 - x, l.y2 - y);
          const far = e1 < e2 ? [l.x2, l.y2] : [l.x1, l.y1];
          const past = ((x - far[0]) * (x - C[0]) + (y - far[1]) * (y - C[1])) / k.r; // もう一方の端が、丁番の側まで届いているか
          if (Math.min(e1, e2) < 70 && past > k.r * 0.85) leaf.push(l.i);
        }
      }
      return { f, closed, open, leaf };
    }).filter((o) => o.f);
    let best = null;
    for (const o of opts) {
      const f = o.f, sc = C[0] * f.c + C[1] * f.n, d = -C[0] * f.n + C[1] * f.c;
      const se = o.closed[0] * f.c + o.closed[1] * f.n;
      // 円弧が、壁の中(閉じる向きと逆)に描かれている図面がある: 埋まっていないほうを、開口とする
      for (const [end, flip] of [[se, 0], [2 * sc - se, 1]]) {
        const a = Math.min(sc, end), b = Math.max(sc, end);
        const fill = solid(f.fi, a + 60, b - 60, d);
        const side = Math.max(solid(f.fi, a - 110, a - 30, d), solid(f.fi, b + 30, b + 110, d));
        const edges = Number(face(f.fi, a, -1, d)) + Number(face(f.fi, b, 1, d)); // 両わきに、壁の面の線が続くほうが、壁の向き
        const v = (o.leaf.length ? 1 : 0) + edges - fill * 3 + side * 0.4 - flip * 0.6 + (mate(C, k.r, f, Math.sign(end - sc)) ? 1.5 : 0);
        if (!best || v > best.v) best = { v, flip, fi: f.fi, a, b, d, leaves: [{ a, b, h: sc < end ? -1 : 1, side: Math.sign(-(o.open[0] - C[0]) * f.n + (o.open[1] - C[1]) * f.c) || 1 }], ids: [...k.ids, ...o.leaf], fill, side, edges, leaf: o.leaf.length > 0 };
      }
    }
    // 壁の線が、扉の所も切れずに続いている図面: 開いた扉の線があれば、壁を切り抜く
    if (best && best.fill >= 0.5 && best.leaf && !best.flip) doors.push({ ...best, cut: true });
    else if (best && best.fill < 0.5 && (best.leaf || best.side > 0.5 || best.edges === 2)) doors.push(best);
  }
  // 両開き・親子の扉: 閉じた先どうしが合う2枚を、1つの開口にする
  for (let i = 0; i < doors.length; i++) {
    for (let j = doors.length - 1; j > i; j--) {
      const p = doors[i], q = doors[j];
      if (p.fi !== q.fi || Math.abs(p.d - q.d) > 60) continue;
      const same = Math.abs(p.a - q.a) < 60 && Math.abs(p.b - q.b) < 60;
      if (!same && Math.abs(p.b - q.a) > 90 && Math.abs(q.b - p.a) > 90) continue;
      p.a = Math.min(p.a, q.a);
      p.b = Math.max(p.b, q.b);
      p.cut = p.cut && q.cut;
      p.ids.push(...q.ids);
      if (!same) p.leaves.push(...q.leaves);
      doors.splice(j, 1);
      j = doors.length;
    }
  }
  return doors;
}
