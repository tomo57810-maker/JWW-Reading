import { test } from "node:test";
import assert from "node:assert/strict";
import { constrainLine, cornerOf, offsetBoth, offsetEntity, splitEntity, trimToEntity, trimToPoint } from "../js/line-tools.js";
import { EditStore } from "../js/edits.js";
import { ObjectTool } from "../js/object-tool.js";
import { ToolController } from "../js/tools.js";
import { LineCommands } from "../js/line-commands.js";
import { AnnotationStore } from "../js/annotations.js";

const L = (x1, y1, x2, y2) => ({ type: "LINE", layer: "A", x1, y1, x2, y2 });
const P = (x, y) => ({ x, y });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);
const xy = (e) => [e.x1, e.y1, e.x2, e.y2].map((v) => Math.round(v * 1e6) / 1e6 + 0);

test("複線: 指した側に、間隔どおり離れる。円は半径だけ変わり、内側に引けないときは null", () => {
  assert.deepEqual(xy(offsetEntity(L(0, 0, 10, 0), 3, P(5, 8))), [0, 3, 10, 3]);
  assert.deepEqual(xy(offsetEntity(L(10, 0, 0, 0), 3, P(5, -1))), [10, -3, 0, -3]); // 線の向きによらない
  const c = { type: "CIRCLE", center_x: 0, center_y: 0, radius: 5 };
  assert.equal(offsetEntity(c, 2, P(20, 0)).radius, 7);
  assert.equal(offsetEntity(c, 2, P(1, 0)).radius, 3);
  assert.equal(offsetEntity(c, 6, P(1, 0)), null);
  assert.deepEqual(offsetBoth(L(0, 0, 10, 0), 2).map(xy), [[0, 2, 10, 2], [0, -2, 10, -2]]);
  assert.equal(offsetEntity(L(1, 1, 1, 1), 2, P(0, 0)), null);
});

test("コーナー: 離れた線は伸び、行き過ぎた線は、指示した側が残る", () => {
  let [a, b] = cornerOf(L(0, 0, 8, 0), P(2, 0), L(10, 2, 10, 9), P(10, 6));
  assert.deepEqual([xy(a), xy(b)], [[0, 0, 10, 0], [10, 0, 10, 9]]);
  [a, b] = cornerOf(L(0, 0, 20, 0), P(15, 0), L(10, -5, 10, 9), P(10, -3)); // 交差している: 右側と下側を残す
  assert.deepEqual([xy(a), xy(b)], [[10, 0, 20, 0], [10, -5, 10, 0]]);
  assert.equal(cornerOf(L(0, 0, 8, 0), P(2, 0), L(0, 3, 8, 3), P(2, 3)), null); // 平行
  [a, b] = cornerOf(L(0, 0, 4, 0), P(2, 0), L(9, 0, 6, 0), P(7, 0)); // 同じ直線の上: 1本になる
  assert.deepEqual([xy(a), b], [[0, 0, 9, 0], null]);
});

test("伸縮: 指示した側が残る。基準線まで・円弧も", () => {
  assert.deepEqual(xy(trimToPoint(L(0, 0, 10, 0), P(1, 0), P(6, 5))), [0, 0, 6, 0]);
  assert.deepEqual(xy(trimToPoint(L(0, 0, 10, 0), P(9, 0), P(6, 5))), [6, 0, 10, 0]);
  assert.deepEqual(xy(trimToPoint(L(0, 0, 10, 0), P(1, 0), P(15, 0))), [0, 0, 15, 0]); // 伸ばす
  assert.deepEqual(xy(trimToPoint(L(0, 0, 10, 0), P(9, 0), P(-3, 0))), [-3, 0, 10, 0]);
  assert.deepEqual(xy(trimToEntity(L(0, 0, 10, 0), P(1, 0), L(20, 5, 20, 9))), [0, 0, 20, 0]);
  assert.equal(trimToEntity(L(0, 0, 10, 0), P(1, 0), L(0, 5, 9, 5)), null);
  const arc = { type: "ARC", center_x: 0, center_y: 0, radius: 10, start_angle: 0, end_angle: 180 };
  const r = trimToPoint(arc, P(10, 1), P(0, 10));
  near(r.start_angle, 0);
  near(r.end_angle, 90);
  near(trimToPoint(arc, P(10, 1), P(-1, -10)).end_angle, 264.28940686250036); // 弧の外: 近い端が伸びる
});

test("切断・水平垂直・傾き・寸法", () => {
  const [a, b] = splitEntity(L(0, 0, 10, 0), P(4, 1));
  assert.deepEqual([xy(a), xy(b)], [[0, 0, 4, 0], [4, 0, 10, 0]]);
  assert.equal(splitEntity(L(0, 0, 10, 0), P(-4, 1)), null);
  const c = (p, o) => { const q = constrainLine(P(0, 0), p, o); return [Math.round(q.x * 1e6) / 1e6 + 0, Math.round(q.y * 1e6) / 1e6 + 0]; };
  assert.deepEqual(c(P(9, 2), { ortho: true }), [9, 0]);
  assert.deepEqual(c(P(-1, -7), { ortho: true }), [0, -7]);
  assert.deepEqual(c(P(9, 2), { ortho: true, length: 5 }), [5, 0]);
  assert.deepEqual(c(P(4, 6), { angle: 45 }), [5, 5]);
  assert.deepEqual(c(P(-4, -6), { angle: 45 }), [-5, -5]);
  assert.deepEqual(c(P(3, 4), { length: 10 }), [6, 8]);
  assert.deepEqual(c(P(3, 4), {}), [3, 4]);
});

function setup({ locked = false } = {}) {
  const viewer = { view: { s: 10, tx: 0, ty: 0 }, hiddenLayers: new Set(), entities: null, tool: null, setFloating() {}, setFloatTransform(xf, keep) { this.xf = xf; this.keep = keep; }, setFloatingEntities() {}, setEntities(e) { this.entities = e; }, redraw() {} };
  const edits = new EditStore([L(0, 0, 8, 0), L(10, 2, 10, 9), { type: "TEXT", layer: "A", x: 3, y: 4, end_x: 5, end_y: 4, height: 1, content: "あ" }]);
  const objectTool = new ObjectTool({ viewer, edits, getSnap: () => null });
  objectTool.locked = locked;
  const notices = [];
  let tc = null;
  const lines = new LineCommands({ viewer, objectTool, getScale: () => 100, snapPoint: (p) => tc.snapPoint(p), getStyle: () => ({ layer: "W", color: 3 }), getDistance: () => 200, onNotice: (m) => notices.push(m) });
  tc = new ToolController({ viewer, store: new AnnotationStore(), objectTool, lineCommands: lines, getScale: () => 100, getSnap: () => null, askText: async () => "" });
  const click = async (x, y, flags = { free: true }) => { const p = { sx: x * 10, sy: -y * 10, world: { x, y }, ...flags }; tc.down(p); await tc.up(p); };
  return { viewer, edits, objectTool, lines, tc, click, notices };
}

test("コマンド: コーナー・切断・複線を、クリックだけで行える。1回の「戻る」で元に戻り、保存して読み直せる", async () => {
  const { edits, tc, lines, click } = setup();
  tc.setMode("corner");
  await click(2, 0);
  await click(10, 6);
  assert.deepEqual([xy(edits.entities[0]), xy(edits.entities[1])], [[0, 0, 10, 0], [10, 0, 10, 9]]);
  await click(5, 0, { read: true }); // 右クリック=切断
  assert.deepEqual([xy(edits.entities[0]), xy(edits.entities[3])], [[0, 0, 5, 0], [5, 0, 10, 0]]);
  tc.setMode("offset");
  await click(2, 0);
  await click(2, 3); // 間隔200mm(1/100で2mm)
  assert.deepEqual([xy(edits.entities[4]), edits.entities[4].layer, edits.entities[4].color], [[0, 2, 5, 2], "W", 3]);
  lines.repeatOffset();
  assert.deepEqual(xy(edits.entities[5]), [0, 4, 5, 4]);
  const copy = new EditStore(edits.base);
  assert.equal(copy.load(JSON.parse(JSON.stringify(edits.toJSON()))).ok, true);
  assert.deepEqual(copy.entities, edits.entities);
  for (let i = 0; i < 4; i++) edits.undo();
  assert.deepEqual(edits.entities, edits.base);
  assert.equal(copy.load({ baseCount: 3, ops: [{ type: "set", ids: [0], entities: [], added: [], newIds: [] }] }).count, 0); // 壊れた記録は読み飛ばす
});

test("固定中: もとの図面の線は、コーナー・伸縮で変わらない。複線は引ける", async () => {
  const { edits, tc, click, notices } = setup({ locked: true });
  tc.setMode("trim");
  await click(2, 0);
  await click(6, 0);
  assert.equal(edits.ops.length, 0);
  assert.match(notices.at(-1) ?? notices[0], /線がありません|固定中/);
  assert.match(notices[0], /固定中/);
  tc.setMode("offset");
  await click(2, 0);
  await click(2, 3);
  assert.equal(edits.ops.length, 1);
});

test("範囲: 何もない所のクリック2回で囲む。左は文字を除き、右は文字を含む", async () => {
  const { objectTool, tc, click } = setup();
  tc.setMode("select");
  await click(-3, -3);
  assert.ok(objectTool.rubber);
  await click(12, 12);
  assert.deepEqual(objectTool.selection, [0, 1]);
  await click(-3, -3);
  await click(12, 12, { read: true });
  assert.deepEqual(objectTool.selection, [0, 1, 2]);
  await click(-3, -3);
  assert.equal(objectTool.stepBack(), true); // 始点を取り消す
  assert.equal(objectTool.rubber, null);
});

test("複写: 選ぶ → 選択確定 → 基点 → 続けて何か所にも置く。戻るは、最後の1つから", async () => {
  const { objectTool, tc, click, edits, viewer } = setup();
  tc.setMode("select");
  objectTool.beginPlace("copy");
  await click(2, 0);
  assert.equal(objectTool.baseMove, null); // 選んだだけでは、始まらない
  objectTool.confirmPlan();
  await click(0, 0);
  tc.hover({ sx: 0, sy: 0, world: { x: 0, y: 5 } });
  assert.deepEqual([viewer.xf.dx, viewer.xf.dy, viewer.keep], [0, 5, true]); // 元の図形も残して、予告する
  await click(0, 5);
  await click(0, 7);
  assert.deepEqual([xy(edits.entities[3]), xy(edits.entities[4])], [[0, 5, 8, 5], [0, 7, 8, 7]]);
  assert.equal(objectTool.stepBack(), false); // 続きは、直前の編集の取り消し
  objectTool.undo();
  assert.equal(edits.ops.length, 1);
  assert.equal(objectTool.baseMove.stage, "dest");
});
