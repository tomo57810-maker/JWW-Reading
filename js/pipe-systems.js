// 配管の系統(給水・排水・冷媒など)と、管の太さ。

/** 系統ごとの、名前の見分け方と初期値。z: 天井配管のときの中心高さ、zu: 床下配管のときの中心高さ(いずれも床=0、mm)。a: 口径(A)。color: 3Dの色(図面の色は、図面ごとにちがう系統で同じ色が使われるので、使わない)。上から順に見る。 */
export const PIPE_SYSTEMS = [
  { key: "ref", name: "冷媒", rx: /冷媒/, a: 12.7, z: 2850, zu: 2850, color: 30, drain: false },
  { key: "drain", name: "ドレン", rx: /ドレン|ﾄﾞﾚﾝ/, a: 25, z: 2760, zu: 2760, color: 132, drain: true },
  { key: "ventlab", name: "通気(実験排水)", rx: /通気.*実験|実験.*通気/, a: 50, z: 2600, zu: -350, color: 190, drain: false },
  { key: "vent", name: "通気", rx: /通気|vent/i, a: 50, z: 2600, zu: -350, color: 72, drain: false },
  { key: "lab", name: "実験排水", rx: /実験.*排水/, a: 65, z: -500, zu: -500, color: 212, drain: true },
  { key: "waste", name: "雑排水", rx: /雑排|雑用排|生活排水|厨房排水/, a: 65, z: -500, zu: -500, color: 92, drain: true },
  { key: "soil", name: "汚水", rx: /汚水|汚物|排水/, a: 100, z: -500, zu: -500, color: 34, drain: true },
  { key: "rain", name: "雨水", rx: /雨水/, a: 100, z: 2700, zu: -500, color: 160, drain: true },
  { key: "hot", name: "給湯", rx: /給湯|湯管|返湯/, a: 20, z: 2700, zu: -250, color: 230, drain: false },
  { key: "water", name: "給水", rx: /給水|上水|井水|市水|中水|雑用水/, a: 25, z: 2700, zu: -250, color: 150, drain: false },
  { key: "gas", name: "ガス", rx: /ガス|ｶﾞｽ|gas/i, a: 20, z: 2800, zu: -200, color: 40, drain: false },
  { key: "fdc", name: "連結送水", rx: /連結送水/, a: 100, z: 2800, zu: -250, color: 14, drain: false },
  { key: "fire", name: "消火", rx: /消火|スプリンクラ|ｽﾌﾟﾘﾝｸﾗ/, a: 50, z: 2800, zu: -250, color: 1, drain: false },
  { key: "hvac", name: "冷温水", rx: /冷温水|冷水|温水|冷却水|蒸気/, a: 32, z: 2700, zu: -250, color: 170, drain: false },
];

/** 呼び径(A) → 外径(mm)。JIS G 3452 の値。 */
export const PIPE_OD = { 10: 17.3, 13: 17.3, 15: 21.7, 20: 27.2, 25: 34.0, 30: 42.7, 32: 42.7, 40: 48.6, 50: 60.5, 65: 76.3, 75: 89.1, 80: 89.1, 100: 114.3, 125: 139.8, 150: 165.2, 200: 216.3, 250: 267.4, 300: 318.5 };
export const odOf = (a) => PIPE_OD[a] ?? Math.max(10, a * 1.1);

// 冷媒の断熱材被覆銅管: 保温の厚さは、液管10mm・ガス管20mm(JCDA 0009。docs/機器寸法の出典.md を参照)
const LIQ = 10, GAS = 20;
/** ガス管の外径 → いっしょに使う液管の外径(図面の表がないときの、ふつうの組み合わせ)。 */
export const liquidFor = (gas) => (gas <= 13 ? 6.35 : gas <= 29 ? 9.52 : gas <= 32 ? 12.7 : 15.88);
/** 部品の管の、見た目の外径(mm)。duct: 口径がそのまま外径。ref: 保温こみ。 */
export const outerOf = (part, a) => (part.duct ? a : part.sys === "ref" ? a + GAS * 2 : odOf(a));
export const liquidOuter = (liq) => liq + LIQ * 2;
