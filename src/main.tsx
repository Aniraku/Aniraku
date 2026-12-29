import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { migrateLegacyStorage } from './lib/storageMigration';
import { healUnifiedHistory, purgeUnplayedSelectionsLocal } from './lib/watchHistory';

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
    // private mode — ephemeral state simply isn't persisted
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

// Keep the installed service worker current in the background so the NEXT
// window / navigation gets the new build. An already-open tab is intentionally
// NOT reloaded when a deployment lands — users keep watching/reading the
// build they opened. (Only a broken stale lazy chunk triggers the
// vite:preloadError recovery reload above.)
if ('serviceWorker' in navigator) {
  const checkForWorkerUpdate = () => {
    navigator.serviceWorker
      .getRegistration()
      .then((reg) => reg?.update())
      .catch(() => {});
  };
  window.addEventListener('load', checkForWorkerUpdate);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkForWorkerUpdate();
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
