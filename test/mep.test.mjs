// 設備図(配管・ダクト・機器・器具)の読み取りと、3Dの形の試験。
import { test } from "node:test";
import assert from "node:assert/strict";
import { recognizePipes } from "../js/pipe-recognize.js";
import { recognizeEquip } from "../js/mep-equip.js";
import { equipClass, readEquipTable, readLegend, readTexts, symbolReader } from "../js/mep-symbols.js";
import { buildMep, mergeMep } from "../js/mep-build.js";
import { chooseMep, mepKindOf } from "../js/mep-set.js";
import { floorsOf } from "../js/building-set.js";
import { buildEquip, EQUIP_TYPES, placeEquip } from "../js/equip3d.js";
import { buildScene, describePart, isValidPart } from "../js/parts3d.js";
import { followers, movePart } from "../js/parts-follow.js";

// 縮尺1/100: 用紙1mm=実寸100mm
const L = (x1, y1, x2, y2, layer = "0", color = 7) => ({ type: "LINE", layer, color, line_type: "CONTINUOUS", x1, y1, x2, y2 });
const T = (s, x, y, h = 2.5) => ({ type: "TEXT", layer: "文字", color: 7, content: s, x, y, end_x: x + s.length * h * 0.8, end_y: y, height: h, rotation: 0 });
const box = (x0, y0, x1, y1, layer) => [L(x0, y0, x1, y0, layer), L(x1, y0, x1, y1, layer), L(x1, y1, x0, y1, layer), L(x0, y1, x0, y0, layer)];
const LEGEND = [T("凡 例", 300, 60), T("R", 300, 50), T("冷媒管", 320, 50), T("D", 300, 40), T("ドレン管", 320, 40), T("SA", 300, 30), T("給気ダクト", 320, 30), T("FL", 300, 20), T("床の高さ", 320, 20)];
/** 文字の所で切れた管。y の高さに、x0 から x1 まで */
const pipe = (s, x0, x1, y, color) => { const m = (x0 + x1) / 2; return [L(x0, y, m - 2.5, y, "配管図", color), L(m + 2.5, y, x1, y, "配管図", color), T(s, m - 1, y - 1.25)]; };

test("凡例: 記号と名称から系統を決める。略号や注意書きは、管にしない", () => {
  const { map } = readLegend(readTexts(LEGEND, 100));
  assert.deepEqual([...map].map(([k, v]) => [k, v.key]), [["R", "ref"], ["D", "drain"], ["SA", "duct.SA"]]);
  assert.equal(symbolReader([new Map()])("EA").key, "duct.EA"); // 凡例がなくても、よく使う記号は分かる
  assert.equal(symbolReader([new Map()])("Q"), null);
});

test("配管: レイヤ名が同じでも、線の途中の文字で、冷媒・ドレン・ダクトを分ける。色は系統ごと", () => {
  const e = [...LEGEND, ...pipe("R", 0, 100, 0, 3), ...pipe("D", 0, 100, 20, 4), ...pipe("SA", 0, 100, 40, 5)];
  const { nets } = recognizePipes(e, { scale: 100, names: new Map([["配管図", "作図"]]) });
  assert.deepEqual(nets.map((n) => n.system.key).sort(), ["drain", "duct.SA", "ref"]);
  assert.ok(nets.every((n) => n.len > 9000));
  const { pipes } = buildMep({ nets, equips: [] }, { scale: 100, zOf: (s) => s.z });
  assert.equal(new Set(pipes.map((p) => p.color)).size, 3);
  assert.ok(pipes.find((p) => p.sys === "duct.SA").duct);
  assert.ok(pipes.map((p) => ({ ...p, id: "a" })).every(isValidPart));
});

test("階を結ぶ、60度の引出線は、管にしない", () => {
  const frame = box(-20, -20, 200, 200, "図枠"), up = (x, n) => L(x, 0, x + n / 2, (n * Math.sqrt(3)) / 2, "給水管", 150);
  const { nets } = recognizePipes([...frame, L(0, 0, 100, 0, "給水管", 150), up(100, 60)], { scale: 100 });
  assert.equal(nets.length, 1);
  assert.ok(Math.abs(nets[0].len - 10000) < 10);
});

test("機器表: 記号ごとに、種類・形式・能力を読む", () => {
  const t = readEquipTable(readTexts([T("ACP-101", 0, 100), T("空冷ヒートポンプパッケージエアコン", 25, 100), T("天井埋込カセット形(4方向)", 120, 100), T("冷房 7.1 kW", 120, 95), T("HEU-1", 0, 60), T("全熱交換器", 25, 60)], 1));
  assert.deepEqual([t.get("ACP-101").cls, t.get("ACP-101").way, t.get("ACP-101").kw, t.get("HEU-1").cls], ["ac", 4, 7.1, "heu"]);
  assert.equal(equipClass("流し台(電気温水器用)"), "sink");
});

test("図記号: 天井カセット・洋風大便器・流し台を見分け、向きと大きさを決める", () => {
  const cassette = [...box(0, 0, 9.5, 9.5), ...box(2, 2, 7.5, 7.5), ...box(2, 0.4, 7.5, 1.3), ...box(2, 8.2, 7.5, 9.1), ...box(0.4, 2, 1.3, 7.5), ...box(8.2, 2, 9.1, 7.5)];
  // 便器: 後ろ(上)がまっすぐで、前(下)が丸い
  const arc = (cx, cy, rx, ry, a0, a1, n = 24) => Array.from({ length: n }, (_, i) => { const p = (k) => { const a = ((a0 + ((a1 - a0) * k) / n) * Math.PI) / 180; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; }, [x1, y1] = p(i), [x2, y2] = p(i + 1); return L(x1, y1, x2, y2); });
  const toilet = [L(50, 20, 54, 20), L(50, 20, 50, 16), L(54, 20, 54, 16), ...arc(52, 16, 2, 2.5, 180, 360)];
  const walls = [{ x1: 40, y1: 20.75, x2: 70, y2: 20.75, thick: 150, openings: [] }, { x1: 40, y1: 0, x2: 40, y2: 20.75, thick: 150, openings: [] }, { x1: 70, y1: 0, x2: 70, y2: 20.75, thick: 150, openings: [] }];
  const far = [{ x1: -10, y1: -10, x2: 90, y2: -10, thick: 150, openings: [] }, { x1: -10, y1: 40, x2: 90, y2: 40, thick: 150, openings: [] }, { x1: -10, y1: -10, x2: -10, y2: 40, thick: 150, openings: [] }];
  const got = recognizeEquip([...cassette, ...toilet], { scale: 100, walls: [...walls, ...far] });
  assert.deepEqual(got.map((e) => e.type).sort(), ["ac4", "toilet"]);
  const wc = got.find((e) => e.type === "toilet");
  assert.deepEqual([Math.abs(wc.rot), Math.round(wc.w), Math.round(wc.d / 10) * 10], [180, 400, 650]); // 前は、図面の下向き
});

test("つなぎ: 冷媒は2本になり、室外機のつなぎ口まで下りる", () => {
  const ref = { key: "ref", name: "冷媒", z: 2850, color: 30 }, net = { system: ref, color: 7, nodes: [[0, 0], [50, 0]], edges: [[0, 1, 12.7]], risers: [], len: 5000, known: true, liq: { 12.7: 6.35 } };
  const unit = { type: "outdoor", x: 5500, y: 0, rot: 0, w: 800, d: 300 };
  const { pipes: [p], equips: [o] } = buildMep({ nets: [net], equips: [unit] }, { scale: 100, zOf: (s) => s.z });
  assert.ok(p.edges.length > 1 && Math.min(...p.dz) < -2000);
  assert.ok(o.z0 > 0 && o.h === 610 && isValidPart({ ...o, id: "a" }));
  const scene = buildScene([{ ...p, id: "a" }], [], { scale: 100 }), radii = new Set(scene.tubes.map((t) => Math.round(t.r * 1000)));
  assert.ok(radii.has(26) && radii.has(13)); // 保温こみのガス管と液管
  assert.match(describePart(o), /室外機/);
});

test("天井の高さ: 室内機・制気口は、その場所の天井に合わせる", () => {
  const { equips } = buildMep({ nets: [], equips: [{ type: "ac4", x: 0, y: 0, rot: 0, w: 950, d: 950 }, { type: "grille", x: 9000, y: 0, rot: 0, w: 400, d: 400 }] }, { scale: 100, zOf: () => 0, ceilingAt: (x) => (x < 5000 ? 2500 : null), usual: 2800 });
  assert.deepEqual(equips.map((e) => e.z0), [2500, 2800]);
});

test("何枚もの図面を合わせる: 同じ管・同じ器具は1つにし、記号は、あとの図面から補う", () => {
  const sys = { key: "water", name: "給水" }, net = (x) => ({ system: sys, nodes: [[0, 0], [x, 0]], edges: [[0, 1, 20]], risers: [] }), ac = { type: "ac4", x: 100, y: 100, w: 950, d: 950, rot: 0 };
  const m = mergeMep([{ nets: [net(50)], equips: [ac] }, { nets: [net(50), { ...net(50), nodes: [[0, 30], [50, 30]] }], equips: [{ ...ac, x: 400, key: "ACP-1", info: { kw: 5 } }, { ...ac, type: "sink", x: 100 }] }], 100);
  assert.equal(m.nets.length, 2);
  assert.deepEqual(m.nets.map((n) => Boolean(n.sheet)), [false, true]);
  assert.deepEqual(m.equips.map((e) => [e.type, e.key]), [["ac4", "ACP-1"], ["sink", undefined]]);
});

test("使う設備図を選ぶ: 同じ階・改修後の平面図と、機器表・凡例", () => {
  const names = ["M08_(改修後)_(空調換気)機器表(1).jww", "M20_(改修後)_(換気)1~2階平面図.jww", "M21_(改修後)_(換気)3~4階平面図.jww", "M23_(改修後)_(換気)7~R階平面図.jww", "M35_(改修後)_(衛生)凡例､系統図.jww", "M46_(改修後)_(ｶﾞｽ)1~2階平面図.jww", "M24_(改修後)_(計装)1~2階平面図.jww", "M58_(改修前)_(換気)1~2階平面図.jww", "A-31_1・2階平面詳細図.jww"];
  const use = chooseMep(names.map((name) => ({ name })), { floors: new Set([1, 2]), phase: "after" }, "M13.jww");
  assert.deepEqual(use.map((u) => [u.kind, u.file.name.slice(0, 3)]), [["table", "M08"], ["legend", "M35"], ["plan", "M20"], ["plan", "M46"]]);
  assert.deepEqual([...floorsOf("7~R階平面図")].sort((a, b) => a - b), [7, 99]);
  assert.equal(mepKindOf("A-31_1・2階平面詳細図.jww"), null);
});

test("機器・器具の形: どの種類も、値が欠けていても、くずれずに作れる", () => {
  for (const type of EQUIP_TYPES) for (const more of [{ z0: 100 }, placeEquip({ type, w: 600, d: 500 })]) {
    const out = buildScene([{ id: "a", kind: "equip", ids: [], type, at: [1, 2], rot: 90, w: 600, d: 500, ...more }], [], { scale: 100 });
    const v = [...out.quads.flatMap((q) => q.c), ...out.tubes.flatMap((t) => [...t.pts, [t.r]])].flat();
    assert.ok(v.length > 60 && v.every(Number.isFinite), type);
  }
  assert.equal(typeof buildEquip, "function");
});

test("図形を動かすと、その記号から起こした機器も、一緒に動く", () => {
  const p = { id: "a", kind: "equip", ids: [], type: "ac4", at: [5, 5], rot: 0, w: 1000, d: 1000, z0: 2700, auto: true };
  assert.deepEqual(followers([p], box(0, 0, 10, 10), 100), ["a"]);
  assert.deepEqual(followers([p], box(50, 0, 60, 10), 100), []);
  const q = movePart(p, { cx: 0, cy: 0, dx: 3, dy: 0, theta: Math.PI / 2, s: 1 });
  assert.deepEqual([q.at, q.rot], [[-2, 5], 90]);
});
