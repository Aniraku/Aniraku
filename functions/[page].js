// Cloudflare Pages Function — server-side SEO for single-segment static
// routes (/trending, /schedule, /faq, /about, and the legal pages).
//
// Completes the /info + /watch head-injection pattern: those two cover the
// dynamic catalog surfaces, but first-fetch crawlers and JS-less AI agents
// still saw the generic homepage head on every static route. This function
// matches ONLY one-segment paths ([page] dynamic route); multi-segment
// paths (/assets/*, /info/*, /watch/*, /api/*, /sitemaps/…) never hit it.
//
// Titles/descriptions are byte-identical to each page's useSeo call, so the
// served head and the hydrated DOM never disagree. Any path not in the
// table falls through with context.next() — static assets (favicon,
// manifest, robots.txt, llms.txt, bundles) keep their normal pipeline, and
// unknown routes continue to the `/* /index.html 200` rewrite.
//
// Shared plumbing (esc/ld/upsert/htmlHeaders) lives in shared/pages-head.js.

import { SITE_URL, esc, htmlHeaders, ld, upsert } from '../shared/pages-head.js';

// path (no trailing slash) → breadcrumb name + title + description.
// `name` is the crumb shown for position 2 (kept separate from `title`
// instead of parsing the display string back apart).
const PAGES = {
  '/trending': {
    name: 'Trending',
    title: 'Trending Anime — Most Popular This Season | Aniraku',
    description:
      'Browse the top trending anime by season and year on Aniraku. Discover the most popular airing, upcoming, and classic titles — watch online free in HD with subtitles and dubs.',
  },
  '/schedule': {
    name: 'Schedule',
    title: 'Anime Schedule — Airing Calendar | Aniraku',
    description:
      'Check the latest anime airing schedule on Aniraku. Find out what anime episodes are airing today and this season.',
  },
  '/faq': {
    name: 'FAQ',
    title: 'Frequently Asked Questions — Aniraku',
    description:
      'Answers to common questions about Aniraku: what it is, whether it is free and safe, English sub and dub support, where the data comes from, devices, privacy and how to report a broken video.',
  },
  '/about': {
    name: 'About',
    title: 'About Aniraku — Open-Source Anime Streaming',
    description:
      'What Aniraku is, how it works, and the open-source project behind it. A free anime streaming client powered by AniList metadata.',
  },
  '/privacy': {
    name: 'Privacy Policy',
    title: 'Privacy Policy | Aniraku',
    description:
      'Privacy policy for Aniraku — what information the client may handle, why it is needed, which parts stay in your browser, and the choices you have.',
  },
  '/terms': {
    name: 'Terms',
    title: 'Terms of Service | Aniraku',
    description:
      'Terms of service for Aniraku — how the open-source anime client, account features, community tools, and third-party metadata sources fit together.',
  },
  '/dmca': {
    name: 'DMCA',
    title: 'Copyright & DMCA Notices | Aniraku',
    description:
      'Copyright and DMCA notices for Aniraku — how to submit a copyright concern or community-content report, and how reviews and counter-notices work.',
  },
  '/license': {
    name: 'License',
    title: 'AGPL-3.0 License | Aniraku',
    description:
      'Aniraku is free software under the GNU AGPL-3.0 — what the license permits, how network use applies, and third-party notices.',
  },
  '/community-guidelines': {
    name: 'Community Guidelines',
    title: 'Community Guidelines | Aniraku',
    description:
      'Community guidelines for Aniraku — how to take part in comments, replies, profiles, and ratings, what is not allowed, and how reports work.',
  },
  '/series': {
    name: 'Shows',
    title: 'Shows — Watch Anime Films & Series | Aniraku',
    description:
      'Ongoing and complete series, ordered by what people are watching now.',
  },
  '/movies': {
    name: 'Movies',
    title: 'Movies — Watch Anime Films & Series | Aniraku',
    description:
      'Feature films from the Aniraku catalog — hand-picked worlds, long-form stories, one sitting.',
  },
  '/shorts': {
    name: 'Shorts',
    title: 'Shorts — Anime Trailers | Aniraku',
    description:
      'Watch anime trailers and teasers in a fast vertical feed on Aniraku.',
  },
  '/search': {
    name: 'Search',
    title: 'Search Anime — Browse the Catalog | Aniraku',
    description:
      'Search the Aniraku anime catalog by title, genre, season, and year. Watch anime online for free in HD with subtitles and dubs.',
  },
  '/lists': {
    name: 'My List',
    title: 'My List — Saved Anime | Aniraku',
    description:
      'Your saved anime, films and series on Aniraku. Keep a watchlist and pick up where you left off.',
    noindex: true,
  },
  '/settings': {
    name: 'Settings',
    title: 'Settings — Aniraku',
    description:
      'Customize Aniraku playback, subtitles, appearance, language and account preferences.',
    noindex: true,
  },
  '/profile': {
    name: 'Profile',
    title: 'Profile — Aniraku',
    description:
      'Your Aniraku profile, ratings, comments and synced watch activity.',
    noindex: true,
  },
  '/history': {
    name: 'Watch History',
    title: 'Watch History — Aniraku',
    description:
      'Your private Aniraku watch history and resume points.',
    noindex: true,
  },
  '/login': {
    name: 'Log In',
    title: 'Log In — Aniraku',
    description: 'Sign in to sync your Aniraku bookmarks, history and ratings.',
    noindex: true,
  },
  '/signup': {
    name: 'Sign Up',
    title: 'Sign Up — Aniraku',
    description: 'Create a free Aniraku account for cross-device sync.',
    noindex: true,
  },
  '/callback': {
    name: 'Signing In',
    title: 'Signing In — Aniraku',
    description: 'Completing your Aniraku sign-in.',
    noindex: true,
  },
};

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);

  // One segment, no trailing slash; never a dot-path (assets) — the
  // [page] route shape already guarantees this, checked defensively.
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const meta = PAGES[path];
  if (!meta || path.includes('.')) return next();

  // One canonical URL per page: a trailing slash 301s to the clean form.
  if (url.pathname !== path) {
    return new Response(null, {
      status: 301,
      headers: {
        location: `${url.origin}${path}${url.search}`,
        'cache-control': 'public, max-age=86400',
      },
    });
  }

  let html;
  let templateHeaders;
  try {
    const res = await env.ASSETS.fetch(new URL('/index.html', url.origin));
    if (!res.ok) return next();
    templateHeaders = res.headers;
    html = await res.text();
  } catch {
    return next();
  }

  const title = meta.title;
  const pageLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: title,
      url: `${SITE_URL}${path}`,
      description: meta.description,
      isPartOf: { '@type': 'WebSite', name: 'Aniraku', url: SITE_URL },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
        {
          '@type': 'ListItem',
          position: 2,
          name: meta.name,
          item: `${SITE_URL}${path}`,
        },
      ],
    },
  ];

  // GEO: answer engines fetch the HTML without executing React. Ship the
  // FAQPage JSON-LD on first byte for the page built to be quoted.
  if (path === '/faq') {
    pageLd.push({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'What is Aniraku?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Aniraku is a free, open-source anime streaming website where you can watch subtitled and dubbed anime online in HD. It uses AniList for titles, cover art, scores and airing schedules, and its client source code is public on GitHub under the GNU AGPL-3.0 license.',
          },
        },
        {
          '@type': 'Question',
          name: 'Is Aniraku free to use?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. Aniraku is completely free — there is no subscription and no payment required to browse the catalog or watch episodes. An optional free account only exists for syncing watch history, bookmarks, ratings and comments across devices.',
          },
        },
        {
          '@type': 'Question',
          name: 'Do I need an account to watch anime on Aniraku?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'No. You can search the catalog, open any title and play episodes as a guest. An account is only needed for account-backed features such as cloud sync, ratings, comments and your profile.',
          },
        },
        {
          '@type': 'Question',
          name: 'Does Aniraku have English subtitles and English dubs?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. Aniraku lists both subtitled and English-dubbed versions whenever a source provides them, and Settings lets you choose your preferred title and character language. Availability still differs between titles and between episodes of the same title.',
          },
        },
        {
          '@type': 'Question',
          name: 'Does Aniraku host the video files itself?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'No. Aniraku is an open-source discovery and playback client: it does not intentionally host or maintain a permanent library of episode files on its own servers.',
          },
        },
        {
          '@type': 'Question',
          name: 'Is Aniraku safe?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Aniraku does not ask for payment details or identity documents, browsing works without signing in, and the site runs no advertising. It stays free because the community supports it voluntarily through Patreon or USDT on BSC (BEP20).',
          },
        },
      ],
    });
  }

  html = upsert(html, /<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`);
  html = upsert(html, /<meta\s+name="title"\s+content="[^"]*"\s*\/?>/, `<meta name="title" content="${esc(title)}" />`);
  html = upsert(html, /<meta\s+name="description"[\s\S]*?\/>/, `<meta name="description" content="${esc(meta.description)}" />`);
  html = upsert(html, /<meta\s+property="og:type"[\s\S]*?\/>/, `<meta property="og:type" content="website" />`);
  html = upsert(html, /<meta\s+property="og:title"[\s\S]*?\/>/, `<meta property="og:title" content="${esc(title)}" />`);
  html = upsert(html, /<meta\s+property="og:description"[\s\S]*?\/>/, `<meta property="og:description" content="${esc(meta.description)}" />`);
  html = upsert(html, /<meta\s+name="twitter:title"[\s\S]*?\/>/, `<meta name="twitter:title" content="${esc(title)}" />`);
  html = upsert(html, /<meta\s+name="twitter:description"[\s\S]*?\/>/, `<meta name="twitter:description" content="${esc(meta.description)}" />`);

  // Personal/utility pages stay out of the index; search-result URLs are
  // thin duplicates of the catalog, so only the clean /search landing page
  // is indexable.
  const noindex =
    meta.noindex === true ||
    (path === '/search' && Boolean(url.searchParams.get('query')));
  if (noindex) {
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
  }

  // Replace the template's homepage canonical instead of appending a second
  // one; keep per-page og:url + JSON-LD below.
  html = upsert(
    html,
    /<link\s+rel="canonical"[^>]*\/?>/,
    `<link rel="canonical" href="${esc(`${SITE_URL}${path}`)}" id="canonical-link" />`,
  );
  html = upsert(
    html,
    /<meta\s+property="og:url"[\s\S]*?\/>/,
    `<meta property="og:url" content="${esc(`${SITE_URL}${path}`)}" />`,
  );
  const inject =
    pageLd
      .map((j) => `  <script type="application/ld+json" data-seo="server">\n  ${ld(j)}\n  </script>`)
      .join('\n') +
    `\n  </head>`;
  html = html.replace('</head>', () => inject);

  const headers = htmlHeaders(templateHeaders);
  if (noindex) headers.set('x-robots-tag', 'noindex, nofollow');
  return new Response(html, { status: 200, headers });
}
