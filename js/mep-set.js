// 設備図の一式(空調・換気・衛生・消火・ガスの平面図、機器表・器具表、凡例、計装図、電気図、プロット図)から、配管・ダクト・機器・器具・リモコン・コンセントなどをまとめて読み取る。
//   図面の種類ごとに、読む物を分ける(電気図やプロット図から、配管を作らない)。
//   使う図面は、名前(種類・階・改修前/後)で決める。凡例は、その図面 → 同じ分野の図面 → ほかの図面 → よく使う記号、の順に見る。
import { describeNow, floorsOf, phaseOf, refineByColumns, textsOf } from "./building-set.js";
import { recognizeElec } from "./elec-equip.js";
import { ductEnds, Field, recognizeEquip } from "./mep-equip.js";
import { fieldOf, readEquipTable, readLegend, readRefSizes, readTexts, symbolReader } from "./mep-symbols.js";
import { applyLevels } from "./pipe-level.js";
import { recognizePipes } from "./pipe-recognize.js";
import { alignWalls } from "./wall-merge.js";
import { findColumns, recognizeWalls } from "./wall-recognize.js";

const half = (s) => String(s ?? "").normalize("NFKC");

const ELEC = /電気|電灯|照明|コンセント|弱電|情報|LAN|電話|TEL|テレビ|拡声|放送|火災報知|自火報|幹線|動力|受変電|インターホン|防犯|入退室|監視カメラ|誘導灯/i;
const MECH = /空調|換気|衛生|給水|給湯|排水|消火|ガス|ダクト|配管|冷媒|空気調和/;
/**
 * 図面の種類。図面に描いてある物だけを読むため、種類ごとに、読む物を分ける。
 *   table=機器表・器具表、legend=凡例、plan=空調・換気・衛生・消火・ガスの平面図(配管・ダクト・機器)、
 *   ctrl=計装・制御の平面図(リモコンだけ)、elec=電気の平面図(コンセント・照明など)、plot=プロット図・物品の配置図(機器・電気・実験台。配管は読まない)。
 * どれでもなければ null。
 */
export function mepKindOf(name) {
  const s = half(name), elec = ELEC.test(s) && !/電気温水器/.test(s), flat = /平面|階/.test(s);
  if (/機器表|器具表|機器リスト|器具リスト/.test(s)) return elec ? null : "table";
  if (/凡例/.test(s) && !/平面/.test(s)) return elec || /プロット|計装|制御|建具/.test(s) || !MECH.test(s) && !/設備|記号/.test(s) && !/^[^一-龠]*凡例/.test(s) ? null : "legend";
  if (/プロット/.test(s)) return "plot";
  if (/系統|リスト|詳細|断面|外構|冷蔵|桝|仕様|姿図|配線図|特記|点数表|項目表/.test(s)) return null;
  if (elec) return flat ? "elec" : null;
  if (/計装|制御|監視/.test(s)) return flat ? "ctrl" : null;
  if (MECH.test(s)) return flat ? "plan" : null;
  return /物品|什器|家具|備品|実験台/.test(s) && !/表/.test(s) ? "plot" : null;
}
/** 平面図の種類か(凡例・表ではない)。 */
export const isSheetKind = (kind) => Boolean(kind) && kind !== "table" && kind !== "legend";

/** 名前では分からない図面の種類を、図面の題名・レイヤ名から決める。分からなければ "unknown"。 */
export function sniffKind(texts, names, entities) {
  const titles = texts.filter((t) => /図/.test(t.s) && t.s.length < 45).sort((p, q) => q.h - p.h);
  for (const t of titles) {
    const k = mepKindOf(t.s);
    if (isSheetKind(k)) return k;
  }
  const n = { plot: 0, elec: 0, ctrl: 0 };
  let all = 0;
  for (const e of entities) if (e && e.type === "LINE") {
    const s = names.get(e.layer) ?? "";
    all += 1;
    if (/機器(詳細|簡略)図形|プロット/.test(s)) n.plot += 1;
    else if (/コンセント|電灯|弱電|感知器|火災報知|スイッチ|拡声/.test(s)) n.elec += 1;
    else if (/計装|リモコン|自動制御/.test(s)) n.ctrl += 1;
  }
  const [k, v] = Object.entries(n).sort((p, q) => q[1] - p[1])[0];
  return v > 40 && v > all * 0.01 ? k : "unknown";
}

/** 渡された図面のうち、いまの図面(階・改修前/後)に関係する設備図を選ぶ。読む順(表 → 凡例 → 平面図)に並べる。 */
export function chooseMep(files, now, self = "") {
  let use = [];
  for (const file of files) {
    const kind = files.length === 1 ? mepKindOf(file.name) ?? "unknown" : mepKindOf(file.name);
    if (!kind || (file.name === self && isSheetKind(kind))) continue;
    const phase = phaseOf(file.name);
    if (files.length > 1) {
      const floors = floorsOf(file.name.replace(/^.*?_/, (m) => (/階/.test(m) ? m : "")));
      if (phase && now.phase && phase !== now.phase) continue;
      if (isSheetKind(kind) && floors.size && now.floors.size && ![...floors].some((f) => now.floors.has(f))) continue;
    }
    use.push({ file, kind, phase });
  }
  // いまの図面に改修前/後が書いてなく、両方の図面が渡されたとき: なくなる物(改修前)は、使わない
  if (!now.phase && use.some((u) => u.phase === "after")) use = use.filter((u) => u.phase !== "before");
  const order = ["table", "legend", "plan", "unknown", "plot", "ctrl", "elec"];
  return use.map(({ file, kind }) => ({ file, kind })).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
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
 * books: いっしょに読んだ図面の凡例・機器表(readMepText の結果)。kind: 図面の種類(省略すると、題名・中身から決める)。columns: 柱(用紙mm)
 * 戻り値: { name, kind, nets, equips, sized, own }
 */
export function readMepPlan({ entities, scale, isVisible = () => true, names = new Map(), title = "", walls, columns = [], books = [], kind = null }) {
  const texts = readTexts(entities, scale, isVisible), own = readMepText(title, texts);
  let k = isSheetKind(kind) && kind !== "unknown" ? kind : mepKindOf(title);
  if (!isSheetKind(k)) k = sniffKind(texts, names, entities);
  const refs = new Map(), table = new Map();
  for (const b of [...books, own]) for (const [k, v] of b.refs) refs.set(k, v);
  // 同じ記号が、いくつかの表にあるときは、先に出てきたもの。この図面の表があれば、それを優先する
  for (const b of [own, ...books]) for (const [k, v] of b.table) if (!table.has(k)) table.set(k, v);
  const m = 3000, xs = walls.flatMap((w) => [w.x1, w.x2]), ys = walls.flatMap((w) => [w.y1, w.y2]);
  // 建物の範囲(壁を囲む四角に、3mの余裕)の外は、凡例・要領図
  const box = walls.length >= 8 ? { x0: Math.min(...xs) * scale - m, x1: Math.max(...xs) * scale + m, y0: Math.min(...ys) * scale - m, y1: Math.max(...ys) * scale + m } : null;
  const field = new Field(entities, scale, isVisible), small = (o) => recognizeElec(entities, { scale, isVisible, walls, columns, bounds: box, field, ...o });
  if (k === "elec" || k === "ctrl") return { name: title, kind: k, nets: [], equips: small(k === "ctrl" ? { only: "remote" } : { lamps: /電灯|照明/.test(half(title)) || texts.some((t) => /(電灯|照明).*平面図/.test(t.s)) }), sized: 0, own };
  if (k === "plot") {
    const up = /天井/.test(title), low = /床|壁/.test(title), plot = up && !low ? "ceiling" : low && !up ? "floor" : "both";
    const equips = recognizeEquip(entities, { scale, isVisible, names, walls, table, bounds: box, field, plot });
    return { name: title, kind: k, nets: [], equips: [...equips, ...small({ plot: true, lamps: plot !== "floor" })], sized: 0, own };
  }
  // 凡例のない文字を、配管の記号として読むのは、設備の図面だけ
  const mech = k === "plan" || texts.some((t) => /冷媒|ドレン|配管|ダクト/.test(t.s)) || [...names.values()].some((s) => /冷媒|配管|ダクト/.test(s));
  const { nets, sized } = recognizePipes(entities, { scale, isVisible, names, reader: symbolReader(legendsFor(own, books), mech), refSizes: refs });
  const inBox = (n) => !box || n.nodes.some(([x, y]) => x * scale > box.x0 && x * scale < box.x1 && y * scale > box.y0 && y * scale < box.y1);
  const good = sure(nets.filter(inBox)), equips = recognizeEquip(entities, { scale, isVisible, names, nets: good, walls, table, bounds: box, field });
  fixUnnamed(good, equips, scale);
  equips.push(...ductEnds(good, walls, equips, scale));
  const wires = entities.filter((e) => e?.type === "LINE" && isVisible(e)).map((e) => ({ x1: e.x1 * scale, y1: e.y1 * scale, x2: e.x2 * scale, y2: e.y2 * scale }));
  return { name: title, kind: k, nets: applyLevels(good, texts, wires, scale), equips, sized, own };
}

/** 文字の付いていない、短い切れ端だけの系統は、配管ではない(省略の印・引出線など)。 */
function sure(nets) {
  const len = new Map();
  for (const n of nets) len.set(n.system.key, (len.get(n.system.key) ?? 0) + (n.guess ? n.len : Infinity));
  return nets.filter((n) => len.get(n.system.key) > 2500);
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

/** 図面に書いてある縮尺が、実際とちがうことがある(書込グループだけ別の縮尺など)。部屋番号どうしの遠さの比で確かめて、直す。texts: 用紙mm */
export function scaleByRooms(baseTexts, texts, scale) {
  const rooms = (l) => { const m = new Map(); for (const t of l) if (/^\d{3,4}(-\d{1,2})?$/.test(t.s)) m.set(t.s, [...(m.get(t.s) ?? []), t]); return m; };
  const A = rooms(baseTexts), B = rooms(texts), keys = [...B.keys()].filter((k) => A.has(k) && A.get(k).length <= 3 && B.get(k).length <= 3).slice(0, 40), votes = [];
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) for (const a of A.get(keys[i])) for (const b of A.get(keys[j])) for (const p of B.get(keys[i])) for (const q of B.get(keys[j])) {
    const d = Math.hypot(p.x - q.x, p.y - q.y), D = Math.hypot(a.x - b.x, a.y - b.y);
    if (d > 5 && D > 8000) votes.push(D / d);
  }
  if (keys.length < 5 || votes.length < 10) return scale;
  votes.sort((p, q) => p - q);
  let best = { n: 0, v: scale }, i = 0;
  for (let j = 0; j < votes.length; j++) {
    while (votes[j] > votes[i] * 1.03) i += 1;
    if (j - i + 1 > best.n) best = { n: j - i + 1, v: votes[(i + j) >> 1] };
  }
  const ok = votes.filter((v) => Math.abs(v / scale - 1) < 0.03).length;
  if (ok >= best.n * 0.7 || Math.abs(best.v / scale - 1) < 0.03 || best.n < 8) return scale;
  // きりのよい縮尺
  return [1, 2, 5, 10, 20, 25, 30, 50, 60, 75, 100, 120, 150, 200, 250, 300, 400, 500, 600].find((v) => Math.abs(v / best.v - 1) < 0.03) ?? best.v;
}

/** このずれで、柱のほとんどが重なるなら、図面の全体が、1つのずれで合う。 */
function columnsMatch(A, B, at) {
  if (Math.min(A.length, B.length) < 6) return null;
  const hit = B.filter(([x, y]) => A.some(([p, q]) => Math.abs(x + at.dx - p) < 60 && Math.abs(y + at.dy - q) < 60)).length;
  return hit >= Math.min(A.length, B.length) * 0.75 ? [{ dx: at.dx, dy: at.dy }] : null;
}

/** 部屋番号。「101」「実験室1 101」「101実験室1」のどれでも読む。named: 部屋の名前もいっしょに書いてある(寸法の数字ではない)。 */
function roomsOf(texts) {
  const out = [];
  for (const t of texts) {
    if (/^\d{3,4}(-\d{1,2})?$/.test(t.s)) out.push({ s: t.s, x: t.x, y: t.y, named: false });
    else if (t.s.length < 24 && /[室庫所場]|ホール|廊下|ラボ/.test(t.s)) {
      const m = t.s.match(/(\d{3}(?:-\d{1,2})?)$/) ?? t.s.match(/^(\d{3}(?:-\d{1,2})?)\s?[^\d\s-]/);
      if (m) out.push({ s: m[1], x: t.x, y: t.y, named: true });
    }
  }
  return out;
}
const boxOfPts = (l) => [Math.min(...l.map((p) => p[0])), Math.min(...l.map((p) => p[1])), Math.max(...l.map((p) => p[0])), Math.max(...l.map((p) => p[1]))];
const inBox4 = (b, x, y, pad = 0) => x > b[0] - pad && x < b[2] + pad && y > b[1] - pad && y < b[3] + pad;

/**
 * ほかの図面の、どの部分が、いまの図面のどこにあたるか。部屋番号の並びで見つけ、柱の並びで正確にする。
 * 1枚の中に、同じ階が何回も描いてあることがある(詳細図と全体図、写しなど)ので、全部見つける。
 * A・B: 柱の中心、R0・R1: 部屋番号(どれも実寸mm)。戻り値: [{ dx, dy, box: いまの図面での範囲 }]
 */
function placesOf(A, B, R0, R1) {
  const out = [];
  let left = R1;
  while (out.length < 8 && left.length) {
    const votes = new Map(), cell = 1500, by = new Map();
    for (const q of left) by.set(q.s, [...(by.get(q.s) ?? []), q]);
    for (const p of R0) for (const q of by.get(p.s) ?? []) for (const i of [0, 1]) for (const j of [0, 1]) {
      const dx = p.x - q.x, dy = p.y - q.y, k = `${Math.floor(dx / cell + i / 2)},${Math.floor(dy / cell + j / 2)},${i}${j}`;
      if (!votes.has(k)) votes.set(k, []);
      votes.get(k).push({ p, q, dx, dy });
    }
    const score = (l) => [...new Set(l.map((v) => v.p.s))].reduce((n, s) => n + (l.some((v) => v.p.s === s && v.q.named) ? 2 : 1), 0);
    const best = [...votes.values()].map((l) => ({ l, n: score(l) })).sort((p, q) => q.n - p.n)[0];
    if (!best || best.n < 4) break;
    const med = (l) => l.sort((p, q) => p - q)[l.length >> 1], from = { dx: med(best.l.map((v) => v.dx)), dy: med(best.l.map((v) => v.dy)) };
    const onAt = (at) => A.filter(([x, y]) => B.some(([p, q]) => Math.abs(p + at.dx - x) < 60 && Math.abs(q + at.dy - y) < 60));
    let at = refineByColumns(A, B, from, 2500), on = onAt(at);
    // 部屋の名前が、部屋の外にまとめて書いてある図面: 離れた所に、柱がずっと多く合うずれがあれば、そちら
    const far = refineByColumns(A, B, from, 9000), onFar = onAt(far);
    if (onFar.length >= Math.max(8, on.length * 1.5) && best.l.some((v) => v.q.named)) [at, on] = [far, onFar];
    const used = new Set(best.l.map((v) => v.q));
    if (on.length >= 6 || best.n >= 5) {
      const box = boxOfPts([...on, ...best.l.map((v) => [v.p.x, v.p.y])]);
      out.push({ ...at, box, cols: on.length });
      left = left.filter((q) => !used.has(q) && !inBox4(box, q.x + at.dx, q.y + at.dy));
    } else left = left.filter((q) => !used.has(q));
  }
  return out;
}
/** その階だけの、いまの図面の範囲(部屋番号の頭の数字で決める)。分からなければ null。 */
function floorBox(R0, floors, A) {
  if (floors.size !== 1) return null;
  const f = String([...floors][0]), mine = R0.filter((t) => t.s[0] === f && t.s.replace(/-.*/, "").length === 3), kinds = new Set(R0.filter((t) => t.s.replace(/-.*/, "").length === 3).map((t) => t.s[0]));
  if (new Set(mine.map((t) => t.s)).size < 5 || kinds.size < 2) return null;
  // 寸法の数字が混じるので、上下は、まんなかの8割で決める
  const cut = (l) => l.sort((p, q) => p - q).slice(Math.floor(l.length * 0.1), Math.ceil(l.length * 0.9)), span = (l) => [cut(l.map((t) => t.x)), cut(l.map((t) => t.y))].map((v) => [v[0], v.at(-1)]);
  const own = span(mine), others = [...kinds].filter((k) => k !== f).map((k) => R0.filter((t) => t.s[0] === k && t.s.replace(/-.*/, "").length === 3)).filter((l) => new Set(l.map((t) => t.s)).size >= 5).map(span);
  const far = ([X, Y], x, y) => Math.max(0, X[0] - x, x - X[1]) + Math.max(0, Y[0] - y, y - Y[1]);
  const near = A.filter(([x, y]) => inBox4([own[0][0], own[1][0], own[0][1], own[1][1]], x, y, 7000) && others.every((o) => far(o, x, y) >= far(own, x, y))); // となりの階の柱は、入れない
  return near.length >= 6 ? boxOfPts(near) : null;
}

/**
 * ほかの設備図の平面図を読み、いまの図面の位置(scale の用紙mm)に合わせる。
 * base: いまの図面の壁(recognizeWalls)、baseTexts: いまの図面の文字(実寸mm)
 * 戻り値: { nets, equips, at } か、位置が合わなければ { lost: true }
 */
export function readMepSheet(name, model, { base, scale, baseTexts, books, kind = null }) {
  const isVisible = (e) => !model.initiallyHidden?.has(e.layer), E = model.entities, s0 = scaleByRooms(baseTexts, textsOf(E, 1, isVisible), model.writeScale || 100), texts = textsOf(E, s0, isVisible), names = namesOf(model);
  const mid = (cols, k) => cols.map((c) => [0, 1].map((i) => (c.poly.reduce((n, p) => n + p[i], 0) / c.poly.length) * k));
  const cols = findColumns(E, { scale: s0, isVisible }), A = mid(base.columns, scale), B = mid(cols, 1); // findColumns は、実寸mm
  // 柱の並びは、ほかの階でも同じことがある。名前から階が分からず、部屋番号がひとつも同じでなければ、別の階
  const R0 = roomsOf(baseTexts), R1 = roomsOf(texts), S0 = new Set(R0.map((t) => t.s)), S1 = new Set(R1.map((t) => t.s)), floors = floorsOf(name.replace(/^.*?_/, (m) => (/階/.test(m) ? m : "")));
  if (!floors.size && S0.size >= 6 && S1.size >= 6 && [...S1].filter((s) => S0.has(s)).length < Math.min(S0.size, S1.size) * 0.2) return { name, lost: true, nets: [], equips: [] };
  // 同じ下図を使った図面どうしは、紙の上の位置が同じ。柱の並びで確かめる
  let list = columnsMatch(A, B, { dx: 0, dy: 0 }), walls = null;
  // 1つの階だけの図面なら、いまの図面の、その階の範囲とだけ比べる(柱の並びは、どの階も同じなので、階をまちがえないように)
  const only = list ? null : floorBox(R0, floors, A), inFloor = (x, y, pad) => !only || inBox4(only, x, y, pad);
  list ??= placesOf(A.filter((p) => inFloor(...p, 500)), B, R0.filter((t) => inFloor(t.x, t.y, 4000)), R1);
  if (!list.length) {
    // 部屋番号のない図面: 柱と壁の並びで合わせる。階が分かっていれば、その階の範囲だけと比べる
    walls = recognizeWalls(E, { scale: s0, isVisible, names });
    const box = only, has = (x, y) => inFloor(x * scale, y * scale, 1500);
    const at = alignWalls(box ? { walls: base.walls.filter((w) => has(w.x1, w.y1) && has(w.x2, w.y2)), columns: base.columns.filter((c) => has(...c.poly[0])) } : base, scale, walls, s0);
    if (!at || at.match < 0.5) return { name, lost: true, nets: [], equips: [] };
    list = [{ ...at, ...(box ? { box, only: true } : {}) }];
  }
  // 同じ大きさの写しが何枚もあるとき: 線や文字の多い方(記号が描いてある方)だけを見る
  if (list.length > 1 && list.length < 5) {
    const count = list.map((at) => (at.box ? E.reduce((n, e) => {
      const x = (e.x1 ?? e.x ?? e.center_x) * s0, y = (e.y1 ?? e.y ?? e.center_y) * s0;
      return n + (isVisible(e) && x + at.dx > at.box[0] - 3000 && x + at.dx < at.box[2] + 3000 && y + at.dy > at.box[1] - 3000 && y + at.dy < at.box[3] + 3000 ? 1 : 0);
    }, 0) : 0));
    const twin = (a, b) => a.box && b.box && a.box.every((v, i) => Math.abs(v - b.box[i]) < 1500);
    list = list.filter((a, i) => !list.some((b, j) => i !== j && twin(a, b) && (count[j] > count[i] || (count[j] === count[i] && j < i))));
  }
  // どの階も同じずれなら、1つにする(同じ下図を使った図面)
  const same = list.every((a) => Math.hypot(a.dx - list[0].dx, a.dy - list[0].dy) < 60);
  // 1つの階だけの図面には、その階の壁だけを渡す(上の階の壁があると、外の室外機が、建物の中に見える)
  const back = (at) => base.walls.filter((w) => inFloor(w.x1 * scale, w.y1 * scale, 3000) && inFloor(w.x2 * scale, w.y2 * scale, 3000)).map((w) => ({ ...w, x1: (w.x1 * scale - at.dx) / s0, y1: (w.y1 * scale - at.dy) / s0, x2: (w.x2 * scale - at.dx) / s0, y2: (w.y2 * scale - at.dy) / s0 }));
  const backC = (at) => base.columns.filter((c) => inFloor(c.poly[0][0] * scale, c.poly[0][1] * scale, 3000)).map((c) => ({ ...c, poly: c.poly.map(([x, y]) => [(x * scale - at.dx) / s0, (y * scale - at.dy) / s0]) }));
  const own = same ? { walls: back(list[0]), columns: backC(list[0]) } : (walls ?? recognizeWalls(E, { scale: s0, isVisible, names }));
  const got = readMepPlan({ entities: E, scale: s0, isVisible, names, title: name, walls: own.walls, columns: own.columns, books, kind });
  const all = !same || list[0].only, pad = 5000, found = (same ? [list[0]] : list).map((at) => {
    const m = move(at, scale), hit = (x, y) => !all || !at.box || inBox4(at.box, x, y, pad);
    const nets = got.nets.map((n) => m.net(n, s0)).filter((q) => hit(q.nodes[0][0] * scale, q.nodes[0][1] * scale)), equips = got.equips.map(m.equip).filter((e) => hit(e.x, e.y));
    return { at, nets, equips, n: equips.length + nets.reduce((k, q) => k + q.len, 0) / 3000 };
  });
  // 同じ所が、何回も描いてあるとき(記号のない下図の写し・詳細図と全体図)は、いちばん多く描いてある方だけを使う
  const use = [], size = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  for (const f of found.sort((p, q) => q.n - p.n)) {
    const b = f.at.box, over = b && use.some((u) => u.at.box && size([Math.max(b[0], u.at.box[0]), Math.max(b[1], u.at.box[1]), Math.min(b[2], u.at.box[2]), Math.min(b[3], u.at.box[3])]) > Math.min(size(b), size(u.at.box)) * 0.3);
    if (!over) use.push(f);
  }
  return { name, kind: got.kind, nets: use.flatMap((u) => u.nets), equips: use.flatMap((u) => u.equips), at: use.map((u) => u.at) };
}
export { describeNow };
