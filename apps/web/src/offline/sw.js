/*
 * EVO Simulator service worker. `vite build` turns this template into
 * `dist/sw.js` (see `src/offline/precache.ts`), filling in VERSION and PRECACHE,
 * so every release changes the file and the browser installs the new worker.
 * It is never used by `vite dev`.
 *
 * It does two jobs in one worker (a scope can only have one):
 * 1. Cross-origin isolation for static hosting. GitHub Pages cannot send the
 *    COOP/COEP headers the Python worker needs for SharedArrayBuffer, so they are
 *    added to every same-origin response. Same idea as the MIT-licensed
 *    coi-serviceworker, written for this project (ADR 0005).
 * 2. Offline use. The app shell is cached at install; other same-origin files
 *    (Pyodide, the Part Lab) are cached the first time they load. Pages are
 *    network-first, so an online visit always gets the latest release.
 * Limits are listed in docs/LIMITATIONS.md ("Offline / installable app").
 */
/* global self, caches, fetch, Response, Headers, URL */
const VERSION = /* EVO_VERSION */ "dev";
const PRECACHE = /* EVO_PRECACHE */ [];
const CACHE_PREFIX = "evo-";
const CACHE = `${CACHE_PREFIX}${VERSION}`;
const ISOLATION_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
};
const OFFLINE_MESSAGE =
  "EVO Simulator is offline, and this page or file was not saved for offline use yet. " +
  "Connect to the internet and reload; pages you open while online are kept for next time.";

const scopeURL = () => new URL(self.registration.scope);
const inScope = (path) => new URL(path, scopeURL()).href;

/** Adds the isolation headers to a same-origin response; other responses pass through unchanged. */
function isolate(request, response) {
  if (response.status === 0 || new URL(request.url).origin !== self.location.origin) return response;
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(ISOLATION_HEADERS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function offlineResponse() {
  return new Response(OFFLINE_MESSAGE, { status: 503, statusText: "Offline", headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

/** Saves a good same-origin response; caching is best effort and never breaks the page. */
async function remember(request, response) {
  if (!response.ok || response.type === "opaque") return;
  try {
    const cache = await caches.open(CACHE);
    await cache.put(request, response);
  } catch {
    // Storage full or blocked (private browsing): the page still works online.
  }
}

/** The simulator's own start page, which is the fallback for its hash routes (#/builder, #/code, ...). */
function isAppStart(url) {
  const scope = scopeURL();
  return url.pathname === scope.pathname || url.pathname === `${scope.pathname}index.html`;
}

async function navigate(request) {
  try {
    const response = await fetch(request);
    void remember(request, response.clone());
    return response;
  } catch {
    const url = new URL(request.url);
    const cached = (await caches.match(request, { ignoreSearch: true })) ?? (isAppStart(url) ? await caches.match(inScope("./")) : undefined);
    return cached ?? offlineResponse();
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached !== undefined) return cached;
  try {
    const response = await fetch(request);
    void remember(request, response.clone());
    return response;
  } catch {
    return offlineResponse();
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      // One file failing (for example a flaky network) must not stop isolation from working,
      // so each file is cached on its own; anything missed is cached on first use.
      const cache = await caches.open(CACHE);
      await Promise.allSettled(PRECACHE.map((path) => cache.add(inScope(path))));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE).map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.cache === "only-if-cached" && request.mode !== "same-origin") return;
  const sameOrigin = new URL(request.url).origin === self.location.origin;
  const pending = !sameOrigin || request.method !== "GET" ? fetch(request) : request.mode === "navigate" ? navigate(request) : cacheFirst(request);
  event.respondWith(pending.then((response) => isolate(request, response)));
});
