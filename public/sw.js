// JewelX service worker.
// The build (vite.config.js → jewelxServiceWorker) fills in VERSION and PRECACHE with every built file,
// so the whole app — every screen — opens without internet once installed.
// Data is not cached here: the app keeps it in IndexedDB (src/offline) and syncs it itself.
const VERSION = "__JX_VERSION__";
const PRECACHE = /*__JX_PRECACHE__*/ [];
const CACHE = `jewelx-${VERSION}`;
const RUNTIME = "jewelx-runtime";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)));
  // No skipWaiting here: the page asks the user before switching to a new version (see UpdatePrompt).
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== RUNTIME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const timeout = (ms) => new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  // API calls and uploads always go to the network (the app handles offline data itself).
  if (url.origin === self.location.origin && (url.pathname.startsWith("/api") || url.pathname.startsWith("/uploads"))) return;

  // Pages: the app shell. Network first (fresh deploys), cached shell when offline or the network is slow.
  if (request.mode === "navigate") {
    event.respondWith(
      Promise.race([fetch(request), timeout(4000)])
        .catch(() => caches.match("/index.html", { cacheName: CACHE }).then((r) => r || caches.match("/offline.html")))
    );
    return;
  }

  // Built files: cache first (their names change with every build).
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then((hit) => hit || fetch(request).then((res) => {
        if (res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(RUNTIME).then((c) => c.put(request, copy));
        }
        return res;
      }))
    );
    return;
  }

  // Other origins (web fonts): stale-while-revalidate.
  event.respondWith(
    caches.open(RUNTIME).then((cache) => cache.match(request).then((hit) => {
      const network = fetch(request).then((res) => {
        if (res.ok || res.type === "opaque") cache.put(request, res.clone());
        return res;
      }).catch(() => hit);
      return hit || network;
    }))
  );
});
