/**
 * Makes the employee website installable and shows a clear page without internet.
 * It keeps only files that everyone gets: the program (its file names change with every version)
 * and the offline page. Answers of the API are never kept, because they are personal, and the page
 * itself is always asked from the server first, so a new version is used at once.
 */
const CACHE = 'attendance-v1';
const BASICS = ['/offline.html', '/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASICS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/offline.html')));
    return;
  }
  if (BASICS.includes(url.pathname)) {
    event.respondWith(fetch(request).catch(() => caches.match(request)));
    return;
  }
  if (!url.pathname.startsWith('/assets/')) return; // the API and everything else: straight to the server
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const kept = await cache.match(request);
      if (kept) return kept;
      const answer = await fetch(request);
      if (answer.ok) {
        const all = await cache.keys();
        if (all.length > 150) await Promise.all(all.filter((r) => !BASICS.includes(new URL(r.url).pathname)).map((r) => cache.delete(r))); // files of old versions
        await cache.put(request, answer.clone());
      }
      return answer;
    })
  );
});
