/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { clientsClaim } from 'workbox-core';

declare const self: ServiceWorkerGlobalScope;

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// App shell for navigations (never for the API, images or share links that need the server)
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//, /^\/img\//, /^\/healthz/] }));

// Artwork is immutable per id+size: keep a bounded cache so scrolling back is instant.
registerRoute(
  ({ url, request }) => url.origin === self.location.origin && url.pathname.startsWith('/img/') && request.method === 'GET',
  new CacheFirst({
    cacheName: 'tidepool-art',
    plugins: [new ExpirationPlugin({ maxEntries: 600, maxAgeSeconds: 30 * 24 * 3600, purgeOnQuotaError: true })],
  }),
);

interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  image?: string;
}

self.addEventListener('push', (event) => {
  let data: PushPayload = { title: 'Tidepool', body: '' };
  try {
    data = event.data?.json() as PushPayload;
  } catch {
    data = { title: 'Tidepool', body: event.data?.text() ?? '' };
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag,
      icon: data.image ?? '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      data: { url: data.url ?? '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const raw = (event.notification.data as { url?: string } | undefined)?.url ?? '/';
  const target = new URL(raw, self.location.origin);
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (target.origin !== self.location.origin) {
        await self.clients.openWindow(target.href);
        return;
      }
      for (const c of all) {
        if ('focus' in c) {
          await (c as WindowClient).navigate(target.href).catch(() => {});
          return (c as WindowClient).focus();
        }
      }
      await self.clients.openWindow(target.href);
    })(),
  );
});
