import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useMemo,
} from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import styled, { css } from 'styled-components';
import {
  FaPlay,
  FaChevronDown,
  FaChevronLeft,
  FaChevronRight,
  FaSearch,
  FaTh,
  FaImage,
  FaUsers,
  FaEye,
  FaEyeSlash,
  FaMicrophone,
  FaBookmark,
  FaRegBookmark,
  FaCheck,
  FaStar,
  FaInfoCircle,
  FaUndo,
} from 'react-icons/fa';
import { SiAnilist, SiMyanimelist } from 'react-icons/si';
import { useWatchHistory } from '../hooks/useWatchHistory';
import {
  fetchAnimeData,
  fetchAnimeEpisodes,
  fetchAnimeExtras,
  Episode,
  Anime,
  Character,
  Tag,
  ExternalLink,
} from '../index';
import { InfoSkeleton, SkeletonCard } from '../components/Skeletons/Skeletons';
import { StyledCardGrid } from '../components/Cards/CardGrid';
import CardItem from '../components/Cards/CardItem';
import InfoComments from '../components/Info/Comments';
import { showToast } from '../components/Toaster';
import ThemedSelect from '../components/ThemedSelect';
import { useBookmarks } from '../hooks/useBookmarks';
// List-status vocabulary for the sidebar "Add to List" split button —
// the six AniList statuses live on the bookmark row (hidden mechanism).
import {
  LIST_STATUSES,
  LIST_STATUS_LABELS,
  type ListStatus,
} from '../lib/listStatus';
// Escape closes only the top-most overlay (menu over page overlays).
import { registerOverlayHandler } from '../components/overlayStack';
// NSFW gate: Hentai titles gate the page when OFF (default), and
// recommendations run through filterAdult. Sync payloads stay unfiltered.
import { filterAdult, isNsfw, useNsfw } from '../hooks/useNsfw';
// Episode ratings fetch plus the per-episode RatingBadge in the episode grid.
// The session id comes from lib/sync's bridge (no auth-hook import).
import { getSessionUserId } from '../lib/sync';
import {
  EPISODE_RATINGS_LS_KEY,
  fetchEpisodeRatings,
} from '../lib/episodeRatings';
// Runtime SEO through the shared helper: title, description, keywords,
// og/twitter, canonical, JSON-LD, and cleanup.
import { SITE_URL, useSeo } from '../utils/seo';
import { anilistQuery, infoPath, ANIRAKU_API_BASE } from '../hooks/useApi';
import { ensureTrackCounts, useTrackCounts } from '../lib/audioTracks';
import { infoPathFor, watchPathFor } from '../utils/animePaths';
import {
  resolveCharacterName,
  resolveDisplayTitle,
} from '../lib/displayLanguage';
import { useTitleLogo } from '../lib/titleLogo';

// Info page: hydrated tabbed rebuild.
//
// Structure:
//   banner → infoDataWrapper (side column: poster + details rows | main
//   column: h1 + stat chips + tab bar + section panel) → related/
//   recommendations → The Anime Community comments.
//
// The four tabs follow in display order (accessMode defaults to 'watch').
// The active section is persisted per media id in the `aniraku:navigation`
// record under `infoSection`; the legacy standalone key
// `aniraku:navigation:info-section` is migrated on read.
//
// Overview = the trailer box only (double-details fix: the details block
// that used to sit below it is gone — ONE details copy per breakpoint: the
// click-to-reveal hero card ≤950, the sidebar rows ≥951). Genres/Tags appear
// only as sidebar genre-tag pills, and Related/Recommendations render as the
// always-on drag lists below the two-column block. Characters/Artwork/
// Episodes are the tab bodies.
//
// Link targets use the shared canonical path helpers in utils/animePaths —
// byte-identical to the sitemap and server-rendered canonicals.
// Supplementary AniList GraphQL fills tags / source / bannerImage /
// characters + voiceActors that MEDIA_DETAIL_QUERY drops.

interface LinkableTitle {
  english?: string | null;
  romaji?: string | null;
  native?: string | null;
  userPreferred?: string | null;
}

// SSR query values space-encode as '+' (e.g. ?genres=Slice+of+Life).
const plusEncode = (value: string): string =>
  encodeURIComponent(value).replace(/%20/g, '+');

// Sanitizers and labels.

const sanitizeText = (html: string): string =>
  typeof html === 'string'
    ? html.replace(/<[^>]+>/g, '').replace(/\([^)]*\)/g, '')
    : '';

// Mirrors scripts/seo/site.mjs truncate(): word-boundary cut at 200
// chars, no ellipsis. The old slice(0,154)+'…' ended og/TVSeries
// descriptions mid-word ("…devour huma…") in the rendered wave.
const metaDescription = (html: string, max = 200): string => {
  const text = sanitizeText(html).replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const at = cut.lastIndexOf(' ');
  return (at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[,;:\-.]+$/, '');
};

const fullPlotText = (html: string): string =>
  sanitizeText(html).replace(/\s+/g, ' ').trim();

// Display title for h1 / document.title / og:title (stored preference).
const displayTitle = (anime: Anime): string =>
  resolveDisplayTitle(anime.title) || 'No Title';

const capitalize = (value: string): string =>
  value ? value.charAt(0).toUpperCase() + value.slice(1).toLowerCase() : '';

// Map known statuses to display labels; otherwise render the raw value.
const displayStatus = (status?: string): string => {
  switch (status) {
    case 'Ongoing':
      return 'Airing';
    case 'Completed':
      return 'Finished';
    case 'Not yet aired':
      return 'Not Yet Released';
    case 'Cancelled':
      return 'Cancelled';
    default:
      return status || 'Unknown';
  }
};

// Consumet-style status -> AniList enum for /search?status= links.
const STATUS_PARAMS: Record<string, string> = {
  Ongoing: 'RELEASING',
  Completed: 'FINISHED',
  'Not yet aired': 'NOT_YET_RELEASED',
  Cancelled: 'CANCELLED',
  Hiatus: 'HIATUS',
};

const COUNTRY_NAMES: Record<string, string> = {
  JP: 'Japan',
  KR: 'South Korea',
  CN: 'China',
  TW: 'Taiwan',
  HK: 'Hong Kong',
  SG: 'Singapore',
  TH: 'Thailand',
  VN: 'Vietnam',
  PH: 'Philippines',
  MY: 'Malaysia',
  ID: 'Indonesia',
  IN: 'India',
  FR: 'France',
  DE: 'Germany',
  IT: 'Italy',
  ES: 'Spain',
  GB: 'United Kingdom',
  RU: 'Russia',
  US: 'United States',
  CA: 'Canada',
  BR: 'Brazil',
  AU: 'Australia',
};

const countryName = (code: string): string => COUNTRY_NAMES[code] || code;

// Custom properties for the genre tag.
const genreTagVars = (color: string): React.CSSProperties =>
  ({
    '--genre-tag-bg': color || 'grey',
    '--genre-tag-color': `color-mix(in srgb, ${color || 'grey'}, black 55%)`,
    '--genre-tag-hover-color': `color-mix(in srgb, ${color || 'grey'}, black 70%)`,
  }) as React.CSSProperties;

// Link text uses the stored Title Language preference (unlike slug pickTitle).
const listTitleOf = (title: LinkableTitle): string =>
  resolveDisplayTitle(title) || 'No Title';

// Relation/Recommendation node → CardItem's Anime shape for the `ulm8c` drag
// lists. The relations GraphQL (useApi, read-only) has no releaseDate, so the
// card year renders '?' (flagged); episodes maps onto totalEpisodes.
const toCardAnime = (
  item:
    | NonNullable<Anime['relations']>[number]
    | NonNullable<Anime['recommendations']>[number],
): Anime =>
  ({
    ...item,
    totalEpisodes: (item as { episodes?: number }).episodes ?? 0,
  }) as unknown as Anime;

// YouTube search URL for the trailer fallback.
const trailerSearchUrl = (anime: Anime): string | null => {
  const title = resolveDisplayTitle(anime.title);
  if (!title) return null;
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(
    `${title} ${anime.startDate?.year || ''} anime trailer`,
  )}`;
};

// (upsertMeta removed with the manual SEO effect — utils/seo.ts owns every
// meta tag now.)
// Tab set + per-media persistence

type InfoTab = 'Overview' | 'Characters' | 'Artwork' | 'Episodes';

// Four hydrated tabs, gated by accessMode (default `watch`), in display order.
const INFO_TABS: InfoTab[] = ['Overview', 'Characters', 'Artwork', 'Episodes'];

// Info-section key, stored in the navigation record map under
// `localStorage['aniraku:navigation'].infoSection[mediaId]`.
const NAVIGATION_KEY = 'aniraku:navigation';
const LEGACY_INFO_SECTION_KEY = 'aniraku:navigation:info-section';

const isInfoTab = (value: unknown): value is InfoTab =>
  typeof value === 'string' && (INFO_TABS as string[]).includes(value);

const readInfoSection = (mediaId: string): InfoTab => {
  try {
    const raw = localStorage.getItem(NAVIGATION_KEY);
    if (raw) {
      const record = JSON.parse(raw);
      const stored = record?.infoSection?.[mediaId];
      if (isInfoTab(stored)) return stored;
    }
    const legacyRaw = localStorage.getItem(LEGACY_INFO_SECTION_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw);
      const stored = legacy?.[mediaId];
      if (isInfoTab(stored)) return stored;
    }
  } catch {
    // corrupted / unavailable storage → Overview
  }
  return 'Overview';
};

const writeInfoSection = (mediaId: string, section: InfoTab): void => {
  try {
    let record: Record<string, unknown> = {};
    try {
      record = JSON.parse(localStorage.getItem(NAVIGATION_KEY) || '{}') || {};
    } catch {
      record = {};
    }
    const existing =
      record.infoSection && typeof record.infoSection === 'object'
        ? (record.infoSection as Record<string, unknown>)
        : {};
    record.infoSection = { ...existing, [mediaId]: section };
    localStorage.setItem(NAVIGATION_KEY, JSON.stringify(record));
  } catch {
    // storage unavailable → in-memory state still applies
  }
};

// Sidebar, artwork, and episode-toolbar helpers (the episode layout key is
// `listLayout-[{animeId}]`).

// Default `langTitle` is 'English' (SettingsProvider isn't mounted on this
// page, so read the persisted record like Comments does).
const readLangTitle = (): string => {
  try {
    const raw = localStorage.getItem('aniraku:settings');
    if (!raw) return 'English';
    const value = JSON.parse(raw)?.settings?.langTitle;
    return typeof value === 'string' && value ? value : 'English';
  } catch {
    return 'English';
  }
};

// Month name + `d,` + year, in that order.
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const formatDateValue = (
  date:
    | { month?: number | null; day?: number | null; year?: number | null }
    | undefined,
): string | null => {
  if (!date) return null;
  const parts: string[] = [];
  if (date.month) {
    const month = MONTH_NAMES[date.month - 1];
    if (month) parts.push(month);
  }
  if (date.day) parts.push(`${date.day},`);
  if (date.year) parts.push(String(date.year));
  const text = parts.join(' ');
  return text || null;
};

const startDateSearchPath = (year: number): string =>
  `/search?startDate_like=${encodeURIComponent(String(year))}%25` +
  '&sort=POPULARITY_DESC&type=ANIME';

// Title-variant rows minus the preferred one.
type VariantRow = { label: string; value: string };

const titleVariantRows = (
  title: Anime['title'] | undefined,
  preferred: string,
): VariantRow[] => {
  if (!title) return [];
  const excluded =
    preferred === 'Romaji' ? 'romaji' : preferred === 'Native' ? 'native' : 'english';
  return [
    { key: 'english', label: 'English', value: title.english },
    { key: 'romaji', label: 'Romaji', value: title.romaji },
    { key: 'native', label: 'Native', value: title.native },
  ]
    .filter((row) => row.key !== excluded && !!row.value)
    .map((row) => ({ label: row.label, value: row.value }));
};

// Unix seconds → "YYYY-MM-DD HH:MM:SS".
const formatLastUpdate = (seconds: number | undefined | null): string | null => {
  if (!seconds) return null;
  try {
    return new Date(seconds * 1e3).toISOString().replace('T', ' ').split('.')[0];
  } catch {
    return null;
  }
};

// Artwork category labels.
const ARTWORK_LABELS: Record<string, string> = {
  all: 'All',
  background: 'Backgrounds',
  banner: 'Banners',
  cinemagraph: 'Cinemagraphs',
  clearart: 'Clear Arts',
  clearlogo: 'Clear Logos',
  icon: 'Icons',
  poster: 'Posters',
  other: 'Others',
};

type ArtworkItem = { img: string; type: string };

// Artwork comes from `tvdbArtwork` via the site's own
// `anilist.merged(id)` backend (see info-BnlMMjW_.js error string) — not
// reachable from this client. Flatten what we DO have into the same
// `{img, type}` shape.
const collectArtwork = (
  animeInfo: Anime,
  bannerImage: string | null | undefined,
): ArtworkItem[] => {
  const items: ArtworkItem[] = [];
  const seen = new Set<string>();
  const push = (img: string | null | undefined, type: string) => {
    if (!img || seen.has(img)) return;
    seen.add(img);
    items.push({ img, type: ARTWORK_LABELS[type] ? type : 'other' });
  };
  for (const entry of animeInfo.artwork || []) {
    push(entry.img, entry.type);
  }
  push(bannerImage, 'banner');
  push(animeInfo.cover, 'background');
  push(animeInfo.image, 'poster');
  return items;
};

// Watch EpisodeList layout preference (read-only reference): list ⇄ grid ⇄
// imageList, persisted per media id. Returns the stored mode or null so the
// caller can fall back to EpisodeList's own default heuristic once episodes
// have loaded (`episodes.every(e => e.title) ? 'list' : 'grid'`).
type EpisodeMode = 'list' | 'grid' | 'imageList';

const readListLayout = (mediaId: string | undefined): EpisodeMode | null => {
  if (!mediaId) return null;
  try {
    const stored = localStorage.getItem(`listLayout-[${mediaId}]`);
    if (stored === 'list' || stored === 'grid' || stored === 'imageList') {
      return stored;
    }
  } catch {
    // storage unavailable
  }
  return null;
};

// Cycle: grid→list, list→imageList, imageList→grid — i.e.
// list → imageList → grid → list.
const nextListLayout = (mode: EpisodeMode): EpisodeMode =>
  mode === 'list' ? 'imageList' : mode === 'imageList' ? 'grid' : 'list';

// Default-mode heuristic (the `loading ||` arm collapses to the
// length===1 case here — this tab only renders with loaded episodes).
const episodeHeuristic = (episodes: Episode[]): EpisodeMode => {
  const images = new Set(episodes.map((episode) => episode.image));
  const titles = new Set(episodes.map((episode) => episode.title));
  if (episodes.length === 1) return 'imageList';
  if (episodes.length > 26) return 'grid';
  if (images.size > 1) return 'imageList';
  if (titles.size > 1) return 'list';
  return 'grid';
};

// Format an air date.
const formatAirDate = (value: string): string => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: '2-digit',
      });
};

// Episode CSS-var bag, applied as inline style on the root. Info never
// renders the selected state (no episodeId on this route), but the shared
// declaration is kept intact.
const episodeVars = (
  isSelected: boolean,
  isWatched: boolean,
  isFiller: boolean,
  row: boolean,
  mode: EpisodeMode,
): React.CSSProperties => {
  const state = isSelected
    ? {
        backgroundColor: isWatched
          ? 'var(--primary-accent)'
          : 'var(--primary-accent-bg)',
        color: 'white',
        outline: isFiller
          ? '1px solid #FFC171'
          : '1px solid var(--primary-accent-bg)',
        hoverFilter: 'brightness(1.1)',
        descriptionColor: 'var(--primary-accent-bg)',
        descriptionFilter: 'brightness(0.5)',
      }
    : isWatched
      ? {
          backgroundColor: 'var(--primary-accent-bg)',
          color: 'var(--primary-accent)',
          outline: '1px solid var(--primary-accent)',
          hoverFilter: 'brightness(1.1)',
          descriptionColor: 'var(--primary-accent)',
          descriptionFilter: 'brightness(0.8)',
        }
      : isFiller
        ? {
            backgroundColor: '#B9986D',
            color: '#FFFFFF90',
            outline: '1px solid #FFC171',
            hoverFilter: 'brightness(1.2)',
            descriptionColor: '#4E5334',
            descriptionFilter: 'brightness(0)',
          }
        : {
            backgroundColor: 'var(--global-div)',
            color: 'var(--global-text-muted)',
            outline: '1px solid var(--global-border-color)',
            hoverFilter: 'brightness(1.05)',
            descriptionColor: 'var(--global-text-muted)',
            descriptionFilter: 'none',
          };
  return {
    '--episode-item-background': state.backgroundColor,
    '--episode-item-color': state.color,
    '--episode-item-outline': row ? state.outline : 'none',
    '--episode-item-padding':
      mode === 'imageList' ? '0' : row ? '0.5rem' : '0.4rem 0',
    '--episode-item-text-align': row ? 'left' : 'center',
    '--episode-item-hover-filter': state.hoverFilter,
    '--episode-description-color': state.descriptionColor,
    '--episode-description-filter': state.descriptionFilter,
  } as React.CSSProperties;
};

// Icon-factory glyphs with no exact react-icons match (list-mode, CC badge,
// filler tag).
const ListModeIcon: React.FC<{ size?: string }> = ({ size = '1rem' }) => (
  <svg
    width={size}
    height={size}
    viewBox='0 0 512 512'
    fill='currentColor'
    aria-hidden='true'
    focusable='false'
  >
    <path d='M149.333 216v80c0 13.255-10.745 24-24 24H24c-13.255 0-24-10.745-24-24v-80c0-13.255 10.745-24 24-24h101.333c13.255 0 24 10.745 24 24zM0 376v80c0 13.255 10.745 24 24 24h101.333c13.255 0 24-10.745 24-24v-80c0-13.255-10.745-24-24-24H24c-13.255 0-24 10.745-24 24zM125.333 32H24C10.745 32 0 42.745 0 56v80c0 13.255 10.745 24 24 24h101.333c13.255 0 24-10.745 24-24V56c0-13.255-10.745-24-24-24zm80 448H488c13.255 0 24-10.745 24-24v-80c0-13.255-10.745-24-24-24H205.333c-13.255 0-24 10.745-24 24v80c0 13.255 10.745 24 24 24zm-24-424v80c0 13.255 10.745 24 24 24H488c13.255 0 24-10.745 24-24V56c0-13.255-10.745-24-24-24H205.333c-13.255 0-24 10.745-24 24zm24 264H488c13.255 0 24-10.745 24-24v-80c0-13.255-10.745-24-24-24H205.333c-13.255 0-24 10.745-24 24v80c0 13.255 10.745 24 24 24z' />
  </svg>
);

const CcMetaIcon: React.FC<{ size?: string }> = ({ size = '0.9rem' }) => (
  <svg
    width={size}
    height={size}
    viewBox='0 0 24 24'
    fill='currentColor'
    aria-hidden='true'
    focusable='false'
  >
    <path d='M20 4H4c-1.103 0-2 .897-2 2v12c0 1.103.897 2 2 2h16c1.103 0 2-.897 2-2V6c0-1.103-.897-2-2-2zm-9 6H8v4h3v2H8c-1.103 0-2-.897-2-2v-4c0-1.103.897-2 2-2h3v2zm7 0h-3v4h3v2h-3c-1.103 0-2-.897-2-2v-4c0-1.103.897-2 2-2h3v2z' />
  </svg>
);

const FillerTagIcon: React.FC<{ size?: string }> = ({ size = '0.9rem' }) => (
  <svg
    width={size}
    height={size}
    viewBox='0 0 16 16'
    fill='currentColor'
    aria-hidden='true'
    focusable='false'
  >
    <path d='M8.086 2.207a2 2 0 0 1 2.828 0l3.879 3.879a2 2 0 0 1 0 2.828l-5.5 5.5A2 2 0 0 1 7.879 15H5.12a2 2 0 0 1-1.414-.586l-2.5-2.5a2 2 0 0 1 0-2.828zm.66 11.34L3.453 8.254 1.914 9.793a1 1 0 0 0 0 1.414l2.5 2.5a1 1 0 0 0 .707.293H7.88a1 1 0 0 0 .707-.293z' />
  </svg>
);

// No-image placeholders (no_image_banner chunk + InfoRoute inline poster)

const BANNER_PLACEHOLDER =
  'data:image/webp;base64,UklGRvYIAABXRUJQVlA4WAoAAAAIAAAAbwMA7QEAVlA4TGQIAAAvb0N7AA9wlZmbnDxpaf5jCXYmYHIkS+m+jhd1AmjrArMt7LOw+7m4BKfVD0D8AdWFNuEfgKk94b5Gu1qr9k7ftXcVXL/KiO3ML3Mms9CwEf2nxUiSEFcKSyUxb2cPMAwwDPi+u8Z+bv1367//HffVJ5pyl2hqyUFEQ8xf1Rv0GFOJXpQy3ZhD2omIIaJFKifqo+p1lUkRFQxNs8mokQQSNm6JLFe0WIWjPqhRnahCilgsZDSRSRiDxqTFKs1BzZpdWoIj8En5wZgWLSowxEQaAlJQPZaRsQUrMgUktosMbMgckNwuqskSGEkFoaBGsZ8b9DFNuPiAhqDwRIVSTDNG0BjOy2ybh3Js+4WmmAhasTmoHtmwJZytMYXvz8jOvPhB3ogFjaS705WYdgys5AX8amMakUM2apFNkGyXa8gG+mWFXLgHzl8lEzNmFdhuU8xYENB0rayBjhmEgGY5x6ctW2S9IoGThylmMQ3SyvbuuHYz8VVzUEkhLrtasKHj23YKWjyq5I6+BI0Jm+ObpR3tAPkfhkUFGrGgCBv/4eiFAg+mNaCX5TVbI/ZGJQmeBB2BjWZ9UFPljkbM9ghabSEUfQNBuLgRpC5ZaSGCT7wMtFPtbRwNTLzVWLzUWLWfNuaL+kTwaskcNWKYJHyki6heFFE1dD6UDmSHKOpE0WKMbofRrkxRi7cbrVztSNbrRgopW4WN9Ybpev8UsrhTBe/LGCRtIykhsaiaviXgcFAj9nhtTCFSevPiKjYjb8Lixk7UUC/soJDb5BYTi01D6L5xTCtS5VcdMfvqmaxK4PZHyOIz9Ds6KzExJzoVgbtVQVWgyF7ZmDbMcJFM8e5pcgewaYJGoUbu1+6S9c53VLvVFA/fmTcgK2IWYx2WolZbkYpFjUytjKK5UB9VR9bRT2FVYIeNSmBgFW5NOBoZkfeyUFoZbSgZR1IGJbfJTv2qIa4NRUHf1YQ9PHm92MjI5aR2XIDvisw24jz62H19NH1kFcUuPxnQJh0NPQUBOkGVfxhDK+ehRpkcok7cOf3sLXpMWtmTOY09dfSIWdA1fa9r6eflF/uusZ9b/93y5PE7TSlETb201HmQxN3HH2e/ki9/6PH3g6EQH3v8Uek7f3zi1/ooS5K+9o1vPPHRZz/83T8886jDKK4Fjk2YJXUsS1YG7tTrD8Ldzt+I+K/YDXA2+TJZXHWEmqqqem1IBlr799GoQI/opUtCDpRznygQIVmzyiGHfuDEgCx4sZLlaXrX4lFC63G2KnKoaIhqyU77JHz7jd9EQVbdCD+pfJB8Y7Q8W7cpMhqZ6hU7Bt9pY7QiavHkUW0ym9SaYL7uO+7nyA7tLGBNWdF7P980i8QC1lQqHr4xm0JZhAp5F8ORvFBR4OcFPONqMubZPmsO6CCtsUa/sgBHOrrYhnmGpuoI7eZosZyLX2ZtPGcIKVIgyhkPjoKxcC4ezHrRqESppsgY4ajB9nNKZj0GZ4Wc4nKDoQmjzrn4ZXCQWaGMIyuPw3kXaxZFUhaZHxQ9ixWbJQbZYIJHUscQMekHtxUFeBKUrcrkXnwV8E0Lvf4KCZeYzUbt/GEF57GIS/GiH0o3BVi94BzdOy6hvKy0zp1LwPPXgh4Phna87RXUmoy+AdYeOriZHEjyIwOoplDPJfYBWDyLqbea1aP73b5zrXaBIoKDXTS+1RRksRgEiQFAi3FfzoXlESdyDfG8qcmCujWiRLFbwKLgB6rcq23SKoBNRD4MlJkIkdAj/xZLwdFp1Rw/Im2qWfZOZauFPbHm9JFJRTdYXIJcyRlYBBxodgzXyIPTxAxmAJhk79RqUX0krHCoN2qDZvuE036+qFhgcUI6JLFgI5szqPz1e49/9J17KUIxmazQhFZkcoxrQityVFy/WG5mFdqk8eLovaKXL3pCM5VPpnAulrNLxpBzGKPYbpcxxSqGsoIttyQXTQgRySCxGwWWYPu5YxsmrFg5g4ka4yU2NXzssFi0j/C1G3LPX0zhuJ9jIlSmVsV3P39ZnI3vV3DEKLapoMWWxx7/FlMrns3whH9AxapHcfgXw+saBTqLkDex4oRwmIhQORZDsv8Mg3/xC7Yq/vGO0vMIluuAYPi1z0l7u/I9iK00VZgj3dvipd8a5RLPMvHkBx7ovn7lN7JoviKt2quQTjD8r/dfEu2YyYiuUsvH3/e3cz93viZGvmSSlCvwLUb8VHsRfbfBMEj+V6k/hIHBNZgixRfFb0sHDwMjmlnnvkPki6A/VnOgHlL/2NCbowc70Pe1exeLRpj77EXmKLGj+DR4kSFsr+ULoJQ4fA0VmM0InHGO/l+UuGyyKLcGD0uxy9iPQ3OYDEyMagPvyrbbSH4VxdjPE7Lo9/mkib3/FcY3v3H++HykoDBZlZWbtLtVLh/hNzwuAO5Wmbjs57uGtDumWR4X0HmsbwzcaoRuFReKEnz7y5f6K7mT7TPft6Qsgb+op8xIgLjYocyIzz3NHRevl0i6PkDwEXHSqiuKANUycxdbiL4t7fptfXKObIgFHNhUi3ov+urVQAzSBo544M4IXokBijurXURWBKjGT/pXYT/nXsYEoSOed9RThuYO9j51igDV+EkAO66C1Y1XboWNijpGzicOaQYDEJXNFHKOwkM3IvCrwN0y52Av3rNYTRcknRo+1Q5Anj8y+I3LSq9RgJh5F4lRh5aKcyxm9huo+wcjzRghBi5DA7y/qHWoBdjP0zkXk0XHKBX7EKEhizXWiPPTCIh1p8wBGE0fI9YL4Q7fEMVGaMuBt9BixPnZxPdzeadbtYp/8SgGsz0AHfvjyGIdwdHFdXlWrEaxl+sTY9hHnMxvLY0qV6L3tvW/SPJi19jPrf9u/ffvQx1FWElGbAAAAE1NACoAAAAQRXhpZk1ldGEABQEaAAUAAAABAAAAUgEbAAUAAAABAAAAWgEoAAMAAAABAAIAAAExAAIAAAAKAAAAYgITAAMAAAABAAEAAAAAAAAAAABIAAAAAQAAAEgAAAABZXpnaWYuY29tAA==';

const POSTER_PLACEHOLDER =
  'data:image/webp;base64,UklGRuwBAABXRUJQVlA4TOABAAAv5QBWAA9wlZmbnDxpaf5jCXJc25Ik5QXRUpgf4WF9i3WECztgBawBL5LZRayBJSDsRO2yBaRgNgnmRHz+M7I685fw5oj+TwD+l5spaMlD0VmiylAs1CjpAmMLGwIno3QoGFe7TCRT1JCZ75iDWteZYAnikN5gx6hYJOq5dj3CRxmCEfZ21cO+6kqjKKMcR9Al6CN1pUFvKUMw5Gc4pXaNu0fpFcsxGqwEZepMeFRxmXnKHDeRYdl0lYLKInASRzC2qDwUC2tU6YJOCbqeZ8HEHHT4PH5lfIpHwNWE+ydAr8C1xxe3eLIES1gKYEwgdUeGZ5gAZAFZt3mGp9VECkjdZhk8MJMaUFau6GQFWYMGqSB1m8vEDK5M9plMTGDFonNBw2ZPpvMZMiUwZGKDFQBtj9fONLUGywC4x2pnnupZz87tGUxzJTytmHe0DU6QZZu3hWlWPytvMy5MXT1FGXOc8wdTF0uWI4xkGo3ZsjfwwZ4ftDS4mghisyf/Rs8HCoi2x77T00KWRULeNzukM8E9/r55MrKMNhrIus1e1gMyyIjn1bLlIZ2sIHWbP1dPnofOh+o2O12lrhMpAU/UDsBZQOo2vyWemXrFwgSybrmMy0gP8QDTCXoDLl25sOV/tAE=';

// Supplementary AniList GraphQL (fields MEDIA_DETAIL_QUERY drops)

interface SupplementaryInfo {
  tags?: Tag[];
  source?: string;
  bannerImage?: string;
  updatedAt?: number;
  externalLinks?: ExternalLink[];
  characters?: Character[];
}

const SUPPLEMENTARY_QUERY = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    tags { id name rank isMediaSpoiler isGeneralSpoiler }
    source
    bannerImage
    updatedAt
    externalLinks { site url }
    characters(perPage: 50, sort: [ROLE, RELEVANCE, ID]) {
      edges {
        role
        node { id name { full native } image { large medium } }
        voiceActors { id languageV2 name { full native } image { large medium } }
      }
    }
  }
}`;

const fetchSupplementary = async (
  id: string,
): Promise<SupplementaryInfo | null> => {
  try {
    const data = await anilistQuery(
      SUPPLEMENTARY_QUERY,
      { id: parseInt(id, 10) },
      'low',
    );
    const media = data?.Media;
    if (!media) return null;
    return {
      tags: Array.isArray(media.tags)
        ? media.tags
            .filter(Boolean)
            .map(
              (t: {
                id?: number;
                name?: string;
                rank?: number;
                isMediaSpoiler?: boolean;
                isGeneralSpoiler?: boolean;
              }) => ({
                id: String(t?.id ?? ''),
                name: t?.name ?? '',
                rank: t?.rank ?? 0,
                isMediaSpoiler: !!t?.isMediaSpoiler,
                isGeneralSpoiler: !!t?.isGeneralSpoiler,
              }),
            )
        : [],
      source: media.source ?? '',
      bannerImage: media.bannerImage ?? '',
      updatedAt:
        typeof media.updatedAt === 'number' ? media.updatedAt : undefined,
      externalLinks: Array.isArray(media.externalLinks)
        ? media.externalLinks
            .filter(Boolean)
            .map((l: { site?: string; url?: string }) => ({
              site: l?.site ?? '',
              url: l?.url ?? '',
            }))
        : [],
      characters: Array.isArray(media.characters?.edges)
        ? media.characters.edges
            .filter(
              (e: {
                role?: string;
                node?: {
                  id?: number;
                  name?: { full?: string; native?: string };
                  image?: { large?: string; medium?: string };
                };
              }) => e?.node,
            )
            .map(
              (e: {
                role?: string;
                node: {
                  id?: number;
                  name?: { full?: string; native?: string };
                  image?: { large?: string; medium?: string };
                };
                voiceActors?: {
                  id?: number;
                  languageV2?: string;
                  name?: { full?: string; native?: string };
                  image?: { large?: string; medium?: string };
                }[];
              }) => ({
                id: String(e.node.id ?? ''),
                role: e.role ?? '',
                name: {
                  romaji: e.node.name?.full ?? '',
                  english: '',
                  native: e.node.name?.native ?? '',
                  userPreferred: e.node.name?.full ?? '',
                },
                image: e.node.image?.large ?? e.node.image?.medium ?? '',
                imageHash: '',
                // Voice actors come from the character edge
                // (`languageV2` → VoiceActor.language).
                voiceActors: Array.isArray(e.voiceActors)
                  ? e.voiceActors
                      .filter((v) => !!v?.id)
                      .map((v) => ({
                        id: String(v?.id ?? ''),
                        language: v?.languageV2 ?? '',
                        name: {
                          romaji: v?.name?.full ?? '',
                          english: '',
                          native: v?.name?.native ?? '',
                          userPreferred: v?.name?.full ?? '',
                        },
                        image: v?.image?.large ?? v?.image?.medium ?? '',
                        imageHash: '',
                      }))
                  : [],
              }),
            )
        : [],
    };
  } catch {
    return null;
  }
};

// Styles (class text: aojp4 / 1vmn8 / 4yc5g / vni8n / 1tk52 / llxst / p7i3w)

// Carries `animFadeIn` via attrs, plus the .4s/ease-in-out animation vars
// (--animation-timing is the animations.css consumer for --animation-easing).
// max-width/margin come from the shell's page container.
const InfoContainer = styled.div.attrs({ className: 'animFadeIn' })`
  --animation-duration: 0.4s;
  --animation-timing: ease-in-out;
  display: flex;
  flex-direction: column;
  gap: clamp(1.75rem, 3.5vw, 3rem);
  width: 100%;
  max-width: 112rem;
  margin: 0 auto;
`;

/* Cinematic full-bleed stage: the backdrop runs to the viewport edges and
   under the fixed nav, with the poster/title composition sitting on its
   lower half. The stage owns the scrim so text never sits on raw artwork. */
const HeroStage = styled.section`
  position: relative;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  box-sizing: border-box;
  width: 100vw;
  max-width: 100vw;
  min-height: clamp(34rem, 80svh, 47rem);
  margin-top: calc(-1 * var(--shell-top));
  margin-left: calc((100% - 100vw) / 2);
  overflow: hidden;
  background: var(--surface-2);

  @media (max-width: 950px) {
    min-height: 0;
  }
`;

const BannerImg = styled.img`
  position: absolute;
  inset: 0;
  z-index: 0;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 26%;
  background-color: var(--surface-2);
  transition: opacity 0.3s ease-in-out;
`;

const HeroScrim = styled.div`
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  background:
    linear-gradient(
      180deg,
      rgba(7, 9, 8, 0.82) 0%,
      rgba(7, 9, 8, 0.28) 24%,
      rgba(7, 9, 8, 0.1) 44%,
      rgba(7, 9, 8, 0.62) 78%,
      var(--global-primary-bg) 100%
    ),
    linear-gradient(
      90deg,
      rgba(7, 9, 8, 0.88) 0%,
      rgba(7, 9, 8, 0.52) 36%,
      rgba(7, 9, 8, 0.04) 72%
    );

  @media (max-width: 950px) {
    background:
      linear-gradient(
        180deg,
        rgba(7, 9, 8, 0.7) 0%,
        rgba(7, 9, 8, 0.16) 22%,
        rgba(7, 9, 8, 0.7) 66%,
        var(--global-primary-bg) 100%
      ),
      linear-gradient(180deg, rgba(7, 9, 8, 0.4) 0%, transparent 55%);
  }
`;

const HeroInner = styled.div`
  position: relative;
  z-index: 2;
  box-sizing: border-box;
  width: min(100%, var(--page-max));
  margin: 0 auto;
  padding: calc(var(--shell-top) + clamp(2rem, 5vw, 4.5rem))
    var(--page-gutter) clamp(1.5rem, 3vw, 2.75rem);
`;

const HeroRow = styled.div`
  display: flex;
  gap: clamp(1.5rem, 3vw, 3rem);
  align-items: flex-end;

  @media (max-width: 950px) {
    flex-direction: column;
    gap: 1.35rem;
    align-items: stretch;
  }
`;

const PosterCol = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  width: clamp(10rem, 15vw, 14rem);
  flex-shrink: 0;
  min-width: 0;

  @media (max-width: 950px) {
    flex-direction: row;
    width: 100%;
    align-items: flex-end;
    gap: 0.9rem;
  }
`;

const CoverCard = styled.div`
  overflow: hidden;
  background-color: var(--surface-3);
  border: 1px solid var(--line-strong);
  border-radius: 1rem;
  box-shadow:
    0 30px 70px rgba(0, 0, 0, 0.55),
    0 0 0 1px rgba(0, 0, 0, 0.2);

  @media (max-width: 950px) {
    width: clamp(8.5rem, 30vw, 11rem);
    flex-shrink: 0;
  }
`;

const Poster = styled.img`
  display: block;
  width: 100%;
  aspect-ratio: 2 / 3;
  object-fit: cover;
  background-color: var(--surface-3);
  transition:
    opacity 0.3s ease-in-out,
    filter 0.3s ease-in-out;
`;

const HeroInfo = styled.div`
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: clamp(0.85rem, 1.5vw, 1.15rem);
  min-width: 0;
  padding-bottom: 0.15rem;
`;

// Genre links under the title — quiet, dot-separated, Cinejoy-style.
const GenreLine = styled.nav`
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.75rem;
  align-items: center;
  max-width: 60ch;
  font-size: 0.85rem;
  font-weight: 550;
  line-height: 1.5;
  color: var(--global-text-muted);

  a {
    color: var(--ink-soft);
    text-decoration: none;
    transition: color 160ms ease;
  }
  a:hover {
    color: var(--primary-accent);
  }
  a:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 3px;
    border-radius: 0.25rem;
  }
  span[aria-hidden='true'] {
    color: var(--global-text-muted);
    opacity: 0.6;
  }
`;

// Primary action pill — Play leads, then the list split control, both on the
// same 44px+ rhythm as the nav island.
const watchNowCss = css`
  display: inline-flex;
  gap: 0.55rem;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-height: 2.9rem;
  padding: 0 1.6rem;
  font-size: 0.88rem;
  font-weight: 750;
  letter-spacing: 0.01em;
  white-space: nowrap;
  color: #0b0d0b;
  text-decoration: none;
  cursor: pointer;
  background: var(--global-text);
  border: 1px solid transparent;
  border-radius: var(--radius-pill);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.34);
  transition:
    transform 160ms var(--ease-out),
    background-color 160ms ease,
    box-shadow 160ms ease;

  &:hover {
    color: #0b0d0b;
    background: #fffdf8;
    transform: translateY(-1px);
    box-shadow: 0 16px 36px rgba(0, 0, 0, 0.42);
  }
  &:active {
    transform: scale(0.97);
  }
  &:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 3px;
  }
  @media (max-width: 500px) {
    width: 100%;
    font-size: 0.85rem;
  }
`;

const WatchNow = styled(Link)`
  ${watchNowCss}
`;

const ContinueWatching = styled(Link)`
  ${watchNowCss}
  gap: 0.7rem;
  padding: 0 1rem 0 1.15rem;
  color: #160604;
  background: var(--primary-accent, #ff5c3d);
  box-shadow: 0 12px 30px rgba(255, 92, 61, 0.28);

  &:hover {
    color: #160604;
    background: #ff7a5f;
    box-shadow: 0 16px 36px rgba(255, 92, 61, 0.34);
    transform: translateY(-1px);
  }

  .continueText {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.08rem;
    line-height: 1.08;
  }

  .continueKicker {
    font-size: 0.58rem;
    font-weight: 800;
    letter-spacing: 0.11em;
    text-transform: uppercase;
    opacity: 0.72;
  }

  .continueLabel {
    font-size: 0.82rem;
    font-weight: 750;
  }

  .continueProgress {
    width: 3.2rem;
    height: 3px;
    overflow: hidden;
    background: rgba(11, 13, 11, 0.24);
    border-radius: 999px;
  }

  .continueProgress > span {
    display: block;
    height: 100%;
    background: #0b0d0b;
    border-radius: inherit;
  }

  @media (max-width: 500px) {
    width: 100%;
  }
`;

const StartOverLink = styled(Link)`
  box-sizing: border-box;
  display: inline-flex;
  gap: 0.42rem;
  align-items: center;
  justify-content: center;
  min-height: 2.9rem;
  padding: 0 1.05rem;
  color: var(--global-text-muted-strong);
  font-size: 0.78rem;
  font-weight: 650;
  text-decoration: none;
  background: rgba(244, 241, 234, 0.04);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-pill);
  transition:
    color 160ms ease,
    background-color 160ms ease;

  &:hover {
    color: var(--global-text);
    background: rgba(244, 241, 234, 0.09);
  }

  @media (max-width: 500px) {
    width: 100%;
  }
`;

// main action + caret that opens the list-status menu. In Aniraku the
// bookmark IS the library entry (it carries Watching/Plan to Watch/...),
// so one split button covers add / change status / remove — no separate
// favourite. Guest = LS-only; signed-in = LS optimistic + server upsert.
const ListSplit = styled.div`
  position: relative;
  display: flex;
  align-items: stretch;
  width: auto;
  min-width: 11.5rem;
  /* Lift the whole split button (and its absolutely-positioned menu) into a
     stacking context above the poster/hero siblings so the dropdown never
     gets painted over by the image section below it. */
  z-index: 30;
  overflow: visible;
  background: rgba(13, 18, 16, 0.55);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-pill);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.28);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);

  @media (max-width: 500px) {
    width: 100%;
  }
`;

// chrome, split across main + caret so the pair
// reads as one button (shared radius, divider between the halves).
const listHalfCss = css`
  display: flex;
  gap: 0.45rem;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-height: 2.85rem;
  padding: 0 1.15rem;
  font-size: 0.84rem;
  font-weight: 650;
  white-space: nowrap;
  color: var(--global-text);
  cursor: pointer;
  background: transparent;
  border: none;
  transition:
    background-color 160ms ease,
    color 160ms ease;
  -webkit-tap-highlight-color: transparent;

  &:active {
    transform: scale(0.97);
  }
  &:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 2px;
  }
  @media (max-width: 500px) {
    font-size: 0.82rem;
  }
`;

const ListMain = styled.button<{ $active?: boolean }>`
  ${listHalfCss}
  flex: 1 1 auto;
  min-width: 0;
  border-radius: var(--radius-pill) 0 0 var(--radius-pill);
  color: ${({ $active }) =>
    $active ? 'var(--primary-accent)' : 'var(--global-text)'};

  svg {
    flex-shrink: 0;
    color: ${({ $active }) =>
      $active ? 'var(--primary-accent)' : 'inherit'};
  }

  &:hover {
    color: ${({ $active }) =>
      $active ? 'var(--primary-accent)' : 'var(--global-text)'};
    background-color: ${({ $active }) =>
      $active ? 'var(--primary-accent-dk-tr)' : 'rgba(244, 241, 234, 0.08)'};
  }
`;

const ListCaret = styled.button`
  ${listHalfCss}
  flex: 0 0 auto;
  width: 2.85rem;
  padding: 0;
  border-left: 1px solid var(--line-soft);
  border-radius: 0 var(--radius-pill) var(--radius-pill) 0;

  svg {
    font-size: 0.62rem;
    transition: transform 0.15s ease;
  }
  &[aria-expanded='true'] svg {
    transform: rotate(180deg);
  }

  &:hover {
    color: var(--global-text);
    background-color: rgba(244, 241, 234, 0.08);
  }
`;

// Dropdown below the split button — status rows (check + label), then the
// list-editor link and Remove. Poster column has no overflow clipping, so
// the absolute panel paints over the stats row cleanly. `listMenuUp` flips it
// above the button when there isn't enough room below; `max-height` + scroll
// guarantee it never exceeds the viewport either way.
const ListMenu = styled.div<{ $up?: boolean }>`
  position: absolute;
  ${({ $up }) =>
    $up
      ? 'bottom: calc(100% + 4px);'
      : 'top: calc(100% + 4px);'}
  left: 0;
  right: 0;
  z-index: 30;
  display: grid;
  gap: 2px;
  padding: 4px;
  background-color: var(--global-div);
  border: none;
  border-radius: var(--global-border-radius);
  outline: 1px solid var(--global-border-color);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  max-height: min(60vh, 320px);
  overflow-y: auto;
  overscroll-behavior: contain;
`;

const listMenuItemCss = css`
  display: flex;
  gap: 0.5rem;
  align-items: center;
  justify-content: flex-start;
  width: 100%;
  padding: 0.5rem 0.6rem;
  font-size: 0.78rem;
  font-weight: 600;
  white-space: nowrap;
  text-align: left;
  color: var(--global-text);
  cursor: pointer;
  background-color: transparent;
  border: none;
  border-radius: calc(var(--global-border-radius) / 2);
  text-decoration: none;

  svg {
    flex-shrink: 0;
    font-size: 0.7rem;
  }

  &:hover {
    color: var(--primary-accent);
    background-color: var(--primary-accent-tr);
  }
`;

const ListMenuItem = styled.button<{
  $current?: boolean;
  $danger?: boolean;
}>`
  ${listMenuItemCss}
  color: ${({ $current, $danger }) =>
    $danger
      ? 'var(--cancelled)'
      : $current
        ? 'var(--primary-accent)'
        : 'var(--global-text)'};

  svg {
    opacity: ${({ $current, $danger }) => ($current || $danger ? 1 : 0)};
  }

  &:hover {
    color: ${({ $danger }) =>
      $danger ? 'var(--cancelled)' : 'var(--primary-accent)'};
    background-color: ${({ $danger }) =>
      $danger ? 'rgba(255, 0, 0, 0.1)' : 'var(--primary-accent-tr)'};
  }
`;

const ListMenuLink = styled(Link)`
  ${listMenuItemCss}
`;

const ListMenuDivider = styled.div`
  height: 1px;
  margin: 3px 2px;
  background-color: var(--global-border-color);
`;

const SearchTrailerBtn = styled.a`
  ${watchNowCss}
  width: auto;
  min-height: 2.75rem;
  color: var(--global-text);
  background: rgba(244, 241, 234, 0.08);
  border: 1px solid var(--line-strong);
  box-shadow: none;

  &:hover {
    color: var(--global-text);
    background: rgba(244, 241, 234, 0.14);
    box-shadow: none;
  }
`;

const WatchLabelWide = styled.span``;

const WatchLabelNarrow = styled.span`
  display: none;
`;

const BookmarkLabelWide = styled.span``;

const BookmarkLabelNarrow = styled.span`
  display: none;
`;

// Mobile (≤500px) action row: WATCH + the split "Add to List" button stack
// full-width under the poster instead of being crammed side-by-side into the
// narrow (10rem) poster column — the split button (main + caret) needs real
// width for its icon + label, and the old even row crushed it to ~45px. The
// full-width MobileSynopsis below now owns the description, so a slightly
// taller poster column no longer squeezes it. display:contents on larger
// screens keeps the existing stacked full-width layout untouched.
const PosterActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 0.6rem;
  align-items: center;

  @media (max-width: 500px) {
    flex-direction: column;
    align-items: stretch;

    > * {
      width: 100%;
    }
  }
`;

const StatsRow = styled.div`
  display: flex;
  gap: 0.45rem;
`;

const StatsLink = styled.a`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2.75rem;
  height: 2.75rem;
  color: var(--global-text-muted-strong);
  background: rgba(13, 18, 16, 0.5);
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-pill);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  transition:
    color 160ms ease,
    border-color 160ms ease,
    background-color 160ms ease;

  &:hover {
    color: var(--global-text);
    background-color: rgba(244, 241, 234, 0.1);
    border-color: var(--line-strong);
  }
  &:active {
    transform: scale(0.95);
  }
  &:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 3px;
  }
`;

// Data + details: the tabbed sections own the main column and the facts
// rail sits beside them on wide screens (below them on narrow ones).
const DataWrapper = styled.div`
  isolation: isolate;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(16rem, 20rem);
  gap: clamp(1.5rem, 3vw, 2.5rem);
  align-items: start;
  width: 100%;
  min-width: 0;

  @media (max-width: 1100px) {
    grid-template-columns: minmax(0, 1fr);
  }
`;

// Facts rail: secondary details, never allowed to squeeze the tab body.
const SideColumn = styled.div`
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 1rem;
  order: 2;
  width: 100%;
  min-width: 0;

  @media (max-width: 950px) {
    display: none;
  }
`;

const FactRail = styled.aside`
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-width: 0;

  .infoFactStrip {
    width: 100%;
    padding: 0;
  }

  .infoFactPanel {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 0;
    width: 100%;
    max-width: 100%;
    padding: 0.35rem 1rem;
    font-size: 0.82rem;
    font-weight: 500;
    color: var(--global-text);
    background: var(--surface-1);
    border: 1px solid var(--line-soft);
    border-radius: 1rem;
    overflow: visible;
  }

  .infoFactRow {
    display: flex;
    flex: 1 1 100%;
    flex-direction: row;
    gap: 1rem;
    align-items: baseline;
    justify-content: space-between;
    width: auto;
    max-width: 100%;
    padding: 0.6rem 0;
    font-size: 0.82rem;
    line-height: 1.4;
    border-bottom: 1px solid var(--line-soft);
  }

  .infoFactRow:last-child {
    border-bottom: none;
  }

  .infoFactRow > *:first-child {
    color: var(--global-text-muted);
    font-weight: 500;
  }

  .infoFactRow span,
  .infoFactRow strong,
  .infoFactRow b {
    min-width: 0;
    font-weight: 600;
    color: var(--global-text);
    text-align: right;
    overflow-wrap: anywhere;
  }

  .infoFactRow a {
    color: var(--global-text);
    text-decoration: none;
  }

  .infoFactRow a:hover {
    color: var(--primary-accent);
  }

  @media (max-width: 950px) {
    /* On phones the compact hero details accordion below owns the facts. */
    .infoFactStrip {
      display: none;
    }
  }
`;

// title + chips + tab bar + panel.
// ≤950 the panel-height var feeds `infoScrollableSection` (same descendant
// resolution on this layout).
const MainColumn = styled.div`
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 1.35rem;
  order: 1;
  min-width: 0;
  min-height: 0;

  @media (max-width: 950px) {
    --info-mobile-panel-height: 22.5rem;
  }
`;

// Title block. The desktop title lives in the hero's info column (hidden
// ≤950) and the mobile one follows the poster (hidden ≥951).
const Title = styled.h1<{ $mobile?: boolean }>`
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0;
  font-weight: 800;
  letter-spacing: -0.045em;
  line-height: 1.02;
  text-wrap: balance;
  text-shadow:
    0 2px 20px rgba(0, 0, 0, 0.5),
    0 12px 44px rgba(0, 0, 0, 0.45);
  /* Long single-word titles (no spaces) wrap instead of overflow. */
  overflow-wrap: anywhere;

  ${({ $mobile }) =>
    $mobile
      ? `font-size: clamp(1.9rem, 8vw, 2.9rem);
         max-width: 20ch;
         @media (min-width: 951px) { display: none; }`
      : `font-size: clamp(2.6rem, 4.8vw, 4.9rem);
         max-width: 19ch;
         @media (max-width: 950px) { display: none; }`}
`;

// h1 + stat chips (+ mobile description) wrapper — one instance per
// breakpoint so the chips group with the title at both.
const TitleBlock = styled.div<{ $mobile?: boolean }>`
  display: flex;
  flex-direction: column;
  gap: 0.8rem;
  min-width: 0;
  ${({ $mobile }) =>
    $mobile
      ? `@media (min-width: 951px) { display: none; }`
      : `@media (max-width: 950px) { display: none; }`}
`;

// Chip row. Links are direct children of a div; the original clips with
// nowrap ≤950 inside the mobile h1, which read as broken/overflowing on
// phones, so chips wrap instead.
const ChipList = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem 0.5rem;
  line-height: 1;
`;

const Chip = styled(Link)`
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  min-height: 1.55rem;
  padding: 0.18rem 0.55rem;
  font-size: 0.66rem;
  font-weight: 620;
  letter-spacing: 0.01em;
  color: var(--global-text-muted-strong);
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  background: rgba(13, 18, 16, 0.5);
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-pill);
  transition:
    color 160ms ease,
    background-color 160ms ease,
    border-color 160ms ease;

  &:hover {
    color: var(--global-text);
    background: rgba(244, 241, 234, 0.09);
    border-color: var(--line-strong);
  }
  &:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 3px;
  }
`;

const StatChip = styled(Chip)<{ $score?: boolean }>`
  min-height: 2rem;
  padding: 0.3rem 0.8rem;
  font-size: 0.76rem;
  color: ${({ $score }) =>
    $score ? 'var(--global-text)' : 'var(--global-text-muted-strong)'};
  background: ${({ $score }) =>
    $score ? 'var(--primary-accent-dk-tr)' : 'rgba(13, 18, 16, 0.5)'};
  border-color: ${({ $score }) =>
    $score ? 'var(--primary-accent-tr)' : 'var(--line-soft)'};

  svg {
    flex-shrink: 0;
    font-size: 0.7rem;
    color: var(--primary-accent);
  }

  &:hover {
    color: var(--global-text);
    background: ${({ $score }) =>
      $score ? 'var(--primary-accent-tr)' : 'rgba(244, 241, 234, 0.09)'};
    border-color: ${({ $score }) =>
      $score ? 'var(--primary-accent)' : 'var(--line-strong)'};
  }

  @media (max-width: 500px) {
    font-size: 0.7rem;
  }
`;

const TrailerBox = styled.div`
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-width: 0;
`;

const OverviewSection = styled.section`
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-width: 0;
`;

// `$desktopOnly` = (hidden ≤950 — the mobile
// breakpoint renders its own description inside the hero).
const DescriptionText = styled.div<{
  $expanded: boolean;
  $desktopOnly?: boolean;
}>`
  position: relative;
  max-width: 72ch;
  max-height: 11rem;
  margin: 0;
  font-size: clamp(0.93rem, 1vw, 1.02rem);
  font-weight: 400;
  line-height: 1.75;
  color: var(--ink-soft);
  cursor: pointer;
  border-radius: 0.35rem;
  transition: max-height 0.25s ease;

  ${({ $expanded }) =>
    $expanded ? 'overflow-y: auto;' : 'overflow: hidden;'}
  ${({ $desktopOnly }) =>
    $desktopOnly ? '@media (max-width: 950px) { display: none; }' : ''}

  &:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 4px;
  }
`;

// _infoTrailerIframe_1vmn8 — a wide cinema frame at every breakpoint.
const TrailerFrame = styled.iframe`
  position: relative;
  width: 100%;
  max-width: 64rem;
  max-height: 36rem;
  aspect-ratio: 16 / 9;
  background: var(--surface-2);
  border: 1px solid var(--line-soft);
  border-radius: 1rem;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
`;

// No show-more on the description; the only "show more" control lives in
// the sidebar details (DetailsToggle).

// episodes empty (padding/color/center + ≤950 fill)
const EmptyState = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  align-items: center;
  justify-content: center;
  padding: 2rem 1rem;
  color: var(--global-text-muted);
  text-align: center;

  p {
    margin: 0;
  }
  @media (max-width: 950px) {
    box-sizing: border-box;
    height: 100%;
    min-height: 0;
    overflow-y: auto;
  }
`;

// Adds max-height: 100% and a min-width reset ≤1199px.
const EpisodeListContainer = styled.div`
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  flex-grow: 1;
  width: 100%;
  min-width: 24rem;
  max-width: 100%;
  height: 100%;
  min-height: 0;
  max-height: 100%;
  overflow: hidden;
  color: var(--global-text);
  background-color: var(--surface-1);
  border: 1px solid var(--line-soft);
  border-radius: 1rem;

  @media (max-width: 1199px) {
    min-width: 100%;
  }
  @media (max-width: 950px) {
    height: auto;
    max-height: none;
  }
`;

// Episodes section heading inside the list surface.
const EpisodesHeader = styled.div`
  display: flex;
  flex-shrink: 0;
  gap: 1rem;
  align-items: baseline;
  justify-content: space-between;
  padding: 1rem 1.1rem 0.85rem;
  border-bottom: 1px solid var(--line-soft);

  h2 {
    display: flex;
    gap: 0.55rem;
    align-items: center;
    margin: 0;
    font-size: clamp(1.15rem, 1.8vw, 1.45rem);
    font-weight: 700;
    letter-spacing: -0.035em;
  }
  h2 svg {
    color: var(--primary-accent);
    font-size: 0.95em;
  }
  span {
    color: var(--global-text-muted);
    font-size: 0.8rem;
    font-weight: 600;
    letter-spacing: -0.005em;
    white-space: nowrap;
  }
`;

const EpisodeGrid = styled.div<{ $mode: EpisodeMode }>`
  display: grid;
  flex-grow: 1;
  gap: 0.5rem;
  align-content: start;
  min-height: 0;
  max-height: min(62vh, 46rem);
  padding: 0.75rem;
  overflow-y: auto;
  scrollbar-width: thin;
  /* min(20rem,100%): a fixed 20rem track overflowed the panel below ~344px
     of content width — body clips horizontal scroll ≤768, so the right edge
     of episode rows just looked cut off ("overflowing"). */
  grid-template-columns: ${({ $mode }) =>
    $mode === 'grid'
      ? 'repeat(auto-fill, minmax(4.5rem, 1fr))'
      : 'repeat(auto-fill, minmax(min(20rem, 100%), 1fr))'};

  @media (max-width: 950px) {
    max-height: none;
    overflow-y: visible;
  }
`;

// Row via $row (justify space-between + svg -0.15rem). State colors/outline/
// padding/text-align arrive as CSS vars from `episodeVars` — no local color
// logic. The root is a /watch Link (text-decoration: none) rather than a
// button; declarations are otherwise unchanged.
const EpisodeButton = styled(Link).attrs({ className: 'animFadeIn' })<{
  $row: boolean;
}>`
  --animation-duration: 0.3s;
  --animation-timing: ease-in-out;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 2.75rem;
  /* Row layouts own their height (thumbnail + two lines of copy); the old
     fixed 100px cap clipped the imageList copy into the title. */
  max-height: ${({ $row }) => ($row ? 'none' : '100px')};
  padding: var(--episode-item-padding);
  color: var(--episode-item-color);
  text-align: var(--episode-item-text-align);
  cursor: pointer;
  text-decoration: none;
  background-color: var(--episode-item-background);
  border: none;
  border-radius: 0.6rem;
  outline: var(--episode-item-outline);
  transition:
    background-color 0.25s ease-in-out,
    box-shadow 0.25s ease-in-out,
    transform 0.25s ease-in-out,
    filter 0.25s ease-in-out;
  transform: scale(0.98);
  ${({ $row }) =>
    $row
      ? `
      justify-content: space-between;
      svg {
        margin-bottom: -0.15rem;
      }
  `
      : ''}

  &:hover,
  &:active {
    filter: var(--episode-item-hover-filter);
    outline: 1px solid var(--primary-accent);
    box-shadow: 0 0 0 1px var(--primary-accent-tr);
    transform: scale(1);
  }
  &:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 2px;
    transform: scale(1);
  }
  @media (max-width: 500px) {
    max-height: ${({ $row }) => ($row ? 'none' : '80px')};
  }
`;

const EpLink = styled.div`
  width: 100%;
  color: inherit;
  text-decoration: none;
`;

const EpImageListContent = styled.div`
  display: flex;
  gap: 0.75rem;
  align-items: center;
  min-width: 0;
`;

// (align/justify + gap rules)
const EpImageListHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.25rem;
`;

const EpMetaIcons = styled.div`
  display: flex;
  flex-shrink: 0;
  gap: 0.35rem;
  align-items: center;
  margin-bottom: 0.1rem;
`;

/* Dub mark sits with the CC mark; ember keeps it found in the quiet meta
   row without turning it into a second badge. */
const DubMark = styled.span`
  display: inline-flex;
  align-items: center;
  color: var(--primary-accent);
`;

const EpGridContent = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
`;

const EpListContent = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
`;

const EpListTitleGroup = styled.div`
  display: flex;
  gap: 0.5rem;
  align-items: center;
`;

const EpImageWrapper = styled.div`
  position: relative;
  flex-shrink: 0;
  align-self: center;
  width: 150px;
  height: 100px;
  margin: 0.4rem 0 0.4rem 0.4rem;
  overflow: hidden;
  background-color: var(--global-card-bg);
  border-radius: var(--global-border-radius);
  box-shadow: 0 4px 14px rgb(0 0 0 / 28%);

  @media (max-width: 500px) {
    width: 120px;
    height: 80px;
    margin: 0.3rem 0 0.3rem 0.3rem;
  }
`;

// (+ via $spoiler; ≤500 120×80)
const EpImage = styled.img<{ $spoiler?: boolean }>`
  display: block;
  width: 150px;
  height: 100px;
  object-fit: cover;
  object-position: center;
  border-radius: var(--global-border-radius);
  transition:
    opacity 0.3s ease-in-out,
    filter 0.3s ease-in-out;
  ${({ $spoiler }) =>
    $spoiler ? 'filter: blur(8px) brightness(1.5);' : ''}

  @media (max-width: 500px) {
    width: 120px;
    height: 80px;
  }
`;

const EpImageFallback = styled.span`
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  font-size: 1.5rem;
  font-weight: 700;
  color: var(--global-text-muted);
`;

const EpSpoilerOverlay = styled.div<{ $visible?: boolean }>`
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 0.8rem;
  font-weight: 700;
  color: #fff;
  pointer-events: none;
  background: transparent;
  mix-blend-mode: difference;
  opacity: ${({ $visible }) => ($visible ? 1 : 0)};
  transition: opacity 0.3s ease-in-out;
`;

const EpLabel = styled.span`
  position: absolute;
  bottom: 0.25rem;
  left: 0.25rem;
  padding: 0.25rem;
  font-size: 0.7rem;
  font-weight: 700;
  color: #ffffffd9;
  background-color: #000000bf;
  border: 1px solid rgb(255 255 255 / 25%);
  border-radius: var(--global-border-radius);
`;

const EpEpisodeNumber = styled.span<{ $strong?: boolean }>`
  display: -webkit-box;
  min-width: 0;
  overflow: hidden;
  line-height: 1.2;
  text-overflow: ellipsis;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  ${({ $strong }) =>
    $strong
      ? `
      font-size: 0.95rem;
      font-weight: 650;
      line-height: 1.3;
      letter-spacing: -0.015em;
      color: var(--global-text);
      -webkit-line-clamp: 2;
    `
      : ''}

  @media (max-width: 500px) {
    ${({ $strong }) => ($strong ? 'font-size: 0.88rem;' : '')}
  }
`;

const EpDescriptionWrapper = styled.div`
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  justify-content: center;
  width: 100%;
  min-width: 0;
  padding: 0.55rem 0.85rem 0.55rem 0;

  @media (max-width: 500px) {
    gap: 0.4rem;
    padding: 0.45rem 0.65rem 0.45rem 0;
  }
`;

const EpDescription = styled.div`
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  font-size: 0.76rem;
  line-height: 1.45;
  color: var(--episode-description-color);
  text-overflow: ellipsis;
  -webkit-line-clamp: 3;
  word-break: break-word;
  filter: var(--episode-description-filter);
  transition:
    color 0.25s ease-in-out,
    filter 0.25s ease-in-out;
  -webkit-box-orient: vertical;

  @media (max-width: 500px) {
    font-size: 0.72rem;
    line-height: 1.4;
    -webkit-line-clamp: 2;
  }
`;

const EpImageListFooter = styled.div`
  display: flex;
  gap: 0.5rem;
  align-items: center;
  justify-content: space-between;
  margin-top: 0.1rem;
`;

const EpAirDate = styled.div`
  color: var(--global-text-muted);
  font-size: 0.7rem;
  white-space: nowrap;
  text-align: end;

  @media (max-width: 500px) {
    font-size: 0.66rem;
  }
`;

// Episode-range pager — replaces the old native <select> chunk picker.
// The OS picker looked out of place on mobile and the opaque "1 - 100"
// options gave no sense of scale for long-running series; a prev/next pager
// with a live "1–100 / 1122" readout is thumb-friendly (big touch targets)
// and shows exactly where you are in the episode list.
const EpRangeNav = styled.div`
  display: inline-flex;
  flex-shrink: 0;
  gap: 0.15rem;
  align-items: center;
  padding: 0.2rem;
  overflow: hidden;
  background-color: var(--surface-1);
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-pill);
`;

const EpRangeBtn = styled.button`
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 2.4rem;
  height: 2.4rem;
  padding: 0;
  color: var(--global-text-muted);
  cursor: pointer;
  background: none;
  border: none;
  border-radius: 50%;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;

  &:hover:not(:disabled) {
    color: var(--global-text);
    background-color: var(--global-button-hover-bg);
  }
  &:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 2px;
  }
  &:disabled {
    cursor: default;
    opacity: 0.3;
  }

  @media (pointer: coarse) {
    width: 2.75rem;
    height: 2.75rem;
  }
`;

const EpRangeLabel = styled.span`
  display: inline-flex;
  gap: 0.4rem;
  align-items: baseline;
  justify-content: center;
  min-width: 7.5rem;
  padding: 0 0.5rem;
  font-size: 0.85rem;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.01em;
  white-space: nowrap;
  color: var(--global-text);
`;

const EpRangeTotal = styled.span`
  color: var(--global-text-muted);
  font-size: 0.78rem;
  font-weight: 500;
  letter-spacing: 0;
`;

// single-interval fallback: `{...Gt, alignContent: 'center'}`
const EpIntervalBox = styled.div`
  padding: 0.6rem 0.95rem;
  font-size: 0.82rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--global-text);
  background-color: var(--surface-1);
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-pill);
  text-align: center;
  align-content: center;
`;

const ErrorBox = styled.div`
  padding: 1rem;
  background-color: rgba(244, 67, 54, 0.1);
  border-left: 4px solid #f44336;
  color: #f44336;
  border-radius: var(--global-border-radius);
  font-weight: bold;
`;

// Tab bar + sidebar details + tab-body sections

const TabBar = styled.div`
  box-sizing: border-box;
  display: inline-flex;
  align-self: flex-start;
  gap: 1.6rem;
  align-items: center;
  max-width: 100%;
  padding: 0.25rem 0;
  margin: -0.25rem 0;
  overflow-x: auto;
  white-space: nowrap;
  scrollbar-width: none;
  -ms-overflow-style: none;

  &::-webkit-scrollbar {
    display: none;
  }
  @media (max-width: 700px) {
    gap: 1.15rem;
  }
`;

/* Section tabs — the same text-and-underline tab language as the catalog
   sort tabs. The active section is full ink with an ember underline. */
const Tab = styled.button<{ $active?: boolean }>`
  position: relative;
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  min-height: 2.5rem;
  padding: 0;
  line-height: 1.2;
  font-size: 0.9rem;
  font-weight: 600;
  letter-spacing: -0.01em;
  white-space: nowrap;
  color: ${({ $active }) =>
    $active ? 'var(--global-text)' : 'var(--global-text-muted)'};
  cursor: pointer;
  background: none;
  border: 0;
  transition: color 160ms ease;
  -webkit-tap-highlight-color: transparent;

  &::after {
    content: '';
    position: absolute;
    right: 0;
    bottom: 0.4rem;
    left: 0;
    height: 2px;
    background-color: var(--primary-accent);
    border-radius: 2px;
    transform: scaleX(${({ $active }) => ($active ? 1 : 0)});
    transform-origin: left;
    transition: transform 0.24s
      var(--ease-out, cubic-bezier(0.16, 1, 0.3, 1));
  }

  &:hover {
    color: var(--global-text);
  }
  &:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 2px;
    border-radius: 4px;
  }

  @media (pointer: coarse) {
    min-height: 2.75rem;
  }
  @media (prefers-reduced-motion: reduce) {
    &::after {
      transition: none;
    }
  }
`;

// Panel wrapper under the tab bar: children flex to fill.
const TabPanel = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: clamp(1rem, 2vw, 1.5rem);
  min-width: 0;
  min-height: 0;

  > * {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
  }
`;

// Overview body column
const OverviewBox = styled.div`
  display: flex;
  flex-direction: column;
  gap: clamp(1.5rem, 3vw, 2.25rem);
  min-height: 0;
  font-size: 0.9rem;
  border-radius: var(--global-border-radius);
`;

// Scroll box for Characters/Artwork/Episodes: base = display:flex + min-w/h0
// + `>*` fill. Desktop grids own their max-height; phones flow naturally.
const TabScroll = styled.div`
  display: flex;
  min-width: 0;
  min-height: 0;

  > * {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
  }
  @media (min-width: 951px) {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
  @media (max-width: 950px) {
    height: auto;
    overflow: visible;
  }
`;

/* Desktop: a full-width horizontal fact strip under the hero. */


// sidebar rows; horizontal scroller ≤950px


// label above value; value nowrap/scrollable
// ≥951 only, weight-300 muted from `infoDataContainer span`


// Mobile synopsis (≤950): under the poster/title composition, 4-line clamp
// collapsed, tap (or keyboard) expands to full text.
const MobileSynopsis = styled.div`
  display: none;

  @media (max-width: 950px) {
    display: block;
    max-width: 62ch;
    margin-top: 1.35rem;
  }
`;

const MobileSynopsisText = styled.p<{ $expanded: boolean }>`
  margin: 0;
  font-size: 0.92rem;
  line-height: 1.65;
  color: var(--ink-soft);
  cursor: pointer;
  overflow-wrap: break-word;
  border-radius: 0.35rem;

  ${({ $expanded }) =>
    $expanded
      ? ''
      : `
    display: -webkit-box;
    overflow: hidden;
    -webkit-line-clamp: 4;
    -webkit-box-orient: vertical;
  `}

  &:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 4px;
  }
`;

// ONE details block ≤950: lives in the facts rail under the tabbed sections.
// Collapsed by default; expands to natural height. Hidden ≥951 — desktop
// keeps its facts in the rail copy above.
const HeroDetailsCard = styled.div`
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--surface-1);
  border: 1px solid var(--line-soft);
  border-radius: 1rem;

  @media (min-width: 951px) {
    display: none;
  }
`;

const HeroDetailsToggle = styled.button`
  box-sizing: border-box;
  display: flex;
  flex-shrink: 0;
  gap: 0.5rem;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  min-height: 2.9rem;
  padding: 0.6rem 1rem;
  font: inherit;
  font-size: 0.85rem;
  font-weight: 650;
  color: var(--global-text);
  cursor: pointer;
  background: transparent;
  border: none;

  svg {
    font-size: 1rem;
    color: var(--global-text-muted);
    transition: transform 0.2s ease;
  }
  &[aria-expanded='true'] svg {
    transform: rotate(180deg);
  }
`;

const HeroDetailsList = styled.div`
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  gap: 0.55rem;
  min-height: 0;
  padding: 0 1rem 1rem;
  font-size: 0.85rem;
  line-height: 1.4;

  a {
    color: var(--global-text);
    text-decoration: none;

    &:hover {
      color: var(--primary-accent);
    }
  }
`;

// inline `Label: value` row (one column; values wrap with the text)
const HeroDetailRow = styled.div`
  display: flex;
  flex: 1 1 100%;
  flex-wrap: wrap;
  gap: 0.35rem;
  align-items: baseline;
  padding-bottom: 0.45rem;
  border-bottom: 1px solid var(--line-soft);

  &:last-child {
    padding-bottom: 0;
    border-bottom: none;
  }
  > span:first-child {
    flex-shrink: 0;
    color: var(--global-text-muted);
    font-weight: 500;
  }
  b,
  strong {
    font-weight: 700;
  }
`;

// SEASONS strip: prequel/sequel cards under the overview, each marked with
// a PREQUEL/SEQUEL badge, linking to that anime's info page.
const SeasonsBox = styled.div`
  display: flex;
  flex-direction: column;
  gap: 1rem;
  padding-top: 0.25rem;
`;

const SeasonsTitle = styled.h2`
  display: flex;
  align-items: center;
  margin: 0;
  padding-bottom: 0.85rem;
  font-size: clamp(1.15rem, 1.8vw, 1.45rem);
  font-weight: 700;
  letter-spacing: -0.035em;
  border-bottom: 1px solid var(--line-soft);
`;

const SeasonsRow = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(18rem, 100%), 1fr));
  gap: 0.75rem;
`;

const SeasonCard = styled(Link)`
  display: flex;
  gap: 0.75rem;
  align-items: center;
  min-width: 0;
  min-height: 5.5rem;
  padding: 0.6rem;
  color: inherit;
  text-decoration: none;
  background: var(--surface-1);
  border: 1px solid var(--line-soft);
  border-radius: 0.9rem;
  transition:
    background-color 160ms ease,
    border-color 160ms ease,
    transform 160ms ease;

  &:hover {
    background: var(--surface-2);
    border-color: var(--line-strong);
  }
  &:active {
    transform: scale(0.99);
  }
  &:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 3px;
  }
`;

const SeasonPoster = styled.img`
  width: 3.4rem;
  height: 4.8rem;
  flex-shrink: 0;
  object-fit: cover;
  background-color: var(--global-card-bg);
  border-radius: 0.55rem;
`;

const SeasonMeta = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  align-items: flex-start;
  min-width: 0;
`;

const SeasonBadge = styled.span<{ $kind: 'PREQUEL' | 'SEQUEL' }>`
  display: inline-flex;
  align-items: center;
  padding: 0.15rem 0.5rem;
  font-size: 0.65rem;
  font-weight: 700;
  white-space: nowrap;
  border-radius: var(--radius-pill);
  ${({ $kind }) =>
    $kind === 'SEQUEL'
      ? 'color: var(--ongoing); background-color: var(--primary-accent-dk-tr);'
      : 'color: var(--global-text-muted-strong); background-color: var(--global-div);'}
`;

const SeasonTitle = styled.span`
  display: -webkit-box;
  overflow: hidden;
  font-size: 0.8rem;
  font-weight: 600;
  line-height: 1rem;
  text-overflow: ellipsis;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
`;

const SeasonSub = styled.span`
  font-size: 0.7rem;
  color: var(--global-text-muted);
`;

// Compacted fact rows: always visible ≤950, collapsed behind the desktop
// show-more toggle.
const DetailsExtra = styled.div<{ $expanded: boolean }>`
  display: flex;
  flex-direction: column;
  gap: 0;
  align-items: stretch;
  width: 100%;

  @media (min-width: 951px) {
    display: ${({ $expanded }) => ($expanded ? 'flex' : 'none')};
  }
`;

// footer bar inside the facts panel (desktop only)
const DetailsToggle = styled.button`
  box-sizing: border-box;
  display: flex;
  gap: 0.45rem;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 2.9rem;
  padding: 0.65rem;
  margin: 0;
  font: inherit;
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--global-text-muted);
  cursor: pointer;
  background-color: transparent;
  border: none;
  border-top: 1px solid var(--line-soft);
  border-radius: 0 0 1rem 1rem;
  transition:
    color 0.15s ease,
    background-color 0.15s ease;
  -webkit-tap-highlight-color: transparent;

  svg {
    font-size: 0.95rem;
    transition: transform 0.2s ease;
  }
  &[aria-expanded='true'] svg {
    transform: rotate(180deg);
  }
  @media (max-width: 950px) {
    display: none;
  }
  @media (hover: hover) {
    &:hover {
      color: var(--global-text);
      background-color: rgba(244, 241, 234, 0.04);
    }
  }
  &:focus-visible {
    color: var(--global-text);
    background-color: rgba(244, 241, 234, 0.04);
  }
`;

// Shared tab-section shell (both variants carry `animFadeIn` and the
// .4s/ease-in-out animation vars). Unboxed: headings + clean grids/rails.
const TabSection = styled.div.attrs({ className: 'animFadeIn' })`
  --animation-duration: 0.4s;
  --animation-timing: ease-in-out;
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 1.1rem;
  flex: 1 1 auto;
  flex-shrink: 1;
  font-size: 0.9rem;

  @media (min-width: 951px) {
    min-height: 0;
  }
  @media (max-width: 950px) {
    box-sizing: border-box;
    height: auto;
    min-height: 0;
  }
`;

/* Section header — the rail-title language: title-case, ember icon lead,
   one hairline rule to give the section real weight. */
const SectionBar = styled.h2`
  display: flex;
  gap: 0.75rem;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 0 0 0.85rem;
  margin: 0;
  font-size: clamp(1.15rem, 1.8vw, 1.45rem);
  font-weight: 700;
  letter-spacing: -0.035em;
  color: var(--global-text);
  background-color: transparent;
  border-bottom: 1px solid var(--line-soft);
  border-radius: 0;
`;

const SectionBarLabel = styled.span`
  display: flex;
  gap: 0.55rem;
  align-items: center;
  min-width: 0;

  svg {
    flex-shrink: 0;
    font-size: 0.95em;
    color: var(--primary-accent);
  }
`;

// Genres & tags section — its own full-width surface below the tab body.
const TagSection = styled.section`
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: clamp(0.9rem, 2vw, 1.35rem);
  background: var(--surface-1);
  border: 1px solid var(--line-soft);
  border-radius: 1rem;
`;

const TagGroup = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  min-width: 0;
`;

const TagMore = styled.button`
  align-self: flex-start;
  margin-top: 0.1rem;
  padding: 0.35rem 0.7rem;
  border: 1px solid var(--line-soft);
  border-radius: 999px;
  background: transparent;
  color: var(--global-text-muted);
  font: inherit;
  font-size: 0.65rem;
  font-weight: 650;
  cursor: pointer;

  &:hover {
    color: var(--global-text);
    border-color: var(--line-strong);
  }
`;

// Position and overflow base. The flex fill applies at both breakpoints, so
// it is unconditional here.
const SectionScroll = styled.div`
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  border-radius: var(--global-border-radius);
`;

const SectionFade = styled.div<{ $bottom?: boolean; $visible?: boolean }>`
  position: absolute;
  right: 0;
  left: 0;
  z-index: var(--z-index-above);
  height: 2rem;
  pointer-events: none;
  opacity: ${({ $visible }) => ($visible ? 1 : 0)};
  transition: opacity 0.3s ease-in-out;
  ${({ $bottom }) =>
    $bottom
      ? 'bottom: 0; background: linear-gradient(to top, var(--global-primary-bg) 10%, transparent);'
      : 'top: 0; background: linear-gradient(to bottom, var(--global-primary-bg) 10%, transparent);'}
`;

// Characters/artwork empty state (centered only; ≤950 fills the shell),
// distinct from EmptyState below.
const SectionEmpty = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  margin: auto;

  @media (max-width: 950px) {
    box-sizing: border-box;
    height: 100%;
    min-height: 0;
  }
`;

// related + recs below the tabbed content
const RelatedContent = styled.div`
  display: flex;
  flex-direction: column;
  gap: clamp(2rem, 4vw, 3rem);
  margin-left: 0;
  margin-top: clamp(0.5rem, 2vw, 1.5rem);

  @media (max-width: 950px) {
    margin-left: 0;
  }
`;

// Scroll button for the related/recommendations drag list. Side and
// visibility are driven by data attributes, with a container-hover reveal.
const DragListScrollBtn = styled.button<{ $side: 'left' | 'right' }>`
  position: absolute;
  top: 45%;
  z-index: var(--z-index-sticky);
  display: flex;
  align-items: center;
  justify-content: center;
  width: 2.75rem;
  height: 2.75rem;
  padding: 0;
  font-size: 1rem;
  color: var(--global-text);
  pointer-events: none;
  cursor: pointer;
  background: rgba(7, 9, 8, 0.74);
  border: 1px solid var(--line-strong);
  border-radius: 50%;
  opacity: 0;
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  transition:
    opacity 0.3s ease-in-out,
    color 0.3s ease-in-out,
    background-color 0.3s ease-in-out;
  transform: translateY(-50%);
  --animation-duration: 0.4s;
  --animation-timing: ease-in-out;

  ${({ $side }) => ($side === 'left' ? 'left: 1rem;' : 'right: 1rem;')}
  &[data-visible='true'] {
    pointer-events: auto;
  }
  &:hover {
    background: var(--surface-2);
    color: var(--global-text);
  }
  &:active {
    color: var(--primary-accent);
  }
  &:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 3px;
  }
`;

// Drag list container; the scroll button appears on hover via
// `._scrollButton[data-visible=true]`.
const DragListBox = styled.div`
  display: flex;
  flex-direction: column;
  overflow-x: hidden;
  user-select: none;
  scrollbar-width: none;
  -ms-overflow-style: none;
  border-radius: var(--global-border-radius);
  /* No transition: nothing on this container animates on state (the scroll
     button has its own); the old implicit-all animated every inherited change. */
  --drag-list-item-width: 11.5rem;

  &::-webkit-scrollbar {
    display: none;
  }
  &:hover ${DragListScrollBtn}[data-visible='true'] {
    opacity: 1;
  }
`;

const DragListTitle = styled.h2`
  display: flex;
  gap: 0.5rem;
  align-items: center;
  margin: 0;
  padding-bottom: 0.9rem;
  font-size: clamp(1.3rem, 2vw, 1.65rem);
  font-weight: 700;
  letter-spacing: -0.035em;
  border-bottom: 1px solid var(--line-soft);
  /* breakpoint font-size changes snap on purpose — animating layout on resize
     reads as lag, and the old implicit-all also caught every color change */

  @media (max-width: 600px) {
    font-size: 1.3rem;
  }
`;

const DragListRelative = styled.div`
  position: relative;
`;

const DragListWrapper = styled.ul`
  position: relative;
  display: flex;
  flex-direction: row;
  gap: 0.75rem;
  padding: 1rem 0 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  -ms-overflow-style: none;
  border-radius: var(--global-border-radius);
  list-style: none;

  &::-webkit-scrollbar {
    display: none;
  }
`;

const DragListItem = styled.li`
  width: var(--drag-list-item-width);
  min-width: var(--drag-list-item-width);
  /* breakpoint width changes snap on purpose — see DragListTitle */

  @media (max-width: 1000px) {
    width: calc(var(--drag-list-item-width) - 1rem);
    min-width: calc(var(--drag-list-item-width) - 1rem);
  }
  @media (max-width: 600px) {
    width: calc(var(--drag-list-item-width) - 2.5rem);
    min-width: calc(var(--drag-list-item-width) - 2.5rem);
  }
`;

// / (+ [data-visible=true] → opacity 1)
const DragListFade = styled.div<{ $side: 'left' | 'right'; $visible?: boolean }>`
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: var(--z-index-above);
  width: 2rem;
  pointer-events: none;
  opacity: ${({ $visible }) => ($visible ? 1 : 0)};
  transition: opacity 0.4s ease-in-out;
  ${({ $side }) =>
    $side === 'left'
      ? 'left: 0; background: linear-gradient(to right, var(--global-primary-bg) 10%, transparent 100%);'
      : 'right: 0; background: linear-gradient(to left, var(--global-primary-bg) 10%, transparent 100%);'}
`;

const DragNudge = styled.span<{ $left?: boolean }>`
  position: relative;
  ${({ $left }) => ($left ? 'right: 0.065rem;' : 'left: 0.065rem;')}
`;

// episodes filter magnifier wrapper
const EpFilterIcon = styled.span`
  display: flex;
  font-size: 0.8rem;
  color: var(--global-text);
  opacity: 0.5;
  transition: opacity 0.2s;

  @media (max-width: 500px) {
    display: none;
  }
`;

// Characters — a clean auto-fill grid (min 19rem) with hairline cards.
const CharGrid = styled.div`
  position: relative;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(19rem, 100%), 1fr));
  gap: 0.8rem;
  align-content: start;
  max-height: 53rem;
  padding: 0.15rem 0.15rem 0.15rem 0;
  overflow-y: auto;
  scrollbar-width: thin;

  @media (min-width: 951px) {
    flex: 1;
    min-height: 0;
    max-height: 53rem;
  }
  @media (max-width: 950px) {
    flex: 1;
    min-height: 0;
    max-height: none;
  }
`;

const CharCardWrap = styled.div`
  height: 5.35rem;
`;

const CharCard = styled.div`
  z-index: var(--z-index-base);
  display: flex;
  gap: 0.9rem;
  align-items: center;
  height: 100%;
  overflow: hidden;
  color: var(--global-text);
  text-decoration: none;
  background-color: var(--surface-1);
  border: 1px solid var(--line-soft);
  border-radius: 0.9rem;
  transition:
    background-color 180ms ease,
    border-color 180ms ease;

  @media (hover: hover) and (pointer: fine) {
    &:hover {
      background-color: var(--surface-2);
      border-color: var(--line-strong);
    }
  }
  &:focus-within {
    border-color: var(--primary-accent);
  }
`;

const CharImage = styled.img`
  width: 4.2rem;
  height: 5.35rem;
  object-fit: cover;
  background-color: var(--global-div);
  border-radius: 0.85rem 0 0 0.85rem;
`;

const CharDetails = styled.div<{ $right?: boolean }>`
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.3rem;
  min-width: 0;
  font-size: 0.82rem;

  b {
    font-size: 0.95rem;
    line-height: 1.25;
  }
  a {
    color: var(--global-text);
    text-decoration: none;

    &:hover {
      color: var(--primary-accent);
    }
    &:focus-visible {
      outline: 2px solid var(--primary-accent);
      outline-offset: 2px;
      border-radius: 0.2rem;
    }
  }

  ${({ $right }) =>
    $right
      ? 'align-items: flex-end; text-align: right;'
      : ''}
`;

const CharMuted = styled.span`
  color: var(--global-text-muted);
`;

const CharActorLink = styled.a`
  height: 100%;
  padding: 0;
  margin: 0;
`;

// Artwork grid — CSS-column masonry standing in for react-masonry-css
// (no new deps). Columns step down to 3 then 2 (no 1-column step); the
// container adapts with max-height 53rem, padding .5rem and overflow-y auto.
const ArtGrid = styled.div`
  position: relative;
  column-count: 3;
  column-gap: 1rem;
  max-height: 53rem;
  padding: 0.5rem;
  overflow-y: auto;

  @media (max-width: 1100px) {
    column-count: 2;
    padding: 0.5rem;
  }
  @media (min-width: 951px) {
    flex: 1;
    min-height: 0;
    max-height: none;
  }
  @media (max-width: 950px) {
    flex: 1;
    min-height: 0;
    max-height: none;
  }
`;

// Column child; break-inside and margin-bottom stand in for the original's
// `masonryGridColumn > div { margin-bottom: 1rem }`.
const ArtImage = styled.img`
  display: block;
  width: 100%;
  height: auto;
  margin-bottom: 1rem;
  break-inside: avoid;
  -webkit-column-break-inside: avoid;
  cursor: pointer;
  border-radius: var(--global-border-radius);
  box-shadow: 8px 8px 8px rgb(0 0 0 / 20%);
  transition: opacity 0.3s ease-in-out;

  &:hover {
    filter: brightness(0.75);
  }
`;

// The lightbox mounts already visible: its .4s opacity/visibility transition
// only plays on property changes, and none occur at mount. The same
// declarations are rendered here.
const Lightbox = styled.div`
  position: fixed;
  top: 0;
  left: 0;
  z-index: var(--z-index-modal);
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  pointer-events: auto;
  visibility: visible;
  background-color: #0000007f;
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  opacity: 1;
  transition:
    opacity 0.4s ease-in-out,
    visibility 0.4s ease-in-out;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;

  &::-webkit-scrollbar {
    display: none;
  }
`;

const LightboxContent = styled.div`
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
`;

// animPopIn class; the original's --animation-easing maps to our
// --animation-timing.
const LightboxImg = styled.img.attrs({ className: 'animPopIn' })`
  max-width: 60%;
  border-radius: var(--global-border-radius);
  --animation-duration: 0.4s;
  --animation-timing: ease-in-out;

  @media (max-width: 500px) {
    max-width: 90%;
  }
`;

const LightboxNav = styled.div.attrs({ className: 'animFadeIn' })`
  position: absolute;
  bottom: 1rem;
  z-index: var(--z-index-above);
  display: flex;
  gap: 2rem;
  justify-content: center;
  width: 100%;
  --animation-duration: 0.2s;
  --animation-timing: ease-in-out;

  @media (max-width: 500px) {
    bottom: 20%;
  }
`;

const LightboxBtn = styled.button`
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 2rem;
  font-size: 3rem;
  color: var(--global-text);
  cursor: pointer;
  background-color: var(--global-primary-bg-tr);
  border: 2px solid var(--global-border-color);
  border-radius: var(--global-border-radius);

  &:hover {
    background-color: var(--global-primary-bg);
  }
  &:active {
    transform: scale(0.975);
  }
`;

// Episodes toolbar — family (no radius/align on the bar
// ≤500 container/buttonBase get padding.5rem from the app's media rule).
// flex-wrap lets the range pager + filter + 2 icon buttons reflow onto two rows
// on narrow phones instead of squeezing the filter to nothing.
const EpToolbar = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: center;
  padding: 0.7rem 0.85rem;
  background-color: transparent;
  border-bottom: 1px solid var(--line-soft);

  @media (max-width: 500px) {
    padding: 0.6rem;
  }
`;

// Magnifier styling lives in EpFilterIcon, scoped to its own wrapper.
const EpFilter = styled.div`
  display: flex;
  flex: 1;
  gap: 0.25rem;
  align-items: center;
  min-height: 2.75rem;
  padding: 0.5rem 0.8rem;
  background-color: var(--surface-2);
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-pill);
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;

  &:hover,
  &:active,
  &:focus-within {
    background-color: var(--global-button-hover-bg);
    border-color: var(--line-strong);
  }
`;

// (incl. ≤500 gray placeholder)
const EpFilterInput = styled.input`
  width: 100%;
  color: var(--global-text);
  background-color: transparent;
  border: none;
  outline: none;

  &::placeholder {
    color: var(--global-text-muted);
  }
  @media (max-width: 500px) {
    &::placeholder {
      color: gray;
    }
  }
`;

const EpToolBtn = styled.button`
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 2.75rem;
  height: 2.75rem;
  color: var(--global-text);
  cursor: pointer;
  background-color: var(--surface-2);
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-pill);
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;

  &:hover {
    color: var(--global-text);
    background-color: var(--global-button-hover-bg);
    border-color: var(--line-strong);
  }
  &:active {
    transform: scale(0.94);
  }
  &:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 2px;
  }
  @media (max-width: 500px) {
    padding: 0;
  }
`;

// Component

// NSFW gate card (copy and chrome on our CSS vars).
const NsfwCard = styled.div`
  max-width: 400px;
  margin: 0 auto;
  padding: 40px;
  text-align: center;
  background: var(--global-div);
  border: 1px solid var(--global-border-color);
  border-radius: 16px;

  @media (max-width: 480px) {
    padding: 28px 20px;
    border-radius: 12px;
    margin: 0 12px;
  }
`;

const NsfwTitle = styled.p`
  margin: 0 0 8px;
  font-size: 18px;
  font-weight: 700;
  color: var(--global-text);
`;

const NsfwText = styled.p`
  margin: 0 0 24px;
  font-size: 14px;
  color: var(--global-text-muted);
`;

const NsfwActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  justify-content: center;
`;

const NsfwBtn = styled(Link)`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 10px 24px;
  background: var(--primary-accent);
  color: var(--global-primary-bg);
  border: none;
  border-radius: 10px;
  font-size: 14px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
`;

const NsfwOutline = styled(Link)`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 10px 24px;
  background: transparent;
  color: var(--global-text-muted);
  border: 1px solid var(--global-border-color);
  border-radius: 10px;
  font-size: 14px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
`;

// Own 1-10 rating badge on an episode row; shown when the user has rated
// the episode.
const RatingBadge = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 6px;
  border-radius: 5px;
  background: rgba(251, 191, 36, 0.15);
  color: #fbbf24;
  font-size: 10px;
  font-weight: 700;
  white-space: nowrap;
`;

const Info: React.FC = () => {
  const { animeId } = useParams<{ animeId?: string }>();
  // Bookmark store (module singleton; supabase session bridge, no
  // auth-hook import). Declared with the other hooks, above every early
  // return, so the hook order stays stable.
  const { bookmarks, userId, isBookmarked, toggleBookmark, setListStatus } =
    useBookmarks();
  const navigate = useNavigate();
  // NSFW preference and episode ratings; both hooks sit above every early
  // return.
  const { nsfwEnabled } = useNsfw();
  const [episodeRatings, setEpisodeRatings] = useState<Record<number, number>>(
    {},
  );
  const [showAllTags, setShowAllTags] = useState(false);
  const titleLogo = useTitleLogo(animeId || '');
  const [titleLogoFailed, setTitleLogoFailed] = useState(false);
  // Whole-anime sub/dub counts power the CC + mic marks on every episode
  // row. The hook reads the local store; the effect warms it once per title
  // through the backend's fast /track endpoint.
  const trackCounts = useTrackCounts(animeId || '');
  useEffect(() => {
    if (!animeId) return;
    void ensureTrackCounts(animeId, ANIRAKU_API_BASE);
  }, [animeId]);
  useEffect(() => {
    setTitleLogoFailed(false);
  }, [titleLogo, animeId]);
  // AniList-style "Add to List" split-button dropdown (Info poster column
  // only). Above every early return with the other hooks. Closes on outside
  // click and on Escape (shared overlay stack, so a drawer stacked above
  // still wins) — registered only while the menu is open.
  const [listMenuOpen, setListMenuOpen] = useState(false);
  const listMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!listMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        listMenuRef.current &&
        !listMenuRef.current.contains(event.target as Node)
      ) {
        setListMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    const unregister = registerOverlayHandler(() => setListMenuOpen(false));
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      unregister();
    };
  }, [listMenuOpen]);
  // Flip the dropdown upward when there isn't enough room below the split
  // button (poster column is short; a downward menu would overflow the
  // viewport / bleed over the hero). Measured once per open via layout effect
  // so it lands in the right spot on the first paint.
  const [listMenuUp, setListMenuUp] = useState(false);
  const listMenuPanelRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!listMenuOpen) return;
    const anchor = listMenuRef.current;
    const panel = listMenuPanelRef.current;
    if (!anchor || !panel) return;
    const anchorRect = anchor.getBoundingClientRect();
    const panelHeight = panel.offsetHeight;
    const spaceBelow = window.innerHeight - anchorRect.bottom;
    const spaceAbove = anchorRect.top;
    setListMenuUp(
      spaceBelow < panelHeight + 8 && spaceAbove > spaceBelow,
    );
  }, [listMenuOpen]);
  // Bookmarking requires an account: guests are bounced to /login instead of
  // writing a local-only row (library is a synced, per-user concept now).
  const requireLogin = (): boolean => {
    if (userId) return true;
    showToast('Log in to add anime to your library', { type: 'warning' });
    navigate('/login');
    return false;
  };
  const [animeInfo, setAnimeInfo] = useState<Anime | null>(null);
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [episodesLoading, setEpisodesLoading] = useState(true);
  // Last watched episode/position for this title (local + merged server
  // history). Drives the Continue Watching CTA.
  const { entries: watchHistoryEntries } = useWatchHistory();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Characters/voice actors arrive in the supplementary query after the
  // core detail paints. Keep the tab in a waiting state until that request
  // settles instead of flashing "Characters not found".
  const [supplementaryLoading, setSupplementaryLoading] = useState(true);
  const [descExpanded, setDescExpanded] = useState(false);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  // Hero details card (≤950, full-width under the poster/title row):
  // collapsed by default; open state expands to natural height.
  const [heroDetailsOpen, setHeroDetailsOpen] = useState(false);
  const heroPanelRef = useRef<HTMLDivElement>(null);
  const mainColRef = useRef<HTMLDivElement>(null);
  const dataWrapperRef = useRef<HTMLDivElement>(null);
  const trailerBoxRef = useRef<HTMLDivElement>(null);
  const trailerFrameRef = useRef<HTMLIFrameElement>(null);
  // Scroll-visibility for the fade edges: [startFade, endFade] per scroller.
  const [charVis, setCharVis] = useState<[boolean, boolean]>([false, false]);
  const [artVis, setArtVis] = useState<[boolean, boolean]>([false, false]);
  const [relatedVis, setRelatedVis] = useState<[boolean, boolean]>([
    false,
    false,
  ]);
  const [recsVis, setRecsVis] = useState<[boolean, boolean]>([false, false]);
  const charGridRef = useRef<HTMLDivElement>(null);
  const artGridRef = useRef<HTMLDivElement>(null);
  const relatedScrollRef = useRef<HTMLUListElement>(null);
  const recsScrollRef = useRef<HTMLUListElement>(null);

  // Tab state — effective localStorage record `aniraku:navigation`
  // No query-param read: the stored section (or Overview) is the entry tab.
  const [activeSection, setActiveSection] = useState<InfoTab>('Overview');
  // Stored `listLayout-[{animeId}]`; null → EpisodeList's default heuristic,
  // resolved in the render body once `episodes` has loaded.
  const [storedEpisodeMode, setStoredEpisodeMode] = useState<EpisodeMode | null>(
    () => readListLayout(animeId),
  );
  const [episodeSearch, setEpisodeSearch] = useState('');
  const [artFilter, setArtFilter] = useState('all');
  const [artIndex, setArtIndex] = useState<number | null>(null);
  const [characterLanguage, setCharacterLanguage] = useState('Japanese');
  // Episodes toolbar — spoiler toggle persists in the `aniraku:settings`
  // record (our useSettings subset has no hideSpoiler), default false.
  const [hideSpoiler, setHideSpoiler] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem('aniraku:settings');
      const record = raw ? JSON.parse(raw) : null;
      return !!record?.settings?.hideSpoiler;
    } catch {
      return false;
    }
  });
  // Interval state — [start, end] bounds of the 100-page slice.
  const [episodeInterval, setEpisodeInterval] = useState<[number, number]>([
    0,
    99,
  ]);

  // Spoiler toggle: flips `settings.hideSpoiler` in the unified
  // `aniraku:settings` record with a merge-write preserving theme and
  // schemaVersion (our useSettings subset doesn't expose hideSpoiler —
  // pattern copied from SettingsProvider's record writer).
  const toggleSpoilers = () => {
    const next = !hideSpoiler;
    setHideSpoiler(next);
    try {
      const raw = localStorage.getItem('aniraku:settings');
      const record: Record<string, unknown> = raw ? JSON.parse(raw) : {};
      const base =
        record && typeof record === 'object' ? (record as Record<string, unknown>) : {};
      const settings =
        base.settings && typeof base.settings === 'object'
          ? { ...(base.settings as Record<string, unknown>) }
          : {};
      localStorage.setItem(
        'aniraku:settings',
        JSON.stringify({
          ...base,
          settings: { ...settings, hideSpoiler: next },
          // seed only when missing — SettingsProvider stamps SCHEMA_VERSION 3
          schemaVersion:
            typeof base.schemaVersion === 'number' ? base.schemaVersion : 3,
        }),
      );
    } catch {
      // storage unavailable — in-session toggle still applies
    }
  };

  // Mount: read the stored section, validate it against the tab
  // set (readInfoSection falls back to Overview) and write the resolution
  // back so stale/legacy values normalise into the record map.
  useEffect(() => {
    if (!animeId) return;
    const stored = readInfoSection(animeId);
    setActiveSection(stored);
    writeInfoSection(animeId, stored);
    setDetailsExpanded(false);
    setHeroDetailsOpen(false);
    setStoredEpisodeMode(readListLayout(animeId));
    setEpisodeSearch('');
    setArtFilter('all');
    setArtIndex(null);
    setCharacterLanguage('Japanese');
  }, [animeId]);

  // Load media + episodes + supplementary AniList fields together.
  useEffect(() => {
    let mounted = true;
    const load = async () => {
      if (!animeId) return;
      setLoading(true);
      setError(null);
      setSupplementaryLoading(true);
      setDescExpanded(false);
      try {
        // Paint from the core detail alone. The backend's episode scrape can
        // take many seconds and only the Episodes tab needs it, so it fills
        // in asynchronously instead of gating the whole page.
        setEpisodesLoading(true);
        const info = await fetchAnimeData(animeId);
        if (mounted) {
          setAnimeInfo(info);
          setLoading(false);
        }
        void fetchAnimeEpisodes(animeId)
          .then((eps) => {
            if (mounted) setEpisodes(Array.isArray(eps) ? eps : []);
          })
          .catch(() => {})
          .finally(() => {
            if (mounted) setEpisodesLoading(false);
          });
        void fetchAnimeExtras(animeId)
          .then((extras) => {
            if (!mounted) return;
            setAnimeInfo((prev) => (prev ? { ...prev, ...extras } : prev));
          })
          .catch(() => {});
        void fetchSupplementary(animeId)
          .then((supp) => {
            if (!mounted || !supp) return;
            setAnimeInfo((prev) => (prev ? { ...prev, ...supp } : prev));
          })
          .catch(() => {})
          .finally(() => {
            if (mounted) setSupplementaryLoading(false);
          });
      } catch (e) {
        console.error('Failed to load anime info:', e);
        if (mounted) {
          setError('Something went wrong');
          // Failure toast; the inline error message still renders below.
          showToast('Failed to load anime info', {
            description: 'Please try again later.',
            type: 'error',
          });
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };
    load();
    return () => {
      mounted = false;
    };
  }, [animeId]);

  // Own episode ratings: signed-in →
  // backend (`GET /api/v1/anime/{id}/ratings`); guest → LS
  // `aniraku-episode-ratings-{animeId}`.
  useEffect(() => {
    if (!animeId) return;
    let cancelled = false;
    setEpisodeRatings({});
    getSessionUserId()
      .then((userId) => {
        if (cancelled) return;
        if (userId) {
          fetchEpisodeRatings(animeId).then((ratings) => {
            if (!cancelled && ratings) setEpisodeRatings(ratings);
          });
        } else {
          try {
            const stored = JSON.parse(
              localStorage.getItem(`${EPISODE_RATINGS_LS_KEY}-${animeId}`) ||
                '{}',
            );
            if (!cancelled) setEpisodeRatings(stored || {});
          } catch {
            if (!cancelled) setEpisodeRatings({});
          }
        }
      })
      .catch(() => {
        // offline / unconfigured — no ratings to show
      });
    return () => {
      cancelled = true;
    };
  }, [animeId]);

  // Runtime SEO through the shared useSeo helper: per-title
  // og/twitter/image/video.tv_show behavior, canonical on the canonical
  // domain, per-page keywords, and JSON-LD (TVSeries|Movie + breadcrumb)
  // with helper-managed cleanup. Anime-shape notes: format lives in `type`,
  // episode count in `totalEpisodes` (`.episodes` is the episode list).
  const seoTitle = animeInfo ? displayTitle(animeInfo) : '';
  const seoFormat = animeInfo ? animeInfo.type || 'TV' : 'TV';
  const seoGenres = (animeInfo?.genres || []).join(', ');
  const seoImage = animeInfo
    ? `https://img.anili.st/media/${animeInfo.id}`
    : undefined;
  // Canonical must equal the sitemap URL form (useApi animeSlug —
  // english||romaji, [^a-z0-9]+→'-'). The old no-slug /info/{id} form is
  // what GSC flagged as "Alternate page with proper canonical tag";
  // The canonical tag always uses this slug form; legacy wrong-slug URLs
  // resolve through the SPA route and receive the canonical signal here.
  const seoPath =
    animeId && animeInfo ? infoPath(animeId, animeInfo.title) : undefined;
  const seoPlot = animeInfo
    ? metaDescription(animeInfo.description || '')
    : undefined;
  const seoFullPlot = animeInfo
    ? fullPlotText(animeInfo.description || '')
    : undefined;
  const seoAltName = animeInfo
    ? [animeInfo.title?.native, animeInfo.title?.romaji].find(
        (candidate) => candidate && candidate !== seoTitle,
      )
    : undefined;
  const seoStudio = animeInfo?.studios?.[0] || undefined;
  const seoDate = (d?: { year?: number; month?: number; day?: number }) =>
    d?.year && d.month && d.day
      ? `${d.year}-${String(d.month).padStart(2, '0')}-${String(
          d.day,
        ).padStart(2, '0')}`
      : '';
  useSeo({
    title: animeInfo
      ? `${seoTitle} — Watch ${seoFormat} Online Free | Aniraku`
      : 'Anime — Aniraku',
    description: animeInfo
      ? `Watch ${seoTitle} online for free on Aniraku. ${seoFormat}${
          animeInfo.totalEpisodes
            ? ` · ${animeInfo.totalEpisodes} episodes`
            : ''
        }${seoGenres ? ` · ${seoGenres}` : ''}. Stream in HD with subtitles and dub.`
      : undefined,
    ogDescription: seoPlot,
    canonicalPath: seoPath,
    // Soft-404 backstop + noindex while the mature-content gate is showing.
    noindex: !!error || (!!animeInfo && isNsfw(animeInfo) && !nsfwEnabled),
    image: seoImage,
    ogType: seoFormat === 'MOVIE' ? 'video.movie' : 'video.tv_show',
    jsonLd:
      animeInfo && seoPath
        ? [
            {
              '@context': 'https://schema.org',
              '@type': seoFormat === 'MOVIE' ? 'Movie' : 'TVSeries',
              name: seoTitle,
              ...(seoAltName ? { alternateName: seoAltName } : {}),
              url: `${SITE_URL}${seoPath}`,
              description:
                seoFullPlot ||
                seoPlot ||
                `Watch ${seoTitle} online for free on Aniraku.`,
              image: animeInfo.image || seoImage,
              isAccessibleForFree: true,
              ...(seoStudio
                ? {
                    productionCompany: {
                      '@type': 'Organization',
                      name: seoStudio,
                    },
                  }
                : {}),
              sameAs: `https://anilist.co/anime/${animeInfo.id}`,
              genre: animeInfo.genres || [],
              ...(seoDate(animeInfo.startDate)
                ? { startDate: seoDate(animeInfo.startDate) }
                : {}),
              ...(seoDate(animeInfo.endDate)
                ? { endDate: seoDate(animeInfo.endDate) }
                : {}),
              ...(animeInfo.totalEpisodes && seoFormat !== 'MOVIE'
                ? { numberOfEpisodes: animeInfo.totalEpisodes }
                : {}),
              inLanguage: 'ja',
              provider: {
                '@type': 'Organization',
                name: 'Aniraku',
                url: SITE_URL,
              },
              isPartOf: {
                '@type': 'WebSite',
                name: 'Aniraku',
                url: SITE_URL,
              },
            },
            {
              '@context': 'https://schema.org',
              '@type': 'BreadcrumbList',
              itemListElement: [
                {
                  '@type': 'ListItem',
                  position: 1,
                  name: 'Home',
                  item: `${SITE_URL}/`,
                },
                {
                  '@type': 'ListItem',
                  position: 2,
                  name: seoTitle,
                  item: `${SITE_URL}${seoPath}`,
                },
              ],
            },
          ]
        : undefined,
  });

  // Watched episodes (localStorage `watched-episodes-{animeId}`), read once.
  const watchedSet = useMemo<Set<string>>(() => {
    try {
      const raw = animeId
        ? localStorage.getItem(`watched-episodes-${animeId}`)
        : null;
      const arr = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(arr)) return new Set<string>();
      return new Set<string>(
        arr
          .map((e: { id?: string }) => e?.id)
          .filter((v): v is string => typeof v === 'string'),
      );
    } catch {
      return new Set<string>();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animeId, episodes]);

  // Fade-edge initial state + window-resize updates for all four scrollers
  // (chars/art grids, related/recs drag lists). Each tuple is
  // [startVisible, endVisible] = [!atStart, !atEnd]; runs on [animeInfo] so
  // the DOM exists.
  useEffect(() => {
    const horizontal = (el: HTMLUListElement | null) =>
      el
        ? ([
            el.scrollLeft > 0,
            el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
          ] as [boolean, boolean])
        : null;
    const vertical = (el: HTMLDivElement | null) =>
      el
        ? ([
            el.scrollTop > 0,
            el.scrollTop + el.clientHeight < el.scrollHeight - 1,
          ] as [boolean, boolean])
        : null;
    const sync = () => {
      const c = vertical(charGridRef.current);
      if (c) setCharVis(c);
      const a = vertical(artGridRef.current);
      if (a) setArtVis(a);
      const r = horizontal(relatedScrollRef.current);
      if (r) setRelatedVis(r);
      const s = horizontal(recsScrollRef.current);
      if (s) setRecsVis(s);
    };
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, [animeInfo]);


  // Continue Watching: last local/server history row for this title.
  // ≥90% counts as completed → point at the next episode; otherwise resume
  // the same episode (Watch seeks to the stored position).
  const continueInfo = useMemo(() => {
    if (!animeInfo) return null;
    const entry = watchHistoryEntries.find(
      (row) => String(row.animeId) === String(animeId),
    );
    if (!entry) return null;
    const watched = Math.max(1, Math.floor(Number(entry.episode?.number) || 1));
    const total = Number(animeInfo.totalEpisodes) || episodes.length || 0;
    const percent = Math.max(
      0,
      Math.min(100, Math.round(Number(entry.playback.percentage) || 0)),
    );
    const completed = percent >= 90;
    const hasNext = total <= 0 || watched < total;
    // A finished series is no longer "continue watching"; let Watch Now
    // own the rewatch path.
    if (completed && !hasNext) return null;
    const target = completed ? watched + 1 : watched;
    return {
      target,
      percent,
      completed,
      kicker: completed ? 'Up next' : 'Continue watching',
      label: `Episode ${target}`,
      path: watchPathFor(animeInfo, target),
    };
  }, [animeInfo, animeId, episodes.length, watchHistoryEntries]);

  if (loading) {
    return (
      <InfoContainer>
        <InfoSkeleton />
        <StyledCardGrid>
          {Array.from({ length: 8 }).map((_, i) => (
            <SkeletonCard key={i} />
          ))}
        </StyledCardGrid>
      </InfoContainer>
    );
  }

  if (error || !animeInfo) {
    return (
      <InfoContainer>
        <ErrorBox>{error ?? 'Something went wrong'}</ErrorBox>
      </InfoContainer>
    );
  }

  // NSFW gate: a Hentai-genre title stays
  // behind the settings gate while the preference is OFF (default).
  if (isNsfw(animeInfo) && !nsfwEnabled) {
    return (
      <InfoContainer>
        <NsfwCard>
          <div style={{ fontSize: 48, marginBottom: 16 }}>18+</div>
          <NsfwTitle>Mature Content</NsfwTitle>
          <NsfwText>
            This title contains adult content. Enable NSFW content in your
            settings to view it.
          </NsfwText>
          <NsfwActions>
            <NsfwBtn to='/profile/settings'>Open Settings</NsfwBtn>
            <NsfwOutline to='/'>Go Back</NsfwOutline>
          </NsfwActions>
        </NsfwCard>
      </InfoContainer>
    );
  }

  const title = displayTitle(animeInfo);
  const fullDesc = sanitizeText(animeInfo.description || '');
  // Bookmark state for the sidebar toggle (id = AniList id, else MAL).
  const bookmarkId = Number(animeInfo.id || animeInfo.malId);
  const hasBookmarkId = Number.isFinite(bookmarkId) && bookmarkId > 0;
  const bookmarked = hasBookmarkId && isBookmarked(bookmarkId);
  // Current list status on the bookmark row (null = pre-status/legacy row);
  // drives the split button's check marks.
  const currentListStatus: ListStatus | null = hasBookmarkId
    ? (bookmarks.find((row) => row.id === bookmarkId)?.status ?? null)
    : null;
  const accentColor = animeInfo.color || 'grey';
  const score = animeInfo.rating ? Math.round(animeInfo.rating * 10) : 0;
  const statusParam = STATUS_PARAMS[animeInfo.status];
  const genres = animeInfo.genres || [];
  const tags = animeInfo.tags || [];
  const visibleTags = showAllTags ? tags : tags.slice(0, 12);
  const characters = animeInfo.characters || [];
  const source = animeInfo.source || '';
  const searchTrailerUrl = trailerSearchUrl(animeInfo);
  const trailerId =
    animeInfo.trailer?.id &&
    (!animeInfo.trailer.site || animeInfo.trailer.site === 'youtube')
      ? animeInfo.trailer.id
      : '';
  // Banner: raw bannerImage when supplementary loaded; else detect from
  // cover (bannerImage||poster) differing from the poster (image).
  const bannerImage =
    animeInfo.bannerImage ??
    (animeInfo.cover && animeInfo.cover !== animeInfo.image
      ? animeInfo.cover
      : '');
  const hasBanner = !!bannerImage;
  // WATCH NOW / Watch free use watchPathFor with no episode param.
  const watchPath = watchPathFor(animeInfo);

  // Seasons strip: PREQUEL/SEQUEL anime relations only, prequels first.
  // Drives the details compaction (cut at End Date when seasons exist, at
  // Episodes otherwise) and the SEASONS strip itself.
  const seasonList = (animeInfo.relations || [])
    .filter(
      (rel) =>
        ['PREQUEL', 'SEQUEL'].includes(
          (rel.relationType || '').toUpperCase(),
        ) && !['manga', 'novel'].includes((rel.type || '').toLowerCase()),
    )
    .sort(
      (a, b) =>
        (a.relationType === 'PREQUEL' ? 0 : 1) -
        (b.relationType === 'PREQUEL' ? 0 : 1),
    );
  const hasSeasons = seasonList.length > 0;
  // Relations exclude source links and manga/novel nodes.
  const relatedList = (animeInfo.relations || []).filter(
    (rel) =>
      (rel.relationType || '').toLowerCase() !== 'source' &&
      !['manga', 'novel'].includes((rel.type || '').toLowerCase()),
  );
  // Recommendations exclude manga/novel nodes. They also run through
  // filterAdult, so Hentai-genre entries drop while NSFW is off.
  const recsList = filterAdult(
    (animeInfo.recommendations || []).filter(
      (rec) => !['manga', 'novel'].includes((rec.type || '').toLowerCase()),
    ),
    nsfwEnabled,
  );

  // Sidebar detail rows.
  const officialSite = (animeInfo.externalLinks || []).find(
    (link) => link?.site === 'Official Site' && link?.url,
  );
  const startText = formatDateValue(animeInfo.startDate);
  const endText = formatDateValue(animeInfo.endDate);
  // The start row is labelled "Release Date" when both dates are identical.
  const sameDate =
    !!animeInfo.startDate?.year &&
    !!animeInfo.endDate?.year &&
    animeInfo.startDate.month === animeInfo.endDate.month &&
    animeInfo.startDate.day === animeInfo.endDate.day &&
    animeInfo.startDate.year === animeInfo.endDate.year;
  const lastUpdate = formatLastUpdate(animeInfo.updatedAt);
  const studioNames = (animeInfo.studios || []).join(', ') || 'Unknown';
  const variantRows = titleVariantRows(animeInfo.title, readLangTitle());

  // Stat chips render into both breakpoint title blocks: the mobile one sits
  // beside the poster (no season chip) and the desktop one includes the
  // season, each gated by its wrapper's display rule.
  const chipList = (showSeason: boolean) => (
    <ChipList>
      {!!score && (
        <StatChip
          $score
          to={`/search?averageScoreMax=${encodeURIComponent(
            String(score),
          )}&sort=POPULARITY_DESC&type=ANIME`}
          style={genreTagVars(accentColor)}
          aria-label={`Rated ${score} out of 100`}
        >
          <FaStar aria-hidden='true' />
          {score}
        </StatChip>
      )}
      {!!animeInfo.startDate?.year && (
        <StatChip
          to={`/search?startDate_like=${encodeURIComponent(
            String(animeInfo.startDate.year),
          )}%25&sort=POPULARITY_DESC&type=ANIME`}
          style={genreTagVars(accentColor)}
        >
          {animeInfo.startDate.year}
        </StatChip>
      )}
      {animeInfo.type && (
        <StatChip
          to={`/search?format=${encodeURIComponent(
            animeInfo.type,
          )}&sort=POPULARITY_DESC&type=ANIME`}
          style={genreTagVars(accentColor)}
        >
          {animeInfo.type}
        </StatChip>
      )}
      {statusParam && (
        <StatChip
          to={`/search?status=${encodeURIComponent(
            statusParam,
          )}&sort=POPULARITY_DESC&type=ANIME`}
          style={genreTagVars(accentColor)}
        >
          {displayStatus(animeInfo.status)}
        </StatChip>
      )}
      {showSeason && !!animeInfo.season && (
        <StatChip
          to={`/search?season=${encodeURIComponent(
            animeInfo.season,
          )}&sort=POPULARITY_DESC&type=ANIME`}
          style={genreTagVars(accentColor)}
        >
          {capitalize(animeInfo.season)}
        </StatChip>
      )}
    </ChipList>
  );

  // Characters tab — languages gathered from `voiceActors[].language`.
  const languageSet = new Set<string>();
  characters.forEach((character) =>
    (character.voiceActors || []).forEach((actor) => {
      if (actor.language) languageSet.add(actor.language);
    }),
  );
  const characterLanguages = Array.from(languageSet);

  // Artwork tab — labels over whatever artwork rows we can source.
  const artworkItems = collectArtwork(animeInfo, bannerImage);
  const artworkTypes = Array.from(
    new Set(['all', ...artworkItems.map((item) => item.type)]),
  );
  const filteredArtwork =
    artFilter === 'all'
      ? artworkItems
      : artworkItems.filter((item) => item.type === artFilter);
  const lightboxItem =
    artIndex !== null ? filteredArtwork[artIndex] ?? null : null;

  // Episodes tab — stored preference wins, else the heuristic (episodes are
  // loaded by this point, so the loading arm can't trigger).
  const episodeMode: EpisodeMode =
    storedEpisodeMode ?? episodeHeuristic(episodes);
  const episodeQuery = episodeSearch.trim().toLowerCase();
  // 100-episode interval options for the toolbar range box.
  const intervalOptions = episodes.reduce<{ start: number; end: number }[]>(
    (acc, _, index) => {
      if (index % 100 === 0) {
        acc.push({
          start: index,
          end: Math.min(index + 99, episodes.length - 1),
        });
      }
      return acc;
    },
    [],
  );
  // Pager nav: step to the previous/next 100-episode chunk and jump the list
  // back to the top (the old <select> did the same on change).
  const stepEpisodeInterval = (delta: number) => {
    const current = intervalOptions.findIndex(
      (option) => option.start === episodeInterval[0],
    );
    const next = intervalOptions[current + delta];
    if (!next) return;
    setEpisodeInterval([next.start, next.end]);
    document
      .getElementById('episodes-list-container')
      ?.scrollTo({ top: 0, behavior: 'smooth' });
  };
  // A search shows every match; otherwise slice the selected
  // 100-page interval.
  const visibleEpisodes = episodeQuery
    ? episodes.filter(
        (ep) =>
          String(ep.number).includes(episodeQuery) ||
          (ep.title || '').toLowerCase().includes(episodeQuery),
      )
    : episodes.slice(episodeInterval[0], episodeInterval[1] + 1);
  // Whole-anime dub high-water mark from lib/audioTracks; null when the
  // backend has no track data (then no mic mark, never a guess).
  const dubCount: number | null =
    trackCounts && !trackCounts.missing ? trackCounts.dub : null;

  // Compact-details middle rows (Duration → End Date): rendered inline when
  // the anime has prequel/sequel (cut at End Date), otherwise parked inside
  // DetailsExtra behind the Show-more toggle (cut at Episodes). Single
  // definition — only one branch ever mounts. All desktop-only rows
  // ($hideOnMobile); mobile keeps its full hero-card copy.
  const midRows = (
    <>
      <div className='infoFactRow' key='duration'>
        Duration
        <span>
          {animeInfo.duration ? `${animeInfo.duration} min` : 'Unknown'}
        </span>
      </div>
      <div className='infoFactRow' key='season'>
        Season
        <span>
          {animeInfo.season && animeInfo.releaseDate ? (
            <Link
              to={`/search?season=${encodeURIComponent(
                animeInfo.season,
              )}&startDate_like=${animeInfo.releaseDate}%25`}
            >
              {`${capitalize(animeInfo.season)} ${animeInfo.releaseDate}`}
            </Link>
          ) : animeInfo.season ? (
            capitalize(animeInfo.season)
          ) : animeInfo.releaseDate ? (
            String(animeInfo.releaseDate)
          ) : (
            'Unknown'
          )}
        </span>
      </div>
      <div className='infoFactRow' key='rating'>
        Rating
        <span>{score ? `${score}/100` : 'Unknown'}</span>
      </div>
      <div className='infoFactRow' key='source'>
        Source
        <span>
          {source ? (
            <Link to={`/search?source=${encodeURIComponent(source)}`}>
              {capitalize(source)}
            </Link>
          ) : (
            'Unknown'
          )}
        </span>
      </div>
      <div className='infoFactRow' key='start-date'>
        {sameDate ? 'Release Date' : 'Start Date'}
        <span>
          {startText ? (
            animeInfo.startDate?.year ? (
              <Link to={startDateSearchPath(animeInfo.startDate.year)}>
                {startText}
              </Link>
            ) : (
              startText
            )
          ) : (
            'Unknown'
          )}
        </span>
      </div>
      {!sameDate && (
        <div className='infoFactRow' key='end-date'>
          End Date
          <span>
            {endText ? (
              animeInfo.endDate?.year ? (
                <Link to={startDateSearchPath(animeInfo.endDate.year)}>
                  {endText}
                </Link>
              ) : (
                endText
              )
            ) : (
              'Unknown'
            )}
          </span>
        </div>
      )}
    </>
  );

  return (
    <InfoContainer>
      {/* Cinematic stage: backdrop runs under the nav; poster/title/actions
          sit on the scrim's lower half. */}
      <HeroStage>
        <BannerImg
          src={hasBanner ? bannerImage : BANNER_PLACEHOLDER}
          alt={`${title} banner`}
          style={{
            filter: hasBanner ? 'grayscale(0%)' : 'grayscale(100%)',
            opacity: hasBanner ? 1 : 0.2,
          }}
        />
        <HeroScrim aria-hidden='true' />
        <HeroInner ref={heroPanelRef} className='infoHeroInner'>
          <HeroRow className='infoHeroRow'>
            <PosterCol className='infoPosterCol'>
              <CoverCard className='infoCoverCard'>
                <Poster
                  src={animeInfo.image || POSTER_PLACEHOLDER}
                  alt={`${title} cover art`}
                />
              </CoverCard>
              {(animeInfo.id || animeInfo.malId) && (
                <StatsRow className='infoStatsRow'>
                  {animeInfo.id && (
                    <StatsLink
                      href={`https://anilist.co/anime/${animeInfo.id}`}
                      target='_blank'
                      rel='noopener noreferrer'
                      title='AniList'
                    >
                      <SiAnilist size='1.2rem' />
                    </StatsLink>
                  )}
                  {animeInfo.malId && (
                    <StatsLink
                      href={`https://myanimelist.net/anime/${animeInfo.malId}`}
                      target='_blank'
                      rel='noopener noreferrer'
                      title='MyAnimeList'
                    >
                      <SiMyanimelist size='1.15rem' />
                    </StatsLink>
                  )}
                </StatsRow>
              )}
            </PosterCol>
            <HeroInfo className='infoHeroInfo'>
              {/* Single h1 for all viewports (sr-only). The visible
                  desktop/mobile title blocks below are divs — rendering
                  both as h1 duplicated the heading in the DOM. */}
              <h1 className='vh'>{title}</h1>
              {/* Desktop: the title + chips sit right of the poster, ON the
                  scrim (≥951). ≤950 the mobile title shows instead. */}
              <TitleBlock>
                {titleLogo && !titleLogoFailed ? (
                  <div className='infoTitleLogo'>
                    <img
                      src={titleLogo}
                      alt={title}
                      loading='eager'
                      fetchPriority='high'
                      decoding='async'
                      onError={() => setTitleLogoFailed(true)}
                    />
                  </div>
                ) : (
                  <Title as='div'>{title}</Title>
                )}
                {chipList(true)}
              </TitleBlock>
              {/* live `Ze` (infoMobileTitle): h1 + chips follow the poster;
                  the synopsis lives full-width below this row
                  (MobileSynopsis) instead of squeezed into this column */}
              <TitleBlock $mobile className='infoTitleBlockMobile'>
                {titleLogo && !titleLogoFailed ? (
                  <div className='infoTitleLogo infoTitleLogo--mobile'>
                    <img
                      src={titleLogo}
                      alt={title}
                      loading='eager'
                      fetchPriority='high'
                      decoding='async'
                      onError={() => setTitleLogoFailed(true)}
                    />
                  </div>
                ) : (
                  <Title $mobile as='div'>
                    {title}
                  </Title>
                )}
                {chipList(false)}
              </TitleBlock>
              {genres.length > 0 && (
                <GenreLine className='infoGenreLine' aria-label='Genres'>
                  {genres.map((genre, index) => (
                    <React.Fragment key={genre}>
                      {index > 0 && <span aria-hidden='true'>·</span>}
                      <Link to={`/search?genres=${plusEncode(genre)}`}>
                        {genre}
                      </Link>
                    </React.Fragment>
                  ))}
                </GenreLine>
              )}
              <PosterActions className='infoActions'>
                  {continueInfo ? (
                    <>
                      <ContinueWatching
                        to={continueInfo.path}
                        title={`${continueInfo.kicker} — Episode ${continueInfo.target}`}
                        aria-label={`${continueInfo.kicker}, ${title}, episode ${continueInfo.target}`}
                      >
                        <FaPlay />
                        <span className='continueText'>
                          <span className='continueKicker'>
                            {continueInfo.kicker}
                          </span>
                          <span className='continueLabel'>
                            {continueInfo.label}
                          </span>
                        </span>
                        {continueInfo.percent > 0 &&
                        continueInfo.percent < 100 ? (
                          <span className='continueProgress' aria-hidden='true'>
                            <span
                              style={{ width: `${continueInfo.percent}%` }}
                            />
                          </span>
                        ) : null}
                      </ContinueWatching>
                      <StartOverLink
                        to={watchPath}
                        title={`Watch ${title} from the start`}
                      >
                        <FaUndo aria-hidden='true' />
                        Start over
                      </StartOverLink>
                    </>
                  ) : (
                    <WatchNow to={watchPath} title={`Watch ${title} Now`}>
                      <FaPlay />
                      <WatchLabelWide>WATCH NOW</WatchLabelWide>
                      <WatchLabelNarrow>WATCH</WatchLabelNarrow>
                    </WatchNow>
                  )}
                  {hasBookmarkId && (
                    <ListSplit ref={listMenuRef}>
                      <ListMain
                        type='button'
                        $active={bookmarked}
                        aria-pressed={bookmarked}
                        aria-haspopup={bookmarked ? 'menu' : undefined}
                        aria-expanded={bookmarked ? listMenuOpen : undefined}
                        aria-label={
                          bookmarked
                            ? `Change list status for ${title}`
                            : `Add ${title} to list`
                        }
                        title={
                          bookmarked ? 'Change list status' : 'Add to List'
                        }
                        onClick={() => {
                          if (!requireLogin()) return;
                          if (bookmarked) {
                            setListMenuOpen((open) => !open);
                            return;
                          }
                          void toggleBookmark({
                            id: bookmarkId,
                            title,
                            image: animeInfo.image || '',
                          });
                        }}
                      >
                        {bookmarked ? (
                          <FaBookmark aria-hidden='true' />
                        ) : (
                          <FaRegBookmark aria-hidden='true' />
                        )}
                        <BookmarkLabelWide>
                          {bookmarked ? 'IN LIBRARY' : 'ADD TO LIST'}
                        </BookmarkLabelWide>
                        <BookmarkLabelNarrow>
                          {bookmarked ? 'LISTED' : 'ADD'}
                        </BookmarkLabelNarrow>
                      </ListMain>
                      <ListCaret
                        type='button'
                        aria-label={
                          bookmarked
                            ? 'Open list status menu'
                            : `Add ${title} with a status`
                        }
                        aria-haspopup='menu'
                        aria-expanded={listMenuOpen}
                        onClick={() => {
                          if (!requireLogin()) return;
                          setListMenuOpen((open) => !open);
                        }}
                      >
                        <FaChevronDown aria-hidden='true' />
                      </ListCaret>
                      {listMenuOpen && (
                        <ListMenu
                          ref={listMenuPanelRef}
                          $up={listMenuUp}
                          role='menu'
                          aria-label='List status'
                        >
                          {LIST_STATUSES.map((status) => (
                            <ListMenuItem
                              key={status}
                              type='button'
                              role='menuitemradio'
                              aria-checked={currentListStatus === status}
                              $current={currentListStatus === status}
                              onClick={() => {
                                void setListStatus(
                                  {
                                    id: bookmarkId,
                                    title,
                                    image: animeInfo.image || '',
                                  },
                                  status,
                                  animeInfo.totalEpisodes || null,
                                );
                                setListMenuOpen(false);
                              }}
                            >
                              <FaCheck aria-hidden='true' />
                              Set as {LIST_STATUS_LABELS[status]}
                            </ListMenuItem>
                          ))}
                          <ListMenuDivider />
                          <ListMenuLink
                            role='menuitem'
                            to='/profile?tab=bookmarks'
                            onClick={() => setListMenuOpen(false)}
                          >
                            <FaTh aria-hidden='true' />
                            Open List Editor
                          </ListMenuLink>
                          {bookmarked && (
                            <ListMenuItem
                              type='button'
                              role='menuitem'
                              $danger
                              onClick={() => {
                                void toggleBookmark({
                                  id: bookmarkId,
                                  title,
                                  image: animeInfo.image || '',
                                });
                                setListMenuOpen(false);
                              }}
                            >
                              <FaRegBookmark aria-hidden='true' />
                              Remove from Library
                            </ListMenuItem>
                          )}
                        </ListMenu>
                      )}
                    </ListSplit>
                  )}
                </PosterActions>
            </HeroInfo>
          </HeroRow>
            {/* Mobile synopsis — full-width, 4-line clamp collapsed, tap to
                expand to full text */}
            {fullDesc && (
              <MobileSynopsis>
                <MobileSynopsisText
                  $expanded={descExpanded}
                  role='button'
                  tabIndex={0}
                  aria-expanded={descExpanded}
                  aria-label={
                    descExpanded ? 'Collapse overview' : 'Expand overview'
                  }
                  onClick={() => setDescExpanded((v) => !v)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setDescExpanded((v) => !v);
                    }
                  }}
                >
                  {fullDesc}
                </MobileSynopsisText>
              </MobileSynopsis>
            )}
            {/* ONE details block ≤950 (double-details fix): full-width card
                under the poster/title row — roomier than the old narrow
                2nd-column card. Collapsed by default, natural height when
                open (page scrolls). Hidden ≥951 by its own styles;
                desktop keeps its details rows in the sidebar panel. */}
            <HeroDetailsCard>
                  <HeroDetailsToggle
                    className='infoHeroDetailsToggle'
                    type='button'
                    aria-expanded={heroDetailsOpen}
                    aria-label={heroDetailsOpen ? 'Hide details' : 'Show details'}
                    onClick={() => setHeroDetailsOpen((v) => !v)}
                  >
                    Details
                    <FaChevronDown />
                  </HeroDetailsToggle>
                  {heroDetailsOpen && (
                    <HeroDetailsList>
                      <HeroDetailRow>
                        <span>Format:</span>
                        {animeInfo.type ? (
                          <Link
                            to={`/search?format=${encodeURIComponent(
                              animeInfo.type,
                            )}&type=ANIME`}
                          >
                            {capitalize(animeInfo.type)}
                          </Link>
                        ) : (
                          'Unknown'
                        )}
                      </HeroDetailRow>
                      <HeroDetailRow>
                        <span>Status:</span>
                        {displayStatus(animeInfo.status)}
                      </HeroDetailRow>
                      <HeroDetailRow>
                        <span>Episodes:</span>
                        {animeInfo.totalEpisodes || episodes.length || 'Unknown'}
                      </HeroDetailRow>
                      <HeroDetailRow>
                        <span>Rating:</span>
                        {score ? `${score}/100` : 'Unknown'}
                      </HeroDetailRow>
                      <HeroDetailRow>
                        <span>Duration:</span>
                        {animeInfo.duration
                          ? `${animeInfo.duration} min`
                          : 'Unknown'}
                      </HeroDetailRow>
                      <HeroDetailRow>
                        <span>Season:</span>
                        {animeInfo.season && animeInfo.releaseDate ? (
                          <Link
                            to={`/search?season=${encodeURIComponent(
                              animeInfo.season,
                            )}&startDate_like=${animeInfo.releaseDate}%25`}
                          >
                            {`${capitalize(animeInfo.season)} ${animeInfo.releaseDate}`}
                          </Link>
                        ) : animeInfo.season ? (
                          capitalize(animeInfo.season)
                        ) : animeInfo.releaseDate ? (
                          String(animeInfo.releaseDate)
                        ) : (
                          'Unknown'
                        )}
                      </HeroDetailRow>
                      <HeroDetailRow>
                        <span>{sameDate ? 'Release Date:' : 'Start Date:'}</span>
                        {startText ? (
                          animeInfo.startDate?.year ? (
                            <Link
                              to={startDateSearchPath(animeInfo.startDate.year)}
                            >
                              {startText}
                            </Link>
                          ) : (
                            startText
                          )
                        ) : (
                          'Unknown'
                        )}
                      </HeroDetailRow>
                      {!sameDate && (
                        <HeroDetailRow>
                          <span>End Date:</span>
                          {endText ? (
                            animeInfo.endDate?.year ? (
                              <Link
                                to={startDateSearchPath(animeInfo.endDate.year)}
                              >
                                {endText}
                              </Link>
                            ) : (
                              endText
                            )
                          ) : (
                            'Unknown'
                          )}
                        </HeroDetailRow>
                      )}
                      <HeroDetailRow>
                        <span>Country:</span>
                        {animeInfo.countryOfOrigin ? (
                          <Link
                            to={`/search?countryOfOrigin=${encodeURIComponent(
                              animeInfo.countryOfOrigin,
                            )}`}
                          >
                            {countryName(animeInfo.countryOfOrigin)}
                          </Link>
                        ) : (
                          'Unknown'
                        )}
                      </HeroDetailRow>
                      <HeroDetailRow>
                        <span>Adult:</span>
                        {animeInfo.isAdult ? 'Yes' : 'No'}
                      </HeroDetailRow>
                      <HeroDetailRow>
                        <span>Studios:</span>
                        {studioNames}
                      </HeroDetailRow>
                      {variantRows.map((row) => (
                        <HeroDetailRow key={`hero-variant-${row.label}`}>
                          <span>{row.label}:</span>
                          {row.value}
                        </HeroDetailRow>
                      ))}
                      {lastUpdate && (
                        <HeroDetailRow>
                          <span>Last Update:</span>
                          {lastUpdate}
                        </HeroDetailRow>
                      )}
                      {officialSite && (
                        <HeroDetailRow>
                          <span>Official Site:</span>
                          <a
                            href={officialSite.url}
                            target='_blank'
                            rel='noopener noreferrer'
                          >
                            {officialSite.url
                              .replace(/^https?:\/\//, '')
                              .replace(/\/$/, '')}
                          </a>
                        </HeroDetailRow>
                      )}
                      <HeroDetailRow>
                        <span>Source:</span>
                        {source ? (
                          <Link
                            to={`/search?source=${encodeURIComponent(source)}`}
                          >
                            {capitalize(source)}
                          </Link>
                        ) : (
                          'Unknown'
                        )}
                      </HeroDetailRow>
                    </HeroDetailsList>
                  )}
                </HeroDetailsCard>
        </HeroInner>
      </HeroStage>

      <DataWrapper ref={dataWrapperRef}>
        {/* facts rail — secondary details, desktop only (phones keep the
            compact hero details accordion). */}
        <SideColumn>
          <FactRail className='infoFactRail'>
          <div className='infoFactStrip'>
            <div className='infoFactPanel'>
              {!!officialSite && (
                <div className='infoFactRow' key='official-site'>
                  Official Site
                  <span>
                    <strong>
                      <a
                        href={officialSite.url}
                        target='_blank'
                        rel='noopener noreferrer'
                      >
                        {officialSite.url
                          .replace(/^https?:\/\//, '')
                          .replace(/\/$/, '')}
                      </a>
                    </strong>
                  </span>
                </div>
              )}
              <div className='infoFactRow' key='format'>
                Format
                <span>
                  {animeInfo.type ? (
                    <Link
                      to={`/search?format=${encodeURIComponent(
                        animeInfo.type,
                      )}&type=ANIME`}
                    >
                      {capitalize(animeInfo.type)}
                    </Link>
                  ) : (
                    'Unknown'
                  )}
                </span>
              </div>
              <div className='infoFactRow' key='status'>
                Status
                <span>{displayStatus(animeInfo.status)}</span>
              </div>
              <div className='infoFactRow' key='episodes'>
                Episodes
                <span>
                  {animeInfo.totalEpisodes || episodes.length || 'Unknown'}
                </span>
              </div>
              {/* Compact details (user spec): without prequel/sequel the
                  panel ends at Episodes; with seasons it ends at End Date
                  (midRows). Everything after lives in DetailsExtra behind
                  the Show-more toggle. ≤950 the hero card carries the full
                  copy — one details block per breakpoint. */}
              {hasSeasons && midRows}
              {/* Genres + Tags — visible ≤950, behind the desktop show-more
                  toggle (live `ht` + `$e`); values = genreTag pills in an
                  `_infoTagsContainer` row (live's only visible copy) */}
              <DetailsExtra $expanded={detailsExpanded}>
                {/* Compacted rows (user spec): without seasons, midRows +
                    the rows below hide here behind Show more; with seasons,
                    only the rows below do. Desktop-only ($hideOnMobile);
                    mobile keeps its hero-card copy. */}
                {!hasSeasons && midRows}
                <div className='infoFactRow' key='country'>
                  Country
                  <span>
                    {animeInfo.countryOfOrigin ? (
                      <Link
                        to={`/search?countryOfOrigin=${encodeURIComponent(
                          animeInfo.countryOfOrigin,
                        )}&sort=POPULARITY_DESC&type=ANIME`}
                      >
                        <b>{animeInfo.countryOfOrigin}</b>
                      </Link>
                    ) : (
                      'Unknown'
                    )}
                  </span>
                </div>
                <div className='infoFactRow' key='adult'>
                  Adult
                  <span>{animeInfo.isAdult ? 'Yes' : 'No'}</span>
                </div>
                {variantRows.map((row) => (
                  <div className='infoFactRow' key={`variant-${row.label}`}>
                    {row.label}
                    <span>{row.value}</span>
                  </div>
                ))}
                {lastUpdate && (
                  <div className='infoFactRow' key='updated'>
                    Last Update
                    <span>{lastUpdate}</span>
                  </div>
                )}
                <div className='infoFactRow' key='studios'>
                  Studios
                  <span>{studioNames}</span>
                </div>
              </DetailsExtra>

              <DetailsToggle
                className='infoDetailsToggle'
                type='button'
                aria-expanded={detailsExpanded}
                aria-label={detailsExpanded ? 'Show less' : 'Show more'}
                onClick={() => setDetailsExpanded((v) => !v)}
              >
                <span>{detailsExpanded ? 'Show less' : 'Show more'}</span>
                <FaChevronDown />
              </DetailsToggle>
            </div>
          </div>
          </FactRail>
        </SideColumn>

        {/* main column — tab bar + active panel */}
        <MainColumn ref={mainColRef} className='infoMainColumn'>
          <TabBar className='infoTabBar' role='tablist' aria-label='Anime info sections'>
            {INFO_TABS.map((tab) => (
              <Tab
                key={tab}
                id={`info-tab-${tab}`}
                type='button'
                role='tab'
                $active={activeSection === tab}
                aria-selected={activeSection === tab}
                aria-controls={`info-panel-${tab}`}
                onClick={() => {
                  setActiveSection(tab);
                  if (animeId) writeInfoSection(animeId, tab);
                }}
              >
                {tab}
              </Tab>
            ))}
          </TabBar>

          <TabPanel
            key={activeSection}
            id={`info-panel-${activeSection}`}
            role='tabpanel'
            aria-labelledby={`info-tab-${activeSection}`}
          >
            {activeSection === 'Overview' && (
              <OverviewBox>
                {fullDesc && (
                  <OverviewSection>
                    <SectionBar>
                      <SectionBarLabel>
                        <FaInfoCircle />
                        Overview
                      </SectionBarLabel>
                    </SectionBar>
                    <DescriptionText
                      $expanded={descExpanded}
                      $desktopOnly
                      role='button'
                      tabIndex={0}
                      aria-expanded={descExpanded}
                      aria-label={
                        descExpanded
                          ? 'Collapse overview'
                          : 'Expand overview'
                      }
                      style={
                        descExpanded ? { maxHeight: 'none' } : undefined
                      }
                      onClick={() => setDescExpanded((v) => !v)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setDescExpanded((v) => !v);
                        }
                      }}
                    >
                      {fullDesc}
                    </DescriptionText>
                  </OverviewSection>
                )}
                {(trailerId || searchTrailerUrl) && (
                  <OverviewSection>
                    <SectionBar>
                      <SectionBarLabel>
                        <FaPlay />
                        Trailer
                      </SectionBarLabel>
                    </SectionBar>
                    <TrailerBox ref={trailerBoxRef}>
                      {trailerId ? (
                        <TrailerFrame
                          ref={trailerFrameRef}
                          src={`https://www.youtube-nocookie.com/embed/${trailerId}`}
                          title={`${title} trailer`}
                          referrerPolicy='strict-origin-when-cross-origin'
                          allowFullScreen
                        />
                      ) : searchTrailerUrl ? (
                        <SearchTrailerBtn
                          href={searchTrailerUrl}
                          target='_blank'
                          rel='noopener noreferrer'
                        >
                          Search Trailer
                        </SearchTrailerBtn>
                      ) : null}
                      {/* live has NO description show-more here — `yt` expands
                          by click; the only show-more is the facts rail `$e` */}
                    </TrailerBox>
                  </OverviewSection>
                )}
                {/* SEASONS strip (user spec): prequel/sequel cards with
                    PREQUEL/SEQUEL badges under the trailer, filling the
                    main-column space freed by the compacted details */}
                {seasonList.length > 0 && (
                  <SeasonsBox>
                    <SeasonsTitle>Seasons</SeasonsTitle>
                    <SeasonsRow>
                      {seasonList.map((rel) => {
                        const kind =
                          (rel.relationType || '').toUpperCase() === 'SEQUEL'
                            ? 'SEQUEL'
                            : 'PREQUEL';
                        const card = toCardAnime(rel);
                        const sub =
                          card.totalEpisodes > 0
                            ? `${card.type} · ${card.totalEpisodes} EP`
                            : card.type;
                        return (
                          <SeasonCard
                            key={`${rel.relationType}-${rel.id}`}
                            to={infoPathFor(rel)}
                            title={listTitleOf(rel.title)}
                            aria-label={`${kind === 'SEQUEL' ? 'Sequel' : 'Prequel'}: ${listTitleOf(rel.title)}`}
                          >
                            <SeasonPoster
                              src={card.image || POSTER_PLACEHOLDER}
                              alt={listTitleOf(rel.title)}
                              loading='lazy'
                            />
                            <SeasonMeta>
                              <SeasonBadge $kind={kind}>{kind}</SeasonBadge>
                              <SeasonTitle>
                                {listTitleOf(rel.title)}
                              </SeasonTitle>
                              {sub && <SeasonSub>{sub}</SeasonSub>}
                            </SeasonMeta>
                          </SeasonCard>
                        );
                      })}
                    </SeasonsRow>
                  </SeasonsBox>
                )}
              </OverviewBox>
            )}

            {activeSection === 'Characters' &&
              (characters.length > 0 ? (
                <TabScroll>
                <TabSection>
                  <SectionBar>
                    <SectionBarLabel>
                      <FaUsers />
                      Characters & Voice Actors
                    </SectionBarLabel>
                    {characterLanguages.length > 0 && (
                      <ThemedSelect
                        value={
                          characterLanguages.includes(characterLanguage)
                            ? characterLanguage
                            : characterLanguages[0]
                        }
                        ariaLabel='Voice actor language'
                        onChange={(value) => setCharacterLanguage(value)}
                        options={characterLanguages.map((language) => ({
                          value: language,
                          label: language,
                        }))}
                      />
                    )}
                  </SectionBar>
                  <SectionScroll>
                    <SectionFade $visible={charVis[0]} />
                    <CharGrid
                      ref={charGridRef}
                      onScroll={(event) => {
                        const el = event.currentTarget;
                        setCharVis([
                          el.scrollTop > 0,
                          el.scrollTop + el.clientHeight < el.scrollHeight - 1,
                        ]);
                      }}
                    >
                      {characters.map((character) => {
                        const actor = (character.voiceActors || []).find(
                          (voice) =>
                            voice.language ===
                            (characterLanguages.includes(characterLanguage)
                              ? characterLanguage
                              : characterLanguages[0]),
                        );
                        const characterName = resolveCharacterName(character.name);
                        const characterUrl = `https://anilist.co/character/${character.id}`;
                        const staffUrl = actor
                          ? `https://anilist.co/staff/${actor.id}`
                          : '';
                        return (
                          <CharCardWrap key={character.id}>
                            <CharCard>
                              <CharImage
                                src={character.image || POSTER_PLACEHOLDER}
                                alt={characterName}
                              />
                              <CharDetails>
                                <b>
                                  <a
                                    href={characterUrl}
                                    target='_blank'
                                    rel='noopener noreferrer'
                                  >
                                    {characterName}
                                  </a>
                                </b>
                                {character.role && (
                                  <CharMuted>{character.role}</CharMuted>
                                )}
                              </CharDetails>
                              {actor && (
                                <>
                                  <CharDetails $right>
                                    <a
                                      href={staffUrl}
                                      target='_blank'
                                      rel='noopener noreferrer'
                                    >
                                      {resolveCharacterName(actor.name) ||
                                        'Unknown Voice Actor'}
                                    </a>
                                    <CharMuted>{actor.language}</CharMuted>
                                  </CharDetails>
                                  <CharActorLink
                                    href={staffUrl}
                                    target='_blank'
                                    rel='noopener noreferrer'
                                    aria-label={resolveCharacterName(actor.name)}
                                  >
                                    <CharImage
                                      src={actor.image || POSTER_PLACEHOLDER}
                                      alt={
                                        resolveCharacterName(actor.name) ||
                                        'Voice Actor Image'
                                      }
                                    />
                                  </CharActorLink>
                                </>
                              )}
                            </CharCard>
                          </CharCardWrap>
                        );
                      })}
                    </CharGrid>
                    <SectionFade $bottom $visible={charVis[1]} />
                  </SectionScroll>
                </TabSection>
                </TabScroll>
              ) : supplementaryLoading ? (
                <TabScroll>
                  <SectionEmpty role='status' aria-live='polite'>
                    <p>Loading characters…</p>
                  </SectionEmpty>
                </TabScroll>
              ) : (
                <TabScroll>
                  <SectionEmpty>
                    <p>Characters not found</p>
                  </SectionEmpty>
                </TabScroll>
              ))}

            {activeSection === 'Artwork' &&
              (artworkItems.length > 0 ? (
                <TabScroll>
                <TabSection>
                  <SectionBar>
                    <SectionBarLabel>
                      <FaImage />
                      Artwork & Posters
                    </SectionBarLabel>
                    {artworkTypes.length > 0 && (
                      <ThemedSelect
                        value={artFilter}
                        ariaLabel='Artwork category'
                        onChange={(value) => {
                          setArtFilter(value);
                          setArtIndex(null);
                        }}
                        options={artworkTypes.map((type) => ({
                          value: type,
                          label: ARTWORK_LABELS[type] ?? type,
                        }))}
                      />
                    )}
                  </SectionBar>
                  <SectionScroll>
                    <SectionFade $visible={artVis[0]} />
                    <ArtGrid
                      ref={artGridRef}
                      onScroll={(event) => {
                        const el = event.currentTarget;
                        setArtVis([
                          el.scrollTop > 0,
                          el.scrollTop + el.clientHeight < el.scrollHeight - 1,
                        ]);
                      }}
                    >
                      {filteredArtwork.map((art, index) => (
                        <ArtImage
                          key={`${art.type}-${index}`}
                          src={art.img}
                          alt={`Art ${index + 1}`}
                          onClick={() => setArtIndex(index)}
                        />
                      ))}
                    </ArtGrid>
                    <SectionFade $bottom $visible={artVis[1]} />
                  </SectionScroll>
                </TabSection>
                </TabScroll>
              ) : (
                <TabScroll>
                  <SectionEmpty>
                    <p>Artwork not found</p>
                  </SectionEmpty>
                </TabScroll>
              ))}

            {activeSection === 'Episodes' &&
              (episodesLoading && episodes.length === 0 ? (
                <TabScroll>
                  <SectionEmpty>
                    <p>Loading episodes…</p>
                  </SectionEmpty>
                </TabScroll>
              ) : episodes.length > 0 ? (
                <TabScroll>
                <EpisodeListContainer>
                  <EpisodesHeader>
                    <h2>
                      <FaPlay aria-hidden='true' />
                      Episodes
                    </h2>
                    <span>
                      {episodes.length}{' '}
                      {episodes.length === 1 ? 'episode' : 'episodes'}
                    </span>
                  </EpisodesHeader>
                  <EpToolbar>
                    {intervalOptions.length > 1 ? (
                      <EpRangeNav role='group' aria-label='Episode range'>
                        <EpRangeBtn
                          type='button'
                          aria-label='Previous episodes'
                          disabled={episodeInterval[0] === 0}
                          onClick={() => stepEpisodeInterval(-1)}
                        >
                          <FaChevronLeft aria-hidden='true' />
                        </EpRangeBtn>
                        <EpRangeLabel aria-live='polite'>
                          <span>
                            {episodeInterval[0] + 1}–{episodeInterval[1] + 1}
                          </span>
                          <EpRangeTotal>/ {episodes.length}</EpRangeTotal>
                        </EpRangeLabel>
                        <EpRangeBtn
                          type='button'
                          aria-label='Next episodes'
                          disabled={
                            episodeInterval[1] >= episodes.length - 1
                          }
                          onClick={() => stepEpisodeInterval(1)}
                        >
                          <FaChevronRight aria-hidden='true' />
                        </EpRangeBtn>
                      </EpRangeNav>
                    ) : (
                      /* Shows the raw interval bounds (e.g. "1–100") even
                         when fewer episodes exist. */
                      <EpIntervalBox>
                        {`${episodeInterval[0] + 1}–${episodeInterval[1] + 1}`}
                      </EpIntervalBox>
                    )}
                    <EpFilter>
                      <EpFilterIcon>
                        <FaSearch />
                      </EpFilterIcon>
                      <EpFilterInput
                        type='text'
                        placeholder='Filter episodes...'
                        aria-label='Filter episodes'
                        value={episodeSearch}
                        onChange={(event) => setEpisodeSearch(event.target.value)}
                      />
                    </EpFilter>
                    <EpToolBtn
                      type='button'
                      title='Toggle Spoilers'
                      onClick={toggleSpoilers}
                    >
                      {hideSpoiler ? <FaEyeSlash /> : <FaEye />}
                    </EpToolBtn>
                    <EpToolBtn
                      type='button'
                      onClick={() => {
                        const next = nextListLayout(episodeMode);
                        setStoredEpisodeMode(next);
                        try {
                          if (animeId) {
                            localStorage.setItem(
                              `listLayout-[${animeId}]`,
                              next,
                            );
                          }
                        } catch {
                          // storage unavailable — mode still applies
                        }
                      }}
                    >
                      {episodeMode === 'list' && <ListModeIcon />}
                      {episodeMode === 'grid' && <FaTh />}
                      {episodeMode === 'imageList' && <FaImage />}
                    </EpToolBtn>
                  </EpToolbar>
                  {/* live renders the grid even for an empty interval/search
                      slice; "Episodes not found" shows only when the source
                      list itself is empty (outer branch) */}
                  <EpisodeGrid $mode={episodeMode} id='episodes-list-container'>
                    {visibleEpisodes.map((ep) => {
                      const row =
                        episodeMode === 'list' || episodeMode === 'imageList';
                      const isFiller = !!ep.filler;
                      // Your rating for this episode; a positive value
                      // renders the star badge.
                      const rated = Number(episodeRatings[ep.number]) || 0;
                      return (
                        <EpisodeButton
                          key={ep.id}
                          $row={row}
                          data-episode-id={ep.id}
                          title={`EP ${ep.number}: ${ep.title}`}
                          aria-label={`EP ${ep.number}: ${ep.title}`}
                          aria-describedby={`episode-description-${ep.id}`}
                          tabIndex={0}
                          style={episodeVars(
                            /* isSelected — Info never highlights (no
                               episodeId on this route; live branch kept in
                               episodeVars for parity) */
                            false,
                            watchedSet.has(ep.id),
                            isFiller,
                            row,
                            episodeMode,
                          )}
                          to={watchPathFor(animeInfo, ep.number)}
                        >
                          <EpLink>
                            {episodeMode === 'imageList' ? (
                              <EpImageListContent>
                                <EpImageWrapper>
                                  {!ep.image ? (
                                    <EpImageFallback>
                                      {ep.number}
                                    </EpImageFallback>
                                  ) : (
                                    <>
                                      <EpImage
                                        $spoiler={hideSpoiler}
                                        src={ep.image}
                                        alt={
                                          hideSpoiler
                                            ? `EP ${ep.number}`
                                            : `EP ${ep.number} titled '${ep.title}'`
                                        }
                                      />
                                      <EpSpoilerOverlay $visible={hideSpoiler}>
                                        HIDDEN SPOILER
                                      </EpSpoilerOverlay>
                                      <EpLabel>EP {ep.number}</EpLabel>
                                    </>
                                  )}
                                </EpImageWrapper>
                                <EpDescriptionWrapper>
                                  <EpImageListHeader>
                                    <EpEpisodeNumber $strong>
                                      {ep.title}
                                    </EpEpisodeNumber>
                                  </EpImageListHeader>
                                  <EpDescription
                                    id={`episode-description-${ep.id}`}
                                  >
                                    {ep.description}
                                  </EpDescription>
                                  <EpImageListFooter>
                                    <EpMetaIcons>
                                      <CcMetaIcon size='0.9rem' />
                                      {dubCount !== null &&
                                        ep.number <= dubCount && (
                                          <DubMark
                                            role='img'
                                            title='Dub audio available'
                                            aria-label='Dub audio available'
                                          >
                                            <FaMicrophone
                                              size='0.75rem'
                                              aria-hidden='true'
                                            />
                                          </DubMark>
                                        )}
                                      {isFiller && (
                                        <FillerTagIcon size='0.9rem' />
                                      )}
                                      {rated > 0 && (
                                        <RatingBadge
                                          title={`You rated this episode ${rated}/10`}
                                        >
                                          <FaStar size={8} /> {rated}/10
                                        </RatingBadge>
                                      )}
                                    </EpMetaIcons>
                                    {ep.airDate && (
                                      <EpAirDate>
                                        {formatAirDate(ep.airDate)}
                                      </EpAirDate>
                                    )}
                                  </EpImageListFooter>
                                </EpDescriptionWrapper>
                              </EpImageListContent>
                            ) : episodeMode === 'grid' ? (
                              <EpGridContent>
                                <EpEpisodeNumber>{ep.number}</EpEpisodeNumber>
                                {rated > 0 && (
                                  <RatingBadge
                                    title={`You rated this episode ${rated}/10`}
                                  >
                                    <FaStar size={8} /> {rated}/10
                                  </RatingBadge>
                                )}
                              </EpGridContent>
                            ) : (
                              <EpListContent>
                                <EpListTitleGroup>
                                  <div>
                                    <EpEpisodeNumber $strong>
                                      {ep.number}.
                                    </EpEpisodeNumber>
                                  </div>
                                  <EpEpisodeNumber>
                                    {ep.title || `EP ${ep.number}`}
                                  </EpEpisodeNumber>
                                </EpListTitleGroup>
                                <EpMetaIcons>
                                  <CcMetaIcon size='0.9rem' />
                                  {dubCount !== null && ep.number <= dubCount && (
                                    <DubMark
                                      role='img'
                                      title='Dub audio available'
                                      aria-label='Dub audio available'
                                    >
                                      <FaMicrophone
                                        size='0.75rem'
                                        aria-hidden='true'
                                      />
                                    </DubMark>
                                  )}
                                  {isFiller && <FillerTagIcon size='0.9rem' />}
                                  {rated > 0 && (
                                    <RatingBadge
                                      title={`You rated this episode ${rated}/10`}
                                    >
                                      <FaStar size={8} /> {rated}/10
                                    </RatingBadge>
                                  )}
                                </EpMetaIcons>
                              </EpListContent>
                            )}
                          </EpLink>
                        </EpisodeButton>
                      );
                    })}
                  </EpisodeGrid>
                </EpisodeListContainer>
                </TabScroll>
              ) : (
                <TabScroll>
                  <EmptyState>
                    <p>Episodes not found</p>
                  </EmptyState>
                </TabScroll>
              ))}
          </TabPanel>
        </MainColumn>
      </DataWrapper>

      {tags.length > 0 && (
        <TagSection aria-labelledby='info-tags-heading'>
          <SectionBar>
            <SectionBarLabel id='info-tags-heading'>
              Tags <span className='tagCount'>{tags.length}</span>
            </SectionBarLabel>
          </SectionBar>
          <TagGroup>
            <ChipList>
              {visibleTags.map((tag) => (
                <Chip
                  key={tag.id}
                  to={`/search?tags=${plusEncode(tag.name)}`}
                  style={genreTagVars(accentColor)}
                >
                  {tag.name}
                </Chip>
              ))}
            </ChipList>
            {tags.length > 12 && (
              <TagMore
                type='button'
                onClick={() => setShowAllTags((value) => !value)}
              >
                {showAllTags ? 'Show fewer' : `Show ${tags.length - 12} more`}
              </TagMore>
            )}
          </TagGroup>
        </TagSection>
      )}

      {/* live `Et` + `Tt` — RELATED / RECOMMENDATIONS drag lists
          (`_infoRelatedContentContainer`, margin-left 2rem ≥951) */}
      {(relatedList.length > 0 || recsList.length > 0) && (
        <RelatedContent>
          {relatedList.length > 0 && (
            <DragListBox>
              <DragListTitle>Related</DragListTitle>
              <DragListRelative>
                <DragListWrapper
                  ref={relatedScrollRef}
                  onScroll={(event) => {
                    const el = event.currentTarget;
                    setRelatedVis([
                      el.scrollLeft > 0,
                      el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
                    ]);
                  }}
                >
                  {relatedList.map((rel) => (
                    <DragListItem key={`${rel.relationType}-${rel.id}`}>
                      <CardItem anime={toCardAnime(rel)} posterOnly showSummary />
                    </DragListItem>
                  ))}
                </DragListWrapper>
                <DragListFade $side='left' $visible={relatedVis[0]} />
                <DragListFade $side='right' $visible={relatedVis[1]} />
                <DragListScrollBtn
                  $side='left'
                  type='button'
                  aria-label='Scroll related backwards'
                  data-visible={relatedVis[0] ? 'true' : 'false'}
                  onClick={() =>
                    relatedScrollRef.current?.scrollBy({
                      left: window.innerWidth < 600 ? -350 : -800,
                      behavior: 'smooth',
                    })
                  }
                >
                  <DragNudge $left>
                    <FaChevronLeft />
                  </DragNudge>
                </DragListScrollBtn>
                <DragListScrollBtn
                  $side='right'
                  type='button'
                  aria-label='Scroll related forwards'
                  data-visible={relatedVis[1] ? 'true' : 'false'}
                  onClick={() =>
                    relatedScrollRef.current?.scrollBy({
                      left: window.innerWidth < 600 ? 350 : 800,
                      behavior: 'smooth',
                    })
                  }
                >
                  <DragNudge>
                    <FaChevronRight />
                  </DragNudge>
                </DragListScrollBtn>
              </DragListRelative>
            </DragListBox>
          )}

          {recsList.length > 0 && (
            <DragListBox>
              <DragListTitle>Recommendations</DragListTitle>
              <DragListRelative>
                <DragListWrapper
                  ref={recsScrollRef}
                  onScroll={(event) => {
                    const el = event.currentTarget;
                    setRecsVis([
                      el.scrollLeft > 0,
                      el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
                    ]);
                  }}
                >
                  {recsList.map((rec) => (
                    <DragListItem key={rec.id}>
                      <CardItem anime={toCardAnime(rec)} posterOnly showSummary />
                    </DragListItem>
                  ))}
                </DragListWrapper>
                <DragListFade $side='left' $visible={recsVis[0]} />
                <DragListFade $side='right' $visible={recsVis[1]} />
                <DragListScrollBtn
                  $side='left'
                  type='button'
                  aria-label='Scroll recommendations backwards'
                  data-visible={recsVis[0] ? 'true' : 'false'}
                  onClick={() =>
                    recsScrollRef.current?.scrollBy({
                      left: window.innerWidth < 600 ? -350 : -800,
                      behavior: 'smooth',
                    })
                  }
                >
                  <DragNudge $left>
                    <FaChevronLeft />
                  </DragNudge>
                </DragListScrollBtn>
                <DragListScrollBtn
                  $side='right'
                  type='button'
                  aria-label='Scroll recommendations forwards'
                  data-visible={recsVis[1] ? 'true' : 'false'}
                  onClick={() =>
                    recsScrollRef.current?.scrollBy({
                      left: window.innerWidth < 600 ? 350 : 800,
                      behavior: 'smooth',
                    })
                  }
                >
                  <DragNudge>
                    <FaChevronRight />
                  </DragNudge>
                </DragListScrollBtn>
              </DragListRelative>
            </DragListBox>
          )}
        </RelatedContent>
      )}

      {/* live `Dt` — overlay (close) > content(img, stop) + nav(prev/next,
          stop): no close button, no count — close = overlay click only */}
      {lightboxItem && (
        <Lightbox
          role='dialog'
          aria-modal='true'
          aria-label='Artwork preview'
          onClick={() => setArtIndex(null)}
        >
          <LightboxContent onClick={(event) => event.stopPropagation()}>
            <LightboxImg src={lightboxItem.img} alt='Selected Artwork' />
          </LightboxContent>
          <LightboxNav>
            <LightboxBtn
              type='button'
              aria-label='Previous artwork'
              onClick={(event) => {
                event.stopPropagation();
                setArtIndex(
                  (artIndex! - 1 + filteredArtwork.length) %
                    filteredArtwork.length,
                );
              }}
            >
              <FaChevronLeft />
            </LightboxBtn>
            <LightboxBtn
              type='button'
              aria-label='Next artwork'
              onClick={(event) => {
                event.stopPropagation();
                setArtIndex(((artIndex ?? 0) + 1) % filteredArtwork.length);
              }}
            >
              <FaChevronRight />
            </LightboxBtn>
          </LightboxNav>
        </Lightbox>
      )}

      <InfoComments media={animeInfo} loading={loading} />
    </InfoContainer>
  );
};

export default Info;
