/*
 * Reaper Chat service worker — caches only this origin's static app shell.
 * It never caches Firebase requests, credentials or response bodies.
 *
 * Bump CACHE_VERSION whenever the static shell changes so old copies are removed.
 */
const CACHE_VERSION = "reaperchat-shell-v1.2.0";
const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./firebase-config.js",
  "./manifest.webmanifest",
  "./js/theme-init.js",
  "./js/profiles.js",
  "./js/format.js",
  "./js/icons.js",
  "./js/backend-firebase.js",
  "./js/backend-preview.js",
  "./vendor/firebase.js",
  "./assets/favicon.svg",
  "./assets/apple-touch-icon.png",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/icon-maskable-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("reaperchat-shell-") && key !== CACHE_VERSION)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // never intercept Firebase or other APIs

  if (request.mode === "navigate") {
    // Network-first for pages so a new deployment appears immediately; fall back
    // to the cached shell when offline or when the connection is unreliable.
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put("./index.html", copy));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_VERSION);
          return (await cache.match("./index.html")) ?? Response.error();
        }),
    );
    return;
  }

  // Vendor and image assets are content-stable: serve them from cache first and
  // refresh in the background. App files stay network-first so edits to
  // firebase-config.js, app.js or styles.css show up on the very next load.
  const immutableAsset =
    url.pathname.endsWith("/vendor/firebase.js") || url.pathname.includes("/assets/");

  if (immutableAsset) {
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        const cached = await cache.match(request, { ignoreSearch: true });
        const network = fetch(request)
          .then((response) => {
            if (response.ok && response.type === "basic") {
              cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(network.catch(() => null));
          return cached;
        }
        const fresh = await network;
        return fresh ?? Response.error();
      }),
    );
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok && response.type === "basic") {
          const copy = response.clone();
          event.waitUntil(
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy)),
          );
        }
        return response;
      })
      .catch(async () => {
        const cache = await caches.open(CACHE_VERSION);
        return (await cache.match(request, { ignoreSearch: true })) ?? Response.error();
      }),
  );
});
