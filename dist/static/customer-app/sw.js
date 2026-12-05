const CACHE_NAME = "glassflow-customer-v2";
const SHELL_ASSETS = [
  "/customer-app",
  "/customer-app/manifest.json",
  "/static/shared/theme.css",
  "/static/shared/api.js",
  "/static/shared/calc.js",
  "/static/shared/qr.js",
  "/static/shared/share.js",
  "/static/shared/pwa.js",
  "/static/customer-app/app.js",
  "/static/customer-app/icons/icon-192.png",
  "/static/customer-app/icons/icon-512.png",
  "/static/customer-app/icons/apple-touch-icon.png",
  "/static/customer-app/icons/icon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith("glassflow-customer-") && k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/print/") ||
    url.pathname.startsWith("/uploads/")
  ) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
