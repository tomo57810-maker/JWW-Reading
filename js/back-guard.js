// 携帯の「戻る」(画面の端からのスワイプ)で、アプリが閉じないようにする。
// 分割画面では、戻る操作は、なぞった側ではなく「最後に触った側」のアプリに届く。隣のエクスプローラーで戻るつもりの操作で、図面が閉じていた。
// CloseWatcher は、画面に触る前でも1つ作れて、受けるたびに作り直せる(履歴を積む方法は、触る前は効かない)。ダイアログは、ブラウザが先に閉じる。
// パソコンでは使わない(Esc も届くため)。

/** 携帯・タブレットか。 */
export const isPhone = (nav) => nav.maxTouchPoints > 0 && !/Windows|Macintosh|CrOS/.test(nav.userAgent);

/** 戻る操作を受け止める。onBack は、開いているメニューなどを閉じる処理。 */
export function setupBackGuard(onBack, win = window) {
  if (typeof win.CloseWatcher !== "function" || !isPhone(win.navigator)) return false;
  let watcher = null, escAt = 0;
  const arm = () => {
    if (watcher) return;
    const w = (watcher = new win.CloseWatcher());
    w.onclose = () => {
      if (watcher === w) watcher = null;
      arm();
      if (Date.now() - escAt > 200) onBack(); // キーボードの Esc は、画面の側で処理している
    };
  };
  win.addEventListener("keydown", (ev) => { if (ev.key === "Escape") escAt = Date.now(); }, true);
  win.addEventListener("pageshow", (ev) => { if (ev.persisted) { watcher?.destroy(); watcher = null; arm(); } });
  arm();
  return true;
}
