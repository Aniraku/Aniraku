// Cloudflare Pages Function — server-side SEO for /watch/* pages.
//
// Mirror of functions/info/[[path]].js for the /watch route surface: the SPA
// serves one generic index.html for every URL, so first-fetch crawlers and
// JS-less AI agents saw the homepage head on the site's largest URL group.
// This function rewrites the SPA template's head per /watch URL before the
// `/* /index.html 200` rewrite.
//
// Route shapes (src/App.tsx):
//   /watch/:animeId
//   /watch/:animeId/:slug
//   /watch/:animeId/:animeTitle/:episodeNumber
//   /watch/:animeId/:animeTitle/:episodeNumber/*
// Canonical mirrors the client (Watch.tsx useSeo canonicalPath = pathname):
// the incoming path minus any trailing slash — /watch has no slug-301 scheme.
//
// Shared plumbing lives in shared/pages-head.js.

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
    duration
    genres
    startDate { year month day }
  }
}`;

// Byte-exact port of src/hooks/useApi.ts animeSlug() — the /info canonical
// form, so structured data links the same URL the sitemap advertises.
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

  // /watch/{id}[/anything] — one id segment, optional trailing parts.
  const match = url.pathname.match(/^\/watch\/(\d+)(?:\/.*)?\/?$/);
  if (!match || Number(match[1]) > MAX_INT) return notFoundPage();

  const id = Number(match[1]);
  const parts = url.pathname.split('/').filter(Boolean);
  const trailingSlash = url.pathname.endsWith('/');

  const result = await fetchAnilistMedia(QUERY, { id }, `watch-${id}`);
  const media = result.media;
  const source = result.source;

  // Both endpoints failed: keep the SPA usable, but never cache or index the
  // generic homepage head under an episode URL.
  if (result.failed) {
    const template = await getTemplate(env, url);
    return template
      ? degradedPage(template)
      : tagSeoResponse(notFoundPage(), 'degraded');
  }

  if (!media) return notFoundPage();

  const title = media.title.english || media.title.romaji || 'No Title';
  const slug = animeSlug(media.title);
  const canonicalPath = `/watch/${media.id}/${slug}`;
  const canonical = `${SITE_URL}${canonicalPath}`;
  const infoUrl = `${SITE_URL}/info/${media.id}/${slug}`;

  // Hentai titles sit behind the client's mature-content gate → noindex,
  // same policy as the /info function.
  const nsfw = (media.genres || []).includes('Hentai');

  // Episode comes from the legacy 4-segment path first, then ?ep=. Everything
  // redirects to the ONE canonical shape: /watch/{id}/{slug}[?ep=N].
  const searchParams = new URLSearchParams(url.search);
  const rawQueryEp = searchParams.get('ep') || '';
  const pathEpRaw = parts[3] || '';
  const pathEp = /^\d+$/.test(pathEpRaw) ? Number(pathEpRaw) : null;
  const queryEp = /^\d+$/.test(rawQueryEp) ? Number(rawQueryEp) : null;
  const requestedEp = pathEp || queryEp || 1;
  const latestRequested = !pathEp && rawQueryEp === 'latest';

  // A path segment claiming an episode the series does not have is a soft
  // 404; return a real 404 instead.
  if (media.episodes && requestedEp > media.episodes) return notFoundPage();

  let requestedSlug;
  try {
    requestedSlug = parts[2] ? decodeURIComponent(parts[2]) : '';
  } catch {
    requestedSlug = '';
  }
  const episodePath = parts.length >= 4;
  const wrongSlug = parts.length >= 3 && requestedSlug !== slug;
  const querySuffix =
    requestedEp > 1
      ? `?ep=${requestedEp}`
      : latestRequested
        ? '?ep=latest'
        : '';

  let redirectPath = '';
  if (parts.length > 4 || (episodePath && !pathEp)) {
    // Extra path junk or a non-numeric episode: keep the valid episode.
    redirectPath = `${canonicalPath}${querySuffix}`;
  } else if (episodePath) {
    // /watch/{id}/{slug}/{episode} → the same page with ?ep=N.
    redirectPath = `${canonicalPath}${querySuffix}`;
  } else if (wrongSlug) {
    redirectPath = `${canonicalPath}${querySuffix}`;
  } else if (parts.length === 2) {
    // Bare id → slug-bearing canonical.
    redirectPath = `${canonicalPath}${querySuffix}`;
  } else if (trailingSlash) {
    redirectPath = `${canonicalPath}${querySuffix}`;
  }
  if (redirectPath && redirectPath !== `${url.pathname}${url.search}`) {
    return new Response(null, {
      status: 301,
      headers: {
        location: `${url.origin}${redirectPath}`,
        'cache-control': 'public, max-age=86400',
      },
    });
  }

  const epNum = requestedEp;
  const episodeUrl = `${canonical}${querySuffix}`;

  const image = `https://img.anili.st/media/${media.id}`;
  const docTitle = `Watch ${title} Episode ${epNum} Online Free — Aniraku`;
  const desc = `Watch ${title} Episode ${epNum} online for free on Aniraku. Stream in HD with subtitles and dub support.`;

  // Mirrors Watch.tsx useSeo JSON-LD (VideoObject + breadcrumb). Adds the
  // two fields Google's video rich-result spec expects that the client omits:
  // uploadDate (series start date is the best static proxy for episode 1;
  // omitted when AniList has no date) and a publisher with logo.
  const videoLd = {
    '@context': 'https://schema.org',
    '@type': 'VideoObject',
    name: `${title} — Episode ${epNum}`,
    description: `Watch ${title} Episode ${epNum} online on Aniraku. Free anime streaming with subtitles and dub support.`,
    thumbnailUrl: [image],
    embedUrl: episodeUrl,
    uploadDate: dateFmt(media.startDate) || undefined,
    ...(media.duration ? { duration: `PT${media.duration}M` } : {}),
    interactionStatistic: {
      '@type': 'InteractionCounter',
      interactionType: 'https://schema.org/WatchAction',
    },
    publisher: {
      '@type': 'Organization',
      name: 'Aniraku',
      url: SITE_URL,
      logo: { '@type': 'ImageObject', url: `${SITE_URL}/icons/icon-512.png` },
    },
    provider: {
      '@type': 'Organization',
      name: 'Aniraku',
      url: SITE_URL,
    },
    // Slug-consolidated series URL (the /info function 301s the bare-id form
    // onto /info/{id}/{slug}, so link the slug form's target).
    isPartOf: {
      '@type': 'TVSeries',
      name: title,
      url: infoUrl,
    },
  };
  if (!videoLd.uploadDate) delete videoLd.uploadDate;

  const jsonLd = [
    videoLd,
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
        { '@type': 'ListItem', position: 2, name: title, item: infoUrl },
        { '@type': 'ListItem', position: 3, name: `Episode ${epNum}`, item: episodeUrl },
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

  html = upsert(html, /<meta\s+property="og:type"[\s\S]*?\/>/, `<meta property="og:type" content="video.episode" />`);
  html = upsert(html, /<meta\s+property="og:title"[\s\S]*?\/>/, `<meta property="og:title" content="${esc(docTitle)}" />`);
  html = upsert(html, /<meta\s+property="og:description"[\s\S]*?\/>/, `<meta property="og:description" content="${esc(desc)}" />`);
  html = upsert(html, /<meta\s+property="og:image"[\s\S]*?\/>/, `<meta property="og:image" content="${esc(image)}" />`);
  // The template's 1200x630 dimensions describe og-image.png, not AniList
  // cover art; stale dimensions make social cards crop incorrectly.
  html = html.replace(/\s*<meta\s+property="og:image:(?:width|height|type)"[^>]*\/>/g, '');
  html = upsert(html, /<meta\s+property="og:image:alt"[^>]*\/>/, `<meta property="og:image:alt" content="${esc(title)} cover art" />`);
  html = upsert(html, /<meta\s+name="twitter:image:alt"[^>]*\/>/, `<meta name="twitter:image:alt" content="${esc(title)} cover art" />`);
  html = upsert(html, /<meta\s+name="twitter:card"[\s\S]*?\/>/, `<meta name="twitter:card" content="summary_large_image" />`);
  html = upsert(html, /<meta\s+name="twitter:title"[\s\S]*?\/>/, `<meta name="twitter:title" content="${esc(docTitle)}" />`);
  html = upsert(html, /<meta\s+name="twitter:description"[\s\S]*?\/>/, `<meta name="twitter:description" content="${esc(desc)}" />`);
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
        format: media.format,
        episodes: media.episodes,
        id: media.id,
        slug,
        kind: 'watch',
        episode: epNum,
      }),
    );
  }

  return tagSeoResponse(htmlPage(html, 200, template.headers), source);
}
