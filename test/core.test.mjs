import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { aciToCss } from "../js/aci.js";
import { boundsOf, dashFor, buildModel, explainNotDrawing, layerLabel } from "../js/drawing.js";

test("ACI: 基本色と、白/黒の背景反転", () => {
  assert.equal(aciToCss(1, false), "rgb(255,0,0)");
  assert.equal(aciToCss(4, false), "rgb(0,255,255)");
  assert.equal(aciToCss(7, false), "#000000");
  assert.equal(aciToCss(7, true), "#ffffff");
  assert.equal(aciToCss(10, false), "rgb(255,0,0)");
  assert.equal(aciToCss(32, false), "rgb(165,82,0)");
  assert.equal(aciToCss(undefined, false), "#000000");
});

test("線種: 破線は配列、未知の線種は実線(null)", () => {
  assert.deepEqual(dashFor("JWW_DASHED1"), [2, 1]);
  assert.equal(dashFor("CONTINUOUS"), null);
  assert.equal(dashFor("SXF_USER_20"), null);
});

test("範囲: 線・円・文字を含めて計算する", () => {
  const b = boundsOf([
    { type: "LINE", x1: 0, y1: 0, x2: 10, y2: 5 },
    { type: "CIRCLE", center_x: 20, center_y: 20, radius: 3 },
    { type: "TEXT", x: -4, y: 1 },
  ]);
  assert.deepEqual(b, { x0: -4, y0: 0, x1: 23, y1: 23 });
  assert.equal(boundsOf([]), null);
});

// 16グループ×16レイヤの表(ezjwwと同じ並び: グループ番号×16+レイヤ番号)を作る
function fakeLayers(namesByIndex) {
  return Array.from({ length: 256 }, (_, i) => ({ name: namesByIndex[i] ?? `ﾚｲﾔ${i}` }));
}
function fakeHeader(groupNames, layerNames = {}, states = {}) {
  return {
    layer_groups: Array.from({ length: 16 }, (_, g) => ({
      name: groupNames[g] ?? `${g}グル-プ`,
      state: states[`g${g}`] ?? 2,
      layers: Array.from({ length: 16 }, (_, l) => ({ name: layerNames[g * 16 + l] ?? `ﾚｲﾔ${l}`, state: states[g * 16 + l] ?? 2 })),
    })),
  };
}

test("レイヤ番号の表記は、Jw_cadと同じ16進(0〜9、A〜F)", () => {
  assert.equal(layerLabel(0, 0), "0-0");
  assert.equal(layerLabel(10, 3), "A-3");
  assert.equal(layerLabel(15, 15), "F-F");
});

test("モデル: 図形のレイヤを、グループ→レイヤの順に整理して数える", () => {
  const dxfLayers = fakeLayers({ 160: "給水_A-0", 161: "給湯" });
  const header = fakeHeader({ 10: "給排水衛生設備" }, { 160: "給水", 161: "給湯" });
  const m = buildModel(
    {
      layers: dxfLayers,
      entities: [
        { type: "LINE", layer: "給水_A-0", x1: 0, y1: 0, x2: 1, y2: 1 },
        { type: "LINE", layer: "給水_A-0", x1: 0, y1: 0, x2: 1, y2: 1 },
        { type: "TEXT", layer: "給湯", x: 0, y: 0 },
      ],
    },
    header
  );
  assert.equal(m.groups.length, 16);
  const g = m.groups[10];
  assert.equal(g.name, "給排水衛生設備");
  assert.equal(g.layers[0].name, "給水");
  assert.equal(g.layers[0].label, "A-0");
  assert.equal(g.layers[0].count, 2);
  assert.equal(g.layers[1].count, 1);
  assert.equal(m.layerCount, 2);
  assert.equal(m.writeGroup, null);
  assert.equal(m.typeCounts.get("TEXT"), 1);
});

test("モデル: Jw_cadで非表示(状態0)のグループ・レイヤは、最初から隠す", () => {
  const dxfLayers = fakeLayers({ 0: "A", 1: "B", 16: "C" });
  const header = fakeHeader({}, {}, { 1: 0, g1: 0 });
  const entity = (layer) => ({ type: "POINT", layer, x: 0, y: 0 });
  const m = buildModel({ layers: dxfLayers, entities: [entity("A"), entity("B"), entity("C")] }, header);
  assert.equal(m.initiallyHidden.has("A"), false);
  assert.equal(m.initiallyHidden.has("B"), true); // レイヤの状態が0
  assert.equal(m.initiallyHidden.has("C"), true); // グループの状態が0
});

test("モデル: 表にないレイヤ名の図形や、ヘッダがない場合も、見えなくならない", () => {
  const m = buildModel({ layers: [], entities: [{ type: "POINT", layer: "謎", x: 0, y: 0 }] }, null);
  assert.equal(m.groups.length, 1);
  assert.equal(m.groups[0].layers[0].name, "謎");
  assert.equal(m.groups[0].layers[0].count, 1);
});

test("wasm(ブラウザ用に変換したezjww)がNodeでも初期化でき、JWWを判定できる", async () => {
  const wasm = readFileSync(new URL("../vendor/ezjww_wasm_bg.wasm", import.meta.url));
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => wasm });
  const { init, isJwwFile, readDrawing } = await import("../vendor/ezjww.mjs");
  await init();
  assert.equal(isJwwFile(new TextEncoder().encode("not a jww file")), false);
  assert.throws(() => readDrawing(new TextEncoder().encode("not a jww file")));
});

test("共有されたのがリンク(URL)なら、そのことを案内する", () => {
  const url = new TextEncoder().encode("https://1drv.ms/u/s!abc");
  assert.match(explainNotDrawing(url), /リンク/);
  assert.equal(explainNotDrawing(new TextEncoder().encode("JwwData.")), null);
});

import { makeTextEntities, textWidth } from "../js/text.js";
import { lineTypeLabel } from "../js/drawing.js";

test("文字の幅: 全角は高さ×幅率、半角はその半分(実ファイルの「※B」「改修後」と同じ計算)", () => {
  assert.ok(Math.abs(textWidth("※B", 3, 0.9) - 4.05) < 1e-9);
  assert.ok(Math.abs(textWidth("改修後", 4.5, 1.28) - 17.28) < 1e-9);
  const [t] = makeTextEntities("VP20", { x: 10, y: 5 }, { layer: "L", color: 3, height: 3, width_factor: 0.9, style: "STANDARD" }, 90);
  assert.equal(t.type, "TEXT");
  assert.ok(Math.abs(t.end_x - 10) < 1e-9 && Math.abs(t.end_y - (5 + 4 * 1.35)) < 1e-9); // 90度なら、上向きに伸びる
});

test("線種の呼び名", () => {
  assert.equal(lineTypeLabel("JWW_DASHED1"), "点線1");
  assert.equal(lineTypeLabel("SXF_USER_21"), "ユーザー線種21");
  assert.equal(lineTypeLabel("CONTINUOUS"), "実線");
});

import { buildDxf, dxfText } from "../js/dxf-export.js";

const BASE_DXF = [
  "  0", "SECTION", "  2", "HEADER", "  9", "$ACADVER", "  1", "AC1015", "  0", "ENDSEC",
  "  0", "SECTION", "  2", "TABLES",
  "  0", "TABLE", "  2", "LTYPE", "  0", "LTYPE", "  5", "6", "  2", "CONTINUOUS", "  0", "LTYPE", "  5", "7", "  2", "JWW_DASHED1", "  0", "ENDTAB",
  "  0", "TABLE", "  2", "LAYER", "  0", "LAYER", "  5", "15", "  2", "0", "  0", "LAYER", "  5", "16", "  2", "\\U+7D66\\U+6C34", "  0", "ENDTAB",
  "  0", "TABLE", "  2", "STYLE", "  0", "STYLE", "  5", "20", "  2", "STANDARD", "  0", "ENDTAB",
  "  0", "ENDSEC",
  "  0", "SECTION", "  2", "ENTITIES", "  0", "LINE", "  5", "99", "  8", "0", "  0", "ENDSEC",
  "  0", "SECTION", "  2", "OBJECTS", "  0", "DICTIONARY", "  5", "A4E7", "  0", "ENDSEC", "  0", "EOF", "",
].join("\n");

test("DXF: 文字は\\U+XXXXに直す。ASCIIはそのまま", () => {
  assert.equal(dxfText("VP20 給水"), "VP20 \\U+7D66\\U+6C34");
});

test("DXF書き出し: 図形の部分だけを編集後の図形に差し替え、表(レイヤ・線種)は残す。消した図形は書かない", () => {
  const ents = [
    { type: "LINE", layer: "給水", color: 3, line_type: "JWW_DASHED1", x1: 0, y1: 0, x2: 10, y2: 5 },
    null, // 消した図形
    { type: "CIRCLE", layer: "未登録のレイヤ", color: 1, line_type: "未登録の線種", center_x: 1, center_y: 2, radius: 3 },
    { type: "TEXT", layer: "0", color: 7, line_type: "CONTINUOUS", x: 5, y: 6, height: 3, width_factor: 0.9, rotation: 90, content: "給水管", style: "STANDARD" },
    { type: "ARC", layer: "0", color: 7, line_type: "CONTINUOUS", center_x: 0, center_y: 0, radius: 2, start_angle: 0, end_angle: 90 },
    { type: "SOLID", layer: "0", color: 7, line_type: "CONTINUOUS", x1: 0, y1: 0, x2: 1, y2: 0, x3: 0, y3: 1, x4: 0, y4: 1 },
    { type: "TEXT", layer: "0", content: "", height: 3 }, // 空の文字は書かない(数には入れない)
    { type: "INSERT", layer: "0" }, // 扱えない種類
  ];
  const { text, count, skipped } = buildDxf(BASE_DXF, ents);
  assert.equal(count, 5);
  assert.equal(skipped, 1);
  assert.ok(text.includes("JWW_DASHED1") && text.includes("\\U+7D66\\U+6C34")); // 表は残る
  assert.ok(text.includes("  0\nOBJECTS\n") || text.includes("  2\nOBJECTS\n")); // 図形の後ろも残る
  assert.ok(!text.includes("  5\n99\n")); // 原本の図形(ダミー)は差し替わっている
  const body = text.slice(text.indexOf("  2\nENTITIES\n"), text.indexOf("  2\nOBJECTS\n"));
  assert.ok(body.includes("  8\n\\U+7D66\\U+6C34\n 62\n3\n  6\nJWW_DASHED1")); // 線のレイヤ・色・線種
  assert.ok(body.includes("  8\n0\n 62\n1\n  6\nCONTINUOUS")); // 未登録のレイヤ・線種は、"0"・実線に
  assert.ok(body.includes("  1\n\\U+7D66\\U+6C34\\U+7BA1")); // 文字
  assert.ok(body.includes(" 50\n90.000000000")); // 回転
  const handles = [...body.matchAll(/\n {2}5\n([0-9A-F]+)\n/g)].map((m) => m[1]);
  assert.equal(new Set(handles).size, handles.length); // ハンドルは重複しない
  assert.ok(handles.every((h) => parseInt(h, 16) > 0x20)); // 表のハンドルと重ならない
});

test("DXF書き出し: 原本のDXFに図形の部分がなければ、わかりやすい例外", () => {
  assert.throws(() => buildDxf("  0\nEOF\n", []), /図形の部分/);
});

import { buildScene, PartStore, describePart } from "../js/parts3d.js";

const near = (a, b) => Math.abs(a - b) < 1e-9;

test("3D: 壁は、線を高さぶん押し出した面になる(縮尺1/100: 用紙10mm=実寸1m)", () => {
  const ents = [{ type: "LINE", x1: 0, y1: 0, x2: 10, y2: 0 }, null];
  const sc = buildScene([{ id: "a", kind: "wall", ids: [0, 1], z0: 0, h: 2700 }], ents, { scale: 100 });
  assert.equal(sc.quads.length, 1);
  const [p0, p1, p2] = sc.quads[0].c;
  assert.ok(near(p1[0] - p0[0], 1)); // 横: 1m
  assert.ok(near(p2[1] - p1[1], 2.7)); // 高さ: 2.7m
});

test("3D: 壁に厚みを指定すると、箱(6面)になり、厚みは実寸", () => {
  const ents = [{ type: "LINE", x1: 0, y1: 0, x2: 10, y2: 0 }];
  const sc = buildScene([{ id: "a", kind: "wall", ids: [0], z0: 100, h: 1000, thick: 200 }], ents, { scale: 100 });
  assert.equal(sc.quads.length, 6);
  const zs = sc.quads.flatMap((q) => q.c.map((p) => p[2]));
  assert.ok(near(Math.max(...zs) - Math.min(...zs), 0.2)); // 厚み200mm
  const ys = sc.quads.flatMap((q) => q.c.map((p) => p[1]));
  assert.ok(near(Math.min(...ys), 0.1) && near(Math.max(...ys), 1.1));
});

test("3D: 配管は、線を円筒に(中心の高さ・外径)、円は立上り管に。つなぎ目に球", () => {
  const ents = [
    { type: "LINE", x1: 0, y1: 0, x2: 10, y2: 0 },
    { type: "LINE", x1: 10, y1: 0, x2: 10, y2: 10 },
    { type: "CIRCLE", center_x: 10, center_y: 10, radius: 1 },
  ];
  const sc = buildScene([{ id: "p", kind: "pipe", ids: [0, 1, 2], z0: 2500, dia: 50, h: 800 }], ents, { scale: 100 });
  assert.equal(sc.cyls.length, 3);
  assert.ok(near(sc.cyls[0].r, 0.025));
  assert.ok(near(sc.cyls[0].a[1], 2.5));
  const riser = sc.cyls[2];
  assert.ok(near(riser.b[1] - riser.a[1], 0.8));
  assert.ok(near(sc.cyls[1].b[2], -1)); // 平面図のY(上向き)が、3DのZ(手前向き)の逆になる
  assert.equal(sc.spheres.length, 4); // (0,0)(10,0)(10,10)と、立上りの上端(下端は(10,10)と同じ位置なので、1つにまとまる)
});

test("3D: 円弧は折れ線に分け、壁の円は円柱になる", () => {
  const ents = [{ type: "ARC", center_x: 0, center_y: 0, radius: 10, start_angle: 0, end_angle: 90 }, { type: "CIRCLE", center_x: 0, center_y: 0, radius: 2 }];
  const sc = buildScene([{ id: "w", kind: "wall", ids: [0, 1], z0: 0, h: 3000 }], ents, { scale: 100 });
  assert.equal(sc.quads.length, 9);
  assert.equal(sc.cyls.length, 1);
  assert.ok(near(sc.cyls[0].r, 0.2));
});

test("3D: 部品の保存・読み込み(図形の数が違えば読まない)と、取り消し", () => {
  const s = new PartStore();
  const added = [];
  s.onAdd = (p) => added.push(p.id);
  const p = s.add({ kind: "wall", ids: [3, 4], z0: 0, h: 2700, label: "外壁" });
  assert.equal(added.length, 1);
  const saved = JSON.parse(JSON.stringify(s.toJSON(100)));
  const t = new PartStore();
  assert.deepEqual(t.load(saved, 99), { ok: false, reason: "図形の数が一致しません" });
  assert.equal(t.list.length, 0);
  assert.equal(t.load(saved, 100).count, 1);
  assert.equal(t.list[0].id, p.id);
  assert.equal(t.load({ baseCount: 100, items: [{ id: "x", kind: "bad", ids: [], z0: 0 }] }, 100).count, 0); // 不正な部品は捨てる
  assert.ok(s.undo());
  assert.equal(s.list.length, 0);
  assert.match(describePart({ kind: "pipe", ids: [1], z0: 2500, dia: 50, label: "給水" }), /給水.*2500.*50/);
});

test("3D: なぞった壁は、折れ線の各辺が箱になる(中心・左・右の位置、角のすき間を埋める延長)", () => {
  // 縮尺1/100、用紙の10mm=実寸1m。厚み200mm=用紙2mm、半分=1mm
  const wall = { id: "w", kind: "wall", ids: [], path: [[0, 0], [10, 0], [10, 10]], closed: false, z0: 0, h: 2700, thick: 200, align: "center" };
  const sc = buildScene([wall], [], { scale: 100 });
  assert.equal(sc.quads.length, 12); // 2辺 × 6面
  const xs = sc.quads.flatMap((q) => q.c.map((p) => p[0]));
  const zs = sc.quads.flatMap((q) => q.c.map((p) => p[2]));
  assert.ok(near(Math.min(...xs), 0)); // 始点の端は延ばさない
  assert.ok(near(Math.max(...xs), 1.1)); // 角では、厚みの半分(0.1m)だけ外側へ出て、すき間を埋める
  assert.ok(near(Math.max(...zs), 0.1)); // 1辺目の手前側(平面図の下側)に、厚みの半分
  assert.ok(near(Math.min(...zs), -1)); // 2辺目の終点(平面図のY=10 → Z=-1)
  const left = buildScene([{ ...wall, align: "left", path: [[0, 0], [10, 0]] }], [], { scale: 100 });
  const lz = left.quads.flatMap((q) => q.c.map((p) => p[2]));
  assert.ok(near(Math.min(...lz), -0.2) && near(Math.max(...lz), 0)); // 進行方向の左(平面図の上側=Zのマイナス側)へ、厚み全部
  const closed = buildScene([{ ...wall, closed: true, path: [[0, 0], [10, 0], [10, 10], [0, 10]] }], [], { scale: 100 });
  assert.equal(closed.quads.length, 24); // 4辺 × 6面
  assert.equal(buildScene([{ ...wall, thick: 0, path: [[0, 0], [10, 0]] }], [], { scale: 100 }).quads.length, 1); // 厚み0は面
});

test("3D: なぞった壁の保存・読み込み。図形に結びつかないので、図形の数が同じなら読み込める", () => {
  const s = new PartStore();
  s.add({ kind: "wall", ids: [], path: [[0, 0], [10, 0]], closed: false, z0: 0, h: 2700, thick: 150, align: "center" });
  const t = new PartStore();
  assert.equal(t.load(JSON.parse(JSON.stringify(s.toJSON(7))), 7).count, 1);
  assert.equal(t.load({ baseCount: 7, items: [{ id: "x", kind: "wall", ids: [], path: [[0, 0]], z0: 0 }] }, 7).count, 0); // 1点だけの壁は不正
  assert.match(describePart(t.list[0] ?? s.list[0]), /なぞって作成\(2点\)/);
});

import { detectWalls } from "../js/wall-detect.js";

// 縮尺1/100: 用紙1mm=実寸100mm。壁厚200mm=用紙2mm、長さ5m=用紙50mm
const L = (x1, y1, x2, y2, layer = "壁") => ({ type: "LINE", layer, x1, y1, x2, y2 });

test("壁の自動検出: 厚み200mmの平行な2本の長い線を、壁として選ぶ", () => {
  const ents = [L(0, 0, 50, 0), L(0, 2, 50, 2), L(0, 20, 5, 20) /* 短い */, L(0, 30, 50, 30) /* 相手のいない線 */];
  const r = detectWalls(ents, { scale: 100 });
  assert.deepEqual(r.ids, [0, 1]);
  assert.equal(r.pairs, 1);
});

test("壁の自動検出: 厚みが合わない(配管の2本線50mm・家具の600mm)、重ならない、平行でない線は選ばない", () => {
  assert.deepEqual(detectWalls([L(0, 0, 50, 0), L(0, 0.5, 50, 0.5)], { scale: 100 }).ids, []); // 50mm
  assert.deepEqual(detectWalls([L(0, 0, 50, 0), L(0, 6, 50, 6)], { scale: 100 }).ids, []); // 600mm
  assert.deepEqual(detectWalls([L(0, 0, 50, 0), L(60, 2, 110, 2)], { scale: 100 }).ids, []); // 重ならない
  assert.deepEqual(detectWalls([L(0, 0, 50, 0), L(0, 2, 50, 12)], { scale: 100, orthoOnly: false }).ids, []); // 平行でない
});

test("壁の自動検出: ハッチング(平行な線が何本も並ぶ)、ハッチ・通り芯のレイヤ、非表示のレイヤ、範囲外は選ばない", () => {
  const hatch = Array.from({ length: 30 }, (_, k) => L(0, k, 50, k)); // ピッチ100mmで30本
  const picked = detectWalls(hatch, { scale: 100 }).ids;
  assert.ok(picked.length <= 6 && picked.every((i) => i < 3 || i > 26)); // 真ん中の線は選ばない(端の数本だけ、壁と区別できない)
  assert.deepEqual(detectWalls([L(0, 0, 50, 0, "HATCHING"), L(0, 2, 50, 2, "HATCHING")], { scale: 100 }).ids, []);
  assert.deepEqual(detectWalls([L(0, 0, 50, 0, "通芯"), L(0, 2, 50, 2, "通芯")], { scale: 100 }).ids, []);
  const two = [L(0, 0, 50, 0), L(0, 2, 50, 2)];
  assert.deepEqual(detectWalls(two, { scale: 100, isVisible: () => false }).ids, []);
  assert.deepEqual(detectWalls(two, { scale: 100, bounds: { x0: 200, y0: 200, x1: 300, y1: 300 } }).ids, []);
  assert.deepEqual(detectWalls(two, { scale: 100, bounds: { x0: -10, y0: -10, x1: 10, y1: 10 } }).ids, [0, 1]);
});

test("壁の自動検出: 斜めの壁や、芯をはさんで3本(厚み150mmずつ)の線も扱う。消した図形は無視", () => {
  const d = Math.SQRT1_2 * 2; // 用紙2mmを、45度の向きの法線方向にずらす
  const diag = [L(0, 0, 50, 50), L(-d, d, 50 - d, 50 + d)];
  assert.deepEqual(detectWalls(diag, { scale: 100 }).ids, []); // 既定は、水平・垂直の線だけ
  assert.deepEqual(detectWalls(diag, { scale: 100, orthoOnly: false }).ids, [0, 1]);
  const triple = [L(0, 0, 50, 0), L(0, 1.5, 50, 1.5), L(0, 3, 50, 3), null];
  assert.deepEqual(detectWalls(triple, { scale: 100 }).ids, [0, 1, 2]);
});

test("JWWの塗り(周回の順の4頂点)は、DXFの順(1,2,4,3)に直して、蝶ネクタイにならない。DXFはそのまま", async () => {
  const { buildModel } = await import("../js/drawing.js");
  const solid = { type: "SOLID", layer: "0", color: 1, line_type: "CONTINUOUS", x1: 0, y1: 0, x2: 10, y2: 0, x3: 10, y3: 5, x4: 0, y4: 5 };
  const jww = buildModel({ entities: [solid], layers: [] }, { layer_groups: [] }).entities[0];
  assert.deepEqual([jww.x3, jww.y3, jww.x4, jww.y4], [0, 5, 10, 5]);
  const dxf = buildModel({ entities: [solid], layers: [] }, null).entities[0];
  assert.deepEqual([dxf.x3, dxf.y3, dxf.x4, dxf.y4], [10, 5, 0, 5]);
});
