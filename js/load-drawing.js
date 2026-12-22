// ファイル(JWW・JWC・DXF)のバイト列を、画面用のモデルにする。図面として開く・図形として取り込む・PDFにまとめる、で共通に使う。
import { init, isJwcFile, readDocument, readDrawing, readHeader, readJwcDocument, readJwcHeader } from "../vendor/ezjww.mjs";
import { applyBlockLayers } from "./block-layers.js";
import { repairJwc } from "./jwc-fix.js";
import { buildModel } from "./drawing.js";
import { decodeDxf, isBinaryDxf, looksLikeDxf, readDxfDrawing } from "./dxf-import.js";

export const DRAWING_NAME_RE = /\.(jww|jwc|dxf)$/i;

/** 拡張子や中身から、DXFか。 */
export function isDxfFile(name, bytes) {
  return /\.dxf$/i.test(name) || looksLikeDxf(bytes);
}

/** DXFを、JWWと同じ画面用モデルにする(Jw_cadのレイヤグループはないので、すべてのレイヤを1グループにまとめる)。 */
export function modelFromDxf(bytes) {
  const dxf = readDxfDrawing(decodeDxf(bytes));
  const model = buildModel(dxf, null);
  model.source = "dxf";
  model.unitScale = dxf.unitScale;
  model.unsupportedTypes = dxf.unsupportedTypes;
  const keys = model.groups.flatMap((g) => g.layers.map((l) => l.key));
  const wk = keys.includes("0") ? "0" : keys[0];
  model.writeLayer = wk === undefined ? null : { key: wk, color: 7 }; // 描き足す図形の、レイヤと色
  return model;
}

/** JWC のヘッダーを、JWW のヘッダーと同じ形(レイヤグループの表示状態は 0=非表示・1=表示のみ・2=編集できる)にする。 */
export function jwcHeaderAsJww(h) {
  const st = (s) => (s && s.visible === false ? 0 : s && s.editable === false ? 1 : 2);
  return {
    ...h,
    layer_groups: (h.layer_groups ?? []).map((g) => ({
      name: g.name?.text ?? "",
      state: st(g.state),
      scale: g.scale,
      write_layer: g.write_layer,
      layers: (g.layers ?? []).map((l) => ({ name: l.name?.text ?? "", state: st(l.state) })),
    })),
  };
}

/** バイト列から、モデルを作る。読めなければ、利用者向けの文章の Error。 */
export async function loadModel(name, bytes) {
  await init();
  const isDxf = isDxfFile(name, bytes);
  if (isDxf) {
    if (isBinaryDxf(bytes)) throw new Error("バイナリ形式のDXFは開けません。CADで「ASCII形式のDXF」として保存し直してください。");
    return { model: modelFromDxf(bytes), isDxf };
  }
  if (isJwcFile(bytes)) bytes = repairJwc(bytes, readJwcDocument); // 一時点の枠に、古い値が残っている JWC を、読める形にする
  const jwc = isJwcFile(bytes), header = jwc ? jwcHeaderAsJww(readJwcHeader(bytes)) : readHeader(bytes), drawing = readDrawing(bytes);
  if (!jwc) { try { applyBlockLayers(drawing, readDocument(bytes), header); } catch { /* 付け替えられなくても、図面は開く */ } } // ブロックの中身は、置いたレイヤで表示・非表示を決める(Jw_cad と同じ。2026-12-21)
  return { model: buildModel(drawing, header), isDxf };
}
