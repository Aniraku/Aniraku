#!/usr/bin/env node
// scripts/generate-catalog.mjs — refresh content/anime-catalog.json.
//
// The catalog is the full non-adult AniList anime catalog
// (TV / TV_SHORT / MOVIE / OVA / ONA / SPECIAL, excluding Hentai) — the same
// population AniList and MyAnimeList expose. Each title becomes one
// prerendered canonical page (/watch/{id}/{slug}); /info is a 301.
//
// Why the mirror endpoint: the official AniList API caps pagination at 5,000
// entries, which cannot cover the ~18,000-title catalog. The Aniraku mirror
// (graphql.aniraku.tech, same data, no rate limits; needs the site Origin /
// Referer / UA headers) supports full pagination. Override with
// ANILIST_ENDPOINT=https://graphql.anilist.co for a capped subset.
//
// Refresh is automated by .github/workflows/seo-refresh.yml (daily schedule +
// workflow_dispatch), or run locally:
//
//   npm run catalog
//
// Env:
//   SEO_CATALOG_LIMIT   max titles kept (default 19000 — fits the Cloudflare
//                       Pages 20,000-file limit with one page per title)
//   ANILIST_ENDPOINT    override endpoint

import fs from 'node:fs';
import path from 'node:path';
import { stripTags, truncate, animeSlug } from './seo/site.mjs';

const ENDPOINT =
  process.env.ANILIST_ENDPOINT || 'https://graphql.aniraku.tech/';
const IS_MIRROR = /aniraku\.tech/i.test(ENDPOINT);
const LIMIT = Number(process.env.SEO_CATALOG_LIMIT || 19000);
const PER_PAGE = 50;
// The mirror has no rate limit (parallel pages); the official API allows 30
// requests/min, so stay sequential and spaced there.
const CONCURRENCY = IS_MIRROR ? 5 : 1;
const MIN_INTERVAL_MS = IS_MIRROR ? 40 : 2200;
const MAX_ATTEMPTS = 6;
const BACKOFF_BASE_MS = 5000;
const BACKOFF_CAP_MS = 120000;
// The mirror gates on a browser UA + site Origin/Referer (the same gate the
// web client passes); the official API accepts a descriptive UA.
const USER_AGENT = IS_MIRROR
  ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
  : 'AnirakuCatalog/1.0 (+https://www.aniraku.tech; contact via repo issues)';
const ORIGIN_HEADERS = IS_MIRROR
  ? {
      Origin: 'https://www.aniraku.tech',
      Referer: 'https://www.aniraku.tech/',
    }
  : {};

const OUT_FILE = path.resolve('content/anime-catalog.json');
const META_FILE = path.resolve('content/anime-catalog.meta.json');

const MEDIA_FIELDS = `
  id
  title { english romaji native }
  description(asHtml: false)
  coverImage { extraLarge color }
  bannerImage
  format
  episodes
  duration
  status
  season
  seasonYear
  startDate { year month day }
  endDate { year month day }
  averageScore
  popularity
  genres
  updatedAt
  studios(isMain: true) { nodes { name } }
`;

// Full catalog query — stable ID-ascending pagination so pages never overlap
// or skip rows while the list changes underneath.
const CATALOG_QUERY = `query ($page: Int) {
  Page(page: $page, perPage: ${PER_PAGE}) {
    pageInfo { total lastPage hasNextPage currentPage }
    media(
      type: ANIME
      isAdult: false
      genre_not_in: ["Hentai"]
      format_in: [TV, TV_SHORT, MOVIE, OVA, ONA, SPECIAL]
      sort: [ID]
    ) {
      ${MEDIA_FIELDS}
    }
  }
}`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let lastRequestAt = 0;

async function request(page, label) {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const since = Date.now() - lastRequestAt;
    if (since < MIN_INTERVAL_MS) await sleep(MIN_INTERVAL_MS - since);
    lastRequestAt = Date.now();

    let response;
    try {
      response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
          ...ORIGIN_HEADERS,
        },
        body: JSON.stringify({ query: CATALOG_QUERY, variables: { page } }),
      });
    } catch (error) {
      const wait = Math.min(
        BACKOFF_BASE_MS * 2 ** (attempt - 1),
        BACKOFF_CAP_MS,
      );
      console.warn(
        `  ${label} p${page}: network error (${error.message}); retry in ${wait}ms`,
      );
      await sleep(wait);
      continue;
    }

    if (response.status === 429 || response.status >= 500) {
      const retryAfter = Number(response.headers.get('retry-after'));
      const wait =
        Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, BACKOFF_CAP_MS)
          : Math.min(BACKOFF_BASE_MS * 2 ** (attempt - 1), BACKOFF_CAP_MS);
      console.warn(
        `  ${label} p${page}: HTTP ${response.status}; retry in ${wait}ms`,
      );
      await sleep(wait);
      continue;
    }

    if (!response.ok) {
      const body = (await response.text().catch(() => '')).slice(0, 300);
      throw new Error(
        `HTTP ${response.status} from ${ENDPOINT} (${label}): ${body}`,
      );
    }

    const json = await response.json();
    if (!json.data?.Page) {
      throw new Error(
        `GraphQL error (${label}): ${JSON.stringify(json.errors || json).slice(0, 300)}`,
      );
    }
    return json.data.Page;
  }
  throw new Error(`${label} page ${page} failed after ${MAX_ATTEMPTS} attempts`);
}

function dateString(date) {
  if (!date?.year) return null;
  const month = String(date.month || 1).padStart(2, '0');
  const day = String(date.day || 1).padStart(2, '0');
  return `${date.year}-${month}-${day}`;
}

function toEntry(media, featured) {
  const rawTitle = media.title?.english || media.title?.romaji;
  if (!rawTitle) return null;
  const description = stripTags(media.description || '');
  return {
    id: media.id,
    title: {
      english: media.title?.english || null,
      romaji: media.title?.romaji || null,
      native: media.title?.native || null,
    },
    slug: animeSlug(media.title),
    desc: truncate(description, 600),
    cover: media.coverImage?.extraLarge || null,
    banner: media.bannerImage || null,
    format: media.format || 'TV',
    episodes: Number(media.episodes) || 0,
    duration: Number(media.duration) || 0,
    status: media.status || null,
    score: Number(media.averageScore) || 0,
    popularity: Number(media.popularity) || 0,
    season: media.season || null,
    year: Number(media.seasonYear) || Number(media.startDate?.year) || null,
    start: dateString(media.startDate),
    end: dateString(media.endDate),
    genres: Array.isArray(media.genres) ? media.genres : [],
    studio: media.studios?.nodes?.[0]?.name || null,
    updated: Number(media.updatedAt) || 0,
    featured: featured === true,
  };
}

async function main() {
  console.log(`Catalog endpoint: ${ENDPOINT}`);
  console.log(
    `Fetching the full anime catalog (limit ${LIMIT}, ${CONCURRENCY} parallel pages)`,
  );

  const first = await request(1, 'catalog');
  const lastPage = Math.max(1, Number(first.pageInfo?.lastPage) || 1);
  const total = Number(first.pageInfo?.total) || 0;
  console.log(
    `  API reports ${total} titles across ${lastPage} pages (perPage ${PER_PAGE})`,
  );

  const pages = new Map();
  pages.set(1, first);
  let nextPage = 2;
  let fetched = first.media?.length || 0;
  let donePages = 1;

  const worker = async () => {
    for (;;) {
      const page = nextPage;
      if (page > lastPage) return;
      nextPage += 1;
      const data = await request(page, 'catalog');
      pages.set(page, data);
      fetched += data.media?.length || 0;
      donePages += 1;
      if (donePages % 25 === 0 || donePages === lastPage) {
        console.log(`  page ${donePages}/${lastPage} — ${fetched} rows`);
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, Math.max(lastPage - 1, 1)) }, worker),
  );

  const byId = new Map();
  for (let page = 1; page <= lastPage; page++) {
    const data = pages.get(page);
    if (!data) continue;
    for (const row of data.media || []) {
      if (!row?.id || byId.has(row.id)) continue;
      const entry = toEntry(row, row.status === 'RELEASING');
      if (entry) byId.set(row.id, entry);
    }
  }

  // Airing titles first, then popularity (loadCatalog re-sorts popularity
  // desc for the prerender/sitemap order). Slice only protects against API
  // growth beyond the Cloudflare Pages file budget.
  const entries = [...byId.values()].sort(
    (a, b) =>
      Number(b.featured) - Number(a.featured) ||
      b.popularity - a.popularity ||
      a.id - b.id,
  );
  const kept = entries.slice(0, LIMIT);
  if (kept.length === 0)
    throw new Error('No catalog entries fetched — aborting.');
  if (entries.length > LIMIT) {
    console.warn(
      `  WARNING: ${entries.length} titles fetched; kept ${LIMIT} ` +
        '(raise SEO_CATALOG_LIMIT once the Cloudflare Pages file budget allows).',
    );
  }

  // Hard validation before writing: unique ids, usable slugs.
  const ids = new Set();
  const slugs = new Set();
  for (const entry of kept) {
    if (!Number.isInteger(entry.id) || entry.id <= 0) {
      throw new Error(`Invalid anime id: ${entry.id}`);
    }
    if (ids.has(entry.id)) throw new Error(`Duplicate id ${entry.id}`);
    ids.add(entry.id);
    if (!entry.slug) throw new Error(`Empty slug for id ${entry.id}`);
    const key = `${entry.id}/${entry.slug}`;
    if (slugs.has(key)) throw new Error(`Duplicate path ${key}`);
    slugs.add(key);
  }

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  const json = `[\n${kept.map((entry) => JSON.stringify(entry)).join(',\n')}\n]\n`;
  fs.writeFileSync(OUT_FILE, json, 'utf8');

  // No wall-clock timestamp here: the daily refresh workflow commits only when
  // the catalog actually changed, so a byte-stable meta file keeps no-op runs
  // from triggering a Pages deploy. Freshness lives in each entry's updatedAt.
  const meta = {
    endpoint: ENDPOINT,
    count: kept.length,
    featured: kept.filter((entry) => entry.featured).length,
    source: {
      total,
      pages: lastPage,
      filters:
        'type: ANIME, isAdult: false, genre_not_in: [Hentai], format_in: [TV, TV_SHORT, MOVIE, OVA, ONA, SPECIAL]',
    },
  };
  fs.writeFileSync(META_FILE, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');

  const bytes = Buffer.byteLength(json, 'utf8');
  console.log(
    `\nWrote ${kept.length} titles (${kept.filter((e) => e.featured).length} featured) to ` +
      `${path.relative(process.cwd(), OUT_FILE)} — ${(bytes / 1024 / 1024).toFixed(2)} MiB`,
  );
  console.log(
    `Next: npm run sitemap (rewrites public/sitemaps from this catalog), then npm run build (prerenders).`,
  );
}

main().catch((error) => {
  console.error(`\nFATAL: ${error.message}`);
  process.exit(1);
});
