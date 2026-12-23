// 図面の線・文字・塗りの色を、確認して変える画面(「範囲」コマンドの「色」)。原本は変えず、操作の記録(type: "color")として残す。
import { aciToCss, aciName } from "./aci.js";

const FILLS = new Set(["SOLID", "FILLED_POLYGON"]);
const kindOf = (e) => (e.type === "TEXT" ? "text" : FILLS.has(e.type) ? "fill" : "line");
const LABEL = { line: "線", text: "文字", fill: "塗り" };
/** 変更先に選べる色(ACI番号)。黒は、背景を黒にすると白で表示される。 */
export const TARGETS = [7, 8, 1, 32, 2, 3, 4, 150, 212];

/** 図形の番号の並びから、色ごとの内訳を、多い順に作る。[{ color, line, text, fill, total }] */
export function colorTable(entities, ids) {
  const map = new Map();
  for (const i of ids) {
    const e = entities[i];
    if (!e) continue;
    const color = e.color === 0 || !Number.isInteger(e.color) ? 7 : e.color; // 0と7は、どちらも黒(背景が黒なら白)
    let r = map.get(color);
    if (!r) map.set(color, (r = { color, line: 0, text: 0, fill: 0, total: 0 }));
    r[kindOf(e)] += 1;
    r.total += 1;
  }
  return [...map.values()].sort((a, b) => b.total - a.total);
}

/** 色を変える図形の番号。from: 対象の色の集まり、kinds: 対象の種類("line"・"text"・"fill")の集まり。すでに変更先の色のものは除く。 */
export function colorTargets(entities, ids, { from, kinds, to }) {
  return ids.filter((i) => {
    const e = entities[i];
    if (!e || !kinds.has(kindOf(e))) return false;
    const color = e.color === 0 || !Number.isInteger(e.color) ? 7 : e.color;
    return color !== to && from.has(color);
  });
}

/** 選んだ図形の色を、短い言葉にする(1色だけのとき)。 */
export function colorSummary(entities, ids) {
  const t = colorTable(entities, ids);
  if (t.length !== 1) return t.length ? `${t.length}色` : "";
  const kinds = ["line", "text", "fill"].filter((k) => t[0][k] > 0);
  return `${kinds.map((k) => LABEL[k]).join("・")}: ${aciName(t[0].color)}`;
}

/** 画面を開き、変える図形と色を返す。{ ids, to } または null(やめる・変えるものがない)。 */
export function askColor({ entities, ids, selected, dark }) {
  const $ = (id) => document.getElementById(id);
  const dlg = $("clr"), rows = $("clr-rows"), to = $("clr-to"), ok = $("clr-ok");
  const table = colorTable(entities, ids);
  const n = ids.length.toLocaleString();
  $("clr-msg").textContent = selected ? `選んだ図形 ${n}個で使われている色` : `表示中の図面全体 ${n}個で使われている色`;
  const chip = (c) => {
    const i = document.createElement("i");
    i.className = "chip";
    i.style.background = aciToCss(c, dark);
    return i;
  };
  const text = (cls, s) => Object.assign(document.createElement("span"), { className: cls, textContent: s });
  rows.replaceChildren(...table.map((r) => {
    const label = document.createElement("label");
    label.className = "opt";
    const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: true, value: String(r.color) });
    const parts = ["line", "text", "fill"].filter((k) => r[k]).map((k) => `${LABEL[k]}${r[k].toLocaleString()}`);
    label.append(box, chip(r.color), text("grow", aciName(r.color)), text("lcount", parts.join(" ")));
    return label;
  }));
  to.replaceChildren(...TARGETS.map((c) => {
    const label = document.createElement("label");
    label.className = "opt clr-to";
    label.append(Object.assign(document.createElement("input"), { type: "radio", name: "clr-to", value: String(c), checked: c === 7 }), chip(c), text("", c === 7 && dark ? "黒(いまは白)" : aciName(c)));
    return label;
  }));
  const kindBoxes = { line: $("clr-line"), text: $("clr-text"), fill: $("clr-fill") };
  for (const k of Object.keys(kindBoxes)) kindBoxes[k].checked = k !== "fill";
  // 塗りだけを選んだときは、塗りを対象にしておく
  if (table.length && table.every((r) => r.line + r.text === 0)) kindBoxes.fill.checked = true;
  const pick = () => ({
    from: new Set([...rows.querySelectorAll("input:checked")].map((b) => Number(b.value))),
    kinds: new Set(Object.keys(kindBoxes).filter((k) => kindBoxes[k].checked)),
    to: Number(to.querySelector("input:checked").value),
  });
  const count = () => {
    const m = colorTargets(entities, ids, pick()).length;
    ok.disabled = m === 0;
    ok.textContent = m ? `${m.toLocaleString()}個を変える` : "変えるものがありません";
  };
  dlg.onchange = count;
  count();
  $("clr-all").onclick = () => {
    const boxes = [...rows.querySelectorAll("input")], on = boxes.some((b) => !b.checked);
    for (const b of boxes) b.checked = on;
    count();
  };
  return new Promise((resolve) => {
    dlg.addEventListener("close", () => {
      if (dlg.returnValue !== "ok") return resolve(null);
      const p = pick(), list = colorTargets(entities, ids, p);
      resolve(list.length ? { ids: list, to: p.to } : null);
    }, { once: true });
    dlg.returnValue = "cancel";
    dlg.showModal();
  });
}
