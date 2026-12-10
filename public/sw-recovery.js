// Loaded by the generated Workbox service worker.
//
// A deploy can leave an already-open tab controlled by the previous worker
// while that worker serves a precached index.html. If the new deployment has
// already deleted the old hashed entry chunk, the page is permanently blank:
// its JavaScript never boots, so it cannot run the app-level controllerchange
// reload. Workbox activates the new worker with skipWaiting/clientsClaim;
// this handler makes every controlled page navigate to its own URL so the
// fresh, network-first index/bundle is fetched exactly once per deployment.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        await self.clients.claim();
        const windows = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        await Promise.all(
          windows.map((client) =>
            client.navigate(client.url).catch(() => undefined),
          ),
        );
      } catch {
        // Navigation support varies; app-level recovery still applies.
      }
    })(),
  );
});
