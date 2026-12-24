// エクスプローラーのサーバーに、フォルダのパスを渡して、中の図面の一覧(読むだけのアドレス。10分)をもらう。
// 初めてのときだけ、エクスプローラーのパスワードを聞く。受け取る印(30日)は、図面の一覧をもらうことにしか使えない。パスワードは保存しない。
import { EXPLORER_HOSTS } from "./config.js";
import { pickDrawingUrls } from "./remote-drop.js";

const KEY = "jww.explorer.key", USER = "jww.explorer.user";
const HOST = EXPLORER_HOSTS[0], BASE = `https://${HOST}`;
const store = {
  get: (k) => { try { return localStorage.getItem(k) ?? ""; } catch { return ""; } },
  set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* 覚えられないときは、毎回聞く */ } },
};

/** 貼り付けた文字を、パスの一覧にする(1行に1つ。前後の引用符は外す。重なりは除く)。 */
export function splitPaths(text) {
  const lines = String(text ?? "").split(/[\r\n]+/).map((s) => s.trim().replace(/^["'「『]+|["'」』]+$/g, "").trim());
  return [...new Set(lines.filter(Boolean))].slice(0, 100);
}

async function ask(path, body, key, fetchFn) {
  try {
    return await fetchFn(BASE + path, { method: "POST", cache: "no-store", credentials: "omit", headers: { "Content-Type": "application/json", ...(key ? { "X-Auth": key } : {}) }, body: JSON.stringify(body) });
  } catch {
    throw new Error("エクスプローラーにつながりません。通信を確かめて、もう一度押してください");
  }
}

/** ログインして、印をもらう。だめなときは、わけを書いた Error。 */
export async function signIn(username, password, fetchFn = fetch) {
  const r = await ask("/api/login", { username, password, scope: "jww" }, "", fetchFn);
  if (r.status === 429) throw new Error("何度も違ったため、しばらく入れません。15分ほど待ってください");
  if (!r.ok) throw new Error(r.status === 403 ? "ユーザー名かパスワードが違います" : `ログインできませんでした(${r.status})`);
  return r.text();
}

/**
 * パス(何個でも)の中の図面を集める。
 * login(前回のユーザー名) は、印が無い・切れているときに呼ばれ、{key, user} か、やめたときは null を返す。
 * @returns {Promise<{targets: {url: string, name: string}[], more: boolean} | null>} null はログインをやめたとき
 */
export async function listDrawings(paths, login, fetchFn = fetch) {
  const targets = new Map();
  let more = false, key = store.get(KEY);
  for (const path of paths) {
    let r = key ? await ask("/api/drawlist", { path }, key, fetchFn) : null;
    if (!r || r.status === 401) {
      store.set(KEY, "");
      const got = await login(store.get(USER));
      if (!got) return null;
      key = got.key;
      store.set(KEY, key);
      store.set(USER, got.user);
      r = await ask("/api/drawlist", { path }, key, fetchFn);
    }
    if (!r.ok) {
      const why = (await r.text().catch(() => "")).slice(0, 200);
      throw new Error(r.status === 502 ? "会社PCにつながらないため、共用フォルダを読めません。会社PCの電源が入っているか、確かめてください" : /[ぁ-ん]/.test(why) ? why : `フォルダを読めませんでした(${r.status})`);
    }
    const j = await r.json();
    more ||= !!j.more;
    // ほかの所から落とされたアドレスと同じ検査を通す
    for (const t of pickDrawingUrls((j.items ?? []).map((i) => BASE + i.dl).join("\n"), EXPLORER_HOSTS)) targets.set(t.url, t);
  }
  return { targets: [...targets.values()], more };
}
