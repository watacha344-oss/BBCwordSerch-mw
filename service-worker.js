// アプリの画面をオフラインでも開けるようにする。
// 記事データは search-worker.js が月ごとに 'bbc-data' へ保存するので、ここでは扱わない。
const CACHE_NAME = 'bbc-word-search-v3';
const DATA_CACHE = 'bbc-data';
const ASSETS = ['./', './index.html', './search-worker.js', './manifest.json', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME && k !== DATA_CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// ネットを先に見て、つながらなければ保存したものを返す
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || (url.origin === location.origin && url.pathname.includes('/data/'))) return;
  event.respondWith(
    fetch(req).then((res) => {
      if (res.ok || res.type === 'opaque') {
        const copy = res.clone();
        event.waitUntil(caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {}));
      }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: url.origin === location.origin }).then((r) => r || Response.error()))
  );
});
