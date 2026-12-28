/*
 * Reaper Chat service worker — caches only this origin's static app shell.
 * It never caches Firebase requests, credentials or response bodies.
 *
 * Bump CACHE_VERSION whenever the static shell changes so old copies are removed.
 */
const CACHE_VERSION = "reaperchat-shell-v1.4.1";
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
      .then(async (cache) => {
        // Fetch the shell without HTTP-cache reuse so a newly deployed worker
        // never populates its fresh cache with an older app.js/styles/index.html.
        await Promise.all(
          APP_SHELL.map(async (entry) => {
            const url = new URL(entry, self.registration.scope);
            const response = await fetch(url, { cache: "no-store" });
            if (!response.ok || response.type !== "basic") {
              throw new Error(`Shell asset failed: ${entry} (${response.status})`);
            }
            await cache.put(url.href, response);
          }),
        );
      })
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
      fetch(request, { cache: "no-store" })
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
    fetch(request, { cache: "no-store" })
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

// Focus an already-open Reaper Chat window (inside this app's scope) when a
// notification is tapped, or open a new one if the app isn't running.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const scope = self.registration.scope;
  let targetUrl;
  try {
    targetUrl = new URL(event.notification.data?.url || "./", scope).href;
  } catch (_error) {
    targetUrl = scope;
  }
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const existing = windows.find((client) => {
        try {
          return new URL(client.url).origin === new URL(scope).origin && client.url.startsWith(scope);
        } catch (_error) {
          return false;
        }
      });
      if (existing) {
        const focused = await existing.focus().catch(() => null);
        if (focused) return;
      }
      await self.clients.openWindow(targetUrl);
    })(),
  );
});
