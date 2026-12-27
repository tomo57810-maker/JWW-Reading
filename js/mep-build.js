// 読み取った配管・ダクトの網と、機器・器具を、3Dの部品にする。
//   高さは、系統ごとの高さ・その場所の天井の高さ・機器の種類から決め、管の端は、機器のつなぎ口まで、たてに延ばす。
// 図面の座標は用紙mm、機器の x・y・大きさと高さは実寸mm。
import { CATALOG, equipName, REMOTE_OF } from "./equip-catalog.js";
import { placeEquip } from "./equip3d.js";

/** 一覧・画面でまとめる、機器の種類。 */
export const EQUIP_GROUPS = [
  { key: "indoor", cat: "equip", name: "室内機(エアコン)", types: ["ac4", "ac1", "acH", "acW", "acF", "acD"] },
  { key: "outdoor", name: "室外機", types: ["outdoor"] },
  { key: "vent", name: "全熱交換器・ファン", types: ["heu", "heuC", "fan", "cfan"] },
  { key: "grille", name: "制気口・点検口・ダンパー", types: ["grille", "hatch", "damper", "ventcap"] },
  { key: "hood", name: "ドラフトチャンバー・ラミナーテーブル", types: ["hood", "bench"] },
  { key: "sink", name: "流し台・洗面", types: ["labsink", "sink", "vanity", "basin", "mopsink"] },
  { key: "wc", name: "大便器・小便器", types: ["toilet", "squat", "urinal"] },
  { key: "heater", name: "給湯器", types: ["gheater"] },
  { key: "hydrant", name: "消火栓", types: ["hydrant"] },
  { key: "gascock", name: "ガスコック", types: ["gascock"] },
  { key: "remote", cat: "elec", name: "リモコン", types: ["remote"] },
  { key: "outlet", cat: "elec", name: "コンセント", types: ["outlet"] },
  { key: "lan", cat: "elec", name: "LANポート", types: ["lan"] },
  { key: "tel", cat: "elec", name: "電話・テレビの口", types: ["tel", "tv"] },
  { key: "switch", cat: "elec", name: "スイッチ・人感センサー", types: ["switch", "motion"] },
  { key: "light", cat: "elec", name: "照明", types: ["light"] },
  { key: "speaker", cat: "elec", name: "スピーカー", types: ["speaker"] },
  { key: "sensor", cat: "elec", name: "火災感知器", types: ["sensor"] },
  { key: "wap", cat: "elec", name: "無線LANの親機", types: ["wap"] },
  { key: "bench", cat: "furn", name: "実験台", types: ["labbench"] },
  { key: "furn", cat: "furn", name: "机・いす・棚・物品", types: ["desk", "cabinet", "chair", "fridge", "sofa", "device"] },
];
/** 大きな分け方。画面の一覧と、3Dの表示の切り替えに使う。 */
export const CATEGORIES = [
  { key: "pipe", name: "配管" }, { key: "duct", name: "ダクト" }, { key: "equip", name: "機器" }, { key: "elec", name: "リモコン・電気" }, { key: "furn", name: "実験台・家具" },
];
for (const g of EQUIP_GROUPS) g.cat ??= "equip";
export const groupOfEquip = (type) => EQUIP_GROUPS.find((g) => g.types.includes(type)) ?? EQUIP_GROUPS[3];
/** 3Dの部品の、大きな分け方(壁・天井は null)。 */
export const categoryOf = (p) => (p.kind === "pipe" ? (p.duct ? "duct" : "pipe") : p.kind === "equip" ? groupOfEquip(p.type).cat : null);
/** 部品の名前。 */
const labelOf = (type, e) => `${type === "remote" ? REMOTE_OF[e.of] ?? "リモコン" : e.name || (type === "hood" && e.desk ? "卓上形ドラフトチャンバー" : equipName(type))}${type === "outlet" ? `${e.em ? "(保安回路)" : ""}${e.wp ? "(防雨形)" : ""}` : ""}${e.key ? ` ${e.key}` : e.tag ? ` ${e.tag}` : ""}`;

const local = (e, x, y) => {
  const a = (e.rot * Math.PI) / 180, dx = x - e.x, dy = y - e.y;
  return [dx * Math.cos(a) + dy * Math.sin(a), -dx * Math.sin(a) + dy * Math.cos(a)];
};
const world = (e, s, d) => {
  const a = (e.rot * Math.PI) / 180;
  return [e.x + Math.cos(a) * s - Math.sin(a) * d, e.y + Math.sin(a) * s + Math.cos(a) * d];
};
/** 機器の四角から、点までの遠さ(中なら0)。 */
const away = (e, x, y) => {
  const [s, d] = local(e, x, y);
  return Math.hypot(Math.max(0, Math.abs(s) - e.w / 2), Math.max(0, Math.abs(d) - e.d / 2));
};

/** 機器ごとの、つなぐ系統と、つなぐ高さ・遠さ。 */
function portOf(e, sys) {
  const p = e.place, z = p.z0, k = sys.key, duct = Boolean(sys.duct), type = e.type === "labsink" ? "sink" : e.type;
  const drain = ["waste", "soil", "lab", "drain"].includes(k), supply = ["water", "hot"].includes(k);
  if (/^ac/.test(e.type)) {
    if (k !== "ref" && k !== "drain") return null;
    const off = k === "ref" ? 0 : -60;
    if (e.type === "acW") return { z: z + 60 + off / 2, r: 250 };
    if (e.type === "acH") return { z: z - 130 + off, r: 200 };
    if (e.type === "acF") return { z: z + (k === "ref" ? 1700 : 150), r: 200 };
    return { z: z + (k === "ref" ? 175 : 110), r: 200, soft: [z + 40, z + 260] };
  }
  if (e.type === "outdoor") return k === "ref" ? { z: z + CATALOG.outdoor.port, r: 900, at: [p.w / 2 + 20, -p.d / 2 + 120] } : null;
  if (duct) {
    if (e.type === "heu" || e.type === "fan") return { z, r: 200, soft: [z - 60, z + 60] };
    if (e.type === "heuC") return { z: z + 180, r: 200, soft: [z + 100, z + 260] };
    if (e.type === "cfan") return { z: z + 110, r: 120, soft: [z + 60, z + 170] };
    if (e.type === "grille") return { z: z + 230, r: 120, soft: [z + 150, z + 320] };
    if (e.type === "hood") return p.type === "bench" ? { z: z + 40, r: 60 } : { z: z + (p.h ?? 2250) + 80, r: 60, port: true };
    return null;
  }
  if (e.type === "gheater") return ["gas", "water", "hot"].includes(k) ? { z: z - 130, r: 220, under: { gas: 0.55, water: -0.2, hot: 0.15 }[k] } : null;
  if (drain) {
    const to = { sink: 420, vanity: 400, basin: 430, urinal: 350, squat: -180, toilet: 60, mopsink: 40, bench: 300 }[type];
    return to === undefined || k === "drain" ? null : { z: to, r: 150 };
  }
  if (supply) {
    const to = { sink: 560, vanity: 520, basin: 640, urinal: 1050, squat: 760, toilet: 620, mopsink: 900 }[type];
    return to === undefined ? null : { z: to, r: 180 };
  }
  if (k === "gas" && e.type === "gascock") return { z, r: 150 };
  if (k === "gas" && type === "sink") return { z: 700, r: 150 };
  if (k === "fire" && e.type === "hydrant") return { z: z + 1250, r: 260 };
  return null;
}

/**
 * 部品にする。
 *   nets: 読み取った網、equips: 読み取った機器(実寸mm)、zOf(system, net): 管の高さ、ceilingAt(x,y): 天井の高さ(実寸mm)。なければ usual
 * 戻り値: { pipes: [部品], equips: [部品] }
 */
export function buildMep({ nets, equips }, { scale, zOf, ceilingAt = () => null, usual = 2700, risersTo = 100, floor = 0 }) {
  const duct = nets.find((n) => n.system.duct), ductZ = duct ? zOf(duct.system, duct) : usual + 250;
  const items = equips.map((e) => ({ ...e, place: placeEquip(e, { ceiling: (ceilingAt(e.x, e.y) ?? usual) + floor, duct: ductZ, floor }) }));
  const pipes = nets.map((net) => {
    const z = zOf(net.system, net), nodes = net.nodes.map((p) => [...p]), edges = net.edges.map((e) => [...e]), dz = nodes.map(() => 0), deg = new Map(), linked = new Set(), gone = new Set();
    for (const [a, b] of edges) for (const n of [a, b]) deg.set(n, (deg.get(n) ?? 0) + 1);
    const round = new Map(net.risers.map((r) => [r[0], r[1]]));
    const sizeAt = (n) => Math.max(...edges.filter((e) => e[0] === n || e[1] === n).map((e) => e[2]));
    const add = (x, y, h) => {
      nodes.push([Math.round((x / scale) * 1000) / 1000, Math.round((y / scale) * 1000) / 1000]);
      dz.push(Math.round(h - z));
      return nodes.length - 1;
    };
    /** 節点 n から、高さ h まで、たてに延ばす。at があれば、その高さで、横にそこまで。 */
    const drop = (n, h, a, at = null) => {
      let end = n;
      if (Math.abs(h - z) > 40) {
        end = add(nodes[n][0] * scale, nodes[n][1] * scale, h);
        edges.push([n, end, a]);
      }
      if (at && Math.hypot(at[0] - nodes[n][0] * scale, at[1] - nodes[n][1] * scale) > 60) edges.push([end, add(at[0], at[1], h), a]);
      linked.add(n);
      gone.add(n);
    };
    const count = nodes.length;
    for (let n = 0; n < count; n++) {
      const end = deg.get(n) === 1, up = round.has(n);
      if (!end && !up) continue;
      const x = nodes[n][0] * scale, y = nodes[n][1] * scale, a = sizeAt(n);
      let best = null;
      for (const e of items) {
        const port = portOf(e, net.system), d = port ? away(e, x, y) : Infinity;
        if (d <= (port?.r ?? 0) && (!best || d < best.d)) best = { d, e, port };
      }
      if (!best) continue;
      const { e, port } = best;
      if (port.port) {
        e.port = local(e, x, y).map(Math.round);
        e.dia = Math.max(e.dia ?? 0, a);
      }
      if (port.soft && z >= port.soft[0] && z <= port.soft[1]) {
        gone.add(n);
        linked.add(n);
        continue; // 機器の横に、そのままつながる高さ
      }
      if (port.under !== undefined && z > port.z) {
        // 上から来る管は、機器の横を通って下へ回り、下のつなぎ口に入る
        const p = e.place, w = (p.w ?? e.w) / 2, i = (e.count = (e.count ?? 0) + 1), side = local(e, x, y)[0] < 0 ? -1 : 1, s = side * (w + 35 + 45 * i), low = port.z - 30 - 40 * i;
        let from = n;
        for (const [u, h] of [[s, z], [s, low], [port.under * w, low], [port.under * w, port.z]]) {
          const to = add(...world(e, u, 0), h);
          edges.push([from, to, a]);
          from = to;
        }
        linked.add(n);
        gone.add(n);
        continue;
      }
      drop(n, port.z, a, port.at ? world(e, ...port.at) : null);
    }
    // 立管の3つめは、つなぐ相手の高さの区分(床下・天井)
    //   ダクトと、天井配管と書き添えた管の丸は、上の階へ上がる印。床まで下ろさない
    const risers = net.risers.filter(([n, , to]) => !gone.has(n) && ((net.level !== "c" && !net.system.duct) || to !== undefined)).map(([n, a, to]) => (to === undefined ? [n, a] : [n, a, zOf(net.system, { ...net, level: to === "?" ? undefined : to })]));
    // 室外機・室内機につながらないドレンの端は、床の近くまで下ろす(バルコニーの排水)
    const out = {
      kind: "pipe", ids: [], nodes, edges, risers, z0: z, risersTo, dia: net.edges[0][2], color: net.system.color ?? net.color,
      sys: net.system.key, ...(net.level ? { level: net.level } : {}), label: net.system.name, sized: net.known, auto: true, ...(net.system.duct ? { duct: true } : {}), ...(net.liq ? { liq: net.liq } : {}), ...(net.sheet ? { sheet: true } : {}), ...(net.src ? { src: net.src } : {}),
    };
    if (dz.some((v) => v)) out.dz = dz;
    return out;
  });
  const parts = items.map(({ place, count: _c, ...e }) => {
    const r1 = (v) => Math.round((v / scale) * 1000) / 1000, type = place.type ?? e.type;
    const part = { kind: "equip", ids: [], type, at: [r1(e.x), r1(e.y)], rot: e.rot, w: Math.round(e.w), d: Math.round(e.d), ...place, color: 7, label: labelOf(type, e), auto: true };
    for (const k of ["key", "bowls", "panel", "face", "way", "sys", "tank", "dia", "port", "fire", "sheet", "src", "of", "n", "em", "wp", "heat", "desk"]) if (e[k] !== undefined && e[k] !== null) part[k] = e[k];
    for (const k of ["z0", "w", "d", "h"]) if (part[k] !== undefined) part[k] = Math.round(part[k]);
    return part;
  });
  return { pipes, equips: parts };
}

const lengthOf = (net, scale) => net.edges.reduce((n, [a, b]) => n + Math.hypot(net.nodes[a][0] - net.nodes[b][0], net.nodes[a][1] - net.nodes[b][1]) * scale, 0);

const turnOf = (a, b) => ((((a - b) % 360) + 540) % 360) - 180;
/**
 * 同じ物が、設計図とプロット図(施工の図面)の両方にあるとき、位置が少しちがって二重になるのを防ぐ。
 *   電気・リモコン・制気口など: プロット図にある範囲は、プロット図のほうだけを使う。空調などの機器: 配管につながる設計図のほうを使う(いま開いている図面がプロット図なら、プロット図のほう)。
 *   近くの同じ種類の機器を、近い順に1つずつ組にして、組になった相手だけを外す(プロット図にだけある物は残る)。
 */
function settle(list) {
  if (!list.some((o) => o.kind === "plot") || list.every((o) => o.kind === "plot")) return list;
  const key = (e) => groupOfEquip(e.type).key, cat = (e) => groupOfEquip(e.type).cat, boxes = new Map(), first = list[0].kind === "plot" ? "plot" : "plan", mine = [], other = [], drop = new Set();
  for (const o of list) for (const e of o.equips) {
    if (o.kind === "plot" && cat(e) === "elec") {
      const b = boxes.get(key(e)) ?? { n: 0, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      boxes.set(key(e), { n: b.n + 1, x0: Math.min(b.x0, e.x - 1500), y0: Math.min(b.y0, e.y - 1500), x1: Math.max(b.x1, e.x + 1500), y1: Math.max(b.y1, e.y + 1500) });
    } else if (cat(e) === "equip" && (o.kind === "plan" || o.kind === "plot")) (o.kind === first ? mine : other).push(e);
  }
  const kind = (e) => (key(e) === "grille" ? e.type : key(e)), at = (p, q) => Math.hypot(p.x - q.x, p.y - q.y), onSame = (p, q) => kind(p) === kind(q) && at(p, q) < Math.min(p.d, q.d) * 0.65;
  /** 何枚もの図面に描いてある同じ物を、1つにまとめる: [[同じ所の物, …], …] */
  const spots = (l) => {
    const out = [];
    for (const e of l) {
      const g = out.find((q) => onSame(q[0], e));
      if (g) g.push(e);
      else out.push([e]);
    }
    return out;
  };
  const A = spots(mine), pairs = [], taken = new Set();
  for (const e of spots(other)) for (const q of A) if (kind(q[0]) === kind(e[0]) && at(q[0], e[0]) < 3500) pairs.push({ e, q, d: at(q[0], e[0]) });
  for (const { e, q } of pairs.sort((x, y) => x.d - y.d)) {
    if (taken.has(e) || taken.has(q)) continue;
    taken.add(e).add(q);
    if (!onSame(q[0], e[0])) for (const o of e) drop.add(o); // 同じ所なら、mergeMep が重ねて1つにする
  }
  return list.map((o) => ({ ...o, equips: o.equips.filter((e) => {
    if (drop.has(e)) return false;
    if (o.kind === "plot") return true;
    const b = boxes.get(key(e));
    return !(b && b.n >= 3 && cat(e) === "elec" && e.x > b.x0 && e.x < b.x1 && e.y > b.y0 && e.y < b.y1);
  }) }));
}

/** 何枚もの図面の読み取り結果を、1つにする。同じ管・同じ機器は、先に出たものだけを使う(記号・機器表の行は、あとの図面からも補う)。 */
export function mergeMep(all, scale) {
  const list = settle(all);
  const nets = [], equips = [], lines = new Map(), K = scale;
  const cell = 500, keyOf = (sys, x, y) => `${sys}|${Math.round(x / cell)}|${Math.round(y / cell)}`;
  const covered = (sys, x, y) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [ax, ay, bx, by] of lines.get(keyOf(sys, x + i * cell, y + j * cell)) ?? []) {
      const L = Math.hypot(bx - ax, by - ay) || 1, t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / (L * L)));
      if (Math.hypot(ax + (bx - ax) * t - x, ay + (by - ay) * t - y) < 80) return true;
    }
    return false;
  };
  const walk = (net, fn) => {
    for (const [a, b] of net.edges) {
      const [ax, ay] = net.nodes[a].map((v) => v * K), [bx, by] = net.nodes[b].map((v) => v * K), n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 250));
      for (let i = 0; i < n; i++) fn(ax + ((bx - ax) * (i + 0.5)) / n, ay + ((by - ay) * (i + 0.5)) / n, [ax, ay, bx, by]);
    }
  };
  for (const [i, one] of list.entries()) {
    const fresh = [];
    for (const net of one.nets) {
      let all = 0, hit = 0;
      walk(net, (x, y) => {
        all += 1;
        if (covered(net.system.key, x, y)) hit += 1;
      });
      if (hit < all * 0.6) fresh.push(net);
    }
    for (const net of fresh) {
      nets.push({ ...net, ...(i ? { sheet: true } : {}), ...(one.name ? { src: one.name } : {}) });
      walk(net, (x, y, seg) => {
        const k = keyOf(net.system.key, x, y), l = lines.get(k);
        if (!l) lines.set(k, [seg]);
        else if (l.at(-1) !== seg) l.push(seg);
      });
    }
    const add = [];
    for (const e of one.equips) {
      const { key: g, cat } = groupOfEquip(e.type), same = cat === "elec" || g === "gascock" ? equips.find((q) => q.type === e.type && q.of === e.of && Math.hypot(q.x - e.x, q.y - e.y) < 420 && Math.abs(turnOf(q.rot, e.rot)) < 50 && (q.z === undefined || e.z === undefined || Math.abs(q.z - e.z) < 350)) : equips.find((q) => Math.hypot(q.x - e.x, q.y - e.y) < Math.min(q.d, e.d) * 0.65 && (groupOfEquip(q.type).key === g || ["sink", "wc"].includes(g) && ["sink", "wc"].includes(groupOfEquip(q.type).key)));
      if (!same) add.push(e);
      else if (e.sure && !same.sure && g === "sink" && /sink$/.test(same.type) && /^(lab)?sink$/.test(e.type)) Object.assign(same, { type: e.type, sure: true, ...(e.tag ? { tag: e.tag } : {}) });
      else if (cat === "elec") for (const k of ["z", "em", "wp"]) same[k] ??= e[k]; // 高さなどは、書いてある図面から補う
      else if (!same.key && e.key) {
        const { key, info } = e;
        Object.assign(same, { key, ...(info ? { info } : {}), ...(g === "indoor" ? { type: e.type } : {}) });
      } else if (same.key && same.key === e.key && !same.info && e.info) Object.assign(same, { info: e.info, ...(g === "indoor" ? { type: e.type } : {}) });
    }
    equips.push(...add.map((e) => ({ ...e, ...(i ? { sheet: true } : {}), ...(one.name ? { src: one.name } : {}) })));
  }
  return { nets: nets.map((n) => ({ ...n, len: lengthOf(n, K) })), equips };
}
