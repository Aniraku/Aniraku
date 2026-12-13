// Loaded by the generated Workbox service worker, right after sw-build-<id>.js
// has set `self.__ANIRAKU_BUILD` to the build the worker was deployed with.
//
// A deploy can leave an already-open tab on the previous build. That tab is
// reloaded only when it really is out of date: the worker asks every page
// which build it runs and tells a page on an older one to load again — once
// per deployment. A tab that opened on the new build, which is the usual way
// of coming back to the site, reports the same build and is left alone.
//
// A tab that never answers has no running app script — the blank page left
// behind when an old cached index points at a bundle the deploy deleted —
// so the worker navigates that one itself.
const REQUEST = 'aniraku:sw-build-request'; // worker → page: which build are you on?
const VERDICT = 'aniraku:sw-build'; // worker → page: you are behind, load again
const REPORT = 'aniraku:page-build'; // page → worker: the build this page runs
const REPLY_WAIT_MS = 5000;

// Pages asked to report back, by client id.
const asked = new Map();

function recover(client) {
  return new Promise((resolve) => {
    let running = false;
    asked.set(client.id, () => {
      running = true;
    });
    try {
      client.postMessage({ type: REQUEST });
    } catch {
      // Unreachable page — handled by the navigation below.
    }
    setTimeout(() => {
      asked.delete(client.id);
      resolve(running);
    }, REPLY_WAIT_MS);
  }).then((running) =>
    running ? undefined : client.navigate(client.url).catch(() => undefined),
  );
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        await self.clients.claim();
        const windows = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        await Promise.all(windows.map(recover));
      } catch {
        // Navigation support varies; app-level recovery still applies.
      }
    })(),
  );
});

// A page also reports on its own when the worker takes control of it and
// when the tab is returned to, in case it missed the request (opened while
// the network was down and served the previous build from cache).
self.addEventListener('message', (event) => {
  const source = event.source;
  if (event.data?.type !== REPORT || !source || !('id' in source)) return;
  asked.get(source.id)?.();
  if (self.__ANIRAKU_BUILD && event.data.build !== self.__ANIRAKU_BUILD) {
    source.postMessage({ type: VERDICT, build: self.__ANIRAKU_BUILD });
  }
});
