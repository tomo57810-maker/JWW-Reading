// 読み取った配管・ダクトの網と、機器・器具を、3Dの部品にする。
//   高さは、系統ごとの高さ・その場所の天井の高さ・機器の種類から決め、管の端は、機器のつなぎ口まで、たてに延ばす。
// 図面の座標は用紙mm、機器の x・y・大きさと高さは実寸mm。
import { CATALOG, equipName } from "./equip-catalog.js";
import { placeEquip } from "./equip3d.js";

/** 一覧・画面でまとめる、機器の種類。 */
export const EQUIP_GROUPS = [
  { key: "indoor", name: "室内機(エアコン)", types: ["ac4", "ac1", "acH", "acW", "acF", "acD"] },
  { key: "outdoor", name: "室外機", types: ["outdoor"] },
  { key: "vent", name: "全熱交換器・ファン", types: ["heu", "heuC", "fan", "cfan"] },
  { key: "grille", name: "制気口・点検口・ダンパー", types: ["grille", "hatch", "damper", "ventcap"] },
  { key: "hood", name: "ドラフトチャンバー・ラミナーテーブル", types: ["hood", "bench"] },
  { key: "sink", name: "流し台・洗面", types: ["sink", "vanity", "basin", "mopsink"] },
  { key: "wc", name: "大便器・小便器", types: ["toilet", "squat", "urinal"] },
  { key: "heater", name: "給湯器", types: ["gheater"] },
  { key: "hydrant", name: "消火栓", types: ["hydrant"] },
];
export const groupOfEquip = (type) => EQUIP_GROUPS.find((g) => g.types.includes(type)) ?? EQUIP_GROUPS[3];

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
  const p = e.place, z = p.z0, k = sys.key, duct = Boolean(sys.duct);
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
    const to = { sink: 420, vanity: 400, basin: 430, urinal: 350, squat: -180, toilet: 60, mopsink: 40, bench: 300 }[e.type];
    return to === undefined || k === "drain" ? null : { z: to, r: 150 };
  }
  if (supply) {
    const to = { sink: 560, vanity: 520, basin: 640, urinal: 1050, squat: 760, toilet: 620, mopsink: 900 }[e.type];
    return to === undefined ? null : { z: to, r: 180 };
  }
  if (k === "gas" && e.type === "sink") return { z: 700, r: 150 };
  if (k === "fire" && e.type === "hydrant") return { z: z + 1250, r: 260 };
  return null;
}

/**
 * 部品にする。
 *   nets: 読み取った網、equips: 読み取った機器(実寸mm)、zOf(system): 系統の高さ、ceilingAt(x,y): 天井の高さ(実寸mm)。なければ usual
 * 戻り値: { pipes: [部品], equips: [部品] }
 */
export function buildMep({ nets, equips }, { scale, zOf, ceilingAt = () => null, usual = 2700, risersTo = 100, floor = 0 }) {
  const ductZ = nets.find((n) => n.system.duct) ? zOf(nets.find((n) => n.system.duct).system) : usual + 250;
  const items = equips.map((e) => ({ ...e, place: placeEquip(e, { ceiling: (ceilingAt(e.x, e.y) ?? usual) + floor, duct: ductZ, floor }) }));
  const pipes = nets.map((net) => {
    const z = zOf(net.system), nodes = net.nodes.map((p) => [...p]), edges = net.edges.map((e) => [...e]), dz = nodes.map(() => 0), deg = new Map(), linked = new Set(), gone = new Set();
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
    const risers = net.risers.filter(([n]) => !gone.has(n));
    // 室外機・室内機につながらないドレンの端は、床の近くまで下ろす(バルコニーの排水)
    const out = {
      kind: "pipe", ids: [], nodes, edges, risers, z0: z, risersTo, dia: net.edges[0][2], color: net.system.color ?? net.color,
      sys: net.system.key, label: net.system.name, sized: net.known, auto: true, ...(net.system.duct ? { duct: true } : {}), ...(net.liq ? { liq: net.liq } : {}), ...(net.sheet ? { sheet: true } : {}),
    };
    if (dz.some((v) => v)) out.dz = dz;
    return out;
  });
  const parts = items.map(({ place, count: _c, ...e }) => {
    const r1 = (v) => Math.round((v / scale) * 1000) / 1000, type = place.type ?? e.type;
    const part = { kind: "equip", ids: [], type, at: [r1(e.x), r1(e.y)], rot: e.rot, w: Math.round(e.w), d: Math.round(e.d), ...place, color: 7, label: `${equipName(type)}${e.key ? ` ${e.key}` : e.tag ? ` ${e.tag}` : ""}`, auto: true };
    for (const k of ["key", "bowls", "panel", "face", "way", "sys", "tank", "dia", "port", "fire", "sheet"]) if (e[k] !== undefined && e[k] !== null) part[k] = e[k];
    for (const k of ["z0", "w", "d", "h"]) if (part[k] !== undefined) part[k] = Math.round(part[k]);
    return part;
  });
  return { pipes, equips: parts };
}

const lengthOf = (net, scale) => net.edges.reduce((n, [a, b]) => n + Math.hypot(net.nodes[a][0] - net.nodes[b][0], net.nodes[a][1] - net.nodes[b][1]) * scale, 0);

/** 何枚もの図面の読み取り結果を、1つにする。同じ管・同じ機器は、先に出たものだけを使う(記号・機器表の行は、あとの図面からも補う)。 */
export function mergeMep(list, scale) {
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
      nets.push(i ? { ...net, sheet: true } : net);
      walk(net, (x, y, seg) => {
        const k = keyOf(net.system.key, x, y), l = lines.get(k);
        if (!l) lines.set(k, [seg]);
        else if (l.at(-1) !== seg) l.push(seg);
      });
    }
    const add = [];
    for (const e of one.equips) {
      const g = groupOfEquip(e.type).key, same = equips.find((q) => Math.hypot(q.x - e.x, q.y - e.y) < Math.min(q.d, e.d) * 0.65 && (groupOfEquip(q.type).key === g || ["sink", "wc"].includes(g) && ["sink", "wc"].includes(groupOfEquip(q.type).key)));
      if (!same) add.push(e);
      else if (!same.key && e.key) {
        const { key, info } = e;
        Object.assign(same, { key, ...(info ? { info } : {}), ...(g === "indoor" ? { type: e.type } : {}) });
      } else if (same.key && same.key === e.key && !same.info && e.info) Object.assign(same, { info: e.info, ...(g === "indoor" ? { type: e.type } : {}) });
    }
    equips.push(...add.map((e) => ({ ...e, ...(i ? { sheet: true } : {}) })));
  }
  return { nets: nets.map((n) => ({ ...n, len: lengthOf(n, K) })), equips };
}
