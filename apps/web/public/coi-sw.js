/*
 * Cross-origin isolation for static hosting (GitHub Pages cannot set headers).
 * Adds COOP/COEP to same-origin responses so the Python worker can use
 * SharedArrayBuffer. Same idea as the MIT-licensed coi-serviceworker, written
 * for this project. See docs/adr/0005-python-runtime.md.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.cache === "only-if-cached" && request.mode !== "same-origin") return;
  event.respondWith(
    fetch(request).then((response) => {
      if (response.status === 0 || new URL(request.url).origin !== self.location.origin) return response;
      const headers = new Headers(response.headers);
      headers.set("Cross-Origin-Opener-Policy", "same-origin");
      headers.set("Cross-Origin-Embedder-Policy", "require-corp");
      headers.set("Cross-Origin-Resource-Policy", "same-origin");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }),
  );
});
