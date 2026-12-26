// 機器・衛生器具の、カタログから集めた寸法(mm)。図面に大きさが描いてあるものは、幅・奥行は図面の値を使い、ここでは主に高さと細部を決める。
// src: 出典。est: true は、カタログで確かめられず、一般的な大きさを使っているもの。一覧は docs/機器寸法の出典.md。
const M = "https://dl.mitsubishielectric.co.jp/dl/ldg/wink/ssl/wink_doc/m_contents/wink/";

export const CATALOG = {
  ac4: { name: "天井カセット(4方向)", body: [840, 840, 258], panel: [950, 950, 35], intake: 597, slot: [500, 83], src: `${M}PAC_SN/mpl-p80bk_2_sn.pdf` },
  ac1: { name: "天井カセット(1方向)", body: [1112, 724, 225], panel: [1340, 800, 20], slot: [1079, 92], src: `${M}PAC_SN/pm-rp45fa10_0_sn.pdf` },
  acH: { name: "天吊形エアコン", h: 230, est: true },
  acW: { name: "壁掛形エアコン", h: 300, z: 2150, est: true },
  acF: { name: "床置形エアコン", h: 1850, est: true },
  acD: { name: "天井埋込形エアコン", h: 260, est: true },
  outdoor: {
    name: "室外機",
    // 冷房能力(kW)がこの値までの、高さ・幅・奥行
    sizes: [
      { kw: 5.6, h: 610, w: 795, d: 300, src: "https://www.ac.daikin.co.jp/shopoffice/products" },
      { kw: 9, h: 740, w: 950, d: 330, src: `${M}PAC_SN2/puz-ermp80sha15_0_sn.pdf` },
      { kw: 99, h: 1340, w: 1050, d: 330, est: true },
    ],
    port: 290, // 配管をつなぐ口の高さ(脚の下から)
    stand: 250, // バルコニーの床からの高さ(要領図: 200〜300)
  },
  heu: { name: "全熱交換器(天井埋込)", h: 330, spigot: 200, est: true },
  heuC: { name: "全熱交換器(天井カセット)", h: 330, panel: 20, src: `${M}N_GA/lgh-50cs4_00_gk.pdf` },
  fan: { name: "ダクト用ファン", h: 350, est: true },
  cfan: { name: "天井換気扇", h: 200, est: true },
  grille: { name: "制気口", box: 330, est: true },
  hatch: { name: "点検口" },
  damper: { name: "ダンパー" },
  ventcap: { name: "ベントキャップ" },
  gheater: { name: "ガス給湯器", h: 600, small: 530, z: 1100, src: "https://kakaku.com/ (リンナイ RUF-E2406SAW・RUX-A1616W)" },
  hood: { name: "ドラフトチャンバー", h: 2250, top: 800, src: "https://mono.ipros.com/product/detail/2001000847" },
  bench: { name: "ラミナーテーブル", h: 850, est: true },
  sink: { name: "流し台", h: 800, back: 150, bowl: 180, src: "https://jp.misumi-ec.com/ (ステンレス流し台 1200×600×800)" },
  // 実験用流し: ダルトン・アズワン・オリエンタル技研などの製品図(幅900〜1500×奥行600、高さ850、開いた脚、水槽の深さ250)
  labsink: { name: "実験用流し", h: 850, back: 100, bowl: 250, skirt: 215, src: "ダルトン MNS・アズワン DSA などの製品図" },
  basin: { name: "洗面器", rim: 780, h: 180, est: true },
  vanity: { name: "洗面化粧台", h: 780, mirror: 1850, est: true },
  mopsink: { name: "掃除用流し", rim: 600, est: true },
  urinal: { name: "小便器", h: 540, z: 380, tall: 920, src: "https://search.kakaku.com/ufh500/ (TOTO UFH500 380×400×920)・TOTO U104 320×340×540" },
  squat: { name: "和風大便器", hood: 220, deep: 180, est: true },
  toilet: { name: "洋風大便器", rim: 400, tank: 800, est: true },
  hydrant: { name: "屋内消火栓箱", h: 1300, z: 250, est: true },
  // 壁や天井に付く小さな物。z: 床から中心まで(図面に書いてないときの、ふつうの高さ)
  outlet: { name: "コンセント", z: 300 },
  lan: { name: "LANポート", z: 300 },
  tel: { name: "電話の口", z: 300 },
  tv: { name: "テレビの口", z: 300 },
  switch: { name: "スイッチ", z: 1300 },
  remote: { name: "リモコン", z: 1300 },
  light: { name: "照明(ベースライト)" },
  speaker: { name: "スピーカー" },
  sensor: { name: "火災感知器" },
  motion: { name: "人感センサー" },
  wap: { name: "無線LANの親機" },
  gascock: { name: "ガスコック", z: 100 },
  // 実験台・家具・物品。h: 図面に高さが書いてないときの値
  labbench: { name: "実験台", h: 800, est: true },
  desk: { name: "机", h: 700, est: true },
  cabinet: { name: "棚・キャビネット", h: 1800, est: true },
  chair: { name: "いす", h: 800, est: true },
  fridge: { name: "冷蔵庫", h: 1700, est: true },
  sofa: { name: "ソファ・ベッド", h: 700, est: true },
  device: { name: "物品", h: 900, est: true },
};
export const equipName = (type) => CATALOG[type]?.name ?? "機器";
export const REMOTE_OF = { ac: "エアコンのリモコン", vent: "全熱交換器のリモコン", water: "給湯器のリモコン", center: "集中管理リモコン" };
/** 壁に付くプレート・天井に付く小さな物・床に置く物。 */
export const PLATES = new Set(["outlet", "lan", "tel", "tv", "switch", "remote"]);
export const FURNITURE = new Set(["labbench", "desk", "cabinet", "chair", "fridge", "sofa", "device"]);

/** 室外機の大きさ。能力が分からないときは、図面の幅から選ぶ。 */
export function outdoorSize(kw, w) {
  const l = CATALOG.outdoor.sizes;
  return kw > 0 ? l.find((s) => kw <= s.kw) : w < 870 ? l[0] : l[1];
}
