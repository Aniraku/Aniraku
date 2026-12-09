// Cloudflare Pages catch-all for client-only shell routes and real 404s.
//
// Specific Functions (info/watch, the [page] SEO pages, api/*) win by route
// specificity. This file only sees paths that no other Function matched.
//
// Why it exists: the old `_redirects` catch-all rewrote EVERY unknown URL to
// index.html with a 200, so mistyped/deleted anime URLs became soft 404s and
// utility routes leaked the homepage canonical. Here the app shell is served
// only for known client routes; everything else returns a real 404 (with a
// noindex header), while static assets keep flowing through `next()`.

const SHELL_ROUTES = new Set([
  '/settings',
  '/lists',
  '/history',
  '/profile',
  '/login',
  '/signup',
  '/callback',
  '/sync/callback',
]);

const SHELL_PREFIXES = ['/auth/'];

function shellResponse(body, headers) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('content-type', 'text/html;charset=UTF-8');
  responseHeaders.set('cache-control', 'public, max-age=0, must-revalidate');
  responseHeaders.set('x-robots-tag', 'noindex, nofollow');
  // The shared template carries the public homepage head; these are private
  // auth/utility shells, so remove its canonical and force noindex before
  // first byte. The client applies its own per-route head after hydration.
  const html = body
    .replace(/<link\s+rel="canonical"[^>]*\/?>/, '')
    .replace(
      /<meta\s+name="robots"[\s\S]*?\/>/,
      '<meta name="robots" content="noindex, nofollow" />',
    )
    .replace(
      /<meta\s+name="googlebot"[\s\S]*?\/>/,
      '<meta name="googlebot" content="noindex, nofollow" />',
    );
  return new Response(html, { status: 200, headers: responseHeaders });
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  // Root and every real asset (has a dot) go through the normal static
  // pipeline. Without this guard the catch-all would swallow JS/CSS/images.
  if (path === '/' || path.includes('.')) return next();

  // Legacy aliases that the SPA used to handle with a client redirect.
  if (path === '/home') {
    return Response.redirect(`${url.origin}/`, 301);
  }
  if (path === '/calendar') {
    return Response.redirect(`${url.origin}/schedule`, 301);
  }

  const isShell =
    SHELL_ROUTES.has(path) || SHELL_PREFIXES.some((p) => path.startsWith(p));
  if (isShell) {
    const res = await env.ASSETS.fetch(new URL('/index.html', url.origin));
    if (res.ok) return shellResponse(await res.text(), res.headers);
    return next();
  }

  const notFound = await env.ASSETS.fetch(new URL('/404.html', url.origin));
  if (notFound.ok) {
    const headers = new Headers(notFound.headers);
    headers.set('cache-control', 'no-store');
    headers.set('x-robots-tag', 'noindex, nofollow');
    return new Response(await notFound.text(), { status: 404, headers });
  }
  return new Response('Page not found', {
    status: 404,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'x-robots-tag': 'noindex, nofollow',
    },
  });
}
