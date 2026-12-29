// Service worker registration.
//
// updateViaCache: 'none' makes every worker update check (and its imported
// scripts) bypass the HTTP cache, so the installed worker stays current and
// the next new window / navigation receives the latest deployment's HTML.
// Open tabs are never reloaded by a deployment.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function () {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .catch(function () {});
  });
}
