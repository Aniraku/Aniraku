// Cloudflare Pages Function — server-side SEO for /info/* pages.
//
// The SPA serves one generic index.html for every URL, so Search Console
// piled up Soft 404s (dead ids), "Alternate page with proper canonical tag"
// (client canonical /info/{id} without slug), and Crawled-not-indexed on
// 23K identical JS-only pages. This function runs before the
// `/* /index.html 200` rewrite (same mechanism as functions/api/v1) and
// rewrites the SPA template's head for each /info URL.
//
// Slug form: byte-exact port of src/hooks/useApi.ts animeSlug() — that is
// what scripts/generate-sitemap.mjs emits, so canonical == sitemap URL.
// Other link helpers (utils/animePaths slugify) produce variant slugs;
// the 301 below consolidates them onto this canonical form.
//
// Shared plumbing (esc/ld/upsert/metaDescription/dateFmt/responses/
// template fetch) lives in shared/pages-head.js.

import {
  MAX_INT,
  SITE_URL,
  dateFmt,
  degradedPage,
  esc,
  fetchAnilistMedia,
  getTemplate,
  htmlPage,
  injectPrerender,
  ld,
  metaDescription,
  notFoundPage,
  prerenderBlock,
  tagSeoResponse,
  upsert,
} from '../../shared/pages-head.js';
const QUERY = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    id
    title { english romaji }
    description
    format
    episodes
    genres
    startDate { year month day }
    endDate { year month day }
  }
}`;

// Byte-exact port of src/hooks/useApi.ts animeSlug() (sitemap algorithm).
function animeSlug(title, fallback = 'anime') {
  const raw = title?.english || title?.romaji || fallback;
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || fallback;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/info\/(\d+)(?:\/([^/]*))?\/?$/);
  if (!match || Number(match[1]) > MAX_INT) return notFoundPage();

  const id = Number(match[1]);
  const slugIn = match[2] || '';

  const result = await fetchAnilistMedia(QUERY, { id }, `info-${id}`);
  const media = result.media;
  const source = result.source;

  // Both endpoints failed: keep the SPA usable, but never cache or index the
  // generic homepage head under an anime URL. One re-crawl gets the real page.
  if (result.failed) {
    const template = await getTemplate(env, url);
    return template
      ? degradedPage(template)
      : tagSeoResponse(notFoundPage(), 'degraded');
  }

  if (!media) return notFoundPage();

  const slug = animeSlug(media.title);
  const title = media.title.english || media.title.romaji || 'No Title';

  // Hentai titles sit behind the client's mature-content gate → noindex.
  const nsfw = (media.genres || []).includes('Hentai');

  // Wrong, missing, or trailing-slash slug → consolidate onto the
  // sitemap-form URL. Client-side SPA navigation is unaffected; only
  // direct URL loads (Googlebot) are redirected.
  if (slugIn !== slug || url.pathname.endsWith('/')) {
    return new Response(null, {
      status: 301,
      headers: {
        location: `${url.origin}/info/${media.id}/${slug}${url.search}`,
        'cache-control': 'public, max-age=86400',
      },
    });
  }

  const canonical = `${SITE_URL}/info/${media.id}/${slug}`;
  const format = media.format || 'TV';
  const ogType = format === 'MOVIE' ? 'video.movie' : 'video.tv_show';
  const image = `https://img.anili.st/media/${media.id}`;
  const plot = metaDescription(media.description);
  const docTitle = `${title} — Watch ${format} Online Free | Aniraku`;
  const desc = `Watch ${title} online for free on Aniraku. ${format}${
    media.episodes ? ` · ${media.episodes} episodes` : ''
  }${media.genres?.length ? ` · ${media.genres.join(', ')}` : ''}. Stream in HD with subtitles and dub.`;

  // Mirrors Info.tsx useSeo JSON-LD (TVSeries|Movie + breadcrumb).
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': format === 'MOVIE' ? 'Movie' : 'TVSeries',
      name: title,
      url: canonical,
      description: plot || `Watch ${title} online for free on Aniraku.`,
      image,
      genre: media.genres || [],
      ...(dateFmt(media.startDate)
        ? { startDate: dateFmt(media.startDate) }
        : {}),
      ...(dateFmt(media.endDate) ? { endDate: dateFmt(media.endDate) } : {}),
      ...(media.episodes && format !== 'MOVIE'
        ? { numberOfEpisodes: media.episodes }
        : {}),
      inLanguage: 'Japanese',
      provider: { '@type': 'Organization', name: 'Aniraku', url: SITE_URL },
      isPartOf: { '@type': 'WebSite', name: 'Aniraku', url: SITE_URL },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
        { '@type': 'ListItem', position: 2, name: title, item: canonical },
      ],
    },
  ];

  const template = await getTemplate(env, url);
  if (!template) return notFoundPage(); // broken deployment — don't fake 200
  let html = template.html;

  html = upsert(html, /<title>[\s\S]*?<\/title>/, `<title>${esc(docTitle)}</title>`);
  html = upsert(html, /<meta\s+name="title"\s+content="[^"]*"\s*\/?>/, `<meta name="title" content="${esc(docTitle)}" />`);
  html = upsert(html, /<meta\s+name="description"[\s\S]*?\/>/, `<meta name="description" content="${esc(desc)}" />`);

  if (nsfw) {
    html = upsert(html, /<meta\s+name="robots"[\s\S]*?\/>/, `<meta name="robots" content="noindex, nofollow" />`);
    html = upsert(html, /<meta\s+name="googlebot"[\s\S]*?\/>/, `<meta name="googlebot" content="noindex, nofollow" />`);
  }

  html = upsert(html, /<meta\s+property="og:type"[\s\S]*?\/>/, `<meta property="og:type" content="${ogType}" />`);
  html = upsert(html, /<meta\s+property="og:title"[\s\S]*?\/>/, `<meta property="og:title" content="${esc(title)}" />`);
  html = upsert(html, /<meta\s+property="og:description"[\s\S]*?\/>/, `<meta property="og:description" content="${esc(plot || desc)}" />`);
  html = upsert(html, /<meta\s+property="og:image"[\s\S]*?\/>/, `<meta property="og:image" content="${esc(image)}" />`);
  // The template's 1200x630 dimensions describe og-image.png, not AniList
  // cover art; stale dimensions make social cards crop incorrectly.
  html = html.replace(/\s*<meta\s+property="og:image:(?:width|height|type)"[^>]*\/>/g, '');
  html = upsert(html, /<meta\s+property="og:image:alt"[^>]*\/>/, `<meta property="og:image:alt" content="${esc(title)} cover art" />`);
  html = upsert(html, /<meta\s+name="twitter:image:alt"[^>]*\/>/, `<meta name="twitter:image:alt" content="${esc(title)} cover art" />`);
  html = upsert(html, /<meta\s+name="twitter:title"[\s\S]*?\/>/, `<meta name="twitter:title" content="${esc(title)}" />`);
  html = upsert(html, /<meta\s+name="twitter:description"[\s\S]*?\/>/, `<meta name="twitter:description" content="${esc(plot || desc)}" />`);
  html = upsert(html, /<meta\s+name="twitter:image"[\s\S]*?\/>/, `<meta name="twitter:image" content="${esc(image)}" />`);

  // Replace the template's homepage canonical instead of appending a second
  // one, then add the per-page social URL + JSON-LD.
  html = upsert(
    html,
    /<link\s+rel="canonical"[^>]*\/?>/,
    `<link rel="canonical" href="${esc(canonical)}" id="canonical-link" />`,
  );
  html = upsert(
    html,
    /<meta\s+property="og:url"[\s\S]*?\/>/,
    `<meta property="og:url" content="${esc(canonical)}" />`,
  );
  const inject =
    jsonLd
      .map((j) => `  <script type="application/ld+json" data-seo="server">\n  ${ld(j)}\n  </script>`)
      .join('\n') +
    `\n  </head>`;
  html = html.replace('</head>', inject);

  if (!nsfw) {
    html = injectPrerender(
      html,
      prerenderBlock({
        title,
        description: media.description,
        format,
        episodes: media.episodes,
        id: media.id,
        slug,
        kind: 'info',
      }),
    );
  }

  return tagSeoResponse(htmlPage(html, 200, template.headers), source);
}