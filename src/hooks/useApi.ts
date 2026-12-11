import axios from 'axios';
import type { Anime } from './animeInterface';
import {
  playbackUrl, API_BASE } from '../lib/apiBase';
import { year, getCurrentSeason, getNextSeason } from './useTIme';

// Aniraku data layer — post-Consumet wiring
// - Metadata (search, lists, anime info): AniList GraphQL DIRECT to the
//   Aniraku mirror in production (the deployed browser supplies the
//   Origin/Referer/UA). Localhost uses the Vite proxy because its Origin
//   is not the Aniraku one. No Pages Function invocation is spent here.
//   Library writes (progress / scores / import / export) go through the
//   Aniraku Backend (`/api/v1/sync*`, `/api/v1/import|export/*`) which owns
//   the OAuth tokens and applies its own provider pacing.
// - Episodes metadata: Aniraku Backend (AniZip + TMDB merge)
// - Streaming: Aniraku Backend (POST /api/v1/stream, GET /api/v1/servers)

function ensureUrlEndsWithSlash(url: string): string {
  return url.endsWith('/') ? url : `${url}/`;
}

// Aniraku API base (streaming + episode metadata). Full switch: no Consumet.
// Example: VITE_BACKEND_URL="https://<backend-host>/"
// lib/apiBase owns endpoint resolution (env + runtime assembly) — this
// module never sees the host as a literal.
const ANIRAKU_BASE = API_BASE; // '' = same-origin; templates carry the leading slash

export const ANIRAKU_API_BASE = ANIRAKU_BASE;

// Subtitle (and other media) URLs from Aniraku arrive RAW — the backend
// deliberately does not proxy-wrap them (see proxySources in the backend:
// the web client must wrap them itself with headers + cache nonce).
export function proxiedMediaUrl(
  url: string,
  headers?: Record<string, string> | null,
) {
  if (!url || url.includes('/api/v1/proxy?')) return playbackUrl(url);
  const h =
    headers && Object.keys(headers).length > 0
      ? `&headers=${encodeURIComponent(JSON.stringify(headers))}`
      : '';
  // Media bytes ride the PLAYBACK base (the backend directly on deployments
  // that bypass the function) — metadata stays on the function.
  return `${playbackUrl(`${ANIRAKU_BASE}/api/v1/proxy`)}?url=${encodeURIComponent(url)}${h}`;
}

// AniList metadata goes straight to the Aniraku mirror in production: the
// deployed page's browser supplies the Aniraku Origin/Referer and UA itself,
// so no Function invocation is spent on metadata. Local development uses the
// Vite proxy only because localhost's Origin would be rejected.
// The host is base64-encoded so it is not a plain literal in the bundle.
const GRAPHQL_HOST_B64 =
  (import.meta.env.VITE_GRAPHQL_HOST_B64 as string | undefined) ||
  'Z3JhcGhxbC5hbmlyYWt1LnRlY2g=';
export const ANILIST_GRAPHQL = import.meta.env.DEV
  ? '/api/v1/graphql'
  : `https://${atob(GRAPHQL_HOST_B64)}`;
export const ANIRAKU_GRAPHQL_MIRROR = ANILIST_GRAPHQL;
export const ANIRAKU_GRAPHQL_UNLIMITED = true;

// Minimal client-side rate limiter for the official API: at most 80
// requests per rolling 60s window; extra requests wait their turn instead
// of hammering AniList into 429s.
const OFFICIAL_RATE_LIMIT = 80;
const OFFICIAL_WINDOW_MS = 60_000;
const officialRequestTimes: number[] = [];

async function acquireOfficialSlot(): Promise<void> {
  // The mirror is the primary now; official is the transport fallback and
  // the text-search fallback while the mirror's paginated search resolver
  // returns empty pages. Rate-limit every official call.
  for (;;) {
    const now = Date.now();
    while (
      officialRequestTimes.length > 0 &&
      now - officialRequestTimes[0] > OFFICIAL_WINDOW_MS
    ) {
      officialRequestTimes.shift();
    }
    if (officialRequestTimes.length < OFFICIAL_RATE_LIMIT) {
      officialRequestTimes.push(now);
      return;
    }
    const waitMs = OFFICIAL_WINDOW_MS - (now - officialRequestTimes[0]) + 50;
    await new Promise((resolve) => setTimeout(resolve, Math.max(waitMs, 200)));
  }
}
// MAIN: transport-level fallback (official API is also the primary here —
// the second attempt is a deliberate retry after limiter/backoff paths).
const OFFICIAL_FALLBACK_GRAPHQL = 'https://graphql.anilist.co';
// Module-level AniList availability signal for the global outage banner.
// Only TRUE outages (network failure, 5xx, 429) flip the banner — ordinary
// GraphQL errors (validation, not-found) and 4xx must not flap it.
function reportAnilistStatus(unavailable: boolean): void {
  if (typeof window !== 'undefined')
    window.dispatchEvent(
      new CustomEvent('aniraku:anilist-status', { detail: { unavailable } }),
    );
}

const SKIP_TIMES = ensureUrlEndsWithSlash(
  (import.meta.env.VITE_SKIP_TIMES as string) || 'https://api.aniskip.com/',
);
// Plain axios for direct calls (no API-key header — AniList + Aniraku public
// endpoints don't use it). Keep a keyed instance only for legacy proxy use.
const directAxios = axios.create({ timeout: 15000 });
// Metadata gets a tighter deadline: a stalled mirror should fall back to
// official AniList quickly instead of holding the page for 15 seconds.
const graphqlAxios = axios.create({ timeout: 8000 });
// Aniraku /servers fans out to every provider (up to ~90s server-side), so it
// needs its own long-timeout client. /stream gets 55s per request.
const anirakuLongAxios = axios.create({ timeout: 100000 });

// AniList -> Aniraku shape adapters (keep UI components untouched)

function mapAnilistStatus(s?: string | null): string {
  switch ((s || '').toUpperCase()) {
    case 'RELEASING':
      return 'Ongoing';
    case 'FINISHED':
      return 'Completed';
    case 'NOT_YET_RELEASED':
      return 'Not yet aired';
    case 'CANCELLED':
      return 'Cancelled';
    case 'HIATUS':
      return 'Hiatus';
    default:
      return s || 'Unknown';
  }
}

function pickImage(coverImage: any, bannerImage?: string) {
  const img =
    coverImage?.extraLarge || coverImage?.large || coverImage?.medium || '';
  // Grid thumbnail: large-first. extraLarge decodes to multi-MB bitmaps
  // that dominate tab RAM when grids hold dozens of cards; large (~230px)
  // is plenty at card size. Detail/hero/SEO keep full `img`.
  const thumbnail =
    coverImage?.large || coverImage?.medium || coverImage?.extraLarge || '';
  const cover = bannerImage || img || '';
  return { img, thumbnail, cover };
}

export function mapAnilistMediaToAnime(m: any) {
  const { img, thumbnail, cover } = pickImage(m?.coverImage, m?.bannerImage);
  const nextAiring = m?.nextAiringEpisode
    ? {
        episode: m.nextAiringEpisode.episode,
        airingAt: m.nextAiringEpisode.airingAt,
        // Consumet compat: Watch.tsx reads nextAiringEpisode.airingTime
        airingTime: m.nextAiringEpisode.airingAt,
        timeUntilAiring: m.nextAiringEpisode.timeUntilAiring,
      }
    : undefined;
  return {
    id: String(m?.id ?? ''),
    malId: m?.idMal != null ? String(m.idMal) : '',
    title: {
      romaji: m?.title?.romaji ?? '',
      english: m?.title?.english ?? '',
      native: m?.title?.native ?? '',
      userPreferred: m?.title?.userPreferred ?? '',
    },
    synonyms: m?.synonyms ?? [],
    isLicensed: false,
    isAdult: !!m?.isAdult,
    countryOfOrigin: m?.countryOfOrigin ?? '',
    image: img,
    thumbnail,
    imageHash: '',
    cover,
    coverHash: '',
    description: m?.description ?? '',
    status: mapAnilistStatus(m?.status),
    releaseDate: m?.seasonYear ?? m?.startDate?.year ?? 0,
    totalEpisodes: m?.episodes ?? 0,
    currentEpisode: nextAiring
      ? Math.max((nextAiring.episode ?? 1) - 1, 0)
      : (m?.episodes ?? 0),
    rating: typeof m?.averageScore === 'number' ? m.averageScore / 10 : 0,
    duration: m?.duration ?? 0,
    genres: m?.genres ?? [],
    studios: Array.isArray(m?.studios?.nodes)
      ? m.studios.nodes.map((s: any) => s?.name).filter(Boolean)
      : Array.isArray(m?.studios)
        ? m.studios
        : [],
    subOrDub: 'sub',
    season: m?.season ?? '',
    popularity: m?.popularity ?? 0,
    type: m?.format ?? 'TV',
    startDate: m?.startDate ?? { year: 0, month: 0, day: 0 },
    endDate: m?.endDate ?? { year: 0, month: 0, day: 0 },
    // AniList last-edit unix seconds — powers the card "6h ago" badge.
    updatedAt: m?.updatedAt ?? 0,
    trailer: m?.trailer ?? { id: '', site: '' },
    nextAiringEpisode: nextAiring,
    // No manga route: drop manga/novel nodes from recommendations.
    recommendations: Array.isArray(m?.recommendations?.nodes)
      ? m.recommendations.nodes
          .map((r: any) => r?.mediaRecommendation ?? r ?? {})
          .filter(
            (media: any) =>
              media?.id &&
              media?.type !== 'MANGA' &&
              media?.format !== 'MANGA' &&
              media?.format !== 'NOVEL',
          )
          .map((media: any) => {
            const {
              img: rImg,
              thumbnail: rThumb,
              cover: rCover,
            } = pickImage(media?.coverImage, media?.bannerImage);
            return {
              id: String(media?.id ?? ''),
              malId: media?.idMal != null ? String(media.idMal) : '',
              title: {
                romaji: media?.title?.romaji ?? '',
                english: media?.title?.english ?? '',
                native: media?.title?.native ?? '',
                userPreferred: media?.title?.userPreferred ?? '',
              },
              status: mapAnilistStatus(media?.status),
              episodes: media?.episodes ?? 0,
              image: rImg,
              thumbnail: rThumb,
              imageHash: '',
              cover: rCover,
              coverHash: '',
              rating:
                typeof media?.averageScore === 'number'
                  ? media.averageScore / 10
                  : 0,
              type: media?.format ?? '',
              // NSFW gate: genres let isNsfw/filterAdult decide the
              // Hentai-genre rule for recommendation cards.
              genres: Array.isArray(media?.genres) ? media.genres : [],
              description: media?.description ?? '',
            };
          })
      : [],
    characters: [],
    // No manga route: drop manga/novel nodes from relations.
    relations: Array.isArray(m?.relations?.edges)
      ? m.relations.edges
          .map((e: any) => e ?? {})
          .filter(
            (e: any) =>
              e?.node?.id &&
              e?.node?.type !== 'MANGA' &&
              e?.node?.format !== 'MANGA' &&
              e?.node?.format !== 'NOVEL',
          )
          .map((e: any) => {
            const node = e?.node ?? {};
            const {
              img: relImg,
              thumbnail: relThumb,
              cover: relCover,
            } = pickImage(node?.coverImage, node?.bannerImage);
            return {
              id: String(node?.id ?? ''),
              malId: node?.idMal != null ? String(node.idMal) : '',
              relationType: e?.relationType ?? '',
              title: {
                romaji: node?.title?.romaji ?? '',
                english: node?.title?.english ?? '',
                native: node?.title?.native ?? '',
                userPreferred: node?.title?.userPreferred ?? '',
              },
              status: mapAnilistStatus(node?.status),
              episodes: node?.episodes ?? 0,
              image: relImg,
              thumbnail: relThumb,
              imageHash: '',
              cover: relCover,
              coverHash: '',
              rating:
                typeof node?.averageScore === 'number'
                  ? node.averageScore / 10
                  : 0,
              type: node?.format ?? node?.type ?? '',
              genres: Array.isArray(node?.genres) ? node.genres : [],
              description: node?.description ?? '',
            };
          })
      : [],
    mappings: [],
    // Details card row: `Official Site: <link>` reads externalLinks and
    // picks the entry whose site is exactly `Official Site` (WatchRoute Wn).
    externalLinks: Array.isArray(m?.externalLinks)
      ? m.externalLinks.filter((l: any) => l?.site && l?.url)
      : [],
    artwork: cover
      ? [{ img: cover, type: 'banner', providerId: 'anilist' }]
      : [],
    episodes: [],
    color: m?.coverImage?.color ?? '#999999',
  };
}

// The mirror now handles parallel metadata reads well (measured: four
// independent queries ~0.3s in parallel vs ~1.1s serialized), so allow a
// small burst. High-priority (above-the-fold) work still jumps the queue;
// background rails run after it.
const ANILIST_MAX_CONCURRENT = 6;
let anilistActive = 0;
const anilistHighWaiting: Array<() => void> = [];
const anilistLowWaiting: Array<() => void> = [];

type AnilistPriority = 'high' | 'low';

function acquireAnilistSlot(
  priority: AnilistPriority = 'high',
): Promise<() => void> {
  return new Promise((resolve) => {
    const grant = () => {
      anilistActive += 1;
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        anilistActive = Math.max(0, anilistActive - 1);
        // Above-the-fold work always wins over background warmups.
        (anilistHighWaiting.shift() ?? anilistLowWaiting.shift())?.();
      });
    };
    if (anilistActive < ANILIST_MAX_CONCURRENT) grant();
    else if (priority === 'high') anilistHighWaiting.push(grant);
    else anilistLowWaiting.push(grant);
  });
}

export async function anilistQuery(
  query: string,
  variables: Record<string, any>,
  priority: AnilistPriority = 'high',
  preferOfficial = false,
) {
  // In-flight dedup: mount fan-out (hero + rails + tabs) and remounts often
  // fire the identical POST twice — share one request.
  const key = `${query.length}:${JSON.stringify(variables)}:${
    preferOfficial ? 'official' : 'mirror'
  }`;
  const inflight = anilistInflight.get(key);
  if (inflight) return inflight;

  // Short-TTL response cache for public metadata reads. Most callers go
  // straight to anilistQuery (supplementary info, sync batch, relations)
  // without the session-storage wrappers the list/detail fetchers use, so
  // revisiting a page re-fired identical POSTs. 60s keeps airing/count
  // data fresh enough while collapsing remount storms; errors are never
  // cached, and user-scoped traffic never reaches this layer (Apollo +
  // authService carry their own authenticated reads to official AniList).
  const cached = anilistResponseCache.get(key);
  if (cached && Date.now() - cached.at < ANILIST_CACHE_TTL_MS) {
    return cached.data;
  }
  if (cached) anilistResponseCache.delete(key);

  const post = (endpoint: string) =>
    graphqlAxios.post(
      endpoint,
      { query, variables },
      {
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
      },
    );

  const task = (async () => {
    const release = await acquireAnilistSlot(priority);
    try {
    let lastError: unknown;
    // Endpoints in order: the Aniraku mirror first, then official AniList —
    // a slow/unreachable primary can no longer take the site down.
    // GraphQL-level errors do NOT trigger the fallback (the endpoint is up;
    // the query is the problem).
    const endpoints = preferOfficial
      ? [OFFICIAL_FALLBACK_GRAPHQL, ANILIST_GRAPHQL]
      : [ANILIST_GRAPHQL, OFFICIAL_FALLBACK_GRAPHQL];
    for (const endpoint of endpoints) {
      try {
        if (endpoint !== ANILIST_GRAPHQL) await acquireOfficialSlot();
        const { data } = await post(endpoint);
        if ((data as any)?.errors?.length) {
          // GraphQL-level error (bad id, validation, not-found) is NOT an
          // outage — only network/5xx/429 flip the banner.
          reportAnilistStatus(false);
          throw new Error(
            `AniList error: ${(data as any).errors[0]?.message || 'unknown'}`,
          );
        }
        reportAnilistStatus(false);
        const result = (data as any)?.data;
        cacheAnilistResponse(key, result);
        return result;
      } catch (err) {
        lastError = err;
        const status = (err as { response?: { status?: number } })?.response
          ?.status;
        const transportFailure =
          status === undefined ||
          status === 429 ||
          (status >= 500 && status <= 599);
        if (!transportFailure) {
          reportAnilistStatus(false);
          throw err;
        }
        reportAnilistStatus(true);
      }
    }
    throw lastError;
    } finally {
      release();
    }
  })();
  anilistInflight.set(key, task);
  void task.then(
    () => {
      if (anilistInflight.get(key) === task) anilistInflight.delete(key);
    },
    () => {
      if (anilistInflight.get(key) === task) anilistInflight.delete(key);
    },
  );
  return task;
}

const anilistInflight = new Map<string, Promise<unknown>>();

/** Bounded 60s memo for successful public-metadata reads (see anilistQuery). */
const ANILIST_CACHE_TTL_MS = 60_000;
const ANILIST_CACHE_MAX = 80;
const anilistResponseCache = new Map<string, { data: unknown; at: number }>();

function cacheAnilistResponse(key: string, data: unknown): void {
  if (data == null) return;
  if (anilistResponseCache.size >= ANILIST_CACHE_MAX) {
    const oldest = anilistResponseCache.keys().next().value;
    if (oldest !== undefined) anilistResponseCache.delete(oldest);
  }
  anilistResponseCache.set(key, { data, at: Date.now() });
}

// Session-storage cache (unchanged behaviour)

function generateCacheKey(...args: string[]) {
  return args.join('-');
}

interface CacheItem {
  value: any;
  timestamp: number;
}

function createOptimizedSessionStorageCache(
  maxSize: number,
  maxAge: number,
  cacheKey: string,
) {
  const cache = new Map<string, CacheItem>(
    JSON.parse(sessionStorage.getItem(cacheKey) || '[]'),
  );
  const keys = new Set<string>(cache.keys());

  function isItemExpired(item: CacheItem) {
    return Date.now() - item.timestamp > maxAge;
  }

  function updateSessionStorage() {
    try {
      sessionStorage.setItem(
        cacheKey,
        JSON.stringify(Array.from(cache.entries())),
      );
    } catch {
      // Quota full: drop the oldest entry and retry once. Without the retry
      // the in-memory cache kept growing while persistence silently stopped.
      const oldestKey: string | undefined = keys.values().next().value;
      if (oldestKey === undefined) return;
      cache.delete(oldestKey);
      keys.delete(oldestKey);
      try {
        sessionStorage.setItem(
          cacheKey,
          JSON.stringify(Array.from(cache.entries())),
        );
      } catch {
        // Still over quota — keep serving from memory.
      }
    }
  }

  return {
    get(key: string) {
      if (cache.has(key)) {
        const item = cache.get(key);
        if (!isItemExpired(item!)) {
          keys.delete(key);
          keys.add(key);
          return item!.value;
        }
        cache.delete(key);
        keys.delete(key);
      }
      return undefined;
    },
    set(key: string, value: any) {
      if (cache.size >= maxSize) {
        const oldestKey: string | undefined = keys.values().next().value;
        if (oldestKey !== undefined) {
          cache.delete(oldestKey);
          keys.delete(oldestKey);
        }
      }
      keys.add(key);
      cache.set(key, { value, timestamp: Date.now() });
      updateSessionStorage();
    },
    delete(key: string) {
      cache.delete(key);
      keys.delete(key);
      updateSessionStorage();
    },
  };
}

const CACHE_SIZE = 50;
const CACHE_MAX_AGE = 24 * 60 * 60 * 1000;

function createCache(cacheKey: string) {
  return createOptimizedSessionStorageCache(
    CACHE_SIZE,
    CACHE_MAX_AGE,
    cacheKey,
  );
}

interface FetchOptions {
  type?: string;
  season?: string;
  format?: string;
  sort?: string[];
  genres?: string[];
  tags?: string[];
  id?: string;
  year?: string;
  status?: string;
  source?: string;
  countryOfOrigin?: string;
  isAdult?: boolean;
  averageScoreMin?: number;
  averageScoreMax?: number;
}

const advancedSearchCache = createCache('Advanced Search v8');
const animeDataCache = createCache('Data v2');
const animeInfoCache = createCache('Info v2');
const animeEpisodesCache = createCache('Episodes v3');
const animeExtrasCache = createCache('Extras v1');
// Stream responses contain SIGNED playback URLs with a short lifetime.
// Caching them for the generic 24h window hands the player dead k-links
// (502 / missing CORS) long after they expired, so keep only a tiny
// remount window and invalidate explicitly when playback fails.
const anirakuStreamCache = createOptimizedSessionStorageCache(
  CACHE_SIZE,
  2 * 60 * 1000,
  'Aniraku Stream v4',
);

// AniList GraphQL documents

const MEDIA_LIST_FIELDS = `
  id idMal
  title { romaji english native userPreferred }
  coverImage { extraLarge large medium color }
  bannerImage format status episodes duration description
  trailer { id site }
  genres averageScore popularity updatedAt
  season seasonYear isAdult
  nextAiringEpisode { episode airingAt timeUntilAiring }
  startDate { year month day }
`;

// Core detail only: the hero, synopsis, meta and details card. Relations and
// recommendations live in MEDIA_EXTRAS_QUERY so a heavy/slow listing query
// can never hold the whole page on its skeleton.
const MEDIA_DETAIL_QUERY = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    ${MEDIA_LIST_FIELDS}
    countryOfOrigin
    synonyms
    externalLinks { site url }
    studios { nodes { name } }
    endDate { year month day }
  }
}`;

// Two small shapes instead of one combined extras query: the mirror's
// latency jumps from ~0.4s to 10s+ once relations and recommendations are
// requested together, so they are fetched sequentially and merged.
const MEDIA_RELATIONS_QUERY = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    relations { edges { relationType node {
      id idMal title { romaji english native userPreferred }
      coverImage { extraLarge large medium } bannerImage
      format type status episodes averageScore genres description
    } } }
  }
}`;

const MEDIA_RECOMMENDATIONS_QUERY = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    recommendations(sort: RATING_DESC, perPage: 10) { nodes {
      mediaRecommendation {
        id idMal title { romaji english native userPreferred }
        coverImage { extraLarge large medium } bannerImage
        format status episodes averageScore genres description
      }
    } }
  }
}`;

const MEDIA_PAGE_QUERY = `
query ($page: Int, $perPage: Int, $search: String, $genre_in: [String], $tag_in: [String], $season: MediaSeason, $seasonYear: Int, $format: MediaFormat, $status: MediaStatus, $source: MediaSource, $countryOfOrigin: CountryCode, $isAdult: Boolean, $averageScore_greater: Int, $averageScore_lesser: Int, $startDate_greater: FuzzyDateInt, $startDate_lesser: FuzzyDateInt, $sort: [MediaSort]) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { total lastPage hasNextPage currentPage perPage }
    media(type: ANIME, search: $search, genre_in: $genre_in, tag_in: $tag_in, season: $season, seasonYear: $seasonYear, format: $format, status: $status, source: $source, countryOfOrigin: $countryOfOrigin, isAdult: $isAdult, averageScore_greater: $averageScore_greater, averageScore_lesser: $averageScore_lesser, startDate_greater: $startDate_greater, startDate_lesser: $startDate_lesser, sort: $sort) {
      ${MEDIA_LIST_FIELDS}
    }
  }
}`;

// Slimmer page query for the hero / Top Airing panel. MEDIA_LIST_FIELDS
// already includes `description`, so it must not be requested a second time
// with different arguments — GraphQL rejects that field conflict.
const MEDIA_PAGE_QUERY_WITH_DESCRIPTION = `
query ($page: Int, $perPage: Int, $search: String, $genre_in: [String], $season: MediaSeason, $seasonYear: Int, $format: MediaFormat, $status: MediaStatus, $sort: [MediaSort]) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { total lastPage hasNextPage currentPage perPage }
    media(type: ANIME, search: $search, genre_in: $genre_in, season: $season, seasonYear: $seasonYear, format: $format, status: $status, sort: $sort) {
      ${MEDIA_LIST_FIELDS}
    }
  }
}`;

function toAnilistSort(sort?: string[]): string[] {
  const valid = new Set([
    'POPULARITY_DESC',
    'POPULARITY',
    'SCORE_DESC',
    'SCORE',
    'TRENDING_DESC',
    'TRENDING',
    'START_DATE_DESC',
    'END_DATE_DESC',
    'TITLE_ROMAJI',
    'EPISODES_DESC',
    'FAVOURITES_DESC',
  ]);
  if (!sort || sort.length === 0) return ['POPULARITY_DESC'];
  const cleaned = sort
    .map((s) => {
      try {
        const parsed = JSON.parse(s);
        return Array.isArray(parsed) ? parsed[0] : parsed;
      } catch {
        return s;
      }
    })
    .map((s) => String(s).replace(/[[\]"]/g, ''))
    .filter((s) => valid.has(s));
  return cleaned.length > 0 ? cleaned : ['POPULARITY_DESC'];
}

function toAnilistStatus(status?: string): string | undefined {
  if (!status) return undefined;
  const s = status.toUpperCase();
  if (
    [
      'RELEASING',
      'FINISHED',
      'NOT_YET_RELEASED',
      'CANCELLED',
      'HIATUS',
    ].includes(s)
  )
    return s;
  // Consumet-style compat
  if (s === 'ONGOING') return 'RELEASING';
  if (s === 'COMPLETED') return 'FINISHED';
  if (s === 'NOT YET AIRED' || s === 'NOT_YET_AIRED') return 'NOT_YET_RELEASED';
  return undefined;
}

function toAnilistFormat(format?: string): string | undefined {
  if (!format) return undefined;
  const f = format.toUpperCase();
  if (['TV', 'MOVIE', 'OVA', 'ONA', 'SPECIAL', 'MUSIC'].includes(f)) return f;
  return undefined;
}

// Metadata via AniList GraphQL (direct)

export async function fetchAdvancedSearch(
  searchQuery: string = '',
  page: number = 1,
  perPage: number = 20,
  options: FetchOptions = {},
  priority: AnilistPriority = 'high',
) {
  const cacheKey = generateCacheKey(
    'advancedSearch',
    searchQuery,
    String(page),
    String(perPage),
    JSON.stringify(options),
  );
  const cached = advancedSearchCache.get(cacheKey);
  if (cached) return cached;

  const variables: Record<string, any> = {
    page,
    perPage,
    sort: toAnilistSort(options.sort),
  };
  if (searchQuery) variables.search = searchQuery;
  if (options.genres && options.genres.length > 0)
    variables.genre_in = options.genres;
  if (options.tags && options.tags.length > 0)
    variables.tag_in = options.tags;
  if (options.season) variables.season = options.season.toUpperCase();
  if (options.year) {
    const y = parseInt(options.year, 10);
    if (Number.isFinite(y)) {
      // Year = start-date year, not AniList's season tag (which only covers
      // shows whose *premiere season* was that year).
      variables.startDate_greater = y * 10000 + 101;
      variables.startDate_lesser = y * 10000 + 1231;
      variables.seasonYear = y;
    }
  }
  if (options.source) variables.source = options.source.toUpperCase();
  if (options.countryOfOrigin)
    variables.countryOfOrigin = options.countryOfOrigin.toUpperCase();
  if (typeof options.isAdult === 'boolean')
    variables.isAdult = options.isAdult;
  if (Number.isFinite(options.averageScoreMin) && options.averageScoreMin! > 0)
    variables.averageScore_greater = options.averageScoreMin;
  if (Number.isFinite(options.averageScoreMax) && options.averageScoreMax! < 100)
    variables.averageScore_lesser = options.averageScoreMax;
  if (options.format) {
    const f = toAnilistFormat(options.format);
    if (f) variables.format = f;
  }
  if (options.status) {
    const st = toAnilistStatus(options.status);
    if (st) variables.status = st;
  }

  // The mirror now honors search + filters + sort. Keep official as a
  // safety net only when a text search comes back empty (a mirror regression
  // should not leave the search page blank).
  let data = await anilistQuery(MEDIA_PAGE_QUERY, variables, priority);
  if (searchQuery && (data?.Page?.media?.length ?? 0) === 0) {
    data = await anilistQuery(MEDIA_PAGE_QUERY, variables, priority, true);
  }

  const media = data?.Page?.media ?? [];
  const pageInfo = data?.Page?.pageInfo ?? {};
  const result = {
    results: media.map(mapAnilistMediaToAnime),
    hasNextPage: !!pageInfo.hasNextPage,
    currentPage: pageInfo.currentPage ?? page,
    totalPages: pageInfo.lastPage ?? 1,
    totalResults: pageInfo.total ?? media.length,
  };
  advancedSearchCache.set(cacheKey, result);
  return result;
}

async function fetchListViaAnilist(
  cacheName: string,
  variables: Record<string, any>,
  query: string = MEDIA_PAGE_QUERY,
) {
  const cache = createCache(cacheName);
  const cacheKey = generateCacheKey(cacheName, JSON.stringify(variables));
  const cached = cache.get(cacheKey);
  if (cached) return cached;
  const data = await anilistQuery(query, variables);
  const media = data?.Page?.media ?? [];
  const pageInfo = data?.Page?.pageInfo ?? {};
  const result = {
    results: media.map(mapAnilistMediaToAnime),
    hasNextPage: !!pageInfo.hasNextPage,
    currentPage: pageInfo.currentPage ?? variables.page,
    totalPages: pageInfo.lastPage ?? 1,
    totalResults: pageInfo.total ?? media.length,
  };
  cache.set(cacheKey, result);
  return result;
}

export const fetchTopAnime = (page: number, perPage: number) =>
  fetchListViaAnilist('TopRated v4', {
    page,
    perPage,
    sort: ['SCORE_DESC'],
  });
export const fetchTrendingAnime = (page: number, perPage: number) =>
  fetchListViaAnilist('Trending v4', {
    page,
    perPage,
    sort: ['TRENDING_DESC'],
  });
export const fetchPopularAnime = (page: number, perPage: number) =>
  fetchListViaAnilist('Popular v4', {
    page,
    perPage,
    sort: ['POPULARITY_DESC'],
  });
export const fetchTopAiringAnime = (page: number, perPage: number) =>
  // NOTE: no season/year filter — AniList season tags only cover shows that
  // *started* in that season, so filtering guts the list (returned 1 anime
  // for FALL 2026). RELEASING alone = everything currently airing.
  fetchListViaAnilist(
    'TopAiring v3',
    {
      page,
      perPage,
      status: 'RELEASING',
      sort: ['POPULARITY_DESC'],
    },
    MEDIA_PAGE_QUERY_WITH_DESCRIPTION,
  );
export const fetchUpcomingSeasons = (page: number, perPage: number) => {
  // Nearest upcoming: soonest start date first (popularity tiebreak) so the
  // panel leads with titles airing within days, not next-season blockbusters
  // that may be a year out. Next-season WINTER always belongs to the next
  // calendar year (FALL 2026 -> WINTER 2027), otherwise AniList returns
  // nothing.
  const season = getNextSeason().toUpperCase();
  const y =
    Number(year) +
    (season === 'WINTER' && getCurrentSeason().toUpperCase() === 'FALL'
      ? 1
      : 0);
  return fetchListViaAnilist('Upcoming v3', {
    page,
    perPage,
    season,
    seasonYear: y,
    status: 'NOT_YET_RELEASED',
    sort: ['START_DATE', 'POPULARITY_DESC'],
  });
};

// Fetch Anime DATA / INFO via AniList detail query (provider arg kept for compat)
export async function fetchAnimeData(animeId: string) {
  const cacheKey = generateCacheKey('animeData', animeId);
  const cached = animeDataCache.get(cacheKey);
  if (cached) return cached;
  const data = await anilistQuery(MEDIA_DETAIL_QUERY, {
    id: parseInt(animeId, 10),
  });
  if (!data?.Media) throw new Error('Error fetching data: anime not found');
  const mapped = mapAnilistMediaToAnime(data.Media);
  animeDataCache.set(cacheKey, mapped);
  return mapped;
}

// Relations + recommendations — loaded after the core detail has painted.
export async function fetchAnimeExtras(animeId: string) {
  const cacheKey = generateCacheKey('animeExtras', animeId);
  const cached = animeExtrasCache.get(cacheKey);
  if (cached) return cached;
  const id = parseInt(animeId, 10);
  const [relationsData, recsData] = await Promise.all([
    anilistQuery(MEDIA_RELATIONS_QUERY, { id }, 'low').catch(() => null),
    anilistQuery(MEDIA_RECOMMENDATIONS_QUERY, { id }, 'low').catch(() => null),
  ]);
  // With the parallel transport window these two reads land together
  // (~0.3s measured); if one shape fails the other still renders.
  if (!relationsData?.Media && !recsData?.Media) {
    throw new Error('Error fetching extras: anime not found');
  }
  const extras = {
    relations: relationsData?.Media
      ? mapAnilistMediaToAnime(relationsData.Media).relations
      : [],
    recommendations: recsData?.Media
      ? mapAnilistMediaToAnime(recsData.Media).recommendations
      : [],
  };
  animeExtrasCache.set(cacheKey, extras);
  return extras;
}

export async function fetchAnimeInfo(animeId: string) {
  const cacheKey = generateCacheKey('animeInfo', animeId);
  const cached = animeInfoCache.get(cacheKey);
  if (cached) return cached;
  const info = await fetchAnimeData(animeId);
  animeInfoCache.set(cacheKey, info);
  return info;
}

// Batch detail lookup — one aliased GraphQL request per 40 ids instead of
// one request per id. My List used to fan out 40 separate detail calls on
// mount; this collapses the whole shelf into 1–2 round-trips and primes the
// single-id caches so opening a title is instant afterwards.
// AniList caps Page perPage at 50, but a 50-id description payload can
// occasionally trip the mirror's slow path (15s+). 25 keeps each request
// light and predictable; 65 saved titles resolve in three quick reads.
const INFO_BATCH_SIZE = 25;

// The shelf only needs identity + synopsis + the meta row. Requesting the
// full list field set for 10 aliases makes the mirror queue for seconds;
// this narrow projection keeps each batch responsive.
const MEDIA_BATCH_FIELDS = `
  id idMal
  title { romaji english native userPreferred }
  coverImage { large medium color }
  bannerImage format status episodes duration description
  averageScore popularity isAdult seasonYear
  startDate { year month day }
  nextAiringEpisode { episode airingAt timeUntilAiring }
`;

export async function fetchAnimeInfoBatch(
  animeIds: Array<string | number>,
): Promise<Record<string, Anime>> {
  const ids = Array.from(
    new Set(
      animeIds
        .map((id) => String(id))
        .filter((id) => /^\d+$/.test(id)),
    ),
  );
  const result: Record<string, Anime> = {};
  const missing: string[] = [];
  for (const id of ids) {
    const cached = animeInfoCache.get(generateCacheKey('animeInfo', id));
    if (cached) result[id] = cached;
    else missing.push(id);
  }
  if (missing.length === 0) return result;

  const chunks: string[][] = [];
  for (let i = 0; i < missing.length; i += INFO_BATCH_SIZE) {
    chunks.push(missing.slice(i, i + INFO_BATCH_SIZE));
  }

  const runChunk = async (chunk: string[]) => {
    try {
      const data = await anilistQuery(
        `query ($ids: [Int], $page: Int, $perPage: Int) {
          Page(page: $page, perPage: $perPage) {
            media(id_in: $ids, type: ANIME) { ${MEDIA_BATCH_FIELDS} }
          }
        }`,
        {
          ids: chunk.map((id) => parseInt(id, 10)),
          page: 1,
          perPage: INFO_BATCH_SIZE,
        },
      );
      const media = data?.Page?.media ?? [];
      for (const item of media) {
        const id = String(item?.id ?? '');
        if (!id) continue;
        const mapped = mapAnilistMediaToAnime(item);
        animeDataCache.set(generateCacheKey('animeData', id), mapped);
        animeInfoCache.set(generateCacheKey('animeInfo', id), mapped);
        result[id] = mapped;
      }
    } catch {
      // One bad alias must not wipe the shelf: retry that chunk through
      // the single-id path (already cached ones resolve instantly).
      const settled = await Promise.allSettled(
        chunk.map((id) => fetchAnimeInfo(id)),
      );
      settled.forEach((entry, index) => {
        if (entry.status === 'fulfilled') result[chunk[index]] = entry.value;
      });
    }
  };

  // The transport itself serializes; one worker keeps the two Page
  // requests in order without piling more work onto the mirror.
  for (const chunk of chunks) {
    await runChunk(chunk);
  }

  return result;
}

// Episode metadata via Aniraku Backend (AniZip + TMDB merge)
// GET {base}api/v1/anime/{id}/episodes -> { episodes: [{number,title,thumbnail,description,airdate}] }
// Mapped to Aniraku Episode[] so EpisodeList/Watch keep working.

// Cold-cache scrapes routinely exceed 15s server-side (the backend waits on
// AniZip/TMDB), so this endpoint gets its own patient client — the 15s
// directAxios timeout was exactly what produced the false "No episodes
// found" state on the Watch page while the list was still loading.
const episodesAxios = axios.create({ timeout: 30000 });

export async function fetchAnimeEpisodes(
  animeId: string,
  _provider?: string,
  _dub?: boolean,
) {
  const cacheKey = generateCacheKey('animeEpisodes', animeId);
  const cached = animeEpisodesCache.get(cacheKey);
  if (cached) return cached;
  const url = `${ANIRAKU_BASE}/api/v1/anime/${encodeURIComponent(animeId)}/episodes`;
  // Retry timeouts/network errors with backoff — a slow scrape is normal,
  // not a dead end. 4xx (except 429) is definitive; retrying can't help.
  const retryDelaysMs = [0, 3000, 8000];
  let lastError: unknown;
  for (const delay of retryDelaysMs) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      const { data } = await episodesAxios.get(url, {
        // `_v` already bypasses intermediary caches. Do NOT send Cache-Control
        // or Pragma: they are not CORS-safelisted, so the preflight fails and
        // the direct backend request is blocked before it starts.
        params: { _v: Date.now() },
      });
      const list = Array.isArray(data?.episodes) ? data.episodes : [];
      const mapped = list.map((ep: any) => ({
        id: `${animeId}-episode-${ep?.number}`,
        number: ep?.number,
        title: ep?.title ?? `Episode ${ep?.number}`,
        description: ep?.description ?? null,
        image: ep?.thumbnail ?? '',
        imageHash: '',
        airDate: ep?.airdate ?? ep?.airedAt ?? null,
      }));
      if (mapped.length > 0) animeEpisodesCache.set(cacheKey, mapped);
      return mapped;
    } catch (err) {
      lastError = err;
      const status = (err as { response?: { status?: number } })?.response
        ?.status;
      if (status && status >= 400 && status < 500 && status !== 429) throw err;
    }
  }
  throw lastError;
}

// Streaming via Aniraku Backend (NEW — numeric AniList IDs)
// POST {base}api/v1/stream { animeId, episode, lang, provider?, quality? }
// GET  {base}api/v1/servers?animeId=&episode=&lang=
// Response: { sources: [{url,type,quality,subtitles[]}], headers, intro/outro, downloads, servers }
// NOTE: Watch.tsx / Player.tsx still call the legacy Consumet-style helpers
// below. Migrate them to these functions (see proposed diff in chat).

export interface AnirakuStreamArgs {
  animeId: number;
  episode: number;
  lang?: 'sub' | 'dub';
  provider?: string;
  quality?: string;
}

// Drop a cached /stream response so the next fetch resolves fresh signed
// k-links. Called by the player when every candidate dies (expired proxy
// token, provider outage) before it retries discovery once.
export function invalidateAnirakuStream({
  animeId,
  episode,
  lang = 'sub',
  provider,
}: Pick<AnirakuStreamArgs, 'animeId' | 'episode' | 'lang' | 'provider'>) {
  anirakuStreamCache.delete(
    generateCacheKey(
      'anirakuStream',
      String(animeId),
      String(episode),
      lang,
      provider ?? 'auto',
    ),
  );
}

export async function fetchAnirakuStream({
  animeId,
  episode,
  lang = 'sub',
  provider,
  quality = 'auto',
}: AnirakuStreamArgs) {
  const cacheKey = generateCacheKey(
    'anirakuStream',
    String(animeId),
    String(episode),
    lang,
    provider ?? 'auto',
  );
  const cached = anirakuStreamCache.get(cacheKey);
  if (cached) return cached;
  // /stream resolves playable source URLs — a streaming hop, NOT a
  // server-selection/metadata call. It therefore rides the PLAYBACK base
  // (the backend directly on deployments that bypass the function) instead
  // of the function, exactly like the media bytes it points at. Track /
  // Language / Episode / Server selection stays on the function.
  const { data } = await directAxios.post(
    playbackUrl(`${ANIRAKU_BASE}/api/v1/stream`),
    {
      animeId,
      episode,
      lang,
      ...(provider ? { provider } : {}),
      quality,
    },
    { timeout: 55000 },
  );
  anirakuStreamCache.set(cacheKey, data);
  return data;
}

export async function fetchAnirakuServers(
  animeId: number,
  episode: number,
  lang: string = 'sub',
  genres?: string,
) {
  // /servers is NOT cached: server pools and their k-links expire quickly,
  // and a stale cached pool pushes playback into the fallback path (picking
  // another server). Always fetch fresh.
  const params: Record<string, string> = {
    animeId: String(animeId),
    episode: String(episode),
    lang,
  };
  if (genres) params.genres = genres;
  // Direct backend in production (API_BASE is the base64-resolved host), so
  // this no longer spends a Cloudflare Pages Function invocation. No custom
  // request headers: they would force a CORS preflight the backend rejects.
  const { data } = await anirakuLongAxios.get(
    `${ANIRAKU_BASE}/api/v1/servers`,
    { params },
  );
  return data;
}

// Always pick the highest-quality download the backend offers.
// Labels look like "1080p"/"720p"/"mp4" — highest parsed number wins,
// otherwise the last entry (backends order ascending) or first.
export function pickHighestDownload(
  downloads?: { url: string; label: string }[] | null,
): string {
  if (!downloads || downloads.length === 0) return '';
  let best = downloads[0];
  let bestScore = -1;
  for (const d of downloads) {
    const m = /(\d{3,4})/.exec(d?.label ?? '');
    const score = m ? parseInt(m[1], 10) : 0;
    if (score >= bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best?.url ?? '';
}
// Skip times (AniSkip, keyed by MAL id) — unchanged
interface FetchSkipTimesParams {
  malId: string;
  episodeNumber: string;
  episodeLength?: string;
}

export async function fetchSkipTimes({
  malId,
  episodeNumber,
  episodeLength = '0',
}: FetchSkipTimesParams) {
  const types = ['ed', 'mixed-ed', 'mixed-op', 'op', 'recap'];
  const url = new URL(`${SKIP_TIMES}v2/skip-times/${malId}/${episodeNumber}`);
  url.searchParams.append('episodeLength', episodeLength.toString());
  types.forEach((type) => url.searchParams.append('types[]', type));
  const cacheKey = generateCacheKey(
    'skipTimes',
    malId,
    episodeNumber,
    episodeLength || '',
  );
  const cache = createCache('SkipTimes v2');
  const cached = cache.get(cacheKey);
  if (cached) return cached;
  try {
    const { data } = await directAxios.get(url.toString());
    cache.set(cacheKey, data);
    return data;
  } catch (err) {
    // 404 = AniSkip has no data for this episode — not an error.
    if ((err as { response?: { status?: number } })?.response?.status === 404)
      return { results: [] };
    throw err;
  }
}

// URL helpers: /info/:id/:slug
export function animeSlug(
  title?: { english?: string | null; romaji?: string | null } | null,
  fallback: string = 'anime',
): string {
  const raw = title?.english || title?.romaji || fallback;
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || fallback;
}

export function infoPath(
  id: string | number,
  title?: { english?: string | null; romaji?: string | null } | null,
): string {
  return `/info/${id}/${animeSlug(title)}`;
}

// Airing schedule for one day window (AniList direct). 15-minute
// sessionStorage cache: a day window only changes when an episode airs
// inside it, so MiniSchedule/Schedule remounts shouldn't re-query every
// time. Module-level cache — one parse per session, not per call.
export interface AiringEntry {
  airingAt: number;
  episode: number;
  anime: any;
}

const airingDayCache = createOptimizedSessionStorageCache(
  CACHE_SIZE,
  15 * 60 * 1000,
  'aniraku-airing-day-cache',
);

export async function fetchAiringDay(
  greater: number,
  lesser: number,
  page: number = 1,
  perPage: number = 25,
): Promise<{ entries: AiringEntry[]; hasNextPage: boolean }> {
  const cacheKey = `${greater}:${lesser}:${page}:${perPage}`;
  const cached = airingDayCache.get(cacheKey);
  if (cached) return cached;
  const query = `
query ($page: Int, $perPage: Int, $greater: Int, $lesser: Int) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { hasNextPage }
    airingSchedules(airingAt_greater: $greater, airingAt_lesser: $lesser, sort: TIME) {
      airingAt episode
      media {
        ${MEDIA_LIST_FIELDS}
      }
    }
  }
}`;
  const data = await anilistQuery(query, {
    page,
    perPage,
    greater,
    lesser,
  });
  const schedules = data?.Page?.airingSchedules ?? [];
  const result = {
    entries: schedules.map((s: any) => ({
      airingAt: s?.airingAt ?? 0,
      episode: s?.episode ?? 0,
      anime: mapAnilistMediaToAnime(s?.media ?? {}),
    })),
    hasNextPage: !!data?.Page?.pageInfo?.hasNextPage,
  };
  airingDayCache.set(cacheKey, result);
  return result;
}

// Full-month airing schedule in one (or two) HTTP requests. Four Page
// aliases split the month into windows; this avoids the old 20-request
// calendar load that sat behind the API limiter for nearly a minute.
const airingMonthCache = createOptimizedSessionStorageCache(
  24,
  15 * 60 * 1000,
  'aniraku-airing-month-cache',
);

export async function fetchAiringMonth(
  monthStartSec: number,
  monthEndSec: number,
): Promise<AiringEntry[]> {
  const cacheKey = `${monthStartSec}:${monthEndSec}`;
  const cached = airingMonthCache.get(cacheKey);
  if (cached) return cached;

  const span = Math.ceil((monthEndSec - monthStartSec) / 4);
  const windows = Array.from({ length: 4 }, (_, index) => ({
    greater: monthStartSec + index * span,
    lesser: Math.min(monthStartSec + (index + 1) * span, monthEndSec),
  }));
  const variables = {
    p: 1,
    perPage: 40,
    a: windows[0].greater,
    b: windows[0].lesser,
    c: windows[1].greater,
    d: windows[1].lesser,
    e: windows[2].greater,
    f: windows[2].lesser,
    g: windows[3].greater,
    h: windows[3].lesser,
  };
  const query = `
query ($p: Int, $perPage: Int, $a: Int, $b: Int, $c: Int, $d: Int, $e: Int, $f: Int, $g: Int, $h: Int) {
  p1: Page(page: $p, perPage: $perPage) {
    pageInfo { hasNextPage }
    airingSchedules(airingAt_greater: $a, airingAt_lesser: $b, sort: TIME) {
      airingAt episode media { ${MEDIA_LIST_FIELDS} }
    }
  }
  p2: Page(page: $p, perPage: $perPage) {
    pageInfo { hasNextPage }
    airingSchedules(airingAt_greater: $c, airingAt_lesser: $d, sort: TIME) {
      airingAt episode media { ${MEDIA_LIST_FIELDS} }
    }
  }
  p3: Page(page: $p, perPage: $perPage) {
    pageInfo { hasNextPage }
    airingSchedules(airingAt_greater: $e, airingAt_lesser: $f, sort: TIME) {
      airingAt episode media { ${MEDIA_LIST_FIELDS} }
    }
  }
  p4: Page(page: $p, perPage: $perPage) {
    pageInfo { hasNextPage }
    airingSchedules(airingAt_greater: $g, airingAt_lesser: $h, sort: TIME) {
      airingAt episode media { ${MEDIA_LIST_FIELDS} }
    }
  }
}`;

  const seen = new Set<string>();
  const entries: AiringEntry[] = [];
  for (let page = 1; page <= 2; page++) {
    const data = await anilistQuery(query, { ...variables, p: page });
    const pages = [data?.p1, data?.p2, data?.p3, data?.p4].filter(Boolean);
    let added = 0;
    for (const pageData of pages) {
      for (const schedule of pageData?.airingSchedules ?? []) {
        const anime = mapAnilistMediaToAnime(schedule?.media ?? {});
        const key = `${schedule?.airingAt ?? 0}:${schedule?.episode ?? 0}:${anime.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        entries.push({
          airingAt: schedule?.airingAt ?? 0,
          episode: schedule?.episode ?? 0,
          anime,
        });
        added += 1;
      }
    }
    if (!pages.some((pageData: any) => pageData?.pageInfo?.hasNextPage) || added === 0) {
      break;
    }
  }
  entries.sort((left, right) => left.airingAt - right.airingAt);
  airingMonthCache.set(cacheKey, entries);
  return entries;
}

// Recent / airing schedule via AniList (direct)
export async function fetchRecentEpisodes(
  page: number = 1,
  perPage: number = 18,
) {
  const cache = createCache('RecentEpisodes v3');
  const cacheKey = generateCacheKey(
    'recentEpisodes',
    String(page),
    String(perPage),
  );
  const cached = cache.get(cacheKey);
  if (cached) return cached;
  // "NEWEST" = shows with the freshest episodes. Keep one fixed recent
  // window and paginate the schedules themselves; time-window paging kept
  // returning the same weekly shows because each window ended on the same
  // broadcast day. A 30-day window gives ~167 pages of room.
  const WINDOW = 30 * 24 * 60 * 60;
  const now = Math.floor(Date.now() / 1000);
  const seen = new Set<string>();
  const results: any[] = [];
  // The Newest rail only needs card identity, not descriptions/trailers.
  // 30 schedules dedupe to enough unique shows for a 12-card page.
  const BATCH = 30;
  const RECENT_MEDIA_FIELDS = `
    id idMal
    title { romaji english native userPreferred }
    coverImage { extraLarge large medium color }
    bannerImage format status episodes averageScore genres
    season seasonYear isAdult
  `;
  const query = `
query ($page: Int, $perPage: Int, $greater: Int, $lesser: Int) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { total currentPage lastPage hasNextPage }
    airingSchedules(airingAt_greater: $greater, airingAt_lesser: $lesser, sort: TIME_DESC) {
      airingAt episode
      media {
        ${RECENT_MEDIA_FIELDS}
      }
    }
  }
}`;
  const data = await anilistQuery(query, {
    page,
    perPage: BATCH,
    greater: now - WINDOW,
    lesser: now,
  });
  const schedules = data?.Page?.airingSchedules ?? [];
  for (const s of schedules) {
    const media = s?.media;
    const id = String(media?.id ?? '');
    if (!id || seen.has(id)) continue;
    if (media?.isAdult) continue;
    if (!media?.title?.english && !media?.title?.romaji) continue;
    seen.add(id);
    results.push(mapAnilistMediaToAnime(media));
    if (results.length >= perPage) break;
  }
  const pageInfo = data?.Page?.pageInfo ?? {};
  const result = {
    results,
    hasNextPage: results.length >= perPage && !!pageInfo.hasNextPage,
    currentPage: pageInfo.currentPage ?? page,
    totalPages: pageInfo.lastPage ?? 1,
    totalResults: pageInfo.total ?? schedules.length,
  };
  cache.set(cacheKey, result);
  return result;
}
