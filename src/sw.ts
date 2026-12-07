/// <reference no-default-lib="true" />
/// <reference lib="esnext" />
/// <reference lib="webworker" />
import { defaultCache } from "@serwist/turbopack/worker";
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { DEFAULT_LOCALE } from "@/i18n/config";
import { ALLOWED_RUNTIME_CACHES, isNeverCachedPath } from "@/lib/offline/sw-policy";
import {
  CacheFirst,
  ExpirationPlugin,
  NetworkOnly,
  Serwist,
  StaleWhileRevalidate,
} from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: false,
  runtimeCaching: [
    // Google Fonts — StaleWhileRevalidate
    {
      matcher: ({ url }) =>
        url.origin === "https://fonts.googleapis.com" ||
        url.origin === "https://fonts.gstatic.com",
      handler: new StaleWhileRevalidate({
        cacheName: "google-fonts",
        plugins: [
          new ExpirationPlugin({
            maxEntries: 30,
            maxAgeSeconds: 60 * 60 * 24 * 365, // 1 year
          }),
        ],
      }),
    },
    // Images S3/Garage servies hors /api (URL publique du stockage) — CacheFirst, 30 jours.
    // Les réponses de /api (dont l'avatar) ne sont jamais copiées localement.
    {
      matcher: ({ request, url }) =>
        request.destination === "image" && url.pathname.startsWith("/loriax-files/"),
      handler: new CacheFirst({
        cacheName: "s3-images",
        plugins: [
          new ExpirationPlugin({
            maxEntries: 200,
            maxAgeSeconds: 60 * 60 * 24 * 30, // 30 days
          }),
        ],
      }),
    },
    // Toute l'API et les canaux temps réel : réseau seul, jamais de cache (ASVS V14.3.2).
    // Placé avant defaultCache, dont la règle « apis » mettrait en cache les GET pendant 24 h.
    {
      matcher: ({ url }) => isNeverCachedPath(url.pathname),
      handler: new NetworkOnly(),
    },
    // Navigation (pages HTML authentifiées) : réseau seul, jamais de copie locale.
    // Hors ligne, le repli `fallbacks` ci-dessous sert la page /offline.
    {
      matcher: ({ request }) => request.mode === "navigate",
      handler: new NetworkOnly(),
    },
    // Payloads RSC (navigation SPA Next.js) — jamais de cache, toujours le réseau
    {
      matcher: ({ request, sameOrigin }: { request: Request; sameOrigin: boolean }) =>
        sameOrigin && request.headers.get("RSC") === "1",
      handler: new NetworkOnly(),
    },
    // Remaining strategies from defaultCache
    ...defaultCache,
  ],
  fallbacks: {
    entries: [
      {
        // Page offline désormais sous le segment [locale] — URL canonique /${DEFAULT_LOCALE}/offline.
        url: `/${DEFAULT_LOCALE}/offline`,
        matcher({ request }) {
          return request.destination === "document";
        },
      },
    ],
  },
});

// Caches runtime autorisés : voir sw-policy.ts. Tout autre cache est supprimé à l'activation.

self.addEventListener("activate", (event: ExtendableEvent) => {
  event.waitUntil(
    caches.keys().then((cacheNames) =>
      Promise.all(
        cacheNames
          .filter(
            (name) =>
              !name.includes("serwist-precache") &&
              !ALLOWED_RUNTIME_CACHES.has(name)
          )
          .map((name) => {
            console.log(`[SW] Suppression ancien cache : ${name}`);
            return caches.delete(name);
          })
      )
    )
  );
});

serwist.addEventListeners();
