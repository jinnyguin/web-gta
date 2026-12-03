// Basic offline service worker: caches the whole site so the game runs without a connection.
// The file list between the PRECACHE markers is filled in by build-precache.js (or edit it by hand).

// PRECACHE-START
const CACHE_NAME = 'game-cache-v2';
const PRECACHE = [
  '/',
  '/index.html'
];
// PRECACHE-END

// Hosts such as Cloudflare Pages redirect /index.html to /. A response that came through a redirect
// cannot be used to answer a page load, so rebuild it as a plain response.
function cleanRedirect(response) {
  if (!response.redirected) return response;
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // add each file separately so one missing file does not break the install
      Promise.allSettled(PRECACHE.map(async (url) => {
        const response = await fetch(new Request(url, { cache: 'reload' }));
        if (!response.ok) throw new Error(url + ': HTTP ' + response.status);
        await cache.put(url, cleanRedirect(response));
      }))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

// Audio and video ask for byte ranges; answer them from the cached full file.
async function rangeResponse(request, response) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
  if (!match || response.status !== 200) return response;
  const blob = await response.blob();
  let start = match[1] === '' ? blob.size - Number(match[2]) : Number(match[1]);
  let end = match[1] === '' || match[2] === '' ? blob.size - 1 : Math.min(Number(match[2]), blob.size - 1);
  if (!(start >= 0 && start <= end)) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${blob.size}` } });
  }
  const headers = new Headers(response.headers);
  headers.set('Content-Range', `bytes ${start}-${end}/${blob.size}`);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(blob.slice(start, end + 1), { status: 206, statusText: 'Partial Content', headers });
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request, { ignoreSearch: true });

    // Update the cached copy in the background whenever the network is reachable.
    const refresh = fetch(request)
      .then((response) => {
        if (response.status === 200 && response.type === 'basic' && !request.headers.has('range')) {
          cache.put(request, cleanRedirect(response.clone())).catch(() => {});
        }
        return response;
      })
      .catch(() => null);

    if (cached) {
      event.waitUntil(refresh);
      return cleanRedirect(await rangeResponse(request, cached));
    }

    const response = await refresh;
    if (response) return cleanRedirect(response);

    // Offline and not cached: for page loads fall back to the app shell.
    if (request.mode === 'navigate') {
      const shell = (await cache.match('/')) || (await cache.match('/index.html'));
      if (shell) return cleanRedirect(shell);
    }
    return new Response('Offline and not cached', { status: 503, statusText: 'Service Unavailable' });
  })());
});
