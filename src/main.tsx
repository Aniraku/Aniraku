import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { migrateLegacyStorage } from './lib/storageMigration';
import { healUnifiedHistory, purgeUnplayedSelectionsLocal } from './lib/watchHistory';
import { PAGE_BUILD, reactToWorker } from './lib/workerUpdate';

// One-time `miruro:*` → `aniraku:*` copy for pre-swap installs. Runs before
// any provider reads localStorage so returning users keep their data.
migrateLegacyStorage();

// One-time union of the suffixed `watched-episodes-{animeId}` keys into the
// unified `watched-episodes` record History reads. Heals watches recorded
// before the unified writer existed (Info-checked but History-missing).
healUnifiedHistory();

// One-time purge of "selected but never played" entries left by older
// builds that recorded on episode select/navigation. Local only here —
// signed-in users get the server-side half at merge-on-login.
purgeUnplayedSelectionsLocal();

// Deploy-version cache rollover. The build ID changes on every production
// build; when a new build boots, drop only ephemeral state (session caches
// and CacheStorage). Auth cookies, bookmarks, history, and settings live in
// localStorage/Supabase and are intentionally untouched, so users never need
// Application → Clear storage after a deploy.
const BUILD_ID_KEY = 'aniraku:build-id';
function refreshEphemeralStateForBuild() {
  try {
    const previous = localStorage.getItem(BUILD_ID_KEY);
    if (previous && previous !== __BUILD_ID__) {
      try {
        sessionStorage.clear();
      } catch {
        // session storage unavailable
      }
      if ('caches' in window) {
        void caches
          .keys()
          .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
          .catch(() => {});
      }
    }
    localStorage.setItem(BUILD_ID_KEY, __BUILD_ID__);
  } catch {
    // private mode — the service-worker reload path still applies
  }
}
refreshEphemeralStateForBuild();

// After a deploy, an old service worker can keep serving an index/chunk map
// that references assets which no longer exist. Incognito starts clean; a
// normal profile can get stuck until site data is manually cleared. On a
// dynamic-import failure, unregister the old worker, drop cached assets, and
// reload exactly once (the timestamp guard prevents reload loops).
const CHUNK_RELOAD_KEY = 'aniraku:chunk-reload-at';

async function recoverFromStaleChunk() {
  try {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    // privacy mode — the reload below still gets one clean attempt
  }
  try {
    const regs = await navigator.serviceWorker?.getRegistrations?.();
    await Promise.all((regs ?? []).map((reg) => reg.unregister()));
  } catch {
    // service workers unavailable
  }
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
  } catch {
    // cache storage unavailable
  }
  window.location.reload();
}

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  let lastAttempt = 0;
  try {
    lastAttempt = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY)) || 0;
  } catch {
    // ignore
  }
  if (Date.now() - lastAttempt < 15000) return;
  void recoverFromStaleChunk();
});

// Pick up a newly deployed worker when the tab regains focus instead of
// waiting for the browser's long service-worker update interval.
if ('serviceWorker' in navigator) {
  const SW_RELOAD_KEY = 'aniraku:sw-reload-at';
  let reloadingForWorker = false;

  // Reload only on the worker's word. It compares the build this page runs
  // with the one it ships with, so a tab that opened on the new version is
  // left alone instead of loading a second time; the timestamp guard stops
  // reload loops.
  const reloadForWorker = () => {
    if (reloadingForWorker) return;
    try {
      const lastReload = Number(sessionStorage.getItem(SW_RELOAD_KEY)) || 0;
      if (Date.now() - lastReload < 15000) return;
      sessionStorage.setItem(SW_RELOAD_KEY, String(Date.now()));
    } catch {
      // privacy mode — still reload once
    }
    reloadingForWorker = true;
    window.location.reload();
  };

  // Tells the worker in control which build this page is on, so it can tell
  // a page still on the previous one from one that is already up to date.
  const reportPageBuild = () =>
    navigator.serviceWorker.controller?.postMessage({
      type: PAGE_BUILD,
      build: __BUILD_ID__,
    });

  navigator.serviceWorker.addEventListener('message', (event) => {
    // Answers the worker's request but not its verdict (see reactToWorker),
    // so an out-of-date page reports once and then loads again.
    const reaction = reactToWorker(event.data, __BUILD_ID__);
    if (reaction === 'report') reportPageBuild();
    else if (reaction === 'reload') reloadForWorker();
  });

  // A worker that has just taken over this tab.
  navigator.serviceWorker.addEventListener('controllerchange', reportPageBuild);

  const checkForWorkerUpdate = () => {
    navigator.serviceWorker
      .getRegistration()
      .then((reg) => reg?.update())
      .catch(() => {});
  };
  window.addEventListener('load', checkForWorkerUpdate);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    checkForWorkerUpdate();
    // A page opened while the network was down may have been served the
    // previous build from cache. Reported again now that the tab is back.
    if (navigator.onLine) reportPageBuild();
  });
  window.setInterval(checkForWorkerUpdate, 5 * 60 * 1000);
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element not found');
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
