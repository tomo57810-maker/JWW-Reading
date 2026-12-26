import { test } from "node:test";
import assert from "node:assert/strict";
import { recognizeWalls } from "../js/wall-recognize.js";
import { recognizePipes, slopeHeights, systemOf, odOf } from "../js/pipe-recognize.js";
import { buildScene, PartStore, isValidPart, describePart } from "../js/parts3d.js";
import { ToolController } from "../js/tools.js";
import { alignWalls, dropOutside, mergeWalls } from "../js/wall-merge.js";
import { alignByRooms, applyDoors, chooseFiles, findRooms, floorsOf, kindOf, openToCeiling, phaseOf, planCeilings, readCeilings, readHatched, readSchedule, refineByColumns, readSection, textsOf } from "../js/building-set.js";
import { findArcs, findDoors } from "../js/door-arcs.js";
import { labelKeys, readFigures, readHardware, readSash, readTrim } from "../js/joinery.js";
import { followers, inverseXf, movePart, planRealign } from "../js/parts-follow.js";
import { EditStore, transformEntity } from "../js/edits.js";
import { AnnotationStore } from "../js/annotations.js";

// 縮尺1/100: 用紙1mm=実寸100mm
const L = (x1, y1, x2, y2, layer = "壁", color = 7) => ({ type: "LINE", layer, color, line_type: "CONTINUOUS", x1, y1, x2, y2 });
/** 4つの辺を、厚み1.5mm(実寸150mm)の2本線で囲んだ部屋(内のり x0..x1, y0..y1)。gap: 下の壁の開口 [a,b] */
function room(x0, y0, x1, y1, gap, layer = "壁") {
  const t = 1.5, o = [];
  const h = (a, b, y) => o.push(L(a, y, b, y, layer));
  h(x0 - t, x1 + t, y1 + t); h(x0, x1, y1);
  if (gap) for (const y of [y0, y0 - t]) { h(y === y0 ? x0 : x0 - t, gap[0], y); h(gap[1], y === y0 ? x1 : x1 + t, y); }
  else { h(x0, x1, y0); h(x0 - t, x1 + t, y0 - t); }
  if (gap) for (const x of gap) o.push(L(x, y0 - t, x, y0, layer));
  o.push(L(x0, y0, x0, y1, layer), L(x0 - t, y0 - t, x0 - t, y1 + t, layer), L(x1, y0, x1, y1, layer), L(x1 + t, y0 - t, x1 + t, y1 + t, layer));
  return o;
}

test("壁の読み取り: 2本線で囲んだ部屋は4枚の壁になり、厚みは実寸、角はすき間なくつながる", () => {
  const r = recognizeWalls(room(0, 0, 60, 40), { scale: 100 });
  assert.equal(r.walls.length, 4);
  assert.ok(r.walls.every((w) => Math.abs(w.thick - 150) < 1));
  const bottom = r.walls.find((w) => Math.abs(w.y1 + 0.75) < 0.01 && Math.abs(w.y2 + 0.75) < 0.01);
  assert.ok(Math.abs(Math.min(bottom.x1, bottom.x2) + 1.5) < 0.05 && Math.abs(Math.max(bottom.x1, bottom.x2) - 61.5) < 0.05); // 外側の面まで
});

test("壁の読み取り: 切れ目に扉の線があれば扉、なければ通り抜け。家具・階段・寸法のレイヤは壁にしない", () => {
  const base = room(0, 0, 60, 40, [20, 29]);
  const open = recognizeWalls(base, { scale: 100 }).walls.flatMap((w) => w.openings);
  assert.deepEqual(open.map((o) => [o.type, Math.round((o.b - o.a) / 10) * 10]), [["open", 900]]);
  const door = recognizeWalls([...base, L(20, 0, 20, 9, "建具")], { scale: 100 }).walls.flatMap((w) => w.openings);
  assert.deepEqual(door.map((o) => o.type), ["door"]);
  const stairs = Array.from({ length: 12 }, (_, i) => L(40, 5 + i * 2.7, 52, 5 + i * 2.7, "階段"));
  const desk = [L(5, 20, 17, 20, "家具"), L(5, 27, 17, 27, "家具"), L(5, 20, 5, 27, "家具"), L(17, 20, 17, 27, "家具")];
  assert.equal(recognizeWalls([...base, ...stairs, ...desk], { scale: 100 }).walls.length, 4);
});

test("壁の読み取り: レイヤ名が当てにならなくても、線の並び方で見つける。何重もの線は、外側の面で1枚にする", () => {
  const walls = [...room(0, 0, 200, 60, null, "油管"), ...room(0.3, 0.3, 199.7, 59.7, null, "点線")];
  const names = new Map([["油管", "油管"], ["点線", "点線"]]);
  const r = recognizeWalls(walls, { scale: 100, names });
  assert.equal(r.walls.length, 4);
  assert.ok(r.walls.every((w) => w.thick >= 150 && w.thick <= 185));
});

test("柱の読み取り: 四角の対角線の×を柱にする。「PS」と書かれた四角は除く", () => {
  const X = (x, y, s) => [L(x, y, x + s, y + s, "柱"), L(x, y + s, x + s, y, "柱")];
  const ents = [...room(0, 0, 60, 40), ...X(-5, -5, 9), ...X(56, 36, 9), ...X(20, 10, 9), { type: "TEXT", layer: "文字", x: 23, y: 14, end_x: 26, end_y: 14, height: 3, content: "PS" }];
  assert.equal(recognizeWalls(ents, { scale: 100 }).columns.length, 2);
});

test("配管の読み取り: 分解された一点鎖線と、文字の切れ目をつなぎ、T字と立管を見つける", () => {
  const W = (x1, y1, x2, y2) => L(x1, y1, x2, y2, "給水", 150);
  const ents = [
    W(0, 0, 10, 0), W(11, 0, 11.6, 0), W(12.6, 0, 30, 0), // 一点鎖線
    { type: "TEXT", layer: "文字", x: 31, y: -1, end_x: 34, end_y: -1, height: 2.5, content: "W" }, W(36, 0, 60, 0), // 文字の所の切れ目
    W(40, 0, 40, 20), W(39, 5, 41, 5), // 枝と、継手の短い線
    { type: "CIRCLE", layer: "給水", color: 150, center_x: 40, center_y: 20.75, radius: 0.75 },
  ];
  const { nets } = recognizePipes(ents, { scale: 100 });
  assert.equal(nets.length, 1);
  const n = nets[0];
  assert.equal(n.system.key, "water");
  assert.equal(n.edges.length, 3); // 左・右・枝
  assert.equal(n.risers.length, 1);
  assert.ok(Math.abs(n.len - (6000 + 2075)) < 30);
});

test("配管の口径: 引出線の下線が横切る順に、左から読む。折れた引出線は、遠いほうから読む", () => {
  const pipe = (x, layer, c) => L(x, 0, x, 60, layer, c);
  const T = (x, y, content, w) => ({ type: "TEXT", layer: "引出", x, y, end_x: x + w, end_y: y, height: 3, content });
  const ents = [pipe(30, "通気", 134), pipe(34, "給水", 150), pipe(38, "汚水", 212), T(5, 30.5, "50、32、75", 16), L(5, 30, 38, 30, "引出")];
  const size = (r, key) => r.nets.find((n) => n.system.key === key).edges[0][2];
  const a = recognizePipes(ents, { scale: 100 });
  assert.deepEqual([size(a, "vent"), size(a, "water"), size(a, "soil")], [50, 32, 75]);
  const H = (y, layer, c) => L(0, y, 80, y, layer, c);
  const b = recognizePipes([H(20, "汚水", 212), H(24, "給水", 150), T(12, 5.5, "25、65", 10), L(10, 5, 24, 5, "引出"), L(10, 5, 10, 24, "引出")], { scale: 100 });
  assert.deepEqual([size(b, "water"), size(b, "soil")], [25, 65]);
});

test("配管: 系統の見分けと外径。勾配は、下流の点から、つながりに沿って上がる", () => {
  assert.equal(systemOf("雑排水管").key, "waste");
  assert.equal(systemOf("給水管(上水)").key, "water");
  assert.equal(systemOf("立上・立下線"), null);
  assert.equal(odOf(100), 114.3);
  const net = { nodes: [[0, 0], [50, 0], [50, 30]], edges: [[0, 1, 100], [1, 2, 100]] };
  assert.deepEqual(slopeHeights(net, 100, { x: 0, y: 0 }, 100), [0, 50, 80]);
});

const wall = (o = {}) => ({ id: "w", kind: "wall", ids: [], seg: [0, 0, 40, 0], thick: 100, openings: [{ a: 1000, b: 2000, type: "door" }], z0: 0, h: 2700, doorTop: 2000, ...o });

test("3D: 自動の壁は、扉の所をあけて、上に垂れ壁を残す。窓は腰壁も残す", () => {
  const inside = (q, x) => Math.min(...q.c.map((p) => p[0])) < x && Math.max(...q.c.map((p) => p[0])) > x;
  const low = (sc, x) => sc.quads.filter((q) => !q.mat && inside(q, x) && Math.min(...q.c.map((p) => p[1])) < 0.01);
  const a = buildScene([wall()], [], { scale: 100 });
  assert.equal(low(a, 1.5).length, 0); // 扉の所の床には、壁がない
  assert.ok(low(a, 3).length > 0);
  const door = a.quads.filter((q) => q.mat === "door").flatMap((q) => q.c);
  assert.ok(Math.min(...door.map((p) => p[0])) >= 1 - 1e-9 && Math.max(...door.map((p) => p[0])) <= 2 + 1e-9 && Math.max(...door.map((p) => p[1])) <= 2 + 1e-9);
  assert.ok(Math.abs(Math.max(...a.quads.flatMap((q) => q.c.map((p) => p[1]))) - 2.7) < 1e-9);
  const b = buildScene([wall({ openings: [{ a: 1000, b: 2000, type: "window" }], sill: 900, windowTop: 2000 })], [], { scale: 100 });
  assert.ok(low(b, 1.5).length > 0);
  assert.equal(b.quads.filter((q) => q.mat === "glass").length, 1);
});

test("3D: 重なる壁のつなぎ目には、輪郭線を出さない", () => {
  const across = { ...wall({ openings: [] }), id: "b", seg: [20, -10, 20, 0.5] }; // T字: 向こう側の面まで
  const sc = buildScene([wall({ openings: [] }), across], [], { scale: 100 });
  const upright = sc.lines.filter(([p, q]) => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[2] - q[2]) < 1e-9);
  assert.equal(upright.length, 6); // 4つの角 + 枝の先の2つの角。つなぎ目の2本は出さない
});

test("3D: 配管の網は、曲がりをエルボでつなぎ、立管を立ち上げる", () => {
  const part = { id: "p", kind: "pipe", ids: [], nodes: [[0, 0], [20, 0], [20, 20]], edges: [[0, 1, 50], [1, 2, 50]], risers: [[2, 50]], z0: -500, risersTo: 100, label: "汚水" };
  assert.ok(isValidPart(part));
  const sc = buildScene([part], [], { scale: 100 });
  assert.equal(sc.tubes.length, 5); // 直管2 + 立管1 + エルボ2
  assert.ok(sc.tubes.every((t) => t.pts.flat().every(Number.isFinite)));
  assert.ok(Math.abs(Math.max(...sc.tubes.flatMap((t) => t.pts.map((p) => p[1]))) - 0.1) < 1e-9);
  assert.match(describePart(part), /汚水.*50A/);
  assert.equal(isValidPart({ ...part, edges: [[0, 9, 50]] }), false); // ない節点
  assert.equal(isValidPart(wall({ openings: null })), false);
});

test("部品の一覧: まとめて足す・置き換える・変える・消すが、それぞれ1回で戻る", () => {
  const s = new PartStore();
  let n = 0;
  s.onAdd = () => (n += 1);
  s.addMany([wall({ auto: true }), wall({ auto: true })]);
  s.add(wall());
  s.addMany([wall({ auto: true })], { replace: (p) => p.auto });
  assert.equal(s.list.length, 2);
  s.update((p) => p.auto, { h: 3000 });
  assert.deepEqual(s.list.map((p) => p.h), [2700, 3000]);
  assert.equal(s.removeWhere((p) => p.auto), 1);
  assert.equal(n, 5);
  s.undo(); s.undo();
  assert.deepEqual(s.list.map((p) => p.h), [2700, 2700]);
  s.undo();
  assert.equal(s.list.length, 3);
  s.undo(); s.undo();
  assert.equal(s.list.length, 0);
  assert.equal(s.undo(), false);
});

test("壁3D・配管3Dのタップ: 点は置かず、タップした所を渡す。ドラッグでは動かない", async () => {
  const viewer = { view: { s: 1, tx: 0, ty: 0 }, redraw() {} }, got = [];
  const tc = new ToolController({ viewer, store: new AnnotationStore(), getScale: () => 100, getSnap: () => null, askText: async () => "", onTapWall: (p) => got.push(["壁", p.x]), onTapPipe: (p) => got.push(["管", p.x]) });
  const pt = (x) => ({ sx: x, sy: 0, world: { x, y: 0 } });
  const drag = async (a, b) => { tc.down(pt(a)); await tc.up(pt(b)); };
  tc.setMode("wall");
  await drag(5, 5); await drag(5, 50);
  tc.setMode("pipe");
  await drag(7, 7);
  assert.deepEqual(got, [["壁", 5], ["管", 7]]);
  assert.equal(tc.draft, null);
  tc.setMode("wall");
  tc.wallTrace = true;
  await drag(1, 1); await drag(30, 30);
  assert.equal(tc.draft.item.points.length, 2); // 「なぞる」は、これまでどおり
});

test("3D部品の追従: 図形を動かすと、その線から起こした壁だけが動き、逆の変換で元の値に戻る", () => {
  const a = room(0, 0, 60, 40, [20, 29]), b = room(100, 0, 160, 40);
  const mk = (ents, n) => recognizeWalls(ents, { scale: 100 }).walls.map((w, i) => ({ id: n + i, kind: "wall", seg: [w.x1, w.y1, w.x2, w.y2].map((v) => Math.round(v * 1000) / 1000), thick: w.thick, openings: w.openings, z0: 0, h: 2700 }));
  const A = mk(a, "a"), B = mk(b, "b"), all = [...A, ...B];
  assert.deepEqual(followers(all, a, 100), A.map((p) => p.id));
  const xf = { cx: 30, cy: 20, dx: -13.27, dy: 17.61, theta: Math.PI / 2, s: 1 };
  const moved = A.map((p) => movePart(p, xf)), lines = a.map((e) => transformEntity(e, xf));
  assert.deepEqual(followers([...moved, ...B], lines, 100), A.map((p) => p.id)); // 動いた先でも、線の上にある
  assert.deepEqual(followers(A, lines, 100), []); // 図形だけが動いた壁は、つかない
  moved.map((p) => movePart(p, inverseXf(xf))).forEach((p, i) => assert.deepEqual(p.seg, A[i].seg));
  const big = movePart(A[0], { ...xf, theta: 0, s: 2 });
  assert.equal(big.thick, A[0].thick * 2);
});

test("ズレの直し: 図面だけが動いたら、色の変更を残したまま図面を戻す。記録がなければ、壁を図面に合わせる", () => {
  const base = [...room(0, 0, 60, 40, [20, 29]), ...room(70, 0, 160, 45)], ids = base.map((_, i) => i);
  const read = (ents) => recognizeWalls(ents, { scale: 100 }).walls;
  const parts = read(base).map((w, i) => ({ id: "w" + i, kind: "wall", auto: true, seg: [w.x1, w.y1, w.x2, w.y2], thick: w.thick, openings: w.openings, z0: 0, h: 2700 }));
  const edits = new EditStore(base), plan = () => planRealign({ parts, edits, scale: 100, recognize: () => read(edits.entities) });
  assert.equal(plan(), null); // ずれていない
  edits.add({ type: "xform", ids, xf: { cx: 80, cy: 20, dx: -13.2, dy: -17.6, theta: 0, s: 1 } });
  edits.add({ type: "color", ids, color: 1 });
  edits.add({ type: "xform", ids, xf: { cx: 80, cy: 20, dx: 3, dy: 1, theta: 0, s: 1 } });
  const p = plan();
  assert.equal(p.type, "drawing");
  assert.equal(p.ops.length, 2);
  for (const op of p.ops) edits.add({ type: "xform", ...op, alone: true });
  edits.entities.forEach((e, i) => assert.ok(Math.abs(e.x1 - base[i].x1) < 1e-9 && Math.abs(e.y1 - base[i].y1) < 1e-9 && e.color === 1));
  assert.equal(plan(), null);
  // 操作の記録では説明できないズレ
  const off = parts.map((q) => movePart(q, { cx: 0, cy: 0, dx: 9, dy: 14, theta: 0, s: 1 }));
  const v = planRealign({ parts: off, edits, scale: 100, recognize: () => read(edits.entities) });
  assert.equal(v.type, "parts");
  assert.ok(Math.abs(v.xf.dx + 9) < 0.01 && Math.abs(v.xf.dy + 14) < 0.01);
});

test("扉の円弧: 短い線に分かれた円弧から扉を見つけ、扉のわきの短い壁を補って、開口にする", () => {
  // 幅3m・奥行1mの点検室。左・下の壁と、右の短い袖壁(扉の両わき)。上は大きな開口(枠の線だけ)
  const out = [...room(-60, -60, -20, -20)];
  const hl = (x1, x2, y, layer = "壁") => out.push(L(x1, y, x2, y, layer)), vl = (x, y1, y2, layer = "壁") => out.push(L(x, y1, x, y2, layer));
  hl(0, 33, 0); hl(1.5, 31.5, 1.5); vl(0, 0, 11.5); vl(1.5, 1.5, 11.5); // 下と左
  hl(33, 80, 10); hl(33, 80, 11.5); hl(-40, 1.5, 11.5); hl(-40, 0, 10); // 廊下の壁
  vl(31.5, 1.5, 2.3); vl(33, 0, 2.3); vl(31.5, 8.3, 11.5); vl(33, 8.3, 10); // 右の袖壁
  hl(1.5, 31.5, 10, "建具"); hl(1.5, 31.5, 11.5, "建具"); // 上の大きな扉の枠
  hl(33, 39, 8.3, "建具"); // 開いた扉
  for (let i = 0; i < 12; i++) {
    const a = (-Math.PI / 24) * i, b = (-Math.PI / 24) * (i + 1);
    out.push(L(33 + 6 * Math.cos(a), 8.3 + 6 * Math.sin(a), 33 + 6 * Math.cos(b), 8.3 + 6 * Math.sin(b), "建具"));
  }
  assert.equal(findArcs(out, { scale: 100 }).length, 1);
  const r = recognizeWalls(out, { scale: 100, layers: ["壁"] });
  const ops = r.walls.flatMap((w) => w.openings.map((o) => ({ ...o, v: Math.abs(w.x1 - w.x2) < 0.01, x: w.x1, y: w.y1 })));
  const side = ops.find((o) => o.v && Math.abs(o.x - 32.25) < 0.3);
  assert.ok(side && side.type === "door" && Math.abs(side.b - side.a - 600) < 40, JSON.stringify(ops));
  const top = ops.find((o) => !o.v && Math.abs(o.y - 10.75) < 0.3 && o.b - o.a > 2800);
  assert.ok(top && top.type === "door", JSON.stringify(ops));
});

test("ガラスの壁: 壁から壁まで続く枠とガラスの線は、自動ドアの所も含めて、ガラスの開口にする", () => {
  const out = [...room(0, 0, 90, 60), ...room(-60, 0, -10, 60)];
  const hl = (x1, x2, y) => out.push(L(x1, y, x2, y, "枠"));
  for (const [a, b] of [[0, 30], [55, 90]]) for (const y of [30, 30.5, 31]) hl(a, b, y); // 枠2本と、ガラス
  hl(29, 56, 29.2); hl(29, 56, 28.7); // 自動ドアの戸
  const r = recognizeWalls(out, { scale: 100, layers: ["壁"] });
  const g = r.walls.filter((w) => w.openings.some((o) => o.type === "glass"));
  assert.equal(g.length, 1, JSON.stringify(g));
  assert.equal(g[0].openings.length, 3);
  assert.ok(Math.abs(g[0].openings.at(-1).b - g[0].openings[0].a - 9000) < 20);
});

test("建築図から壁を足す: 柱の並びで位置と縮尺を合わせ、足りない壁と扉だけを足す", () => {
  const grid = [[0, 0], [60, 0], [130, 0], [0, 50], [60, 50], [130, 50]].map(([x, y]) => ({ poly: [[x, y], [x + 7, y], [x + 7, y + 7], [x, y + 7]] }));
  const W = (x1, y1, x2, y2, openings = []) => ({ x1, y1, x2, y2, thick: 150, openings });
  const base = { walls: [W(0, 0, 130, 0), W(0, 50, 130, 50), W(0, 0, 0, 50)], columns: grid };
  const half = (v, d) => v / 2 + d; // 1/200 の図面。位置もずれている
  const conv = (w) => ({ ...w, x1: half(w.x1, 40), y1: half(w.y1, -25), x2: half(w.x2, 40), y2: half(w.y2, -25) });
  const other = { walls: [...base.walls, W(90, 0, 90, 50, [{ a: 1000, b: 1900, type: "door" }])].map(conv), columns: grid.map((c) => ({ poly: c.poly.map(([x, y]) => [half(x, 40), half(y, -25)]) })) };
  other.walls[0] = { ...other.walls[0], openings: [{ a: 3000, b: 3900, type: "door" }] };
  const at = alignWalls(base, 100, other, 200);
  assert.ok(at && at.cols === 6 && at.match > 0.95, JSON.stringify(at));
  const m = mergeWalls(base, 100, other, 200, at);
  assert.equal(m.added, 1);
  assert.equal(m.opened, 1);
  assert.equal(m.columns.length, 6);
  const w = m.walls.at(-1);
  assert.ok(Math.abs(w.x1 - 90) < 0.02 && Math.abs(w.y2 - 50) < 0.02 && w.openings[0].type === "door", JSON.stringify(w));
});

const T = (s, x, y, h = 300) => ({ s, x, y, h });

test("建築図の一式: 名前から、階・改修前後・種類を読み、関係する図面だけを選ぶ", () => {
  assert.deepEqual([...floorsOf("M13_(改修後)_(空調)1~2階平面図.jww")], [1, 2]);
  assert.deepEqual([...floorsOf("91-51_A-33_3・4階平面詳細図-2（改修後）.jww")], [3, 4]);
  assert.deepEqual([...floorsOf("ピット、1階平面図")].sort(), [0, 1]);
  assert.equal(phaseOf("平面詳細図（改修後）"), "after");
  assert.equal(phaseOf("天井伏図（改修前・改修後）"), null);
  assert.equal(kindOf("建具表-2（AW、AG ).jww"), "schedule");
  assert.equal(kindOf("建具表-1（共通事項編 ).jww"), null);
  const files = ["A-31_1・2階平面詳細図（改修後）", "A-29_1・2階平面詳細図（改修前）", "A-33_3・4階平面詳細図（改修後）", "A-40_1階天井伏図（改修前・改修後）", "A-53_建具表-2", "A-20_立面図", "A-25_断面図（改修後）"].map((name) => ({ name: name + ".jww" }));
  const { use, skipped } = chooseFiles(files, { floors: new Set([1, 2]), phase: "after" });
  assert.deepEqual(use.map((u) => u.kind), ["detail", "ceiling", "section", "schedule"]);
  assert.equal(skipped, 3);
});

test("建築図の一式: 部屋番号の並びで位置を合わせる。別の階の図面とは合わない", () => {
  const rooms = ["101", "102", "103", "104", "105-1"].map((s, i) => T(s, i * 7000, (i % 2) * 3000));
  const at = alignByRooms(rooms, rooms.map((r) => ({ ...r, x: r.x + 25000 + (r.x % 5) * 30, y: r.y - 9000 })));
  assert.equal(at.length, 1);
  assert.ok(Math.abs(at[0].dx + 25000) < 200 && Math.abs(at[0].dy - 9000) < 200);
  assert.equal(alignByRooms(rooms, rooms.map((r) => ({ ...r, s: r.s.replace("10", "20") }))).length, 0);
});

test("建具表: 記号ごとの幅・高さを読む。撤去と新設の両方にあれば、改修後は新設を使う", () => {
  const row = (x, y, no, w, h) => [T(no, x, y + 200, 300), T("LD", x, y - 200, 300), T(w, x + 1300, y + 300), T(h, x + 1300, y - 50), T("140", x + 1500, y - 350)];
  const texts = [T("■撤去", -100, 5000), T("■新設", 19900, 5000), ...row(0, 0, "1a", "1,800", "2,360"), ...row(20000, 0, "1a", "1,800", "2,000"), ...row(20000, -1500, "7b", "900", "2,000")];
  const after = readSchedule(texts, "after");
  assert.deepEqual([after.get("LD-1a").h, after.get("LD-7b").w], [2000, 900]);
  assert.equal(readSchedule(texts, "before").get("LD-1a").h, 2360);
});

test("天井伏図・断面図: 改修後の側の天井高さと、階高を読む", () => {
  const texts = [T("1階 改修前", 0, 50000), T("CH=2750", 5000, 45000), T("1階 改修後", 0, 20000), T("CH=2,700", 5000, 15000), T("直天井", 9000, 15000), T("特記なき限りCH=2600", 30000, 10000)];
  assert.deepEqual(readCeilings(texts, "after"), { marks: [{ x: 5000, y: 15000, ch: 2700 }, { x: 9000, y: 15000, ch: "slab" }], base: 2600 });
  const s = readSection([T("1FL", 0, 0), T("2FL", 0, 4000), T("3FL", 0, 7700), T("RFL", 0, 11400)], "after");
  assert.deepEqual([...s.heights], [[1, 4000], [2, 3700], [3, 3700]]);
});

const W = (x1, y1, x2, y2, openings = []) => ({ x1, y1, x2, y2, thick: 150, openings });
/** 6m×5m の部屋が2つ並び、下に、右の端が開いた廊下。縮尺 1/100(座標は用紙mm) */
const plan = () => [
  W(0, 0, 120, 0, [{ a: 1000, b: 1950, type: "door" }]), W(0, 50, 120, 50, [{ a: 2000, b: 4050, type: "window" }]), W(0, 0, 0, 50), W(60, 0, 60, 50), W(120, 0, 120, 50),
  W(0, -20, 120, -20), W(0, -20, 0, 0),
];

test("部屋の割り出しと天井: 書いてある高さ・特記なき限り・直天井・閉じていない廊下", () => {
  const rooms = findRooms(plan(), [], 100);
  assert.equal(rooms.rooms.length, 2);
  assert.ok(rooms.rooms.every((r) => r.area > 27 && r.area < 32));
  assert.notEqual(rooms.at(3000, 2500), rooms.at(9000, 2500));
  const sheet = (marks) => [{ marks, base: 2600, dark: [], box: [-9000, -9000, 21000, 14000] }];
  const a = planCeilings(rooms, sheet([{ x: 3000, y: 2500, ch: 2700 }, { x: 5000, y: -1000, ch: 2500 }]), []);
  assert.deepEqual(a.list.map((l) => l.ch).sort(), [2500, 2600, 2700]);
  const hall = a.list.find((l) => l.ch === 2500).rects[0];
  assert.ok(hall[2] - hall[0] > 11500 && hall[3] - hall[1] > 1700 && hall[3] - hall[1] < 2300);
  const b = planCeilings(rooms, sheet([{ x: 3000, y: 2500, ch: "slab" }]), []);
  assert.deepEqual([b.list.length, b.slab, b.general], [1, 1, 1]);
  const dark = [{ marks: [], base: 2600, dark: [[[6200, 200], [11800, 200], [11800, 4800], [6200, 4800]]], box: [-9000, -9000, 21000, 14000] }];
  assert.deepEqual([planCeilings(rooms, dark, []).unknown, planCeilings(rooms, dark, []).general], [1, 1]);
});

test("建具の記号: 近くて、幅の合う開口に結びつき、開口ごとの高さになる", () => {
  const symbols = [{ key: "AW-23a", type: "AW", x: 3000, y: 6800 }, { key: "LD-10a", type: "LD", x: 1500, y: -900 }, { key: "SD-34", type: "SD", x: 1500, y: 900 }];
  const sizes = new Map([["AW-23a", { w: 2000, h: 1860 }], ["LD-10a", { w: 900, h: 2100 }], ["SD-34", { w: 2780, h: 2250 }]]);
  const r = applyDoors(plan(), 100, symbols, sizes, 1000);
  assert.equal(r.matched, 2);
  assert.deepEqual(r.walls[0].openings[0], { a: 1000, b: 1950, type: "door", key: "LD-10a", sill: 0, top: 2100 });
  assert.deepEqual([r.walls[1].openings[0].sill, r.walls[1].openings[0].top], [1000, 2860]);
  // 3Dの形: 壁の値(2000)ではなく、開口の値を使う
  const part = { id: "a", kind: "wall", ids: [], seg: [0, 0, 120, 0], thick: 150, openings: r.walls[0].openings, z0: 0, h: 4000, doorTop: 2000 };
  const door = buildScene([part], [], { scale: 100 }).quads.filter((q) => q.mat === "door");
  assert.equal(Math.max(...door.flatMap((q) => q.c.map((p) => p[1]))), 2.1);
});

test("建築図から足す壁: 外壁の外の手すり・両側が外の線・開口だけの壁・壁にはり付いた短い線は、足さない", () => {
  const base = plan(), keep = [W(120, 50, 180, 50), W(30, 0, 30, 25)]; // 外壁の続き・部屋の中の間仕切り
  const out = [W(0, 60, 120, 60), W(0, 90, 120, 90), W(90, 10, 90, 40, [{ a: 50, b: 2950, type: "open" }]), W(20, 47, 30, 47), W(5, -7, 25, -7, [{ a: 50, b: 1950, type: "door" }]), W(60, 25, 64, 25)];
  const added = [...keep, ...out];
  const got = dropOutside(base, [], added, 100, findRooms([...base, ...added], [], 100));
  assert.deepEqual(got, keep);
});

test("建具表の窓の形: 引違い・欄間のパネル・高さの内訳を読み、開口に写す", () => {
  const h = 200, texts = [T("■新設", -100, 9000), T("23a", 0, h, h), T("AW", 0, 0, h), T("2,050", 900, 300, h), T("1,860", 900, 50, h), T("欄間付引違い窓", 1400, 100, h), T("アルミ複合パネル", 2800, 100, h),
    T("AW-23a", 0, -5000, h), T("560", 150, -5200, h), T("100", 150, -5400, h), T("1,200", 150, -5600, h)];
  const s = readSchedule(texts, "after").get("AW-23a");
  assert.deepEqual([s.h, s.form, s.transom], [1860, "slide", { h: 560, bar: 100, kind: "panel" }]);
  const r = applyDoors(plan(), 100, [{ key: "AW-23a", type: "AW", x: 3000, y: 6800 }], new Map([["AW-23a", s]]), 1000);
  assert.equal(r.walls[1].openings[0].form, "slide");
});

test("3D: 引違い窓は、枠と、前後にずれた2枚の戸になる。欄間がパネルなら、ガラスは下だけ", () => {
  const o = { a: 1000, b: 3000, type: "window", sill: 1000, top: 2860, form: "slide", transom: { h: 560, bar: 100, kind: "panel" } };
  const s = buildScene([{ id: "a", kind: "wall", ids: [], seg: [0, 0, 60, 0], thick: 150, openings: [o], z0: 0, h: 4000 }], [], { scale: 100 });
  const glass = s.quads.filter((q) => q.mat === "glass"), z = glass.map((q) => q.c[0][2]);
  assert.equal(glass.length, 2);
  assert.ok(Math.abs(z[0] - z[1]) > 0.02);
  assert.ok(Math.max(...glass.flatMap((q) => q.c.map((p) => p[1]))) < 2.2);
  assert.ok(s.quads.some((q) => q.mat === "frame"));
});

// 姿図の線(実寸mm)。x0,y0: 枠の左下
const figLines = (x0, y0, segs) => segs.map(([a, b, c, d]) => ({ type: "LINE", layer: "A", color: 3, line_type: "CONTINUOUS", x1: (x0 + a) / 100, y1: (y0 + b) / 100, x2: (x0 + c) / 100, y2: (y0 + d) / 100 }));
const rect = (a, b, c, d) => [[a, b, c, b], [c, b, c, d], [c, d, a, d], [a, d, a, b]];
const slashes = (x, z) => [[x - 50, z - 50, x + 50, z + 50], [x - 40, z - 10, x + 10, z + 40], [x - 10, z - 40, x + 40, z + 10]]; // ガラスの印
const uneven = figLines(1000, -3500, [...rect(0, 0, 900, 2000), ...rect(900, 0, 1250, 2000), ...rect(400, 300, 500, 1850), ...slashes(450, 1000), [0, 1000, 900, 0], [900, 2000, 0, 1000], [900, 2000, 1250, 1000], [1250, 1000, 900, 0], [-1200, 0, 2600, 0]]);

test("姿図: 見出しの記号ごとに、扉の割り・丁番の側・ガラスの位置を読む", () => {
  assert.deepEqual(labelKeys("LD-4a、4b、4c"), ["LD-4a", "LD-4b", "LD-4c"]);
  assert.equal(labelKeys("LD-4a詳細"), null);
  const figs = readFigures(uneven, 100, [T("LD-4a、4b", 0, 0, 600)], new Map([["LD-4a", { w: 1250, h: 2000 }], ["LD-4b", { w: 1250, h: 2000 }]])), f = figs.get("LD-4b");
  assert.deepEqual(f.leaves.map((l) => [l.x0, l.x1, l.h]), [[0, 900, -1], [900, 1250, 1]]);
  assert.deepEqual(f.panes, [[400, 300, 500, 1850, "glass"]]);
  assert.equal(f.floor, 0);
});

test("姿図: ガラリの羽根と、床から上がった点検口の扉", () => {
  const slats = Array.from({ length: 14 }, (_, i) => [50, 145 + i * 95, 520, 145 + i * 95]);
  const e = figLines(1000, -3150, [...rect(0, 0, 570, 1500), ...rect(50, 50, 520, 1450), ...slats, [570, 1500, 0, 750], [0, 750, 570, 0], [-1200, -360, 1200, -360]]);
  const f = readFigures(e, 100, [T("SD-9F", 0, 0, 600)], new Map([["SD-9F", { w: 570, h: 1500 }]])).get("SD-9F");
  assert.deepEqual([f.floor, f.panes, f.leaves.length], [360, [[50, 50, 520, 1450, "louver"]], 1]);
});

test("建具表の1行から、材質・取手・形を読み、窓の納まりと巾木は、詳細図の文字から読む", () => {
  assert.deepEqual(readHardware(["鋼製軽量", "額付親子開き戸", "S", "P", "5", "TH", "レバ", "箱錠", "DC"]), { mat: "steel", handle: "lever", closer: true, hinges: true, form: "uneven" });
  assert.deepEqual(readHardware(["ステンレス製", "三方枠", "SS", "-"]), { mat: "sus", form: "frame" });
  const sash = readSash([T("アルミ形材額縁", 0, 0, 50), T("アルミ形材水切り", 0, 500, 50), T("125", 0, 1000, 50), T("70", 200, 1000, 50), T("150", 400, 1000, 50)]);
  assert.deepEqual(sash, { out: 125, depth: 70, in: 150 });
  assert.deepEqual(readTrim([T("VB H100【新設】", 0, 0), T("VB H75【撤去】", 0, 0), T("バルコニー床・巾木H200", 0, 0), T("ブラインドボックス スチール1.6 W150xH160,EP-G", 0, 0)]), { base: 100, blind: { w: 150, h: 160 } });
});

test("3Dの扉: 姿図の左右を、平面図の丁番の側に合わせ、ガラス・取手・丁番を付ける。点検口は床から上げる", () => {
  const fig = readFigures(uneven, 100, [T("LD-4a", 0, 0, 600)], new Map([["LD-4a", { w: 1250, h: 2000 }]])).get("LD-4a");
  const build = (leaves, more = {}) => buildScene([wall({ thick: 150, base: 100, openings: [{ a: 1000, b: 2250, type: "door", sill: 0, top: 2000, fig, hw: { mat: "steel", handle: "lever", closer: true }, leaves, ...more }] })], [], { scale: 100 });
  const glassX = (s) => s.quads.filter((q) => q.mat === "glass").flatMap((q) => q.c.map((p) => p[0]));
  // 大きい扉が左(丁番は左)の平面図と、右の平面図
  const l = build([{ u0: 0, u1: 0.72, h: -1, side: 1 }, { u0: 0.72, u1: 1, h: 1, side: 1 }]), r = build([{ u0: 0, u1: 0.28, h: -1, side: 1 }, { u0: 0.28, u1: 1, h: 1, side: 1 }]);
  assert.ok(Math.max(...glassX(l)) < 1.55 && Math.min(...glassX(r)) > 1.7, JSON.stringify([glassX(l), glassX(r)]));
  assert.ok(l.quads.some((q) => q.mat === "hard") && l.quads.some((q) => q.mat === "base") && l.fitLines.length > 0);
  assert.ok(l.quads.every((q) => q.c.flat().every(Number.isFinite)));
  // 巾木は、扉の所には付けない
  assert.ok(l.quads.filter((q) => q.mat === "base").every((q) => Math.max(...q.c.map((p) => p[0])) <= 1 + 1e-9 || Math.min(...q.c.map((p) => p[0])) >= 2.25 - 1e-9));
  const up = build(undefined, { sill: 360, top: 1860, fig: undefined });
  assert.ok(up.quads.some((q) => !q.mat && Math.max(...q.c.map((p) => p[1])) < 0.361 && Math.min(...q.c.map((p) => p[0])) >= 1 - 1e-9 && Math.max(...q.c.map((p) => p[0])) <= 2.25 + 1e-9));
});

test("3Dの窓: 外の側に水切り、室内側に額縁とブラインドボックス。透明にした壁の輪郭線は、分けて出す", () => {
  const o = { a: 1000, b: 3000, type: "window", sill: 1000, top: 2860, form: "slide", transom: { h: 560, bar: 100, kind: "panel" }, side: 1, sash: { out: 125, depth: 70, in: 150 }, blind: { w: 150, h: 150 } };
  const s = buildScene([wall({ seg: [0, 0, 60, 0], thick: 310, h: 4000, openings: [o], clear: true })], [], { scale: 100 });
  const trim = s.quads.filter((q) => q.mat === "trim").flatMap((q) => q.c.map((p) => -p[2])), frame = s.quads.filter((q) => q.mat === "frame").flatMap((q) => q.c.map((p) => -p[2])); // 平面図の Y(m)
  assert.ok(Math.min(...trim) < -0.3 && Math.max(...trim) < 0.05); // 室内側(-)だけ
  assert.ok(Math.abs(Math.max(...frame) - 0.175) < 1e-6); // 外壁の面から 20 出る
  assert.ok(s.lines.length === 0 && s.clearLines.length > 0 && s.quads.every((q) => q.clear));
});

test("平面図の扉の印から、丁番の側と開く側を読む", () => {
  const face = (fi, s, sign) => true, arcs = [{ cx: 1000, cy: 0, r: 900, p: [1900, 0], q: [1000, 900], ids: [1] }];
  const [d] = findDoors(arcs, { frames: [{ fi: 0, c: 1, n: 0, deg: 0 }], findLines: () => [{ i: 2, x1: 1000, y1: 0, x2: 1000, y2: 900, len: 900, a: 90 }], solid: () => 0, face });
  assert.deepEqual(d.leaves, [{ a: 1000, b: 1900, h: -1, side: 1 }]);
});

test("下がり天井: 凡例と同じ斜線の範囲を低くし、まわりの天井との段を付ける", () => {
  const E = (x1, y1, x2, y2) => ({ type: "LINE", layer: "C", color: 5, line_type: "CONTINUOUS", x1: x1 / 100, y1: y1 / 100, x2: x2 / 100, y2: y2 / 100 }), lines = [];
  for (let i = 0; i < 3; i++) lines.push(E(28500 + i * 400, 10000, 28700 + i * 400, 10200)); // 凡例
  for (let x = 300; x + 700 < 5800; x += 400) lines.push(E(x, 4200, x + 700, 4900)); // 窓ぎわの帯
  const texts = [T("CH=2200", 30000, 10000, 200), T("特記なき限りCH=2600", 30000, 9000, 200)];
  const hat = readHatched(lines, 100, texts, "after");
  assert.deepEqual([hat.boxes.length, hat.boxes[0].ch, hat.legend.size], [1, 2200, 1]);
  const rooms = findRooms(plan(), [], 100), box = [-9000, -9000, 21000, 14000];
  const c = planCeilings(rooms, [{ marks: [], base: 2600, dark: [], low: hat.boxes, box }], []), low = c.list.filter((l) => l.low);
  assert.deepEqual([low.length, c.low, low[0].ch, low[0].top], [1, 1, 2200, 2600]);
  assert.ok(low[0].steps.some((q) => Math.abs(q[1] - 4200) < 60 && q[2] - q[0] > 5000));
  const part = { id: "c", kind: "ceiling", ids: [], rects: low[0].rects.map(([a, b, x, y]) => [[a, b], [x, b], [x, y], [a, y]].map((p) => p.map((v) => v / 100))), steps: low[0].steps.map((q) => [[q[0] / 100, q[1] / 100], [q[2] / 100, q[3] / 100]]), low: true, top: 2600, z0: 2200, label: "下がり天井" };
  assert.ok(isValidPart(part));
  const s = buildScene([part], [], { scale: 100 });
  assert.ok(s.quads.some((q) => q.mat === "ceilingLow") && s.quads.some((q) => q.mat === "ceilingStep") && s.ceilLines.length >= 4);
  assert.match(describePart(part), /^下がり天井/);
});

test("図面の重ね合わせ: 柱の並びで、位置を正確にする。出入口の高さは、両側の天井まで", () => {
  const A = [[0, 0], [7000, 0], [14000, 0], [0, 6000], [7000, 6000]], B = A.map(([x, y]) => [x - 500, y + 200]);
  const at = refineByColumns(A, B, { dx: 900, dy: -500 });
  assert.deepEqual([Math.round(at.dx), Math.round(at.dy)], [500, -200]);
  const w = openToCeiling([W(60, 0, 60, 50, [{ a: 1000, b: 2000, type: "open" }])], 100, [{ ch: 2700, rects: [[0, 0, 5900, 5000]] }, { ch: 2500, rects: [[6100, 0, 12000, 5000]] }]);
  assert.equal(w[0].openings[0].top, 2500);
});

test("天井の部品: 保存でき、形になり、まわりの壁と一緒に動く", () => {
  const ceil = { id: "c", kind: "ceiling", ids: [], rects: [[[0, 0], [60, 0], [60, 50], [0, 50]]], z0: 2600, auto: true };
  assert.ok(isValidPart(ceil));
  assert.ok(!isValidPart({ ...ceil, rects: [] }));
  const q = buildScene([ceil], [], { scale: 100 }).quads;
  assert.deepEqual([q.length, q[0].mat, q[0].c[1]], [1, "ceiling", [6, 2.6, -0]]);
  assert.deepEqual(movePart(ceil, { cx: 0, cy: 0, dx: 10, dy: 5, theta: 0, s: 1 }).rects[0][1], [70, 5]);
  const wall = { id: "w", kind: "wall", ids: [], seg: [0, 0, 60, 0], thick: 150, openings: [], z0: 0, h: 4000, auto: true };
  const lines = [0.75, -0.75].map((y) => ({ type: "LINE", x1: 0, y1: y, x2: 60, y2: y }));
  assert.deepEqual(followers([wall, ceil], lines, 100), ["w", "c"]);
});

test("図面の文字: 同じ所に重ねて書いた文字は、1つにする", () => {
  const e = { type: "TEXT", x: 1, y: 2, height: 3, content: "ＡＷ", layer: "a" };
  assert.deepEqual(textsOf([e, { ...e }, null], 100), [{ s: "AW", x: 100, y: 200, h: 300 }]);
});

test("玄関の大きなガラス: 何枚かに分かれた開口に、1つの記号の高さを使う", () => {
  const glass = [W(0, 0, 60, 0, [{ a: 0, b: 2000, type: "glass" }, { a: 2000, b: 4000, type: "glass" }, { a: 4000, b: 6000, type: "glass" }])];
  const r = applyDoors(glass, 100, [{ key: "SSH-1", type: "SSH", x: 3000, y: 1200 }], new Map([["SSH-1", { w: 6060, h: 2700 }]]), 1000);
  assert.deepEqual([r.matched, ...r.walls[0].openings.map((o) => o.top)], [3, 2700, 2700, 2700]);
});
