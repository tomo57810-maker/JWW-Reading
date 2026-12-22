// ブロック図形の中身の「レイヤ」を、Jw_cad と同じく、ブロックを置いたレイヤにする(2026-12-21)。
// 原因: ezjww の readDrawing は、ブロックを展開して返すとき、中身の図形に、中身自身のレイヤ(ブロックを作ったときのレイヤ)を付ける。
//   Jw_cad は、ブロックを「置いたレイヤ」の表示・非表示で、ブロック全体を表示する。そのため、非表示のレイヤに置いたブロック
//   (SXF から読み込んだ図面の、壁の塗りの点・寸法・通り芯の丸など)が、中身のレイヤが表示だと、画面・PDF に出てしまっていた
//   ((066)ＤＲＩ先端医学研究棟: 4万6千本。(001)講義実習棟: 約2万本)。
// 方法: readDocument で、置いたブロック(BLOCK)を自分で展開し、中身の座標の「目印」ごとに、置いたレイヤを覚える。
//   readDrawing の図形のうち、目印が合うものは、レイヤを、置いたレイヤに付け替える(同じ目印が、ブロックの外にもあるときは、表示されている方を選ぶ)。
const R = (v) => Math.round(v * 100) / 100;
const kp = (x, y) => R(x) + "," + R(y);

/** readDrawing の図形の目印。目印を作れない図形は null。 */
export function drawingKey(e) {
  switch (e.type) {
    case "LINE": return "L" + [kp(e.x1, e.y1), kp(e.x2, e.y2)].sort().join("|");
    case "SOLID": return "S" + [kp(e.x1, e.y1), kp(e.x2, e.y2), kp(e.x3, e.y3), kp(e.x4, e.y4)].sort().join("|");
    case "CIRCLE": case "ARC": return "C" + kp(e.center_x, e.center_y) + "," + R(e.radius);
    case "TEXT": return "T" + kp(e.x, e.y) + "," + (e.content ?? "");
    case "POINT": return "P" + kp(e.x, e.y);
    default: return null;
  }
}

/** readDocument の図形(座標変換 P つき)の目印。 */
function docKey(e, P, scale) {
  switch (e.type) {
    case "LINE": return "L" + [kp(...P(e.start_x, e.start_y)), kp(...P(e.end_x, e.end_y))].sort().join("|");
    case "SOLID": return "S" + [kp(...P(e.point1_x, e.point1_y)), kp(...P(e.point2_x, e.point2_y)), kp(...P(e.point3_x, e.point3_y)), kp(...P(e.point4_x, e.point4_y))].sort().join("|");
    case "CIRCLE": case "ARC": return "C" + kp(...P(e.center_x, e.center_y)) + "," + R(e.radius * scale);
    case "TEXT": return "T" + kp(...P(e.start_x, e.start_y)) + "," + (e.content ?? "");
    case "POINT": return "P" + kp(...P(e.x, e.y));
    default: return null;
  }
}

/**
 * drawing(readDrawing の結果)の、ブロックの中身の図形の layer を、置いたレイヤに付け替える。
 * doc = readDocument の結果、header = readHeader の結果。戻り値: 付け替えた図形の数。
 */
export function applyBlockLayers(drawing, doc, header) {
  if (!doc || !Array.isArray(doc.entities) || !doc.entities.some((e) => e.type === "BLOCK")) return 0;
  const lname = (g, l) => drawing.layers?.[g * 16 + l]?.name ?? null;
  const lvis = (g, l) => { const G = header?.layer_groups?.[g]; return !!(G && G.state !== 0 && G.layers?.[l] && G.layers[l].state !== 0); };
  const defs = new Map((doc.block_defs ?? []).map((d) => [d.number, d]));
  const src = new Map(); // 目印 → [{ name, vis }](その図形が、どこにあるか。ブロックの外の図形も含む)
  const note = (key, name, vis) => { if (!key || name === null) return; let a = src.get(key); if (!a) src.set(key, (a = [])); a.push({ name, vis }); };
  const ID = (x, y) => [x, y];
  const expand = (def, T, owner, depth) => {
    if (!def || depth > 10) return;
    const c = Math.cos(T.r), s = Math.sin(T.r);
    const P = (x, y) => { const X = x * T.sx, Y = y * T.sy; return [T.x + X * c - Y * s, T.y + X * s + Y * c]; };
    for (const e of def.entities ?? []) {
      if (e.type === "BLOCK") { const p = P(e.ref_x, e.ref_y); expand(defs.get(e.def_number), { x: p[0], y: p[1], sx: T.sx * e.scale_x, sy: T.sy * e.scale_y, r: T.r + e.rotation }, owner, depth + 1); continue; }
      if (e.type === "DIMENSION") { if (e.line) note(docKey(e.line, P, Math.abs(T.sx)), owner.name, owner.vis); if (e.text) note(docKey(e.text, P, Math.abs(T.sx)), owner.name, owner.vis); continue; }
      note(docKey(e, P, Math.abs(T.sx)), owner.name, owner.vis);
    }
  };
  for (const e of doc.entities) {
    const g = e.base?.layer_group ?? 0, l = e.base?.layer ?? 0;
    if (e.type === "BLOCK") { expand(defs.get(e.def_number), { x: e.ref_x, y: e.ref_y, sx: e.scale_x, sy: e.scale_y, r: e.rotation }, { name: lname(g, l), vis: lvis(g, l) }, 0); continue; }
    if (e.type === "DIMENSION") { if (e.line) note(docKey(e.line, ID, 1), lname(g, l), lvis(g, l)); if (e.text) note(docKey(e.text, ID, 1), lname(g, l), lvis(g, l)); continue; }
    note(docKey(e, ID, 1), lname(g, l), lvis(g, l));
  }
  let n = 0;
  for (const e of drawing.entities ?? []) {
    const a = src.get(drawingKey(e)); if (!a) continue;
    const pick = a.find((x) => x.vis) ?? a[0]; // 表示されている所が1つでもあれば、表示
    if (pick.name !== e.layer && (a.some((x) => x.name === e.layer && x.vis) === false)) { e.layer = pick.name; e.fromBlock = true; n++; }
  }
  return n;
}
