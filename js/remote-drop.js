// 別の窓(分割画面のエクスプローラー)から、ファイルではなく「ファイルのアドレス」が落とされたときの受け取り。
// 取りに行ってよいのは、config.js の EXPLORER_HOSTS にある接続先の、図面用アドレス(/api/dfile/…、署名つき・10分・読むだけ)だけ。
// 落とされた文字列は、外から来たデータなので、ほかのアドレスは取りに行かない。

const DRAWING_RE = /\.(jww|jwc|dxf)$/i;

/**
 * 落とされたもの(文字列。アドレスの並び・文章・HTMLのどれでもよい)から、取りに行ってよい図面のアドレスを、重なりを除いて、すべて選ぶ。
 * 端末によって、どの形式でアドレスが渡るかが違うため、文字列の中のhttpsのアドレスを、すべて調べる。
 */
export function pickDrawingUrls(text, allowedHosts) {
  const out = new Map();
  const found = String(text ?? "").match(/https:\/\/[^\s"'<>]+/g) ?? [];
  for (const line of found) {
    let u;
    try {
      u = new URL(line);
    } catch {
      continue;
    }
    if (u.username || u.password) continue;
    if (!allowedHosts.includes(u.hostname.toLowerCase())) continue;
    const m = /^\/api\/dfile\/([A-Za-z0-9_-]{16,64})\/([^/]+)$/.exec(u.pathname);
    if (!m) continue;
    let name;
    try {
      name = decodeURIComponent(m[2]);
    } catch {
      continue;
    }
    if (!DRAWING_RE.test(name)) continue;
    // 問い合わせ部分(?open=…)は、別の用途の印。取りに行くときは付けない
    const url = `${u.origin}${u.pathname}`;
    if (!out.has(url)) out.set(url, { url, name });
  }
  return [...out.values()];
}

/** 最初の1つ。なければ null。 */
export const pickDrawingUrl = (text, allowedHosts) => pickDrawingUrls(text, allowedHosts)[0] ?? null;

/**
 * エクスプローラーが、選んだものの場所として渡した一覧(x-fb-paths)のうちの、図面の数と、フォルダの有無と、その場所。
 * 届いたアドレスの数と比べて、一部しか届いていないことに気づくため。
 */
export function countDragged(pathsJson, kindsJson) {
  const list = (t) => {
    try {
      const v = JSON.parse(t);
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  };
  const kinds = list(kindsJson), all = list(pathsJson).map(String);
  const drawings = all.filter((p, i) => !kinds[i] && DRAWING_RE.test(p));
  return { drawings: drawings.length, folder: kinds.includes(true), paths: all.filter((p, i) => kinds[i] || DRAWING_RE.test(p)) }; // paths: フォルダと図面だけ
}

/** アドレスだけを持ち、中身は要るときに取りに行く「図面」。File と同じ name・arrayBuffer() を持つ。たくさんの中から数枚だけ使うとき、全部を取らずに済む。 */
export function remoteDrawing(target, fetchFn = fetch) {
  let got = null;
  const load = () => (got ??= fetchDrawing(target, fetchFn));
  return {
    name: target.name,
    remote: true,
    load, // File にして返す
    /** 先に取り始める(失敗は、arrayBuffer() のときに出す)。 */
    prepare: () => void load().catch(() => {}),
    /** 一度読んだら、中身を手放す(たくさん読んでも、メモリをためない)。 */
    arrayBuffer: async () => {
      try {
        return await (await load()).arrayBuffer();
      } finally {
        got = null;
      }
    },
  };
}

/** 何が渡されたかを、利用者(と開発者)が見て分かる短い文章にする。 */
export function describePayload(types, texts) {
  const parts = Object.entries(texts).filter(([, v]) => v).map(([k, v]) => `${k}=「${String(v).replace(/\s+/g, " ").slice(0, 100)}」`);
  return `受け取った形式: ${types.length ? types.join(", ") : "なし"}${parts.length ? " / " + parts.join(" ") : ""}`;
}

/** 図面のアドレスから、Fileを作る。失敗は、利用者向けの文章の Error にする。 */
export async function fetchDrawing({ url, name }, fetchFn = fetch) {
  let res;
  try {
    res = await fetchFn(url, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
  } catch {
    throw new Error("エクスプローラーに接続できません。ネットワークを確かめ、エクスプローラーの画面を更新してから、もう一度ドラッグしてください");
  }
  if (res.status === 403 || res.status === 404) {
    throw new Error("このアドレスは、期限が切れたか、無効です(10分で切れます)。エクスプローラーの画面を更新(再読み込み)してから、もう一度ドラッグしてください");
  }
  if (!res.ok) throw new Error(`エクスプローラーから取得できませんでした(${res.status})`);
  return new File([await res.arrayBuffer()], name);
}
