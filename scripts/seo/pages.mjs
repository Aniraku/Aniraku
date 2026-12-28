// scripts/seo/pages.mjs — the indexable static surface of aniraku.tech.
//
// One entry per route in src/App.tsx. `title`, `description`, `h1` and the
// prose are the source used by scripts/prerender.mjs to build the HTML a
// crawler sees before React hydrates. Keep the wording aligned with the
// React page it mirrors (Faq.tsx imports src/data/faqs.json, which this
// module also reads, so those two can never drift).
//
// `collection` marks routes whose body is filled from the anime catalog
// (popular series / movies / airing titles) — that is what gives crawlers
// real, changing, internally-linked content on the hub pages.

import fs from 'node:fs';
import path from 'node:path';

/** Bump when the prose on a static page changes (sitemap lastmod). */
export const CONTENT_UPDATED = '2026-12-14';

const faqs = JSON.parse(
  fs.readFileSync(path.resolve('src/data/faqs.json'), 'utf8'),
);

export const FAQS = faqs;

export const STATIC_PAGES = [
  {
    path: '/',
    title: 'Aniraku — Free Anime Streaming | Watch Sub & Dub Online',
    description:
      'Watch anime online for free on Aniraku. Stream the latest anime episodes in HD with subtitles and dubs. Browse top airing, most popular, and trending anime series and movies.',
    h1: 'Watch anime free — sub and dub, in HD',
    kicker: 'Free anime streaming',
    lede: 'Aniraku is a free, open-source anime streaming site. Browse airing series, movies and complete classics, then watch in HD with subtitles or an English dub. No account is required.',
    schema: 'WebPage',
    ogType: 'website',
    changefreq: 'daily',
    priority: '1.0',
    collection: 'trending',
    collectionHeading: 'Most-watched anime on Aniraku',
    sections: [
      {
        h2: 'What can you watch on Aniraku?',
        html: '<p>The catalog is built from AniList metadata: currently airing TV anime, finished series, movies, OVAs, ONAs and specials. Every title page lists the synopsis, episode count, genres, score and airing status, and links to the episode player.</p>',
      },
      {
        h2: 'Is Aniraku free to use?',
        html: '<p>Yes. There is no subscription, no paywall and no payment details. An optional free account only syncs bookmarks, history and ratings across devices. Voluntary support on Patreon or USDT covers hosting and development and never unlocks features.</p>',
      },
      {
        h2: 'How does streaming work?',
        html: '<p>Open a title, pick an episode, and Aniraku resolves the available playback sources for that episode. Subtitled and dubbed versions are listed separately whenever a source provides them. If one server is unavailable, the player offers the other available options.</p>',
      },
      {
        h2: 'Where does the anime data come from?',
        html: '<p>Titles, cover art, descriptions, scores and airing schedules come from <a href="https://anilist.co" rel="noopener">AniList</a>, with TMDB-backed enrichment for some episode details. The Aniraku client itself is open source under the GNU AGPL-3.0 license.</p>',
      },
      {
        h2: 'Can I install Aniraku on my phone?',
        html: '<p>Yes. Aniraku is a Progressive Web App: open it in a modern browser and choose “Add to Home Screen” (iOS) or “Install app” (Android/Chrome) to get a full-screen, app-like experience without an app store.</p>',
      },
    ],
  },

  {
    path: '/series',
    title: 'Anime Series — Watch TV Anime Online Free | Aniraku',
    description:
      'Browse ongoing and complete anime series on Aniraku. Ongoing shows and finished classics, ordered by popularity, score or release date, streaming free in HD with subtitles and dubs.',
    h1: 'Anime series',
    kicker: 'Browse shows',
    lede: 'Ongoing and complete series, ordered by what people are watching now. Open any title for its synopsis, episode list and player.',
    schema: 'CollectionPage',
    ogType: 'website',
    changefreq: 'daily',
    priority: '0.8',
    collection: 'series',
    collectionHeading: 'Popular anime series',
  },

  {
    path: '/movies',
    title: 'Anime Movies — Watch Anime Films Online Free | Aniraku',
    description:
      'Browse anime films on Aniraku — feature-length stories from the AniList catalog, streaming free in HD with subtitles and dubs. Every film links to its synopsis and player.',
    h1: 'Anime movies',
    kicker: 'Browse films',
    lede: 'Feature films from the Aniraku catalog — long-form stories, one sitting. Open any film for its synopsis, runtime and player.',
    schema: 'CollectionPage',
    ogType: 'website',
    changefreq: 'daily',
    priority: '0.8',
    collection: 'movies',
    collectionHeading: 'Popular anime movies',
  },

  {
    path: '/trending',
    title: 'Trending Anime — Most Popular This Season | Aniraku',
    description:
      'Browse the top trending anime by season and year on Aniraku. Discover the most popular airing, upcoming, and classic titles — watch online free in HD with subtitles and dubs.',
    h1: 'Trending and most popular anime',
    kicker: 'What people watch',
    lede: 'The titles drawing the most attention on Aniraku right now, ranked by AniList popularity. Updated as the season and the catalog change.',
    schema: 'CollectionPage',
    ogType: 'website',
    changefreq: 'daily',
    priority: '0.8',
    collection: 'trending',
    collectionHeading: 'Trending anime',
  },

  {
    path: '/schedule',
    title: 'Anime Schedule — Airing Calendar | Aniraku',
    description:
      'Check the latest anime airing schedule on Aniraku. Find out what anime episodes are airing today and this season, grouped by weekday and linked to each series.',
    h1: 'Anime airing schedule',
    kicker: 'Airing calendar',
    lede: 'What is airing today and this season. The live schedule groups episodes by weekday and refreshes from AniList as episodes air.',
    schema: 'CollectionPage',
    ogType: 'website',
    changefreq: 'daily',
    priority: '0.7',
    collection: 'airing',
    collectionHeading: 'Currently airing anime',
    sections: [
      {
        h2: 'How the schedule works',
        html: '<p>AniList publishes the next airing episode for every ongoing series. Aniraku reads that feed, groups it by day and shows the broadcast time. Times are shown in your local timezone, so the list matches the clock on your device.</p>',
      },
      {
        h2: 'Where to watch an episode after it airs',
        html: '<p>Open any series from the schedule to see its episode list. New episodes normally appear shortly after they air; if a source has not published yet, the episode page will offer the servers that are available.</p>',
      },
    ],
  },

  {
    path: '/shorts',
    title: 'Shorts — Anime Trailers | Aniraku',
    description:
      'Watch anime trailers and teasers in a fast vertical feed on Aniraku. Swipe through upcoming and airing series, then open the full title page to watch.',
    h1: 'Anime trailers and shorts',
    kicker: 'Trailers',
    lede: 'A vertical feed of anime trailers and teasers. Swipe through upcoming and airing series, then open the full title page to watch.',
    schema: 'WebPage',
    ogType: 'website',
    changefreq: 'weekly',
    priority: '0.5',
    sections: [
      {
        h2: 'What are Shorts?',
        html: '<p>Shorts is a trailer-first way to discover anime. Each card plays a short promotional video for a series in the catalog; open the card to reach the full title page, its synopsis and the episode list.</p>',
      },
      {
        h2: 'Finding something to watch',
        html: '<p>If you would rather browse than swipe, the <a href="/trending">trending page</a> ranks titles by popularity, <a href="/series">series</a> and <a href="/movies">movies</a> list the catalog by type, and the <a href="/schedule">schedule</a> shows what is airing this week.</p>',
      },
    ],
  },

  {
    path: '/about',
    title: 'About Aniraku — Open-Source Anime Streaming',
    description:
      'What Aniraku is, how it works, and the open-source project behind it. A free anime streaming client powered by AniList metadata, with no ads and no required account.',
    h1: 'About Aniraku',
    kicker: 'About the project',
    lede: 'Aniraku is a free, open-source client for finding and watching anime. It is built around the catalog: one clear shelf, a player that stays out of the way, and an account you only need when you want one.',
    schema: 'AboutPage',
    ogType: 'website',
    changefreq: 'monthly',
    priority: '0.5',
    sections: [
      {
        h2: 'What Aniraku is',
        html: '<p>Aniraku is an anime streaming site where you can watch in HD with subtitles or an English dub. The catalog, cover art, scores and airing schedule come from AniList; playback is resolved per episode from third-party sources. The site is an independent media client and is not affiliated with AniList, TMDB, or any anime studio.</p>',
      },
      {
        h2: 'Why it exists',
        html: '<p>Most streaming sites bury the catalog under autoplay, banners and account walls. Aniraku starts from the opposite direction: a searchable catalog, a clear title page, and a player that does not fight the episode list. The interface is the same on desktop and phone, built from one source.</p>',
      },
      {
        h2: 'Is Aniraku safe?',
        html: '<p>Aniraku does not ask for payment details or identity documents, browsing works without signing in, and the site runs no advertising. Guest history and bookmarks stay in your own browser. An account is optional and only exists for cross-device sync of bookmarks, history, ratings and comments.</p>',
      },
      {
        h2: 'Open source',
        html: '<p>The client source code is published on <a href="https://github.com/Aniraku/Aniraku" rel="noopener">GitHub</a> under the GNU Affero General Public License v3.0. You can read it, report bugs in the issue tracker, or fork and run your own copy under the license terms.</p>',
      },
      {
        h2: 'Keeping the lights on',
        html: '<p>Aniraku stays free because the community supports it voluntarily — on Patreon, or with USDT on BSC (BEP20). Support covers hosting, releases and open-source development; it never unlocks features and there is no paid tier.</p>',
      },
      {
        h2: 'Contact',
        html: '<p>Product bugs and broken sources belong in the <a href="https://github.com/Aniraku/Aniraku/issues" rel="noopener">issue tracker</a>. Copyright notices follow the process on the <a href="/dmca">DMCA &amp; copyright page</a>. General questions can go to the <a href="/faq">FAQ</a> first.</p>',
      },
    ],
  },

  {
    path: '/faq',
    title: 'Frequently Asked Questions — Aniraku',
    description:
      'Answers to common questions about Aniraku: what it is, whether it is free and safe, English sub and dub support, where the data comes from, devices, privacy and how to report a broken video.',
    h1: 'Frequently asked questions',
    kicker: 'Q&A',
    lede: 'Quick answers about Aniraku — what the site is, how it stays free, which languages it streams, where the data comes from and how to report a problem.',
    schema: 'FAQPage',
    ogType: 'website',
    changefreq: 'monthly',
    priority: '0.6',
    faq: true,
  },

  {
    path: '/privacy',
    title: 'Privacy Policy | Aniraku',
    description:
      'Privacy policy for Aniraku — what information the client may handle, why it is needed, which parts stay in your browser, and the choices you have.',
    h1: 'Privacy Policy',
    kicker: 'Privacy & data controls',
    lede: 'This policy describes the information Aniraku’s hosted client may handle, why it is needed, which parts stay in your browser, and which parts are processed by providers.',
    revision: 'August 29, 2026',
    schema: 'WebPage',
    ogType: 'website',
    changefreq: 'monthly',
    priority: '0.3',
    sections: [
      {
        h2: 'What stays in your browser',
        html: '<p>Guest watch history, bookmarks, settings and episode ratings are stored in your own browser’s local storage. They are not uploaded unless you sign in and enable sync.</p>',
      },
      {
        h2: 'What an account adds',
        html: '<p>An optional account stores the library data you choose to sync — bookmarks, watch history, ratings and comments — so it follows you across devices. Accounts are handled by the site’s authentication and database providers; passwords are never stored by the client.</p>',
      },
      {
        h2: 'Third-party requests',
        html: '<p>Metadata requests go to AniList (and TMDB-backed enrichment for some episode details). Loading a page may therefore disclose your IP address and request headers to those providers, as with any website that embeds remote data.</p>',
      },
      {
        h2: 'Your choices',
        html: '<p>You can browse and watch without an account, clear local storage at any time from your browser settings, and delete an account from Settings when signed in. The site runs no advertising and sets no advertising cookies.</p>',
      },
    ],
  },

  {
    path: '/terms',
    title: 'Terms of Service | Aniraku',
    description:
      'Terms of service for Aniraku — how the open-source anime client, account features, community tools, and third-party metadata sources fit together.',
    h1: 'Terms of Service',
    kicker: 'Using Aniraku',
    lede: 'These terms explain how Aniraku’s hosted web experience, open-source client, account features, community tools, and third-party data sources fit together.',
    revision: 'August 29, 2026',
    schema: 'WebPage',
    ogType: 'website',
    changefreq: 'monthly',
    priority: '0.3',
    sections: [
      {
        h2: 'The hosted site and the source code',
        html: '<p>The Aniraku client is free software under the GNU AGPL-3.0. These terms cover the hosted experience at aniraku.tech; the license governs the source code itself.</p>',
      },
      {
        h2: 'Accounts and community features',
        html: '<p>An account is optional. If you create one, you are responsible for the activity on it and for the content you post in comments, replies, ratings and your profile. Community contributions are subject to the <a href="/community-guidelines">community guidelines</a>.</p>',
      },
      {
        h2: 'Third-party data and playback',
        html: '<p>Titles, images and schedules come from AniList, with TMDB-backed enrichment for some episode details. Playback is resolved from third-party sources whose availability Aniraku does not control. The project is an independent media client and is not affiliated with any studio or streaming service.</p>',
      },
      {
        h2: 'Changes',
        html: '<p>The service and these terms may change as the project develops. The revision date on this page shows when the text last changed; continuing to use the site after a change means you accept the updated terms.</p>',
      },
    ],
  },

  {
    path: '/dmca',
    title: 'Copyright & DMCA Notices | Aniraku',
    description:
      'Copyright and DMCA notices for Aniraku — how to submit a copyright concern or community-content report, and how reviews and counter-notices work.',
    h1: 'Copyright & DMCA',
    kicker: 'Copyright & content reports',
    lede: 'This page explains how to report a copyright concern or community-content issue to the Aniraku project.',
    revision: 'August 29, 2026',
    schema: 'WebPage',
    ogType: 'website',
    changefreq: 'monthly',
    priority: '0.3',
    sections: [
      {
        h2: 'How to submit a notice',
        html: '<p>Email the contact address with the exact URL of the page or episode, the title, the episode or segment reference, and enough information to identify the work. Include your name, contact details and a good-faith statement that the use is not authorised.</p>',
      },
      {
        h2: 'What the project can and cannot remove',
        html: '<p>Aniraku is a discovery and playback client: it does not intentionally host a permanent library of episode files on its own servers. Notices can result in the removal of catalog entries, embedded sources, or links the project controls. Sources hosted elsewhere must be addressed to the host that serves them.</p>',
      },
      {
        h2: 'Community content reports',
        html: '<p>Comments, replies, profiles and ratings can be reported for harassment, hate, spam or other guideline violations using the in-app report control or the issue tracker. Community reports follow the <a href="/community-guidelines">community guidelines</a>.</p>',
      },
    ],
  },

  {
    path: '/license',
    title: 'AGPL-3.0 License | Aniraku',
    description:
      'Aniraku is free software under the GNU AGPL-3.0 — what the license permits, how network use applies, and third-party notices.',
    h1: 'Open Source License',
    kicker: 'Code & attribution',
    lede: 'The Aniraku source code is offered under the GNU Affero General Public License v3.0. This page summarises the practical meaning of that license; the repository’s license file and the official GNU text control if this summary differs.',
    revision: 'August 29, 2026',
    schema: 'WebPage',
    ogType: 'website',
    changefreq: 'yearly',
    priority: '0.2',
    sections: [
      {
        h2: 'What you can do',
        html: '<p>You can read, run, modify and redistribute the source code under the terms of the AGPL-3.0. If you run a modified version as a network service, the license requires you to offer the corresponding source to its users.</p>',
      },
      {
        h2: 'No warranty',
        html: '<p>The software is provided as-is, without warranty of any kind. The project is not liable for how third parties deploy or modify it.</p>',
      },
      {
        h2: 'Third-party notices',
        html: '<p>Aniraku depends on open-source libraries and on metadata from AniList and TMDB. Their licenses and terms apply to their own components. AniList and TMDB are not affiliated with this project.</p>',
      },
    ],
  },

  {
    path: '/cookies',
    title: 'Cookie Policy | Aniraku',
    description:
      'What Aniraku stores in your browser: one cookie for player preferences, local storage for your library and settings, no advertising or tracking cookies, and how to clear it.',
    h1: 'Cookie Policy',
    kicker: 'Cookies & browser storage',
    lede: 'This page lists what Aniraku itself stores in your browser, why it is there, and how long it stays. In short: one cookie for player settings, and no advertising or tracking cookies.',
    revision: 'December 13, 2026',
    schema: 'WebPage',
    ogType: 'website',
    changefreq: 'monthly',
    priority: '0.3',
    sections: [
      {
        h2: 'The one cookie',
        html: '<p>Aniraku sets a single cookie that remembers your player settings. It is not used for advertising, profiling or cross-site tracking.</p>',
      },
      {
        h2: 'Local storage',
        html: '<p>Your library, watch history, bookmarks, theme and preferences are kept in local storage on your device so the site works without an account. Signed-in sync data is stored by the account provider, not in a cookie.</p>',
      },
      {
        h2: 'Clearing it',
        html: '<p>You can clear the cookie and local storage at any time from your browser’s site-data settings. Clearing local storage also removes guest history and bookmarks from that device.</p>',
      },
    ],
  },

  {
    path: '/community-guidelines',
    title: 'Community Guidelines | Aniraku',
    description:
      'Community guidelines for Aniraku — how to take part in comments, replies, profiles, and ratings, what is not allowed, and how reports work.',
    h1: 'Community Guidelines',
    kicker: 'Community & safety',
    lede: 'Aniraku’s community should make it easier to talk about anime, not harder to feel safe. These guidelines apply to comments, replies, profiles, ratings, and any other community contribution.',
    revision: 'August 29, 2026',
    schema: 'WebPage',
    ogType: 'website',
    changefreq: 'monthly',
    priority: '0.3',
    sections: [
      {
        h2: 'Be respectful',
        html: '<p>Disagree with the take, not the person. Harassment, hate speech, threats, doxxing and targeted abuse are not allowed.</p>',
      },
      {
        h2: 'Keep it on topic and spoiler-safe',
        html: '<p>Use the spoiler controls for plot details. Spam, repetitive self-promotion and unrelated links will be removed.</p>',
      },
      {
        h2: 'Reporting and enforcement',
        html: '<p>Report comments or profiles through the in-app control. Reports are reviewed against these guidelines; accounts that repeatedly break them can lose community features.</p>',
      },
    ],
  },

  {
    path: '/search',
    title: 'Search Anime — Browse the Catalog | Aniraku',
    description:
      'Search the Aniraku anime catalog by title, genre, season, and year. Watch anime online for free in HD with subtitles and dubs.',
    h1: 'Search anime',
    kicker: 'Catalog search',
    lede: 'Search the Aniraku catalog by title, genre, season and year. Result pages are generated on demand and are kept out of the search index.',
    schema: 'WebPage',
    ogType: 'website',
    changefreq: 'weekly',
    priority: '0.5',
    // Utility landing page: never in the sitemap. noindex at the document
    // level too, so every /search?query=... URL Google crawls sees noindex
    // in the raw HTML (previously only after hydration — the query URLs
    // showed up as "Duplicate without user-selected canonical").
    sitemap: false,
    noindex: true,
  },
];

/**
 * Auth / private routes. They are generated as static documents too, but
 * always with `noindex, nofollow` and never in the sitemap — otherwise the
 * sitewide SPA fallback made every one of them look like an indexable copy
 * of the homepage.
 */
export const NOINDEX_PAGES = [
  {
    path: '/login',
    title: 'Sign in | Aniraku',
    description:
      'Sign in to sync bookmarks, watch history and ratings across devices.',
    h1: 'Sign in to Aniraku',
    body: '<p>Signing in is optional. It syncs bookmarks, watch history, ratings and comments across devices. You can browse and watch as a guest without an account.</p>',
  },
  {
    path: '/signup',
    title: 'Create an account | Aniraku',
    description:
      'Create a free Aniraku account to sync your library across devices.',
    h1: 'Create an Aniraku account',
    body: '<p>An account is free and optional. It keeps bookmarks, history and ratings in sync across devices. Watching does not require one.</p>',
  },
  {
    path: '/history',
    title: 'Watch history | Aniraku',
    description: 'Your Aniraku watch history.',
    h1: 'Your watch history',
    body: '<p>Your watch history is stored on your device, and synced to your account when you are signed in.</p>',
  },
  {
    path: '/profile',
    title: 'Profile | Aniraku',
    description: 'Your Aniraku profile.',
    h1: 'Your profile',
    body: '<p>Your profile and library are private to your account.</p>',
  },
  {
    path: '/settings',
    title: 'Settings | Aniraku',
    description: 'Aniraku settings.',
    h1: 'Settings',
    body: '<p>Playback, subtitle, theme and account settings live here.</p>',
  },
  {
    path: '/lists',
    title: 'My list | Aniraku',
    description: 'Your saved anime.',
    h1: 'My list',
    body: '<p>Your saved anime, bookmarks and ratings live here.</p>',
  },
  {
    path: '/auth/forgot-password',
    title: 'Reset password | Aniraku',
    description: 'Reset your Aniraku account password.',
    h1: 'Reset your password',
    body: '<p>Enter the email address on your account to receive a password reset link.</p>',
  },
  {
    path: '/auth/new-password',
    title: 'Choose a new password | Aniraku',
    description: 'Choose a new password for your Aniraku account.',
    h1: 'Choose a new password',
    body: '<p>Set a new password for your Aniraku account.</p>',
  },
  {
    path: '/auth/confirm',
    title: 'Confirm your account | Aniraku',
    description: 'Confirm your Aniraku account.',
    h1: 'Confirm your account',
    body: '<p>Your account confirmation link is being verified.</p>',
  },
  {
    path: '/sync/callback',
    title: 'Finishing sign-in | Aniraku',
    description: 'Finishing your Aniraku sign-in.',
    h1: 'Finishing sign-in',
    body: '<p>Completing the authentication handshake. You can return to the catalog if this does not continue.</p>',
  },
];

export const INDEXABLE_STATIC_PAGES = STATIC_PAGES.filter(
  (page) => page.sitemap !== false && page.noindex !== true,
);
