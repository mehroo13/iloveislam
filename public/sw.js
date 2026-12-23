// I Love Islam — Advanced Service Worker v3.2.0 (website sync of
// app v2.0's v3.0.12 worker + website v3.1.1 cache lineage: cache
// names v14 so this worker installs over both; pack/model caches
// preserved by name in the activate handler below).
// Offline-first PWA for the single-purpose Hifz app (rebrand 2026-11-21).
//
// Offline coach (§15.10): the coach model (Tilawa, hosted on tilawa.dev,
// downloaded through the Cache API) and the ONNX runtime WASM are cached
// by the SDK itself in the `tilawa-models` Cache API cache (v3.0.10: the
// worker no longer keeps its own copy), and the Quran proxy responses are
// cached for 7 days (Quran text never changes). After one online recitation
// — which downloads the model — plus "Save surahs for offline use" on My Progress,
// the coach works in airplane mode: pages, surah text and model all come
// from cache. Voice Search still needs the network (browser speech
// recognition); the page says so.
//
// v3.0.5 (2026-11-28): cache names bumped v6 → v7 so the new worker
// installs on every phone that still has an older worker. Same reason
// as v3.0.4: the f0be052 restore-landing fix (Juz 27 overshoot, Class A
// flash, stuck restore) would otherwise never reach resumed PWA
// sessions — no new worker installs, so skipWaiting/clients.claim and
// the "Update available" banner never fire. This bump is the delivery
// vehicle for that fix: same behaviour as v3.0.4, only the version and
// cache names change.
//
// v3.0.6 (2026-11-29): cache names bumped v7 → v8, same reason — the
// sheet-jump fix (tapping a Surah/Juz in the home reader sheet landed
// on the previous row's tail) must reach resumed PWA sessions too.
//
// v3.0.7 (2026-12-01): cache names bumped v8 → v9, same reason — the
// new brand logo (gradient heart with الله + heartbeat pulse, replacing
// the dark-green star/book mark) must reach resumed PWA sessions too:
// /logo.svg, /logo.png, /logo2.png, /favicon.png, /icon-*.png and
// /apple-touch-icon.png are all precached, so without this bump an
// installed session would keep showing the old logo indefinitely.
//
// v3.0.8 (2026-12-01): cache names bumped v9 → v10, same reason — the
// audio bypass below must reach resumed PWA sessions too. Audio/media
// requests are no longer intercepted at all: the old default branch
// routed recitation MP3s (verses.quran.com, Range requests) through
// staleWhileRevalidate, whose fetch() + synthetic-503 fallback turned
// a slow/failed fetch into a format error on the <audio> element and
// killed Listen/Play outright. Audio streams natively now and is
// never cached. Logo precache entries unchanged.
// v3.0.10 (2026-12-11, v1.7, B-6): cache names bumped v11 → v12, same
// reason as before (must reach resumed sessions). Two recognition
// fixes: (a) the SDK's `tilawa-models` Cache API cache is now in the
// activate handler's preserved list — every previous version deleted
// it on each SW bump, forcing a fresh 68 MB full-model download on
// the next mic use; (b) the SW no longer keeps its own copy of model
// bytes (`hifz-model-v11` is deleted by this activation): the SDK's
// Cache API is the single store, so model requests pass straight
// through the worker untouched. The SW never registers in the
// Capacitor app (latent in-app, real on the website) — fixed here
// regardless, so the website copy stays correct.
//
// v3.0.9 (2026-12-09, Capacitor app only): cache names bumped v10 → v11,
// same reason as before (must reach resumed sessions). Two Capacitor fixes:
// (a) DOCUMENT RESPONSES ARE NEVER CACHED. Capacitor's local server
// answers every extensionless route (/hifz/recite, /hifz/test, …) with
// the home page (index.html); networkFirst used to cache that home HTML
// under the feature URL, so the cache served home for every feature
// (cache poisoning — every tap bounced home). Documents now go through
// networkOnlyDocuments: fetch, return, never cache; on failure fall
// back to the precached .html copy, then the offline page. RSC payloads
// (?_rsc=) still use networkFirst — they are versioned per build and
// safe to cache.
// (b) INSTALL PRECACHE fetches each tool route's .html file and stores
// it under the extensionless request URL (cache.addAll used to fetch
// /hifz/recite and store home HTML under it — the same poisoning at
// install time). The .html file is the real page in the bundle.
const CACHE_VERSION = 'hifz-v3.2.0';
const STATIC_CACHE = 'hifz-static-v14';
const DYNAMIC_CACHE = 'hifz-dynamic-v14';
const API_CACHE = 'hifz-api-v14';
const IMAGE_CACHE = 'hifz-images-v14';
// The Tilawa SDK's own Cache API cache ('tilawa-models'). NOT owned
// by this worker — listed in the activate preserved list ONLY, so a
// worker update never wipes the cached model. The worker's old
// duplicate model caches (hifz-model-v11/v13) are deliberately NOT
// preserved: this activation deletes the stale duplicate copies.
const TILAWA_MODELS_CACHE = 'tilawa-models';
const OFFLINE_URL = '/offline.html';

// ==================== CACHE STRATEGIES FOR THE HIFZ APP ====================
// Network First — I Love Islam pages are dynamic (Quran text comes from the API).
const NETWORK_FIRST_ROUTES = [
  '/hifz',
  '/hifz/recite',
  '/hifz/test',
  '/hifz/search',
  '/hifz/plans',
  '/hifz/my-progress',
  '/hifz/challenges',
  '/hifz/juz-amma',
];

// All Hifz routes combined — every tool route, not just the 8 that
// were here: the install precache (v3.0.9) fetches each one's .html
// file, and the networkOnlyDocuments fallback serves it offline.
const ALL_TOOL_ROUTES = [
  ...NETWORK_FIRST_ROUTES,
  '/hifz/mistakes',
  '/hifz/memorize',
  '/hifz/goals',
  '/hifz/bookmarks',
  '/hifz/settings',
  '/hifz/mushaf',
];

// Static assets to precache on install
const PRECACHE_ASSETS = [
  '/',
  '/offline.html',
  '/manifest.json',
  '/favicon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-192-maskable.png',
  '/icon-512-maskable.png',
  '/apple-touch-icon.png',
  '/logo.svg',
  '/logo.png',
  '/logo2.png',
];

// API endpoints to cache with expiry — the Hifz app's Quran proxy only.
const CACHEABLE_API_PATTERNS = [
  '/api/quran',
];

// API cache expiry (in milliseconds) — Quran text never changes, so the
// proxy responses stay usable offline for 7 days; networkFirstWithExpiry
// returns even an expired entry when offline rather than nothing.
const API_CACHE_EXPIRY = 7 * 24 * 60 * 60 * 1000; // 7 days

// Coach model assets (§15.10): the Tilawa model + reference + ONNX
// runtime WASM. v3.0.10 (B-6): the SDK's Cache API (`tilawa-models`)
// is the SINGLE store for these bytes — the worker deliberately does
// NOT cache them any more (the old cacheFirst into `hifz-model-v11`
// held a second ~68 MB copy of the full tier). Model requests pass
// straight through below, so the SDK's put/get is the only copy and
// the activate handler (which preserves `tilawa-models`) can never
// wipe a model the coach is using.
function isModelRequest(url) {
  if (url.hostname.includes('tilawa.dev')) return true;
  if (url.pathname.startsWith('/tilawa/')) return true;
  if (url.hostname.includes('cdn.jsdelivr.net') && url.pathname.includes('onnxruntime')) return true;
  if (/\.onnx$/i.test(url.pathname)) return true;
  return false;
}


// v3.0.11 (v1.21): mushaf pack fonts (Quran Foundation CDN) and
// glyph by_page data are cached authoritatively by the app itself
// (ili-mushaf-fonts-v1 / ili-mushaf-data-v1, checksummed). The
// worker used to double-cache both (~260 MB written for a 101 MB
// pack, never deleted by pack delete). Bypass interception for
// exactly those two streams — NOT blanket /api/quran, which the
// reader's offline text still uses.
function isPackRequest(url) {
  if (url.hostname === 'verses.quran.foundation') return true;
  if (
    url.pathname.includes('/api/quran/verses/by_page/') &&
    url.searchParams.has('mushaf') &&
    (url.searchParams.get('word_fields') || '').includes('code_v2')
  ) return true;
  return false;
}

// One-time cleanup of the duplicates older workers stored.
async function purgePackDuplicates() {
  for (const name of [STATIC_CACHE, API_CACHE]) {
    try {
      const cache = await caches.open(name);
      for (const req of await cache.keys()) {
        if (isPackRequest(new URL(req.url))) await cache.delete(req);
      }
    } catch (e) { /* cache absent */ }
  }
}

// ==================== INSTALL EVENT ====================
self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all([
      // Cache static assets
      caches.open(STATIC_CACHE).then((cache) => {
        return cache.addAll(PRECACHE_ASSETS);
      }),
      // Pre-cache all tool routes — v3.0.9: fetch the .html file for
      // each route and store it under the extensionless request URL.
      // cache.addAll(ROUTES) used to fetch /hifz/recite and store the
      // home page (what Capacitor's local server returns for any
      // extensionless path) under the feature URL — install-time
      // cache poisoning. The .html file IS the real page.
      caches.open(DYNAMIC_CACHE).then(async (cache) => {
        for (const route of ALL_TOOL_ROUTES) {
          try {
            let res = await fetch(route + '.html');
            // Website adapter: the Next server has no .html files —
            // the extensionless route IS the real page there (only
            // Capacitor's local server answers it with home).
            if (!res.ok && self.location.hostname !== 'localhost') res = await fetch(route);
            if (res.ok) await cache.put(route, res);
          } catch (err) {
            console.log('Tool route failed to precache:', route, err);
          }
        }
      }),
    ])
  );
  self.skipWaiting();
});

// ==================== ACTIVATE EVENT ====================
self.addEventListener('activate', (event) => {
  // Preserved caches — AUDIT THIS LIST ON EVERY SW BUMP (B-6): any
  // cache the app still needs must be named here, or activation
  // deletes it. `tilawa-models` is the Tilawa SDK's Cache API cache
  // (NOT owned by this worker); the worker's own old duplicate model
  // cache `hifz-model-v11` is deliberately absent, so this
  // activation deletes that stale second copy of the model bytes.
  // v3.0.11 (v1.21): the app's own mushaf pack caches are preserved
  // too — activation must never wipe downloaded offline Qurans.
  // v1.25 audit: EVERY app-owned pack cache is preserved —
  // mushaf fonts, mushaf data (glyph/Nastaleeq), reader page
  // text, and downloaded audio packs (ili-audio-packs-v1 was
  // missing: an SW update deleted downloaded audio while its
  // metadata remained).
  const currentCaches = [STATIC_CACHE, DYNAMIC_CACHE, API_CACHE, IMAGE_CACHE, TILAWA_MODELS_CACHE,
    'ili-mushaf-fonts-v1', 'ili-mushaf-data-v1', 'ili-reader-pages-v1', 'ili-audio-packs-v1'];
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => !currentCaches.includes(name))
          .map((name) => caches.delete(name))
      );
    }).then(() => purgePackDuplicates()).then(() => {
      // Notify all clients that SW is updated
      self.clients.matchAll().then((clients) => {
        clients.forEach((client) => {
          client.postMessage({ type: 'SW_UPDATED', version: CACHE_VERSION });
        });
      });
    })
  );
  self.clients.claim();
});

// ==================== FETCH EVENT ====================
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Skip non-GET requests
  if (event.request.method !== 'GET') return;

  // Skip chrome-extension, analytics, ads
  if (url.protocol === 'chrome-extension:') return;
  if (url.hostname.includes('google-analytics') || url.hostname.includes('googletagmanager')) return;
  if (url.hostname.includes('pagead2.googlesyndication.com')) return;
  if (url.hostname.includes('doubleclick.net')) return;

  // Audio / media — NEVER intercept. Recitation MP3s stream from
  // verses.quran.com through the <audio> element (Range requests);
  // routing them through the worker's fetch() + synthetic-503
  // fallback turned a slow/failed fetch into a format error on the
  // media element and killed Listen/Play outright (2026-12-01).
  // Let the media pipeline fetch natively; audio is never cached.
  if (
    event.request.destination === 'audio' ||
    event.request.destination === 'video' ||
    event.request.headers.has('range') ||
    url.hostname.includes('verses.quran.com') ||
    url.hostname.includes('audio.qurancdn.com')
  ) {
    return;
  }

  // Coach model files (Tilawa model + reference + ONNX WASM) — NEVER
  // intercept (v3.0.10, B-6). The SDK caches these bytes itself in
  // the `tilawa-models` Cache API cache, which is the single store;
  // routing them through the worker would store a second copy and
  // could serve a stale one. Let the fetch go to the network / the
  // bundled localhost server untouched, and let the SDK decide.
  if (isModelRequest(url)) {
    return;
  }

  // Mushaf pack fonts + glyph data — NEVER intercept (v3.0.11):
  // the app caches are authoritative and checksummed.
  if (isPackRequest(url)) {
    return;
  }

  // Handle API requests — Network First with cache fallback + expiry
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(networkFirstWithExpiry(event.request));
    return;
  }

  // Handle external API requests (aladhan, etc.)
  if (url.hostname.includes('aladhan.com') || url.hostname.includes('api.')) {
    event.respondWith(networkFirstWithExpiry(event.request));
    return;
  }

  // Handle images — Cache First
  if (isImageRequest(event.request)) {
    event.respondWith(cacheFirstForImages(event.request));
    return;
  }

  // Handle static assets (JS, CSS, fonts) — Cache First
  if (isStaticAsset(url)) {
    event.respondWith(cacheFirst(event.request, STATIC_CACHE));
    return;
  }

  // Handle Network First Hifz routes — v3.0.9: documents are never
  // cached (see networkOnlyDocuments). Capacitor's local server
  // answers these with the home page; caching that under the feature
  // URL poisoned the cache and bounced every tap home.
  if (NETWORK_FIRST_ROUTES.some((route) => url.pathname === route || url.pathname.startsWith(route + '/'))) {
    event.respondWith(networkOnlyDocuments(event.request));
    return;
  }

  // Handle navigation requests (HTML pages) — v3.0.9: never cached.
  if (event.request.headers.get('accept')?.includes('text/html')) {
    event.respondWith(networkOnlyDocuments(event.request));
    return;
  }

  // App Router RSC payloads (?_rsc=) — Network First. These carry the
  // app tree for client-side navigations; the old stale-while-revalidate
  // default could hand the router a days-old tree (e.g. the old site
  // header above the reader).
  if (url.searchParams.has('_rsc')) {
    event.respondWith(networkFirst(event.request));
    return;
  }

  // Default — Stale While Revalidate
  event.respondWith(staleWhileRevalidate(event.request));
});

// ==================== CACHING STRATEGIES ====================

// Cache First — serve from cache, only fetch if not cached
async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    // Return offline page for HTML requests
    if (request.headers.get('accept')?.includes('text/html')) {
      return caches.match(OFFLINE_URL);
    }
    return new Response('Offline', { status: 503 });
  }
}

// Network Only for documents — v3.0.9 (Capacitor). Fetch and return,
// NEVER cache the response: in the packaged app Capacitor's local
// server answers every extensionless route with the home page, and
// caching that under the feature URL poisoned the cache (every tap
// bounced home). Documents live in the bundle anyway — the local
// server serves them — so there is nothing to gain by caching them.
// On a real network failure, fall back to the precached .html copy
// (stored under the extensionless URL at install), then the offline
// page. RSC payloads (?_rsc=) do NOT go through here — they keep
// networkFirst, which caches them versioned per build.
async function networkOnlyDocuments(request) {
  try {
    return await fetch(request);
  } catch (error) {
    const cached = await caches.match(request);
    if (cached) return cached;

    if (request.headers.get('accept')?.includes('text/html')) {
      return caches.match(OFFLINE_URL);
    }
    return new Response(JSON.stringify({ offline: true, message: 'You are offline' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

// Network First — try network, fallback to cache
async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(DYNAMIC_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    const cached = await caches.match(request);
    if (cached) return cached;

    if (request.headers.get('accept')?.includes('text/html')) {
      return caches.match(OFFLINE_URL);
    }
    return new Response(JSON.stringify({ offline: true, message: 'You are offline' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

// Network First with Expiry — for API responses
async function networkFirstWithExpiry(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(API_CACHE);
      // Store with timestamp header
      const headers = new Headers(response.headers);
      headers.set('sw-cache-timestamp', Date.now().toString());
      const cachedResponse = new Response(await response.clone().blob(), {
        status: response.status,
        statusText: response.statusText,
        headers: headers,
      });
      cache.put(request, cachedResponse);
    }
    return response;
  } catch (error) {
    // Try cache with expiry check
    const cached = await caches.match(request);
    if (cached) {
      const timestamp = cached.headers.get('sw-cache-timestamp');
      if (timestamp) {
        const age = Date.now() - parseInt(timestamp);
        if (age < API_CACHE_EXPIRY) {
          return cached;
        }
      }
      // Return even expired cache when offline (better than nothing)
      return cached;
    }
    return new Response(JSON.stringify({ offline: true, message: 'You are offline — showing cached data' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

// Cache First for Images
async function cacheFirstForImages(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(IMAGE_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    // Return a transparent 1x1 pixel as fallback
    return new Response(
      'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
      { headers: { 'Content-Type': 'image/svg+xml' } }
    );
  }
}

// Stale While Revalidate — v3.0.9: never cache a document response
// (same Capacitor poisoning as networkFirst — see networkOnlyDocuments).
async function staleWhileRevalidate(request) {
  const cached = await caches.match(request);
  const isDocument = request.headers.get('accept')?.includes('text/html');
  const fetchPromise = fetch(request).then((response) => {
    if (response.ok && !isDocument) {
      const cache = caches.open(DYNAMIC_CACHE);
      cache.then((c) => c.put(request, response.clone()));
    }
    return response;
  }).catch(() => cached || new Response('Offline', { status: 503 }));

  return cached || fetchPromise;
}

// ==================== HELPERS ====================

function isImageRequest(request) {
  const url = new URL(request.url);
  return (
    request.destination === 'image' ||
    /\.(png|jpg|jpeg|gif|webp|svg|ico|avif)$/i.test(url.pathname) ||
    url.pathname.startsWith('/optimized/')
  );
}

function isStaticAsset(url) {
  return (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/_next/image') ||
    /\.(js|css|woff|woff2|ttf|eot)$/i.test(url.pathname)
  );
}

// ==================== BACKGROUND SYNC ====================
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-data') {
    event.waitUntil(syncCachedData());
  }
  if (event.tag === 'newsletter-sync') {
    event.waitUntil(syncNewsletterSubscriptions());
  }
});

async function syncCachedData() {
  // Refresh Hifz data and other dynamic data
  try {
    const clients = await self.clients.matchAll();
    
    // Refresh API caches
    const apiCache = await caches.open(API_CACHE);
    const apiRequests = await apiCache.keys();
    
    for (const request of apiRequests) {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const headers = new Headers(response.headers);
          headers.set('sw-cache-timestamp', Date.now().toString());
          const cachedResponse = new Response(await response.blob(), {
            status: response.status,
            statusText: response.statusText,
            headers: headers,
          });
          await apiCache.put(request, cachedResponse);
        }
      } catch (e) {
        // Skip failed refreshes
      }
    }

    // Notify clients that data was refreshed
    clients.forEach((client) => {
      client.postMessage({ type: 'DATA_REFRESHED' });
    });
  } catch (error) {
    console.log('Background sync failed:', error);
  }
}

async function syncNewsletterSubscriptions() {
  const cache = await caches.open('newsletter-queue');
  const requests = await cache.keys();
  for (const request of requests) {
    try {
      const response = await fetch(request);
      if (response.ok) {
        await cache.delete(request);
      }
    } catch (error) {
      console.log('Failed to sync newsletter subscription');
    }
  }
}

// ==================== PUSH NOTIFICATIONS ====================
// NOTE: no push subscription exists anywhere in the app — nothing ever
// subscribes, so this handler never fires. Reminders are local only
// (SHOW_REMINDER above). This handler is kept only so a future, explicitly
// approved push feature would have somewhere to land; it is not wired up.
self.addEventListener('push', (event) => {
  if (!event.data) return;

  let data;
  try {
    data = event.data.json();
  } catch (e) {
    data = { title: 'I Love Islam', body: event.data.text() };
  }

  const options = {
    body: data.body || '',
    icon: '/icon-192.png',
    badge: '/favicon.png',
    vibrate: [100, 50, 100],
    data: {
      url: data.url || '/',
      dateOfArrival: Date.now(),
    },
    actions: data.actions || [],
    tag: data.tag || 'hifz-notification',
    renotify: true,
  };

  event.waitUntil(
    self.registration.showNotification(data.title || 'I Love Islam', options)
  );
});

// Handle notification click
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const url = event.notification.data?.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      // Focus existing window if available
      for (const client of clients) {
        if (client.url.includes(url) && 'focus' in client) {
          return client.focus();
        }
      }
      // Open new window
      return self.clients.openWindow(url);
    })
  );
});

// ==================== MESSAGE HANDLER ====================
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  // Local reminders (opt-in only, no push, no server): the app shell
  // (PWAProvider) checks the stored goals while the app is open and
  // asks the worker to show the notification at the goal's reminder
  // time. The worker is the one that calls showNotification, so the
  // reminder appears as a system notification. Each goal fires at most
  // once a day — the page tracks that, not the worker.
  if (event.data?.type === 'SHOW_REMINDER') {
    const title = event.data.title || 'Time to practise your Hifz';
    event.waitUntil(
      self.registration.showNotification(title, {
        body: event.data.body || '',
        icon: '/icon-192.png',
        badge: '/favicon.png',
        vibrate: [100, 50, 100],
        tag: event.data.goalId ? `hifz-reminder-${event.data.goalId}` : 'hifz-reminder',
        renotify: true,
        data: {
          url: event.data.url || '/hifz/goals',
          dateOfArrival: Date.now(),
        },
      })
    );
  }
  if (event.data?.type === 'CACHE_TOOL') {
    // Cache a specific tool page on demand
    const toolUrl = event.data.url;
    if (toolUrl) {
      caches.open(DYNAMIC_CACHE).then((cache) => {
        cache.add(toolUrl).catch(() => {});
      });
    }
  }
  if (event.data?.type === 'CLEAR_API_CACHE') {
    caches.delete(API_CACHE);
  }
});
