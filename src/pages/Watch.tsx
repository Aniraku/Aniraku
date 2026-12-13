import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Link, useParams, useNavigate, useLocation } from 'react-router-dom';
import { FaBell, FaRedo, FaSpinner, FaStar } from 'react-icons/fa';
import styled, { createGlobalStyle, keyframes } from 'styled-components';
// 404 art loads ONLY on the no-episodes error branch (dynamic import keeps
// ~170KB of animated webp out of the Watch chunk for normal playback).
import {
  chooseBrowserPlayableEmbed,
  getSourcePlaybackType,
  hasExpiredEmbeddedToken,
  isBrowserPlayableEmbedSource,
} from '../components/Watch/lib/watchEmbedFallback';
import {
  fetchAnirakuServers,
  fetchAnimeEpisodes,
  fetchAnimeData,
  fetchAnimeInfo,
  fetchAnimeExtras,
  useCountdown,
  ANIRAKU_API_BASE,
  infoPath,
} from '../index';
import { EpisodeList } from '../components/Watch/EpisodeList';
import { canonicalAnimeSlug, watchPathFor } from '../utils/animePaths';
import { Player } from '../components/Watch/Video/Player';
import {
  PlayerLoading,
  markPosterDecoded,
} from '../components/Watch/Video/PlayerLoading';
import { AnimeDataList } from '../components/Watch/AnimeDataList';
import { MediaSource } from '../components/Watch/Video/MediaSource';
import { EpisodeListSkeleton } from '../components/Skeletons/Skeletons';
import { Episode } from '../index';
import { Comments } from '../components/Watch/Comments';
// Immediate history upload after the first-playback record: a thin wrapper
// over the 10s flush engine (guests no-op, idempotent diff-upsert).
import {
  publishHistoryNow,
  getSessionUserId,
  PROVIDER_LABELS,
} from '../lib/sync';
import { showToast } from '../components/Toaster';
// Unreleased-title/episode fallback copy.
import {
  UNRELEASED_ANIME_MESSAGE,
  UNRELEASED_MOVIE_MESSAGE,
  UPCOMING_EPISODE_MESSAGE,
  isMovieFormat,
  isUnreleasedStatus,
} from '../lib/upcomingMessages';
// Item 2 (episode ratings) — transport + averaged provider-score push.
import {
  averageRating,
  fetchEpisodeRatings,
  mergeGuestRatingsOnLogin,
  normalizeScore,
  readGuestRatings,
  saveEpisodeRating,
  writeGuestRatings,
} from '../lib/episodeRatings';
import { syncAverageScore } from '../lib/providerSync';
import { syncedScoreMessage } from '../lib/ratingScore';
import { resolveDisplayTitle } from '../lib/displayLanguage';
import { useTitleLogo } from '../lib/titleLogo';
import { recordWatchEvent } from '../lib/watchEvents';
// Whole-anime sub/dub counts: the backend's fast /track endpoint (cached
// locally) plus the pool observations made below — zero extra fan-out calls.
import {
  ensureTrackCounts,
  recordAudioTrackEpisode,
  isDubProvenAbsent,
  useTrackCountsOrDefault,
} from '../lib/audioTracks';
import { isNsfw, useNsfw } from '../hooks/useNsfw';
// Runtime SEO through the shared helper.
import { SITE_URL, useSeo } from '../utils/seo';

// Local-storage keys (per-anime prefs moved from the legacy
// `source-[id]` / `subOrDub-[id]` names to `aniraku:anime:source:{id}` /
// `aniraku:anime:language:{id}`; legacy keys stay readable/writable).
const getSourceTypeKey = (animeId: string | undefined) =>
  `aniraku:anime:source:${animeId}`;
const getLanguageKey = (animeId: string | undefined) =>
  `aniraku:anime:language:${animeId}`;
const legacySourceTypeKey = (animeId: string | undefined) =>
  `source-[${animeId}]`;
const legacyLanguageKey = (animeId: string | undefined) =>
  `subOrDub-[${animeId}]`;

const readStoredPref = (key: string, legacyKey: string): string | null =>
  localStorage.getItem(key) ?? localStorage.getItem(legacyKey);

// Theater prefs: `aniraku:ui:theater` (legacy) + `aniraku:ui` record
// field `theaterMode`. Both are kept in sync.
const readUiRecord = (): Record<string, unknown> => {
  try {
    const raw = localStorage.getItem('aniraku:ui');
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Malformed record — start fresh.
  }
  return {};
};

const readTheaterPref = (): boolean => {
  try {
    const legacy = localStorage.getItem('aniraku:ui:theater');
    if (legacy !== null) {
      const parsed = JSON.parse(legacy);
      if (typeof parsed === 'boolean') return parsed;
      if (typeof parsed === 'string') return parsed === 'true';
      if (typeof parsed === 'number') return parsed === 1;
    }
  } catch {
    const legacy = localStorage.getItem('aniraku:ui:theater');
    if (legacy === 'true') return true;
  }
  return readUiRecord().theaterMode === true;
};

// An embed server is one that carries ANY type:"embed" source (FlixCloud
// etc) — such rows take the embed path (no direct override).
const serverIsEmbed = (s: any) =>
  (s?.sources ?? []).some((src: any) => src?.type === 'embed');

// Load-time server sanitation: dedupe backend name repeats
// (a name can repeat within a pool — duplicates would collide as duplicate
// `${lang}:${name}` picker keys) and drop rows with NOTHING mountable:
// direct sources whose signed token is expired, and embeds that are
// verification:"dead", token-expired, or Kiwi-framed (kwik.cx refuses
// third-party iframes — OLD isBrowserPlayableEmbedSource).
const sanitizeServers = (list: any[]): any[] => {
  const seen = new Set<string>();
  return (Array.isArray(list) ? list : []).filter((s: any) => {
    const name = s?.name;
    if (!name || seen.has(name)) return false;
    seen.add(name);
    return (s?.sources ?? []).some((x: any) => {
      if (!x?.url) return false;
      return getSourcePlaybackType(x) === 'embed'
        ? isBrowserPlayableEmbedSource(x)
        : !hasExpiredEmbeddedToken(x.url);
    });
  });
};

// Episode-in-query-string contract:
//   READ  `?ep=N` from the query string first (float > 0; `latest` → last
//         episode), then the legacy `:episodeNumber` path param so old
//         3-segment links keep working.
//   WRITE always the 2-segment + `?ep=N` format
//         `/watch/{id}[/{slug}][?ep={N}]`, with replace semantics (the
//         episode select uses `history.replaceState` +
//         `setSearchParams({ replace: true })`, never a push).

// Read `?ep` from a search string: parsed episode absent/invalid (the caller
// falls back to the legacy path param).
const parseRequestedEpisode = (search: string): number | 'latest' | null => {
  const raw = new URLSearchParams(search).get('ep');
  if (!raw) return null;
  if (raw === 'latest') return 'latest';
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

// Resolve a request against the loaded list: exact number match → closest
// episode ≤ requested → first. `latest` → last.
const resolveRequestedEpisode = <T extends { number: number }>(
  list: T[],
  requested: number | 'latest',
): T | undefined => {
  if (requested === 'latest') return list[list.length - 1];
  const exact = list.find((ep) => Number(ep.number) === requested);
  if (exact) return exact;
  const atOrBelow = list.filter((ep) => Number(ep.number) <= requested);
  return atOrBelow[atOrBelow.length - 1] ?? list[0];
};

// Module-level EMPTY identities: directOverride is a useMemo — these make
// its `subs`/`headers` stable across renders so the Player's source-fetch
// effect (deps include subsOverride/headersOverride) never re-fires on an
// unrelated re-render (that restart loop was one of the playback bugs).
const EMPTY_SUBS: { url: string; lang: string; label: string }[] = [];
const EMPTY_HEADERS: Record<string, string> = {};

const WatchContainer = styled.div`
  /* Pull the watch surface up under the floating chrome; the player keeps
     a small breathing gap below the nav instead of a full page-top offset.
     The bottom padding clears the iOS home bar on notched devices. */
  display: flex;
  flex-direction: column;
  gap: 1.35rem;
  margin-top: calc(-1 * var(--shell-top) + 4.75rem);
  padding-bottom: calc(4rem + env(safe-area-inset-bottom, 0px));
`;

// Lights-out veil (.dimmed-background /.dimmed-overlay): a fixed
// #000000ec backdrop at --z-index-modal-backdrop, the player lifted to
// --z-index-modal, and a dismiss layer above the veil but below the player.
// The veil and the dismiss hint fade in (a hard cut reads as a flash), the
// hint auto-fades after a few seconds, and Esc / veil click dismiss.
const LightsGlobalStyle = createGlobalStyle`
  @keyframes lightsVeilIn {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
  @keyframes lightsHintIn {
    0% {
      opacity: 0;
    }
    8% {
      opacity: 1;
    }
    78% {
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
  }
  .dimmed-background::before {
    content: '';
    position: fixed;
    top: 0;
    left: 0;
    z-index: var(--z-index-modal-backdrop);
    width: 100%;
    height: 100%;
    pointer-events: auto;
    background: #000000ec;
    animation: lightsVeilIn 0.3s ease both;
  }
  /* The live player root is .player-cc (the wrapper rendered by Player);
     .player was a stale Vidstack-era class, so the veil used to cover the
     video itself and made Lights feel broken. */
  .dimmed-background .player-cc {
    position: relative;
    z-index: var(--z-index-modal);
  }
  .dimmed-overlay {
    position: fixed;
    top: 0;
    left: 0;
    z-index: var(--z-index-modal-backdrop);
    width: 100%;
    height: 100%;
    animation: lightsVeilIn 0.3s ease both;
  }
  .dimmed-overlay .lights-dismiss-hint {
    position: fixed;
    top: calc(1rem + var(--shell-top, 0px));
    left: 50%;
    transform: translateX(-50%);
    max-width: 86vw;
    padding: 0.45rem 0.95rem;
    overflow: hidden;
    color: rgba(244, 241, 234, 0.85);
    font-size: 0.78rem;
    font-weight: 600;
    letter-spacing: 0.01em;
    text-align: center;
    text-overflow: ellipsis;
    white-space: nowrap;
    background: rgba(20, 20, 20, 0.66);
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 999px;
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    pointer-events: none;
    animation: lightsHintIn 3.6s ease both;
  }
  @media (max-width: 760px) {
    .dimmed-overlay .lights-dismiss-hint {
      font-size: 0.72rem;
      white-space: normal;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .dimmed-background::before,
    .dimmed-overlay {
      animation-duration: 0.01s;
    }
    /* Reduced motion keeps the hint visible (static, no fade) — the
       dismiss affordance must never be the thing that disappears. */
    .dimmed-overlay .lights-dismiss-hint {
      animation: none;
      opacity: 0.9;
    }
  }
`;

/* Cinejoy-style stacked watch page: the player runs full-width, the episode
   card grid lands right below it (full width), then the data sections split
   into an asymmetric 2-col band, then comments. Theater mode just widens
   the column — the order never changes. */
const WatchWrapper = styled.div`
  font-size: 0.9rem;
  gap: 1rem;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  background-color: var(--global-primary-bg);
  color: var(--global-text);
`;

// DataWrapper: asymmetric 2-col band — details/source left, seasons +
// related right. Collapses to one column under 1000px.
const DataWrapper = styled.div`
  display: grid;
  gap: 1.25rem;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
  width: 100%;
  margin-top: 0.5rem;
  align-items: start;
  @media (max-width: 1000px) {
    grid-template-columns: 1fr;
    max-width: 100%;
  }
`;

// SourceAndData — grid col 1. Slot order: [mediaSource, rating, details].
const SourceAndData = styled.div<{ $videoPlayerWidth: string }>`
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-width: 0;
  width: 100%;
`;

// RalationsTable + column gap so the SEASONS stack sits above RELATED /
// RECOMMENDATIONS.
/* Now-playing control bar — sits between the player and the episode grid:
   what's playing + prev/next, always one glance away. */
const NowPlayingBar = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem 1.25rem;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 1rem 0.2rem;
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--line-soft);
  border-radius: 0;
`;

const NowPlayingInfo = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  min-width: 0;
`;

const NowPlayingTitle = styled.strong`
  overflow: hidden;
  font-size: clamp(1.15rem, 2vw, 1.45rem);
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--global-text);
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const NowPlayingMeta = styled.span`
  font-size: 0.8rem;
  font-weight: 500;
  color: var(--global-text-muted);
  font-variant-numeric: tabular-nums;
`;

const NowPlayingActions = styled.div`
  display: flex;
  flex-shrink: 0;
  gap: 0.5rem;
  align-items: center;
`;

const NowPlayingButton = styled.button`
  display: inline-flex;
  gap: 0.45rem;
  align-items: center;
  min-height: 2.5rem;
  padding: 0 1.1rem;
  font-size: 0.82rem;
  font-weight: 600;
  font-family: var(--app-font-family);
  color: var(--global-text);
  cursor: pointer;
  background: var(--surface-2);
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-pill);
  white-space: nowrap;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease;

  &:disabled {
    cursor: not-allowed;
    opacity: 0.45;
  }
  @media (hover: hover) and (pointer: fine) {
    &:hover:not(:disabled) {
      color: var(--global-text);
      background-color: var(--global-button-hover-bg);
      border-color: var(--global-text-muted);
    }
  }
  &:active:not(:disabled) {
    transform: scale(0.97);
  }
`;

const VideoPlayerContainer = styled.div`
  position: relative;
  display: grid;
  width: 100%;
  overflow: hidden;
  background: #000;
  border-radius: 1rem;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.32);
  transition: opacity 0.2s ease-in-out;

  /* The persistent loading shell and the live player composition stack
     in ONE grid cell. Before the gate opens the shell is the only child
     and defines the height; after the gate opens the player renders
     underneath the shell (shell on top, pointer-events: none so every
     click reaches the player). Same cell, same width: no height is
     ever computed twice, and only ONE poster is ever on screen. */
  > .watchPlayerLoadingShell {
    grid-area: 1 / 1;
    z-index: 2;
    pointer-events: none;
  }
  > :not(.watchPlayerLoadingShell) {
    grid-area: 1 / 1;
    z-index: 1;
  }

  // Dim + block interaction while the episode is being swapped out.
  &[data-episode-changing='true'] {
    opacity: 0.55;
    pointer-events: none;
  }

  @media (min-width: 1000px) {
    flex: 0 0 auto;
    min-width: 0;
  }
`;

const EpisodeListContainer = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  width: 100%;
  min-height: 0;
`;

/* Error state — a centered, filled panel: art, heading, message, actions.
   position: relative anchors the absolute home button inside the panel. */
const NoEpsFoundDiv = styled.div`
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: min(46rem, 100%);
  min-height: 24rem;
  padding: 3rem 1.5rem;
  margin: 2rem auto 4rem;
  text-align: center;
  background: var(--global-card-bg);
  border: 1px solid var(--global-border-color);
  border-radius: var(--radius-lg);

  h2 {
    margin: 1.25rem 0 0;
    font-size: 1.6rem;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: var(--global-text);
  }
`;

const NoEpsMessage = styled.p`
  color: var(--global-text-muted);
  max-width: 34rem;
  margin: 0 auto 1.5rem;
  line-height: 1.6;
`;

// Retry button for the "couldn't load episodes" state (fetch failed after
// retries) — accent outline style matching the dialog action buttons.
const NoEpsRetryButton = styled.button`
  display: inline-flex;
  gap: 0.4rem;
  align-items: center;
  justify-content: center;
  min-height: 2.75rem;
  padding: 0 1.5rem;
  margin: 1.25rem 0.5rem 0 0;
  font-size: 0.95rem;
  font-weight: 600;
  font-family: var(--app-font-family);
  color: var(--global-text);
  cursor: pointer;
  background: transparent;
  border: 1px solid var(--global-border-color);
  border-radius: var(--radius-sm);
  white-space: nowrap;
  transition:
    background-color 0.2s ease-in-out,
    border-color 0.2s ease-in-out;

  @media (hover: hover) and (pointer: fine) {
    &:hover {
      color: var(--global-text);
      background-color: var(--global-div);
      border-color: var(--global-text-muted);
    }
  }
`;

// In-player upcoming notice — a black 16:9 stage with the no-source icon
// and message (no action buttons for upcoming: there is nothing to retry,
// the episode simply is not out).
const UpcomingPanel = styled.div`
  position: relative;
  aspect-ratio: 16 / 9;
  width: 100%;
  overflow: hidden;
  background: #000;
`;

const UpcomingArt = styled.img`
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
`;

const UpcomingDim = styled.div`
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
`;

const UpcomingContent = styled.div`
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 24px;
  img {
    width: 84px;
    height: 84px;
    margin-bottom: 16px;
    opacity: 0.9;
  }
`;

const UpcomingMessage = styled.div`
  font-size: 15px;
  font-weight: 500;
  margin-bottom: 8px;
  max-width: 460px;
  color: var(--global-text);
`;

const UpcomingEta = styled.div`
  font-size: 12px;
  opacity: 0.75;
  color: var(--global-text);
`;

const RecheckButton = styled.button`
  margin-top: 14px;
  padding: 0.5rem 1.1rem;
  font-size: 0.82rem;
  font-weight: 700;
  color: var(--global-text);
  cursor: pointer;
  background-color: var(--global-div);
  border: none;
  outline: 1px solid var(--global-border-color);
  border-radius: var(--global-border-radius);

  &:hover {
    color: var(--primary-accent);
    background-color: var(--primary-accent-tr);
    outline: 1px solid var(--primary-accent);
  }
`;

const NoEpsImage = styled.div`
  max-width: min(20rem, 80%);

  img {
    border-radius: var(--radius-md);
    max-width: 100%;
  }
`;

const StyledHomeButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 2.75rem;
  margin-top: 1.25rem;
  padding: 0 1.5rem;
  font-size: 0.95rem;
  font-weight: 700;
  font-family: var(--app-font-family);
  color: var(--primary-accent-contrast);
  background: var(--global-text);
  border: none;
  border-radius: var(--radius-sm);
  white-space: nowrap;
  transition: transform 0.15s ease-in-out;
  &:active {
    transform: scale(0.97);
  }
`;

const IframeTrailer = styled.iframe`
  position: relative;
  border-radius: var(--global-border-radius);
  border: none;
  top: 0;
  left: 0;
  width: 70%;
  height: 100%;
  text-items: center;
  @media (max-width: 1000px) {
    width: 100%;
    height: 100%;
  }
`;

// Error boundary (yn): "Playback unavailable" + Retry / Go Home,
// resetKey = pathname so navigating away clears the error state.
const BoundaryBox = styled.div`
  display: flex;
  flex-direction: column;
  gap: 1rem;
  align-items: center;
  justify-content: center;
  min-height: 50vh;
  padding: 2rem;
  text-align: center;
  color: var(--global-text);
  background-color: var(--global-primary-bg);
`;

const BoundaryButtons = styled.div`
  display: flex;
  gap: 0.75rem;
  flex-wrap: wrap;
  justify-content: center;
`;

const BoundaryButton = styled.button`
  padding: 0.75rem 1.25rem;
  font-weight: 700;
  color: var(--global-text);
  cursor: pointer;
  background-color: var(--global-div-tr);
  border: 1px solid var(--global-border-color);
  border-radius: var(--global-border-radius);
  &:hover {
    background-color: var(--global-div);
  }
`;

type WatchErrorBoundaryProps = {
  resetKey: string;
  onGoHome: () => void;
  children: React.ReactNode;
};

type WatchErrorBoundaryState = {
  hasError: boolean;
};

class WatchErrorBoundary extends React.Component<
  WatchErrorBoundaryProps,
  WatchErrorBoundaryState
> {
  state: WatchErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): WatchErrorBoundaryState {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: WatchErrorBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <BoundaryBox>
          <h2>Playback unavailable</h2>
          <BoundaryButtons>
            <BoundaryButton onClick={() => this.setState({ hasError: false })}>
              Retry
            </BoundaryButton>
            <BoundaryButton onClick={this.props.onGoHome}>
              Go Home
            </BoundaryButton>
          </BoundaryButtons>
        </BoundaryBox>
      );
    }
    return this.props.children;
  }
}

const LOCAL_STORAGE_KEYS = {
  LAST_WATCHED_EPISODE: 'last-watched-',
  WATCHED_EPISODES: 'watched-episodes-',
  LAST_ANIME_VISITED: 'last-anime-visited',
};

// Local-history gate: while the user paused history recording, skip
// persisting watched-episodes. The pref is written by useWatchHistory's
// writePref as either the `historyPaused` field of the `aniraku:watching`
// record or (legacy) as a JSON boolean under
// `aniraku:watching:history-paused`.
const isHistoryPaused = (): boolean => {
  try {
    const record = localStorage.getItem('aniraku:watching');
    if (record) {
      const parsed = JSON.parse(record);
      if (parsed && typeof parsed.historyPaused === 'boolean') {
        return parsed.historyPaused;
      }
    }
    const legacy = localStorage.getItem('aniraku:watching:history-paused');
    if (legacy !== null) return JSON.parse(legacy) === true;
  } catch {
    // Malformed record — treat as not paused.
  }
  return false;
};

// NSFW gate chrome — Info.tsx NsfwCard pattern, carrying the Watch-variant
// paragraph ("This anime contains adult content…", versus the AnimeDetail
// variant's "This title contains…").
const NsfwGateCard = styled.div`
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

// Episode rating row: label ("Rated n/10" | "Rate this episode") + ten 1-10
// star buttons + saving spinner + 2s "Saved" flag. Sits right under the
// current-episode meta bar (MediaSource), above the details column.
const WatchRatingRow = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
`;

const spinKeyframes = keyframes`
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
`;

// FaSpinner with a local spin animation (no `.watch-spin` class exists in
// this repo's stylesheets).
const RatingSpinner = styled(FaSpinner)`
  animation: ${spinKeyframes} 1s linear infinite;
`;

// Main Component
const WatchInner: React.FC = () => {
  const videoPlayerContainerRef = useRef<HTMLDivElement>(null);
  const [videoPlayerWidth, setVideoPlayerWidth] = useState('100%');
  const updateVideoPlayerWidth = useCallback(() => {
    if (videoPlayerContainerRef.current) {
      const width = `${videoPlayerContainerRef.current.offsetWidth}px`;
      setVideoPlayerWidth(width);
    }
  }, [setVideoPlayerWidth, videoPlayerContainerRef]);
  const [maxEpisodeListHeight, setMaxEpisodeListHeight] =
    useState<string>('100%');
  const { animeId, animeTitle, episodeNumber } = useParams<{
    animeId?: string;
    animeTitle?: string;
    episodeNumber?: string;
  }>();
  const navigate = useNavigate();
  const { search: routeSearch } = useLocation();
  // reactive NSFW preference (shared per-account
  // state via useNsfw, default OFF). Flipping it anywhere re-renders this
  // page, so the gate below lifts/drops live without a reload.
  const { nsfwEnabled } = useNsfw();
  const [selectedBackgroundImage, setSelectedBackgroundImage] =
    useState<string>('');
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  // Episode-list fetch failure (after the hook's own retries). A FAILED
  // fetch must never render as "No episodes found" — that panel is for a
  // definitive empty list; this state drives the retry UI instead.
  const [episodesFailed, setEpisodesFailed] = useState(false);
  // Bumped by the retry button to re-run the episodes fetch effect.
  const [episodeRetryTick, setEpisodeRetryTick] = useState(0);
  const [currentEpisode, setCurrentEpisode] = useState<Episode>({
    id: '0',
    number: 1,
    title: '',
    image: '',
    description: '',
    imageHash: '',
    airDate: '',
  });
  const [animeInfo, setAnimeInfo] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [playerBootTimedOut, setPlayerBootTimedOut] = useState(false);
  // ArtPlayer reports its first decodable frame through `onReady`; the
  // loading shell stays on top until then so no blank stage/fresh poster
  // flashes between the thumbnail frame and playback.
  const [playerReady, setPlayerReady] = useState(false);
  const watchLogo = useTitleLogo(animeInfo?.id ? String(animeInfo.id) : '');
  const [watchLogoFailed, setWatchLogoFailed] = useState(false);
  useEffect(() => {
    setWatchLogoFailed(false);
  }, [watchLogo, animeInfo?.id]);
  // The initial `currentEpisode` is a PLACEHOLDER (id '0', number 1) — the
  // real episode only exists once the episode list has resolved and ?ep
  // matched. Gating the /servers fan-out and the player's /stream discovery
  // on this flag stops the boot path from fetching EPISODE 1 and throwing
  // it away when the user asked for episode 13.
  const episodeResolved = currentEpisode.id !== '0';
  // NSFW gate guard: true once the title-detail fetch has SETTLED (success
  // or failure). The player slot stays on the skeleton until then, so a
  // Hentai title can never boot <Player> in the window where episodes have
  // resolved but `animeInfo` (the only genre source) has not — the gate
  // must PREVENT player initialization, not cover an already-booted player.
  const [infoResolved, setInfoResolved] = useState(false);
  const [isEpisodeChanging, setIsEpisodeChanging] = useState(false);
  const [showNoEpisodesMessage, setShowNoEpisodesMessage] = useState(false);
  const [noEpsArt, setNoEpsArt] = useState<string | null>(null);
  useEffect(() => {
    if (!showNoEpisodesMessage || noEpsArt) return;
    let live = true;
    void import('/src/assets/404.webp').then((mod) => {
      if (live) setNoEpsArt(mod.default);
    });
    return () => {
      live = false;
    };
  }, [showNoEpisodesMessage, noEpsArt]);
  const [sourceType, setSourceType] = useState(
    () =>
      readStoredPref(
        getSourceTypeKey(animeId),
        legacySourceTypeKey(animeId),
      ) || 'default',
  );
  const [embeddedVideoUrl, setEmbeddedVideoUrl] = useState('');
  // Aniraku servers for BOTH langs — SUB and DUB pools, rows keyed by the
  // backend's own server names (Niko/Momo/Yuta/...), embed rows tagged
  // `embed` in the picker. '' = none yet.
  // selectedServer is keyed `${lang}:${name}` — backend names repeat across
  // sub/dub, so a bare name could never distinguish the two pools.
  const [serversSub, setServersSub] = useState<any[]>([]);
  const [serversDub, setServersDub] = useState<any[]>([]);
  // Whole-anime sub/dub counts (lib/audioTracks): the backend's fast /track
  // endpoint cached locally + the pool observations recorded below. The
  // counts feed the Sub/Dub pills and the episode list; the /track fetch is
  // fired in loadServers so its answer also gates the slow dub fan-out.
  const trackCounts = useTrackCountsOrDefault(animeId ?? '');
  const [selectedServer, setSelectedServer] = useState('');
  // Actually-playing server display (fallback tracking): the picker
  // highlights this key when set, falling back to selectedServer when
  // null. Display-only — selection state is never rewritten, so no
  // re-resolve loop is possible. autoPlaying badges unmatchable streams.
  const [activeServerKey, setActiveServerKey] = useState<string | null>(null);
  const [autoPlaying, setAutoPlaying] = useState(false);
  // Episode stamp for the pools above: `poolEpKey` is written only when a
  // fetch SETTLES, so the player gate can never boot off another episode's
  // stale server list (the reported wrong-source/restart race).
  const [poolEpKey, setPoolEpKey] = useState('');
  const [serversSettled, setServersSettled] = useState(false);
  const lastServerFetchKeyRef = useRef('');
  // Manual re-check when a freshly-released episode's server pools settle
  // EMPTY (backend hasn't scraped it yet). Bumping this re-runs the fetch
  // effect below so the user can poll without a full reload.
  const [serverRetry, setServerRetry] = useState(0);
  // Empty-pool auto-retry: a direct Watch load can beat the backend's scrape.
  // Hold the skeleton through two delayed retries before the panel.
  const [emptyPoolsAttempt, setEmptyPoolsAttempt] = useState(0);
  const [emptyPoolsWaiting, setEmptyPoolsWaiting] = useState(false);
  const [language, setLanguage] = useState(
    () =>
      readStoredPref(getLanguageKey(animeId), legacyLanguageKey(animeId)) ||
      'sub',
  );
  // Auto language fallback: when pools settle for an episode and the
  // current language has zero playable servers while the other one does,
  // playback flips to the available language. The ref marks the flip so
  // the persist effect below skips it — a sub-only episode must not
  // overwrite the user's saved Dub preference (and vice versa).
  const autoLangFallbackRef = useRef(false);
  // Theater + lights state (toggled ONLY through the single
  // `aniraku:shortcut` listener below, plus the player menu Lights button
  // which dispatches the same contract event).
  const [theaterMode, setTheaterMode] = useState<boolean>(readTheaterPref);
  const [lightsOn, setLightsOn] = useState(false);
  // Esc dismisses the veil — the same affordance the click-anywhere layer
  // offers, without hunting for the player-menu button. Fullscreen keeps
  // ownership of Esc first (the player's capture handler exits fullscreen;
  // a native fullscreenElement short-circuits here as belt-and-braces).
  useEffect(() => {
    if (!lightsOn) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.fullscreenElement) return;
      setLightsOn(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightsOn]);
  // Episode rail starts open beside the player on desktop and collapsed
  // beneath the player on tablet/phone, where it would otherwise push the
  // details and recommendations far down the page.
  const [episodeRailOpen, setEpisodeRailOpen] = useState<boolean>(() =>
    typeof window === 'undefined'
      ? true
      : !window.matchMedia('(max-width: 900px)').matches,
  );
  // Responsive slots are pure CSS now (consistency — @1000px media
  // queries on WatchWrapper/DataWrapper); no JS breakpoint needed.
  const nextEpisodeAiringTime =
    animeInfo && animeInfo.nextAiringEpisode
      ? animeInfo.nextAiringEpisode.airingTime * 1000
      : null;
  const nextEpisodenumber = animeInfo?.nextAiringEpisode?.episode;
  const countdown = useCountdown(nextEpisodeAiringTime);
  // Unreleased fallback routing (old Aniraku voice): explicit status only.
  // Title-level (movie vs series) wins; otherwise an explicit future `?ep=N`
  // request at/after the next airing number gets the episode line. A
  // merely-missing list keeps the generic empty copy below.
  // Legacy `:episodeNumber` path param as a fallback request source.
  const pathEpNumber =
    episodeNumber !== undefined &&
    episodeNumber !== '' &&
    Number.isFinite(Number(episodeNumber))
      ? Number(episodeNumber)
      : null;
  const requestedEpNumber = (() => {
    try {
      const parsed = parseRequestedEpisode(routeSearch);
      if (typeof parsed === 'number') return parsed;
    } catch {
      // fall through to the path param below
    }
    return pathEpNumber;
  })();
  const titleUnreleased = isUnreleasedStatus(animeInfo?.status);
  const movieUnreleased =
    titleUnreleased && isMovieFormat(animeInfo?.type);
  const maxListedEpNumber = episodes.reduce(
    (max, ep) => Math.max(max, Number(ep.number) || 0),
    0,
  );
  const releasingTitle =
    animeInfo?.status === 'Ongoing' || animeInfo?.status === 'RELEASING';
  const futureEpisodeRequested =
    !titleUnreleased &&
    requestedEpNumber !== null &&
    (nextEpisodenumber !== null && nextEpisodenumber !== undefined
      ? requestedEpNumber >= nextEpisodenumber
      : releasingTitle &&
        maxListedEpNumber > 0 &&
        requestedEpNumber > maxListedEpNumber);
  const currentEpisodeIndex = episodes.findIndex(
    (ep) => ep.id === currentEpisode.id,
  );
  const [languageChanged, setLanguageChanged] = useState(false);

  // Episode ratings (own, 1-10).
  // Transport = lib/episodeRatings (import-only): authed saves go to the
  // backend, guests keep LS `aniraku-episode-ratings-{animeId}`; after a
  // successful save the score push below fires for every CONNECTED sync
  // provider. Display = the `.watch-rating` row in the slot content.
  const [epRatings, setEpRatings] = useState<Record<number, number>>({});
  const [epRatingSaving, setEpRatingSaving] = useState(false);
  const [epRatingSaved, setEpRatingSaved] = useState(false);
  const epRatingSaveTimerRef = useRef<number | null>(null);

  const GoToHomePageButton = () => {
    const navigate = useNavigate();

    const handleClick = () => {
      navigate('/home');
    };

    return (
      <StyledHomeButton onClick={handleClick}>Go back Home</StyledHomeButton>
    );
  };
  // Stable genre key — the effect must not refire on every animeInfo update.
  const genreKey = React.useMemo(
    () => (Array.isArray(animeInfo?.genres) ? animeInfo.genres.join(',') : ''),
    [animeInfo?.genres],
  );
  // Aniraku returns direct HLS servers + 1-2 embed servers (FlixCloud
  // Yuta/Syota/Mike, type:"embed"). Embed is kept as fallback, never dropped.
  // The full server list also feeds the provider picker (multiple providers).
  // No Auto mode: the first direct server of the current lang is pre-selected.
  // Identity of the episode the pools below belong to — stamped on settle;
  // the player gate below refuses to boot off a different episode's list.
  const serverEpKey = `${animeId}:${Number(currentEpisode.number) || 0}`;

  // If the source pools never settle (backend unreachable or hanging), do
  // not leave the viewer on an endless loader. After 15s, turn the player
  // slot into the retry/error stage.
  useEffect(() => {
    const ready = !loading && serversSettled && poolEpKey === serverEpKey;
    if (ready) {
      setPlayerBootTimedOut(false);
      return;
    }
    const timer = window.setTimeout(() => setPlayerBootTimedOut(true), 15000);
    return () => window.clearTimeout(timer);
  }, [loading, serversSettled, poolEpKey, serverEpKey]);

  const poolsEmptyForEpisode =
    poolEpKey === serverEpKey &&
    serversSettled &&
    serversSub.length === 0 &&
    serversDub.length === 0;
  useEffect(() => {
    // GATED on infoResolved: by the time this runs, animeInfo (→ genreKey)
    // is final, so the ONE fetch already carries the genres. The old ungated
    // run fetched once bare and again when animeInfo landed — that mid-flight
    // pool swap re-resolved the selection and restarted playback.
    if (!infoResolved) return;
    let cancelled = false;
    // Episode changed → drop the previous episode's pools IMMEDIATELY so its
    // stale source URLs can never feed the new episode, and close the gate.
    if (lastServerFetchKeyRef.current !== serverEpKey) {
      lastServerFetchKeyRef.current = serverEpKey;
      setServersSub([]);
      setServersDub([]);
      setServersSettled(false);
      setPoolEpKey('');
    }
    // Placeholder episode (list not resolved yet) — the /servers fan-out is
    // the slowest call in the app; never spend it on the wrong episode.
    if (!animeId || !currentEpisode.number || !episodeResolved) {
      setPoolEpKey(serverEpKey);
      setServersSettled(true);
      return;
    }
    const loadServers = async () => {
      // Ground-truth observations for lib/audioTracks: did each language's
      // pool actually return servers for this episode? The counts NEVER
      // invent rows — an unobserved language simply stays unknown.
      let observedSub = false;
      let observedDub = false;
      try {
        const ep = Number(currentEpisode.number);
        const id = Number(animeId);
        // Track counts (fast endpoint, locally cached) leave together with
        // the current-language fan-out; their answer gates whether the dub
        // call happens at all. priority=true bypasses the card-rail queue.
        const trackTask = animeId
          ? ensureTrackCounts(String(animeId), ANIRAKU_API_BASE, {
              priority: true,
              force: serverRetry > 0 && poolsEmptyForEpisode,
            }).catch(() => null)
          : Promise.resolve(null);

        // BOTH language fan-outs leave at once (no waiting for the sub
        // result): the visible player applies the current language's pool
        // the moment it settles, and the other pool applies whenever it
        // lands. A slow provider on one side never delays the other.
        const firstPromise = fetchAnirakuServers(
          id,
          ep,
          language,
          genreKey || undefined,
        ).catch((e) => {
          console.error('Error fetching Aniraku servers:', e);
          return [];
        });

        // The dub-skip decision needs only the /track answer (fast) — not
        // the sub result. A language with no proven releases is never
        // called: when this device has a recent pool observation proving
        // the dub track is absent through this episode, the slowest
        // /servers fan-out is skipped entirely. The 7-day TTL in
        // lib/audioTracks re-checks so a later dub release is picked up.
        await trackTask;
        const other = language === 'dub' ? 'sub' : 'dub';
        const dubProvenAbsent =
          other === 'dub' && animeId
            ? isDubProvenAbsent(String(animeId), ep)
            : false;
        const secondPromise = dubProvenAbsent
          ? Promise.resolve([])
          : fetchAnirakuServers(
              id,
              ep,
              other,
              genreKey || undefined,
            ).catch((e) => {
              console.error('Error fetching Aniraku servers:', e);
              return [];
            });

        const first = await firstPromise;
        if (!cancelled && Array.isArray(first)) {
          const clean = sanitizeServers(first);
          if (language === 'dub') {
            setServersDub(clean);
            observedDub = clean.length > 0;
          } else {
            setServersSub(clean);
            observedSub = clean.length > 0;
          }
        }
        const second = await secondPromise;
        if (!cancelled && Array.isArray(second)) {
          const clean = sanitizeServers(second);
          if (other === 'dub') {
            setServersDub(clean);
            observedDub = clean.length > 0;
          } else {
            setServersSub(clean);
            observedSub = clean.length > 0;
          }
        }
      } catch (error) {
        console.error('Error fetching Aniraku servers:', error);
      }
      // Both languages settled → stamp the episode key; the gate may now
      // open (the auto-select effect below resolves the selection first).
      if (!cancelled) {
        setPoolEpKey(serverEpKey);
        setServersSettled(true);
        // Record what the pools actually proved for this episode — the
        // whole-anime counts on this page, the episode list and the cards
        // all read from this store.
        if (animeId && currentEpisode.number) {
          recordAudioTrackEpisode(
            String(animeId),
            Number(currentEpisode.number),
            observedSub,
            observedDub,
          );
        }
      }
    };
    loadServers();
    return () => {
      cancelled = true;
    };
    // `language` is a dep: flipping Sub/Dub re-fetches so the other pool is
    // always present too (the missing dep left stale empty pools).
    // `serverRetry` re-runs the fetch on a manual re-check (empty pools for a
    // fresh release) — the key guard above keeps the pools, it just refetches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animeId, currentEpisode.number, genreKey, language, infoResolved, serverRetry]);

  // Both pools settled empty for this episode. The backend scrapes sources
  // asynchronously, so a direct Watch load often arrives before the scrape
  // finishes. Wait with escalating backoff and re-run the fan-out several
  // times (~25s total) before declaring the episode unavailable.
  useEffect(() => {
    if (!poolsEmptyForEpisode) {
      setEmptyPoolsWaiting(false);
      setEmptyPoolsAttempt(0);
      return;
    }
    if (emptyPoolsAttempt >= 4) {
      setEmptyPoolsWaiting(false);
      return;
    }
    setEmptyPoolsWaiting(true);
    // Backend scrape latency: give an empty pool 6s before the first
    // re-check, then 9s, 12s, 12s. The old 2.5s retry often re-asked before
    // the provider had answered, wasting the slow fan-out.
    const delay = Math.min(6000 + emptyPoolsAttempt * 3000, 12000);
    const timer = window.setTimeout(() => {
      setEmptyPoolsWaiting(false);
      setEmptyPoolsAttempt((n) => n + 1);
      setServerRetry((n) => n + 1);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [poolsEmptyForEpisode, emptyPoolsAttempt]);

  const servers = language === 'dub' ? serversDub : serversSub;
  const allServers = [...serversSub, ...serversDub];

  // Selection resolved from the `${lang}:${name}` key — pools never mix, so
  // Dub can't snap back to a same-named Sub server.
  const selectedServerObj = useMemo(() => {
    if (!selectedServer) return null;
    const idx = selectedServer.indexOf(':');
    const lang = idx > 0 ? selectedServer.slice(0, idx) : language;
    const name = idx > 0 ? selectedServer.slice(idx + 1) : selectedServer;
    const pool = lang === 'dub' ? serversDub : serversSub;
    return pool.find((s: any) => s?.name === name) ?? null;
  }, [selectedServer, serversSub, serversDub, language]);

  const firstEmbedUrl = (() => {
    // Playable embeds only (Aniraku parity): dead/expired-token/Kiwi-framed
    // sources were never selectable in the old app — picking one here left a
    // blank iframe and looked like the embed server had been "removed".
    const pick = (s: any) =>
      chooseBrowserPlayableEmbed(
        s?.sources ?? [],
        isBrowserPlayableEmbedSource,
      )?.url ?? '';
    if (selectedServerObj && serverIsEmbed(selectedServerObj)) {
      const chosen = pick(selectedServerObj);
      if (chosen) return chosen;
    }
    for (const s of [...servers, ...allServers]) {
      const chosen = pick(s);
      if (chosen) return chosen;
    }
    return '';
  })();

  // No Auto provider mode: always resolve to an explicit backend server.
  // Pre-select the first direct server of the current lang; re-resolve when
  // the episode changes and the stored key no longer exists.
  useEffect(() => {
    const list = language === 'dub' ? serversDub : serversSub;
    if (list.length === 0) return;
    const keyOf = (lang: string, s: any) => `${lang}:${s?.name}`;
    const stillThere = list.some(
      (s: any) => keyOf(language, s) === selectedServer,
    );
    if (selectedServer && stillThere) {
      // Reconcile the playback MODE with the (possibly refreshed) row — a
      // direct server that comes back embed-typed must flip the shell, and
      // vice versa, instead of leaving iframe/direct pointed at the wrong one.
      const srv = list.find((s: any) => keyOf(language, s) === selectedServer);
      if (srv) {
        const wantEmbed = serverIsEmbed(srv);
        if (wantEmbed && sourceType !== 'embed') setSourceType('embed');
        else if (!wantEmbed && sourceType === 'embed')
          setSourceType('default');
      }
      return;
    }
    const first =
      list.find((s: any) => !serverIsEmbed(s) && s?.name) ??
      list.find((s: any) => s?.name);
    if (first?.name) {
      setSelectedServer(keyOf(language, first));
      setSourceType(serverIsEmbed(first) ? 'embed' : 'default');
    }
  }, [serversSub, serversDub, language, selectedServer, sourceType]);

  // Language availability rule: once the pools settle for THIS episode, a
  // language with zero playable servers is not a real choice. If the
  // current language is empty but the other one isn't, flip playback to
  // it (marked via autoLangFallbackRef so the saved preference survives).
  // Both empty → stay put; the player owns the no-source state.
  useEffect(() => {
    if (poolEpKey !== serverEpKey || !serversSettled) return;
    const currentEmpty =
      language === 'dub' ? serversDub.length === 0 : serversSub.length === 0;
    const otherFull =
      language === 'dub' ? serversSub.length > 0 : serversDub.length > 0;
    if (currentEmpty && otherFull) {
      autoLangFallbackRef.current = true;
      setLanguage(language === 'dub' ? 'sub' : 'dub');
    }
  }, [poolEpKey, serverEpKey, serversSettled, serversSub, serversDub, language]);

  // Keep the iframe URL in sync whenever the embed path is active.
  useEffect(() => {
    if (
      sourceType === 'embed' ||
      sourceType === 'vidstreaming' ||
      sourceType === 'gogo'
    ) {
      if (firstEmbedUrl) setEmbeddedVideoUrl(firstEmbedUrl);
      // Embed guard: never keep a stale iframe URL — if the active embed
      // path resolves no playable embed source (episode/server change),
      // clear it so the shell renders empty instead of the previous
      // episode's player.
      else setEmbeddedVideoUrl('');
    }
  }, [sourceType, firstEmbedUrl]);

  // Direct-play override when the picker selects a specific HLS server.
  // useMemo + module-level EMPTY constants → stable identity across renders
  // (the old inline IIFE created fresh []/{} objects every render, which
  // re-triggered the Player source effect and restarted playback).
  const directOverride = useMemo(() => {
    if (!selectedServerObj || serverIsEmbed(selectedServerObj)) return null;
    const srcs = selectedServerObj.sources ?? [];
    const hls =
      srcs.find((x: any) => x?.type === 'hls' && x?.url) ??
      srcs.find((x: any) => x?.url);
    if (!hls?.url) return null;
    return {
      url: hls.url as string,
      // Keep the declared kind: proxied HLS URLs may carry no ".m3u8"
      // anywhere in the path, so URL sniffing alone misclassifies them.
      type: typeof hls.type === 'string' ? hls.type : undefined,
      subs: Array.isArray(hls.subtitles) ? hls.subtitles : EMPTY_SUBS,
      headers: selectedServerObj.headers ?? EMPTY_HEADERS,
    };
  }, [selectedServerObj]);

  // `${lang}:${name}` key — also updates the language + download link, and
  // flips default ↔ embed when the chosen server type differs.
  const handleSelectServer = useCallback(
    (key: string, serverLang: 'sub' | 'dub') => {
      if (!key) return;
      const idx = key.indexOf(':');
      const name = idx > 0 ? key.slice(idx + 1) : key;
      if (!name) return;
      setSelectedServer(key);
      // Manual pick is ground truth again — clear fallback display.
      setActiveServerKey(null);
      setAutoPlaying(false);
      setLanguage(serverLang);
      const pool = serverLang === 'dub' ? serversDub : serversSub;
      const srv = pool.find((s: any) => s?.name === name);
      if (!srv) return;
      if (serverIsEmbed(srv)) {
        setSourceType('embed');
      } else {
        setSourceType('default');
      }
    },
    [serversSub, serversDub],
  );

  // Player playing-source report → picker display truth. Silent by user
  // choice (no toast). Null key = stream matched no listed server.
  const handlePlayingSource = useCallback(
    (info: { key: string | null; lang: 'sub' | 'dub'; auto: boolean }) => {
      setActiveServerKey(info.key);
      setAutoPlaying(info.auto);
    },
    [],
  );

  // New episode → drop stale fallback display; the fresh discovery
  // re-reports the instant its first candidate applies.
  useEffect(() => {
    setActiveServerKey(null);
    setAutoPlaying(false);
  }, [animeId, currentEpisode.number]);

  // TODO SAVE TO LOCAL STORAGE NAVIGATED/CLICKED EPISODES
  // Single unified writer (lib/watchEvents): writes the suffixed AND the
  // unified `watched-episodes` stores together, stamps the per-episode
  // watch time, and advances the bookmark status. Returns false while
  // history recording is paused (freeze-everything semantics) — resume
  // keys (last-watched-*) stay ungated so playback position still resumes.
  // Series total is authoritative (AniList `episodes`, 0/unknown → null):
  // NEVER the loaded-list length — a truncated/ongoing list would derive
  // a false COMPLETED and export it to every provider.
  const updateWatchedEpisodes = (episode: Episode) => {
    if (!animeId) return;
    const seriesTotal =
      animeInfo && Number(animeInfo.totalEpisodes) > 0
        ? Math.floor(Number(animeInfo.totalEpisodes))
        : null;
    recordWatchEvent(animeId, episode, {
      totalEpisodes: seriesTotal,
    });
  };

  // Record the CURRENT episode on first genuine playback.
  // A direct-URL first visit never runs handleEpisodeSelect, so a first-ever
  // session uploaded nothing until a click or auto-next. Player calls this
  // once per episode load from its first `video:timeupdate` (t>0) — the same
  // trigger used for history, and never on mere page load, so pages you
  // never play are never marked watched. The embed path fires it from the
  // first postMessage progress (t>0). Routes through updateWatchedEpisodes
  // (the EpisodeList-style dual-write, `isHistoryPaused` gated), so the
  // flushHistorySync sees the anime; `publishHistoryNow` then pushes the row
  // immediately for signed-in users (guests no-op).
  const playbackRecordedKeyRef = useRef('');
  const handlePlaybackStarted = () => {
    if (!animeId || !currentEpisode.id) return;
    const key = `${animeId}:${currentEpisode.id}`;
    if (playbackRecordedKeyRef.current === key) return; // once per episode
    playbackRecordedKeyRef.current = key;
    updateWatchedEpisodes(currentEpisode);
    if (!isHistoryPaused()) {
      void publishHistoryNow().catch(() => {});
    }
  };

  // TODO UPDATES CURRENT EPISODE INFORMATION, UPDATES WATCHED EPISODES AND NAVIGATES TO NEW URL
  const handleEpisodeSelect = useCallback(
    async (selectedEpisode: Episode) => {
      setIsEpisodeChanging(true);
      setCurrentEpisode({
        id: selectedEpisode.id,
        number: selectedEpisode.number,
        image: selectedEpisode.image,
        title: selectedEpisode.title,
        description: selectedEpisode.description,
        imageHash: selectedEpisode.imageHash,
        airDate: selectedEpisode.airDate,
      });

      localStorage.setItem(
        LOCAL_STORAGE_KEYS.LAST_WATCHED_EPISODE + animeId,
        JSON.stringify({
          id: selectedEpisode.id,
          title: selectedEpisode.title,
          number: selectedEpisode.number,
        }),
      );
      // Selecting/navigating never marks watched — only genuine playback
      // does (handlePlaybackStarted on first timeupdate). Otherwise merely
      // browsing episodes inflates watch counts and exports full progress
      // for half-watched series.

      // Episode write: `/watch/{id}/{slug}?ep={N}` with REPLACE (the app's
      // `history.replaceState` + `setSearchParams({replace:true})` — never a
      // push, never the legacy 3-segment path).
      navigate(
        watchPathFor(
          { id: animeId ?? '', title: animeInfo?.title },
          selectedEpisode.number,
        ),
        { replace: true },
      );
      await new Promise((resolve) => setTimeout(resolve, 100));
      setIsEpisodeChanging(false);
    },
    [animeId, animeInfo, navigate],
  );

  // TODO AUTOPLAY BUTTON TOGGLE PROPS
  const handleEpisodeEnd = async () => {
    const nextEpisodeIndex = currentEpisodeIndex + 1;
    if (nextEpisodeIndex >= episodes.length) {
      console.log('No more episodes.');
      return;
    }
    handleEpisodeSelect(episodes[nextEpisodeIndex]);
  };

  // Episode nav — driven by the single `aniraku:shortcut` listener below
  // (another agent dispatches Shift+P/B/N as CustomEvents; the legacy
  // Shift+N/P document keydown handler was removed to avoid double-firing).
  const onPrevEpisode = () => {
    const prevIndex = currentEpisodeIndex - 1;
    if (prevIndex >= 0) {
      handleEpisodeSelect(episodes[prevIndex]);
    }
  };
  const onNextEpisode = () => {
    const nextIndex = currentEpisodeIndex + 1;
    if (nextIndex < episodes.length) {
      handleEpisodeSelect(episodes[nextIndex]);
    }
  };
  const toggleTheater = useCallback(
    () => setTheaterMode((value) => !value),
    [],
  );
  const toggleLights = useCallback(() => setLightsOn((value) => !value), []);

  // THE one `aniraku:shortcut` listener (contract: detail.action ∈
  // prev-ep | next-ep | theater | lights). Registered on mount, cleaned on
  // unmount; latest handlers are read through a ref so the listener never
  // goes stale and never fires twice.
  const shortcutHandlersRef = useRef({
    onPrevEpisode,
    onNextEpisode,
    toggleTheater,
    toggleLights,
  });
  useEffect(() => {
    shortcutHandlersRef.current = {
      onPrevEpisode,
      onNextEpisode,
      toggleTheater,
      toggleLights,
    };
  });
  useEffect(() => {
    const onShortcut = (event: Event) => {
      const detail = (event as CustomEvent<{ action?: string }>)?.detail;
      const handlers = shortcutHandlersRef.current;
      switch (detail?.action) {
        case 'prev-ep':
          handlers.onPrevEpisode();
          break;
        case 'next-ep':
          handlers.onNextEpisode();
          break;
        case 'theater':
          handlers.toggleTheater();
          break;
        case 'lights':
          handlers.toggleLights();
          break;
        default:
          break;
      }
    };
    window.addEventListener('aniraku:shortcut', onShortcut);
    return () => window.removeEventListener('aniraku:shortcut', onShortcut);
  }, []);

  // Own episode ratings
  // authed → backend (`GET /api/v1/anime/{id}/ratings`) with guest-merge on
  // login (server wins per-episode, guest-only uploads); guest → LS
  // `aniraku-episode-ratings-{animeId}`. Session identity resolves through
  // lib/sync's bridge (Info.tsx pattern) — no auth-hook import.
  useEffect(() => {
    if (!animeId) return;
    let cancelled = false;
    setEpRatings({});
    getSessionUserId()
      .then((userId) => {
        if (cancelled) return;
        if (userId) {
          // Merge any pre-login guest ratings, then show the union.
          mergeGuestRatingsOnLogin(animeId)
            .then((ratings) => {
              if (!cancelled) setEpRatings(ratings || {});
            })
            .catch(() => {
              fetchEpisodeRatings(animeId).then((ratings) => {
                if (!cancelled) setEpRatings(ratings || {});
              });
            });
        } else {
          if (!cancelled) setEpRatings(readGuestRatings(animeId));
        }
      })
      .catch(() => {
        // offline / unconfigured — no ratings to show
      });
    return () => {
      cancelled = true;
    };
  }, [animeId]);

  // Theater persistence: `aniraku:ui:theater` (legacy) + `aniraku:ui`
  // record `theaterMode` — both written, both read.
  useEffect(() => {
    localStorage.setItem('aniraku:ui:theater', JSON.stringify(theaterMode));
    try {
      const record = readUiRecord();
      record.theaterMode = theaterMode;
      localStorage.setItem('aniraku:ui', JSON.stringify(record));
    } catch {
      // Storage full/blocked — theater still works for this session.
    }
  }, [theaterMode]);

  // TODO SETS DEFAULT SOURCE TYPE AND LANGUGAE TO DEFAULT AND SUB
  // Legacy 'vidstreaming'/'gogo' stored prefs now mean 'embed' (kept fallback).
  useEffect(() => {
    const defaultSourceType = 'default';
    const defaultLanguage = 'sub';
    const storedSource =
      readStoredPref(
        getSourceTypeKey(animeId || ''),
        legacySourceTypeKey(animeId || ''),
      ) || defaultSourceType;
    setSourceType(
      storedSource === 'vidstreaming' || storedSource === 'gogo'
        ? 'embed'
        : storedSource,
    );
    setLanguage(
      readStoredPref(
        getLanguageKey(animeId || ''),
        legacyLanguageKey(animeId || ''),
      ) || defaultLanguage,
    );
  }, [animeId]);

  // Persist the language preference to localStorage (current + legacy
  // keys). Skipped once after an automatic fallback flip (see above) so a
  // single-language episode never rewrites the saved preference.
  useEffect(() => {
    if (autoLangFallbackRef.current) {
      autoLangFallbackRef.current = false;
      return;
    }
    localStorage.setItem(getLanguageKey(animeId), language);
    localStorage.setItem(legacyLanguageKey(animeId), language);
  }, [language, animeId]);

  //FETCHES ANIME DATA AND ANIME INFO AS BACKUP
  useEffect(() => {
    let isMounted = true;
    setInfoResolved(false); // re-arm the NSFW gate guard per title
    const fetchInfo = async () => {
      if (!animeId) {
        console.error('Anime ID is null.');
        setLoading(false);
        setInfoResolved(true); // nothing to gate — keep the old boot path
        return;
      }
      setLoading(true);
      try {
        const info = await fetchAnimeData(animeId);
        if (isMounted) {
          setAnimeInfo(info);
        }
        void fetchAnimeExtras(animeId)
          .then((extras) => {
            if (!isMounted) return;
            setAnimeInfo((prev: any) =>
              prev ? { ...prev, ...extras } : prev,
            );
          })
          .catch(() => {});
      } catch (error) {
        console.error(
          'Failed to fetch anime data, trying fetchAnimeInfo as a fallback:',
          error,
        );
        try {
          const fallbackInfo = await fetchAnimeInfo(animeId);
          if (isMounted) {
            setAnimeInfo(fallbackInfo);
            void fetchAnimeExtras(animeId)
              .then((extras) => {
                if (!isMounted) return;
                setAnimeInfo((prev: any) =>
                  prev ? { ...prev, ...extras } : prev,
                );
              })
              .catch(() => {});
          }
        } catch (fallbackError) {
          console.error(
            'Also failed to fetch anime info as a fallback:',
            fallbackError,
          );
        } finally {
          if (isMounted) setLoading(false);
        }
      } finally {
        // Settled (success, fallback success, or both failed): the NSFW
        // gate decision is now possible, so the player slot may boot.
        if (isMounted) setInfoResolved(true);
      }
    };

    fetchInfo();

    return () => {
      isMounted = false;
    };
  }, [animeId]);

  // TODO FETCHES ANIME EPISODES BASED ON LANGUAGE, ANIME ID AND UPDATES COMPONENTS
  useEffect(() => {
    let isMounted = true;
    const fetchData = async () => {
      setLoading(true);
      if (!animeId) {
        // Old code returned here with loading stuck at true forever.
        setLoading(false);
        return;
      }
      try {
        const animeData = await fetchAnimeEpisodes(animeId);
        if (isMounted) setEpisodesFailed(false);
        if (isMounted && animeData) {
          const transformedEpisodes = animeData
            .filter((ep: any) => String(ep.id).includes('-episode-'))
            .map((ep: any) => ({
              ...ep,
              // Aniraku ids are already `${animeId}-episode-${number}`;
              // keep the string id for watched-history compat.
              number: Number(ep.number),
              id: String(ep.id),
              title: ep.title,
              image: ep.image,
            }));
          setEpisodes(transformedEpisodes);
          // Episode resolution order: `?ep=N` from the query
          // string FIRST, then the legacy `:episodeNumber` path param, then
          // the saved-episode fallback for bare /watch/{id}[/slug] URLs.
          const queryEpisode = parseRequestedEpisode(window.location.search);
          const pathEpisode =
            episodeNumber !== undefined &&
            episodeNumber !== '' &&
            Number.isFinite(Number(episodeNumber))
              ? Number(episodeNumber)
              : null;
          const requestedEpisode = queryEpisode ?? pathEpisode;
          const navigateToEpisode = (() => {
            if (languageChanged) {
              const currentEpisodeNumber =
                Number(episodeNumber || currentEpisode.number);
              return (
                transformedEpisodes.find(
                  (ep: any) => Number(ep.number) === currentEpisodeNumber,
                ) || transformedEpisodes[transformedEpisodes.length - 1]
              );
            } else if (requestedEpisode !== null) {
              // Exact → closest ≤ requested → first; `latest` → last
              return resolveRequestedEpisode(
                transformedEpisodes,
                requestedEpisode,
              );
            } else {
              const savedEpisodeData = localStorage.getItem(
                LOCAL_STORAGE_KEYS.LAST_WATCHED_EPISODE + animeId,
              );
              const savedEpisode = savedEpisodeData
                ? JSON.parse(savedEpisodeData)
                : null;
              return savedEpisode
                ? transformedEpisodes.find(
                    (ep: any) => ep.number === savedEpisode.number,
                  ) || transformedEpisodes[0]
                : transformedEpisodes[0];
            }
          })();

          if (navigateToEpisode) {
            setCurrentEpisode({
              id: navigateToEpisode.id,
              number: navigateToEpisode.number,
              image: navigateToEpisode.image,
              title: navigateToEpisode.title,
              description: navigateToEpisode.description,
              imageHash: navigateToEpisode.imageHash,
              airDate: navigateToEpisode.airDate,
            });

            // Initial normalization: always land (or stay) on the
            // 2-segment + `?ep=N` format — replace, so a legacy 3-segment
            // deep link (`/watch/21/title/5`) rewrites to
            // `/watch/21/slug?ep=5` without adding a history entry.
            navigate(
              watchPathFor(
                { id: animeId, title: animeInfo?.title },
                navigateToEpisode.number,
              ),
              { replace: true },
            );
            setLanguageChanged(false); // TODO Reset the languageChanged flag after handling the navigation
          }
        }
      } catch (error) {
        console.error('Failed to fetch episodes:', error);
        // Definitive failure (the hook already retried timeouts/network
        // errors with backoff) — drive the retry UI, not "No episodes".
        if (isMounted) setEpisodesFailed(true);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    // TODO Last visited cache to order continue watching
    // Frozen while history recording is paused (freeze-everything
    // semantics): a paused visit must not reorder History / Continue
    // Watching or revive timestamps.
    const updateLastVisited = () => {
      if (isHistoryPaused()) return;
      if (!animeInfo || !animeId) return; // TODO Ensure both animeInfo and animeId are available

      const lastVisited = localStorage.getItem(
        LOCAL_STORAGE_KEYS.LAST_ANIME_VISITED,
      );
      const lastVisitedData = lastVisited ? JSON.parse(lastVisited) : {};
      lastVisitedData[animeId] = {
        timestamp: Date.now(),
        titleEnglish: animeInfo.title.english, // TODO Assuming animeInfo contains the title in English
        titleRomaji: animeInfo.title.romaji, // TODO Assuming animeInfo contains the title in Romaji
      };

      localStorage.setItem(
        LOCAL_STORAGE_KEYS.LAST_ANIME_VISITED,
        JSON.stringify(lastVisitedData),
      );
    };

    if (animeId) {
      updateLastVisited();
    }

    fetchData();

    return () => {
      isMounted = false;
    };
  }, [
    animeId,
    animeTitle,
    episodeNumber,
    navigate,
    language,
    languageChanged,
    currentEpisode.number,
    // Re-normalizes the URL once the media title loads so the slug in the
    // `?ep=N` writes matches the URL builder.
    animeInfo?.title,
    // Retry button: bumping the tick re-runs the whole fetch.
    episodeRetryTick,
  ]);

  // TODO UPDATE BACKGROUND IMAGE TO ANIME BANNER IF WIDTH IS UNDER 500PX / OR USE ANIME COVER IF NO BANNER FOUND
  useEffect(() => {
    if (!animeInfo || currentEpisode.id === '0') return;
    const updateBackgroundImage = () => {
      const episodeImage = currentEpisode.image;
      // mapAnilistMedia builds artwork as a ≤1-entry banner array, so the
      // old `artwork[3].img` ALWAYS threw a TypeError here and took the
      // whole page down — guard every link of the chain.
      const bannerImage =
        animeInfo.cover ||
        animeInfo.bannerImage ||
        animeInfo.artwork?.[3]?.img ||
        animeInfo.image ||
        '';
      if (episodeImage && episodeImage !== animeInfo.image) {
        const img = new Image();
        img.onload = () => {
          if (img.width > 500) {
            setSelectedBackgroundImage(episodeImage);
          } else {
            setSelectedBackgroundImage(bannerImage);
          }
        };
        img.onerror = () => {
          setSelectedBackgroundImage(bannerImage);
        };
        img.src = episodeImage;
      } else {
        setSelectedBackgroundImage(bannerImage);
      }
    };
    updateBackgroundImage();
  }, [animeInfo, currentEpisode]);

  // TODO UPDATES VIDEOPLAYER WIDTH WHEN WINDOW GETS RESIZED
  useEffect(() => {
    updateVideoPlayerWidth();
    const handleResize = () => {
      updateVideoPlayerWidth();
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [updateVideoPlayerWidth]);

  // TODO UPDATES EPISODE LIST MAX HEIGHT BASED ON VIDEO PLAYER CURRENT HEIGHT
  useEffect(() => {
    const updateMaxHeight = () => {
      if (videoPlayerContainerRef.current) {
        const height = videoPlayerContainerRef.current.offsetHeight;
        setMaxEpisodeListHeight(`${height}px`);
      }
    };
    updateMaxHeight();
    window.addEventListener('resize', updateMaxHeight);
    return () => window.removeEventListener('resize', updateMaxHeight);
  }, []);

  // TODO: persist the source-type preference to localStorage (current and
  // legacy keys).
  useEffect(() => {
    localStorage.setItem(getSourceTypeKey(animeId), sourceType);
    localStorage.setItem(legacySourceTypeKey(animeId), sourceType);
  }, [sourceType, animeId]);

  // Runtime SEO through useSeo: per-episode title/description/keywords,
  // canonical on the canonical domain (pathname strips ?ep=/server/language
  // query churn — per-episode whenever the route carries the number),
  // og/twitter image + video.episode type, and JSON-LD (VideoObject +
  // 4-level breadcrumb) with helper-managed cleanup.
  const { pathname: seoPathname } = useLocation();
  const watchSeoTitle =
    resolveDisplayTitle(animeInfo?.title) || 'Unknown Anime';
  const watchEpNum =
    Number(currentEpisode.number) ||
    (typeof requestedEpNumber === 'number' ? requestedEpNumber : 0) ||
    Number(episodeNumber) ||
    1;
  const watchImage = `https://img.anili.st/media/${animeId}`;
  // The /info function canonicalises to the slug form; point structured data
  // at that final URL rather than the bare id that immediately 301s.
  const watchInfoPath = animeInfo
    ? infoPath(animeId ?? 0, animeInfo.title)
    : `/info/${animeId}`;
  // One canonical watch page per series (episode selection stays in ?ep=).
  // This is the same slug algorithm the server uses, so no alternate slugs
  // survive client navigation.
  const watchCanonicalPath = animeInfo
    ? watchPathFor({ id: animeId ?? 0, title: animeInfo.title })
    : seoPathname;
  const watchEpisodePath = animeInfo
    ? watchPathFor(
        { id: animeId ?? 0, title: animeInfo.title },
        watchEpNum,
      )
    : seoPathname;
  useSeo({
    title: animeInfo
      ? `Watch ${watchSeoTitle} Episode ${watchEpNum} Online Free — Aniraku`
      : 'Anime — Aniraku',
    description: animeInfo
      ? `Watch ${watchSeoTitle} Episode ${watchEpNum} online for free on Aniraku. Stream in HD with subtitles and dub support.`
      : undefined,
    canonicalPath: watchCanonicalPath,
    image: watchImage,
    ogType: 'video.episode',
    jsonLd: animeInfo
      ? [
          {
            '@context': 'https://schema.org',
            '@type': 'VideoObject',
            name: `${watchSeoTitle} — Episode ${watchEpNum}`,
            description: `Watch ${watchSeoTitle} Episode ${watchEpNum} online on Aniraku. Free anime streaming with subtitles and dub support.`,
            thumbnailUrl: watchImage,
            embedUrl: `${SITE_URL}${watchEpisodePath}`,
            ...(animeInfo.duration
              ? { duration: `PT${animeInfo.duration}M` }
              : {}),
            interactionStatistic: {
              '@type': 'InteractionCounter',
              interactionType: 'https://schema.org/WatchAction',
            },
            provider: {
              '@type': 'Organization',
              name: 'Aniraku',
              url: SITE_URL,
            },
            isPartOf: {
              '@type': 'TVSeries',
              name: watchSeoTitle,
              url: `${SITE_URL}${watchInfoPath}`,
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
                name: watchSeoTitle,
                item: `${SITE_URL}${watchInfoPath}`,
              },
              {
                '@type': 'ListItem',
                position: 3,
                name: `Episode ${watchEpNum}`,
                item: `${SITE_URL}${watchEpisodePath}`,
              },
            ],
          },
        ]
      : undefined,
  });

  // "No episodes found" is reserved for a DEFINITIVE empty list — the fetch
  // succeeded but the anime genuinely has no episodes (unreleased content,
  // bare movies). The old 10s timer flagged the message while the fetch was
  // still in flight and the 15s axios timeout made any slow backend scrape
  // land here as a fake "No episodes found"; timeouts now surface through
  // `episodesFailed` (retry UI) instead. While `loading` is true the page
  // simply keeps its skeletons — however long the backend takes.
  useEffect(() => {
    if (!loading && !episodesFailed && episodes.length === 0) {
      setShowNoEpisodesMessage(true);
    } else {
      setShowNoEpisodesMessage(false);
    }
  }, [loading, episodes, episodesFailed]);

  // Save an episode rating.
  // authed → saveEpisodeRating (server); guest → LS `…-{animeId}`.
  // On success, push the AVERAGE of all episode ratings as the provider
  // anime score (providers only support anime-level scores) via the shared
  // providerSync helper (connected+configured predicate + status cache).
  const saveRating = useCallback(
    async (score: number) => {
      if (epRatingSaving || !animeId || !currentEpisode.number) return;
      const selectedScore = normalizeScore(score);
      if (selectedScore === null) return;
      const epNumber = Number(currentEpisode.number);
      setEpRatingSaving(true);
      setEpRatingSaved(false);
      const next = { ...epRatings, [epNumber]: selectedScore };
      setEpRatings(next);
      let ok = false;
      const userId = await getSessionUserId().catch(() => null);
      if (userId) {
        ok = await saveEpisodeRating(animeId, epNumber, selectedScore);
      } else {
        try {
          writeGuestRatings(animeId, next);
          ok = true;
        } catch {
          // storage unavailable
        }
      }
      if (ok) {
        const avg = averageRating(next);
        if (avg !== null) {
          void syncAverageScore(animeId, next).then(({ synced }) => {
            if (synced.length > 0) {
              showToast(
                syncedScoreMessage(
                  next,
                  epNumber,
                  selectedScore,
                  synced.map((p) => PROVIDER_LABELS[p] ?? p),
                ),
                { type: 'success' },
              );
            }
          });
        }
      }
      setEpRatingSaving(false);
      setEpRatingSaved(true);
      if (epRatingSaveTimerRef.current !== null) {
        window.clearTimeout(epRatingSaveTimerRef.current);
      }
      epRatingSaveTimerRef.current = window.setTimeout(
        () => setEpRatingSaved(false),
        2000,
      );
    },
    [epRatingSaving, epRatings, animeId, currentEpisode.number],
  );

  // Player gate + loading-shell lifecycle. Hooks live here, before the NSFW
  // early return, so every render calls them in the same order.
  const gatePool = language === 'dub' ? serversDub : serversSub;
  const serverGateOpen =
    poolEpKey === serverEpKey &&
    serversSettled &&
    (Boolean(selectedServerObj) || !gatePool.some((s: any) => s?.name));
  const serversEmptyForEpisode = poolsEmptyForEpisode;
  const playerGateOpen =
    !loading && infoResolved && serverGateOpen && !emptyPoolsWaiting;
  const playerPoster = currentEpisode.image || selectedBackgroundImage;
  // One readiness signal, deliberately deferred:
  // `onReady` (rVFC-presented frame) proves the video CAN show a frame,
  // but the shell must stay until the player's own poster is hidden —
  // fading on frame-ready alone exposed that bottom-cut poster as a
  // bare thumbnail. `onPosterHidden` (play / first pointer contact /
  // settings) is the safe moment: by then a frame is presented behind
  // the shell, so the shell's single opacity fade reveals it directly.
  // While the shell is alive its poster is the ONLY poster (the
  // player's native layer is suppressed), so there is never a second,
  // differently-cropped copy of the same still on screen.
  const pendingReadyRafRef = useRef<number[]>([]);
  const handlePlayerReady = useCallback(() => {
    const first = window.requestAnimationFrame(() => {
      const second = window.requestAnimationFrame(() => setPlayerReady(true));
      pendingReadyRafRef.current.push(second);
    });
    pendingReadyRafRef.current.push(first);
  }, []);
  useEffect(
    () => () => {
      pendingReadyRafRef.current.forEach((id) => window.cancelAnimationFrame(id));
      pendingReadyRafRef.current = [];
    },
    [],
  );

  // Warm the browser cache for the placeholder/player artwork the moment it
  // is known, so the loading shell shows the episode still immediately and
  // the hand-off to the live player's own poster layer never flashes black
  // while the image decodes. The EpisodeList uses the same URL, so this also
  // reuses — and warms — the grid's lazy thumbnails.
  useEffect(() => {
    if (!playerPoster) return;
    const warm = new Image();
    warm.decoding = 'async';
    warm.onload = () => markPosterDecoded(playerPoster);
    warm.src = playerPoster;
    if (warm.complete && warm.naturalWidth > 0) {
      markPosterDecoded(playerPoster);
    }
  }, [playerPoster]);

  // A new episode/language/server re-arms the shell. The timeout is a
  // safety valve: if the source dies before a frame arrives, reveal the
  // player's own error/retry UI instead of covering it forever.
  const [playerShellVisible, setPlayerShellVisible] = useState(true);
  useEffect(() => {
    setPlayerReady(false);
    setPlayerShellVisible(true);
  }, [animeId, currentEpisode.id, language, selectedServer]);

  // Hand-off: the persistent shell crossfades out in one motion once the
  // native poster hides. It unmounts on the wrapper's transitionend; the
  // timer is the backstop for reduced-motion / hidden-tab cases where no
  // transition fires, and the 12s valve below covers a player that never
  // reaches either signal.
  useEffect(() => {
    if (!playerReady) return undefined;
    const timer = window.setTimeout(() => setPlayerShellVisible(false), 700);
    return () => window.clearTimeout(timer);
  }, [playerReady]);

  const handleShellFadeEnd = useCallback(
    (event: React.TransitionEvent<HTMLDivElement>) => {
      // Only the shell wrapper's own opacity fade ends the sequence.
      if (
        playerReady &&
        event.target instanceof Element &&
        event.target.classList.contains('watchPlayerLoadingShell')
      ) {
        setPlayerShellVisible(false);
      }
    },
    [playerReady],
  );

  // The fade trigger itself: native poster gone → start the dissolve.
  // `onReady` has already confirmed a presented frame, so this only
  // flips the shell into fading — no extra paint wait needed.
  const handlePosterHidden = useCallback(() => {
    setPlayerReady(true);
  }, []);

  useEffect(() => {
    if (!playerGateOpen || playerReady) return;
    const timer = window.setTimeout(() => setPlayerReady(true), 12000);
    return () => window.clearTimeout(timer);
  }, [playerGateOpen, playerReady]);

  // NSFW gate.
  // Hentai-genre title (isNsfw, genre rule) + NSFW preference OFF
  // (useNsfw default) → the page returns the gate INSTEAD of the player
  // row, so <Player> never mounts for the blocked title: no source fetch,
  // no keydown layer, no resume/first-play records — prevention, not a
  // post-boot overlay. The `infoResolved` hold above guarantees the gate
  // decision always precedes the player mount; flipping the setting
  // re-renders through useNsfw's shared state and lifts the gate live.
  // Copy: Info.tsx NsfwCard pattern (Open Settings → /profile/settings,
  // Go Back → /) with the Watch-specific paragraph.
  if (animeInfo && isNsfw(animeInfo) && !nsfwEnabled) {
    return (
      <WatchContainer className='nsfw-gate' style={{ padding: '80px 20px' }}>
        <NsfwGateCard>
          <div style={{ fontSize: 48, marginBottom: 16 }}>18+</div>
          <NsfwTitle>Mature Content</NsfwTitle>
          <NsfwText>
            This anime contains adult content. Enable NSFW content in your
            settings to view it.
          </NsfwText>
          <NsfwActions>
            <NsfwBtn to='/profile/settings'>Open Settings</NsfwBtn>
            <NsfwOutline to='/'>Go Back</NsfwOutline>
          </NsfwActions>
        </NsfwGateCard>
      </WatchContainer>
    );
  }

  // Whole-anime audio-track counts shown on the Sub/Dub pills and episode
  // list. Primary: the backend's /track endpoint (exact counts, cached by
  // lib/audioTracks — e.g. One Piece: sub 1180 / dub 1157, the real lag).
  // Fallback when the endpoint has no entry (missing): the AniList aired
  // count for subs once any pool proved subs exist, and pool observations
  // for dub. Local pool marks always raise the numbers — a fresher player
  // observation outranks a stale snapshot. A language that has not released
  // stays at 0 and its servers are never called (dub skip in loadServers).
  const airedEpisodeCount = (() => {
    const total = Math.floor(Number(animeInfo?.totalEpisodes) || 0);
    const next = animeInfo?.nextAiringEpisode;
    if (next && (next.airingAt ?? 0) > Math.floor(Date.now() / 1000)) {
      return Math.max((next.episode ?? 1) - 1, 0);
    }
    return total;
  })();
  const currentEpNumber = Number(currentEpisode.number) || 0;
  const loadingTitle = animeInfo
    ? resolveDisplayTitle(animeInfo.title)
    : undefined;
  const subEpisodeCount = Math.max(
    trackCounts.missing ? 0 : trackCounts.sub,
    serversSub.length > 0
      ? Math.max(airedEpisodeCount, currentEpNumber)
      : 0,
  );
  const dubEpisodeCount = Math.max(
    trackCounts.missing ? 0 : trackCounts.dub,
    serversDub.length > 0 ? currentEpNumber : 0,
  );

  const mediaSourceEl =
    animeInfo && animeInfo.status !== 'Not yet aired' ? (
      <MediaSource
        sourceType={sourceType}
        setSourceType={setSourceType}
        language={language}
        setLanguage={setLanguage}
        episodeId={watchEpNum.toString()}
        episodeTitle={currentEpisode.title}
        episodeAirDate={currentEpisode.airDate}
        episodeDescription={currentEpisode.description}
        serversSub={serversSub}
        serversDub={serversDub}
        selectedServer={selectedServer}
        onSelectServer={handleSelectServer}
        airingTime={
          animeInfo && animeInfo.status === 'Ongoing' ? countdown : undefined
        }
        nextEpisodenumber={nextEpisodenumber}
        totalEpisodes={episodes.length}
        subEpisodeCount={subEpisodeCount}
        dubEpisodeCount={dubEpisodeCount}
        episodeFiller={(currentEpisode as any)?.filler === true}
        anilistId={animeInfo?.id}
        titleSlug={canonicalAnimeSlug(animeInfo?.title, 'anime')}
        seriesTitle={
          animeInfo ? resolveDisplayTitle(animeInfo.title) : undefined
        }
        serversReady={poolEpKey === serverEpKey && serversSettled}
        activeServerKey={activeServerKey}
        autoPlaying={autoPlaying}
      />
    ) : null;

  // `.watch-rating` row — placed directly
  // under the current-episode meta bar (mediaSourceEl), matching Aniraku's
  // meta → rating order inside `watch-info`. Renders once the title is
  // known; `loading` is NOT part of the condition (it re-toggles on every
  // episode/language refetch and would flicker the row).
  const ratingRowEl = animeInfo ? (
    <WatchRatingRow>
      <span style={{ fontSize: 13, color: 'var(--global-text-muted)' }}>
        {epRatings[watchEpNum]
          ? `Rated ${epRatings[watchEpNum]}/10`
          : 'Rate this episode'}
      </span>
      <span
        role='group'
        aria-label='Episode rating'
        style={{ display: 'inline-flex', gap: 3 }}
      >
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            type='button'
            disabled={epRatingSaving}
            aria-label={`Rate ${n} out of 10`}
            title={`Rate ${n} out of 10`}
            onClick={() => saveRating(n)}
            style={{
              background: 'none',
              border: 'none',
              padding: 2,
              minWidth: 22,
              minHeight: 28,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              color:
                (epRatings[watchEpNum] || 0) >= n
                  ? '#fbbf24'
                  : 'var(--global-text-muted)',
              opacity: (epRatings[watchEpNum] || 0) >= n ? 1 : 0.35,
              fontSize: 14,
            }}
          >
            <FaStar size={14} />
          </button>
        ))}
      </span>
      {epRatingSaving && <RatingSpinner size={12} />}
      {epRatingSaved && (
        <span style={{ fontSize: 12, color: '#86efac' }}>Saved</span>
      )}
    </WatchRatingRow>
  ) : null;

  const commentsEl = animeInfo ? (
    <Comments
      loading={loading}
      mediaId={animeInfo.id}
      episodeNumber={watchEpNum}
      mediaFormat={animeInfo.type}
      mediaStatus={animeInfo.status}
      episodeCount={episodes.length}
      mediaType='anime'
    />
  ) : null;

  const episodeListEl = (
    <EpisodeListContainer
      className='episodeListFill'
      style={
        { '--ep-list-max': maxEpisodeListHeight } as React.CSSProperties
      }
    >
      {loading ? (
        <EpisodeListSkeleton />
      ) : (
        <EpisodeList
          animeId={animeId}
          episodes={episodes}
          selectedEpisodeId={currentEpisode.id}
          seriesTotalEpisodes={
            animeInfo && Number(animeInfo.totalEpisodes) > 0
              ? Math.floor(Number(animeInfo.totalEpisodes))
              : null
          }
          dubEpisodeCount={dubEpisodeCount}
          onEpisodeSelect={(episodeId: string) => {
            const episode = episodes.find((e) => e.id === episodeId);
            if (episode) {
              handleEpisodeSelect(episode);
            }
          }}
          /* Left rail: fill the sidebar's remaining height and scroll. */
          maxListHeight='100%'
        />
      )}
    </EpisodeListContainer>
  );

  // Now-playing control bar — title + EP position + prev/next.
  const nowPlayingEl =
    !showNoEpisodesMessage && !loading && episodes.length > 0 ? (
      <NowPlayingBar>
        <NowPlayingInfo>
          {watchLogo && !watchLogoFailed ? (
            <img
              className='watchNowLogo'
              src={watchLogo}
              alt={resolveDisplayTitle(animeInfo?.title)}
              onError={() => setWatchLogoFailed(true)}
            />
          ) : (
            <NowPlayingTitle>{watchSeoTitle}</NowPlayingTitle>
          )}
          <NowPlayingMeta>
            {`Episode ${watchEpNum} of ${episodes.length}`}
            {animeInfo?.type ? ` · ${animeInfo.type}` : ''}
          </NowPlayingMeta>
        </NowPlayingInfo>
        <NowPlayingActions>
          <Link
            to={`/info/${animeId}`}
            className='ghostButton watchDetailsButton'
            aria-label='Open series details'
          >
            Details
          </Link>
          <NowPlayingButton
            type='button'
            onClick={onPrevEpisode}
            disabled={currentEpisodeIndex <= 0}
            aria-label='Previous episode'
          >
            ‹ Previous
          </NowPlayingButton>
          <NowPlayingButton
            type='button'
            onClick={onNextEpisode}
            disabled={currentEpisodeIndex >= episodes.length - 1}
            aria-label='Next episode'
          >
            Next ›
          </NowPlayingButton>
        </NowPlayingActions>
      </NowPlayingBar>
    ) : null;

  const playerEl = (
    <VideoPlayerContainer
      id='player-container'
      ref={videoPlayerContainerRef}
      data-episode-changing={isEpisodeChanging}
    >
      {/* One loading shell for the whole boot: it is the same DOM node
          before and after the gate opens, sitting OVER the player
          (pointer-events: none) once the player mounts. The gate →
          player transition therefore never unmounts/remounts a poster or
          re-runs its fade; the player renders underneath it, and the
          shell leaves through one opacity crossfade once the native
          poster hides with a frame already presented beneath. */}
      {playerShellVisible && (
        <div
          className={`watchPlayerLoadingShell${
            playerReady ? ' is-fading' : ''
          }`}
          style={{
            transitionDelay: playerReady ? '0s' : undefined,
          }}
          onTransitionEnd={handleShellFadeEnd}
          aria-hidden={playerReady || undefined}
        >
          <PlayerLoading
            poster={playerPoster}
            title={loadingTitle}
            aspectRatio={theaterMode ? '21 / 9' : '16 / 9'}
            phase={
              playerReady
                ? 'playback'
                : !episodeResolved || loading
                  ? 'episodes'
                  : 'sources'
            }
          />
          <div
            className='watchPlayerLoadingMenuSpacer'
            aria-hidden='true'
          />
        </div>
      )}
      {/* Player boots only when: episodes are ready, the title detail has
          settled (infoResolved — the NSFW gate above always gets its
          decision first, so a blocked title never initializes the player),
          AND the server pools are stamped for THIS episode with a resolved
          selection (serverGateOpen). Without that third gate the player
          started on its own /stream discovery and the arriving Sub/Dub list
          then forced srcOverride onto it — the reported restart bug. */}
      {!playerGateOpen ? (
        playerBootTimedOut ? (
          <section className='watchErrorStage' aria-label='Playback starting slowly'>
            {selectedBackgroundImage ? (
              <img
                className='watchErrorArt'
                src={selectedBackgroundImage}
                alt=''
              />
            ) : null}
            <div className='watchErrorShade' />
            <div className='watchErrorContent'>
              <p className='watchErrorKicker'>Player</p>
              <h1>
                {animeInfo
                  ? resolveDisplayTitle(animeInfo.title)
                  : 'Playback is taking too long'}
              </h1>
              <p className='watchErrorCopy'>
                The source list has not answered yet. Check the backend
                connection or try again.
              </p>
              <div className='watchErrorActions'>
                <NoEpsRetryButton
                  type='button'
                  onClick={() => {
                    setPlayerBootTimedOut(false);
                    setServerRetry((n) => n + 1);
                  }}
                >
                  <FaRedo aria-hidden='true' /> Try again
                </NoEpsRetryButton>
                <Link to={`/info/${animeId}`} className='ghostButton'>
                  View series details
                </Link>
              </div>
            </div>
          </section>
        ) : null
      ) : futureEpisodeRequested ? (
        <UpcomingPanel role='status'>
          {selectedBackgroundImage ? (
            <UpcomingArt
              src={selectedBackgroundImage}
              alt=''
              aria-hidden='true'
            />
          ) : null}
          <UpcomingDim />
          <UpcomingContent>
            <img src='/no-source.svg' alt='' aria-hidden='true' />
            <UpcomingMessage>{UPCOMING_EPISODE_MESSAGE}</UpcomingMessage>
            {countdown && countdown !== 'Airing now or aired' ? (
              <UpcomingEta>Next episode airs in {countdown}.</UpcomingEta>
            ) : null}
          </UpcomingContent>
        </UpcomingPanel>
      ) : serversEmptyForEpisode ? (
        // Released episode whose server pools settled empty. Keep the
        // player-sized stage and give the viewer a clear retry.
        <section className='watchErrorStage' aria-label='Playback unavailable'>
          {selectedBackgroundImage ? (
            <img className='watchErrorArt' src={selectedBackgroundImage} alt='' />
          ) : null}
          <div className='watchErrorShade' />
          <div className='watchErrorContent'>
            <p className='watchErrorKicker'>
              {animeInfo?.type || 'Episode'} · Episode{' '}
              {watchEpNum}
            </p>
            <h1>
              {animeInfo
                ? resolveDisplayTitle(animeInfo.title)
                : 'Playback unavailable'}
            </h1>
            <p className='watchErrorCopy'>
              This episode’s source is still being prepared. Check again in a
              moment — the episode list is already loaded.
            </p>
            <div className='watchErrorActions'>
              <RecheckButton
                type='button'
                onClick={() => setServerRetry((n) => n + 1)}
              >
                Check again
              </RecheckButton>
              <Link to={`/info/${animeId}`} className='ghostButton'>
                View series details
              </Link>
            </div>
          </div>
        </section>
      ) : (
        // Composition: ONE Player owns both render modes — HLS chrome
        // (PlayerViewport) or the embedded FlixCloud iframe + control bar —
        // chosen inside the player from `embedded`/`embeddedUrl`.
        <>
        <Player
          animeId={Number(animeId)}
          episode={episodeResolved ? Number(currentEpisode.number) : 0}
          lang={(language as 'sub' | 'dub') || 'sub'}
          malId={animeInfo?.malId}
          banner={selectedBackgroundImage}
          poster={playerPoster}
          onReady={handlePlayerReady}
          suppressPoster={playerShellVisible && !playerReady}
          onPosterHidden={handlePosterHidden}
          srcOverride={directOverride?.url ?? null}
          srcOverrideType={directOverride?.type ?? null}
          subsOverride={directOverride?.subs ?? null}
          headersOverride={directOverride?.headers ?? null}
          onEpisodeEnd={handleEpisodeEnd}
          onPrevEpisode={onPrevEpisode}
          onNextEpisode={onNextEpisode}
          onPlaybackStart={handlePlaybackStarted}
          animeTitle={resolveDisplayTitle(animeInfo?.title)}
          animeTitleInfo={animeInfo?.title}
          hasPrev={currentEpisodeIndex > 0}
          hasNext={
            currentEpisodeIndex >= 0 &&
            currentEpisodeIndex < episodes.length - 1
          }
          lightsOn={lightsOn}
          embedded={sourceType !== 'default'}
          embeddedUrl={embeddedVideoUrl}
          aspectRatio={theaterMode ? '21/9' : '16/9'}
          serversSub={serversSub}
          serversDub={serversDub}
          selectedServer={selectedServer}
          onSelectServer={handleSelectServer}
          onPlayingSource={handlePlayingSource}
        />
        </>
      )}
    </VideoPlayerContainer>
  );

  return (
    <WatchContainer className={lightsOn ? 'dimmed-background' : undefined}>
      <LightsGlobalStyle />
      {lightsOn && (
        <div
          className='dimmed-overlay'
          role='presentation'
          onClick={() => setLightsOn(false)}
        >
          <span className='lights-dismiss-hint' aria-hidden='true'>
            Click anywhere or press Esc to turn the lights off
          </span>
        </div>
      )}
      {animeInfo &&
      animeInfo.status === 'Not yet aired' &&
      animeInfo.trailer ? (
        <div style={{ textAlign: 'center' }}>
          <strong>
            <h2>Time Remaining:</h2>
          </strong>
          {animeInfo &&
          animeInfo.nextAiringEpisode &&
          countdown !== 'Airing now or aired' ? (
            <p>
              <FaBell /> {countdown}
            </p>
          ) : (
            <p>Unknown</p>
          )}
          {animeInfo.trailer && (
            <IframeTrailer
              src={`https://www.youtube.com/embed/${animeInfo.trailer.id}`}
              allow='accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture'
              allowFullScreen
            />
          )}
        </div>
      ) : episodesFailed ? (
        <section className='watchErrorStage' aria-label='Playback unavailable'>
          <img
            className='watchErrorArt'
            src={
              selectedBackgroundImage ||
              animeInfo?.bannerImage ||
              animeInfo?.cover ||
              animeInfo?.image ||
              ''
            }
            alt=''
          />
          <div className='watchErrorShade' />
          <div className='watchErrorContent'>
            <p className='watchErrorKicker'>
              {animeInfo?.type || 'Episode'} · Episode{' '}
              {watchEpNum}
            </p>
            <h1>
              {animeInfo
                ? resolveDisplayTitle(animeInfo.title)
                : 'Playback unavailable'}
            </h1>
            <p className='watchErrorCopy'>
              The player is waiting for a streaming source. This is a backend
              connection issue, not a problem with the episode itself.
            </p>
            <div className='watchErrorActions'>
              <NoEpsRetryButton
                type='button'
                onClick={() => {
                  setEpisodesFailed(false);
                  setEpisodeRetryTick((tick) => tick + 1);
                }}
              >
                <FaRedo aria-hidden='true' /> Try again
              </NoEpsRetryButton>
              <Link to={`/info/${animeId}`} className='ghostButton'>
                View series details
              </Link>
              <Link to='/' className='ghostButton'>
                Home
              </Link>
            </div>
          </div>
        </section>
      ) : showNoEpisodesMessage ? (
        <NoEpsFoundDiv>
          <h2>
            {movieUnreleased
              ? 'This movie has not premiered yet'
              : titleUnreleased
                ? 'This anime has not started airing yet'
                : futureEpisodeRequested
                  ? 'That episode is not out yet'
                  : (
                    <>
                      No episodes found {':('}
                    </>
                  )}
          </h2>
          {(movieUnreleased || titleUnreleased || futureEpisodeRequested) && (
            <NoEpsMessage>
              {movieUnreleased
                ? UNRELEASED_MOVIE_MESSAGE
                : titleUnreleased
                  ? UNRELEASED_ANIME_MESSAGE
                  : UPCOMING_EPISODE_MESSAGE}
            </NoEpsMessage>
          )}
          <NoEpsImage>
            {noEpsArt && <img src={noEpsArt} alt='404 Error'></img>}
          </NoEpsImage>
          <GoToHomePageButton />
        </NoEpsFoundDiv>
      ) : (
        // Two-column watch shell: episode panel on the LEFT, player and
        // title information on the RIGHT. Stacks on narrow screens.
        <div className='watchShell'>
          {!showNoEpisodesMessage && (
            <aside
              className='watchEpisodeRail'
              aria-label='Episodes'
              data-open={episodeRailOpen ? 'true' : 'false'}
            >
              <div className='watchEpisodeRailHead'>
                <h2>Episodes</h2>
                <span>{episodes.length}</span>
                <button
                  type='button'
                  className='watchEpisodeToggle'
                  aria-expanded={episodeRailOpen}
                  aria-controls='watch-episode-list'
                  aria-label={episodeRailOpen ? 'Collapse episodes' : 'Expand episodes'}
                  onClick={() => setEpisodeRailOpen((open) => !open)}
                >
                  <svg
                    viewBox='0 0 24 24'
                    width='16'
                    height='16'
                    fill='none'
                    stroke='currentColor'
                    strokeWidth='2.2'
                    strokeLinecap='round'
                    strokeLinejoin='round'
                    aria-hidden='true'
                  >
                    <path d='m6 9 6 6 6-6' />
                  </svg>
                </button>
              </div>
              <div id='watch-episode-list' className='watchEpisodeRailBody'>
                {episodeListEl}
              </div>
            </aside>
          )}

          <div className='watchMain'>
            <div className='watchStage'>
              <WatchWrapper data-theater-mode={theaterMode ? 'true' : 'false'}>
                {!showNoEpisodesMessage && playerEl}
              </WatchWrapper>
              {!showNoEpisodesMessage && nowPlayingEl}
            </div>
            <div className='watchBelow'>
            <DataWrapper>
              <SourceAndData $videoPlayerWidth={videoPlayerWidth}>
                {mediaSourceEl}
                {ratingRowEl}
              </SourceAndData>
              {animeInfo && (
                <aside className='watchAbout'>
                  <img
                    className='watchAboutPoster'
                    src={animeInfo.image || animeInfo.cover}
                    alt=''
                    loading='lazy'
                  />
                  <div className='watchAboutContent'>
                    <p className='watchAboutKicker'>About this title</p>
                    <h2>{resolveDisplayTitle(animeInfo.title)}</h2>
                    <p className='watchAboutCopy'>
                      {(animeInfo.description || '')
                        .replace(/<[^>]+>/g, ' ')
                        .replace(/\s+/g, ' ')
                        .trim()
                        .slice(0, 360)}
                    </p>
                    <div className='watchAboutMeta'>
                      {animeInfo.type ? <span>{animeInfo.type}</span> : null}
                      {animeInfo.releaseDate ? (
                        <span>{animeInfo.releaseDate}</span>
                      ) : null}
                      {animeInfo.totalEpisodes ? (
                        <span>{animeInfo.totalEpisodes} episodes</span>
                      ) : null}
                      {animeInfo.rating ? (
                        <span>{Math.round(animeInfo.rating * 10)} / 100</span>
                      ) : null}
                    </div>
                  </div>
                </aside>
              )}
            </DataWrapper>
            {animeInfo && (
              <div className='watchRelated'>
                <AnimeDataList animeData={animeInfo} />
              </div>
            )}
            {commentsEl}
            </div>
          </div>
        </div>
      )}
    </WatchContainer>
  );
};

// Route-level error boundary with resetKey=pathname.
const Watch: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <WatchErrorBoundary
      resetKey={location.pathname}
      onGoHome={() => navigate('/home')}
    >
      <WatchInner />
    </WatchErrorBoundary>
  );
};

export default Watch;
