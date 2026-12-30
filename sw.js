/* BuscaSKU — Service Worker Offline-First (PWA) */
const STATIC_CACHE = "buscasku-static-v110";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./css/style.css",
  "./js/app.js",
  "./separacao.html",
  "./css/separacao.css",
  "./js/separacao.js",
  "./gerador.html",
  "./css/gerador.css",
  "./js/gerador.js",
  "./combos-loja.html",
  "./ruptura-loja.html",
  "./cronograma.html",
  "./cronograma-data.js",
  "./sobre.html",
  "./css/sobre.css",
  "./js/sobre.js",
  "./js/firebase-config.js",
  "./js/sync-firebase.js",
  "./js/analytics.js",
  "./js/parser.js",
  "./js/qrcode.js",
  "./js/barcode.js",
  "./catalogo.js",
  "./logo.svg",
  "./manifest.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== STATIC_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // Fotos cross-origin (ex.: CDN Centauro) ficam sob o cache HTTP nativo do navegador:
  // salvar respostas opacas no Cache Storage infla a cota do site (~7 MB por imagem no Chrome).
  // Apenas requisições da própria origem
  if (url.origin !== self.location.origin) return;

  // Network-first para HTML, CSS, JS e catálogo (sempre atualizado quando online, 100% offline no estoque)
  const isNavOrData =
    req.mode === "navigate" ||
    url.pathname.endsWith("/") ||
    url.pathname.endsWith(".html") ||
    url.pathname.endsWith(".css") ||
    url.pathname.endsWith(".js");

  if (isNavOrData) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(req, copy).catch(() => {}));
          }
          return res;
        })
        .catch(() =>
          caches
            .match(req, { ignoreSearch: true })
            .then((hit) => hit || caches.match("./index.html"))
        )
    );
    return;
  }

  // Stale-While-Revalidate para CSS, JS, SVG e manifest
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(req, copy).catch(() => {}));
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification.data && event.notification.data.url) || "./separacao.html";
  const sepSlug = "separacao.html".replace(/\.html$/i, "");
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if (client.url && client.url.includes(sepSlug) && "focus" in client) {
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
