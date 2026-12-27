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
  if (e.request.method === 'POST' && url === urlOf('share')) { e.respondWith(takeShared(e.request)); return; }
  if (!urls.has(url)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(url)) ?? fetch(e.request);
  })());
});

// Files shared from other apps on a phone. They are kept until the page picks them up, in
// openShared, main.js. The app's window reloads for this, so it adds the files it has open.
async function takeShared(request) {
  const at = Date.now(), keepIn = `shared files ${at}`;
  let files = [], sent = 1, open = 0; // sent is 1 if they can't be read, so that counts as missing
  try {
    files = (await request.formData()).getAll('files').filter((file) => file.size);
    sent = files.length;
  } catch { /* the open files are still kept */ }
  try {
    const windows = await self.clients.matchAll({ type: 'window' });
    await Promise.all(windows.map(async (client) => {
      const count = await ask(client, 'files to keep?', 2000);
      if (!count) return;
      open += count; // even if copying them takes too long, so the page can say some are missing
      await ask(client, { keepIn }, 20000);
    }));
    const cache = await caches.open(keepIn);
    for (const [i, file] of files.entries()) {
      await cache.put(urlOf(`shared/${i}`), new Response(file, { headers: { 'X-Name': encodeURIComponent(file.name) } }));
    }
  } catch { /* the page is told how many there were, and says so if some are missing */ }
  return Response.redirect(urlOf(`./?shared=${at}&files=${sent + open}`), 303);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Asks a window something. A tab the browser put to sleep doesn't answer.
function ask(client, question, patience) {
  const { port1, port2 } = new MessageChannel();
  const answer = new Promise((resolve) => { port1.onmessage = ({ data }) => resolve(data); });
  client.postMessage(question, [port2]);
  return Promise.race([answer, wait(patience)]);
}

// After the app window closed: takes over, unless another window has files open.
async function takeOverIfIdle() {
  // It may be a refresh. Let that finish loading, so it doesn't get files of both versions.
  await wait(1500);
  const others = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const answers = await Promise.all(others.map((client) => ask(client, 'in use?', 1000)));
  if (!answers.includes(true)) await self.skipWaiting();
}

self.addEventListener('message', (e) => {
  if (e.data === 'build') e.source.postMessage({ build: BUILD });
  if (e.data === 'skipWaiting') self.skipWaiting();
  if (e.data === 'closing') e.waitUntil(takeOverIfIdle());
});
