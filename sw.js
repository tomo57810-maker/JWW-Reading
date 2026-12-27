// Service Worker: ①オフラインでも開けるよう画面部品を保存 ②他のアプリ(OneDriveなど)から「共有」されたJWWを受け取る。
const CACHE = "jww-reading-v51";
const SHARED_CACHE = "jww-reading-shared";
const SHARE_PATH = "./share-target";
const SHARED_KEY = new URL("./__shared__", self.registration.scope).href;
const SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/app.css",
  "./js/app.js",
  "./js/aci.js",
  "./js/drawing.js",
  "./js/viewer.js",
  "./js/layer-panel.js",
  "./js/onedrive.js",
  "./js/onedrive-dialog.js",
  "./js/config.js",
  "./js/explorer-link.js",
  "./js/geometry.js",
  "./js/annotations.js",
  "./js/annotation-render.js",
  "./js/tools.js",
  "./js/edits.js",
  "./js/object-tool.js",
  "./js/library.js",
  "./js/pdf.js",
  "./js/app-tools.js",
  "./js/text.js",
  "./js/dxf-export.js",
  "./js/dxf-import.js",
  "./js/remote-drop.js",
  "./js/load-drawing.js",
  "./js/block-layers.js",
  "./js/jwc-fix.js",
  "./js/figure-import.js",
  "./js/batch-pdf.js",
  "./js/layer-bar.js",
  "./js/icons.js",
  "./js/ui-shell.js",
  "./js/back-guard.js",
  "./js/line-tools.js",
  "./js/line-commands.js",
  "./js/parts3d.js",
  "./js/wall-detect.js",
  "./js/wall-recognize.js",
  "./js/pipe-recognize.js",
  "./js/pipe-level.js",
  "./js/app-3d.js",
  "./js/parts-follow.js",
  "./js/wall-merge.js",
  "./js/building-set.js",
  "./js/joinery.js",
  "./js/figure.js",
  "./js/fittings3d.js",
  "./js/door-arcs.js",
  "./js/color-dialog.js",
  "./js/view3d.js",
  "./js/pipe-systems.js",
  "./js/mep-symbols.js",
  "./js/mep-equip.js",
  "./js/elec-equip.js",
  "./js/mep-build.js",
  "./js/mep-set.js",
  "./js/equip-catalog.js",
  "./js/equip3d.js",
  "./vendor/msal-browser.min.js",
  "./vendor/ezjww.mjs",
  "./vendor/three.module.min.js",
  "./vendor/three.core.min.js",
  "./vendor/OrbitControls.js",
  "./vendor/ezjww_wasm_bg.wasm",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  // 配信元(GitHub Pages)のキャッシュ(最大10分)に古い版が残っていても拾わないよう、必ずサーバーに確認して取る
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) =>
        Promise.all(
          SHELL.map(async (url) => {
            const res = await fetch(new Request(url, { cache: "reload" }));
            if (!res.ok) throw new Error(`${url} を取得できませんでした: ${res.status}`);
            await c.put(url, res);
          })
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== SHARED_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method === "POST" && url.href === new URL(SHARE_PATH, self.registration.scope).href) {
    event.respondWith(receiveShared(request));
    return;
  }
  if (request.method !== "GET" || url.origin !== location.origin) return;
  // 通信できるときは最新を取り、できないときは保存したものを使う
  event.respondWith(
    fetch(request, { cache: "no-cache" }) // 配信元のキャッシュを使わず、毎回サーバーに「更新があるか」を確認する
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(request, copy));
        }
        return res;
      })
      .catch(() => caches.match(request, { ignoreSearch: true }))
  );
});

/** 共有されたファイルを一時保存し、画面側が取り出せるようにしてから、アプリの画面へ移動する。 */
async function receiveShared(request) {
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (file && typeof file !== "string") {
      const cache = await caches.open(SHARED_CACHE);
      await cache.put(
        SHARED_KEY,
        new Response(file, { headers: { "content-type": "application/octet-stream", "x-file-name": encodeURIComponent(file.name) } })
      );
    }
  } catch (err) {
    // 受け取りに失敗しても、画面は開く(画面側で「開けませんでした」と案内する)
  }
  return Response.redirect(new URL("./?shared=1", self.registration.scope).href, 303);
}
