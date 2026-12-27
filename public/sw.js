// Offline support: serve from cache first, refresh in the background.
// The page itself is network-first so a new deployment is picked up when online.
const CACHE = 'from-scratch-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'precache') return;
  event.waitUntil(precache(event.data));
});

// With `missing`, only files that are not there yet; a few at a time, as asset collections are large.
async function precache({ urls, missing }) {
  const cache = await caches.open(CACHE);
  const have = new Set(missing ? (await cache.keys()).map((r) => r.url) : []);
  const todo = urls.filter((u) => !have.has(u));
  const work = async () => {
    for (let u = todo.pop(); u; u = todo.pop()) await cache.add(u).catch(() => undefined);
  };
  await Promise.all(Array.from({ length: 6 }, work));
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  // The page keeps the large voice files itself, see src/speech/voices.ts.
  if (new URL(request.url).pathname.includes('/voices/')) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(request, { ignoreSearch: true, ignoreVary: true });
      const fresh = fetch(request).then((res) => {
        if (res.ok) cache.put(request, res.clone());
        return res;
      });
      if (request.mode === 'navigate') return fresh.catch(() => cached ?? Response.error());
      if (cached) {
        event.waitUntil(fresh.catch(() => undefined));
        return cached;
      }
      return fresh;
    })(),
  );
});
