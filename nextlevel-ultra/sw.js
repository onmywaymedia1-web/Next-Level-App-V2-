/* Self-updating cache-first service worker for Next Level Ultra */
const CACHE_NAME = "nextlevel-static-v1";
const ASSETS = [
  "/",             // root
  "/index.html",
  "/app.jsx",
  "/manifest.json",
  "/sw.js",
  // CDN assets pinned here for offline use:
  "https://cdn.tailwindcss.com",
  "https://unpkg.com/react@18/umd/react.production.min.js",
  "https://unpkg.com/react-dom@18/umd/react-dom.production.min.js",
  "https://unpkg.com/@babel/standalone/babel.min.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => (k === CACHE_NAME ? null : caches.delete(k))));
      await self.clients.claim();
    })()
  );
});

// Cache-first for all GET requests. For navigation, fall back to cached index.html.
self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  event.respondWith(
    (async () => {
      const url = new URL(request.url);

      // Try cache
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) return cached;

      try {
        const resp = await fetch(request);
        // Only cache successful, basic/opaque/cors GETs
        if (resp && (resp.status === 200 || resp.type === "opaque")) {
          // clone & store
          cache.put(request, resp.clone());
        }
        return resp;
      } catch (err) {
        // Offline fallback for navigations → index.html
        if (request.mode === "navigate" || (request.headers.get("accept") || "").includes("text/html")) {
          const fallback = await cache.match("/index.html");
          if (fallback) return fallback;
        }
        throw err;
      }
    })()
  );
});
