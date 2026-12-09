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
// Server-side SEO must never depend on one endpoint. AniList's public API is
// rate-limited (currently 30/min) and Cloudflare's shared egress gets 429s;
// the Aniraku mirror is the same GraphQL schema and enforces the site Origin.
export const ANILIST_MIRROR = 'https://graphql.aniraku.tech';
// The Aniraku mirror gates on a browser-like UA in addition to Origin; a
// custom bot UA is rejected with 403. This is a normal metadata request, not
// a bulk crawler, so use the same UA the web client presents.
const SEO_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const SEO_MEDIA_TTL = 6 * 60 * 60;
const SEO_CACHE_VERSION = 'v1';

const SEO_CACHE_ENABLED =
  typeof caches !== 'undefined' && Boolean(caches.default);

function seoCacheRequest(key) {
  return new Request(
    `${SITE_URL}/__aniraku-seo-cache/${SEO_CACHE_VERSION}/${key}`,
    { method: 'GET' },
  );
}

async function postAnilist(endpoint, query, variables) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  const isMirror = endpoint === ANILIST_MIRROR;
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'user-agent': SEO_UA,
        ...(isMirror ? { origin: SITE_URL, referer: `${SITE_URL}/` } : {}),
      },
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false, status: res.status, media: null };
    const payload = await res.json();
    return {
      ok: true,
      status: res.status,
      media: payload?.data?.Media ?? null,
    };
  } catch {
    return { ok: false, status: 0, media: null };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch one AniList Media object for a SEO page, with a 6h Cache API layer
 * and the Aniraku mirror as transport fallback. Returns:
 *   { media, source }        media may be null for a genuinely missing id
 *   { media: null, failed: true, source: 'degraded' } on a total outage
 * `cacheKey` separates the info/watch field shapes (e.g. `info-159042`).
 */
export async function fetchAnilistMedia(query, variables, cacheKey) {
  const request = seoCacheRequest(cacheKey);
  if (SEO_CACHE_ENABLED) {
    try {
      const cached = await caches.default.match(request);
      if (cached) {
        return { media: await cached.json(), source: 'cache' };
      }
    } catch {
      // Cache API unavailable in local preview — continue to the network.
    }
  }

  for (const endpoint of [ANILIST_API, ANILIST_MIRROR]) {
    const result = await postAnilist(endpoint, query, variables);
    if (result.ok) {
      const media = result.media;
      if (SEO_CACHE_ENABLED) {
        try {
          await caches.default.put(
            request,
            new Response(JSON.stringify(media), {
              headers: {
                'content-type': 'application/json',
                'cache-control': `public, max-age=${SEO_MEDIA_TTL}`,
              },
            }),
          );
        } catch {
          // Non-fatal: the page still renders without the shared cache.
        }
      }
      return {
        media,
        source: endpoint === ANILIST_API ? 'official' : 'mirror',
      };
    }
    // A real 404 is definitive (id does not exist); an outage/429 is not.
    if (result.status === 404) {
      return {
        media: null,
        source: endpoint === ANILIST_API ? 'official' : 'mirror',
      };
    }
  }
  return { media: null, failed: true, source: 'degraded' };
}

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

// Lightweight server-rendered body for detail pages. The SPA replaces #root
// on mount, so this block exists for first fetch / no-JS crawlers and AI
// answer engines that never execute React. It also adds real internal links
// to every episode (capped) instead of a JS-only catalogue.
export function prerenderBlock({
  title,
  description,
  format,
  episodes,
  id,
  slug,
  kind,
  episode = 1,
}) {
  const plot = metaDescription(description || '');
  // Keep the first-fetch link graph small: the client renders the full
  // episode rail, while the canonical watch page is series-level. Linking
  // hundreds of alternate ?ep= URLs from every detail page would only add
  // crawl-budget noise.
  const count = Math.min(Math.max(Number(episodes) || 0, 0), 3);
  const watchPath = `/watch/${id}/${slug}`;
  const infoPath = `/info/${id}/${slug}`;
  const current =
    kind === 'watch' ? `<p><strong>Episode:</strong> ${esc(episode)}</p>` : '';
  const episodeLinks = Array.from(
    { length: count },
    (_, index) =>
      `<li><a href="${watchPath}?ep=${index + 1}" style="color:#9ecbff;text-decoration:none">Episode ${index + 1}</a></li>`,
  ).join('');
  const primary =
    kind === 'watch'
      ? `<a href="${infoPath}" style="color:#9ecbff">Series details, characters and related anime</a>`
      : `<a href="${watchPath}" style="color:#9ecbff">Watch ${esc(title)}</a>`;
  return (
    `<div data-seo-prerender="1" style="max-width:960px;margin:0 auto;padding:clamp(20px,5vw,48px);` +
    `font-family:Inter,system-ui,-apple-system,sans-serif;color:#f4f6f8;line-height:1.65;` +
    `background:#070908;min-height:60vh">` +
    `<h1 style="margin:0 0 12px;font-size:clamp(1.7rem,4vw,2.6rem);letter-spacing:-0.04em">${esc(title)}</h1>` +
    (plot ? `<p style="max-width:70ch;color:#c8d1d8">${esc(plot)}</p>` : '') +
    `<p style="color:#9aa6af"><strong>Format:</strong> ${esc(format || 'Anime')}` +
    (count ? ` &middot; <strong>Episodes:</strong> ${count}` : '') +
    `</p>` +
    current +
    `<p>${primary}</p>` +
    (episodeLinks
      ? `<h2 style="margin:26px 0 10px;font-size:1.1rem">Episodes</h2>` +
        `<nav aria-label="Episode links"><ul style="display:grid;` +
        `grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:6px 16px;padding:0;` +
        `margin:0;list-style:none">${episodeLinks}</ul></nav>`
      : '') +
    `</div>`
  );
}

export function injectPrerender(html, block) {
  return html.replace(
    '<div id="root"></div>',
    () => `<div id="root">${block}</div>`,
  );
}

// Diagnostic header (non-sensitive): which metadata source served the head.
export function tagSeoResponse(response, source) {
  try {
    response.headers.set('x-aniraku-seo', source);
  } catch {
    // Immutable response headers — the page itself is still valid.
  }
  return response;
}

// AniList outage path: keep the SPA usable for humans, but never let a
// crawler cache or index the generic homepage head under a detail URL.
export function degradedPage(template) {
  let html = template.html;
  // Never leave the template's homepage canonical on a detail URL.
  html = html.replace(/<link\s+rel="canonical"[^>]*\/?>/, '');
  html = upsert(
    html,
    /<meta\s+name="robots"[\s\S]*?\/>/,
    '<meta name="robots" content="noindex, nofollow" />',
  );
  html = upsert(
    html,
    /<meta\s+name="googlebot"[\s\S]*?\/>/,
    '<meta name="googlebot" content="noindex, nofollow" />',
  );
  const response = htmlPage(html, 503, template.headers);
  response.headers.set('cache-control', 'no-store, max-age=0');
  response.headers.set('retry-after', '600');
  response.headers.set('x-robots-tag', 'noindex, nofollow');
  return tagSeoResponse(response, 'degraded');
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
