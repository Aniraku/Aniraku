// Shared helpers for the Pages Functions that rewrite the SPA template's
// head (functions/info/[[path]].js, functions/watch/[[path]].js,
// functions/[page].js). Lives OUTSIDE functions/ on purpose: every file in
// functions/ maps to a route, so routing-unrelated modules live here and
// are bundled in by esbuild at build time.
//
// Behavior contract (keep byte-compatible across all three functions):
//   - esc/ld        — HTML attribute / <script> JSON escaping
//   - upsert        — replace the first template match, else append before
//                     </head>; the () => tag form avoids $-pattern
//                     interpretation in user titles
//   - metaDescription — port of Info.tsx sanitizeText + metaDescription
//                     (tags, parentheticals, entities; collapse whitespace;
//                     truncate to 154)
//   - dateFmt       — port of Info.tsx seoDate (YYYY-MM-DD or '')
//   - htmlHeaders   — Pages does not apply `_headers` to a Pages Function
//                     response, so constructed HTML responses copy the
//                     template's security headers (with safe fallbacks)
//   - notFoundPage/htmlPage/getTemplate — response + template plumbing;
//                     getTemplate returns { html, headers } so callers can
//                     carry the template's headers onto their response

export const SITE_URL = 'https://www.aniraku.tech';
export const ANILIST_API = 'https://graphql.anilist.co';

// GraphQL Int upper bound — larger ids can never exist.
export const MAX_INT = 2147483647;

export const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

// JSON inside <script> — escape "<" so "</script>" can never terminate it.
export const ld = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

// Replace the first match, or append the tag before </head> when the
// deployed template lacks it. The () => replacer form avoids $-pattern
// interpretation in user titles.
export const upsert = (html, pattern, tag) =>
  pattern.test(html)
    ? html.replace(pattern, () => tag)
    : html.replace('</head>', () => `  ${tag}\n  </head>`);

export const metaDescription = (html) => {
  const text = (typeof html === 'string' ? html : '')
    .replace(/<[^>]+>/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 154 ? `${text.slice(0, 154)}…` : text;
};

export const dateFmt = (d) =>
  d?.year && d.month && d.day
    ? `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`
    : '';

const SECURITY_HEADERS = [
  'content-security-policy',
  'x-frame-options',
  'x-content-type-options',
  'referrer-policy',
];

// Pages does not apply `_headers` to a Pages Function response, so copy the
// template's security headers onto the constructed HTML response.
export function htmlHeaders(source) {
  const h = new Headers();
  for (const name of SECURITY_HEADERS) {
    const value = source?.get(name);
    if (value) h.set(name, value);
  }
  if (!h.has('content-security-policy'))
    h.set('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
  if (!h.has('x-content-type-options')) h.set('x-content-type-options', 'nosniff');
  if (!h.has('x-frame-options')) h.set('x-frame-options', 'DENY');
  if (!h.has('referrer-policy')) h.set('referrer-policy', 'strict-origin-when-cross-origin');
  h.set('content-type', 'text/html;charset=UTF-8');
  h.set('cache-control', 'public, max-age=3600');
  return h;
}

export function notFoundPage() {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
      `<title>Not Found — Aniraku</title>` +
      `<meta name="robots" content="noindex, nofollow">` +
      `</head><body><p>Page not found. <a href="https://www.aniraku.tech/">Go to Aniraku</a></p></body></html>`,
    { status: 404, headers: htmlHeaders() },
  );
}

export function htmlPage(html, status = 200, source = null) {
  return new Response(html, { status, headers: htmlHeaders(source) });
}

// The SPA template's head, fetched from the deploy's own assets. Null when
// the deployment is broken — callers degrade instead of faking a 200.
// Returns { html, headers } so the template's security headers can ride
// along on the constructed response.
export async function getTemplate(env, url) {
  try {
    const res = await env.ASSETS.fetch(new URL('/index.html', url.origin));
    if (res.ok) return { html: await res.text(), headers: res.headers };
  } catch {
    // fall through to the null return
  }
  return null;
}
