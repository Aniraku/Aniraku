import { useCallback, useEffect, useRef, useState } from 'react';
import HomemadeAppleUrl from './fonts/Homemade-Apple.woff2';
import ButterflyKidsUrl from './fonts/Butterfly-Kids.woff2';
import './PlayerStyles.css';
import { useAuth } from '../../../client/useAuth';
import { showToast } from '../../Toaster';
import { createTimelineHoverPreview } from '../lib/watchTimelineHover';
import { shouldPreferNativeHls } from '../lib/watchProviderPlayer';
import {
  isKiwiEmbedUrl,
  isSandboxBlockedEmbed,
} from '../lib/watchEmbedFallback';
import { type LinkableTitle } from '../../../utils/animePaths';
import {
  getHlsBufferPolicy,
  getHlsLoadPolicies,
  getHlsRequestCacheMode,
} from '../lib/watchBufferPolicy';
import {
  configureSegmentPool,
  createPooledFragLoader,
  prefetchSegments,
  resetSegmentPool,
} from '../../../lib/hlsPrefetch';
import {
  attemptSkipSegment,
  shouldShowManualSkipOverlay,
} from '../lib/skipOverlayPolicy';
// Recovery-position data sources (READ-ONLY consumption of the history
// layer): the sync engine owns the `watch_history` server reads, the
// watchHistory lib owns the documented local stores.
import {
  publishHistoryNow,
} from '../../../lib/sync';
import {
  LOCAL_HISTORY_KEYS,
  getEpisodeProgress,
  readLocalHistoryRows,
} from '../../../lib/watchHistory';
import { syncWatchProgress } from '../../../lib/providerSync';
import { PROVIDER_LABELS } from '../../../lib/sync';
import styled from 'styled-components';
import {
  fetchSkipTimes,
  fetchAnirakuStream,
  invalidateAnirakuStream,
  proxiedMediaUrl,
} from '../../../hooks/useApi';
import { playbackUrl } from '../../../lib/apiBase';
import anirakuLogo from '../../../assets/aniraku_logo.webp';
import { detectSubtitleType } from '../../../lib/subtitleType';
import { useSettings } from '../../../components/Profile/SettingsProvider';
import { TbPlayerTrackPrev, TbPlayerTrackNext } from 'react-icons/tb';
import { FaCheck } from 'react-icons/fa6';
import { RiCheckboxBlankFill } from 'react-icons/ri';
import { FaCheckCircle, FaRedo, FaStepForward, FaUndo } from 'react-icons/fa';

type ArtInstance = import('artplayer').default;
type HlsInstance = import('hls.js').default;

// Resume discard threshold (`RESUME_MIN_TIME = 30`): a stored position only
// restores playback when it is strictly greater than 30s; 0 / absent / short
// values are ignored. There is no near-end restart rule — a completed
// episode simply restores near its end.
const RESUME_MIN_TIME = 30;

// History-paused gate, matching Watch's isHistoryPaused (Player cannot
// import it: pages/Watch imports this module, so importing back would
// create a cycle). Reads the same
// `aniraku:watching` record and legacy `aniraku:watching:history-paused`
// key. Used by the ended-progress save.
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

const Button = styled.button`
  display: inline-flex;
  align-items: center;
  gap: 0.1rem;
  padding: 0.25rem;
  font-size: 0.8rem;
  color: var(--global-text-muted);
  cursor: pointer;
  background-color: var(--global-div-tr);
  border: none;
  border-radius: var(--global-border-radius);
  svg {
    margin-bottom: -0.1rem;
    color: inherit;
  }
  @media (max-width: 500px) {
    font-size: 0.7rem;
  }

  &:hover,
  &:focus-visible {
    color: var(--global-text);
    background-color: var(--global-div);
  }
  &:active {
    background-color: var(--global-div);
    transform: scale(0.9);
  }
  &:disabled {
    cursor: not-allowed;
    opacity: 0.4;
  }
  &.active {
    background-color: var(--primary-accent);
  }
`;

// Player chrome
// 16:9 black viewport around the ArtPlayer mount; $aspect lets theater mode
// stretch it to 21/9.
const PlayerViewport = styled.div<{ $aspect?: string }>`
  width: 100%;
  aspect-ratio: ${({ $aspect }) => $aspect ?? '16 / 9'};
  min-height: 12rem;
  position: relative;
  overflow: hidden;
  background-color: black;
  border-radius: var(--global-border-radius);

  > .player,
  > iframe {
    width: 100%;
    height: 100%;
  }
`;

const EmbeddedPlayerWrapper = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.75rem;

  .player-menu {
    position: static !important;
    width: 100%;
    z-index: 1;
  }
`;

const EmbeddedIframeWrapper = styled.div<{ $aspect?: string }>`
  position: relative;
  width: 100%;
  aspect-ratio: ${({ $aspect }) => $aspect ?? '16 / 9'};
  min-height: 12rem;
  background-color: black;
  overflow: hidden;
`;

const EmbeddedIframe = styled.iframe`
  width: 100%;
  height: 100%;
  display: block;
  border: none;
  border-radius: var(--global-border-radius);
  background-color: black;
  transform: translateZ(0);
  backface-visibility: hidden;
`;

type PlayerProps = {
  animeId: number;
  episode: number;
  lang?: 'sub' | 'dub';
  banner?: string;
  // Episode still used as the player's first frame / poster.
  poster?: string;
  // MAL id — used ONLY for AniSkip (episode skip times). Never for streaming.
  malId?: string | number;
  // Optional server-picker override: direct HLS URL (+ subs + headers) from
  // the user-selected Aniraku server. When set, /stream is not called.
  srcOverride?: string | null;
  // Source kind from the server pool. Proxied URLs carry no file extension,
  // so the player cannot infer HLS from the URL alone.
  srcOverrideType?: string | null;
  subsOverride?: { url: string; lang: string; label: string }[] | null;
  headersOverride?: Record<string, string> | null;
  onEpisodeEnd: () => Promise<void>;
  onPrevEpisode: () => void;
  onNextEpisode: () => void;
  // Fired once when playback genuinely starts for the
  // current episode (HLS: first `video:timeupdate` with t>0; embed: first
  // postMessage progress). Watch records the episode through its
  // EpisodeList-style dual-write history path — a direct-URL first visit
  // never runs handleEpisodeSelect, so without this a first-ever session
  // uploaded nothing until a click/auto-next.
  onPlaybackStart?: () => void;
  // Fires when the first video frame has been PRESENTED (rVFC where
  // available, loadeddata/canplay otherwise). Watch keeps its loading
  // shell over the player until this so the poster/control chrome never
  // disappears into a blank stage while ArtPlayer boots.
  onReady?: () => void;
  // Suppress the player's own poster layer while Watch's loading shell
  // is alive: two copies of the same still (shell + native, differently
  // cropped) is the duplicate-thumbnail glitch. The shell IS the poster.
  suppressPoster?: boolean;
  // Fires when the native poster layer has been hidden (video:play, first
  // pointer contact, or settings open). The shell crossfades on this
  // signal, not on frame-ready: between the two, the shell stays BEHIND
  // the native poster, so there is never a moment where only a bare,
  // bottom-cut thumbnail is visible.
  onPosterHidden?: () => void;
  animeTitle?: string;
  // Real title object behind the poster's /info link — feeds infoPathFor so
  // the slug matches Info.tsx's own infoPathFor(animeInfo) byte for byte.
  animeTitleInfo?: LinkableTitle;
  // Whether a previous/next episode exists — drives the epNav labels
  // (`EP n` / `Episode n` vs the `Prev` / `Next` fallbacks) + disabled state.
  hasPrev?: boolean;
  hasNext?: boolean;
  // "Lights" toggle state (owned by Watch — the button below only
  // dispatches `aniraku:shortcut` {action:'lights'}; Watch's single listener
  // performs the toggle).
  lightsOn?: boolean;
  // Composition: embedded (FlixCloud) servers render INSIDE Player as
  // an iframe + control bar instead of a sibling <EmbedPlayer> component.
  embedded?: boolean;
  embeddedUrl?: string;
  // Viewport aspect — theater mode stretches the frame to 21/9.
  aspectRatio?: string;
  // Server pools + active selection for KeyD/KeyS source cycling.
  // Watch owns these; Player reads them through a
  // render-assigned ref so the once-registered keydown never goes stale.
  serversSub?: any[];
  serversDub?: any[];
  selectedServer?: string;
  onSelectServer?: (key: string, serverLang: 'sub' | 'dub') => void;
  /**
   * Playing-source identity report (Watch#fallback display): fired whenever
   * applyCandidate swaps the playing URL — initial picks, error fallbacks
   * and the /stream-after-dead-override path. `key` is the matched
   * `${lang}:${name}` pool entry (null when the stream matches no listed
   * server); `auto` is true only for genuine error fallbacks, so Watch can
   * badge those without crying wolf on every fresh load.
   */
  onPlayingSource?: (info: {
    key: string | null;
    lang: 'sub' | 'dub';
    auto: boolean;
  }) => void;
};

type PlaybackCandidate = {
  url: string;
  type?: string;
  subs: { url: string; lang: string; label: string }[];
  headers: Record<string, string>;
  quality?: string;
  // `${lang}:${name}` of the Aniraku server this URL belongs to. Direct
  // server-pool candidates carry it explicitly; /stream candidates infer it
  // from a URL match. Used to exclude a dead server from later fallbacks.
  serverKey?: string | null;
};

type SkipTime = {
  interval: {
    startTime: number;
    endTime: number;
  };
  skipType: string;
};

type FetchSkipTimesResponse = {
  results: SkipTime[];
};

// Deduplicate subtitle tracks by (lang + normalized label): the stream API
// often returns the same track twice, and Vidstack builds track ids from
// lang (`:subtitles-english`) so duplicates collide.
function dedupeSubtitles(
  tracks: { url: string; lang: string; label?: string; type?: string }[],
): { url: string; lang: string; label: string; type?: string }[] {
  const seen = new Set<string>();
  return tracks
    .filter((t) => {
      const key = `${(t.lang || '').toLowerCase()}|${(t.label || '').trim().toLowerCase()}|${t.url}`;
      const langKey = `lang:${(t.lang || '').toLowerCase()}`;
      // Prefer dropping exact dupes first, then same-lang dupes (keep first).
      if (seen.has(key)) return false;
      if (seen.has(langKey)) return false;
      seen.add(key);
      seen.add(langKey);
      return true;
    })
    .map((t) => ({
      url: t.url,
      lang: t.lang,
      label: t.label ?? '',
      type: t.type,
    }));
}

// size              → percent scale of the 20px base (50%–200%)
// position          → pixel offset from the player bottom (0–400px)
// color             → text color, one of SUBTITLE_COLOR_OPTIONS
// outlineThickness  → 0–4 stroke weight
// outlineColor      → stroke color, one of SUBTITLE_COLOR_OPTIONS
// background        → caption box style
// font              → font family key, one of SUBTITLE_FONT_OPTIONS
export const SUBTITLE_PREFERENCES_LS_KEY = 'aniraku-subtitle-preferences-v1';
export const PLAYER_PREFERENCES_LS_KEY = 'aniraku-player-preferences-v1';

export interface SubtitlePreferences {
  track: string;
  size: string;
  color: string;
  outlineThickness: string;
  outlineColor: string;
  background: string;
  position: string;
  font: string;
  weight: string;
  opacity: string;
}

export const DEFAULT_SUBTITLE_PREFERENCES: SubtitlePreferences = Object.freeze({
  track: 'auto',
  size: '100',
  color: '#ffffff',
  outlineThickness: '4',
  outlineColor: '#000000',
  background: 'transparent',
  position: '100',
  font: 'helvetica',
  weight: '600',
  opacity: '100',
});

export const SUBTITLE_COLOR_OPTIONS = [
  { value: '#ffffff', label: 'White' },
  { value: '#d4d4d4', label: 'Light Gray' },
  { value: '#a3a3a3', label: 'Gray' },
  { value: '#5f5f5f', label: 'Dark Gray' },
  { value: '#000000', label: 'Black' },
  { value: '#ffe14d', label: 'Yellow' },
  { value: '#ffd700', label: 'Gold' },
  { value: '#ffa500', label: 'Orange' },
  { value: '#ff4d4d', label: 'Red' },
  { value: '#ff85a2', label: 'Pink' },
  { value: '#b57edc', label: 'Purple' },
  { value: '#61a5ff', label: 'Blue' },
  { value: '#4dd9ff', label: 'Cyan' },
  { value: '#4ade80', label: 'Green' },
];

export const SUBTITLE_BACKGROUND_OPTIONS = [
  { value: 'transparent', label: 'Transparent' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
];

export const SUBTITLE_FONT_OPTIONS = [
  { value: 'helvetica', label: 'Helvetica' },
  { value: 'arial', label: 'Arial' },
  { value: 'verdana', label: 'Verdana' },
  { value: 'tahoma', label: 'Tahoma' },
  { value: 'times-new-roman', label: 'Times New Roman' },
  { value: 'georgia', label: 'Georgia' },
  { value: 'courier-new', label: 'Courier New' },
  { value: 'homemade-apple', label: 'Homemade Apple' },
  { value: 'butterfly-kids', label: 'Butterfly Kids' },
];

export const SUBTITLE_SIZE_RANGE = [100, 50, 200, 5];
export const SUBTITLE_POSITION_RANGE = [100, 0, 400, 10];
export const SUBTITLE_OUTLINE_RANGE = [4, 0, 4, 1];

// Legacy preference keys (pre–player redesign) were named/valued differently.
// Migrate them in-place so old saves keep their intent.
export function normalizeSubtitlePreferences(stored: any): SubtitlePreferences {
  const legacySize: Record<string, string> = { small: '80', medium: '100', large: '130', xl: '160' };
  const legacyPosition: Record<string, string> = { bottom: '100', middle: '200', top: '300' };
  const legacyOutline: Record<string, string> = { soft: '3', strong: '4', none: '0' };
  const legacyFont: Record<string, string> = { system: 'helvetica', serif: 'georgia', mono: 'courier-new', rounded: 'verdana' };
  const legacyBackground: Record<string, string> = { none: 'transparent', solid: 'dark' };
  const isHex = (value: any) => /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(value || ''));
  const numeric = (value: any, fallback: string, min: number, max: number) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? String(Math.min(max, Math.max(min, parsed))) : fallback;
  };
  const size = legacySize[stored?.size] || numeric(stored?.size, '100', 50, 200);
  const position = legacyPosition[stored?.position] || numeric(stored?.position, '100', 0, 400);
  const outlineThickness = legacyOutline[stored?.outline] || numeric(stored?.outlineThickness, '4', 0, 4);
  return {
    ...DEFAULT_SUBTITLE_PREFERENCES,
    ...(stored && typeof stored === 'object' ? stored : {}),
    size,
    position,
    outlineThickness,
    outlineColor: isHex(stored?.outlineColor) ? stored.outlineColor : '#000000',
    color: isHex(stored?.color) ? stored.color : '#ffffff',
    background:
      legacyBackground[stored?.background] ||
      (['transparent', 'dark', 'light'].includes(stored?.background) ? stored.background : 'transparent'),
    font:
      legacyFont[stored?.font] ||
      (SUBTITLE_FONT_OPTIONS.some((option) => option.value === stored?.font) ? stored.font : 'helvetica'),
  };
}

export function readCookie(name: string): string {
  try {
    const match = document.cookie.split('; ').find((entry) => entry.startsWith(`${name}=`));
    return match ? decodeURIComponent(match.slice(name.length + 1)) : '';
  } catch {
    return '';
  }
}

export function writeCookie(name: string, value: string): void {
  try {
    document.cookie = `${name}=${encodeURIComponent(value)}; Max-Age=31536000; Path=/; SameSite=Lax; Secure`;
  } catch {
    // Cookies can be disabled; localStorage remains the fallback.
  }
}

export interface PlayerPreferences {
  volume: number;
  muted: boolean;
  playbackRate: number;
  qualityMode: string | null;
  qualityTarget: number | null;
}

export function readPlayerPreferences(): PlayerPreferences {
  try {
    const raw = readCookie(PLAYER_PREFERENCES_LS_KEY) || localStorage.getItem(PLAYER_PREFERENCES_LS_KEY) || '{}';
    const stored = JSON.parse(raw);
    return {
      volume: Number.isFinite(Number(stored?.volume)) ? Math.max(0, Math.min(1, Number(stored.volume))) : 0.7,
      muted: Boolean(stored?.muted),
      playbackRate: Number.isFinite(Number(stored?.playbackRate))
        ? Math.max(0.5, Math.min(2, Number(stored.playbackRate)))
        : 1,
      qualityMode: stored?.qualityMode === 'auto' ? 'auto' : stored?.qualityMode === 'adaptive' ? 'adaptive' : null,
      // Accept any sane rendition height (144–4320), not a fixed 360–1080 ladder —
      // sources expose 1440p/2160p masters and the menu lists real levels.
      qualityTarget:
        Number.isFinite(Number(stored?.qualityTarget)) &&
        Number(stored.qualityTarget) >= 144 &&
        Number(stored.qualityTarget) <= 4320
          ? Number(stored.qualityTarget)
          : null,
    };
  } catch {
    return { volume: 0.7, muted: false, playbackRate: 1, qualityMode: null, qualityTarget: null };
  }
}

export function persistPlayerPreferences(preferences: PlayerPreferences): void {
  const serialized = JSON.stringify(preferences);
  writeCookie(PLAYER_PREFERENCES_LS_KEY, serialized);
  try {
    localStorage.setItem(PLAYER_PREFERENCES_LS_KEY, serialized);
  } catch {
    // Cookies are the primary persistence layer when storage is disabled.
  }
}

export function readSubtitlePreferences(): SubtitlePreferences {
  try {
    const stored = JSON.parse(localStorage.getItem(SUBTITLE_PREFERENCES_LS_KEY) || '{}');
    return normalizeSubtitlePreferences(stored);
  } catch {
    return { ...DEFAULT_SUBTITLE_PREFERENCES };
  }
}

export function persistSubtitlePreferences(preferences: SubtitlePreferences): void {
  try {
    localStorage.setItem(SUBTITLE_PREFERENCES_LS_KEY, JSON.stringify(preferences));
  } catch {
    // Storage can be disabled in private browsing; captions must still work.
  }
}

export function normalizeSubtitleType(url: string): string {
  const extension = String(url || '')
    .split('?')[0]
    .split('#')[0]
    .split('.')
    .pop()
    ?.toLowerCase();
  return extension === 'srt' || extension === 'ass' || extension === 'vtt' ? extension : 'vtt';
}

const subtitleTypeCache = new Map<string, string>();

/**
 * A proxied subtitle URL hides the extension, so the default is always
 * `vtt`. For those links, read the body once and detect the real format;
 * Artplayer trusts the declared type and will not convert a mislabeled
 * SRT/ASS file.
 */
async function resolveSubtitleType(url: string, fallback: string): Promise<string> {
  if (fallback !== 'vtt' || !url.includes('/api/v1/proxy')) return fallback;
  const cached = subtitleTypeCache.get(url);
  if (cached) return cached;
  try {
    const response = await fetch(url, {
      credentials: 'same-origin',
      // The proxy forwards Range; a small window is enough to identify the
      // format without pulling the whole file just to label it.
      headers: { range: 'bytes=0-255' },
    });
    if (response.ok) {
      const detected = detectSubtitleType(await response.text());
      if (detected) {
        subtitleTypeCache.set(url, detected);
        return detected;
      }
    }
  } catch {
    // Unreadable subtitle — keep the default and let the player try.
  }
  return fallback;
}

export interface SubtitleTrack {
  id: string;
  url: string;
  lang: string;
  label: string;
  type: string;
}

export function normalizeSubtitleTracks(subtitles: any): SubtitleTrack[] {
  const seen = new Set<string>();
  return (Array.isArray(subtitles) ? subtitles : [])
    .map((track: any, index: number) => {
      const url = String(track?.url || '').trim();
      if (!url || seen.has(url)) return null;
      seen.add(url);
      const lang = String(track?.lang || '')
        .trim()
        .toLowerCase();
      const label =
        String(track?.label || '').trim() ||
        (lang === 'en' || lang === 'eng' || lang === 'english'
          ? 'English'
          : lang === 'th'
            ? 'Thai'
            : lang === 'vi'
              ? 'Vietnamese'
              : lang === 'id'
                ? 'Indonesian'
                : lang
                  ? lang.toUpperCase()
                  : `Subtitle ${index + 1}`);
      const declared = String(track?.type || '').trim().toLowerCase();
      const type =
        declared === 'srt' || declared === 'ass' || declared === 'vtt'
          ? declared
          : normalizeSubtitleType(url);
      return { id: `${index}:${url}`, url, lang, label, type };
    })
    .filter(Boolean) as SubtitleTrack[];
}

export function getDefaultSubtitleTrack(tracks: SubtitleTrack[]): SubtitleTrack | null {
  return (
    tracks.find(
      (track) => /^(en|eng|english)(?:[-_].*)?$/i.test(track.lang) || /english/i.test(track.label),
    ) || tracks[0] || null
  );
}

export function getSubtitleStyle(preferences: SubtitlePreferences): Record<string, string> {
  const clampNumber = (value: any, fallback: number, min: number, max: number) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  };
  const sizePercent = clampNumber(preferences?.size, 100, 50, 200);
  const positionPx = clampNumber(preferences?.position, 100, 0, 400);
  const thickness = clampNumber(preferences?.outlineThickness, 4, 0, 4);
  const outlineColor = preferences?.outlineColor || '#000000';
  const color = preferences?.color || '#ffffff';
  const background = (
    {
      dark: 'rgba(0, 0, 0, 0.72)',
      light: 'rgba(255, 255, 255, 0.92)',
      transparent: 'transparent',
    } as Record<string, string>
  )[preferences?.background] || 'transparent';
  const fontFamily = (
    {
      helvetica: 'Helvetica, "Helvetica Neue", Arial, sans-serif',
      arial: 'Arial, "Helvetica Neue", sans-serif',
      verdana: 'Verdana, Geneva, sans-serif',
      tahoma: 'Tahoma, Geneva, sans-serif',
      'times-new-roman': '"Times New Roman", Times, serif',
      georgia: 'Georgia, "Times New Roman", serif',
      'courier-new': '"Courier New", Courier, monospace',
      'homemade-apple': '"Homemade Apple", cursive',
      'butterfly-kids': '"Butterfly Kids", cursive',
    } as Record<string, string>
  )[preferences?.font] || 'Helvetica, "Helvetica Neue", Arial, sans-serif';
  // Outline renders like the reference player: a solid colored stroke built
  // from -webkit-text-stroke plus layered shadows so non-WebKit browsers keep
  // a visible edge. Thickness 0 disables both.
  const strokeWidth = thickness > 0 ? (thickness * 0.45).toFixed(2) : null;
  const textShadow =
    thickness > 0
      ? [
          `0 0 ${thickness}px ${outlineColor}`,
          `0 0 ${thickness * 2}px ${outlineColor}`,
          `1px 1px ${outlineColor}`,
          `-1px -1px ${outlineColor}`,
          `1px -1px ${outlineColor}`,
          `-1px 1px ${outlineColor}`,
        ].join(', ')
      : 'none';
  return {
    top: 'auto',
    bottom: `${positionPx}px`,
    left: '4%',
    right: '4%',
    width: '92%',
    color,
    fontSize: `${Math.round((20 * sizePercent) / 100)}px`,
    fontFamily,
    fontWeight: preferences?.weight || '600',
    lineHeight: '1.35',
    backgroundColor: background,
    borderRadius: background === 'transparent' ? '0' : '5px',
    padding: background === 'transparent' ? '2px 0' : '4px 10px',
    WebkitTextStroke: strokeWidth ? `${strokeWidth}px ${outlineColor}` : 'unset',
    textShadow,
    opacity: `${clampNumber(preferences?.opacity, 100, 0, 100) / 100}`,
    boxSizing: 'border-box',
    textAlign: 'center',
    letterSpacing: ['homemade-apple', 'butterfly-kids'].includes(preferences?.font)
      ? '0.015em'
      : 'normal',
  };
}

export function applySubtitleStyle(art: any, preferences: SubtitlePreferences): void {
  const subtitle = art?.template?.$subtitle;
  if (!subtitle) return;
  const style = getSubtitleStyle(preferences);
  Object.assign(subtitle.style, style);
  subtitle.querySelectorAll('.art-subtitle-line').forEach((line: any) => {
    Object.assign(line.style, {
      color: style.color,
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      lineHeight: style.lineHeight,
      WebkitTextStroke: style.WebkitTextStroke,
      textShadow: style.textShadow,
      letterSpacing: style.letterSpacing,
    });
  });
}

export function safelyUpdateSubtitle(art: any): boolean {
  const subtitle = art?.subtitle;
  const textTrack = subtitle?.textTrack;
  // ArtPlayer 5.4 can temporarily expose a textTrack whose `cues` is null
  // while switching captions off or while a new source is loading. Its
  // Subtitle.update() calls Array.from(activeCues), which throws in that
  // state. Wait until the browser has populated the cue list.
  if (!subtitle?.update || !textTrack || textTrack.cues == null) return false;
  try {
    const pending = subtitle.update();
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    return true;
  } catch {
    return false;
  }
}

export function escapeHtml(value: any): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Settings-row icons — exact Material Design filled paths (24×24 grid) so
// every glyph renders identically crisp at any DPI. Auto Skip / Auto Next /
// Subtitle Settings / Quality share the classic "tune" sliders icon from the
// reference build.
export const SETTING_ICON_PLAY_SPEED = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" style="width:100%;height:100%" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polygon points="10 8 16 12 10 16 10 8"/></svg>`;
export const SETTING_ICON_ASPECT_RATIO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" style="width:100%;height:100%" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 3 9 15"/><rect width="12" height="12" x="3" y="3" rx="1"/><rect width="9" height="9" x="12" y="12" rx="2"/></svg>`;
export const SETTING_ICON_CAPTIONS = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" style="width:100%;height:100%" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="14" x="3" y="5" rx="2" ry="2"/><path d="M7 15h4M15 15h2M7 11h2M13 11h4"/></svg>`;
export const SETTING_ICON_TUNE = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" style="width:100%;height:100%" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19v-4"/><path d="M12 19v-9"/><path d="M19 19V5"/></svg>`;
// Invisible spacer that keeps slider rows on the same label grid as every
// other row, without drawing a decorative gear inside the sub-menu.
export const SETTING_ICON_BLANK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" style="width:100%;height:100%"></svg>`;

// Material Design "photo_camera" glyph — shared by the icons config and the
// custom screenshot control (see createScreenshotCapture below).
export const SCREENSHOT_ICON = `<svg xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 -960 960 960" width="24px" style="width:100%;height:100%" fill="currentColor"><path d="M480-260q75 0 127.5-52.5T660-440q0-75-52.5-127.5T480-620q-75 0-127.5 52.5T300-440q0 75 52.5 127.5T480-260Zm0-80q-42 0-71-29t-29-71q0-42 29-71t71-29q42 0 71 29t29 71q0 42-29 71t-71 29ZM160-120q-33 0-56.5-23.5T80-200v-480q0-33 23.5-56.5T160-760h126l74-80h240l74 80h126q33 0 56.5 23.5T880-680v480q0 33-23.5 56.5T800-120H160Zm0-80h640v-480H638l-73-80H395l-73 80H160v480Zm320-240Z"/></svg>`;

// Full-buffer cache indicator: paints every
// video.buffered range into the progress bar as translucent segments. It reads
// video.buffered directly, so the same wiring covers hls.js/MSE and native
// loaders; segment keys are deduped and the DOM only updates inside a rAF
// frame. Returns a cleanup that unbinds and removes the layer.
function createFullBufferIndicator(
  video: HTMLVideoElement | null | undefined,
  container: Element | null | undefined,
): () => void {
  if (!video || !container) return () => {};
  const layer = document.createElement('div');
  layer.className = 'watch-buffer-indicator';
  layer.setAttribute('aria-hidden', 'true');
  container.appendChild(layer);
  let frame = 0;
  let lastKey = '';
  const draw = () => {
    frame = 0;
    const duration = Number(video.duration);
    if (!Number.isFinite(duration) || duration <= 0) {
      if (lastKey) {
        layer.innerHTML = '';
        lastKey = '';
      }
      return;
    }
    const buffered = video.buffered;
    let key = '';
    for (let index = 0; index < buffered.length; index += 1) {
      key += `${Math.round(buffered.start(index) * 10)},${Math.round(
        buffered.end(index) * 10,
      )};`;
    }
    if (key === lastKey) return;
    lastKey = key;
    let html = '';
    for (let index = 0; index < buffered.length; index += 1) {
      const start = buffered.start(index);
      const end = buffered.end(index);
      const left = Math.min(100, Math.max(0, (start / duration) * 100));
      const width = Math.min(
        100 - left,
        Math.max(0, ((end - start) / duration) * 100),
      );
      if (width < 0.25) continue;
      html += `<span class="watch-buffer-indicator-segment" style="left:${left}%;width:${width}%"></span>`;
    }
    layer.innerHTML = html;
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(draw);
  };
  const events = [
    'loadedmetadata',
    'progress',
    'timeupdate',
    'canplay',
    'playing',
    'seeked',
    'seeking',
  ];
  events.forEach((name) => video.addEventListener(name, schedule));
  schedule();
  return () => {
    events.forEach((name) => video.removeEventListener(name, schedule));
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    layer.remove();
  };
}

// Chapter segments on the progress bar: Intro │ Main episode │ Outro
// Data comes from the same skipSegmentsRef the auto-skip and hover layers
// read (AniSkip op/ed + provider windows) — chapters are DERIVED, not
// fetched. Null guards: no intro → Main starts at 0; no outro → Main runs to
// duration; neither → render nothing at all (a lone full-width "Main
// episode" bar would be noise). Corpus note: bundle has no
// progress-bar chapter UI at all (its only Intro/Outro strings are the
// "Auto Skip Intro/Outro" setting row and the shortcuts-popup row), so the
// labels follow the requested wording.
type ChapterSegment = {
  id: 'intro' | 'main' | 'outro';
  label: string;
  start: number;
  end: number;
};

type SkipWindows = {
  intro: { start: number; end: number } | null;
  outro: { start: number; end: number } | null;
};

function deriveChapterSegments(
  segments: SkipWindows | null | undefined,
  duration: number,
): ChapterSegment[] {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const clamp = (value: number) => Math.min(duration, Math.max(0, value));
  const normalize = (
    window: { start: number; end: number } | null | undefined,
  ) => {
    if (!window) return null;
    const start = clamp(Number(window.start));
    const end = clamp(Number(window.end));
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      return null;
    }
    return { start, end };
  };
  const intro = normalize(segments?.intro);
  const outro = normalize(segments?.outro);
  if (!intro && !outro) return [];

  const chapters: ChapterSegment[] = [];
  if (intro) {
    chapters.push({
      id: 'intro',
      label: 'Intro',
      start: intro.start,
      end: intro.end,
    });
  }
  const mainStart = intro ? intro.end : 0;
  const mainEnd = outro ? outro.start : duration;
  if (mainEnd > mainStart) {
    chapters.push({
      id: 'main',
      label: 'Main episode',
      start: mainStart,
      end: mainEnd,
    });
  }
  if (outro) {
    chapters.push({
      id: 'outro',
      label: 'Outro',
      start: outro.start,
      end: outro.end,
    });
  }
  return chapters;
}

/**
 * Overlay layer for the chapter spans, mounted into the same
 * `.art-control-progress-inner` stack as the buffer indicator. Decorative
 * boundary dividers are pointer-events:none; each segment start (>0) gets a
 * narrow transparent hit strip whose click seeks to THAT segment's start —
 * the rest of the bar keeps ArtPlayer's native click-to-position seek.
 * Hover labels come from the timeline tooltip (lib: body-level, escapes
 * this inner track's overflow:hidden clip, and now labels all three spans).
 * Returns { refresh, cleanup } so the [anirakuSkip] mirror effect can
 * redraw at every segment write/reset.
 */
function createChapterSegmentsLayer(
  video: HTMLVideoElement | null | undefined,
  container: Element | null | undefined,
  getSegments: () => SkipWindows,
): { refresh: () => void; cleanup: () => void } {
  if (!video || !container) {
    return { refresh: () => {}, cleanup: () => {} };
  }

  const layer = document.createElement('div');
  layer.className = 'watch-chapter-segments';
  layer.setAttribute('aria-hidden', 'true');
  container.appendChild(layer);

  const refresh = () => {
    const duration = Number(video.duration);
    layer.replaceChildren();
    if (!Number.isFinite(duration) || duration <= 0) return;
    const chapters = deriveChapterSegments(getSegments(), duration);
    if (!chapters.length) return; // hidden when no segments

    const drawnDividers = new Set<number>();
    for (const chapter of chapters) {
      const leftPercent = (chapter.start / duration) * 100;

      // Thin dividers at every chapter boundary (shared intro-end /
      // main-start boundaries deduped; the bar's own edges are implied).
      for (const boundary of [chapter.start, chapter.end]) {
        const percent = (boundary / duration) * 100;
        if (percent <= 0.01 || percent >= 99.99) continue;
        const bucket = Math.round(percent * 10);
        if (drawnDividers.has(bucket)) continue;
        drawnDividers.add(bucket);
        const divider = document.createElement('span');
        divider.className = 'watch-chapter-segment__divider';
        divider.style.left = `${percent}%`;
        layer.appendChild(divider);
      }

      // Narrow 14px seek strip centred on the segment START — clicks inside
      // it land exactly on the boundary; clicks anywhere else on the bar
      // fall through to ArtPlayer's native click-to-position seek. A start
      // of 0 is skipped (that's the bar's left edge — native seek already
      // gets you there).
      if (chapter.start > 0) {
        const hit = document.createElement('div');
        hit.className = 'watch-chapter-segment__hit';
        hit.dataset.chapter = chapter.id;
        hit.style.left = `calc(${leftPercent}% - 7px)`;
        // ArtPlayer seeks on mousedown — swallow it here so a boundary tap
        // is ONE seek, to the exact segment start, not to the cursor.
        hit.addEventListener('mousedown', (event) => {
          event.stopPropagation();
        });
        hit.addEventListener('touchstart', (event) => {
          event.stopPropagation();
        }, { passive: true });
        hit.addEventListener('click', (event) => {
          video.currentTime = Math.min(duration, Math.max(0, chapter.start));
          event.preventDefault();
          // One seek per click — ArtPlayer's own bar handler must not also run.
          event.stopPropagation();
        });
        layer.appendChild(hit);
      }
    }
  };

  const onMetadata = () => refresh();
  video.addEventListener('loadedmetadata', onMetadata);
  video.addEventListener('durationchange', onMetadata);
  refresh();

  return {
    refresh,
    cleanup: () => {
      video.removeEventListener('loadedmetadata', onMetadata);
      video.removeEventListener('durationchange', onMetadata);
      layer.remove();
    },
  };
}

/**
 * Hover frame preview: a hidden second <video> seeks to the hovered
 * timestamp and paints the frame into a small canvas above the seek bar —
 * the scrubbing filmstrip, without any backend sprite/VTT asset.
 *
 * Desktop pointers only ((hover:hover) + (pointer:fine) matchMedia gate):
 * touch scrubbing never spins up the second stream, so mobile bandwidth
 * and memory are untouched. The pipeline is built lazily on the first
 * hover, seeks are throttled with a trailing apply (the preview always
 * lands on the last hovered position), and the engine stays warm across
 * hovers — idle cost is ~0 because the tiny buffer only loads a fragment
 * when the hover position actually moves. Cleanup destroys the preview
 * hls.js session and removes every node/listener (called from
 * destroyPlayer alongside the other progress-bar layers).
 */
function createHoverFramePreview(options: {
  video: HTMLVideoElement | null | undefined;
  control: Element | null | undefined;
  root: Element | null | undefined;
  src: string;
  isHls: boolean;
  hlsLoader: Promise<unknown> | null;
  buildUrl: (url: string) => string;
}): () => void {
  const { video, control, root, src, isHls, hlsLoader, buildUrl } = options;
  if (!video || !control || !root || !src) return () => {};
  const hoverable =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  if (!hoverable) return () => {};

  let engineBuilt = false;
  let destroyed = false;
  let previewVideo: HTMLVideoElement | null = null;
  let wrap: HTMLDivElement | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let hlsInstance: { destroy: () => void; startLoad: (t?: number) => void } | null =
    null;
  let hlsStarted = false;
  let pendingSeekTime: number | null = null;
  let hideTimer: number | null = null;
  let trailingTimer: number | null = null;
  let lastAppliedAt = 0;
  // True only while the pointer is on the seek bar. Guards drawFrame: the
  // preview video's seeked event regularly lands after pointerleave (the
  // last throttled seek resolves late), and without this flag the canvas
  // would re-show itself and never hide.
  let pointerOnBar = false;
  const playerEl = control.closest('.art-video-player');

  const hidePreview = () => {
    if (hideTimer !== null) return;
    hideTimer = window.setTimeout(() => {
      hideTimer = null;
      wrap?.classList.remove('is-visible');
    }, 150);
  };

  const drawFrame = () => {
    if (destroyed || !previewVideo || !canvas) return;
    if (!pointerOnBar) return;
    // The auto-hidden chrome (idle) hides with .art-bottom — never paint
    // onto a faded-out player.
    if (!playerEl?.classList.contains('art-control-show')) return;
    if (previewVideo.readyState < 2 || !previewVideo.videoWidth) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    // Center-crop the frame to the canvas box (cover), like a thumbnail sprite.
    const srcW = previewVideo.videoWidth;
    const srcH = previewVideo.videoHeight;
    const boxRatio = canvas.width / canvas.height;
    const srcRatio = srcW / srcH;
    let sx = 0;
    let sy = 0;
    let sw = srcW;
    let sh = srcH;
    if (srcRatio > boxRatio) {
      sw = srcH * boxRatio;
      sx = (srcW - sw) / 2;
    } else {
      sh = srcW / boxRatio;
      sy = (srcH - sh) / 2;
    }
    ctx.drawImage(previewVideo, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    wrap?.classList.add('is-visible');
  };

  const buildEngine = () => {
    if (destroyed || engineBuilt) return;
    engineBuilt = true;
    previewVideo = document.createElement('video');
    previewVideo.className = 'watch-hover-preview-video';
    previewVideo.muted = true;
    previewVideo.playsInline = true;
    // auto: some data is buffered up front so the FIRST hover paints fast
    // instead of waiting a full fragment round-trip.
    previewVideo.preload = 'auto';
    previewVideo.setAttribute('aria-hidden', 'true');
    previewVideo.setAttribute('disablepictureinpicture', 'true');
    // No crossOrigin: the preview only DISPLAYS frames (drawImage taints
    // the canvas but nothing reads it back), so a missing CORS header must
    // not block the load the way it can for a fresh element request.
    previewVideo.addEventListener('seeked', drawFrame);
    previewVideo.addEventListener('loadeddata', drawFrame);
    root.appendChild(previewVideo);

    wrap = document.createElement('div');
    wrap.className = 'watch-hover-preview';
    wrap.setAttribute('aria-hidden', 'true');
    canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    wrap.appendChild(canvas);
    control.appendChild(wrap);

    if (isHls && hlsLoader) {
      void hlsLoader.then((mod) => {
        if (destroyed || !mod || !previewVideo) return;
        // The prewarm promise resolves to the hls.js CLASS itself
        // (import('hls.js').then(m => m.default ?? null)) — but cover the
        // raw-module shape too, or the constructor lookup stays undefined
        // and the preview engine never exists on HLS sources.
        const HlsModule = mod as { default?: unknown; isSupported?: () => boolean };
        const HlsCtor = ((HlsModule.default ?? mod) ?? null) as
          | (new (config: Record<string, unknown>) => {
              destroy: () => void;
              startLoad: (t?: number) => void;
              loadSource: (u: string) => void;
              attachMedia: (v: HTMLMediaElement) => void;
            })
          | null;
        const HlsBase = mod as { isSupported?: () => boolean };
        if (!HlsCtor || (HlsBase.isSupported && !HlsBase.isSupported())) return;
        const hls = new HlsCtor({
          autoStartLoad: false,
          // Prefetch the init segment while the manifest parses — shaves the
          // first-paint wait when the first hover lands.
          startFragPrefetch: true,
          // Lowest rendition: a 160×90 canvas needs ~nothing, and small
          // fragments are the difference between a snappy and a sluggish
          // first paint on far-from-buffered positions.
          startLevel: 0,
          maxBufferLength: 12,
          maxMaxBufferLength: 16,
          backBufferLength: 8,
        });
        // ABR would climb back to HD after the start level — cap it: the
        // preview never benefits from renditions above ~360p.
        (hls as unknown as { autoLevelCapping: number }).autoLevelCapping = 0;
        hls.loadSource(buildUrl(src));
        hls.attachMedia(previewVideo);
        hlsInstance = hls;
        // A seek requested before the engine existed (first hover racing
        // the module load) is replayed here so a single hover still paints.
        if (pendingSeekTime !== null) {
          const time = pendingSeekTime;
          pendingSeekTime = null;
          if (!hlsStarted) {
            hlsStarted = true;
            hls.startLoad(time);
          }
          try {
            previewVideo.currentTime = time;
          } catch {
            // metadata not ready yet — the next move reapplies
          }
        } else {
          // Warm the buffer around the CURRENT playhead: the position the
          // user is most likely to hover first already has a frame waiting.
          const seedTime = Number.isFinite(video.currentTime)
            ? Math.max(0, video.currentTime)
            : 0;
          hlsStarted = true;
          hls.startLoad(seedTime);
          try {
            previewVideo.currentTime = seedTime;
          } catch {
            // metadata not ready yet — the next move reapplies
          }
        }
      });
    } else {
      previewVideo.src = src;
    }
  };

  const applySeek = (time: number) => {
    if (destroyed || !previewVideo) return;
    lastAppliedAt = Date.now();
    try {
      if (hlsInstance) {
        if (!hlsStarted) {
          hlsStarted = true;
          hlsInstance.startLoad(time);
        }
        previewVideo.currentTime = time;
      } else if (isHls) {
        // Engine still loading (module import / manifest) — remember the
        // position; it is applied the moment the hls instance is ready.
        pendingSeekTime = time;
      } else {
        previewVideo.currentTime = time;
      }
    } catch {
      // seeking before metadata is fine — the next move reapplies
    }
  };

  const scheduleSeek = (time: number) => {
    if (destroyed) return;
    const elapsed = Date.now() - lastAppliedAt;
    if (elapsed >= 120) {
      applySeek(time);
      return;
    }
    if (trailingTimer !== null) window.clearTimeout(trailingTimer);
    trailingTimer = window.setTimeout(() => {
      trailingTimer = null;
      applySeek(time);
    }, 140 - Math.max(0, elapsed));
  };

  const onPointerMove = (event: Event) => {
    if (destroyed) return;
    const duration = Number(video.duration);
    if (!Number.isFinite(duration) || duration <= 0) return;
    const rect = control.getBoundingClientRect();
    if (!rect.width) return;
    const offset = (event as PointerEvent).clientX - rect.left;
    const ratio = Math.min(1, Math.max(0, offset / rect.width));
    pointerOnBar = true;
    if (hideTimer !== null) {
      window.clearTimeout(hideTimer);
      hideTimer = null;
    }
    buildEngine();
    if (!wrap) return;
    // Clamp inside the bar so the canvas never pokes past the player edge.
    wrap.style.left = `${Math.min(rect.width - 84, Math.max(84, offset))}px`;
    scheduleSeek(ratio * duration);
  };

  const onPointerLeave = () => {
    // Clear immediately: a seeked event from the trailing throttled seek
    // can land AFTER the hide timer and must not re-show the canvas.
    pointerOnBar = false;
    hidePreview();
  };

  control.addEventListener('pointermove', onPointerMove);
  control.addEventListener('pointerleave', onPointerLeave);
  // Build at startup (still desktop-pointers-only): module import, manifest
  // and init segment load happen invisibly BEFORE the first hover, so the
  // first hover paints from a warm buffer instead of a cold round-trip.
  buildEngine();

  return () => {
    destroyed = true;
    control.removeEventListener('pointermove', onPointerMove);
    control.removeEventListener('pointerleave', onPointerLeave);
    if (hideTimer !== null) window.clearTimeout(hideTimer);
    if (trailingTimer !== null) window.clearTimeout(trailingTimer);
    if (hlsInstance) {
      try {
        hlsInstance.destroy();
      } catch {
        // already torn down with the player
      }
      hlsInstance = null;
    }
    previewVideo?.removeEventListener('seeked', drawFrame);
    previewVideo?.removeEventListener('loadeddata', drawFrame);
    previewVideo?.remove();
    previewVideo = null;
    wrap?.remove();
    wrap = null;
    canvas = null;
  };
}

export function findOptionLabel(
  options: readonly { value: any; label: string }[],
  value: any,
): string | undefined {
  return options.find((option) => String(option.value) === String(value))?.label;
}

export function makeSubtitleSelectorSetting(
  name: string,
  label: string,
  key: keyof SubtitlePreferences,
  options: readonly { value: string; label: string }[],
  getPrefs: () => SubtitlePreferences,
  setPref: (key: string, value: string) => void,
) {
  return {
    name,
    width: 280,
    html: label,
    tooltip: findOptionLabel(options, getPrefs()[key]) || options[0]?.label || '',
    selector: options.map((option) => ({
      default: String(getPrefs()[key]) === String(option.value),
      html: escapeHtml(option.label),
      value: option.value,
    })),
    onSelect: (item: any) => {
      setPref(key, item.value);
      return findOptionLabel(options, item.value) || item.html;
    },
  };
}

export function makeSubtitleRangeSetting(
  name: string,
  label: string,
  key: keyof SubtitlePreferences,
  range: number[],
  format: (value: number) => string,
  getPrefs: () => SubtitlePreferences,
  setPref: (key: string, value: string) => void,
) {
  const current = () => {
    const parsed = Number(getPrefs()[key]);
    if (!Number.isFinite(parsed)) return range[0];
    return Math.min(range[2], Math.max(range[1], parsed));
  };
  return {
    name,
    width: 280,
    html: label,
    icon: SETTING_ICON_BLANK,
    range: [current(), range[1], range[2], range[3]],
    tooltip: format(current()),
    onChange: (item: any) => {
      const value = Number(item.range[0]) || 0;
      setPref(key, String(value));
      return format(value);
    },
    onRange: (item: any) => {
      const value = Number(item.range[0]) || 0;
      setPref(key, String(value));
      return format(value);
    },
  };
}

export function buildSubtitleStyleSettings(
  getPrefs: () => SubtitlePreferences,
  setPref: (key: string, value: string) => void,
) {
  return [
    makeSubtitleRangeSetting('subtitleSize', 'Font Size', 'size', SUBTITLE_SIZE_RANGE, (v) => `${v}%`, getPrefs, setPref),
    makeSubtitleRangeSetting(
      'subtitlePosition',
      'Position',
      'position',
      SUBTITLE_POSITION_RANGE,
      (v) => {
        // 0 = bottom of the player, 400 = top. A raw pixel value tells the
        // viewer nothing; pair it with the zone they are actually choosing.
        const zone =
          v <= 75
            ? 'Bottom'
            : v <= 175
              ? 'Lower third'
              : v <= 275
                ? 'Middle'
                : v <= 350
                  ? 'Upper third'
                  : 'Top';
        return `${zone} · ${v}px`;
      },
      getPrefs,
      setPref,
    ),
    makeSubtitleSelectorSetting('subtitleFont', 'Font Family', 'font', SUBTITLE_FONT_OPTIONS, getPrefs, setPref),
    makeSubtitleSelectorSetting('subtitleColor', 'Text Color', 'color', SUBTITLE_COLOR_OPTIONS, getPrefs, setPref),
    makeSubtitleSelectorSetting('subtitleBackground', 'Background', 'background', SUBTITLE_BACKGROUND_OPTIONS, getPrefs, setPref),
    makeSubtitleRangeSetting('subtitleOutlineThickness', 'Thickness', 'outlineThickness', SUBTITLE_OUTLINE_RANGE, (v) => `${v}`, getPrefs, setPref),
    makeSubtitleSelectorSetting('subtitleOutlineColor', 'Outline Color', 'outlineColor', SUBTITLE_COLOR_OPTIONS, getPrefs, setPref),
  ];
}

export function buildSubtitleSettingsSetting(
  getPrefs: () => SubtitlePreferences,
  setPref: (key: string, value: string) => void,
) {
  return {
    name: 'subtitleSettings',
    width: 280,
    html: 'Subtitle Settings',
    icon: SETTING_ICON_TUNE,
    selector: buildSubtitleStyleSettings(getPrefs, setPref),
  };
}

const UA = typeof navigator !== 'undefined' ? navigator.userAgent : '';
const IS_IOS = /iPad|iPhone|iPod/.test(UA) && !('MSStream' in window);
const IS_MOBILE =
  IS_IOS ||
  /Android/i.test(UA) ||
  /webOS|BlackBerry|IEMobile|Opera Mini|Mobile Safari/i.test(UA);
const IS_TV =
  /Smart-TV|Apple-TV|GoogleTV|AndroidTV|HbbTV|NetCast|VIERA|SMART-TV/i.test(UA);

const SEEK_SECONDS = 15;
// MSE reserves a fixed SourceBuffer quota (~150 MB in Chromium). Buffering
// the whole episode (the old 6-hour / 8 GiB profile) fills that quota and
// stalls playback with bufferFullError, so keep a generous but bounded
// forward buffer and a 90 s back buffer.
const HLS_CACHE_SECONDS = 60;
const HLS_CACHE_MAX_SECONDS = 120;
const HLS_CACHE_MAX_BYTES = 128 * 1024 * 1024;
const HLS_BACK_BUFFER_SECONDS = 90;
const HLS_PLAYBACK_CACHE = {
  maxBufferLength: HLS_CACHE_SECONDS,
  maxMaxBufferLength: HLS_CACHE_MAX_SECONDS,
  maxBufferSize: HLS_CACHE_MAX_BYTES,
  backBufferLength: HLS_BACK_BUFFER_SECONDS,
};

function seekVideoBy(art: ArtInstance | null, seconds: number): number | null {
  const video = art?.video;
  if (!video) return null;
  const duration =
    Number.isFinite(video.duration) && video.duration > 0
      ? video.duration
      : Infinity;
  const nextTime = Math.min(
    duration,
    Math.max(0, (video.currentTime || 0) + seconds),
  );
  video.currentTime = nextTime;
  return nextTime;
}

function seekControlHtml(direction: number): string {
  // Official Material Design "replay" / "forward" glyph geometry — the
  // seek amount sits optically centered in the ring on the player's UI
  // font stack for crisp rendering.
  const label = String(SEEK_SECONDS);
  const body =
    direction < 0
      ? 'M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z'
      : 'M12 5V1L17 6l-5 5V7c-3.31 0-6 2.69-6 6s2.69 6 6 6 6-2.69 6-6h2c0 4.42-3.58 8-8 8s-8-3.58-8-8 3.58-8 8-8z';
  return `<span class="watch-art-seek-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false" shape-rendering="geometricPrecision"><path d="${body}" fill="currentColor"/><text x="12" y="15.35" text-anchor="middle" font-family="-apple-system, 'Segoe UI', Roboto, Arial, sans-serif" font-size="6.6" font-weight="800" letter-spacing="-0.2" fill="currentColor">${label}</text></svg></span>`;
}

function prevEpisodeControlHtml(): string {
  // Exact Material Design "skip_previous" glyph — solid geometry: bar on
  // the left, triangle pointing into it.
  return `<span class="watch-art-prev-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false" width="22" height="22" shape-rendering="geometricPrecision"><path d="M6 6h2v12H6zm3.5 6l8.5 6V6z" fill="currentColor"/></svg></span>`;
}

function nextEpisodeControlHtml(): string {
  // Exact Material Design "skip_next" glyph — the mirrored twin: bar on
  // the right, triangle pointing into it.
  return `<span class="watch-art-next-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false" width="22" height="22" shape-rendering="geometricPrecision"><path d="M16 6h2v12h-2zM6 6v12l8.5-6z" fill="currentColor"/></svg></span>`;
}

function getQualityPresentation(value: unknown) {
  const raw = String(value ?? '').trim();
  const normalized = raw.toLowerCase();
  if (/2160|4k|uhd/.test(normalized)) {
    return { label: '4K', badge: 'Ultra HD', rank: 2160, key: '2160p', isAuto: false };
  }
  if (/1440|2k|qhd/.test(normalized)) {
    return { label: '1440p', badge: 'QHD', rank: 1440, key: '1440p', isAuto: false };
  }
  if (/1080|full.?hd|fhd/.test(normalized)) {
    return { label: '1080p', badge: 'Full HD', rank: 1080, key: '1080p', isAuto: false };
  }
  if (/720|hd/.test(normalized)) {
    return { label: '720p', badge: 'HD', rank: 720, key: '720p', isAuto: false };
  }
  if (/480/.test(normalized)) {
    return { label: '480p', badge: 'SD', rank: 480, key: '480p', isAuto: false };
  }
  if (/360/.test(normalized)) {
    return { label: '360p', badge: 'Low', rank: 360, key: '360p', isAuto: false };
  }
  if (/auto|adaptive|master|original|default/.test(normalized) || !raw) {
    return { label: 'Auto', badge: 'Adaptive', rank: 0, key: 'auto', isAuto: true };
  }
  return {
    label: raw.length > 12 ? `${raw.slice(0, 12)}…` : raw,
    badge: 'Source',
    rank: 0,
    key: normalized,
    isAuto: false,
  };
}

function qualityOptionHtml(
  presentation: ReturnType<typeof getQualityPresentation>,
): string {
  const badge = presentation.badge
    ? `<span class="watch-quality-badge">${escapeHtml(presentation.badge)}</span>`
    : '';
  return `<span class="watch-quality-option"><span class="watch-quality-name">${escapeHtml(presentation.label)}</span>${badge}</span>`;
}

// Presentation for a concrete manifest rendition height (e.g. 1080 →
// "1080p / Full HD"). Heights outside the well-known ladder keep a clean
// numeric label without the "Source" badge.
function getHeightPresentation(height: number) {
  const presentation = getQualityPresentation(`${Number(height)}p`);
  return presentation.rank > 0 ? presentation : { ...presentation, badge: '' };
}

// Row labels for the settings panel. Speeds render like the reference
// player: "0.5 / 0.8 / Normal / 1.3 / 1.5 / 2.0"; quality names collapse
// provider labels such as "1080P" to the familiar "1080p".
function playSpeedSettingLabel(rate: number): string {
  const numeric = Number(rate);
  if (!Number.isFinite(numeric) || numeric === 1) return 'Normal';
  return numeric.toFixed(1);
}

function qualitySettingLabel(entry: { label?: string; html?: string }): string {
  const label = String(entry?.label || entry?.html || '')
    .replace(/<[^>]*>/g, '')
    .trim();
  if (!label) return 'Auto';
  return label.replace(/(\d+)\s*p\b/gi, '$1p');
}

function syncArtPlayerSetting(
  art: ArtInstance | null,
  name: string,
  value: unknown,
  label?: string,
): void {
  const setting = art?.setting?.find?.(name);
  if (!setting) return;
  if (label) {
    // Only the gray value chip updates — the row keeps its fixed title
    // ("Captions", "Quality"…) so the menu never turns into a stack of
    // mismatched labels.
    setting.tooltip = label;
  }
  if (Array.isArray(setting.selector)) {
    setting.selector.forEach((option) => {
      const selected = String(option.value) === String(value);
      option.default = selected;
      const controlItem = option.$control_item || option.$item;
      if (controlItem) controlItem.classList.toggle('art-current', selected);
    });
    const selectedOption = setting.selector.find(
      (option) => String(option.value) === String(value),
    );
    if (selectedOption) {
      try {
        (art?.setting as { check?: (o: unknown) => void } | undefined)?.check?.(
          selectedOption,
        );
      } catch {
        // check() is best-effort
      }
    }
  }
}

function getHlsLevelLabel(level?: {
  height?: number;
  bitrate?: number;
}): string {
  const height = Number(level?.height || 0);
  const bitrate = Number(level?.bitrate || 0);
  if (height > 0) return `${height}p`;
  if (bitrate > 0) return `${Math.round(bitrate / 1000)}kbps`;
  return 'Source';
}

function selectLevelForQualityTarget(
  levels: Array<{ index: number; height: number; bitrate: number }>,
  targetHeight: number,
  maxBitrate = Infinity,
) {
  const usable = levels.filter((level) => Number(level?.height) > 0);
  if (!usable.length) return null;
  const target = Number(targetHeight);
  const underBudget = usable.filter((level) => {
    const bitrate = Number(level?.bitrate || 0);
    return bitrate <= 0 || bitrate <= Number(maxBitrate);
  });
  const candidates = underBudget.length ? underBudget : usable;
  // Rank by (1) at-or-under the requested height first, (2) closest to the
  // requested height, (3) higher bitrate as the final tie-break. The previous
  // comparator sorted distances in descending order, which silently picked
  // the FARTHEST rendition — choosing 1080p could pin 480p.
  return [...candidates].sort((a, b) => {
    const aHeight = Number(a.height);
    const bHeight = Number(b.height);
    const aUnderTarget = aHeight <= target;
    const bUnderTarget = bHeight <= target;
    if (aUnderTarget !== bUnderTarget) return aUnderTarget ? -1 : 1;
    return (
      Math.abs(aHeight - target) - Math.abs(bHeight - target)
    ) || (bHeight - aHeight);
  })[0];
}

// Ended-overlay actions: card-styled text buttons. Aniraku's var
// names lead; Aniraku's theme name then a literal cover other themes.
const navBtnStyle = {
  background: 'var(--bg-card, var(--global-card-bg, rgba(255,255,255,0.07)))',
  padding: '10px 18px',
  borderRadius: 8,
  color: 'var(--text-secondary, #cbd5e1)',
  textDecoration: 'none',
  fontSize: 13,
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  fontWeight: 500,
  minHeight: 44,
  border: '1px solid var(--border, rgba(255,255,255,0.16))',
  transition: 'all 0.15s',
  cursor: 'pointer',
};

export function Player({
  animeId,
  episode,
  lang = 'sub',
  banner,
  poster,
  malId,
  srcOverride,
  srcOverrideType,
  subsOverride,
  headersOverride,
  onEpisodeEnd,
  onPrevEpisode,
  onNextEpisode,
  onPlaybackStart,
  onReady,
  suppressPoster = false,
  onPosterHidden,
  animeTitle,
  hasPrev = true,
  hasNext = true,
  lightsOn = false,
  embedded = false,
  embeddedUrl = '',
  aspectRatio,
  serversSub = [],
  serversDub = [],
  selectedServer = '',
  onSelectServer,
  onPlayingSource,
}: PlayerProps) {
  // ── bridge state: embedded-iframe progress/ended machine
  // + single-transition lock so double-ended events can't stack auto-next.
  const [builtEmbeddedUrl, setBuiltEmbeddedUrl] = useState<string>('');
  const playbackTransitionRef = useRef(false);
  const playbackTransitionLockUntilRef = useRef(0);
  const iframeProgressRef = useRef({
    currentTime: 0,
    duration: 0,
    hasTriggeredEnd: false,
  });
  const { settings, setSettings } = useSettings();
  // Provider progress sync bridge (restored Aniraku syncWatchProgress):
  // video ended → `completed`, 60% threshold → `watching`. Fire-and-forget
  // with aggregated toasts; history-paused freezes provider pushes too.
  // (`watching` pushes throttle at 60s/episode inside lib/providerSync.)
  const pushProviderProgress = useCallback(
    (
      mode: 'completed' | 'watching',
      positionSeconds: number,
      durationSeconds: number,
    ) => {
      // The Auto Sync with AniList setting owns this bridge (default ON).
      if (!settings.autoSync) return;
      if (isHistoryPaused()) return;
      if (!animeId || !episode) return;
      const dur = Math.floor(Number(durationSeconds) || 0);
      if (dur <= 0) return;
      void syncWatchProgress({
        animeId,
        episode: Number(episode),
        progress: Math.floor(Number(positionSeconds) || 0),
        duration: dur,
        mode,
      })
        .then(({ synced }) => {
          if (synced.length > 0 && mode === 'completed') {
            showToast(
              `Progress synced to ${synced.map((p) => PROVIDER_LABELS[p] ?? p).join(' & ')}`,
              { type: 'success' },
            );
          }
        })
        .catch(() => {});
    },
    [animeId, episode, settings.autoSync],
  );
  const { isLoggedIn } = useAuth();
  const [src, setSrc] = useState<string>('');
  const [srcType, setSrcType] = useState<'hls' | 'mp4'>('hls');
  const [subTracks, setSubTracks] = useState<
    { url: string; lang: string; label: string; type?: string }[]
  >([]);
  const [streamHeaders, setStreamHeaders] = useState<Record<string, string>>(
    {},
  );
  // Playback fallback chain: every discovery records the selected server
  // first, then every other direct server in the SAME language, then the
  // /stream ladder. A dead server is remembered for this episode so the
  // fallback can never circle back to it; /stream's fresh signed URL is the
  // final last-resort path once the pool is exhausted.
  const candidatesRef = useRef<PlaybackCandidate[]>([]);
  const candidateIndexRef = useRef(-1);
  const overrideFailedRef = useRef(false);
  // Servers/URLs that failed during this episode attempt. Cleared only on
  // episode/language/manual server change or the Retry button — not by the
  // automatic fallback itself, which is what previously looped back to the
  // first server.
  const failedServerKeysRef = useRef(new Set<string>());
  const failedCandidateUrlsRef = useRef(new Set<string>());
  // Signed k-links expire. When every candidate dies, invalidate the
  // /stream cache and resolve a fresh set exactly once per episode; a
  // second total failure leaves the normal error path intact.
  const streamRefreshedRef = useRef(false);
  const fetchFnRef = useRef<() => void>(() => {});
  // No-source UI.
  // `streamRetry` rides the discovery effect's deps so the overlay's Retry
  // button re-runs the SAME /stream fetch path; `sourceFailed` flips when
  // that discovery errors or yields zero playable sources (HLS mode);
  // `embedMissing` covers embedded=true with an empty embeddedUrl —
  // grace-gated below so Watch's one-paint-late URL never flashes it.
  const [streamRetry, setStreamRetry] = useState(0);
  const [sourceFailed, setSourceFailed] = useState(false);
  const [embedMissing, setEmbedMissing] = useState(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [anirakuSkip, setAnirakuSkip] = useState<{
    intro?: { start: number; end: number };
    outro?: { start: number; end: number };
  }>({});
  // Human track labels + English default (mirrors Aniraku track picking).
  const prettySubLabel = (t: { url: string; lang: string; label: string }, i: number) => {
    if (t.label) return t.label;
    const lang = (t.lang || '').toLowerCase();
    if (['en', 'eng', 'english'].includes(lang)) return 'English';
    if (lang === 'th') return 'Thai';
    if (lang === 'vi') return 'Vietnamese';
    if (lang === 'id') return 'Indonesian';
    if (lang) return lang.toUpperCase();
    return `Subtitle ${i + 1}`;
  };
  const episodeNumber = String(episode);
  const episodeKey = `${animeId}-episode-${episode}`;
  const animeVideoTitle = animeTitle;

  const { autoPlay } = settings;
  // Settings-page AUTHORITY for auto-skip/auto-next (mission rule)
  // The `aniraku:settings` record (written by SettingsProvider + the Settings
  // page) is the SINGLE source of truth. Per-elsewhere local values (flat
  // `autoSkip`/`autoNext`, legacy `aniraku-auto-*`) never win — the old
  // mount-time `aniraku-auto-*` seed below was removed for this reason.
  // MISSING KEY = ON: a field absent from `record.settings` means "never
  // configured" → enabled. When the field is present, the reactive context
  // value (same record) wins, so both toggles stay live in both directions.
  const settingsToggleMissing = (field: 'autoSkip' | 'autoNext'): boolean => {
    try {
      const raw = localStorage.getItem('aniraku:settings');
      const stored = raw ? JSON.parse(raw)?.settings : null;
      return !(stored && typeof stored === 'object' && field in stored);
    } catch {
      // Unreadable record ≡ missing key → ON.
      return true;
    }
  };
  const autoSkip = settingsToggleMissing('autoSkip')
    ? true
    : settings.autoSkip;
  const autoNext = settingsToggleMissing('autoNext')
    ? true
    : settings.autoNext;

  // Stale-closure guards: callbacks/refs always see fresh
  // values even when registered once (bridge effect, media events).
  const onEpisodeEndRef = useRef(onEpisodeEnd);
  const autoNextRef = useRef(autoNext);
  useEffect(() => {
    onEpisodeEndRef.current = onEpisodeEnd;
    autoNextRef.current = autoNext;
  }, [onEpisodeEnd, autoNext]);

  // (Removed: the mount-time `aniraku-auto-skip`/`aniraku-auto-next` seed —
  // under the Settings-authority rule those legacy keys are per-elsewhere
  // values that must YIELD to the Settings record, so nothing reads or
  // writes them anymore. See `settingsToggleMissing` above.)

  // Caption fonts: inject the bundled @font-face rules once and warm both
  // faces so subtitle style changes apply without a reflow flash.
  useEffect(() => {
    const style = document.createElement('style');
    style.dataset.anirakuCaptionFont = 'custom-google-fonts';
    style.textContent = `
      @font-face {
        font-family: 'Homemade Apple';
        font-style: normal;
        font-weight: 400;
        font-display: swap;
        src: url('${HomemadeAppleUrl}') format('woff2');
      }
      @font-face {
        font-family: 'Butterfly Kids';
        font-style: normal;
        font-weight: 400;
        font-display: swap;
        src: url('${ButterflyKidsUrl}') format('woff2');
      }
    `;
    document.head.appendChild(style);
    document.fonts?.load('400 32px "Homemade Apple"');
    document.fonts?.load('400 32px "Butterfly Kids"');
    return () => style.remove();
  }, []);

  const artMountRef = useRef<HTMLDivElement | null>(null);
  const artInstanceRef = useRef<ArtInstance | null>(null);
  const hlsRef = useRef<HlsInstance | null>(null);
  const buildIdRef = useRef(0);
  const hlsPreloadPromiseRef = useRef<Promise<unknown> | null>(null);
  const bufferIndicatorCleanupRef = useRef<(() => void) | null>(null);
  const hoverPreviewCleanupRef = useRef<(() => void) | null>(null);
  const timelineHoverCleanupRef = useRef<{
    refresh: () => void;
    cleanup: () => void;
  } | null>(null);
  // Chapter-segment layer controller (Intro │ Main episode │ Outro) — same
  // { refresh, cleanup } shape as the hover layer above it.
  const chapterLayerRef = useRef<{
    refresh: () => void;
    cleanup: () => void;
  } | null>(null);
  const pendingResumeRef = useRef<number | null>(null);
  // Recovery-position bookkeeping: the token identifies the current episode
  // load (Aniraku keys its resume fetch on [animeId, epNumber]); the applied
  // flag enforces SEEK-ONCE per episode load so a late server row can never
  // yank a playing video or loop against the skip-mirror/chapter effects;
  // the instance token ties a live ArtPlayer build to its episode load so a
  // seed can only direct-seek an instance built for the same episode.
  const resumeTokenRef = useRef(0);
  const resumeAppliedRef = useRef(false);
  const instanceEpisodeTokenRef = useRef(0);
  // Resume countdown overlay.
  // `resumeTarget` mirrors the reference's `resumePos` (seconds; null =
  // hidden), `resumeCountdown` its `resumeCountdown` (3 → 0). The seed no
  // longer seeks silently: it opens the dialog, and the seek happens from
  // commitResume when the countdown hits zero or the user presses Resume.
  // "Start Over" dismisses WITHOUT a seek (reference semantics) — the seed
  // stays consumed (resumeAppliedRef) so no late server row can re-open it.
  const [resumeTarget, setResumeTarget] = useState<number | null>(null);
  const [resumeCountdown, setResumeCountdown] = useState(0);
  const resumeTargetRef = useRef<number | null>(null);
  const resumeIntervalRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );
  const clearResumeCountdown = useCallback(() => {
    if (resumeIntervalRef.current != null) {
      clearInterval(resumeIntervalRef.current);
      resumeIntervalRef.current = null;
    }
  }, []);
  // The one guarded seek (token + seek-once kept intact). Direct seek when
  // THIS episode's instance is live; otherwise hand the position to
  // pendingResumeRef for the build's readyState/`loadedmetadata` block —
  // the exact two paths the silent resume used.
  const commitResume = useCallback(
    (token: number) => {
      const seconds = resumeTargetRef.current;
      if (resumeTokenRef.current !== token || seconds == null) return;
      if (!(seconds > RESUME_MIN_TIME)) return;
      resumeAppliedRef.current = true; // SEEK-ONCE guard (see refs above)
      resumeTargetRef.current = null;
      clearResumeCountdown();
      setResumeTarget(null);
      setResumeCountdown(0);
      const video = artInstanceRef.current?.video;
      if (
        video &&
        video.readyState >= 1 &&
        instanceEpisodeTokenRef.current === token
      ) {
        try {
          video.currentTime = seconds;
        } catch {
          // Detached video — nothing to seek.
        }
      } else if (video && instanceEpisodeTokenRef.current === token) {
        // Metadata still loading when the countdown ends — seek the moment
        // it lands. Token-guarded; a detached/rebuilt element never fires
        // again, so this can never seek after destroy.
        video.addEventListener(
          'loadedmetadata',
          () => {
            if (resumeTokenRef.current !== token) return;
            try {
              video.currentTime = seconds;
            } catch {
              // Detached video — nothing to seek.
            }
          },
          { once: true },
        );
      } else {
        // Not built yet, or a stale instance is still mounted: the current
        // build's loadedmetadata block consumes this exactly once.
        pendingResumeRef.current = seconds;
      }
    },
    [clearResumeCountdown],
  );
  // "Start Over": drop the dialog, no seek.
  const dismissResume = useCallback(() => {
    resumeTargetRef.current = null;
    resumeAppliedRef.current = true; // decision consumed for this load
    clearResumeCountdown();
    setResumeTarget(null);
    setResumeCountdown(0);
  }, [clearResumeCountdown]);
  const sessionQualityTargetRef = useRef<number | null>(null);
  const subtitleSwitchGenerationRef = useRef(0);
  const subtitlePreferencesRef = useRef<SubtitlePreferences>(
    readSubtitlePreferences(),
  );
  const playerPreferencesRef = useRef<PlayerPreferences>(
    readPlayerPreferences(),
  );
  const skipSegmentsRef = useRef<{
    intro: { start: number; end: number } | null;
    outro: { start: number; end: number } | null;
  }>({ intro: null, outro: null });
  // The player's ONE `document` keydown (capture) — kept in a ref so both
  // teardown paths (build-effect cleanup + destroyPlayer) detach the exact
  // same function reference. Registration lives with the ArtPlayer build.
  const playerKeydownHandlerRef = useRef<((e: KeyboardEvent) => void) | null>(
    null,
  );
  const removePlayerKeydown = useCallback(() => {
    const handler = playerKeydownHandlerRef.current;
    if (handler) {
      document.removeEventListener('keydown', handler, true);
      playerKeydownHandlerRef.current = null;
    }
  }, []);
  const [forceMse, setForceMse] = useState(false);
  const [posterHidden, setPosterHidden] = useState(false);
  // reset native poster when the episode changes
  useEffect(() => {
    setPosterHidden(false);
  }, [episode, poster, banner]);
  // Auto-skip attempt machine: per-segment handled/failed flags so
  // the manual overlay only appears as a fallback (or after seeking back).
  const autoSkipRef = useRef(autoSkip);
  const autoSkippedRef = useRef({ intro: false, outro: false });
  const [autoSkipFailures, setAutoSkipFailures] = useState({
    intro: false,
    outro: false,
  });
  const autoSkipFailuresRef = useRef(autoSkipFailures);
  autoSkipFailuresRef.current = autoSkipFailures;
  useEffect(() => {
    autoSkipRef.current = autoSkip;
  }, [autoSkip]);
  // "Episode finished" overlay — shown when auto-next is off or ended.
  const [showEndedOverlay, setShowEndedOverlay] = useState(false);
  const onPrevEpisodeRef = useRef(onPrevEpisode);
  const onNextEpisodeRef = useRef(onNextEpisode);
  // First-playback reporter (the dual-write trigger), mirrored
  // like the episode refs so the once-built timeupdate/embed listeners
  // never hold a stale prop. `playbackStartRecordedRef` fires it at most
  // once per episode load; Watch dedupes per `${animeId}:${episode.id}` on
  // top, covering ref resets when isLoggedIn flips mid-episode.
  const onPlaybackStartRef = useRef(onPlaybackStart);
  const onReadyRef = useRef(onReady);
  const onPosterHiddenRef = useRef(onPosterHidden);
  const playbackStartRecordedRef = useRef(false);
  onPlaybackStartRef.current = onPlaybackStart;
  onReadyRef.current = onReady;
  onPosterHiddenRef.current = onPosterHidden;
  const handlePlaybackEndedRef = useRef<() => Promise<void>>(
    () => Promise.resolve(),
  );
  onPrevEpisodeRef.current = onPrevEpisode;
  onNextEpisodeRef.current = onNextEpisode;
  // Latest-props mirrors for the keydown handler (registered once per
  // build): theater aspect — the Escape branch's web-fs/theater tier — and
  // the sub/dub pools behind KeyD/KeyS. Direct render assignment, same
  // house style as the two episode refs above; NOT build deps, so server or
  // theater flips never rebuild ArtPlayer (src changes do that themselves).
  const aspectRatioRef = useRef(aspectRatio);
  aspectRatioRef.current = aspectRatio;
  const sourceCycleRef = useRef({
    serversSub,
    serversDub,
    selectedServer,
    onSelectServer,
  });
  sourceCycleRef.current = {
    serversSub,
    serversDub,
    selectedServer,
    onSelectServer,
  };

  // Playing-identity mirror for reportPlayingSource: applyCandidate runs
  // from stale art-handler closures and async fetch continuations, so the
  // pools / lang / callback it reads must be render-fresh. Same house
  // style as sourceCycleRef above.
  const playingIdRef = useRef({
    serversSub,
    serversDub,
    lang: 'sub' as 'sub' | 'dub',
    onPlayingSource: undefined as PlayerProps['onPlayingSource'],
  });
  playingIdRef.current = {
    serversSub,
    serversDub,
    lang: lang === 'dub' ? 'dub' : 'sub',
    onPlayingSource,
  };
  // Dedupe stamp for the report above — reset on every fresh discovery
  // (episode/lang/override switch) so the new episode always re-reports.
  const lastPlayReportRef = useRef('');

  // Subtitle preference setter (ref-only state): persists, then restyles the
  // live captions immediately — no React re-render needed for styling.
  const setSubtitlePreference = useCallback((key: string, value: string) => {
    const next = {
      ...subtitlePreferencesRef.current,
      [key]: value,
    } as SubtitlePreferences;
    subtitlePreferencesRef.current = next;
    persistSubtitlePreferences(next);
    const art = artInstanceRef.current;
    if (art?.subtitle?.style) {
      art.subtitle.style(getSubtitleStyle(next));
      safelyUpdateSubtitle(art);
      applySubtitleStyle(art, next);
    }
    return next;
  }, []);

  const destroyPlayer = useCallback(() => {
    // Release the page scroll lock during teardown — ArtPlayer may not emit
    // its fullscreen=false event when destroyed while fullscreen.
    document.documentElement.classList.remove('body-hidden');
    document.body.classList.remove('body-hidden');
    // Keyboard listener dies with the player it was registered for (the
    // unmount effect routes through here; the build effect also calls this
    // before constructing a replacement instance).
    removePlayerKeydown();
    bufferIndicatorCleanupRef.current?.();
    bufferIndicatorCleanupRef.current = null;
    hoverPreviewCleanupRef.current?.();
    hoverPreviewCleanupRef.current = null;
    timelineHoverCleanupRef.current?.cleanup();
    timelineHoverCleanupRef.current = null;
    chapterLayerRef.current?.cleanup();
    chapterLayerRef.current = null;
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {
        // engine already gone
      }
      hlsRef.current = null;
    }
    const art = artInstanceRef.current;
    if (art) {
      try {
        art.video?.pause?.();
      } catch {
        // detached video
      }
      try {
        art.destroy(false);
      } catch {
        // already destroyed
      }
      artInstanceRef.current = null;
      if (artMountRef.current) {
        try {
          artMountRef.current
            .querySelectorAll('.art-video-player')
            .forEach((node) => node.remove());
        } catch {
          // template already gone
        }
      }
    }
  }, []);

  useEffect(
    () => () => {
      destroyPlayer();
    },
    [destroyPlayer],
  );

  // ONE Player owns both modes — iframe for embedded servers.
  // Degrade rule: when the embed URL never arrived AND the
  // visitor's Retry re-ran discovery which found a direct HLS source, drop
  // to direct playback — a working player beats an empty iframe. Otherwise
  // keep the embed shell.
  const isEmbedded =
    embedded && !(embedMissing && streamRetry > 0 && Boolean(src));
  const isFlixcloudEmbed =
    isEmbedded && Boolean(embeddedUrl?.includes('flixcloud.cc'));
  // Stable iframe key: changes only when episode/server/URL change.
  const stableIframeKey = `${animeId}-${episode}-${embeddedUrl || ''}`;

  // Embedded-with-no-URL grace: Watch fills embeddedUrl from its sync
  // effect one paint after this component mounts (and a settled embed
  // server may genuinely carry no playable URL). Only declare it missing
  // after a short window of continued emptiness; an arriving URL — or the
  // URL being cleared on an episode/server switch — resets the check.
  useEffect(() => {
    if (!embedded || embeddedUrl) {
      setEmbedMissing(false);
      return undefined;
    }
    setEmbedMissing(false);
    const timer = window.setTimeout(() => setEmbedMissing(true), 1200);
    return () => window.clearTimeout(timer);
  }, [embedded, embeddedUrl]);

  useEffect(() => {
    // Embedded servers own their fetch path — never hit /stream while the
    // iframe is up (and clear stale HLS state).
    // Exception: the embed URL never arrived AND the
    // visitor pressed Retry — fall through to /stream discovery so the
    // frame isn't a permanent black box.
    if (embedded && !(embedMissing && streamRetry > 0)) {
      setSrc('');
      setSubTracks([]);
      return;
    }
    // (Recovery position seeding moved to the dedicated per-episode resume
    // effect below — the old read of the legacy global `currentTime` key was
    // dead code: nothing in this build ever writes that key.)

    // Fresh fetch trigger (episode/server switch) — give an active override
    // a new chance before the /stream fallback engages.
    overrideFailedRef.current = false;
    streamRefreshedRef.current = false;
    // Manual episode/language/server change (or the Retry button) starts a
    // new failure history. Automatic fallbacks call fetchFnRef directly and
    // deliberately keep these sets, so they can never cycle back to a dead
    // server.
    failedServerKeysRef.current.clear();
    failedCandidateUrlsRef.current.clear();
    // New episode: clear stale skip windows before either source lands
    // (provider /stream or the AniSkip cache/refresh).
    setAnirakuSkip({});
    skipSegmentsRef.current = { intro: null, outro: null };
    autoSkippedRef.current = { intro: false, outro: false };
    const clearedFailures = { intro: false, outro: false };
    autoSkipFailuresRef.current = clearedFailures;
    setAutoSkipFailures(clearedFailures);
    setShowEndedOverlay(false);

    fetchAndSetAnimeSource();
    fetchAndProcessSkipTimes();
  }, [
    animeId,
    episode,
    lang,
    malId,
    srcOverride,
    srcOverrideType,
    subsOverride,
    headersOverride,
      embedded,
    embedMissing,
    streamRetry,
  ]);

  // One lookup per episode load, keyed like Aniraku's [animeId, epNumber]:
  // - signed-in → server-first: the `watch_history` reader
  // (fetchServerHistoryRows), local fills gaps / leads — the merge
  //    precedence is max(progress); the native store carries no timestamp,
  // so Aniraku's newest-timestamp tiebreak can't be literally.
  //  - guest → the documented local stores only (`all_episode_times` +
  //    watchHistory's merged rows, which also fold `aniraku-watch-history`).
  // Discard rule: only Aniraku's RESUME_MIN_TIME (>30s) — stored=0 / short
  // positions never seek; the reference has NO near-end restart rule.
  // Apply paths (seed consumed once per episode load via resumeAppliedRef):
  //  - A valid seed now OPENS the 3-second countdown dialog instead
  //    seek runs from commitResume when the countdown hits zero or the
  //    user presses Resume. Start Over dismisses without seeking.
  //  - commitResume keeps the original two seek paths: direct when this
  //    episode's instance is live, else pendingResumeRef for the build's
  //    readyState/`loadedmetadata` block.
  useEffect(() => {
    const token = ++resumeTokenRef.current;
    resumeAppliedRef.current = false;
    pendingResumeRef.current = null;
    // Drop any countdown carried over from the previous load.
    resumeTargetRef.current = null;
    clearResumeCountdown();
    setResumeTarget(null);
    setResumeCountdown(0);
    // The first-playback record fires once per episode load.
    playbackStartRecordedRef.current = false;
    // One cleanup for every exit — the countdown interval must never
    // outlive this episode load (also runs on unmount).
    const stopCountdown = () => {
      clearResumeCountdown();
      resumeTargetRef.current = null;
    };
    if (embedded) return stopCountdown; // iframes own their progress path (postMessage)

    const applySeed = (seconds: number) => {
      // Episode changed again, or the seed was already consumed (shown).
      if (resumeTokenRef.current !== token || resumeAppliedRef.current) return;
      if (!(seconds > RESUME_MIN_TIME)) return; // 0 / <30s → no dialog
      resumeAppliedRef.current = true; // consumed ONCE per episode load
      // Show the dialog, count
      // 3 → 2 → 1; at zero the auto-resume effect below performs the
      // guarded seek.
      resumeTargetRef.current = seconds;
      setResumeTarget(seconds);
      let count = 3;
      setResumeCountdown(count);
      resumeIntervalRef.current = setInterval(() => {
        count -= 1;
        if (count <= 0) {
          clearResumeCountdown();
          setResumeCountdown(0);
        } else {
          setResumeCountdown(count);
        }
      }, 1000);
    };

    let localSeconds = 0;
    try {
      const playback = JSON.parse(
        localStorage.getItem(LOCAL_HISTORY_KEYS.EPISODE_PLAYBACK) || '{}',
      );
      // Canonical key first, then provider-id-keyed entries (native episode
      // id lookup via the unified record) — a provider-id entry must not be
      // invisible to resume.
      const candidates = [`${animeId}-episode-${episode}`];
      try {
        const watched = JSON.parse(
          localStorage.getItem(LOCAL_HISTORY_KEYS.WATCHED_EPISODES) || '{}',
        );
        const native = watched?.[String(animeId)]?.find(
          (e: { number?: unknown }) =>
            Math.floor(Number(e?.number)) === Math.floor(Number(episode)),
        );
        if (native?.id && typeof native.id === 'string') {
          candidates.unshift(native.id);
        }
      } catch {
        // unified record unreadable — canonical key still applies
      }
      for (const key of candidates) {
        const t = Number(playback?.[key]?.currentTime);
        if (Number.isFinite(t) && Math.floor(t) > localSeconds) {
          localSeconds = Math.floor(t);
        }
      }
    } catch {
      // Corrupt playback store — the merged-row read below still applies.
    }
    try {
      const row = readLocalHistoryRows().find(
        (r) =>
          r.anime_id === Number(animeId) &&
          r.episode_number === Number(episode),
      );
      if (row && Number(row.progress) > localSeconds) {
        localSeconds = Math.floor(Number(row.progress));
      }
    } catch {
      // Merged-row read failed — raw store value already captured.
    }

    if (!isLoggedIn) {
      applySeed(localSeconds);
      return stopCountdown;
    }
    // Server-first for signed-in users via the shared resume helper
    // (max(progress), tie → newest timestamp — same rule as mergeHistoryRow).
    // Errors fall back to the local value captured above.
    void (async () => {
      try {
        const winner = await getEpisodeProgress(animeId, Number(episode));
        if (winner && winner.currentTime > 0) {
          applySeed(Math.max(winner.currentTime, localSeconds));
          return;
        }
      } catch {
        // Offline / unconfigured client — local fallback below.
      }
      applySeed(localSeconds);
    })();
    return stopCountdown;
  }, [animeId, episode, embedded, isLoggedIn]);

  // Countdown reached zero with a target still open → perform the
  // guarded seek now (`if (resumeCountdown > 0
  // || !resumePos) return; handleResume()`). Resume and Start Over both
  // clear the target first, so only the interval hitting 0 can fire this.
  useEffect(() => {
    if (resumeCountdown > 0 || resumeTarget == null) return;
    commitResume(resumeTokenRef.current);
  }, [resumeCountdown, resumeTarget, commitResume]);

  // Playback error → advance to the next untried server, then refresh once.
  // Shared by ArtPlayer's video:error handler and the hls.js fatal path.
  function advanceOnError() {
    const candidates = candidatesRef.current;
    const current = candidates[candidateIndexRef.current];
    markCandidateFailed(current);
    if (current?.url && srcOverride && current.url === srcOverride) {
      // The selected server is gone. Future discovery must not try it
      // again until the user manually picks it or changes episode.
      overrideFailedRef.current = true;
    }
    // Walk past every candidate whose server/URL already failed. A server
    // with several qualities is skipped as a whole after its first failure,
    // so fallback always moves to a different picker row.
    let nextIndex = candidateIndexRef.current + 1;
    while (nextIndex < candidates.length) {
      const next = candidates[nextIndex];
      if (next && !isCandidateBlocked(next)) {
        candidateIndexRef.current = nextIndex;
        // Genuine error fallback — Watch badges this as auto.
        applyCandidate(next, true);
        return;
      }
      nextIndex += 1;
    }
    if (!streamRefreshedRef.current) {
      // Every server in the pool is dead. Refresh /stream once so an
      // independently resolved source can try with a fresh signed token;
      // the failed-server set stays intact, so this cannot loop back.
      streamRefreshedRef.current = true;
      candidatesRef.current = [];
      candidateIndexRef.current = -1;
      invalidateAnirakuStream({
        animeId,
        episode: Number(episode),
        lang,
      });
      fetchFnRef.current();
      return;
    }
    console.error('[Player] media error with no candidates left');
    setSourceFailed(true);
  }

  // AniSkip results are cached per (MAL id, episode) for 24h. The provider's
  // own intro/outro (from /stream) always wins when present: the merge below
  // only fills slots that are still empty, and the /stream handler overwrites
  // non-null slots when it lands — correct in either arrival order.
  async function fetchAndProcessSkipTimes() {
    if (!malId || !episode) return;
    type SkipWindow = { start: number; end: number };
    type SkipWindows = { intro?: SkipWindow; outro?: SkipWindow };
    const merge = (incoming: SkipWindows) =>
      setAnirakuSkip((prev) => ({
        intro: prev.intro ?? incoming.intro,
        outro: prev.outro ?? incoming.outro,
      }));
    const cacheKey = `aniraku-skip-v2:${malId}:${episode}`;
    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached) as { ts: number; data: SkipWindows };
        if (Date.now() - parsed.ts < 24 * 60 * 60 * 1000) {
          merge(parsed.data ?? {});
          return;
        }
        localStorage.removeItem(cacheKey);
      }
    } catch {
      // Corrupt cache entry — fall through to a fresh fetch.
    }
    try {
      // AniSkip is keyed by MAL id + episode number — never the AniList id.
      const response: FetchSkipTimesResponse = await fetchSkipTimes({
        malId: malId.toString(),
        episodeNumber: String(episode),
      });
      const intro = response.results.find(({ skipType }) => skipType === 'op');
      const outro = response.results.find(({ skipType }) => skipType === 'ed');
      const data: SkipWindows = {
        intro: intro
          ? { start: intro.interval.startTime, end: intro.interval.endTime }
          : undefined,
        outro: outro
          ? { start: outro.interval.startTime, end: outro.interval.endTime }
          : undefined,
      };
      merge(data);
      try {
        localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data }));
      } catch {
        // Storage disabled — playback must continue.
      }
    } catch (error) {
      console.error('Failed to fetch skip times', error);
    }
  }

  // Proxied Aniraku URLs (/api/v1/proxy?...) carry no file extension, so
  // vidstack cannot infer the loader — declare HLS explicitly or it falls
  // back to video/mp4 and playback fails ("could not find a loader").
  function detectHls(url: string, declared?: string) {
    return (
      declared === 'hls' || /m3u8/i.test(url) || /\.m3u8($|\?)/i.test(url)
    );
  }

  // Apply one source candidate (URL + subtitle tracks + proxy headers).
  function applyCandidate(c: PlaybackCandidate, auto = false) {
    // Playback URLs resolve against the PLAYBACK base (same-origin by
    // default; the backend directly on function-bypassing deployments).
    setSrc(playbackUrl(c.url));
    setSrcType(detectHls(c.url, c.type) ? 'hls' : 'mp4');
    setSubTracks(
      dedupeSubtitles(Array.isArray(c.subs) ? c.subs : []).map((t) => ({
        ...t,
        url: playbackUrl(t.url),
      })),
    );
    // Headers MUST survive every path — the subtitle proxy answers
    // 502 CDN_BLOCKED without them.
    setStreamHeaders(c.headers ?? {});
    // The prefetch pool fetches with the same CDN headers as the player.
    configureSegmentPool(c.headers ?? null);
    reportPlayingSource(c.url, auto);
  }

  // Playing-server identity (Watch#fallback display): exact-match the
  // applied URL against this episode's pool sources and report the
  // `${lang}:${name}` key (or null when nothing matches). Display-only —
  // Watch never reloads off this, so no select/re-resolve loop is
  // possible. Deduped: identical repeats don't re-notify.
  function resolvePoolKey(url: string): {
    key: string;
    lang: 'sub' | 'dub';
  } | null {
    const { serversSub, serversDub } = playingIdRef.current;
    const pools = [
      { list: serversSub, lang: 'sub' },
      { list: serversDub, lang: 'dub' },
    ] as const;
    for (const { list, lang } of pools) {
      const hit = (list ?? []).find(
        (s: any) =>
          s?.name &&
          (s?.sources ?? []).some((x: any) => x?.url === url),
      );
      if (hit) return { key: `${lang}:${hit.name}`, lang };
    }
    return null;
  }

  // Resolve a candidate's owning server, preferring the key captured when
  // the candidate was built (server-pool rows know it exactly). /stream
  // sources fall back to an exact URL match.
  function candidateServerKey(c: PlaybackCandidate): string | null {
    return c.serverKey ?? resolvePoolKey(c.url)?.key ?? null;
  }

  function isCandidateBlocked(c: PlaybackCandidate): boolean {
    if (failedCandidateUrlsRef.current.has(c.url)) return true;
    const key = candidateServerKey(c);
    return key !== null && failedServerKeysRef.current.has(key);
  }

  function markCandidateFailed(c: PlaybackCandidate | undefined): void {
    if (!c?.url) return;
    failedCandidateUrlsRef.current.add(c.url);
    const key = candidateServerKey(c);
    if (key) failedServerKeysRef.current.add(key);
  }

  // Direct servers for the current audio language, starting at the selected
  // row and wrapping through the rest. A dead row and every URL already
  // tried are omitted, so the fallback is always a different server rather
  // than the same first row.
  function directServerCandidates(): PlaybackCandidate[] {
    const { serversSub, serversDub, lang } = playingIdRef.current;
    const pool: any[] = (lang === 'dub' ? serversDub : serversSub) ?? [];
    if (!Array.isArray(pool) || pool.length === 0) return [];
    const keyOf = (server: any) => `${lang}:${server?.name}`;
    const selected = sourceCycleRef.current.selectedServer;
    const selectedIndex = pool.findIndex(
      (server) => server?.name && keyOf(server) === selected,
    );
    const ordered =
      selectedIndex >= 0
        ? [...pool.slice(selectedIndex), ...pool.slice(0, selectedIndex)]
        : pool;
    const out: PlaybackCandidate[] = [];
    const seenUrls = new Set<string>();
    for (const server of ordered) {
      if (!server?.name) continue;
      const key = keyOf(server);
      if (failedServerKeysRef.current.has(key)) continue;
      for (const source of server.sources ?? []) {
        if (!source?.url || source.type === 'embed') continue;
        const url = source.url as string;
        if (seenUrls.has(url) || failedCandidateUrlsRef.current.has(url)) {
          continue;
        }
        seenUrls.add(url);
        out.push({
          url,
          type: typeof source.type === 'string' ? source.type : undefined,
          subs: Array.isArray(source.subtitles) ? source.subtitles : [],
          headers: (server.headers ?? {}) as Record<string, string>,
          quality:
            typeof source.quality === 'string' ? source.quality : undefined,
          serverKey: key,
        });
      }
    }
    return out;
  }

  function reportPlayingSource(url: string, auto: boolean) {
    const { lang, onPlayingSource } = playingIdRef.current;
    if (!onPlayingSource) return;
    const resolved = resolvePoolKey(url);
    const stamp = `${resolved?.key ?? 'auto'}:${auto ? '1' : '0'}`;
    if (lastPlayReportRef.current === stamp) return;
    lastPlayReportRef.current = stamp;
    onPlayingSource({
      key: resolved?.key ?? null,
      lang: resolved?.lang ?? lang,
      auto,
    });
  }

  async function fetchAndSetAnimeSource() {
    setSourceFailed(false);
    // Fresh discovery (episode/lang/override switch) — the next apply
    // always re-reports, even if the URL matches the previous stamp.
    lastPlayReportRef.current = '';
    try {
      // The /stream quality ladder is needed on EVERY path (the quality
      // menu lists per-quality sources when the manifest has no
      // renditions), so fetch it first — it is session-cached, so this is
      // instant after the player booted.
      let streamData: any = null;
      try {
        streamData = await fetchAnirakuStream({ animeId, episode, lang });
      } catch {
        // Playback can still proceed via the override below.
      }
      // Build the full quality candidate list from /stream: every
      // non-embed source, tagged with its provider quality label.
      const streamSources = Array.isArray(streamData?.sources)
        ? streamData.sources
        : [];
      const streamHeaders = streamData?.headers ?? {};
      const pickRank = (s: any) => {
        if (s?.type === 'hls') return 3;
        if (s?.verification === 'proxy') return 2;
        if (s?.verification === 'direct') return 1;
        return 0;
      };
      const streamCandidates: PlaybackCandidate[] = streamSources
        .filter(
          (s: any) =>
            s?.url &&
            s?.type !== 'embed' &&
            (s?.type === 'hls' ||
              s?.verification === 'proxy' ||
              s?.verification === 'direct'),
        )
        .sort((a: any, b: any) => pickRank(b) - pickRank(a))
        .map((s: any) => ({
          url: s.url as string,
          type: s.type as string | undefined,
          subs: Array.isArray(s.subtitles) ? s.subtitles : [],
          headers: streamHeaders,
          // Provider quality label (e.g. "1080p") — drives the quality
          // menu when a source ships per-quality URLs instead of a
          // multi-rendition master playlist.
          quality: typeof s?.quality === 'string' ? s.quality : undefined,
          serverKey: resolvePoolKey(s.url)?.key ?? null,
        }));

      // Every direct server for this language, selected row first and
      // wrapping through the others. Failed rows are already filtered out
      // by directServerCandidates(), so this is the "next server" chain.
      const serverCandidates = directServerCandidates();

      // Playback order: selected server (override), the rest of the direct
      // server pool, then /stream's ladder as the independent last resort.
      // The list is kept whole for the quality menu; the first AUTOMATIC
      // pick skips blocked rows below.
      const merged: PlaybackCandidate[] = [];
      const seenUrls = new Set<string>();
      const pushCandidate = (candidate: PlaybackCandidate | null) => {
        if (!candidate?.url || seenUrls.has(candidate.url)) return;
        seenUrls.add(candidate.url);
        merged.push(candidate);
      };

      if (srcOverride && !overrideFailedRef.current) {
        // Tag the override with its quality label (matched against /stream's
        // list when possible) so the quality menu can mark it active.
        const overrideQuality =
          streamCandidates.find((c) => c.url === srcOverride)?.quality ??
          streamCandidates.find(
            (c) =>
              typeof c.quality === 'string' &&
              srcOverride.includes(String(c.quality)),
          )?.quality;
        pushCandidate({
          url: srcOverride,
          type: srcOverrideType ?? (detectHls(srcOverride) ? 'hls' : undefined),
          subs: Array.isArray(subsOverride) ? subsOverride : [],
          headers: headersOverride ?? streamHeaders,
          quality: overrideQuality ?? 'current',
          serverKey:
            sourceCycleRef.current.selectedServer ||
            resolvePoolKey(srcOverride)?.key ||
            null,
        });
      }

      if (serverCandidates.length > 0) {
        serverCandidates.forEach(pushCandidate);
        streamCandidates.forEach(pushCandidate);
      } else {
        // No direct picker rows (or every server already failed): /stream
        // is the only path, so it leads.
        streamCandidates.forEach(pushCandidate);
      }

      candidatesRef.current = merged;
      const firstIndex = merged.findIndex(
        (candidate) => !isCandidateBlocked(candidate),
      );
      candidateIndexRef.current = firstIndex;
      const chosen = firstIndex >= 0 ? merged[firstIndex] : undefined;
      if (chosen?.url) {
        // Auto when this fetch exists because the selected override died.
        applyCandidate(chosen, overrideFailedRef.current);
        // Provider-wins merge: /stream's verified windows overwrite the
        // AniSkip/cache values when present; null slots keep what's there.
        if (streamData) {
          setAnirakuSkip((prev) => ({
            intro: streamData?.intro ?? prev.intro,
            outro: streamData?.outro ?? prev.outro,
          }));
        }
      } else {
        console.error('No directly-playable source (all embed-only?)', streamData);
        setSourceFailed(true);
      }
    } catch (error) {
      console.error('Failed to fetch anime streaming links', error);
      setSourceFailed(true);
    }
  }
  fetchFnRef.current = fetchAndSetAnimeSource;

  // No-source overlay Retry — bumping streamRetry re-runs the discovery
  // effect above (it is in the deps); in embed-missing mode that fall-through
  // also lets a found HLS source replace the empty iframe.
  const retryStreamFetch = () => setStreamRetry((n) => n + 1);

  function formatTime(seconds: number): string {
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = Math.floor(seconds % 60);
    return `${minutes.toString().padStart(2, '0')}:${remainingSeconds.toString().padStart(2, '0')}`;
  }

  // Manual skip: seek to the verified segment end (duration-capped)
  // and report whether the media accepted the target.
  const skipSegmentNow = (type: 'intro' | 'outro') => {
    const segment = skipSegmentsRef.current[type];
    const art = artInstanceRef.current;
    if (!segment || !art?.video) {
      showToast(
        type === 'intro'
          ? 'Intro skip data is unavailable'
          : 'Outro skip data is unavailable',
        { type: 'warning' },
      );
      return false;
    }
    if (!attemptSkipSegment(art.video, segment)) {
      showToast(
        type === 'intro'
          ? 'Intro could not be skipped'
          : 'Outro could not be skipped',
        { type: 'warning' },
      );
      return false;
    }
    autoSkippedRef.current[type] = true;
    showToast(
      type === 'intro' ? 'Intro skipped' : 'Outro skipped',
      { type: 'success' },
    );
    return true;
  };

  const toggleAutoPlay = () => {
    const next = !autoPlay;
    setSettings({ ...settings, autoPlay: next });
    // Turned ON: kick the ArtPlayer instance immediately — the old
    // vidstack readiness effect that handled this died with the player swap.
    if (next) {
      const played = artInstanceRef.current?.play() as unknown;
      if (played && typeof (played as Promise<void>).catch === 'function') {
        (played as Promise<void>).catch(() => {});
      }
    }
  };
  const toggleAutoNext = () => {
    // Settings record only — both this menu and the Settings page read the
    // same `aniraku:settings` field (authority rule: no second store).
    setSettings({ autoNext: !autoNext });
  };
  const toggleAutoSkip = () => {
    const next = !autoSkip;
    // Reset the per-segment attempt state when auto-skip is toggled.
    autoSkipRef.current = next;
    autoSkippedRef.current = { intro: false, outro: false };
    const clearedFailures = { intro: false, outro: false };
    autoSkipFailuresRef.current = clearedFailures;
    setAutoSkipFailures(clearedFailures);
    setSettings({ autoSkip: next });
  };

  // FlixCloud reads its own autoPlay/skI/skO params — autoSkip rides along so
  // embeds honor the same setting as HLS playback. (animePahe/kwik
  // iframe proxy is N/A: Embeds are FlixCloud via Aniraku.)
  useEffect(() => {
    if (!embeddedUrl) {
      setBuiltEmbeddedUrl('');
      return;
    }
    try {
      const u = new URL(embeddedUrl);
      if (u.hostname.includes('flixcloud.cc')) {
        u.searchParams.set('autoPlay', autoPlay ? 'true' : 'false');
        u.searchParams.set('skI', autoSkip ? 'true' : 'false');
        u.searchParams.set('skO', autoSkip ? 'true' : 'false');
      } else if (autoPlay) {
        u.searchParams.set('autoplay', '1');
      } else {
        u.searchParams.delete('autoplay');
      }
      setBuiltEmbeddedUrl(u.toString());
    } catch (err) {
      console.warn('[Player] Failed to build embedded URL:', err, embeddedUrl);
      setBuiltEmbeddedUrl(embeddedUrl);
    }
  }, [embeddedUrl, autoPlay, autoSkip]);

  // Cross-origin providers can't be inspected by the parent, so popups are
  // restricted by the iframe `sandbox` attr and this same-origin pass adds
  // overlay cleanup + window.open blocking without touching the video.
  const embedFrameRef = useRef<HTMLIFrameElement | null>(null);
  useEffect(() => {
    const frame = embedFrameRef.current;
    if (!builtEmbeddedUrl || !frame) return undefined;

    let observer: MutationObserver | null = null;
    let originalOpen: typeof window.open | null = null;
    const adPattern =
      /(^|[-_])(?:ad|ads|advert|advertisement|banner|popup|popunder|sponsor)([-_]|$)/i;

    const cleanSameOriginEmbed = () => {
      try {
        const doc = frame.contentDocument;
        const win = frame.contentWindow;
        if (!doc || !win) return;

        if (!doc.getElementById('aniraku-embed-ad-guard')) {
          const style = doc.createElement('style');
          style.id = 'aniraku-embed-ad-guard';
          style.textContent = `
            [id*="advert"], [class*="advert"], [id*="popup"], [class*="popup"],
            [id*="popunder"], [class*="popunder"], [id*="banner-ad"], [class*="banner-ad"],
            [data-ad], [data-ad-slot], iframe[src*="ad" i], iframe[src*="popup" i] {
              display: none !important;
              visibility: hidden !important;
              pointer-events: none !important;
            }
          `;
          doc.head?.appendChild(style);
        }

        originalOpen = win.open;
        try {
          win.open = (url?: any, target?: any, features?: any) => {
            const destination = String(url || '');
            if (!destination || adPattern.test(destination)) return null;
            return originalOpen
              ? originalOpen.call(win, url, target, features)
              : null;
          };
        } catch {
          // Sandboxed frames reject patching; sandbox still blocks popups.
        }

        const removeAdNodes = () => {
          doc
            .querySelectorAll<HTMLElement>(
              '[id], [class], [data-ad], [data-ad-slot]',
            )
            .forEach((node) => {
              if (
                node === doc.body ||
                node.matches('video, audio, source, track, canvas')
              )
                return;
              const token = `${node.id || ''} ${node.className || ''}`;
              if (adPattern.test(token)) {
                node.style.setProperty('display', 'none', 'important');
              }
            });
        };
        removeAdNodes();
        observer = new window.MutationObserver(removeAdNodes);
        observer.observe(doc.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['id', 'class', 'data-ad', 'data-ad-slot'],
        });
      } catch {
        // Cross-origin frames intentionally reject DOM access; sandbox still
        // blocks popup/new-window behavior without breaking normal playback.
      }
    };

    frame.addEventListener('load', cleanSameOriginEmbed);
    cleanSameOriginEmbed();
    return () => {
      frame.removeEventListener('load', cleanSameOriginEmbed);
      observer?.disconnect();
      try {
        if (originalOpen && frame.contentWindow)
          frame.contentWindow.open = originalOpen;
      } catch {
        // Frame already gone.
      }
    };
  }, [builtEmbeddedUrl]);

  // Progress → all_episode_times (timestamped); ended (ArtPlayer/FlixCloud/
  // MegaCloud/watching-log/generic) → transition-locked auto-next.
  // Provider sync: 60% → `watching`, end → `completed` (restored auto-sync).
  useEffect(() => {
    if (!isEmbedded) return;

    const endViaBridge = async () => {
      if (
        playbackTransitionRef.current ||
        Date.now() < playbackTransitionLockUntilRef.current
      ) {
        return;
      }
      // Embed end record (completion is saved at embed end: the history
      // entry is upserted with time=duration before navigating). Saved
      // BEFORE the auto-next gate too, so an embed finished with auto-next
      // OFF still reflects completion — a strict superset of the reference,
      // same native `all_episode_times` shape.
      saveEpisodeCompletion(iframeProgressRef.current.duration);
      playbackTransitionRef.current = true;
      playbackTransitionLockUntilRef.current = Date.now() + 2_000;
      try {
        if (!autoNextRef.current) return;
        await new Promise((resolve) => setTimeout(resolve, 200));
        await onEpisodeEndRef.current();
      } catch (err) {
        console.error('[Player] auto-next error:', err);
      } finally {
        window.setTimeout(() => {
          playbackTransitionRef.current = false;
          playbackTransitionLockUntilRef.current = 0;
        }, 2_200);
      }
    };

    const saveIframeProgress = (time: number, duration: number) => {
      if (!episodeKey || duration <= 0) return;
      // Frozen while history recording is paused (see HLS saver above).
      if (isHistoryPaused()) return;
      const flooredTime = Math.floor(Number(time) || 0);
      const flooredDuration = Math.floor(Number(duration) || 0);
      const playbackPercentage = (flooredTime / flooredDuration) * 100;
      iframeProgressRef.current = {
        ...iframeProgressRef.current,
        currentTime: flooredTime,
        duration: flooredDuration,
      };
      try {
        const all = JSON.parse(
          localStorage.getItem('all_episode_times') || '{}',
        );
        all[episodeKey] = {
          currentTime: flooredTime,
          playbackPercentage,
          timestamp: Date.now(),
        };
        localStorage.setItem('all_episode_times', JSON.stringify(all));
      } catch {
        // localStorage unavailable — ignore
      }
      // First genuine embed playback: postMessage progress only
      // arrives while the iframe is actually playing, so t>0 here is the
      // embed twin of the HLS first-timeupdate trigger. Watch runs its
      // dual-write record once per episode; publishHistoryNow (inside
      // Watch) uploads it immediately for signed-in users.
      if (time > 0 && !playbackStartRecordedRef.current) {
        playbackStartRecordedRef.current = true;
        onPlaybackStartRef.current?.();
      }
      if ((settings as any).aniListSync && isLoggedIn) {
        try {
          const dur = Math.floor(Number(iframeProgressRef.current.duration) || 0);
          const pos = Math.floor(Number(time) || 0);
          // Sync-threshold setting (%) gates the `watching` push (HLS and
          // embedded); the lib throttles repeat pushes at 60s/episode.
          if (dur > 0 && pos >= dur * ((settings.syncThreshold || 80) / 100)) {
            pushProviderProgress('watching', pos, dur);
          }
        } catch {
          // provider push is best-effort
        }
      }
      // FlixCloud time-based ended detection.
      if (isFlixcloudEmbed) {
        const remaining = duration - time;
        if (
          !iframeProgressRef.current.hasTriggeredEnd &&
          (remaining < 2 || playbackPercentage > 99)
        ) {
          iframeProgressRef.current.hasTriggeredEnd = true;
          void endViaBridge();
        }
      }
    };

    const saveIframeProgressOnUnload = () => {
      const { currentTime, duration } = iframeProgressRef.current;
      if (duration > 0) saveIframeProgress(currentTime, duration);
    };

    const handleMessage = (event: MessageEvent) => {
      // SECURITY: only messages posted by an <iframe> embedded in THIS
      // document may drive the bridge. Without this check any co-framed
      // page (or a hostile top-level window when the site is framed) could
      // forge "episode ended" / arbitrary progress — corrupting watch
      // history and autoplay. Window-reference comparison works across
      // origins (identity check, no document access).
      const sourceFrame = Array.from(
        document.querySelectorAll('iframe'),
      ).some((frame) => frame.contentWindow === event.source);
      if (!sourceFrame) return;

      let data: any = event.data;
      if (typeof data === 'string') {
        if (data.trim().toLowerCase() === 'ended') {
          void endViaBridge();
          return;
        }
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (!data || typeof data !== 'object') return;

      // Some ArtPlayer bridges wrap the event in `detail`/`data` — flatten.
      if (data.detail && typeof data.detail === 'object') data = data.detail;
      if (data.data && typeof data.data === 'object') data = data.data;

      const normalized: {
        source: string;
        type: string;
        event: string;
        query: string;
        action: string;
        name: string;
        playerStatus: string;
        channel: string;
        currentTime?: number;
        duration?: number;
        [key: string]: any;
      } = {
        ...data,
        source: String(data.source || '').toLowerCase(),
        type: String(data.type || '').toLowerCase(),
        event: String(data.event || '').toLowerCase(),
        query: String(data.query || '').toLowerCase(),
        action: String(data.action || '').toLowerCase(),
        name: String(data.name || '').toLowerCase(),
        playerStatus: String(data.playerStatus || '').toLowerCase(),
        channel: String(data.channel || '').toLowerCase(),
        currentTime:
          typeof data.currentTime === 'number'
            ? data.currentTime
            : typeof data.currentTime === 'string' &&
                data.currentTime.trim() !== ''
              ? Number(data.currentTime)
              : undefined,
        duration:
          typeof data.duration === 'number'
            ? data.duration
            : typeof data.duration === 'string' && data.duration.trim() !== ''
              ? Number(data.duration)
              : undefined,
      };

      // FlixCloud's ArtPlayer bridge reports completion as playerStatus Ended.
      if (isFlixcloudEmbed && normalized.playerStatus === 'ended') {
        void endViaBridge();
        return;
      }

      // MegaCloud channel
      if (normalized.channel === 'megacloud') {
        if (normalized.event === 'complete') void endViaBridge();
        else if (
          typeof normalized.time === 'number' &&
          typeof normalized.duration === 'number'
        ) {
          saveIframeProgress(normalized.time, normalized.duration);
        }
        return;
      }

      // watching-log (MegaPlay / HiAnime style)
      if (normalized.type === 'watching-log') {
        if (
          typeof normalized.currentTime === 'number' &&
          typeof normalized.duration === 'number'
        ) {
          saveIframeProgress(normalized.currentTime, normalized.duration);
        }
        return;
      }

      // ArtPlayer (flixcloud)
      if (normalized.source === 'artplayer') {
        const artEnded =
          normalized.query === 'ended' ||
          normalized.type === 'ended' ||
          normalized.event === 'ended' ||
          normalized.type === 'video:ended';
        if (artEnded) {
          void endViaBridge();
          return;
        }
        if (
          typeof normalized.currentTime === 'number' &&
          typeof normalized.duration === 'number'
        ) {
          saveIframeProgress(normalized.currentTime, normalized.duration);
        }
        return;
      }

      // FlixCloud direct channel
      if (
        normalized.channel === 'flixcloud' ||
        normalized.source === 'flixcloud'
      ) {
        const fcEnded =
          normalized.event === 'ended' ||
          normalized.event === 'complete' ||
          normalized.type === 'ended';
        if (fcEnded) {
          void endViaBridge();
          return;
        }
        if (
          typeof normalized.currentTime === 'number' &&
          typeof normalized.duration === 'number'
        ) {
          saveIframeProgress(normalized.currentTime, normalized.duration);
        }
        return;
      }

      // Generic player progress fallback
      if (
        typeof normalized.currentTime === 'number' &&
        typeof normalized.duration === 'number'
      ) {
        saveIframeProgress(normalized.currentTime, normalized.duration);
      }

      // Generic ended fallback
      const isEnded =
        normalized.event === 'ended' ||
        normalized.type === 'ended' ||
        normalized.type === 'video:ended' ||
        normalized.query === 'ended' ||
        normalized.action === 'ended' ||
        normalized.name === 'ended';
      if (isEnded) void endViaBridge();
    };

    window.addEventListener('message', handleMessage);
    window.addEventListener('pagehide', saveIframeProgressOnUnload);
    window.addEventListener('beforeunload', saveIframeProgressOnUnload);
    return () => {
      window.removeEventListener('message', handleMessage);
      window.removeEventListener('pagehide', saveIframeProgressOnUnload);
      window.removeEventListener('beforeunload', saveIframeProgressOnUnload);
    };
  }, [isEmbedded, isFlixcloudEmbed, episodeKey, settings, isLoggedIn]);

  const handlePlaybackEnded = async () => {
    // Transition lock — double-fires (vidstack ended + bridge) can't
    // stack two auto-next jumps.
    const lockUntil = playbackTransitionLockUntilRef.current;
    if (
      playbackTransitionRef.current ||
      (lockUntil > 0 && Date.now() < lockUntil)
    ) {
      return;
    }
    playbackTransitionRef.current = true;
    playbackTransitionLockUntilRef.current = Date.now() + 2_000;
    try {
      // Provider completion push (restored auto-sync): ended always counts
      // as completed; the history save below stays idempotent.
      try {
        const dur = Math.floor(
          Number(
            artInstanceRef.current?.video?.duration ??
              iframeProgressRef.current.duration ??
              0,
          ) || 0,
        );
        if (dur > 0) pushProviderProgress('completed', dur, dur);
      } catch {
        // provider push is best-effort
      }
      if (!autoNextRef.current || !hasNext) {
        // Auto-next off (or final episode): show the "ended" overlay instead
        // of a black screen so the user knows to press Next or Replay.
        setShowEndedOverlay(true);
        return;
      }
      artInstanceRef.current?.video?.pause();
      await new Promise((resolve) => setTimeout(resolve, 250));
      await onEpisodeEndRef.current();
    } catch (error) {
      console.error('Error moving to the next episode:', error);
    } finally {
      window.setTimeout(() => {
        playbackTransitionRef.current = false;
        playbackTransitionLockUntilRef.current = 0;
      }, 2_200);
    }
  };
  handlePlaybackEndedRef.current = handlePlaybackEnded;

  const replayEpisode = () => {
    const art = artInstanceRef.current;
    if (art?.video) {
      art.video.currentTime = 0;
      art.play();
    }
    setShowEndedOverlay(false);
  };

  // Ended-progress save.
  // On `video:ended` (HLS) and on every embed end signal, persist position
  // = duration → 100% in `all_episode_times` — NO schema change: the
  // native {currentTime, playbackPercentage} shape the reconcile /
  // flushHistorySync already read. A finished episode therefore reflects
  // completion in history, and the next open restores at its end → walks
  // straight into the auto-next path.
  // Idempotent: an already-complete entry is NOT rewritten (no double-write
  // against the 10s `video:timeupdate` saver; a double `ended` fire is a
  // no-op); a REWATCH re-qualifies once intermediate saves make the entry
  // incomplete again. Gated by the same history-paused pref Watch's
  // dual-write honors (mirror at the top of this file), then published
  // immediately via the `publishHistoryNow` (guests no-op) instead of
  // waiting for the 10s engine tick.
  const saveEpisodeCompletion = (durationSeconds: number | undefined) => {
    const duration = Math.floor(Number(durationSeconds) || 0);
    if (!episodeKey || duration <= 0) return;
    if (isHistoryPaused()) return;
    try {
      const all = JSON.parse(localStorage.getItem('all_episode_times') || '{}');
      const current = all[episodeKey];
      if (
        Number(current?.currentTime) >= duration &&
        Number(current?.playbackPercentage) >= 100
      ) {
        return; // already recorded complete — don't double-write
      }
      // Timestamped write: recency tiebreaks need epoch ms.
      all[episodeKey] = {
        currentTime: duration,
        playbackPercentage: 100,
        timestamp: Date.now(),
      };
      localStorage.setItem('all_episode_times', JSON.stringify(all));
    } catch {
      // localStorage unavailable — nothing to record into.
    }
    pushProviderProgress('completed', duration, duration);
    void publishHistoryNow().catch(() => {});
  };

  // Skip windows mirror whatever the provider/AniSkip merge produced — the
  // timeline hover preview reads the ref on every pointer move.
  useEffect(() => {
    skipSegmentsRef.current = {
      intro: anirakuSkip.intro ?? null,
      outro: anirakuSkip.outro ?? null,
    };
    // Both segment consumers redraw from the same mirror — this is the
    // single choke point: every write (cache merge, AniSkip result, provider
    // overwrite) and the per-episode reset lands in this state. The hover
    // layer refreshes HERE too, not just on metadata events, so a late
    // AniSkip response repaints the intro/outro/main bands + tooltip ranges
    // immediately; the chapter layer follows with the bar's Intro │ Main
    // episode │ Outro.
    timelineHoverCleanupRef.current?.refresh();
    chapterLayerRef.current?.refresh();
  }, [anirakuSkip]);

  // Replaces the former direct-video vidstack branch: config assembly, the
  // async artplayer import, subtitle mounting and the full control/settings
  // registry live here. The embed-iframe branch above never reaches this.
  useEffect(() => {
    if (isEmbedded || !src) {
      destroyPlayer();
      return;
    }
    const container = artMountRef.current;
    if (!container) return;
    const myBuildId = ++buildIdRef.current;
    let disposed = false;
    // Hoisted out of the async build block: the effect cleanup (below)
    // cancels the pending presentation callback, and it must be able to
    // reach these even when the async block never got far enough to run.
    let presentedFrameHandle: number | undefined;
    let presentedVideoEl:
      | (HTMLVideoElement & {
          cancelVideoFrameCallback?: (handle: number) => void;
        })
      | undefined;

    // hls.js pre-warm: the dynamic import is the single biggest startup cost
    // on the HLS path — kick it off in parallel with the ArtPlayer mount.
    if (!hlsPreloadPromiseRef.current) {
      hlsPreloadPromiseRef.current = import('hls.js')
        .then((mod) => (mod as { default?: unknown } | null)?.default ?? null)
        .catch(() => null);
    }

    void (async () => {
      const proxied = (u: string) => proxiedMediaUrl(u, streamHeaders);

      // Subtitle tracks: dedupe + language numbering, then normalize
      const numberedTracks = subTracks.map((t, i, list) => {
        const language = t.lang || 'Unknown';
        const dupBefore = list.slice(0, i).filter((x) => x.lang === language)
          .length;
        const dupTotal = list.filter((x) => x.lang === language).length;
        // Two same-language tracks become `English 1` / `English 2`.
        const base = prettySubLabel(t, i);
        const label = dupTotal > 1 ? `${base} ${dupBefore + 1}` : base;
        return { url: proxied(t.url), lang: language, label, type: t.type };
      });
      const subtitleTracks = normalizeSubtitleTracks(numberedTracks);
      const savedSubtitleTrack = subtitlePreferencesRef.current.track;
      // Subtitles are ON by default (English or the first track) until the
      // user picks Off; a persisted 'off' hides them right after mount while
      // the source stays mounted so Off → On keeps working.
      const preferredSubtitleTrack =
        subtitleTracks.find((track) => track.url === savedSubtitleTrack) ||
        getDefaultSubtitleTrack(subtitleTracks);
      const captionsDisabled = savedSubtitleTrack === 'off';
      const initialSubtitleTrack =
        preferredSubtitleTrack || subtitleTracks[0] || null;
      // Kick off format detection now so it overlaps player setup.
      const initialSubtitleTypePromise = initialSubtitleTrack
        ? resolveSubtitleType(
            initialSubtitleTrack.url,
            initialSubtitleTrack.type,
          )
        : null;

      const switchSubtitleTrack = async (
        track: SubtitleTrack | null,
      ): Promise<unknown> => {
        const switchGeneration = ++subtitleSwitchGenerationRef.current;
        const art = artInstanceRef.current;
        const nextTrack =
          track &&
          subtitleTracks.some((candidate) => candidate.url === track.url)
            ? track
            : null;
        // Update the authoritative flag before setSubtitlePreference() — that
        // setter refreshes ArtPlayer's cue layer synchronously, and the old
        // enabled state could otherwise render one more cue after Off.
        if (art) {
          const flags = art as unknown as Record<string, unknown>;
          flags._anirakuActiveSubtitleUrl = nextTrack?.url || null;
          flags._anirakuSubtitleEnabled = Boolean(nextTrack);
        }
        setSubtitlePreference('track', nextTrack ? nextTrack.url : 'off');
        if (!art?.subtitle) return null;
        if (!nextTrack) {
          // Keep the subtitle source mounted. Clearing art.subtitle.url can
          // permanently remove the track in some ArtPlayer versions and make
          // the next Off → On transition fail.
          if (art.template.$subtitle) {
            art.template.$subtitle.style.display = 'none';
            art.template.$subtitle.innerHTML = '';
          }
          if (art.subtitle.textTrack) {
            try {
              art.subtitle.textTrack.mode = 'disabled';
            } catch {
              // track already gone
            }
          }
          showToast('Subtitles Off');
          return null;
        }
        const flagsOn = art as unknown as Record<string, unknown>;
        flagsOn._anirakuSubtitleEnabled = true;
        if (art.template.$subtitle) art.template.$subtitle.style.display = '';
        const subtitleUrl = proxied(nextTrack.url);
        const subtitleType = await resolveSubtitleType(
          subtitleUrl,
          nextTrack.type,
        );
        // A slower format lookup must not mount over a newer selection.
        if (switchGeneration !== subtitleSwitchGenerationRef.current) return null;
        const result = await art.subtitle
          .switch(subtitleUrl, {
            type: subtitleType,
            name: nextTrack.label,
            encoding: 'utf-8',
            style: getSubtitleStyle(subtitlePreferencesRef.current),
          })
          .catch(() => null);
        if (
          result &&
          switchGeneration === subtitleSwitchGenerationRef.current &&
          artInstanceRef.current === art
        ) {
          try {
            if (art.subtitle.textTrack) {
              art.subtitle.textTrack.mode = 'showing';
            }
          } catch {
            // track already gone
          }
          applySubtitleStyle(art, subtitlePreferencesRef.current);
          safelyUpdateSubtitle(art);
          applySubtitleStyle(art, subtitlePreferencesRef.current);
          showToast(`Subtitles: ${nextTrack.label}`, { type: 'success' });
        }
        return result;
      };

      const subtitleSettingOptions =
        subtitleTracks.length > 0
          ? [
              { default: false, html: 'Off', value: 'off' },
              ...subtitleTracks.map((track) => ({
                default: track.url === preferredSubtitleTrack?.url,
                html: escapeHtml(track.label),
                value: track.url,
              })),
            ]
          : [];
      const subtitleSetting =
        subtitleTracks.length > 0
          ? {
              name: 'subtitleTrack',
              width: 280,
              html: 'Captions',
              icon: SETTING_ICON_CAPTIONS,
              tooltip: captionsDisabled
                ? 'Off'
                : preferredSubtitleTrack?.label || 'Off',
              selector: subtitleSettingOptions.map((option) => ({
                ...option,
                // A persisted Off hides captions at mount — the checkmark
                // must reflect the ACTUAL state, not the preferred track.
                default: captionsDisabled
                  ? option.value === 'off'
                  : option.default,
              })),
              onSelect: (item: { value?: string; html?: string }) => {
                const track =
                  subtitleTracks.find(
                    (candidate) => candidate.url === item.value,
                  ) || null;
                const subtitleLabel =
                  item.value === 'off' ? 'Off' : track?.label || 'Track';
                void switchSubtitleTrack(track);
                syncArtPlayerSetting(
                  artInstanceRef.current,
                  'subtitleTrack',
                  item.value,
                  subtitleLabel,
                );
                return subtitleLabel;
              },
            }
          : null;

      // Robust screenshot capture: draws the current frame to a canvas and
      // downloads via a blob URL. Reported outcomes replace ArtPlayer's
      // silent failures — a tainted canvas (Safari native-HLS ignores
      // crossOrigin; protected sources) surfaced as a raw SecurityError
      // notice with no download, and its data-URL download is dropped by
      // some browsers.
      const createScreenshotCapture = async () => {
        const video = artInstanceRef.current?.video;
        if (!video || !video.videoWidth) {
          showToast('Play the video a moment before capturing a frame', {
            type: 'warning',
          });
          return;
        }
        try {
          const canvas = document.createElement('canvas');
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('2d context unavailable');
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/png'),
          );
          if (!blob) throw new Error('screenshot encode failed');
          const url = URL.createObjectURL(blob);
          const anchor = document.createElement('a');
          anchor.href = url;
          const stamp = formatTime(video.currentTime || 0).replace(
            /[^0-9a-zA-Z]+/g,
            '-',
          );
          anchor.download = `Aniraku-E${episode}-${stamp}.png`;
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 4000);
          showToast('Screenshot saved', { type: 'success' });
          artInstanceRef.current?.emit('screenshot', url);
        } catch {
          // SecurityError = the source taints the canvas (protected stream
          // or a cross-origin file without CORS headers).
          showToast('Screenshot unavailable for this stream', {
            type: 'warning',
          });
        }
      };

      const playerConfig: any = {
        container,
        url: src,
        type: srcType === 'hls' ? 'm3u8' : 'native',
        // Autoplay tracks the persisted preference (the reference build
        // hard-coded true); muted fallback happens post-create below.
        autoplay: autoPlay,
        // iOS Safari has no requestPictureInPicture — the attempt throws and
        // ArtPlayer logs noise; Android TV / Smart TV apps handle PiP at the
        // OS level, so the button is pointless there too.
        pip: !IS_IOS && !IS_TV,
        autoSize: false,
        // Minimizing into a floating corner fights the mobile UI (and iOS
        // scroll-locking); on desktop it is a nice touch.
        autoMini: !IS_MOBILE,
        fullscreen: true,
        // Web fullscreen stays available programmatically but the reference
        // embed ships no second fullscreen button; keep the bar identical.
        fullscreenWeb: false,
        mutex: true,
        backdrop: true,
        playsInline: true,
        // Thin progress line while the chrome is hidden (the reference's
        // mini-bar state; the replica CSS fades the whole bottom out for a
        // clean video).
        miniProgressBar: true,
        // Long-press 2× speed on touch, as in the reference embed
        // (ArtPlayer.FAST_FORWARD_VALUE is set right after the import).
        fastForward: true,
        autoPlayback: true,
        // TV remotes have no rotation sensor; keep the player orientation
        // locked so Android TV never flips it.
        autoOrientation: !IS_TV,
        // Casting is exposed through the custom "Chromecast" control below;
        // art.airplay() opens Safari's playback target picker and ArtPlayer
        // raises its own notice on browsers without one.
        airplay: false,
        // Built-in screenshot control replaced by the custom one below
        // (robust capture + user feedback); TV keeps neither.
        screenshot: false,
        setting: true,
        // Icon set pinned to the reference embed's glyphs (Material Design
        // / Material Symbols + Lucide — all open-license paths): volume,
        // fullscreen variants, PiP, screenshot, gear and the dual-arc
        // loading spinner. Play/pause/seek keep ArtPlayer's stock glyphs,
        // as in the reference.
        icons: {
          // Professional filled transport glyphs (rounded play triangle /
          // twin pause bars). These also feed the big center-disc state.
          play:
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" style="width:100%;height:100%" fill="currentColor"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l11-6.86a1 1 0 0 0 0-1.7l-11-6.86A1 1 0 0 0 8 5.14Z"/></svg>',
          pause:
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" style="width:100%;height:100%" fill="currentColor"><rect x="6" y="4" width="4.2" height="16" rx="1.35"/><rect x="13.8" y="4" width="4.2" height="16" rx="1.35"/></svg>',
          setting:
            '<svg xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 -960 960 960" width="24px" style="width:100%;height:100%" fill="currentColor"><path d="m370-80-16-128q-13-5-24.5-12T307-235l-119 50L78-375l103-78q-1-7-1-13.5v-27q0-6.5 1-13.5L78-585l110-190 119 50q11-8 23-15t24-12l16-128h220l16 128q13 5 24.5 12t22.5 15l119-50 110 190-103 78q1 7 1 13.5v27q0 6.5-2 13.5l103 78-110 190-118-50q-11 8-23 15t-24 12L590-80H370Zm70-80h79l14-106q31-8 57.5-23.5T639-327l99 41 39-68-86-65q5-14 7-29.5t2-31.5q0-16-2-31.5t-7-29.5l86-65-39-68-99 42q-22-23-48.5-38.5T533-694l-13-106h-79l-14 106q-31 8-57.5 23.5T321-633l-99-41-39 68 86 64q-5 15-7 30t-2 32q0 16 2 31t7 30l-86 65 39 68 99-42q22 23 48.5 38.5T427-266l13 106Zm42-180q58 0 99-41t41-99q0-58-41-99t-99-41q-59 0-99.5 41T342-480q0 58 40.5 99t99.5 41Zm-2-140Z"/></svg>',
          volume:
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" style="width:100%;height:100%" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>',
          volumeClose:
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" style="width:100%;height:100%" fill="currentColor"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>',
          fullscreen:
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" style="width:100%;height:100%" fill="currentColor"><path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/></svg>',
          fullscreenWeb:
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" style="width:100%;height:100%" fill="currentColor"><path d="M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z"/></svg>',
          pip: '<svg xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 -960 960 960" width="24px" style="width:100%;height:100%" fill="currentColor"><path d="M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h640q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Zm0-80h640v-480H160v480Zm0 0v-480 480Zm280-40h320v-240H440v240Zm80-80v-80h160v80H520Z"/></svg>',
          screenshot: SCREENSHOT_ICON,
          loading:
            '<div style="width: 60px; height: 60px; margin: auto; color: white;"><svg version="1.1" class="svg-loader" xmlns="http://www.w3.org/2000/svg" x="0px" y="0px" viewBox="0 0 80 80" style="width:100%;height:100%"><path fill="currentColor" d="M10,40c0,0,0-0.4,0-1.1c0-0.3,0-0.8,0-1.3c0-0.3,0-0.5,0-0.8c0-0.3,0.1-0.6,0.1-0.9c0.1-0.6,0.1-1.4,0.2-2.1c0.2-0.8,0.3-1.6,0.5-2.5c0.2-0.9,0.6-1.8,0.8-2.8c0.3-1,0.8-1.9,1.2-3c0.5-1,1.1-2,1.7-3.1c0.7-1,1.4-2.1,2.2-3.1c1.6-2.1,3.7-3.9,6-5.6c2.3-1.7,5-3,7.9-4.1c0.7-0.2,1.5-0.4,2.2-0.7c0.7-0.3,1.5-0.3,2.3-0.5c0.8-0.2,1.5-0.3,2.3-0.4l1.2-0.1l0.6-0.1l0.3,0l0.1,0l0.1,0l0,0c0.1,0-0.1,0,0.1,0c1.5,0,2.9-0.1,4.5,0.2c0.8,0.1,1.6,0.1,2.4,0.3c0.8,0.2,1.5,0.3,2.3,0.5c3,0.8,5.9,2,8.5,3.6c2.6,1.6,4.9,3.4,6.8,5.4c1,1,1.8,2.1,2.7,3.1c0.8,1.1,1.5,2.1,2.1,3.2c0.6,1.1,1.2,2.1,1.6,3.1c0.4,1,0.9,2,1.2,3c0.3,1,0.6,1.9,0.8,2.7c0.2,0.9,0.3,1.6,0.5,2.4c0.1,0.4,0.1,0.7,0.2,1c0,0.3,0.1,0.6,0.1,0.9c0.1,0.6,0.1,1,0.1,1.4C74,39.6,74,40,74,40c0.2,2.2-1.5,4.1-3.7,4.3s-4.1-1.5-4.3-3.7c0-0.1,0-0.2,0-0.3l0-0.4c0,0,0-0.3,0-0.9c0-0.3,0-0.7,0-1.1c0-0.2,0-0.5,0-0.7c0-0.2-0.1-0.5-0.1-0.8c-0.1-0.6-0.1-1.2-0.2-1.9c-0.1-0.7-0.3-1.4-0.4-2.2c-0.2-0.8-0.5-1.6-0.7-2.4c-0.3-0.8-0.7-1.7-1.1-2.6c-0.5-0.9-0.9-1.8-1.5-2.7c-0.6-0.9-1.2-1.8-1.9-2.7c-1.4-1.8-3.2-3.4-5.2-4.9c-2-1.5-4.4-2.7-6.9-3.6c-0.6-0.2-1.3-0.4-1.9-0.6c-0.7-0.2-1.3-0.3-1.9-0.4c-1.2-0.3-2.8-0.4-4.2-0.5l-2,0c-0.7,0-1.4,0.1-2.1,0.1c-0.7,0.1-1.4,0.1-2,0.3c-0.7,0.1-1.3,0.3-2,0.4c-2.6,0.7-5.2,1.7-7.5,3.1c-2.2,1.4-4.3,2.9-6,4.7c-0.9,0.8-1.6,1.8-2.4,2.7c-0.7,0.9-1.3,1.9-1.9,2.8c-0.5,1-1,1.9-1.4,2.8c-0.4,0.9-0.8,1.8-1,2.6c-0.3,0.9-0.5,1.6-0.7,2.4c-0.2,0.7-0.3,1.4-0.4,2.1c-0.1,0.3-0.1,0.6-0.2,0.9c0,0.3-0.1,0.6-0.1,0.8c0,0.5-0.1,0.9-0.1,1.3C10,39.6,10,40,10,40z"><animateTransform attributeType="xml" attributeName="transform" type="rotate" from="0 40 40" to="360 40 40" dur="0.8s" repeatCount="indefinite"/></path><path fill="currentColor" d="M62,40.1c0,0,0,0.2-0.1,0.7c0,0.2,0,0.5-0.1,0.8c0,0.2,0,0.3,0,0.5c0,0.2-0.1,0.4-0.1,0.7c-0.1,0.5-0.2,1-0.3,1.6c-0.2,0.5-0.3,1.1-0.5,1.8c-0.2,0.6-0.5,1.3-0.7,1.9c-0.3,0.7-0.7,1.3-1,2.1c-0.4,0.7-0.9,1.4-1.4,2.1c-0.5,0.7-1.1,1.4-1.7,2c-1.2,1.3-2.7,2.5-4.4,3.6c-1.7,1-3.6,1.8-5.5,2.4c-2,0.5-4,0.7-6.2,0.7c-1.9-0.1-4.1-0.4-6-1.1c-1.9-0.7-3.7-1.5-5.2-2.6c-1.5-1.1-2.9-2.3-4-3.7c-0.6-0.6-1-1.4-1.5-2c-0.4-0.7-0.8-1.4-1.2-2c-0.3-0.7-0.6-1.3-0.8-2c-0.2-0.6-0.4-1.2-0.6-1.8c-0.1-0.6-0.3-1.1-0.4-1.6c-0.1-0.5-0.1-1-0.2-1.4c-0.1-0.9-0.1-1.5-0.1-2c0-0.5,0-0.7,0-0.7s0,0.2,0.1,0.7c0.1,0.5,0,1.1,0.2,2c0.1,0.4,0.2,0.9,0.3,1.4c0.1,0.5,0.3,1,0.5,1.6c0.2,0.6,0.4,1.1,0.7,1.8c0.3,0.6,0.6,1.2,0.9,1.9c0.4,0.6,0.8,1.3,1.2,1.9c0.5,0.6,1,1.3,1.6,1.8c1.1,1.2,2.5,2.3,4,3.2c1.5,0.9,3.2,1.6,5,2.1c1.8,0.5,3.6,0.6,5.6,0.6c1.8-0.1,3.7-0.4,5.4-1c1.7-0.6,3.3-1.4,4.7-2.4c1.4-1,2.6-2.1,3.6-3.3c0.5-0.6,0.9-1.2,1.3-1.8c0.4-0.6,0.7-1.2,1-1.8c0.3-0.6,0.6-1.2,0.8-1.8c0.2-0.6,0.4-1.1,0.5-1.7c0.1-0.5,0.2-1,0.3-1.5c0.1-0.4,0.1-0.8,0.1-1.2c0-0.2,0-0.4,0.1-0.5c0-0.2,0-0.4,0-0.5c0-0.3,0-0.6,0-0.8c0-0.5,0-0.7,0-0.7c0-1.1,0.9-2,2-2s2,0.9,2,2C62,40,62,40.1,62,40.1z"><animateTransform attributeType="xml" attributeName="transform" type="rotate" from="0 40 40" to="-360 40 40" dur="0.6s" repeatCount="indefinite"/></path></svg></div>',
        },
        hotkey: false,
        // Player accent resolved from the app theme token — Aniraku violet
        // (--player-secondary-color, amber) highlights skip chapters on the
        // bar. Keeping it theme-driven is deliberate: the player follows
        // whatever accent the site theme defines.
        theme:
          getComputedStyle(document.documentElement)
            .getPropertyValue('--primary-accent')
            .trim() || '#ff5c3d',
        volume: playerPreferencesRef.current.volume,
        isLive: false,
        lang:
          (navigator.language || 'en').toLowerCase() === 'zh-cn'
            ? 'zh-cn'
            : 'en',
        // Tooltip wording from the reference embed (plain text — ArtPlayer
        // tooltips render through CSS attr(), not HTML).
        i18n: {
          en: {
            'Show Setting': 'Settings',
            'PIP Mode': 'Miniplayer',
            Rate: 'Play Speed',
          },
        },
        moreVideoAttr: {
          crossOrigin: 'anonymous',
          preload: 'auto',
          playsInline: true,
          'webkit-playsinline': 'true',
        },
        controls: [
          {
            name: 'prevEpisode',
            position: 'left',
            index: 15,
            html: prevEpisodeControlHtml(),
            tooltip: 'Previous Episode',
            style: { width: '36px', margin: '0' },
            click: function () {
              if (hasPrev) {
                onPrevEpisodeRef.current();
              } else {
                showToast('This is the first episode');
              }
            },
          },
          ...(hasNext
            ? [
                {
                  name: 'nextEpisode',
                  position: 'left',
                  index: 16,
                  html: nextEpisodeControlHtml(),
                  tooltip: 'Next Episode',
                  style: { width: '36px', margin: '0' },
                  click: function () {
                    onNextEpisodeRef.current();
                  },
                },
              ]
            : []),
          {
            // Reference embed layout: seek controls lead the right pill,
            // ahead of the tool buttons.
            name: 'seekBackward15',
            position: 'right',
            index: 5,
            html: seekControlHtml(-1),
            tooltip: `Rewind ${SEEK_SECONDS}s`,
            style: { width: '36px', margin: '0' },
            click: function () {
              const nextTime = seekVideoBy(
                artInstanceRef.current,
                -SEEK_SECONDS,
              );
              if (nextTime !== null) {
                showToast(`−${SEEK_SECONDS}s · ${formatTime(nextTime)}`);
              }
            },
          },
          {
            name: 'seekForward15',
            position: 'right',
            index: 6,
            html: seekControlHtml(1),
            tooltip: `Forward ${SEEK_SECONDS}s`,
            style: { width: '36px', margin: '0' },
            click: function () {
              const nextTime = seekVideoBy(artInstanceRef.current, SEEK_SECONDS);
              if (nextTime !== null) {
                showToast(`+${SEEK_SECONDS}s · ${formatTime(nextTime)}`);
              }
            },
          },
          {
            // Screenshot: custom control. ArtPlayer's built-in screenshot
            // method is frozen via defineProperty (not overridable) and its
            // download path fails silently on protected sources — the
            // capture below reports every outcome instead.
            name: 'screenshot',
            position: 'right',
            index: 20,
            html: `<i class="art-icon">${SCREENSHOT_ICON}</i>`,
            tooltip: 'Screenshot',
            style: { width: '40px', margin: '0' },
            click: function () {
              void createScreenshotCapture();
            },
          },
        ],
        // Aniraku brand mark: top-left, fades in with the control chrome
        // (visibility is driven by the .art-control-show class in CSS —
        // no JS toggling). Points at the app's own logo asset.
        layers: [
          {
            name: 'brand',
            html: `<span class="watch-brand-mark"><img src="${anirakuLogo}" alt="" draggable="false" /><span>Aniraku</span></span>`,
          },
        ],
        settings: [
          {
            name: 'playSpeed',
            width: 280,
            html: 'Play Speed',
            icon: SETTING_ICON_PLAY_SPEED,
            tooltip: playSpeedSettingLabel(
              playerPreferencesRef.current.playbackRate,
            ),
            selector: [0.5, 0.8, 1, 1.3, 1.5, 2].map((rate) => ({
              default:
                Number(playerPreferencesRef.current.playbackRate) === rate,
              html: playSpeedSettingLabel(rate),
              value: rate,
            })),
            onSelect: (item: any) => {
              const video = artInstanceRef.current?.video;
              if (video && Number.isFinite(Number(item.value))) {
                const playbackRate = Number(item.value);
                video.playbackRate = playbackRate;
                playerPreferencesRef.current = {
                  ...playerPreferencesRef.current,
                  playbackRate,
                };
                persistPlayerPreferences(playerPreferencesRef.current);
                showToast(`Speed ${item.value}x`, { type: 'success' });
              }
              return playSpeedSettingLabel(item.value);
            },
          },
          {
            name: 'aspectRatio',
            width: 280,
            html: 'Aspect Ratio',
            icon: SETTING_ICON_ASPECT_RATIO,
            tooltip: 'Default',
            selector: [
              { default: true, html: 'Default', value: 'default' },
              { html: '4:3', value: '4:3' },
              { html: '16:9', value: '16:9' },
            ],
            onSelect: (item: any) => {
              const art = artInstanceRef.current;
              if (art) {
                try {
                  art.aspectRatio = item.value;
                } catch {
                  // aspect ratio is best-effort
                }
              }
              return item.html;
            },
          },
          ...(subtitleSetting ? [subtitleSetting] : []),
          buildSubtitleSettingsSetting(
            () => subtitlePreferencesRef.current,
            setSubtitlePreference,
          ),
          {
            name: 'quality',
            width: 280,
            html: 'Quality',
            icon: SETTING_ICON_TUNE,
            tooltip: 'Auto',
            selector: [
              {
                default: true,
                html: qualityOptionHtml(getQualityPresentation('auto')),
                value: 'auto',
              },
            ],
            onSelect: (item: any) => {
              if (String(item.value) !== 'auto') return item.html;
              sessionQualityTargetRef.current = null;
              playerPreferencesRef.current = {
                ...playerPreferencesRef.current,
                qualityMode: 'auto',
                qualityTarget: null,
              };
              persistPlayerPreferences(playerPreferencesRef.current);
              const hls = hlsRef.current;
              if (hls) {
                hls.autoLevelCapping = -1;
                hls.startLevel = -1;
                hls.loadLevel = -1;
                hls.currentLevel = -1;
                hls.nextLevel = -1;
              }
              return 'Auto';
            },
          },
        ],
        customType: {
          m3u8: async (
            video: HTMLVideoElement,
            url: string,
            art: ArtInstance,
          ) => {
            const proxiedUrl = proxied(url);
            // Proxy first; an already-proxied backend URL collapses to a
            // single-entry plan (never re-wrap, never dial the raw CDN leg
            // twice) — same shape as the reference transport plan.
            const hlsTransportPlan = Array.from(
              new Set([proxiedUrl, url]).values(),
            ).filter(Boolean);
            let hlsTransportIndex = 0;

            const updateNativeHlsQualities = async () => {
              try {
                const response = await fetch(
                  hlsTransportPlan[hlsTransportIndex],
                  { cache: 'no-store' },
                );
                if (!response.ok) return;
                const lines = (await response.text()).split(/\r?\n/);
                const variants: { height: number }[] = [];
                for (let index = 0; index < lines.length; index += 1) {
                  const streamInfo = lines[index];
                  if (!streamInfo.startsWith('#EXT-X-STREAM-INF:')) continue;
                  const child = lines
                    .slice(index + 1)
                    .find((line) => line && !line.startsWith('#'));
                  const height = Number(
                    streamInfo.match(/RESOLUTION=\d+x(\d+)/i)?.[1] || 0,
                  );
                  if (!child || !height) continue;
                  if (!variants.some((item) => item.height === height)) {
                    variants.push({ height });
                  }
                }
                variants.sort((a, b) => b.height - a.height);
                if (variants.length < 1 || !art?.setting?.update) return;
                const currentTarget =
                  Number(sessionQualityTargetRef.current) || null;
                art.setting.update({
                  name: 'quality',
                  width: 280,
                  icon: SETTING_ICON_TUNE,
                  html: 'Quality',
                  tooltip: qualitySettingLabel(
                    currentTarget
                      ? { label: `${currentTarget}P` }
                      : { label: '' },
                  ),
                  selector: [
                    {
                      default: !currentTarget,
                      html: qualityOptionHtml(getQualityPresentation('auto')),
                      value: 'auto',
                    },
                    ...variants.map((variant) => ({
                      default: currentTarget === variant.height,
                      html: qualityOptionHtml(
                        getHeightPresentation(variant.height),
                      ),
                      value: `target:${variant.height}`,
                    })),
                  ],
                  onSelect: (item: any) => {
                    const targetHeight = String(item.value).startsWith(
                      'target:',
                    )
                      ? Number(String(item.value).replace('target:', ''))
                      : null;
                    sessionQualityTargetRef.current = targetHeight;
                    playerPreferencesRef.current = {
                      ...playerPreferencesRef.current,
                      qualityMode: 'auto',
                      qualityTarget: targetHeight,
                    };
                    persistPlayerPreferences(playerPreferencesRef.current);
                    if (targetHeight) {
                      // A pinned rendition must be FORCED — the native engine
                      // has no level pinning, so rebuild through hls.js/MSE
                      // (the resume position survives the rebuild).
                      if (pendingResumeRef.current == null) {
                        pendingResumeRef.current =
                          Number(video.currentTime) || null;
                      }
                      setForceMse(true);
                      return `${targetHeight}P`;
                    }
                    return 'Auto';
                  },
                });
              } catch {
                // The master-playlist ladder probe is best-effort.
              }
            };

            const startNativeHlsAttempt = () => {
              video.preload = 'auto';
              video.src = hlsTransportPlan[hlsTransportIndex];
              const played = video.play() as unknown;
              if (
                played &&
                typeof (played as Promise<void>).catch === 'function'
              ) {
                (played as Promise<void>).catch(() => {});
              }
              void updateNativeHlsQualities();
            };

            const startHlsJsEngine = async () => {
              video.onerror = null;
              if (disposed || buildIdRef.current !== myBuildId) return;
              let HlsCtor: typeof import('hls.js').default;
              try {
                const preloaded = (await (hlsPreloadPromiseRef.current ||
                  import('hls.js'))) as any;
                HlsCtor = (preloaded?.default || preloaded) as typeof import('hls.js').default;
              } catch {
                showToast('HLS engine failed to load — try another server.', {
                  duration: 6000,
                });
                return;
              }
              if (!HlsCtor.isSupported()) {
                // Last resort: hand the URL to the browser's native loader.
                try {
                  video.preload = 'auto';
                  video.src = proxiedUrl;
                  const played = video.play() as unknown;
                  if (
                    played &&
                    typeof (played as Promise<void>).catch === 'function'
                  ) {
                    (played as Promise<void>).catch(() => {});
                  }
                } catch {
                  // video:error takes over from here.
                }
                return;
              }
              if (hlsRef.current) {
                try {
                  hlsRef.current.destroy();
                } catch {
                  // engine already gone
                }
                hlsRef.current = null;
              }
              const bufferPolicy = getHlsBufferPolicy(
                {},
                { kiwi: shouldPreferNativeHls(url) },
              );
              const hlsConfig: any = {
                enableWorker: false,
                // Fragment loader backed by the prefetch pool: pooled
                // segments are served from memory; every miss delegates to
                // the default network loader.
                fLoader: createPooledFragLoader(HlsCtor),
                // Subtitles are rendered by ArtPlayer. Native rendering would
                // also show the manifest's DEFAULT=YES rendition (duplicate).
                renderTextTracksNatively: false,
                // User-selected bandwidth caps must not be replaced by the
                // viewport-size cap. The quality menu owns this policy.
                capLevelToPlayerSize: false,
                minAutoBitrate: 0,
                // Unlimited cache profile: the forward buffer may grow for
                // the whole title and nothing behind the playhead is evicted,
                // so every seek replays from cache instead of re-downloading.
                ...bufferPolicy,
                ...HLS_PLAYBACK_CACHE,
                startFragPrefetch: true,
                lowLatencyMode: false,
                appendInSequenceGaps: true,
                forceKeyFrameOnDiscontinuity: true,
                ...getHlsLoadPolicies(),
                defaultAudioCodec: 'mp4a.40.2',
                fetchSetup: (context: { url: string }, init: any = {}) => {
                  const requestInit: any = {
                    ...init,
                    cache: getHlsRequestCacheMode(context),
                  };
                  return new Request(context.url, requestInit);
                },
              };
              const hls = new HlsCtor(hlsConfig);
              let mediaRetries = 0;
              let playbackStarted = false;
              // hls.js treats individual fragment failures as non-fatal and
              // retries them forever. A flurry of network errors on one URL
              // means the signed link itself is dead; escalate to the
              // candidate/refresh path instead of spamming the console.
              let networkErrorStreak = 0;
              let lastNetworkErrorAt = 0;
              let forcedLevel: number | null = null;
              let forcedQualityLabel: string | null = null;
              video.addEventListener(
                'playing',
                () => {
                  playbackStarted = true;
                  networkErrorStreak = 0;
                },
                { once: true },
              );
              const fail = () => {
                if (disposed || buildIdRef.current !== myBuildId) return;
                advanceOnError();
              };
              hls.on(HlsCtor.Events.ERROR, (_event: unknown, data: any) => {
                if (disposed || buildIdRef.current !== myBuildId) return;
                if (!data?.fatal) {
                  if (data?.type !== HlsCtor.ErrorTypes.NETWORK_ERROR) return;
                  const now = Date.now();
                  networkErrorStreak =
                    now - lastNetworkErrorAt <= 15_000
                      ? networkErrorStreak + 1
                      : 1;
                  lastNetworkErrorAt = now;
                  // Give hls.js its own quick retries, then treat the URL as
                  // dead rather than waiting for a fatal after minutes.
                  if (networkErrorStreak < 4) return;
                }
                if (
                  data.details ===
                  HlsCtor.ErrorDetails.MANIFEST_PARSING_ERROR
                ) {
                  // An MP4 misclassified as HLS: hand the raw URL to the
                  // browser and let video:error judge it. (The reference
                  // build compared against ErrorTypes.MANIFEST_ERROR, which
                  // hls.js never defined — this is that intent wired to the
                  // real detail code.)
                  try {
                    hls.destroy();
                  } catch {
                    // engine already gone
                  }
                  hlsRef.current = null;
                  try {
                    video.preload = 'auto';
                    video.src = url;
                    video.load();
                  } catch {
                    // video:error takes over
                  }
                  return;
                }
                if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR) {
                  if (mediaRetries < 1) {
                    mediaRetries += 1;
                    try {
                      hls.recoverMediaError();
                      if (forcedLevel !== null && forcedLevel >= 0) {
                        hls.autoLevelCapping = -1;
                        hls.startLevel = forcedLevel;
                        hls.loadLevel = forcedLevel;
                        hls.currentLevel = forcedLevel;
                        hls.nextLevel = forcedLevel;
                      }
                    } catch {
                      fail();
                    }
                    return;
                  }
                  fail();
                  return;
                }
                if (data.type === HlsCtor.ErrorTypes.NETWORK_ERROR) {
                  if (
                    !playbackStarted &&
                    hlsTransportIndex + 1 < hlsTransportPlan.length
                  ) {
                    hlsTransportIndex += 1;
                    try {
                      mediaRetries = 0;
                      hls.loadSource(hlsTransportPlan[hlsTransportIndex]);
                      return;
                    } catch {
                      // fall through to fail()
                    }
                  }
                  fail();
                  return;
                }
                fail();
              });
              // Quality menu setup — runs on MANIFEST_PARSED and again on
              // LEVELS_UPDATED so late/updated ladders populate the menu
              // instead of leaving it stuck on Auto forever. Rendition
              // options are keyed by LEVEL INDEX (not height): manifests
              // without RESOLUTION attributes only carry bitrates, and the
              // old height-keyed lookup silently failed to pin those.
              let hlsQualitySyncRef: (() => void) | null = null;
              const setupHlsQualityMenu = () => {
                const levels = (hls.levels || [])
                  .map((level: any, index: number) => ({
                    index,
                    height: Number(level?.height || 0),
                    bitrate: Number(
                      level?.bitrate ||
                        level?.averageBitrate ||
                        level?.bandwidth ||
                        0,
                    ),
                  }))
                  .filter((level: any) => level.height > 0 || level.bitrate > 0)
                  .map((level: any) => ({
                    ...level,
                    label: getHlsLevelLabel(level),
                  }))
                  .filter(
                    (level: any, index: number, list: any[]) =>
                      list.findIndex(
                        (item: any) => item.label === level.label,
                      ) === index,
                  )
                  .sort(
                    (a: any, b: any) =>
                      b.height - a.height || b.bitrate - a.bitrate,
                  );
                if (levels.length === 0 || !art?.setting?.update) {
                  // No manifest renditions (single-URL sources): fall back to
                  // the /stream per-quality sources. Each quality is its own
                  // URL on these providers, so "switching quality" means
                  // applying that candidate — same headers/subs path as
                  // playback. Without this, multi-quality providers showed a
                  // permanently "Auto"-only menu.
                  if (levels.length !== 0 || !art?.setting?.update) return;
                  const appliedUrl =
                    candidatesRef.current[candidateIndexRef.current]?.url;
                  const qualityCandidates = (candidatesRef.current ?? []).filter(
                    (c: any) => c?.url && c?.quality,
                  );
                  const deduped: any[] = [];
                  for (const c of qualityCandidates) {
                    if (
                      !deduped.some(
                        (d: any) =>
                          String(d.quality).toLowerCase() ===
                          String(c.quality).toLowerCase(),
                      )
                    ) {
                      deduped.push(c);
                    }
                  }
                  if (deduped.length === 0) return;
                  const auto = getQualityPresentation('auto');
                  art.setting.update({
                    name: 'quality',
                    width: 280,
                    icon: SETTING_ICON_TUNE,
                    html: 'Quality',
                    tooltip: forcedQualityLabel ?? 'Auto',
                    selector: [
                      {
                        default: !forcedQualityLabel,
                        html: qualityOptionHtml(auto),
                        value: 'auto',
                      },
                      ...deduped.map((c: any) => ({
                        default: c.url === appliedUrl,
                        html: qualityOptionHtml(
                          getQualityPresentation(c.quality),
                        ),
                        value: `src:${c.url}`,
                      })),
                    ],
                    onSelect: (item: any) => {
                      if (String(item.value) === 'auto') {
                        // Auto = current source, adaptive (single-URL
                        // sources have nothing to adapt between, so this
                        // just resets the label).
                        forcedQualityLabel = null;
                        return 'Auto';
                      }
                      const targetUrl = String(item.value).replace(
                        'src:',
                        '',
                      );
                      const candidate = deduped.find(
                        (c: any) => c.url === targetUrl,
                      );
                      if (!candidate) return forcedQualityLabel ?? 'Auto';
                      applyCandidate(candidate);
                      forcedLevel = null;
                      forcedQualityLabel = qualitySettingLabel({
                        label: getQualityPresentation(candidate.quality).label,
                      });
                      return forcedQualityLabel;
                    },
                  });
                  hlsQualitySyncRef = null;
                  return;
                }
                const auto = getQualityPresentation('auto');
                const sessionQualityTarget =
                  Number(sessionQualityTargetRef.current) || null;
                if (sessionQualityTarget) {
                  const startupLevel = selectLevelForQualityTarget(
                    levels,
                    sessionQualityTarget,
                  );
                  if (startupLevel) {
                    forcedLevel = startupLevel.index;
                    forcedQualityLabel = `${startupLevel.height}P`;
                    hls.autoLevelCapping = -1;
                    hls.startLevel = forcedLevel;
                    hls.loadLevel = forcedLevel;
                    hls.currentLevel = forcedLevel;
                    hls.nextLevel = forcedLevel;
                  } else {
                    forcedLevel = null;
                    forcedQualityLabel = null;
                    hls.autoLevelCapping = -1;
                  }
                } else if (forcedLevel != null && Number(forcedLevel) >= 0) {
                  // Rebuild after LEVELS_UPDATED: re-pin the session's
                  // manually picked rendition by index.
                  hls.autoLevelCapping = -1;
                  hls.currentLevel = forcedLevel;
                  hls.nextLevel = forcedLevel;
                } else {
                  // ADAPTATION: no session pick — start from the top of
                  // the ladder but stay ADAPTIVE (currentLevel = -1)
                  // instead of hard-pinning rendition 0 like the reference
                  // build.
                  forcedLevel = null;
                  forcedQualityLabel = null;
                  hls.autoLevelCapping = -1;
                  hls.startLevel = 0;
                  hls.currentLevel = -1;
                  hls.nextLevel = -1;
                }
                const selectedKey = () =>
                  forcedLevel != null && Number(forcedLevel) >= 0
                    ? `idx:${forcedLevel}`
                    : 'auto';
                const getSpeedCappedDisplay = (level: number) => {
                  const rawLabel = forcedQualityLabel
                    ? forcedQualityLabel
                    : Number(level) === -1
                      ? 'Auto'
                      : getHlsLevelLabel(
                          levels.find(
                            (candidate: any) =>
                              Number(candidate.index) === Number(level),
                          ),
                        );
                  return {
                    label: qualitySettingLabel({ label: rawLabel }),
                    title: 'Quality',
                  };
                };
                const syncHlsQualitySetting = (
                  level: number = hls.currentLevel,
                ) => {
                  const display = getSpeedCappedDisplay(level);
                  const qualitySetting = art.setting.find('quality');
                  if (qualitySetting) {
                    qualitySetting.html = display.title;
                    qualitySetting.tooltip = display.label;
                    const selectedValue = selectedKey();
                    if (Array.isArray(qualitySetting.selector)) {
                      qualitySetting.selector.forEach((option) => {
                        const selected = option.value === selectedValue;
                        option.default = selected;
                        const controlItem =
                          option.$control_item || option.$item;
                        if (controlItem) {
                          controlItem.classList.toggle(
                            'art-current',
                            selected,
                          );
                        }
                      });
                      const selectedOption = qualitySetting.selector.find(
                        (option) => option.value === selectedValue,
                      );
                      if (selectedOption) {
                        try {
                          (art.setting as any).check?.(selectedOption);
                        } catch {
                          // check() is best-effort
                        }
                      }
                    }
                  }
                  return display;
                };
                const buildHlsQualitySetting = (activeLevel: number) => {
                  const activeDisplay = getSpeedCappedDisplay(activeLevel);
                  return {
                    name: 'quality',
                    width: 280,
                    icon: SETTING_ICON_TUNE,
                    html: activeDisplay.title,
                    tooltip: activeDisplay.label,
                    selector: [
                      {
                        default:
                          !forcedQualityLabel && Number(activeLevel) === -1,
                        html: qualityOptionHtml(auto),
                        value: 'auto',
                      },
                      ...levels.map((entry: any) => ({
                        default: Number(forcedLevel) === Number(entry.index),
                        html: qualityOptionHtml(
                          entry.height > 0
                            ? getHeightPresentation(entry.height)
                            : {
                                label: entry.label,
                                badge: '',
                                rank: 0,
                                key: entry.label,
                                isAuto: false,
                              },
                        ),
                        value: `idx:${entry.index}`,
                      })),
                    ],
                    onSelect: (item: any) => {
                      if (String(item.value) === 'auto') {
                        forcedLevel = null;
                        forcedQualityLabel = null;
                        sessionQualityTargetRef.current = null;
                        playerPreferencesRef.current = {
                          ...playerPreferencesRef.current,
                          qualityMode: 'auto',
                          qualityTarget: null,
                        };
                        persistPlayerPreferences(playerPreferencesRef.current);
                        hls.autoLevelCapping = -1;
                        hls.currentLevel = -1;
                        hls.nextLevel = -1;
                        return syncHlsQualitySetting().label;
                      }
                      const targetIndex = Number(
                        String(item.value).replace('idx:', ''),
                      );
                      const entry = levels.find(
                        (candidate: any) =>
                          Number(candidate.index) === targetIndex,
                      );
                      if (!entry) return syncHlsQualitySetting().label;
                      forcedLevel = entry.index;
                      forcedQualityLabel = entry.height > 0 ? `${entry.height}P` : null;
                      // Session-scoped: a fresh episode or reload starts
                      // back on Auto (adaptive). Height targets survive the
                      // startup-selection path; index pins live for the
                      // session only.
                      sessionQualityTargetRef.current =
                        entry.height > 0 ? entry.height : null;
                      playerPreferencesRef.current = {
                        ...playerPreferencesRef.current,
                        qualityMode: 'auto',
                        qualityTarget:
                          entry.height > 0 ? entry.height : null,
                      };
                      persistPlayerPreferences(playerPreferencesRef.current);
                      hls.autoLevelCapping = -1;
                      hls.startLevel = entry.index;
                      hls.loadLevel = entry.index;
                      // The currentLevel assignment makes hls.js switch
                      // now — no player rebuild (adaptation: the reference
                      // build re-created the whole player here).
                      hls.currentLevel = entry.index;
                      hls.nextLevel = entry.index;
                      return syncHlsQualitySetting().label;
                    },
                  };
                };
                art.setting.update(buildHlsQualitySetting(hls.currentLevel));
                hlsQualitySyncRef = () => syncHlsQualitySetting();
              };
              // Segment pool: keep the next ~8 fragments in flight together
              // (hls.js loads them one-by-one) and serve them to the demuxer
              // from memory via the pooled fLoader — the buffer fills
              // several segments at a time. Pool misses fall straight back
              // to hls.js's normal network loader (lib/hlsPrefetch).
              const warmUpcomingSegments = () => {
                try {
                  const details =
                    hls.levels?.[hls.currentLevel]?.details ??
                    hls.levels?.[hls.loadLevel]?.details;
                  if (!details?.fragments?.length) return;
                  const t = Number(video.currentTime) || 0;
                  const upcoming: {
                    url: string;
                    byteRange?: [number, number];
                  }[] = [];
                  for (const frag of details.fragments) {
                    if (upcoming.length >= 8) break;
                    const start = Number(frag.start) || 0;
                    const end = start + (Number(frag.duration) || 0);
                    // Only fragments at/after the playhead.
                    if (end <= t) continue;
                    if (!frag.url) continue;
                    const br = frag.byteRange as [number, number] | null;
                    upcoming.push({
                      url: frag.url,
                      byteRange:
                        br && Number(br[1]) > 0 ? [Number(br[0]), Number(br[1])] : undefined,
                    });
                  }
                  // The init segment (EXT-X-MAP) rides the same pool.
                  const initSegment = (
                    details as unknown as { initSegment?: { url?: string } }
                  ).initSegment;
                  if (initSegment?.url) {
                    upcoming.unshift({ url: initSegment.url });
                  }
                  prefetchSegments(upcoming);
                } catch {
                  // prefetch is best-effort — never disturb playback
                }
              };
              hls.on(HlsCtor.Events.FRAG_BUFFERED, () => {
                if (disposed || buildIdRef.current !== myBuildId) return;
                warmUpcomingSegments();
              });
              video.addEventListener('seeked', warmUpcomingSegments);
              hls.on(HlsCtor.Events.LEVEL_SWITCHED, () => {
                if (disposed || buildIdRef.current !== myBuildId) return;
                warmUpcomingSegments();
              });

              hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
                if (disposed || buildIdRef.current !== myBuildId) return;
                try {
                  setupHlsQualityMenu();
                } catch (err) {
                  console.error('[aniraku] quality menu setup failed:', err);
                }
                warmUpcomingSegments();
                console.debug(
                  '[aniraku] MANIFEST_PARSED — levels:',
                  (hls.levels || []).map((l: any) => `${l?.height}p/${Math.round((l?.bitrate || 0) / 1000)}k`),
                  'sourceQualityOptions:',
                  (candidatesRef.current ?? []).filter((c: any) => c?.quality).length,
                );
              });
              hls.on(HlsCtor.Events.LEVELS_UPDATED, () => {
                if (disposed || buildIdRef.current !== myBuildId) return;
                try {
                  setupHlsQualityMenu();
                } catch (err) {
                  console.error('[aniraku] quality menu setup failed:', err);
                }
              });
              // Safety re-run: if the manifest parsed before ArtPlayer's
              // settings were mounted, the earlier update() silently no-ops.
              const qualityRetryTimer = setTimeout(() => {
                if (disposed || buildIdRef.current !== myBuildId) return;
                if ((hls.levels || []).length > 0) {
                  try {
                    setupHlsQualityMenu();
                  } catch {
                    // retry is best-effort
                  }
                }
              }, 2500);
              void qualityRetryTimer;
              hls.on(HlsCtor.Events.LEVEL_SWITCHED, () => {
                if (disposed || buildIdRef.current !== myBuildId) return;
                // Tooltip-only sync — the selector rebuild happens through
                // hlsQualitySyncRef (assigned by the latest menu setup).
                hlsQualitySyncRef?.();
              });
              const played = video.play() as unknown;
              if (
                played &&
                typeof (played as Promise<void>).catch === 'function'
              ) {
                (played as Promise<void>).catch(() => {});
              }
              resetSegmentPool();
              try {
                hls.loadSource(hlsTransportPlan[hlsTransportIndex]);
                hls.attachMedia(video);
                hlsRef.current = hls;
              } catch {
                fail();
              }
            };

            // Native HLS branch: hosts verified on the direct path (the
            // reference build's CDN rule) — MSE only on failure or when a
            // rendition has been pinned (forceMse).
            if (
              !forceMse &&
              shouldPreferNativeHls(url) &&
              video.canPlayType('application/vnd.apple.mpegurl')
            ) {
              video.onerror = () => {
                if (disposed || buildIdRef.current !== myBuildId) return;
                if (hlsTransportIndex + 1 < hlsTransportPlan.length) {
                  hlsTransportIndex += 1;
                  try {
                    startNativeHlsAttempt();
                  } catch {
                    video.onerror = null;
                    void startHlsJsEngine();
                  }
                  return;
                }
                void startHlsJsEngine();
              };
              try {
                startNativeHlsAttempt();
              } catch {
                video.onerror = null;
                await startHlsJsEngine();
              }
              return;
            }
            await startHlsJsEngine();
          },
        },
      };
      if (initialSubtitleTrack && initialSubtitleTypePromise) {
        playerConfig.subtitle = {
          url: proxied(initialSubtitleTrack.url),
          type: await initialSubtitleTypePromise,
          name: initialSubtitleTrack.label,
          encoding: 'utf-8',
          style: getSubtitleStyle(subtitlePreferencesRef.current),
        };
      }

      let Artplayer: typeof import('artplayer').default;
      try {
        const mod = await import('artplayer');
        Artplayer = mod.default;
      } catch {
        showToast('Player failed to load — check your connection.', {
          duration: 6000,
        });
        return;
      }
      if (disposed || buildIdRef.current !== myBuildId) return;
      destroyPlayer();
      // Long-press speed cap for touch (reference embed uses 2×).
      Artplayer.FAST_FORWARD_VALUE = 2;
      const art = new Artplayer(playerConfig);

      // Why we need real-player confirmation rather than frame timing:
      //
      // `loadeddata` only proves a frame is DECODABLE — the compositor may
      // not have presented it yet, and dissolving early shows one black
      // presented frame (the exact glitch this hand-off exists to hide).
      // `requestVideoFrameCallback` fires from the presentation pipeline
      // itself, so on Chromium/Firefox it means a frame is on screen.
      // Safari < 15.4 lacks rVFC; there the old loadeddata/canplay pair
      // plus Watch's double-rAF remains the best available signal.
      //
      // Why rVFC instead of measuring Watch-side timing (timeouts, rAFs,
      // CSS transitions):
      //
      // Every proxy — a 520ms timer, a 2×rAF delay, a CSS transition end —
      // guesses at the same unobservable event ("has a frame been
      // presented?") and occasionally guesses wrong: too early shows
      // black, too late leaves the shell visibly lagging behind playback
      // that already started. rVFC observes the event. It is also the
      // cheapest signal: one callback registration on the live element,
      // no polling, no timers left running under the player.
      let playerReadyNotified = false;
      const notifyPlayerReady = () => {
        if (disposed || buildIdRef.current !== myBuildId) return;
        if (playerReadyNotified) return;
        playerReadyNotified = true;
        onReadyRef.current?.();
      };

      const videoEl = art.video as
        | (HTMLVideoElement & {
            requestVideoFrameCallback?: (
              cb: (now: DOMHighResTimeStamp, meta: unknown) => void,
            ) => number;
            cancelVideoFrameCallback?: (handle: number) => void;
          })
        | undefined;
      presentedVideoEl = videoEl;
      const waitForPresentedFrame = () => {
        if (!videoEl || playerReadyNotified) return;
        if (typeof videoEl.requestVideoFrameCallback === 'function') {
          // One registration only — a second rVFC queued while paused
          // waits for the NEXT presented frame, which is exactly the
          // multi-second shell lag this hand-off must not have. If this
          // element is already ≥2, the queued callback fires on the next
          // presented frame; the duplicate call below was the bug.
          if (presentedFrameHandle != null) return;
          presentedFrameHandle = videoEl.requestVideoFrameCallback(() => {
            notifyPlayerReady();
          });
          // A paused element may never present another frame (autoplay
          // blocked before any play call). If it already holds a decoded
          // frame, signal now anyway — the shell poster underneath is
          // pixel-identical, so there is nothing to flash; waiting for a
          // presentation that may never come leaves the shell lagging
          // seconds behind a paused-but-ready player.
          if (videoEl.readyState >= 2) notifyPlayerReady();
        } else {
          // No rVFC (older Safari): fall back to the decodable-frame
          // events; Watch's double-rAF still guards one presentational
          // frame there.
          art.on('video:loadeddata', notifyPlayerReady);
          art.on('video:canplay', notifyPlayerReady);
          if (videoEl.readyState >= 2) notifyPlayerReady();
        }
      };
      // rVFC only fires for frames that will be presented — register it
      // before any playback attempt so the first presented frame is
      // never missed, and cancel it on teardown below.
      waitForPresentedFrame();
      if (videoEl && videoEl.readyState >= 2) {
        // Already buffered before listeners attached: still route
        // through the presentation callback rather than signalling now.
        waitForPresentedFrame();
      }

      // Horizontal volume adapter: stock ArtPlayer drives its volume slider
      // in vertical terms (inline height on the fill, inline top on the
      // thumb), while the replica design lays the track horizontally inside
      // the pill. Map every volumechange onto the horizontal fill width and
      // thumb position; the CSS !important top pins the thumb vertically.
      const syncVolumeUI = () => {
        const playerEl = art.template?.$player as HTMLElement | undefined;
        const raw = art.muted ? 0 : art.volume;
        const vol = Math.min(1, Math.max(0, Number(raw) || 0));
        const fill = playerEl?.querySelector<HTMLElement>('.art-volume-loaded');
        if (fill) fill.style.width = `${vol * 100}%`;
        const thumb = playerEl?.querySelector<HTMLElement>(
          '.art-volume-indicator',
        );
        if (thumb) thumb.style.left = `${vol * 100}%`;
      };
      art.on('video:volumechange', syncVolumeUI);
      syncVolumeUI();

      const savedPlayerPreferences = playerPreferencesRef.current;
      art.volume = savedPlayerPreferences.volume;
      art.muted = savedPlayerPreferences.muted;
      if (art.video) art.video.playbackRate = savedPlayerPreferences.playbackRate;
      const persistCurrentPlayerPreferences = () => {
        playerPreferencesRef.current = {
          ...playerPreferencesRef.current,
          volume: Number.isFinite(Number(art.volume))
            ? Number(art.volume)
            : playerPreferencesRef.current.volume,
          muted: Boolean(art.muted),
          playbackRate: Number.isFinite(Number(art.video?.playbackRate))
            ? Number(art.video.playbackRate)
            : playerPreferencesRef.current.playbackRate,
        };
        persistPlayerPreferences(playerPreferencesRef.current);
      };
      art.video?.addEventListener(
        'volumechange',
        persistCurrentPlayerPreferences,
      );
      art.video?.addEventListener(
        'ratechange',
        persistCurrentPlayerPreferences,
      );

      // Autoplay with the browser's unmuted → muted fallback chain (the old
      // vidstack readiness effect's exact behavior).
      if (autoPlay) {
        const tryPlay = (muted: boolean) => {
          const video = art.video;
          if (!video) return;
          if (muted) {
            video.muted = true;
            art.muted = true;
          }
          const played = video.play() as unknown;
          if (played && typeof (played as Promise<void>).catch === 'function') {
            (played as Promise<void>).catch(() => {
              if (!muted) tryPlay(true);
            });
          }
        };
        if (art.video && art.video.readyState >= 1) tryPlay(false);
        else
          art.video?.addEventListener('canplay', () => tryPlay(false), {
            once: true,
          });
      }

      // Resume position: episode progress on mount, preserved position
      // across quality-engine rebuilds.
      if (pendingResumeRef.current != null && pendingResumeRef.current > 0) {
        const resumeAt = pendingResumeRef.current;
        pendingResumeRef.current = null;
        const applyResume = () => {
          // Never seek after destroy/rebuild — the listener may outlive it.
          if (disposed || buildIdRef.current !== myBuildId) return;
          try {
            art.video.currentTime = resumeAt;
            resumeAppliedRef.current = true; // seek-once per episode load
          } catch {
            // metadata not ready yet
          }
        };
        if (art.video && art.video.readyState >= 1) applyResume();
        else
          art.video?.addEventListener('loadedmetadata', applyResume, {
            once: true,
          });
      }

      // Timeline hover preview + intro/outro markers + full-buffer cache
      // indicator — both mount into the progress-bar inner layer.
      const progressInner =
        art.video
          ?.closest('.art-video-player')
          ?.querySelector('.art-control-progress-inner') ?? null;
      bufferIndicatorCleanupRef.current = createFullBufferIndicator(
        art.video,
        progressInner,
      );
      // Hover frame preview (desktop pointers only): hidden second video
      // + canvas above the bar — needs the ORIGINAL source URL (the main
      // video's src is a MediaSource blob once hls.js attaches, useless to
      // a second element) plus the same proxy the main engine uses.
      const artRoot = art.video?.closest('.art-video-player') ?? null;
      hoverPreviewCleanupRef.current = createHoverFramePreview({
        video: art.video,
        control: artRoot?.querySelector('.art-control-progress') ?? null,
        root: artRoot,
        src,
        isHls: srcType === 'hls',
        hlsLoader: hlsPreloadPromiseRef.current,
        buildUrl: proxied,
      });
      timelineHoverCleanupRef.current = createTimelineHoverPreview(
        art.video,
        progressInner,
        () => skipSegmentsRef.current,
      );
      // Chapter segments (Intro │ Main episode │ Outro) — same mount point
      // as the buffer indicator, appended after it + the hover-marker layer
      // so DOM order fixes the stacking (see PlayerStyles.css z-index note).
      // The [anirakuSkip] mirror effect calls .refresh() on every segment
      // write/reset; duration events refresh the percentages inside.
      chapterLayerRef.current = createChapterSegmentsLayer(
        art.video,
        progressInner,
        () => skipSegmentsRef.current,
      );

      // ArtPlayer retries a video error by re-assigning art.url, which
      // flushes the MediaSource buffer. hls.js owns HLS recovery — remove
      // only ArtPlayer's internal retry and keep the candidate-advance
      // fallback for non-HLS media.
      art.off('video:error');
      art.on('video:error', () => {
        const video = art.video;
        const message = String(video?.error?.message || '');
        // Some devices / headless environments expose no audio renderer:
        // the element dies with AUDIO_RENDERER_ERROR even though the stream
        // is healthy. Recover the same source muted instead of burning
        // through servers that are actually fine.
        if (
          video &&
          !video.muted &&
          /AUDIO_RENDERER|audio render/i.test(message)
        ) {
          art.muted = true;
          try {
            hlsRef.current?.recoverMediaError();
          } catch {
            // No HLS engine (native path) — the muted play call below is
            // still the correct recovery.
          }
          const played = video.play() as unknown;
          if (
            played &&
            typeof (played as Promise<void>).catch === 'function'
          ) {
            (played as Promise<void>).catch(() => {});
          }
          showToast('This device has no audio output — playing muted.', {
            type: 'warning',
            duration: 6000,
          });
          return;
        }
        if (hlsRef.current) return;
        advanceOnError();
      });

      const artFlags = art as unknown as Record<string, unknown>;
      artFlags._anirakuSubtitles = subtitleTracks;
      artFlags._anirakuSwitchSubtitle = switchSubtitleTrack;
      artFlags._anirakuActiveSubtitleUrl = preferredSubtitleTrack?.url || null;
      artFlags._anirakuSubtitleEnabled =
        Boolean(preferredSubtitleTrack) && !captionsDisabled;
      if (!preferredSubtitleTrack || captionsDisabled) {
        // Persisted Off (or no tracks): hide the cue layer but keep the
        // source mounted so Off → On switching keeps working.
        const el = art.template.$subtitle;
        if (el) {
          el.style.display = 'none';
          el.innerHTML = '';
        }
        const textTrack = art.subtitle.textTrack;
        if (textTrack) {
          try {
            textTrack.mode = 'disabled';
          } catch {
            // track already gone
          }
        }
      }
      art.on('subtitleLoad', () => {
        const enabled = artFlags._anirakuSubtitleEnabled === true;
        try {
          const textTrack = art.subtitle.textTrack;
          if (textTrack) {
            textTrack.mode = enabled ? 'showing' : 'disabled';
          }
        } catch {
          // track already gone
        }
        if (enabled) {
          applySubtitleStyle(art, subtitlePreferencesRef.current);
        }
      });
      art.on('subtitleAfterUpdate', () => {
        if (artFlags._anirakuSubtitleEnabled !== true) {
          const el = art.template.$subtitle;
          if (el) {
            el.style.display = 'none';
            el.innerHTML = '';
          }
          return;
        }
        applySubtitleStyle(art, subtitlePreferencesRef.current);
      });

      art.on('video:ended', () => {
        // Completion record runs first, before the transition
        // lock/auto-next below can swallow or delay anything; it is
        // idempotent, so a locked-out second ended never double-writes.
        saveEpisodeCompletion(art.video?.duration);
        void handlePlaybackEndedRef.current();
      });

      // Lock page scroll while fullscreen (also iOS native fullscreen, which
      // re-scrolls the page behind it).
      let scrollY = 0;
      art.on('fullscreen', (state: boolean) => {
        if (state) {
          scrollY = window.scrollY;
          document.documentElement.classList.add('body-hidden');
        } else {
          document.documentElement.classList.remove('body-hidden');
          window.scrollTo({ top: scrollY, left: 0, behavior: 'auto' });
        }
      });

      // P0: the banner poster must never trap the control strip. Hide the
      // moment playback starts (both events — `playing` alone never fires
      // while autoplay is blocked/stalled), on the first pointer contact
      // with the exposed strip (mousemove/tap), and whenever the settings
      // panel opens (its popup renders above the strip into the poster's
      // area). The CSS bottom-cut on `.watch-art-poster` is what lets these
      // pointer events reach ArtPlayer in the first place.
      //
      // Each hide also notifies Watch (once): the loading shell fades on
      // THIS signal, not on frame-ready. Between frame-ready and poster-
      // hide the shell stays behind the native poster (z2), so the viewer
      // sees the live poster layer — never a bare bottom-cut thumbnail.
      let posterHiddenNotified = false;
      const hideNativePoster = () => {
        setPosterHidden(true);
        if (!posterHiddenNotified) {
          posterHiddenNotified = true;
          onPosterHiddenRef.current?.();
        }
      };
      art.on('video:play', hideNativePoster);
      art.on('video:playing', hideNativePoster);
      art.on('mousemove', hideNativePoster);
      art.on('setting', (show) => {
        if (show) hideNativePoster();
      });

      // Throttled clock (re-renders the Skip Intro/Outro prompt overlay) + watch
      // progress persistence — same 500ms / 10s cadence as the reference.
      let lastSave = 0;
      let lastRender = 0;
      art.on('video:timeupdate', () => {
        const now = Date.now();
        const position = Number(art.video?.currentTime) || 0;

        // First genuine playback of this episode → Watch
        // records it through its dual-write history path (a direct-URL
        // first visit never runs handleEpisodeSelect, so a first-ever
        // session had no history entry until a click/auto-next). The
        // history upsert fires on the FIRST `video:timeupdate`, never on
        // page load, so a page you never play is never marked watched.
        // Runs before the 10s throttle; publishHistoryNow's first await
        // yields past this handler, so the position write below lands
        // before the flush reads it.
        if (position > 0 && !playbackStartRecordedRef.current) {
          playbackStartRecordedRef.current = true;
          onPlaybackStartRef.current?.();
        }

        // Auto-skip only once per segment and only when playback is actually
        // inside a verified interval. This prevents repeated jumps, false
        // positives at the beginning of an episode, and seek-loop behavior.
        if (autoSkipRef.current) {
          const latestSegments = skipSegmentsRef.current;
          for (const type of ['intro', 'outro'] as const) {
            const segment = latestSegments[type];
            if (!segment) continue;
            if (position < segment.start - 3) {
              autoSkippedRef.current[type] = false;
              if (autoSkipFailuresRef.current[type]) {
                const cleared = {
                  ...autoSkipFailuresRef.current,
                  [type]: false,
                };
                autoSkipFailuresRef.current = cleared;
                setAutoSkipFailures(cleared);
              }
            }
            if (
              !autoSkippedRef.current[type] &&
              !autoSkipFailuresRef.current[type] &&
              position >= segment.start - 0.25 &&
              position < segment.end - 0.5
            ) {
              if (attemptSkipSegment(art.video, segment)) {
                autoSkippedRef.current[type] = true;
              } else {
                const failures = {
                  ...autoSkipFailuresRef.current,
                  [type]: true,
                };
                autoSkipFailuresRef.current = failures;
                setAutoSkipFailures(failures);
                showToast(
                  type === 'intro'
                    ? 'Automatic intro skip failed — use Skip Intro'
                    : 'Automatic outro skip failed — use Skip Outro',
                  { type: 'warning' },
                );
              }
              break;
            }
          }
        }

        if (now - lastRender > 500) {
          lastRender = now;
          setCurrentTime(position);
        }
        if (now - lastSave < 10_000) return;
        lastSave = now;
        // Frozen while history recording is paused (freeze-everything
        // semantics): position still renders in-session, nothing persists.
        if (isHistoryPaused()) return;
        const savedPosition = Math.floor(Number(art.video?.currentTime) || 0);
        const savedDuration = Math.floor(Number(art.video?.duration) || 0);
        const allPlaybackInfo = JSON.parse(
          localStorage.getItem('all_episode_times') || '{}',
        );
        allPlaybackInfo[episodeKey] = {
          currentTime: savedPosition,
          playbackPercentage:
            (savedPosition / (savedDuration || 1)) * 100,
          // Timestamped write so mergeHistoryRow's newest-timestamp tiebreak
          // has data (previously clobbered reconcile's stamps).
          timestamp: now,
        };
        localStorage.setItem(
          'all_episode_times',
          JSON.stringify(allPlaybackInfo),
        );
        // Sync-threshold setting (%) gates the `watching` provider push.
        if (
          savedDuration > 0 &&
          savedPosition >= savedDuration * ((settings.syncThreshold || 80) / 100)
        ) {
          pushProviderProgress('watching', savedPosition, savedDuration);
        }
      });

      artInstanceRef.current = art;
      // Tie this instance to the episode load that requested it — a resume
      // seed may only direct-seek an instance built for the same token.
      instanceEpisodeTokenRef.current = resumeTokenRef.current;

      // ONE `document` keydown in the CAPTURE phase, owned by the player and
      // registered only while an ArtPlayer instance exists: this effect's
      // cleanup AND destroyPlayer() both call removePlayerKeydown() (proof of
      // removal below), and the attach idempotently detaches any previous
      // handler first — the double-fire class of bug that once removed the
      // legacy Watch handler. ArtPlayer's own hotkeys are disabled
      // (`hotkey: false` in playerConfig) so nothing
      // double-fires from inside art either.
      //
      // Plain unmodified keys only: Aniraku declares `ctrl`
      // but never reads it — we implement that guard and extend it to
      // shift/alt because useGlobalShortcuts owns every modified chord
      // (Shift+D/M/N/P/B/T/V/?, Ctrl/Cmd+S, Ctrl/Cmd/Meta+, …); with it the
      // two key tables can never both match one event.
      // Ownership notes (full table in the report): KeyT stays skipped —
      // theater belongs to useGlobalShortcuts' unmodified-t contract (a
      // player-side KeyT would double-toggle through Watch's single
      // `aniraku:shortcut` listener). KeyD/KeyS cycle the pools Watch hands
      // down via sourceCycleRef.
      // KeyK is our one addition — Aniraku has no K, but the app's own
      // ShortcutsPopup advertises "K / Space". Aniraku's handler contains
      // no download key, so there is nothing to skip there.
      const handlePlayerKeydown = (e: KeyboardEvent) => {
        const liveArt = artInstanceRef.current;
        if (!liveArt) return;
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName;
        // Aniraku guard: typing targets, buttons and
        // links keep native behavior — comments box, search, and any focused
        // control (also keeps DropSearch's ArrowUp/Down/Enter result
        // navigation intact, which only runs while its input/links hold
        // focus).
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (tag === 'BUTTON' || tag === 'A' || target?.isContentEditable)
          return;
        // Additive hardening (same pattern useGlobalShortcuts applies to its
        // synthetic events): role-based text hosts that aren't natively
        // editable still keep their keys. Nothing in today's player tree
        // uses these roles — ArtPlayer ships no ARIA roles at all — so this
        // only guards future/comment widgets.
        if (
          target?.closest?.(
            '[contenteditable=""], [contenteditable="true"], [role="textbox"], [role="combobox"], [role="searchbox"]',
          )
        )
          return;
        if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;

        const key = e.code;
        const video = liveArt.video;
        if (!video) return;

        if (key === 'Space' || key === 'KeyK') {
          // K is not an Aniraku key — it exists so the popup's advertised
          // "K / Space" row stays truthful.
          e.preventDefault();
          liveArt.toggle();
          return;
        }
        if (key === 'ArrowLeft' || key === 'KeyJ' || key === 'Home') {
          // Home/End seek by the same step, clamps and toast as the
          // ArrowLeft/KeyJ branch below (Home ≡ −SEEK_SECONDS,
          // End ≡ +SEEK_SECONDS).
          e.preventDefault();
          const nextTime = seekVideoBy(liveArt, -SEEK_SECONDS);
          if (nextTime !== null) {
            showToast(`−${SEEK_SECONDS}s · ${formatTime(nextTime)}`);
          }
          return;
        }
        if (key === 'ArrowRight' || key === 'KeyL' || key === 'End') {
          e.preventDefault();
          const nextTime = seekVideoBy(liveArt, SEEK_SECONDS);
          if (nextTime !== null) {
            showToast(`+${SEEK_SECONDS}s · ${formatTime(nextTime)}`);
          }
          return;
        }
        if (key === 'ArrowUp') {
          e.preventDefault();
          const vol = Math.min(1, liveArt.volume + 0.05);
          liveArt.volume = vol;
          showToast(`Volume ${Math.round(vol * 100)}%`);
          return;
        }
        if (key === 'ArrowDown') {
          e.preventDefault();
          const vol = Math.max(0, liveArt.volume - 0.05);
          liveArt.volume = vol;
          showToast(`Volume ${Math.round(vol * 100)}%`);
          return;
        }
        if (key === 'KeyF') {
          e.preventDefault();
          e.stopImmediatePropagation();
          // Aniraku's `fsRequest` fallback is unneeded: this listener only
          // exists while an ArtPlayer instance is mounted.
          liveArt.fullscreen = !liveArt.fullscreen;
          return;
        }
        if (key === 'KeyP') {
          e.preventDefault();
          try {
            liveArt.pip = !liveArt.pip;
          } catch {
            /* not supported */
          }
          return;
        }
        if (key === 'KeyM') {
          e.preventDefault();
          liveArt.muted = !liveArt.muted;
          showToast(
            liveArt.muted
              ? 'Muted'
              : `Volume ${Math.round(liveArt.volume * 100)}%`,
          );
          return;
        }
        if (key === 'KeyC') {
          e.preventDefault();
          const flags = liveArt as unknown as {
            _anirakuSubtitles?: SubtitleTrack[];
            _anirakuSwitchSubtitle?: (track: SubtitleTrack | null) => unknown;
            _anirakuActiveSubtitleUrl?: string | null;
            _anirakuSubtitleEnabled?: boolean;
          };
          const subtitles = flags._anirakuSubtitles || [];
          if (
            subtitles.length > 0 &&
            typeof flags._anirakuSwitchSubtitle === 'function'
          ) {
            // Our switch keeps the subtitle SOURCE mounted when captions are
            // Off (switchSubtitleTrack), so Aniraku's `art.subtitle.url`
            // fallback would report a stale track — when the enabled flag is
            // off, start the cycle from Off instead (C is a true toggle for
            // single-track episodes, a track cycle + Off otherwise).
            const subtitleApi = liveArt.subtitle as unknown as
              | { option?: { url?: string }; url?: string }
              | undefined;
            const currentSub =
              flags._anirakuSubtitleEnabled === true
                ? flags._anirakuActiveSubtitleUrl ||
                  subtitleApi?.option?.url ||
                  subtitleApi?.url ||
                  null
                : null;
            const currentIdx = subtitles.findIndex(
              (s) => s.url === currentSub,
            );
            const nextIdx = (currentIdx + 1) % (subtitles.length + 1);
            void flags._anirakuSwitchSubtitle(
              nextIdx >= subtitles.length ? null : subtitles[nextIdx],
            );
          } else {
            showToast('No subtitles available');
          }
          return;
        }
        if (key === 'KeyN') {
          // Aniraku is silent at the end of the list
          // no such toast exists anywhere in its source.
          e.preventDefault();
          if (hasNext) onNextEpisodeRef.current();
          return;
        }
        if (key === 'KeyB') {
          // Aniraku is silent at the start too; its
          // "This is the first episode" string belongs to the prev BUTTON
          // which our own button keeps — body-by-body the
          // key handler carries no toast.
          e.preventDefault();
          if (hasPrev) onPrevEpisodeRef.current();
          return;
        }
        // Source cycle.
        // Pool = SUB servers then DUB servers, keyed `${lang}:${name}` —
        // the same key as Watch's keyOf and MediaSource's serverKey, so a
        // selection always lands on a real handleSelectServer entry. Both
        // keys no-op below 2 candidates; a missed findIndex (-1) rolls to
        // entry 0. Toasts use the shared Toaster.
        if (key === 'KeyD' || key === 'KeyS') {
          e.preventDefault();
          const { serversSub, serversDub, selectedServer, onSelectServer } =
            sourceCycleRef.current;
          if (!onSelectServer) return;
          type SourceChoice = {
            key: string;
            lang: 'sub' | 'dub';
            label: string;
          };
          const allSources: SourceChoice[] = [
            ...serversSub
              .filter((s: any) => s?.name)
              .map((s: any) => ({
                key: `sub:${s.name}`,
                lang: 'sub' as const,
                label: String(s.name),
              })),
            ...serversDub
              .filter((s: any) => s?.name)
              .map((s: any) => ({
                key: `dub:${s.name}`,
                lang: 'dub' as const,
                label: String(s.name),
              })),
          ];
          if (allSources.length < 2) return;
          const currentIdx = allSources.findIndex(
            (s) => s.key === selectedServer,
          );
          if (key === 'KeyD') {
            const nextSource =
              allSources[(currentIdx + 1) % allSources.length];
            if (nextSource) {
              onSelectServer(nextSource.key, nextSource.lang);
              showToast(
                `${nextSource.lang.toUpperCase()} via ${nextSource.label}`,
              );
            }
            return;
          }
          // KeyS walks past entries equal to the active one first — a no-op
          // over our unique `${lang}:${name}` keys, kept so pools
          // with colliding names behave exactly like Aniraku's.
          let nextIdx = (currentIdx + 1) % allSources.length;
          let attempts = 0;
          while (
            allSources[nextIdx]?.key === selectedServer &&
            attempts < allSources.length
          ) {
            nextIdx = (nextIdx + 1) % allSources.length;
            attempts++;
          }
          const nextSource = allSources[nextIdx];
          if (nextSource) {
            onSelectServer(nextSource.key, nextSource.lang);
            showToast(`${nextSource.label} (${nextSource.lang.toUpperCase()})`);
          }
          return;
        }
        if (key === 'Comma') {
          e.preventDefault();
          const speeds = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
          const current = video.playbackRate;
          const idx = speeds.findIndex((s) => s >= current);
          const next = idx > 0 ? speeds[idx - 1] : speeds[0];
          video.playbackRate = next; // `ratechange` listener persists it
          showToast(`Speed ${next}x`);
          return;
        }
        if (key === 'Period') {
          e.preventDefault();
          const speeds = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
          const current = video.playbackRate;
          const idx = speeds.findIndex((s) => s > current);
          const next = idx >= 0 ? speeds[idx] : speeds[speeds.length - 1];
          video.playbackRate = next;
          showToast(`Speed ${next}x`);
          return;
        }
        if (key === 'Escape') {
          // Take Escape only for state the player owns — native fullscreen,
          // ArtPlayer web-fs (config sets fullscreenWeb: true), or theater
          // (21/9 aspect mirror) — and pass it through otherwise, so
          // overlayStack's Escape and other bubble-phase owners (MediaSource
          // dropdowns, trailer modal, navbar search) keep their key whenever
          // the player is in none of those states. Theater-off rides Watch's
          // single `aniraku:shortcut` listener (case 'theater' toggles it
          // off); Escape is in neither useGlobalShortcuts' table nor
          // overlayStack's contract, so no double-fire. Known tiering edge:
          // with theater on and an overlay open, the first Escape drops
          // theater and the second closes the overlay — overlayStack exposes
          // no open-state query we could consult from here.
          const inNativeFs = Boolean(
            liveArt.fullscreen || document.fullscreenElement,
          );
          const inWebFs = liveArt.fullscreenWeb === true;
          const inTheater = aspectRatioRef.current === '21/9';
          if (!inNativeFs && !inWebFs && !inTheater) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          if (document.fullscreenElement) {
            void document.exitFullscreen().catch(() => {});
          } else if (liveArt.fullscreen) {
            liveArt.fullscreen = false;
          }
          if (liveArt.fullscreenWeb) liveArt.fullscreenWeb = false;
          if (inTheater) {
            window.dispatchEvent(
              new CustomEvent('aniraku:shortcut', {
                detail: { action: 'theater' },
              }),
            );
          }
          return;
        }
      };
      if (playerKeydownHandlerRef.current) {
        document.removeEventListener(
          'keydown',
          playerKeydownHandlerRef.current,
          true,
        );
      }
      document.addEventListener('keydown', handlePlayerKeydown, true);
      playerKeydownHandlerRef.current = handlePlayerKeydown;
    })();

    return () => {
      disposed = true;
      if (
        presentedFrameHandle != null &&
        typeof presentedVideoEl?.cancelVideoFrameCallback === 'function'
      ) {
        presentedVideoEl.cancelVideoFrameCallback(presentedFrameHandle);
      }
      // Rebuild/unmount: drop this build's keyboard listener — the next
      // build re-attaches only after its own ArtPlayer instance exists, so
      // there is never a listener without a player nor a stacked second one.
      removePlayerKeydown();
    };
  }, [
    isEmbedded,
    src,
    srcType,
    subTracks,
    streamHeaders,
    hasNext,
    hasPrev,
    forceMse,
    episode,
    animeId,
    destroyPlayer,
    removePlayerKeydown,
    setSubtitlePreference,
  ]);

  // Manual skip overlay inputs: prompt window start-2..end-0.5
  // hidden while auto-skip is armed unless the attempt already ran or failed.
  const showSkipIntro = shouldShowManualSkipOverlay({
    segment: anirakuSkip.intro,
    currentTime,
    autoSkip,
    autoSkipFailed: autoSkipFailures.intro,
    autoSkipHandled: autoSkippedRef.current.intro,
  });
  const showSkipOutro = shouldShowManualSkipOverlay({
    segment: anirakuSkip.outro,
    currentTime,
    autoSkip,
    autoSkipFailed: autoSkipFailures.outro,
    autoSkipHandled: autoSkippedRef.current.outro,
  });
  const handleSkipSegment = (type: 'intro' | 'outro') => {
    skipSegmentNow(type);
  };

  // No-source overlay: a discovery dead-end instead of a dead
  // black box. Same panel conventions as the ended overlay above (absolute
  // inset, rgba backdrop, navBtnStyle actions); shown per mode — HLS mode
  // when /stream failed or returned no sources, embed mode when the URL
  // never arrived.
  const noSourceMissing = isEmbedded ? embedMissing : sourceFailed;
  const noSourceOverlay = noSourceMissing ? (
    <div
      className='watch-no-source'
      role='status'
      aria-label='No streaming source available'
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 8,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 14,
        background: 'rgba(0,0,0,0.82)',
        backdropFilter: 'blur(4px)',
        textAlign: 'center',
        padding: 24,
      }}
    >
      <div>
        <div
          style={{
            fontSize: 20,
            fontWeight: 700,
            color: '#f1f5f9',
            marginBottom: 6,
          }}
        >
          No streaming source for this anime yet
        </div>
        <div style={{ fontSize: 13, color: '#94a3b8' }}>
          {isEmbedded
            ? 'This server returned no playable embed for this episode — retry, or pick another server.'
            : 'No provider returned a playable source for this episode right now — try again in a moment.'}
        </div>
      </div>
      <button
        type='button'
        onClick={retryStreamFetch}
        style={{
          ...navBtnStyle,
          background: 'var(--accent, var(--primary-accent, #ff5c3d))',
          color: '#0f172a',
        }}
      >
        <FaRedo /> Retry
      </button>
    </div>
  ) : null;

  // Shared control bar: Autoplay, Auto Skip, Auto Next, Lights (both modes)
  // plus embed-only Prev/Next — direct mode navigates through the ArtPlayer
  // controls, and the Lights dispatcher feeds the single `aniraku:shortcut`
  // listener in Watch.
  const controlBar = (
    <div className='player-menu'>
      <Button onClick={toggleAutoPlay} title='Self Explanatory'>
        {autoPlay ? <FaCheck /> : <RiCheckboxBlankFill />} Autoplay
      </Button>
      <Button
        onClick={toggleAutoSkip}
        title='Auto skip intros/outros.'
        data-autoskip={autoSkip}
      >
        {autoSkip ? <FaCheck /> : <RiCheckboxBlankFill />} Auto Skip
      </Button>
      {/* Embed-only: direct mode navigates via the ArtPlayer controls. */}
      {isEmbedded && (
        <>
          <Button
            className='epNav'
            onClick={onPrevEpisode}
            title='Previous Episode'
            disabled={!hasPrev}
          >
            <TbPlayerTrackPrev />
            {hasPrev ? (
              <>
                <span className='epShort'>{`EP ${episode - 1}`}</span>
                <span className='epLong'>{`Episode ${episode - 1}`}</span>
              </>
            ) : (
              'Prev'
            )}
          </Button>
          <Button
            onClick={onNextEpisode}
            title='Next Episode'
            disabled={!hasNext}
          >
            <TbPlayerTrackNext />
            {hasNext ? (
              <>
                <span className='epShort'>{`EP ${episode + 1}`}</span>
                <span className='epLong'>{`Episode ${episode + 1}`}</span>
              </>
            ) : (
              'Next'
            )}
          </Button>
        </>
      )}
      <Button onClick={toggleAutoNext} title='Auto next episode on end.'>
        {autoNext ? <FaCheck /> : <RiCheckboxBlankFill />} Auto Next
      </Button>
      <Button
        onClick={() =>
          window.dispatchEvent(
            new CustomEvent('aniraku:shortcut', {
              detail: { action: 'lights' },
            }),
          )
        }
        title='Dim background for immersion.'
        aria-pressed={lightsOn}
      >
        {lightsOn ? <FaCheck /> : <RiCheckboxBlankFill />}{' '}
        {lightsOn ? 'Lights Off' : 'Lights On'}
      </Button>
    </div>
  );

  return (
    <div
      style={{
        // No entrance scale/pop on the player root: it mounts underneath
        // the loading shell, and a 0.98→1 zoom would read as a glitch the
        // moment the shell dissolves over it.
        position: 'relative',
      }}
      className='player-cc'
    >
      {/* Embedded composition: iframe shell + shared control bar */}
      {isEmbedded ? (
        <EmbeddedPlayerWrapper>
          <EmbeddedIframeWrapper key={stableIframeKey} $aspect={aspectRatio}>
            {builtEmbeddedUrl && (
              <EmbeddedIframe
                ref={embedFrameRef}
                src={builtEmbeddedUrl}
                allowFullScreen
                allow='accelerometer; gyroscope; magnetometer; autoplay; fullscreen; picture-in-picture; screen-wake-lock'
                title={`${animeVideoTitle || 'Anime'} - Episode ${episodeNumber}`}
                sandbox={
                  isKiwiEmbedUrl(builtEmbeddedUrl) ||
                  isSandboxBlockedEmbed(builtEmbeddedUrl)
                    ? undefined
                    : 'allow-forms allow-modals allow-pointer-lock allow-presentation allow-popups allow-same-origin allow-scripts'
                }
                referrerPolicy='no-referrer-when-downgrade'
              />
            )}
            {noSourceOverlay}
          </EmbeddedIframeWrapper>
          {controlBar}
        </EmbeddedPlayerWrapper>
      ) : (
        <>
          {/* ArtPlayer mount — black 16:9 chrome frame. The poster is the
              episode still (first frame); clicking it starts playback rather
              than navigating away. It hides on the first video:play event. */}
          <PlayerViewport $aspect={aspectRatio}>
            <div
              className='watch-art-mount'
              ref={artMountRef}
              style={{ width: '100%', height: '100%' }}
            />
            {(poster || banner) && !posterHidden && !suppressPoster && (
              <div
                className='watch-art-poster'
                onClick={() => {
                  artInstanceRef.current?.play();
                }}
                style={{
                  cursor: 'pointer',
                  background: `url(${poster || banner}) center / cover no-repeat`,
                }}
                aria-hidden='true'
              />
            )}
            {/* Resume countdown:
                shown only for a >30s stored position; seeks on zero or the
                Resume button, "Start Over" dismisses without seeking.
                Bottom-center above the control strip — clears the
                chapters/buffer layers (z25 inside the progress inner) and
                the poster (z2), below the skip prompt (z100). Pointer
                events stay on this panel only; the once-registered
                document keydown keeps its BUTTON pass-through, so the
                overlay never swallows player keys. */}
            {resumeTarget != null && (
              <div
                className='watch-resume'
                role='dialog'
                aria-label='Resume playback'
                style={{
                  position: 'absolute',
                  bottom: 'calc(46px + env(safe-area-inset-bottom, 0px))',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  zIndex: 90,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 14,
                  padding: '14px 18px',
                  maxWidth: '92vw',
                  background: 'rgba(6,10,20,0.92)',
                  color: '#e2e8f0',
                  border: '1px solid rgba(255,255,255,0.12)',
                  borderRadius: 12,
                  boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
                  backdropFilter: 'blur(10px)',
                  WebkitBackdropFilter: 'blur(10px)',
                  pointerEvents: 'auto',
                }}
              >
                <div style={{ fontSize: 13 }}>
                  Resume from{' '}
                  <strong style={{ color: '#a5b4fc' }}>
                    {formatTime(resumeTarget)}
                  </strong>
                  ?
                  <div style={{ fontSize: 11, opacity: 0.7, marginTop: 2 }}>
                    Auto-resuming in {resumeCountdown}s
                  </div>
                </div>
                <button
                  type='button'
                  onClick={() => commitResume(resumeTokenRef.current)}
                  style={{
                    background:
                      'var(--accent, var(--primary-accent, #ff5c3d))',
                    color: '#0f172a',
                    border: 'none',
                    borderRadius: 8,
                    padding: '8px 14px',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                    minHeight: 40,
                  }}
                >
                  Resume
                </button>
                <button
                  type='button'
                  onClick={dismissResume}
                  style={{
                    background: 'transparent',
                    color: '#94a3b8',
                    border: '1px solid rgba(255,255,255,0.18)',
                    borderRadius: 8,
                    padding: '8px 14px',
                    fontSize: 13,
                    cursor: 'pointer',
                    minHeight: 40,
                  }}
                >
                  Start Over
                </button>
              </div>
            )}
            {/* Episode ended (auto-next off or final episode): Replay / Next
                instead of a black screen */}
            {showEndedOverlay && (
              <div
                className='watch-ended'
                role='dialog'
                aria-label='Episode finished'
                style={{
                  position: 'absolute',
                  inset: 0,
                  zIndex: 7,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 18,
                  background: 'rgba(0,0,0,0.82)',
                  backdropFilter: 'blur(4px)',
                  textAlign: 'center',
                  padding: 24,
                }}
              >
                <FaCheckCircle
                  size={44}
                  color='#22c55e'
                  style={{ opacity: 0.9 }}
                />
                <div>
                  <div
                    style={{
                      fontSize: 22,
                      fontWeight: 700,
                      color: '#f1f5f9',
                      marginBottom: 6,
                    }}
                  >
                    Episode {episodeNumber} finished
                  </div>
                  <div style={{ fontSize: 13, color: '#94a3b8' }}>
                    {hasNext
                      ? 'Auto-next is off — press Next to continue watching.'
                      : "You've watched every released episode."}
                  </div>
                </div>
                <div
                  style={{
                    display: 'flex',
                    gap: 10,
                    flexWrap: 'wrap',
                    justifyContent: 'center',
                  }}
                >
                  <button
                    type='button'
                    onClick={replayEpisode}
                    style={{
                      ...navBtnStyle,
                      background:
                        'var(--accent, var(--primary-accent, #ff5c3d))',
                      color: '#0f172a',
                    }}
                  >
                    <FaRedo /> Replay
                  </button>
                  {hasNext && (
                    <button
                      type='button'
                      onClick={() => onNextEpisode()}
                      style={navBtnStyle}
                    >
                      Next <FaStepForward />
                    </button>
                  )}
                  <button
                    type='button'
                    onClick={() => setShowEndedOverlay(false)}
                    style={navBtnStyle}
                    aria-label='Close'
                  >
                    <FaUndo /> Continue
                  </button>
                </div>
              </div>
            )}
            {noSourceOverlay}
            {/* Manual skip prompts: reference layout — Intro bottom-left,
                Outro bottom-right, above the control pills. */}
            {showSkipIntro && (
              <div
                className='watch-skip-overlay'
                aria-label='Skip intro'
                style={{
                  position: 'absolute',
                  left: '20px',
                  bottom: 'calc(90px + env(safe-area-inset-bottom, 0px))',
                  zIndex: 100,
                  pointerEvents: 'none',
                }}
              >
                <button
                  type='button'
                  className='watch-skip-btn'
                  onClick={() => handleSkipSegment('intro')}
                >
                  <span className='watch-skip-btn-text'>Skip Intro</span>
                </button>
              </div>
            )}
            {showSkipOutro && (
              <div
                className='watch-skip-overlay'
                aria-label='Skip outro'
                style={{
                  position: 'absolute',
                  right: '20px',
                  bottom: 'calc(90px + env(safe-area-inset-bottom, 0px))',
                  zIndex: 100,
                  pointerEvents: 'none',
                }}
              >
                <button
                  type='button'
                  className='watch-skip-btn'
                  onClick={() => handleSkipSegment('outro')}
                >
                  <span className='watch-skip-btn-text'>Skip Outro</span>
                </button>
              </div>
            )}
          </PlayerViewport>
          {controlBar}
        </>
      )}
    </div>
  );
}
