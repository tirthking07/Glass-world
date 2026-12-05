const CACHE_NAME = "glassflow-shell-v1";
const SHELL_ASSETS = [
  "/",
  "/static/css/app.css",
  "/static/manifest.json",
  "/static/icons/glassflow-icon.svg",
  "/static/js/main.js",
  "/static/js/api.js",
  "/static/js/calc.js",
  "/static/js/share.js",
  "/static/js/components.js",
  "/static/js/customerView.js",
  "/static/js/ownerView.js"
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
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/print/") || event.request.method !== "GET") {
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        const clone = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
