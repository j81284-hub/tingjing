// 離線快取：第一次開啟後，沒有網路也能用（獨立部署時才會啟用）
const CACHE = 'tingjing-v1';          // 介面與經文：每次部署換新
const ASR_CACHE = 'tingjing-asr-1';   // 語音模型與執行檔：很大、不常變，部署時保留
const FILES = ['./', 'index.html', 'matcher.js', 'asr-worker.js', 'data/cuv.json', 'data/phonetic.json', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== ASR_CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/asr/')) {
    // 語音模型：先用快取，沒有才下載
    e.respondWith(caches.open(ASR_CACHE).then((c) => c.match(e.request, { ignoreSearch: true }).then((hit) => hit ||
      fetch(e.request).then((res) => { if (res.ok) c.put(e.request, res.clone()); return res; }))));
    return;
  }
  // 其他檔案：先用網路（拿到新版就更新快取），離線時才用快取
  e.respondWith(fetch(e.request).then((res) => {
    const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
