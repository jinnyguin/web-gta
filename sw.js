// Offline service worker for the game. Same structure as the working Vice City one:
// the app shell is cached on install, and every other same-origin file is cached the first time it loads.
// When you change the game, bump CACHE_NAME (v1 -> v2 ...) so devices download the new files.
const CACHE_NAME = 'mygame-app-v1';

// Files cached up front. Add your own files here (scripts, styles, images, sounds). Anything missing from
// this list is still cached the first time it is loaded, so the list does not have to be complete.
const PRECACHE_ASSETS = [
    '/',
    '/index.html',
    '/manifest.json'
];

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE_NAME);
        const results = await Promise.allSettled(PRECACHE_ASSETS.map(async (url) => {
            const response = await fetch(new Request(url, { cache: 'reload' }));
            if (!response.ok) throw new Error(url + ': HTTP ' + response.status);
            await cache.put(url, cleanRedirect(response));
        }));
        // the page itself must be cached, otherwise the install fails and is retried later
        if (results[0].status === 'rejected') throw results[0].reason;
    })());
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(keys.map((key) => key !== CACHE_NAME && caches.delete(key)))
        )
    );
    self.clients.claim();
});

// Hosts such as Cloudflare Pages redirect /index.html to /. Safari refuses a page load answered with a
// response that came through a redirect ("Response served by service worker has redirections"),
// so it is rebuilt as a plain response before it is stored or served.
function cleanRedirect(response) {
    if (!response.redirected) return response;
    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers
    });
}

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

    event.respondWith(
        caches.open(CACHE_NAME).then(async (cache) => {
            // Check if already in cache
            const cachedResponse =
                (await cache.match(event.request, { ignoreSearch: true })) ||
                (await cache.match(url.pathname, { ignoreSearch: true }));
            if (cachedResponse) {
                return cleanRedirect(cachedResponse);
            }

            try {
                const networkResponse = await fetch(event.request);
                if (networkResponse.status === 200) {
                    cache.put(event.request, cleanRedirect(networkResponse.clone())).catch(() => {});
                }
                return cleanRedirect(networkResponse);
            } catch (error) {
                // Only fall back to the main page for page navigations, NOT for scripts or images
                if (event.request.mode === 'navigate') {
                    const fallback =
                        (await cache.match('/index.html')) ||
                        (await cache.match('/')) ||
                        (await cache.match('./index.html'));
                    if (fallback) {
                        return cleanRedirect(fallback);
                    }
                }
                return new Response('Asset not found offline', { status: 404 });
            }
        })
    );
});
