// 設備図の一式(空調・換気・衛生・消火・ガスの平面図、機器表・器具表、凡例)から、配管・ダクト・機器・器具をまとめて読み取る。
//   使う図面は、名前(種類・階・改修前/後)で決める。凡例は、その図面 → 同じ分野の図面 → ほかの図面 → よく使う記号、の順に見る。
import { alignByRooms, describeNow, floorsOf, phaseOf, refineByColumns, textsOf } from "./building-set.js";
import { ductEnds, recognizeEquip } from "./mep-equip.js";
import { fieldOf, readEquipTable, readLegend, readRefSizes, readTexts, symbolReader } from "./mep-symbols.js";
import { recognizePipes } from "./pipe-recognize.js";
import { alignWalls } from "./wall-merge.js";
import { findColumns, recognizeWalls } from "./wall-recognize.js";

const half = (s) => String(s ?? "").normalize("NFKC");

/** 設備図の種類: table=機器表・器具表、legend=凡例、plan=平面図。設備図でなければ null。 */
export function mepKindOf(name) {
  const s = half(name);
  if (/機器表|器具表|機器リスト|器具リスト/.test(s)) return "table";
  if (/凡例/.test(s)) return "legend";
  if (!/空調|換気|衛生|給水|給湯|排水|消火|ガス|ダクト|配管|冷媒|空気調和|給排水/.test(s)) return null;
  if (/計装|制御|系統|リスト|詳細|断面|外構|冷蔵|監視|桝|仕様|電気|照明/.test(s)) return null;
  return /平面|階/.test(s) ? "plan" : null;
}

/** 渡された図面のうち、いまの図面(階・改修前/後)に関係する設備図を選ぶ。読む順(表 → 凡例 → 平面図)に並べる。 */
export function chooseMep(files, now, self = "") {
  const use = [];
  for (const file of files) {
    const kind = files.length === 1 ? mepKindOf(file.name) ?? "plan" : mepKindOf(file.name);
    if (!kind || (file.name === self && kind === "plan")) continue;
    if (files.length > 1) {
      const phase = phaseOf(file.name), floors = floorsOf(file.name.replace(/^.*?_/, (m) => (/階/.test(m) ? m : "")));
      if (phase && now.phase && phase !== now.phase) continue;
      if (kind === "plan" && floors.size && now.floors.size && ![...floors].some((f) => now.floors.has(f))) continue;
    }
    use.push({ file, kind });
  }
  const order = ["table", "legend", "plan"];
  return use.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

export const namesOf = (model) => {
  const m = new Map();
  for (const g of model.groups ?? []) for (const l of g.layers) if (l.key !== null) m.set(l.key, l.name || l.key);
  return m;
};

/** 1枚の図面から、凡例・機器表・冷媒管の太さを読む。 */
export function readMepText(name, texts) {
  return { name, field: fieldOf(name) || fieldOf(texts.filter((t) => /図$|図[((]/.test(t.s) && t.s.length < 40).map((t) => t.s).join(" ")), legend: readLegend(texts).map, table: readEquipTable(texts), refs: readRefSizes(texts) };
}

/** 凡例を、使う順に並べる。own: この図面の凡例。 */
export function legendsFor(own, books) {
  const same = books.filter((b) => b.legend.size && b.field && b.field === own.field), rest = books.filter((b) => b.legend.size && !same.includes(b));
  return [own.legend, ...same.map((b) => b.legend), ...rest.map((b) => b.legend)];
}

/**
 * 1枚の平面図から、配管・ダクトと、機器・器具を読む。walls: この図面の座標の壁(用紙mm)。
 * books: いっしょに読んだ図面の凡例・機器表(readMepText の結果)
 */
export function readMepPlan({ entities, scale, isVisible = () => true, names = new Map(), title = "", walls, books = [] }) {
  const own = readMepText(title, readTexts(entities, scale, isVisible));
  const refs = new Map(), table = new Map();
  for (const b of [...books, own]) for (const [k, v] of b.refs) refs.set(k, v);
  // 同じ記号が、いくつかの表にあるときは、先に出てきたもの。この図面の表があれば、それを優先する
  for (const b of [own, ...books]) for (const [k, v] of b.table) if (!table.has(k)) table.set(k, v);
  const { nets, sized } = recognizePipes(entities, { scale, isVisible, names, reader: symbolReader(legendsFor(own, books)), refSizes: refs });
  const m = 3000, xs = walls.flatMap((w) => [w.x1, w.x2]), ys = walls.flatMap((w) => [w.y1, w.y2]);
  // 建物の範囲(壁を囲む四角に、3mの余裕)の外は、凡例・要領図
  const box = walls.length >= 8 ? { x0: Math.min(...xs) * scale - m, x1: Math.max(...xs) * scale + m, y0: Math.min(...ys) * scale - m, y1: Math.max(...ys) * scale + m } : null;
  const inBox = (n) => !box || n.nodes.some(([x, y]) => x * scale > box.x0 && x * scale < box.x1 && y * scale > box.y0 && y * scale < box.y1);
  const good = nets.filter(inBox), equips = recognizeEquip(entities, { scale, isVisible, names, nets: good, walls, table, bounds: box });
  fixUnnamed(good, equips, scale);
  equips.push(...ductEnds(good, walls, equips, scale));
  return { nets: good, equips, sized, own };
}

/** 文字のない網: 室外機に届いていれば、冷媒にする(ドレンは、室外機につながない)。 */
function fixUnnamed(nets, equips, scale) {
  const ref = nets.find((n) => n.system.key === "ref")?.system, out = equips.filter((e) => e.type === "outdoor");
  if (!ref || !out.length) return;
  for (const n of nets) {
    if (n.system.key !== "drain" || !n.guess) continue;
    const deg = new Map();
    for (const e of n.edges) for (const i of [e[0], e[1]]) deg.set(i, (deg.get(i) ?? 0) + 1);
    const hits = n.nodes.some(([x, y], i) => deg.get(i) === 1 && out.some((e) => Math.abs(x * scale - e.x) < e.w / 2 + 60 && Math.abs(y * scale - e.y) < e.d / 2 + 60));
    if (hits) Object.assign(n, { system: ref, liq: {}, edges: n.edges.map(([a, b]) => [a, b, 12.7]), risers: n.risers.map(([a]) => [a, 12.7]) });
  }
}

const move = (at, k) => ({
  net: (n, s0) => ({ ...n, nodes: n.nodes.map(([x, y]) => [Math.round(((x * s0 + at.dx) / k) * 1000) / 1000, Math.round(((y * s0 + at.dy) / k) * 1000) / 1000]) }),
  equip: (e) => ({ ...e, x: e.x + at.dx, y: e.y + at.dy }),
});

/** このずれで、柱のほとんどが重なるなら、図面の全体が、1つのずれで合う。 */
function columnsMatch(A, B, at) {
  if (Math.min(A.length, B.length) < 6) return null;
  const hit = B.filter(([x, y]) => A.some(([p, q]) => Math.abs(x + at.dx - p) < 60 && Math.abs(y + at.dy - q) < 60)).length;
  return hit >= Math.min(A.length, B.length) * 0.75 ? [{ dx: at.dx, dy: at.dy }] : null;
}

/**
 * ほかの設備図の平面図を読み、いまの図面の位置(scale の用紙mm)に合わせる。
 * base: いまの図面の壁(recognizeWalls)、baseTexts: いまの図面の文字(実寸mm)
 * 戻り値: { nets, equips, at } か、位置が合わなければ { lost: true }
 */
export function readMepSheet(name, model, { base, scale, baseTexts, books }) {
  const s0 = model.writeScale || 100, isVisible = (e) => !model.initiallyHidden?.has(e.layer), E = model.entities, texts = textsOf(E, s0, isVisible), names = namesOf(model);
  const mid = (cols, k) => cols.map((c) => [0, 1].map((i) => (c.poly.reduce((n, p) => n + p[i], 0) / c.poly.length) * k));
  const cols = findColumns(E, { scale: s0, isVisible }), A = mid(base.columns, scale), B = mid(cols, 1); // findColumns は、実寸mm
  // 柱の並びは、ほかの階でも同じことがある。部屋番号が、ひとつも同じでなければ、別の階
  const rooms = (l) => new Set(l.filter((t) => /^\d{3,4}(-\d{1,2})?$/.test(t.s)).map((t) => t.s)), R0 = rooms(baseTexts), R1 = rooms(texts);
  if (R0.size >= 6 && R1.size >= 6 && [...R1].filter((s) => R0.has(s)).length < Math.min(R0.size, R1.size) * 0.2) return { name, lost: true, nets: [], equips: [] };
  // 同じ下図を使った図面どうしは、紙の上の位置が同じ。柱の並びで確かめる
  let list = columnsMatch(A, B, { dx: 0, dy: 0 }), walls = null;
  if (!list) {
    list = alignByRooms(baseTexts, texts).map((r) => refineByColumns(A, B, r));
    for (const at of list) {
      const one = columnsMatch(A, B, at);
      if (one) {
        list = one;
        break;
      }
    }
  }
  if (!list.length) {
    // 部屋番号のない図面: 柱と壁の並びで合わせる
    walls = recognizeWalls(E, { scale: s0, isVisible, names });
    const at = alignWalls(base, scale, walls, s0);
    if (!at || at.match < 0.6) return { name, lost: true, nets: [], equips: [] };
    list = [at];
  }
  // どの階も同じずれなら、1つにする(同じ下図を使った図面)
  const same = list.every((a) => Math.hypot(a.dx - list[0].dx, a.dy - list[0].dy) < 60);
  const back = (at) => base.walls.map((w) => ({ ...w, x1: (w.x1 * scale - at.dx) / s0, y1: (w.y1 * scale - at.dy) / s0, x2: (w.x2 * scale - at.dx) / s0, y2: (w.y2 * scale - at.dy) / s0 }));
  const own = same ? back(list[0]) : (walls ?? recognizeWalls(E, { scale: s0, isVisible, names })).walls;
  const got = readMepPlan({ entities: E, scale: s0, isVisible, names, title: name, walls: own, books });
  const out = { name, nets: [], equips: [], at: list };
  for (const at of same ? [list[0]] : list) {
    const m = move(at, scale), pad = 7000, b = at.box, hit = (x, y) => same || !b || (x > b[0] - pad && x < b[2] + pad && y > b[1] - pad && y < b[3] + pad);
    for (const n of got.nets) {
      const q = m.net(n, s0), [x, y] = q.nodes[0];
      if (hit(x * scale, y * scale)) out.nets.push(q);
    }
    for (const e of got.equips.map(m.equip)) if (hit(e.x, e.y)) out.equips.push(e);
  }
  return out;
}
export { describeNow };
