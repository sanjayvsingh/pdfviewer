// Keeps a complete copy of the app in the browser, so it opens without a server.
// update.cmd fills in these two values.
const BUILD = '__BUILD__';
const FILES = '__FILES__';

self.addEventListener('install', (e) => e.waitUntil((async () => {
  const cache = await caches.open(BUILD);
  await cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })));
  await self.skipWaiting();
})()));

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const key of await caches.keys()) if (key !== BUILD) await caches.delete(key);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || !FILES.includes(url.pathname)) return;
  e.respondWith((async () => {
    const cache = await caches.open(BUILD);
    return (await cache.match(url.pathname)) ?? fetch(e.request);
  })());
});

self.addEventListener('message', (e) => {
  if (e.data === 'build') e.source.postMessage({ build: BUILD });
});
