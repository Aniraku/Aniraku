#!/usr/bin/env node
// scripts/generate-catalog.mjs — refresh content/anime-catalog.json.
//
// Why a curated catalog instead of the whole 20k-title AniList dump:
//   * Google will not index 20k templated pages on a young site. Submitting
//     them burned the crawl budget and produced the 19,997 "Discovered —
//     currently not indexed" rows in Search Console.
//   * Prerendering needs a file per URL. 20k anime × info+watch would exceed
//     Cloudflare Pages' 20,000-file deployment limit.
//   * The top titles by popularity + everything currently airing covers the
//     search demand that actually exists, and keeps every prerendered page
//     genuinely useful.
//
// The output is committed, so `npm run build` never touches the network.
// Re-run this weekly (or via workflow_dispatch) to keep the catalog fresh:
//
//   npm run catalog
//
// Env:
//   SEO_CATALOG_LIMIT   max titles kept (default 2000)
//   ANILIST_ENDPOINT    override (default https://graphql.anilist.co)

import fs from 'node:fs';
import path from 'node:path';
import { stripTags, truncate, animeSlug } from './seo/site.mjs';

const ENDPOINT = process.env.ANILIST_ENDPOINT || 'https://graphql.anilist.co';
const LIMIT = Number(process.env.SEO_CATALOG_LIMIT || 2000);
const PER_PAGE = 50;
const MIN_INTERVAL_MS = 2200; // ~27 req/min, under AniList's 30/min window
const MAX_ATTEMPTS = 6;
const BACKOFF_BASE_MS = 5000;
const BACKOFF_CAP_MS = 120000;
const USER_AGENT =
  'AnirakuCatalog/1.0 (+https://www.aniraku.tech; contact via repo issues)';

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

// Each job is a slice of demand we want covered. Overlap is expected and
// deduped by id.
const JOBS = [
  { label: 'all-time popular', sort: 'POPULARITY_DESC', pages: 60 },
  { label: 'trending now', sort: 'TRENDING_DESC', pages: 10, featured: true },
  {
    label: 'currently airing',
    sort: 'POPULARITY_DESC',
    status: 'RELEASING',
    pages: 20,
    featured: true,
  },
  {
    label: 'top rated',
    sort: 'SCORE_DESC',
    popularityGreater: 25000,
    pages: 10,
  },
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildQuery(job) {
  const filters = ['type: ANIME', 'isAdult: false', 'genre_not_in: ["Hentai"]'];
  if (job.status) filters.push(`status: ${job.status}`);
  if (job.popularityGreater)
    filters.push(`popularity_greater: ${job.popularityGreater}`);
  return `query ($page: Int) {
    Page(page: $page, perPage: ${PER_PAGE}) {
      pageInfo { hasNextPage }
      media(${filters.join(', ')}, sort: [${job.sort}]) {
        ${MEDIA_FIELDS}
      }
    }
  }`;
}

let lastRequestAt = 0;

async function request(query, page, label) {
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
        },
        body: JSON.stringify({ query, variables: { page } }),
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
  throw new Error(
    `${label} page ${page} failed after ${MAX_ATTEMPTS} attempts`,
  );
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
    `Keeping up to ${LIMIT} titles (popular + trending + airing + top rated)`,
  );

  const byId = new Map();
  const featuredIds = new Set();

  for (const job of JOBS) {
    const query = buildQuery(job);
    let fetched = 0;
    for (let page = 1; page <= job.pages; page++) {
      const data = await request(query, page, job.label);
      const media = data.media || [];
      if (media.length === 0) break;
      for (const row of media) {
        const isFeatured = job.featured === true;
        if (isFeatured) featuredIds.add(row.id);
        if (!byId.has(row.id)) {
          const entry = toEntry(row, isFeatured);
          if (entry) byId.set(row.id, entry);
        } else if (isFeatured) {
          byId.get(row.id).featured = true;
        }
      }
      fetched += media.length;
      if (media.length < PER_PAGE || data.pageInfo?.hasNextPage === false)
        break;
      if (page % 5 === 0) {
        console.log(
          `  ${job.label}: page ${page}, ${fetched} rows, ${byId.size} unique`,
        );
      }
    }
    console.log(
      `  ${job.label}: done — ${fetched} rows, ${byId.size} unique so far`,
    );
  }

  // Featured (airing/trending) first, then popularity. Airing titles are what
  // the homepage and schedule need this week; classics still fill the rest.
  const entries = [...byId.values()].sort(
    (a, b) =>
      Number(b.featured) - Number(a.featured) ||
      b.popularity - a.popularity ||
      a.id - b.id,
  );

  const kept = entries.slice(0, LIMIT);
  if (kept.length === 0)
    throw new Error('No catalog entries fetched — aborting.');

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

  const meta = {
    generatedAt: new Date().toISOString(),
    endpoint: ENDPOINT,
    count: kept.length,
    featured: kept.filter((entry) => entry.featured).length,
    jobs: JOBS.map(({ label, sort, pages, status, popularityGreater }) => ({
      label,
      sort,
      pages,
      ...(status ? { status } : {}),
      ...(popularityGreater ? { popularityGreater } : {}),
    })),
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
