// 設備図の記号・凡例・機器表を読む。
//   ①凡例: 線の途中の文字(「R」「D」「SA」など)が、何の管・ダクトかを、凡例の表の「記号」と「名称」から読む。凡例がなければ、よく使う記号の意味(下の COMMON)を使う。
//   ②冷媒配管サイズリスト: 記号(Ⓐ・Ⓑ)ごとの、液管・ガス管の太さ。
//   ③機器表: 機器の記号(ACP-101 など)ごとの、名称・形式・能力。
import { PIPE_SYSTEMS } from "./pipe-systems.js";

const half = (s) => String(s ?? "").normalize("NFKC").trim();

/** ダクトの記号の、ふつうの意味と、3Dの色。 */
const DUCTS = {
  SA: ["給気", 150], RA: ["還気", 92], OA: ["外気", 140], EA: ["排気", 30], DOA: ["ドラフト用給気", 190], DEA: ["ドラフト用排気", 212], MA: ["混合気", 92], EXA: ["排気", 32], KEA: ["厨房排気", 32], VOA: ["外気", 140], VEA: ["排気", 32], SOA: ["外気", 140], SEA: ["排煙", 1], SM: ["排煙", 1], SE: ["排煙", 1],
};
/** 凡例がないときに使う、配管の記号。図面によって意味が変わる「C」「H」などは入れない。 */
const COMMON = { R: "ref", RL: "ref", RG: "ref", D: "drain", CD: "hvac", CDR: "hvac", CH: "hvac", CHR: "hvac", CR: "hvac", HR: "hvac", CHS: "hvac", G: "gas", LPG: "gas", X: "fire", SP: "fire", XS: "fdc", V: "vent", VC: "ventlab", RD: "rain" };

export const ductSystem = (sym, name = "") => {
  const [word, color] = DUCTS[sym] ?? ["ダクト", 150];
  const own = name.replace(/ダクト.*$/, "").replace(/[()\s]/g, "");
  return { key: `duct.${sym}`, name: `ダクト ${sym} ${own || word}`, a: 150, z: 2950, zu: 2950, color, drain: false, duct: true, sym };
};
const pipeSystem = (key) => PIPE_SYSTEMS.find((s) => s.key === key);

/** 凡例の名称 → 系統。管・ダクトでなければ null。 */
export function systemFromName(sym, name) {
  const s = half(name);
  if (/^注|部屋|こと$|とする|。/.test(s)) return null; // 注意書き
  if (/ダクト/.test(s) && !/ファン|ダンパ|チャンバ|フード|キャップ/.test(s)) return ductSystem(sym, s);
  if (!/配管|管$|管[((]|送水管|冷媒|ドレン|給水|給湯|排水|通気|ガス|消火/.test(s) || /バルブ|止め|弁|金物|継手|器|栓箱|コック|ダクト|機/.test(s)) return null;
  return PIPE_SYSTEMS.find((q) => q.rx.test(s)) ?? null;
}

/** 図面の文字(実寸mm)。{ s, x, y(左下), cx, cy(中央), w, h, rot(度) } */
export function readTexts(entities, scale, isVisible = () => true) {
  const out = [], seen = new Set();
  for (const e of entities) {
    if (!e || e.type !== "TEXT" || !isVisible(e)) continue;
    const s = half(e.content);
    if (!s) continue;
    const key = `${s}|${Math.round(e.x * 4)}|${Math.round(e.y * 4)}`;
    if (seen.has(key)) continue; // 同じ所に、重ねて書いた文字
    seen.add(key);
    const h = (e.height || 2.5) * scale, t = ((e.rotation ?? 0) * Math.PI) / 180, w = Math.hypot((e.end_x ?? e.x) - e.x, (e.end_y ?? e.y) - e.y) * scale || h * 0.7 * s.length;
    const x = e.x * scale, y = e.y * scale, ux = Math.cos(t), uy = Math.sin(t);
    out.push({ s, x, y, w, h, ux, uy, rot: e.rotation ?? 0, cx: x + (ux * w) / 2 - (uy * h) / 2, cy: y + (uy * w) / 2 + (ux * h) / 2 });
  }
  return out;
}

/** 図面の種類: air(空調・換気)・san(衛生・消火・ガス)。分からなければ ""。 */
export function fieldOf(text) {
  const s = half(text);
  if (/空調|換気|空気調和|ダクト/.test(s)) return "air";
  if (/衛生|給水|給湯|排水|消火|ガス/.test(s)) return "san";
  return "";
}

/** 凡例から: 記号 → 系統。at: 凡例の中の記号の位置(管として読まないため)。 */
export function readLegend(texts) {
  const map = new Map(), at = [];
  const names = texts.filter((t) => /[ぁ-んァ-ヶ一-龠]/.test(t.s) && Math.abs(t.uy) < 0.1);
  for (const t of texts) {
    if (!/^[A-Z]{1,4}[0-9]?$/.test(t.s) || Math.abs(t.uy) > 0.1 || /^(E?PS|DS|EV|[FGS]L|CH|UP|DN|[MW]?WC|FD|VD|[SC]FD)$/.test(t.s)) continue; // シャフト・高さなどの略号
    let best = null;
    for (const n of names) {
      const d = n.x - (t.x + t.w);
      if (d < t.h * 0.5 || d > t.h * 30 || Math.abs(n.cy - t.cy) > t.h * 0.9) continue;
      if (!best || d < best.d) best = { d, n };
    }
    const sys = best && systemFromName(t.s, best.n.s);
    if (!sys) continue;
    at.push(t);
    if (!map.has(t.s)) map.set(t.s, sys);
  }
  // 1つだけなら、たまたま文字が並んだだけのことがある(凡例は、ふつう2つ以上の記号が縦に並ぶ)
  return map.size >= 2 || (map.size === 1 && texts.some((t) => /凡\s*例/.test(t.s))) ? { map, at } : { map: new Map(), at: [] };
}

/** 線の途中の文字 → 系統を決める関数。legends: 使う順に並べた凡例。common: 凡例にない文字を、よく使う記号の意味で読むか。 */
export function symbolReader(legends = [], common = true) {
  return (s) => {
    for (const m of legends) if (m.has(s)) return m.get(s);
    if (!common) return null;
    if (DUCTS[s]) return ductSystem(s);
    return COMMON[s] ? pipeSystem(COMMON[s]) : null;
  };
}

/** 銅管の外径(JIS H 3300 の冷媒用の呼び)。図面には 6.4・12.7・15.9 のように書く。 */
export const COPPER = [6.35, 9.52, 12.7, 15.88, 19.05, 22.22, 25.4, 28.58, 31.75, 34.92, 38.1, 41.28];
export const copper = (v) => COPPER.find((c) => Math.abs(c - v) < 0.12) ?? null;

/** 「冷媒配管サイズリスト」: 記号 → { liq, gas }(外径mm)。 */
export function readRefSizes(texts) {
  const out = new Map();
  if (!texts.some((t) => /液\s*管/.test(t.s)) || !texts.some((t) => /ガス\s*管/.test(t.s))) return out;
  for (const t of texts) {
    if (!/^[A-Z①-⑳\d]$/.test(t.s)) continue;
    const row = texts.filter((q) => q !== t && Math.abs(q.cy - t.cy) < t.h && q.x > t.x && q.x < t.x + t.h * 40).sort((a, b) => a.x - b.x);
    const v = row.flatMap((q) => [...q.s.matchAll(/\d{1,2}\.\d{1,2}/g)].map((m) => copper(Number(m[0])))).filter(Boolean);
    if (v.length >= 2 && v[0] < v[1]) out.set(t.s, { liq: v[0], gas: v[1] });
  }
  return out;
}

/** 機器の種類。機器表の名称・形式から決める。 */
export function equipClass(text) {
  const s = half(text);
  if (/^洗面化粧台/.test(s)) return "vanity";
  if (/^(実験用?)?流し台?/.test(s)) return "sink";
  if (/ドラフトチャンバ|ヒュームフード/.test(s)) return "hood";
  if (/ラミナー|クリーンベンチ|安全キャビネット/.test(s)) return "bench";
  if (/全熱交換/.test(s)) return "heu";
  if (/ヒートポンプ|パッケージ|空気調和機|エアコン|室外機|室内機/.test(s)) return "ac";
  if (/温水器/.test(s)) return "eheater";
  if (/給湯器|湯沸/.test(s)) return "gheater";
  if (/レンジフード/.test(s)) return "range";
  if (/ファン|送風機|換気扇|排風機/.test(s)) return "fan";
  if (/洗面|手洗/.test(s)) return "vanity";
  if (/流し/.test(s)) return "sink";
  if (/消火栓|放水口/.test(s)) return "hydrant";
  if (/シャワー/.test(s)) return "shower";
  return null;
}
const PREFIX = [[/^(ACP|PAC|PACU?|AC|GHP|EHP|MAC|RAC|OU|IU)$/, "ac"], [/^(HEU|HEX|HEA|EHU)$/, "heu"], [/^(DC|FH|DF)$/, "hood"], [/^(D?F[ESV]|D?FE|D?FS|EAF|OAF|FE|FS|EF|SF|VF|CF)$/, "fan"], [/^GH$/, "gheater"], [/^EH$/, "eheater"]];
const KEY = /^([A-Z]{1,4})\s*-\s*(\d{1,4}[A-Za-z]?)$/;
export const normKey = (a, b) => `${a}-${b.replace(/^0+(?=\d)/, "")}`;

/** 機器表・器具表: 記号 → { cls, name, form(形式・仕様), kw(冷房能力) }。 */
export function readEquipTable(texts) {
  const out = new Map(), keys = texts.filter((t) => KEY.test(t.s) && Math.abs(t.uy) < 0.1);
  for (const k of keys) {
    // 同じ列の、次の記号までの行
    const below = keys.filter((q) => q !== k && Math.abs(q.x - k.x) < k.h * 3 && q.cy < k.cy - k.h * 0.5).sort((a, b) => b.cy - a.cy)[0];
    const y0 = Math.max(below ? below.cy + k.h * 0.8 : -Infinity, k.cy - k.h * 14);
    const right = Math.min(...keys.filter((q) => q.x > k.x + k.h * 20 && Math.abs(q.cy - k.cy) < k.h * 60).map((q) => q.x), k.x + k.h * 110);
    const cells = texts.filter((t) => t !== k && t.x > k.x && t.x < right && t.cy <= k.cy + k.h && t.cy > y0);
    const name = cells.filter((t) => t.x < k.x + k.h * 25 && Math.abs(t.cy - k.cy) < k.h * 5).sort((a, b) => b.cy - a.cy).map((t) => t.s).join("");
    const all = cells.sort((a, b) => b.cy - a.cy || a.x - b.x).map((t) => t.s).join(" ");
    const cls = equipClass(name) ?? equipClass(all);
    if (!cls) continue;
    const m = k.s.match(KEY), key = normKey(m[1], m[2]);
    if (out.has(key)) continue;
    const kw = all.match(/冷房(?:能力)?\s*(\d{1,3}(?:\.\d+)?)\s*kW/i), w = all.match(/(\d{3,4})\s*タイプ/);
    out.set(key, { cls, name, form: (all.match(/(天井埋込カセット形|天井カセット形|カセット形|天井埋込形|天吊形|壁掛形|床置形)[^ ]*/) ?? [""])[0], way: /1方向/.test(all) ? 1 : /2方向/.test(all) ? 2 : /4方向/.test(all) ? 4 : 0, kw: kw ? Number(kw[1]) : 0, wide: w ? Number(w[1]) : 0, desk: /卓上/.test(all) });
  }
  return out;
}

/** 平面図の機器の記号: 丸の中に、上に「ACP」、下に「101」。四角の中の「LD-3」も。 */
export function readTags(texts, circles) {
  const out = [];
  for (const c of circles) {
    if (c.r < 200 || c.r > 1500) continue;
    const inside = texts.filter((t) => Math.hypot(t.cx - c.x, t.cy - c.y) < c.r).sort((a, b) => b.cy - a.cy);
    if (inside.length === 2 && /^[A-Z]{1,4}$/.test(inside[0].s) && /^\d{1,4}[A-Za-z]?$/.test(inside[1].s)) out.push({ key: normKey(inside[0].s, inside[1].s), prefix: inside[0].s, x: c.x, y: c.y });
  }
  for (const t of texts) {
    const m = t.s.match(KEY);
    if (m && /^(LD|LT|T|SK|WC|U|C|L|S)$/.test(m[1])) out.push({ key: normKey(m[1], m[2]), prefix: m[1], x: t.cx, y: t.cy, box: true });
  }
  return out;
}
export const classOfPrefix = (p) => PREFIX.find(([rx]) => rx.test(p))?.[1] ?? null;
