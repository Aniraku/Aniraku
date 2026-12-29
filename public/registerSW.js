// Service worker registration.
//
// updateViaCache: 'none' makes every worker update check (and its imported
// scripts) bypass the HTTP cache, so an open tab notices a new deployment on
// its next check (load, tab focus, or the 5-minute interval in main.tsx) and
// swaps to it without the user refreshing. The app's build-stamp handshake
// (sw-recovery.js + main.tsx) reloads an outdated tab once.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function () {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .catch(function () {});
  });
}
