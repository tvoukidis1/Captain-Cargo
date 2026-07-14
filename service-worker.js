// Makes the installed app usable offline. Two caches:
// - APP_CACHE: the app shell (this repo's own files) — precached on install, so the app still
//   loads with no network at all once installed.
// - RUNTIME_CACHE: everything else (Leaflet, searoute-ts, the port database, OpenStreetMap
//   tiles) — cached opportunistically as requested (cache-first), since precaching third-party
//   CDN URLs at install time would make a flaky network fail the whole install. This app still
//   needs the real internet the first time it touches a given tile/module; only what's already
//   been fetched once is available offline afterward.
const VERSION = "v1";
const APP_CACHE = `captain-cargo-app-${VERSION}`;
const RUNTIME_CACHE = `captain-cargo-runtime-${VERSION}`;

const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/styles.css",
  "./data/marnet-20km.json",
  "./js/utils.js",
  "./js/settings.js",
  "./js/ports.js",
  "./js/seca.js",
  "./js/hra.js",
  "./js/voyage-calc.js",
  "./js/vessel-classes.js",
  "./js/aisstream.js",
  "./js/vessels.js",
  "./js/dashboard.js",
  "./js/map.js",
  "./js/wizard.js",
  "./js/ship-dashboard.js",
  "./js/offer.js",
  "./js/app.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(APP_CACHE).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== APP_CACHE && k !== RUNTIME_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  const isOwnOrigin = url.origin === self.location.origin;

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((res) => {
          if (!res || res.status !== 200) return res;
          // Only cache same-origin (app shell, already precached, but covers future additions)
          // and third-party runtime assets (CDN scripts, map tiles) — opaque/basic responses
          // are fine to cache blindly since this app never sends credentials cross-origin.
          const cacheName = isOwnOrigin ? APP_CACHE : RUNTIME_CACHE;
          const copy = res.clone();
          caches.open(cacheName).then((cache) => cache.put(req, copy));
          return res;
        })
        .catch(() => cached);
    })
  );
});
