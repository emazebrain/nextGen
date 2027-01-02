/// <reference lib="webworker" />
/**
 * The service worker (offline devices spec §7.1–7.2; ADR 0019).
 * - Precaches the whole app build, including every game frame bundle, so the app opens with no connection.
 * - Serves the app shell for navigations when offline (not /v1 or /api).
 * - Serves stored video versions (/v1/videos/:id/file?v=N) from the video cache, with byte ranges for seeking;
 *   anything not stored goes to the network. The page's content store decides what is stored.
 * - Takes over only when the page asks (never in the middle of a session). A page that was just opened asks too, and
 *   gets it when it is the only window, so that a refresh shows the newest version.
 * API data is never cached here: offline data comes from the encrypted spaces.
 */
import { addPlugins, cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { createPartialResponse } from "workbox-range-requests";

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision: string | null }> };

const VIDEO_CACHE = "emb-videos-v1";

/**
 * While a release goes live, a request for a file of another version can be answered with the app's start page. Saved
 * as a game's file it would break that game on this device, in every later version too. Such an answer is not stored,
 * and one that was stored before is fetched again.
 */
const startPageInstead = (request: Request, response: Response) => /\/assets\//.test(new URL(request.url).pathname) && !!response.headers.get("content-type")?.includes("text/html");
addPlugins([
  {
    cacheWillUpdate: async ({ request, response }) => (response.status < 400 && !startPageInstead(request, response) ? response : null),
    cachedResponseWillBeUsed: async ({ request, cachedResponse }) => (cachedResponse && !startPageInstead(request, cachedResponse) ? cachedResponse : null),
  },
]);

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

registerRoute(new NavigationRoute(createHandlerBoundToURL("index.html"), { denylist: [/^\/v1\//, /^\/api\//] }));

registerRoute(
  ({ url, request }) => request.method === "GET" && /^\/v1\/videos\/[^/]+\/file$/.test(url.pathname) && url.searchParams.has("v"),
  async ({ request }) => {
    const cache = await caches.open(VIDEO_CACHE);
    const stored = await cache.match(request.url, { ignoreVary: true });
    if (!stored) return fetch(request);
    return request.headers.has("range") ? createPartialResponse(request, stored) : stored;
  },
);

self.addEventListener("message", (event) => {
  const type = (event.data as { type?: string } | null)?.type;
  if (type === "apply-update") void self.skipWaiting();
  // Every window reloads when a new version takes over, and another one may hold a half-written form.
  if (type === "apply-update-if-alone")
    event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((all) => (all.length <= 1 ? self.skipWaiting() : undefined)));
});
