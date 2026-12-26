// Keeps a complete copy of the app in the browser, so it opens without the internet.
// build.mjs fills in these values. FILES has the SHA-256 of each file.
const BUILD = '__BUILD__';
const FILES = '__FILES__';
const CSP = '__CSP__';
const PREFIX = 'pdf-view '; // other apps on the same address have caches too
const CACHE = `${PREFIX}${BUILD} __ID__`; // the ID differs even if a version number is used twice

const urlOf = (file) => new URL(file, self.registration.scope).href;
const urls = new Set(Object.keys(FILES).map(urlOf));

async function sha256(data) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function store(cache, file, hash) {
  const url = urlOf(file);
  // Files that haven't changed since the version in use aren't downloaded again.
  let response = await caches.match(url), data = await response?.arrayBuffer();
  if (!data || await sha256(data) !== hash) {
    response = await fetch(`${url}?${hash.slice(0, 12)}`, { cache: 'reload' });
    if (!response.ok) throw new Error(`${file}: ${response.status}`);
    data = await response.arrayBuffer();
    // Right after a release, a mix of old and new files may be served. Try again later.
    if (await sha256(data) !== hash) throw new Error(`${file} is not the expected version`);
  }
  await cache.put(url, new Response(data, {
    headers: { 'Content-Type': response.headers.get('Content-Type'), 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff' },
  }));
}

// A new version waits until no window uses the old one, unless a page asks for it.
self.addEventListener('install', (e) => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  try {
    await Promise.all(Object.entries(FILES).map(([file, hash]) => store(cache, file, hash)));
  } catch (error) {
    await caches.delete(CACHE);
    throw error;
  }
})()));

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const key of await caches.keys()) {
    // The second kind is how versions before 1.0 were named.
    if (key !== CACHE && (key.startsWith(PREFIX) || /^\d{4}-\d\d-\d\d-[0-9a-f]{7}$/.test(key))) await caches.delete(key);
  }
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const { origin, pathname } = new URL(e.request.url), url = origin + pathname;
  if (!urls.has(url)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(url)) ?? fetch(e.request);
  })());
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// After the app window closed: takes over, unless another window has files open.
async function takeOverIfIdle() {
  // It may be a refresh. Let that finish loading, so it doesn't get files of both versions.
  await wait(1500);
  const others = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const answers = await Promise.all(others.map((client) => {
    const { port1, port2 } = new MessageChannel();
    const answer = new Promise((resolve) => { port1.onmessage = ({ data }) => resolve(data); });
    client.postMessage('in use?', [port2]);
    return Promise.race([answer, wait(1000)]); // a tab the browser put to sleep doesn't answer
  }));
  if (!answers.includes(true)) await self.skipWaiting();
}

self.addEventListener('message', (e) => {
  if (e.data === 'build') e.source.postMessage({ build: BUILD });
  if (e.data === 'skipWaiting') self.skipWaiting();
  if (e.data === 'closing') e.waitUntil(takeOverIfIdle());
});
