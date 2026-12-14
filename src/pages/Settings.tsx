import React, { useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { useNavigate } from 'react-router-dom';
import { IoArrowBack } from 'react-icons/io5';
import {
  FiGrid,
  FiSettings,
  FiSliders,
  FiUser,
  FiYoutube,
} from 'react-icons/fi';
import { MdOutlineKeyboard } from 'react-icons/md';
import { FaCat, FaLeaf, FaMoon } from 'react-icons/fa6';
import {
  FaBookmark,
  FaCheck,
  FaHistory,
  FaKey,
  FaLink,
  FaLock,
  FaSignOutAlt,
  FaSync,
  FaTrash,
  FaUnlink,
} from 'react-icons/fa';
import { useSettings } from '../components/Profile/SettingsProvider';
import { useTheme } from '../components/ThemeContext';
import ThemedSelect from '../components/ThemedSelect';
import { useAuth } from '../hooks/useAuth';
import { useNsfw } from '../hooks/useNsfw';
import { supabase } from '../lib/supabase';
import { showToast } from '../components/Toaster';
import ProviderIcon from '../components/ProviderIcon';
import {
  LOCAL_HISTORY_KEYS,
  clearWatchHistory,
  publishWatchHistory,
  readLocalHistoryRows,
  type HistoryRow,
} from '../lib/watchHistory';
import { useSeo } from '../utils/seo';
import {
  ANIRAKU_BOOKMARKS_KEY,
  BOOKMARKS_KEY,
  EPISODE_TRACK_KEY,
  PROVIDER_LABELS,
  getSyncStatus,
  readLocalBookmarks,
  syncAuthorize,
  syncDisconnect,
  syncProviderStatus,
  tokenHealth,
  upsertHistoryRows,
  writeLocalBookmarks,
  type BookmarkEntry,
  type SyncStatus,
} from '../lib/sync';
import { EPISODE_WATCH_TIMES_KEY } from '../lib/episodeWatchTimes';

// Settings page module. Mirrors the visual language of the settings modal
// in components/Profile/Settings.tsx: same styled shells and `--global-*`
// vars.
//
// Features added here beyond the modal copy:
//  1. Clear Bookmarks (two-step confirm) over the shared bookmark data layer
//     (`aniraku:bookmarks` + legacy `aniraku-bookmarks` locally, `bookmarks`
//     table server-side when signed in).
//  2. Inline page-local Undo (8s) after Clear Bookmarks / Clear Watch History
//     — delete-then-reinsert through the same data layer.
//  3. Two-step confirm on Clear Watch History (red armed label, auto-reverts
//     after ~4s).
//  4. Danger Zone → Delete Account: the `delete_my_account` RPC on this
//     Supabase project, with an honest best-effort fallback
//     (delete every row this app writes, then sign out) + limitation copy.
//  5. Account rows: email / Email verified yes-no / Member since / Sign Out,
//     sourced from the Supabase session + `profiles`.

// Local mirror of ThemeContext's theme union (same reason as the modal:
// ThemeContext no longer exports its mode type).
type ThemeMode = 'dark' | 'anilist' | 'catppuccin';

interface Preferences {
  defaultLanguage: string;
  titleLanguage: string;
  characterNameLanguage: string;
  openKeyboardShortcuts: string;
  spoilerProtection: string;
  comments: string;
  autoSync: string;
  syncThreshold: string;
  autoskipIntroOutro: string;
  autoPlay: string;
  autoNext: string;
  restoreDefaultPreferences: string;
  clearContinueWatching: string;
  openButton: string;
}

interface Option {
  value: string;
  label: string;
}

interface RowConfig {
  key: keyof Preferences;
  label: string;
  description: string;
  options?: Option[];
  action?: 'shortcuts';
}

const Goback = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2.75rem;
  height: 2.75rem;
  color: var(--global-text);
  font-size: 1.1rem;
  cursor: pointer;
  background: rgba(244, 241, 234, 0.06);
  border: 1px solid var(--line-strong);
  border-radius: 50%;
  transition:
    background-color 160ms ease,
    border-color 160ms ease,
    transform 160ms ease;

  &:hover {
    background-color: rgba(244, 241, 234, 0.12);
    border-color: rgba(244, 241, 234, 0.3);
  }
  &:active {
    transform: scale(0.95);
  }
`;

const SettingsLayout = styled.div`
  display: grid;
  grid-template-columns: 15rem minmax(0, 1fr);
  gap: clamp(1.25rem, 3vw, 2.5rem);
  align-items: start;

  @media (max-width: 860px) {
    grid-template-columns: 1fr;
    gap: 1rem;
  }
`;

const NavRail = styled.nav`
  position: sticky;
  top: 1rem;
  z-index: var(--z-index-above);
  display: flex;
  flex-direction: column;
  gap: 1.15rem;
  padding: 1rem;
  background: var(--surface-1);
  border: 1px solid var(--line-soft);
  border-radius: 1rem;

  /* Mobile + modal: one horizontal, scrollable chip strip that stays
     reachable while the panes scroll under it. */
  @media (max-width: 860px) {
    position: static;
    flex-direction: row;
    align-items: center;
    gap: 1rem;
    overflow-x: auto;
    padding: 0.5rem;
    background-color: var(--global-primary-bg);
    border-right: none;
    border-left: none;
    border-radius: 0;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  }
`;

const NavGroup = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.2rem;

  @media (max-width: 860px) {
    flex-direction: row;
    align-items: center;
    gap: 0.35rem;
  }
`;

const NavGroupLabel = styled.span`
  padding: 0 0.55rem 0.4rem;
  color: var(--global-text-muted);
  font-size: 0.66rem;
  font-weight: 750;
  letter-spacing: 0.12em;
  text-transform: uppercase;

  @media (max-width: 860px) {
    display: none;
  }
`;

const NavIcon = styled.span<{ $active: boolean }>`
  display: inline-flex;
  align-items: center;
  font-size: 1rem;
  color: ${({ $active }) =>
    $active ? 'var(--primary-accent)' : 'var(--global-text-muted)'};
  transition: color 160ms ease;
`;

const NavItem = styled.button<{ $active: boolean }>`
  position: relative;
  display: flex;
  gap: 0.6rem;
  align-items: center;
  min-height: 2.75rem;
  padding: 0.55rem 0.75rem;
  color: ${({ $active }) =>
    $active ? 'var(--global-text)' : 'var(--global-text-muted-strong)'};
  font-family: var(--app-font-family);
  font-size: 0.86rem;
  font-weight: ${({ $active }) => ($active ? 650 : 500)};
  text-align: left;
  cursor: pointer;
  background-color: ${({ $active }) =>
    $active ? 'rgba(244, 241, 234, 0.07)' : 'transparent'};
  border: 1px solid
    ${({ $active }) => ($active ? 'var(--line-soft)' : 'transparent')};
  border-radius: 0.7rem;
  transition:
    background-color 160ms ease,
    color 160ms ease,
    border-color 160ms ease;

  @media (min-width: 861px) {
    &::before {
      content: '';
      position: absolute;
      top: 25%;
      bottom: 25%;
      left: 0;
      width: 2px;
      background-color: var(--primary-accent);
      border-radius: var(--radius-pill);
      opacity: ${({ $active }) => ($active ? 1 : 0)};
      transition: opacity 160ms ease;
    }
  }

  @media (max-width: 860px) {
    padding: 0.5rem 0.9rem;
    white-space: nowrap;
    background-color: ${({ $active }) =>
      $active ? 'var(--global-text)' : 'var(--global-div)'};
    color: ${({ $active }) =>
      $active ? '#0b0d0b' : 'var(--global-text-muted)'};
    border: 1px solid
      ${({ $active }) => ($active ? 'var(--global-text)' : 'var(--line-soft)')};
    border-radius: var(--radius-pill);
  }

  &:hover {
    color: var(--global-text);
    background-color: rgba(244, 241, 234, 0.1);
  }

  @media (max-width: 860px) {
    &:hover {
      color: ${({ $active }) => ($active ? '#0b0d0b' : 'var(--global-text)')};
    }
  }
`;

const VersionChip = styled.span`
  margin-top: auto;
  padding: 0 0.55rem;
  color: var(--global-text-muted);
  font-size: 0.68rem;

  @media (max-width: 860px) {
    display: none;
  }
`;

const ShortcutList = styled.div`
  display: flex;
  flex-direction: column;
`;

const ShortcutRow = styled.div`
  display: flex;
  gap: 1rem;
  align-items: center;
  justify-content: space-between;
  padding: 0.65rem 0.25rem;
  border-bottom: 1px solid var(--global-border-color);

  &:last-child {
    border-bottom: none;
  }

  span {
    font-size: 0.9rem;
  }
`;

const KbdGroup = styled.span`
  display: inline-flex;
  gap: 0.3rem;
  align-items: center;
  font-size: 0.7rem;
  color: var(--global-text-muted);
`;

const Kbd = styled.kbd`
  padding: 0.2rem 0.45rem;
  font-family: var(--app-font-family);
  font-size: 0.72rem;
  color: var(--global-text);
  background-color: var(--global-div);
  border: 1px solid var(--global-border-color);
  border-radius: 0.35rem;
`;

const SettingsDiv = styled.div`
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  align-items: stretch;
  justify-content: flex-start;
  width: min(100%, 74rem);
  min-height: calc(100dvh - var(--shell-top) - 3rem);
  margin: 0 auto;
  padding-bottom: 5rem;
  text-align: left;
`;

// Full-page settings own the document scroll; inside the Profile modal the
// ModalBody scrolls, so this wrapper only carries layout.
const PaneScroll = styled.div`
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: visible;
`;

const Title = styled.h1`
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin: 0;
  color: var(--global-text);
  font-size: clamp(2rem, 4.5vw, 3.4rem);
  font-weight: 760;
  letter-spacing: -0.055em;
  line-height: 1;
`;

const PreferencesTable = styled.section`
  box-sizing: border-box;
  width: 100%;
  padding: 0.4rem 1.15rem 1.1rem;
  margin-bottom: 0.9rem;
  background: var(--surface-1);
  border: 1px solid var(--line-soft);
  border-radius: 1rem;

  &:last-child {
    margin-bottom: 0;
  }
`;

const SectionTitle = styled.h3`
  display: flex;
  gap: 0.55rem;
  align-items: center;
  margin: 0.95rem 0 0.45rem;
  color: var(--global-text-muted);
  font-size: 0.68rem;
  font-weight: 750;
  letter-spacing: 0.12em;
  text-transform: uppercase;

  &::before {
    content: '';
    width: 0.35rem;
    height: 0.35rem;
    background: var(--primary-accent);
    border-radius: 50%;
  }
`;

const Row = styled.div`
  display: flex;
  gap: 1rem;
  align-items: center;
  justify-content: space-between;
  min-height: 3.4rem;
  padding: 0.7rem 0;
  border-bottom: 1px solid var(--line-soft);

  &:last-child {
    border-bottom: none;
  }

  @media (max-width: 640px) {
    flex-direction: column;
    align-items: flex-start;
    gap: 0.6rem;
  }
`;

const RowLabel = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.22rem;
  min-width: 0;
`;

const RowTitle = styled.span`
  display: flex;
  gap: 0.45rem;
  align-items: center;
  color: var(--global-text);
  font-size: 0.88rem;
  font-weight: 620;
  letter-spacing: -0.01em;
  line-height: 1.35;
`;

const RowDescription = styled.span`
  max-width: 62ch;
  color: var(--global-text-muted);
  font-size: 0.76rem;
  font-weight: 400;
  line-height: 1.5;
`;

const ThemeGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(6.5rem, 1fr));
  gap: 0.55rem;
  padding: 0.5rem 0 0.35rem;
`;

const ThemeCard = styled.button<{ $active: boolean }>`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.45rem;
  min-height: 4.5rem;
  padding: 0.85rem 0.4rem;
  color: ${({ $active }) =>
    $active ? 'var(--global-text)' : 'var(--global-text-muted)'};
  font-family: var(--app-font-family);
  font-size: 0.76rem;
  font-weight: 650;
  cursor: pointer;
  background: ${({ $active }) =>
    $active ? 'rgba(244, 241, 234, 0.08)' : 'var(--global-div-tr)'};
  border: 1px solid
    ${({ $active }) => ($active ? 'var(--primary-accent)' : 'var(--line-soft)')};
  border-radius: 0.8rem;
  transition:
    background-color 160ms ease,
    border-color 160ms ease,
    color 160ms ease,
    transform 160ms ease;

  svg {
    font-size: 1.2rem;
  }

  &:hover {
    color: var(--global-text);
    background: rgba(244, 241, 234, 0.09);
    border-color: var(--line-strong);
  }
  &:active {
    transform: scale(0.97);
  }
`;

const StyledButton = styled.button<{ $danger?: boolean }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.35rem;
  min-height: 2.75rem;
  padding: 0 1rem;
  color: ${({ $danger }) =>
    $danger ? 'var(--cancelled-indicator-color)' : 'var(--global-text)'};
  font-family: var(--app-font-family);
  font-size: 0.78rem;
  font-weight: 650;
  cursor: pointer;
  background: rgba(244, 241, 234, 0.06);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-pill);
  transition:
    background-color 160ms ease,
    border-color 160ms ease,
    transform 160ms ease;

  &:hover {
    background: rgba(244, 241, 234, 0.11);
    border-color: rgba(244, 241, 234, 0.3);
  }
  &:active {
    transform: scale(0.97);
  }
  &:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
`;

const StyledInput = styled.input`
  min-height: 2.75rem;
  padding: 0 0.85rem;
  color: var(--global-text);
  font-family: var(--app-font-family);
  font-size: 0.84rem;
  background: var(--global-secondary-bg);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-pill);
  transition:
    background-color 160ms ease,
    border-color 160ms ease;

  &::placeholder {
    color: var(--global-text-muted);
  }

  &:focus {
    border-color: var(--primary-accent);
    outline: none;
  }
`;

const Badge = styled.span<{ $ok: boolean }>`
  display: inline-flex;
  align-items: center;
  padding: 0.12rem 0.55rem;
  color: ${({ $ok }) =>
    $ok ? 'var(--ongoing)' : 'var(--global-text-muted)'};
  font-size: 0.62rem;
  font-weight: 750;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  background: var(--global-secondary-bg);
  border: 1px solid
    ${({ $ok }) => ($ok ? 'var(--ongoing)' : 'var(--line-soft)')};
  border-radius: var(--radius-pill);
`;

// ── Danger Zone ─────────────────────────────────────────────────────────────
const DangerTable = styled(PreferencesTable)`
  border-color: var(--cancelled-indicator-color);
`;

const DangerTitle = styled(SectionTitle)`
  color: var(--cancelled-indicator-color);

  &::before {
    background: var(--cancelled-indicator-color);
  }
`;

const DangerBtn = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.35rem;
  min-height: 2.75rem;
  padding: 0 1rem;
  color: var(--cancelled-indicator-color);
  font-family: var(--app-font-family);
  font-size: 0.78rem;
  font-weight: 650;
  cursor: pointer;
  background: var(--global-secondary-bg);
  border: 1px solid var(--cancelled-indicator-color);
  border-radius: var(--radius-pill);
  transition:
    background-color 160ms ease,
    transform 160ms ease;

  &:hover {
    background: var(--primary-accent-dk-tr);
  }
  &:active {
    transform: scale(0.97);
  }
  &:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
`;

const DangerInput = styled(StyledInput)`
  max-width: 15rem;

  &:focus {
    border-color: var(--cancelled-indicator-color);
  }
`;

const DangerMsg = styled.span`
  margin-top: 0.5rem;
  color: var(--cancelled-indicator-color);
  font-size: 0.75rem;
  line-height: 1.35;
`;

// Page-local inline Undo strip (the affordance lives on the page, not in a
// toast action). Appears under the Data rows for the undo window.
const UndoBar = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  margin-top: 0.75rem;
  padding: 0.65rem 0.85rem;
  background: var(--global-secondary-bg);
  border: 1px solid var(--primary-accent);
  border-radius: 0.8rem;
`;

const UndoText = styled.span`
  color: var(--global-text);
  font-size: 0.8rem;
`;

const THEME_CARDS: {
  mode: ThemeMode;
  icon: React.ReactNode;
  label: string;
}[] = [
  { mode: 'dark', icon: <FaMoon />, label: 'Dark' },
  { mode: 'anilist', icon: <FaLeaf />, label: 'AniList' },
  { mode: 'catppuccin', icon: <FaCat />, label: 'Catppuccin' },
];

const YES_NO: Option[] = [
  { value: 'Disabled', label: 'No' },
  { value: 'Enabled', label: 'Yes' },
];

const DISPLAY_LANGUAGE_ROWS: RowConfig[] = [
  {
    key: 'titleLanguage',
    label: 'Title Language',
    description: 'Choose the language format for titles.',
    options: [
      {
        value: 'English (Attack on Titan)',
        label: 'English (Attack on Titan)',
      },
      {
        value: 'Romaji (Shingeki no Kyojin)',
        label: 'Romaji (Shingeki no Kyojin)',
      },
      { value: 'Native (進撃の巨人)', label: 'Native (進撃の巨人)' },
    ],
  },
  {
    key: 'characterNameLanguage',
    label: 'Character Name Language',
    description: 'Select the language format for character names.',
    options: [
      { value: 'Romaji (Zoldyck Killua)', label: 'Romaji (Zoldyck Killua)' },
      {
        value: 'Native (キルア=ゾルディック)',
        label: 'Native (キルア=ゾルディック)',
      },
    ],
  },
];

const MEDIA_ROWS: RowConfig[] = [
  {
    key: 'defaultLanguage',
    label: 'Default audio',
    description: 'Preferred audio when both sub and dub exist.',
    options: [
      { value: 'sub', label: 'Sub' },
      { value: 'dub', label: 'Dub' },
    ],
  },
  {
    key: 'spoilerProtection',
    label: 'Spoiler protection',
    description:
      'Replace episode thumbnails with anime covers and hide episode titles and descriptions.',
    options: YES_NO,
  },
  {
    key: 'comments',
    label: 'Comments',
    description: 'Show TheAnimeCommunity comments on title and watch pages.',
    options: YES_NO,
  },
  {
    key: 'autoSync',
    label: 'Auto Sync with AniList',
    description:
      'Automatically sync progress for Watching entries. Embedded players are not supported.',
    options: YES_NO,
  },
  {
    key: 'syncThreshold',
    label: 'Sync threshold',
    description: 'Minimum episode progress to update AniList. Default: 80%.',
    options: [
      { value: '50', label: '50%' },
      { value: '60', label: '60%' },
      { value: '70', label: '70%' },
      { value: '80', label: '80%' },
      { value: '90', label: '90%' },
      { value: '100', label: '100%' },
    ],
  },
  {
    key: 'autoskipIntroOutro',
    label: 'Auto-skip intro & outro',
    description: 'Skip intros and outros when timestamps are available.',
    options: YES_NO,
  },
  {
    key: 'autoPlay',
    label: 'Autoplay',
    description: 'Start playing as soon as an episode opens.',
    options: YES_NO,
  },
  {
    key: 'autoNext',
    label: 'Autoplay next',
    description: 'Continue to the next episode when one ends.',
    options: YES_NO,
  },
];

// Undo windows: ~4s armed confirm, 8s undo, then the deleted rows are gone
// for good (deletes are already committed — undo reinserts).
const ARM_WINDOW_MS = 4000;
const UNDO_WINDOW_MS = 8000;

type UndoSnapshot =
  | { kind: 'bookmarks'; entries: BookmarkEntry[]; count: number }
  | {
      kind: 'history';
      rows: HistoryRow[];
      raw: Record<string, string | null>;
      count: number;
    };

// — Settings navigation (matches the redesigned modal: two preference
// groups, three shortcut groups, account panes) —
type PaneId =
  | 'general'
  | 'watch'
  | 'shortcuts-general'
  | 'shortcuts-watching'
  | 'shortcuts-player'
  | 'account';

const NAV_GROUPS: {
  group: string;
  items: { id: PaneId; label: string; icon: React.ReactNode }[];
}[] = [
  {
    group: 'Preferences',
    items: [
      { id: 'general', label: 'General', icon: <FiSettings /> },
      { id: 'watch', label: 'Watch', icon: <FiYoutube /> },
    ],
  },
  {
    group: 'Shortcuts',
    items: [
      {
        id: 'shortcuts-general',
        label: 'General',
        icon: <MdOutlineKeyboard />,
      },
      { id: 'shortcuts-watching', label: 'Watching', icon: <FiGrid /> },
      { id: 'shortcuts-player', label: 'Player', icon: <FiSliders /> },
    ],
  },
  {
    group: 'Account',
    items: [{ id: 'account', label: 'Account & Data', icon: <FiUser /> }],
  },
];

// Big pane heading shown above the section cards.
const PaneTitle = styled.h2`
  margin: 0 0 1rem;
  font-size: 1.35rem;
  font-weight: 700;
  color: var(--global-text);
`;

// Static shortcut reference rows (display-only — bindings live in
// useGlobalShortcuts).
const SHORTCUT_GENERAL = [
  { label: 'Open Shortcuts', keys: ['Shift+?'] },
  { label: 'Open Settings', keys: ['Shift+,', 'Ctrl+,'] },
  { label: 'Search', keys: ['/'] },
  { label: 'Toggle Theme', keys: ['Shift+D'] },
  { label: 'Toggle Notifications', keys: ['Shift+M'] },
];
const SHORTCUT_WATCHING = [
  { label: 'Previous Episode', keys: ['Shift+P or B'] },
  { label: 'Next Episode', keys: ['Shift+N'] },
];
const SHORTCUT_PLAYER = [
  { label: 'Play/Pause Toggle', keys: ['K', 'Space'] },
  { label: 'Seek Backward 10s / 5s', keys: ['J', '\u2190'] },
  { label: 'Seek Forward 10s / 5s', keys: ['L', '\u2192'] },
  { label: 'Toggle Fullscreen', keys: ['F'] },
  { label: 'Toggle Theater Mode', keys: ['T'] },
  { label: 'Toggle Mute', keys: ['M'] },
  { label: 'Screenshot Player', keys: ['Shift+S'] },
  { label: 'Skip Intro/Outro', keys: ['Shift+Enter'] },
  { label: 'Volume Up', keys: ['\u2191'] },
  { label: 'Volume Down', keys: ['\u2193'] },
];

// Bumped with each release (package.json version).
const APP_VERSION = '2.1.0';

export const Settings: React.FC = () => {
  const navigate = useNavigate();
  // Settings is account-only state: never a search result, and never left
  // holding the previous page's canonical after a client-side navigation.
  useSeo({
    title: 'Settings — Aniraku',
    description: 'Player, subtitle, theme and account settings for Aniraku.',
    canonicalPath: '/settings',
    noindex: true,
  });
  const [activePane, setActivePane] = useState<PaneId>('general');
  const { settings, setSettings } = useSettings();
  const { theme: themeMode, setTheme } = useTheme();

  // Supabase session + profiles row from the AuthProvider (the same
  // source Aniraku's useAuth exposed: email, verification, created_at,
  // signOut). null context = rendered outside the provider → treat as guest.
  const auth = useAuth();
  const user = auth?.user ?? null;
  const profile = auth?.profile ?? null;

  // NSFW toggle (Aniraku Settings Content card)
  const { nsfwEnabled, updateNsfw } = useNsfw();
  const [nsfwSaving, setNsfwSaving] = useState(false);

  // MAL / AniList watch-progress sync.
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [syncBusy, setSyncBusy] = useState<Record<string, boolean>>({});
  const [syncVersion, setSyncVersion] = useState(0);
  const [syncCheckedAt, setSyncCheckedAt] = useState<number | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void getSyncStatus().then((data) => {
      if (cancelled) return;
      if (data) setSyncStatus(data);
      setSyncCheckedAt(Date.now());
    });
    return () => {
      cancelled = true;
    };
  }, [user, syncVersion]);

  // syncProviderStatus + tokenHealth are shared with the Profile Library
  // rows and the settings modal (lib/sync.ts).
  const connectedProviders = syncStatus
    ? Object.keys(PROVIDER_LABELS).filter(
        (provider) =>
          syncProviderStatus(syncStatus[provider]).connected,
      )
    : [];

  // Aniraku fetches the authorize URL first (a bare redirect can't carry the
  // Bearer header), then hands the browser off — SAME TAB (location.href).
  const handleConnect = async (provider: string): Promise<void> => {
    if (syncBusy[provider]) return;
    setSyncBusy((busy) => ({ ...busy, [provider]: true }));
    try {
      const url = await syncAuthorize(provider);
      if (!url) {
        showToast('Sync is not set up on the server yet', {
          type: 'warning',
        });
        return;
      }
      window.location.href = url;
    } finally {
      setSyncBusy((busy) => ({ ...busy, [provider]: false }));
    }
  };

  const handleDisconnect = async (provider: string): Promise<void> => {
    if (syncBusy[provider]) return;
    setSyncBusy((busy) => ({ ...busy, [provider]: true }));
    const ok = await syncDisconnect(provider);
    setSyncBusy((busy) => ({ ...busy, [provider]: false }));
    if (ok) {
      setSyncVersion((version) => version + 1);
      showToast(`${PROVIDER_LABELS[provider]} disconnected`, {
        type: 'success',
      });
    } else {
      showToast('Could not disconnect — try again', { type: 'error' });
    }
  };

  // Change password.
  const canChangePassword = Boolean(user?.email);
  const [pwOpen, setPwOpen] = useState(false);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwErr, setPwErr] = useState('');

  const handlePassword = async (): Promise<void> => {
    if (pw.length < 6) {
      setPwErr('Password must be at least 6 characters');
      return;
    }
    if (pw !== pw2) {
      setPwErr('Passwords do not match');
      return;
    }
    setPwBusy(true);
    setPwErr('');
    try {
      const { error } = await supabase.auth.updateUser({ password: pw });
      if (error) throw error;
      setPwOpen(false);
      setPw('');
      setPw2('');
      showToast('Password updated', { type: 'success' });
    } catch (err) {
      console.error('Update password:', err);
      setPwErr(
        err instanceof Error && err.message
          ? err.message
          : 'Could not update password',
      );
    } finally {
      setPwBusy(false);
    }
  };

  const handleNsfwToggle = async (next: boolean): Promise<void> => {
    if (nsfwSaving) return;
    setNsfwSaving(true);
    try {
      await updateNsfw(next);
      showToast(next ? 'NSFW content enabled' : 'NSFW content hidden', {
        type: 'success',
      });
    } catch (err) {
      console.error('Save NSFW setting:', err);
      showToast('Could not save — check your connection and try again', {
        type: 'error',
      });
    } finally {
      setNsfwSaving(false);
    }
  };

  const [preferences, setPreferences] = useState<Preferences>({
    defaultLanguage: settings.defaultLanguage,
    titleLanguage: titleLabelFor(settings.titleLanguage),
    characterNameLanguage: characterLabelFor(settings.characterNameLanguage),
    openKeyboardShortcuts: 'Open',
    spoilerProtection: settings.hideSpoiler ? 'Enabled' : 'Disabled',
    comments: settings.comments ? 'Enabled' : 'Disabled',
    autoSync: settings.autoSync ? 'Enabled' : 'Disabled',
    syncThreshold: String(settings.syncThreshold ?? 80),
    autoskipIntroOutro: settings.autoSkip ? 'Enabled' : 'Disabled',
    autoPlay: settings.autoPlay ? 'Enabled' : 'Disabled',
    autoNext: settings.autoNext ? 'Enabled' : 'Disabled',
    restoreDefaultPreferences: 'Restore',
    clearContinueWatching: 'Clear',
    openButton: 'Open',
  });

  useEffect(() => {
    setPreferences((prev) => ({
      ...prev,
      defaultLanguage: settings.defaultLanguage,
      titleLanguage: titleLabelFor(settings.titleLanguage),
      characterNameLanguage: characterLabelFor(settings.characterNameLanguage),
      spoilerProtection: settings.hideSpoiler ? 'Enabled' : 'Disabled',
      comments: settings.comments ? 'Enabled' : 'Disabled',
      autoSync: settings.autoSync ? 'Enabled' : 'Disabled',
      syncThreshold: String(settings.syncThreshold ?? 80),
      autoskipIntroOutro: settings.autoSkip ? 'Enabled' : 'Disabled',
      autoPlay: settings.autoPlay ? 'Enabled' : 'Disabled',
      autoNext: settings.autoNext ? 'Enabled' : 'Disabled',
    }));
  }, [settings]);

  const handlePreferenceChange = (
    preferenceName: keyof Preferences,
    value: string,
  ) => {
    setPreferences((prev) => ({
      ...prev,
      [preferenceName]: value,
    }));

    switch (preferenceName) {
      case 'spoilerProtection':
        setSettings({ hideSpoiler: value === 'Enabled' });
        break;
      case 'comments':
        setSettings({ comments: value === 'Enabled' });
        break;
      case 'autoSync':
        setSettings({ autoSync: value === 'Enabled' });
        break;
      case 'syncThreshold':
        setSettings({
          syncThreshold: Math.max(0, Math.min(100, Number(value) || 80)),
        });
        break;
      case 'autoskipIntroOutro':
        setSettings({ autoSkip: value === 'Enabled' });
        break;
      case 'autoPlay':
        setSettings({ autoPlay: value === 'Enabled' });
        break;
      case 'autoNext':
        setSettings({ autoNext: value === 'Enabled' });
        break;
      case 'defaultLanguage':
        setSettings({ defaultLanguage: value });
        break;
      case 'titleLanguage':
        setSettings({ titleLanguage: value });
        break;
      case 'characterNameLanguage':
        setSettings({ characterNameLanguage: value });
        break;
    }
  };

  // Stored `langTitle`/`langCharacter` values ↔ dropdown labels.
  function titleLabelFor(value: unknown): string {
    const v = String(value ?? '');
    if (/native/i.test(v)) return 'Native (進撃の巨人)';
    if (/romaji/i.test(v)) return 'Romaji (Shingeki no Kyojin)';
    return 'English (Attack on Titan)';
  }

  function characterLabelFor(value: unknown): string {
    const v = String(value ?? '');
    if (/native/i.test(v)) return 'Native (キルア=ゾルディック)';
    return 'Romaji (Zoldyck Killua)';
  }

  const handleRestoreDefaults = () => {
    setSettings({
      autoSkip: true,
      autoPlay: false,
      autoNext: true,
      defaultLanguage: 'sub',
      titleLanguage: 'English (Attack on Titan)',
      characterNameLanguage: 'Romaji (Zoldyck Killua)',
    });
    setTheme('dark');
    setPreferences({
      defaultLanguage: 'sub',
      titleLanguage: 'English (Attack on Titan)',
      characterNameLanguage: 'Romaji (Zoldyck Killua)',
      openKeyboardShortcuts: 'Open',
      spoilerProtection: 'Disabled',
      comments: 'Enabled',
      autoSync: 'Enabled',
      syncThreshold: '80',
      autoskipIntroOutro: 'Enabled',
      autoPlay: 'Disabled',
      autoNext: 'Enabled',
      restoreDefaultPreferences: 'Restore',
      clearContinueWatching: 'Clear',
      openButton: 'Open',
    });
  };

  const handleGoback = () => {
    navigate('/profile');
  };

  const handleSignOut = async (): Promise<void> => {
    if (!auth) return;
    try {
      await auth.signOut();
      showToast('Signed out', { type: 'success' });
      navigate('/');
    } catch (err) {
      console.error('Sign out:', err);
      showToast('Could not sign out — try again', { type: 'error' });
    }
  };

  // Sign out EVERYWHERE: global scope revokes this account's refresh tokens
  // server-side, so every phone, tablet and browser is signed out at its
  // next token check — this device included.
  const [signOutEverywhereArmed, setSignOutEverywhereArmed] = useState(false);
  const [signingOutEverywhere, setSigningOutEverywhere] = useState(false);
  const handleSignOutEverywhere = async (): Promise<void> => {
    if (signingOutEverywhere) return;
    setSigningOutEverywhere(true);
    try {
      await supabase.auth.signOut({ scope: 'global' });
      try {
        for (const key of [
          'aniraku:bookmarks',
          'aniraku:watching',
          'aniraku:episode-track',
          'aniraku:notifications-read',
          'aniraku-bookmarks',
          'aniraku-watch-history',
          'aniraku-episode-track',
          'aniraku-nsfw-enabled',
        ]) {
          localStorage.removeItem(key);
        }
      } catch {
        // local cleanup is best effort — the session is already revoked
      }
      showToast('Signed out on all devices', { type: 'success' });
      navigate('/login');
    } catch (err) {
      console.error('Sign out everywhere:', err);
      showToast('Could not sign out everywhere — try again', {
        type: 'error',
      });
    } finally {
      setSigningOutEverywhere(false);
      setSignOutEverywhereArmed(false);
    }
  };

  // Data card: two-step confirms + inline Undo
  // Undo strategy: delete then reinsert through the same data layer.
  // The clear commits immediately (server rows + localStorage); the removed
  // rows stay in memory for UNDO_WINDOW_MS so the inline Undo button can
  // reinsert them. When the window expires the snapshot is dropped — the
  // delete simply stands.
  const [clearing, setClearing] = useState<'' | 'history' | 'bookmarks'>('');
  const [clearArm, setClearArm] = useState<'' | 'history' | 'bookmarks'>('');
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [undo, setUndo] = useState<UndoSnapshot | null>(null);

  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), UNDO_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [undo]);

  useEffect(
    () => () => {
      if (armTimer.current) clearTimeout(armTimer.current);
    },
    [],
  );

  const disarmClear = (): void => {
    setClearArm('');
    if (armTimer.current) {
      clearTimeout(armTimer.current);
      armTimer.current = null;
    }
  };

  // First click arms the red confirm button; auto-reverts after ~4s.
  const armClear = (target: 'history' | 'bookmarks'): void => {
    if (clearing) return;
    if (armTimer.current) clearTimeout(armTimer.current);
    setClearArm(target);
    armTimer.current = setTimeout(() => {
      setClearArm('');
      armTimer.current = null;
    }, ARM_WINDOW_MS);
  };

  // The bookmark store is a module singleton fed by same-tab `storage`
  // events never fired by this tab's own writes — mirror our writes with a
  // synthetic event so any mounted consumer refreshes immediately.
  const broadcastBookmarks = (): void => {
    try {
      window.dispatchEvent(new StorageEvent('storage', { key: BOOKMARKS_KEY }));
    } catch {
      // StorageEvent constructor unavailable — cross-tab sync still works
      // through the real localStorage writes themselves.
    }
  };

  const handleClearHistory = async (): Promise<void> => {
    if (clearing) return;
    setClearing('history');
    try {
      // Snapshot the native stores (raw strings so restore is byte-exact)
      // plus the normalized rows for the server-side reinsert. Suffixed
      // per-anime keys and the per-episode timestamp map are included so
      // Undo restores History exactly (clearWatchHistory drops them too).
      const snapshotKeys: string[] = [
        ...Object.values(LOCAL_HISTORY_KEYS),
        EPISODE_TRACK_KEY,
        'aniraku-episode-track',
        EPISODE_WATCH_TIMES_KEY,
      ];
      try {
        for (let i = 0; i < localStorage.length; i += 1) {
          const key = localStorage.key(i);
          if (
            key &&
            key.startsWith(`${LOCAL_HISTORY_KEYS.WATCHED_EPISODES}-`) &&
            key !== LOCAL_HISTORY_KEYS.WATCHED_EPISODES &&
            !snapshotKeys.includes(key)
          ) {
            snapshotKeys.push(key);
          }
        }
      } catch {
        // storage unavailable — static keys still snapshot below
      }
      const raw: Record<string, string | null> = {};
      for (const key of snapshotKeys) {
        try {
          raw[key] = localStorage.getItem(key);
        } catch {
          raw[key] = null;
        }
      }
      const rows = readLocalHistoryRows();

      await clearWatchHistory({ userId: user?.id ?? null });
      // Aniraku also dropped the episode-progress tracker with history
      try {
        localStorage.removeItem(EPISODE_TRACK_KEY);
        localStorage.removeItem('aniraku-episode-track');
      } catch {
        // storage unavailable
      }

      disarmClear();
      if (rows.length > 0) {
        setUndo({ kind: 'history', rows, raw, count: rows.length });
      }
      showToast('Watch history cleared (Undo available)', { type: 'success' });
    } catch (err) {
      console.error('Clear watch history:', err);
      showToast('Could not clear history — try again', { type: 'error' });
    } finally {
      setClearing('');
    }
  };

  const handleClearBookmarks = async (): Promise<void> => {
    if (clearing) return;
    setClearing('bookmarks');
    try {
      // Union of both local keys — this is exactly what every bookmark
      // reader (cards, Info sidebar, merge-on-login) sees.
      const entries = readLocalBookmarks();
      const userId = user?.id ?? null;
      if (userId) {
        // Server-first, mirroring old Aniraku handleClearBookmarks — a failed
        // server delete aborts before touching local data.
        const { error } = await supabase
          .from('bookmarks')
          .delete()
          .eq('user_id', userId);
        if (error) throw error;
      }
      writeLocalBookmarks([]);
      try {
        // Legacy import key too, or the next merge-on-login resurrects rows.
        localStorage.removeItem(ANIRAKU_BOOKMARKS_KEY);
      } catch {
        // storage unavailable
      }
      broadcastBookmarks();

      disarmClear();
      if (entries.length > 0) {
        setUndo({ kind: 'bookmarks', entries, count: entries.length });
      }
      showToast('Bookmarks cleared (Undo available)', { type: 'success' });
    } catch (err) {
      console.error('Clear bookmarks:', err);
      showToast('Could not clear bookmarks — try again', { type: 'error' });
    } finally {
      setClearing('');
    }
  };

  const handleUndo = async (): Promise<void> => {
    if (!undo) return;
    const snapshot = undo;
    setUndo(null);

    if (snapshot.kind === 'bookmarks') {
      try {
        writeLocalBookmarks(snapshot.entries);
        broadcastBookmarks();
        const userId = user?.id ?? null;
        if (userId) {
          // Same batch upsert shape as sync.ts mergeBookmarksOnLogin.
          const { error } = await supabase.from('bookmarks').upsert(
            snapshot.entries.map((entry) => ({
              user_id: userId,
              anime_id: entry.id,
              title: entry.title || '',
              image: entry.image || '',
              added_at: entry.added_at ?? Date.now(),
              status: entry.status ?? 'PLANNING',
              total_episodes: entry.total_episodes ?? null,
            })),
            { onConflict: 'user_id,anime_id' },
          );
          if (error) throw error;
        }
        showToast('Bookmarks restored', { type: 'success' });
      } catch (err) {
        console.error('Undo bookmarks:', err);
        showToast('Bookmarks restored on this device only', {
          type: 'warning',
        });
      }
      return;
    }

    // History: byte-exact raw restore, then notify same-tab subscribers and
    // re-upload the normalized rows (next merge-on-login would do it anyway).
    for (const [key, value] of Object.entries(snapshot.raw)) {
      try {
        if (value !== null) localStorage.setItem(key, value);
        else localStorage.removeItem(key);
      } catch {
        // storage unavailable
      }
    }
    publishWatchHistory({ type: 'sync', keys: [] });
    const userId = user?.id ?? null;
    if (userId && snapshot.rows.length > 0) {
      try {
        await upsertHistoryRows(userId, snapshot.rows);
      } catch {
        // upsertHistoryRows swallows per-chunk failures; local restore stands
      }
    }
    showToast('Watch history restored', { type: 'success' });
  };

  // Danger Zone: delete account
  const [confirmArmed, setConfirmArmed] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteErr, setDeleteErr] = useState('');

  // Old Aniraku clearAnirakuStorage — wipe ONLY what this app owns, never
  // localStorage wholesale (other apps share the origin on the live site).
  const wipeAppLocalStorage = (): void => {
    try {
      const native: string[] = Object.values(LOCAL_HISTORY_KEYS);
      const victims: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (
          key.startsWith('aniraku-') ||
          key.startsWith('aniraku:') ||
          key.startsWith('miruro:') || // legacy pre-swap keys (own backup data)
          key.startsWith('sb-') ||
          native.includes(key)
        ) {
          victims.push(key);
        }
      }
      victims.forEach((key) => localStorage.removeItem(key));
    } catch {
      // Storage may be unavailable — cleanup remains best effort.
    }
  };

  const handleDelete = async (): Promise<void> => {
    if (!auth || !user || confirmText !== 'DELETE' || deleting) return;
    setDeleting(true);
    setDeleteErr('');

    try {
      // Old Aniraku called this RPC from the browser with
      // the anon key on this same Supabase project — when the server exposes
      // it, it removes the auth user and everything attached.
      let rpcOk = false;
      try {
        const { error } = await supabase.rpc('delete_my_account');
        rpcOk = !error;
      } catch (err) {
        console.error('delete_my_account rpc:', err);
        rpcOk = false;
      }

      let wipedClean = true;
      if (!rpcOk) {
        // Honest best-effort fallback (browser client cannot delete auth
        // rows): remove every row THIS app writes, then sign out. The
        // confirmation copy already warned that the login record itself may
        // remain when the server function is unavailable.
        const uid = user.id;
        const step = async (
          request: PromiseLike<{ error: { message: string } | null }>,
        ): Promise<string | null> => {
          try {
            const { error } = await request;
            return error ? error.message : null;
          } catch (err) {
            return err instanceof Error ? err.message : 'request failed';
          }
        };
        const failures: string[] = [];
        const attempts = [
          await step(supabase.from('profiles').delete().eq('id', uid)),
          await step(
            supabase.from('watch_history').delete().eq('user_id', uid),
          ),
          await step(supabase.from('bookmarks').delete().eq('user_id', uid)),
          await step(
            supabase.from('user_settings').delete().eq('user_id', uid),
          ),
          await step(
            supabase.from('notifications').delete().eq('user_id', uid),
          ),
        ];
        attempts.forEach((failure) => {
          if (failure) failures.push(failure);
        });
        wipedClean = failures.length === 0;
        if (failures.length)
          console.error('Delete account fallback:', failures);
      }

      wipeAppLocalStorage();
      // Persistent AuthProvider state must not keep the deleted user looking
      // signed in (Aniraku handleDelete: signOut after the server delete).
      await auth.signOut();

      if (!rpcOk && !wipedClean) {
        showToast(
          'Signed out — some account data could not be removed. Please contact support to finish deleting the account.',
          { type: 'warning', duration: 8000 },
        );
      } else if (!rpcOk) {
        showToast('Account data removed — you have been signed out', {
          type: 'success',
        });
      } else {
        showToast('Account deleted', { type: 'success' });
      }
      navigate('/');
    } catch (error) {
      console.error('Delete account:', error);
      setDeleteErr(
        error instanceof Error && error.message
          ? error.message
          : 'We could not delete your account. Please try again.',
      );
      setDeleting(false);
    }
  };

  const memberSince = profile?.created_at ?? user?.created_at ?? null;
  const emailVerified = Boolean(
    user && (user.email_confirmed_at || user.confirmed_at),
  );

  const renderRow = (row: RowConfig) => (
    <Row key={row.key}>
      <RowLabel>
        <RowTitle>{row.label}</RowTitle>
        {row.description && <RowDescription>{row.description}</RowDescription>}
      </RowLabel>
      {row.action === 'shortcuts' ? (
        <StyledButton
          onClick={() =>
            window.dispatchEvent(
              new KeyboardEvent('keydown', {
                key: '?',
                shiftKey: true,
              }),
            )
          }
        >
          {row.options?.[0]?.label ?? 'Open'}
        </StyledButton>
      ) : (
        <ThemedSelect
          value={preferences[row.key as keyof Preferences]}
          onChange={(value) =>
            handlePreferenceChange(row.key as keyof Preferences, value)
          }
          options={row.options ?? []}
        />
      )}
    </Row>
  );

  const renderContentCard = () => (
    <PreferencesTable>
      <SectionTitle>Content</SectionTitle>
      <Row>
        <RowLabel>
          <RowTitle>
            {nsfwEnabled ? 'NSFW content shown' : 'NSFW content hidden'}
          </RowTitle>
          <RowDescription>
            Show adult-rated titles in browsing, search and recommendations.
          </RowDescription>
          <RowDescription>
            When disabled, adult titles are filtered from lists and their pages
            show a block screen. You can change this at any time.
          </RowDescription>
        </RowLabel>
        <ThemedSelect
          value={nsfwEnabled ? 'Enabled' : 'Disabled'}
          disabled={nsfwSaving}
          onChange={(value) => handleNsfwToggle(value === 'Enabled')}
          ariaLabel='NSFW content'
          options={YES_NO}
        />
      </Row>
      {nsfwSaving && (
        <Row>
          <RowLabel>
            <RowDescription>Saving to your account…</RowDescription>
          </RowLabel>
        </Row>
      )}
    </PreferencesTable>
  );

  const renderSyncCard = () => (
    <PreferencesTable>
      <SectionTitle>Library Sync</SectionTitle>
      <Row>
        <RowLabel>
          <RowDescription>
            Keep Aniraku in step with your MyAnimeList and AniList libraries.
            When you finish an episode here, your progress is pushed to every
            connected service automatically.
          </RowDescription>
        </RowLabel>
      </Row>
      {!user ? (
        <Row>
          <RowLabel>
            <RowTitle>
              <FaLock size={12} aria-hidden='true' /> Sync needs an account
            </RowTitle>
            <RowDescription>
              Log in to connect your library and push watch progress
              automatically.
            </RowDescription>
          </RowLabel>
          <StyledButton onClick={() => navigate('/login')}>Log in</StyledButton>
        </Row>
      ) : (
        <>
          {(['mal', 'anilist'] as const).map((provider) => {
            const { connected, username, reason, expiresAt } =
              syncProviderStatus(syncStatus?.[provider]);
            const busy = Boolean(syncBusy[provider]);
            return (
              <Row key={provider}>
                <RowLabel>
                  <RowTitle
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.5rem',
                    }}
                  >
                    <ProviderIcon provider={provider} size={16} />
                    <span>{PROVIDER_LABELS[provider]}</span>
                    <Badge $ok={connected}>
                      {connected ? 'Connected' : 'Off'}
                    </Badge>
                  </RowTitle>
                  {connected && username && (
                    <RowDescription>Syncing as {username}</RowDescription>
                  )}
                  {connected && (
                    <RowDescription>{tokenHealth(expiresAt)}</RowDescription>
                  )}
                  {!connected && reason && (
                    <RowDescription style={{ color: '#fca5a5' }}>
                      {reason}
                    </RowDescription>
                  )}
                </RowLabel>
                {connected ? (
                  <StyledButton
                    disabled={busy}
                    onClick={() => handleDisconnect(provider)}
                  >
                    <FaUnlink size={11} aria-hidden='true' />{' '}
                    {busy ? 'Disconnecting…' : 'Disconnect'}
                  </StyledButton>
                ) : (
                  <StyledButton
                    disabled={busy}
                    onClick={() => handleConnect(provider)}
                  >
                    <FaLink size={11} aria-hidden='true' /> Connect
                  </StyledButton>
                )}
              </Row>
            );
          })}
          <Row>
            <RowLabel>
              <RowTitle>
                {connectedProviders.length
                  ? `${connectedProviders.length} service${connectedProviders.length > 1 ? 's' : ''} connected`
                  : 'No services connected yet'}
              </RowTitle>
              <RowDescription>
                {syncCheckedAt
                  ? `Checked ${new Date(syncCheckedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                  : 'Checking status…'}
              </RowDescription>
            </RowLabel>
            <StyledButton
              onClick={() => setSyncVersion((version) => version + 1)}
            >
              <FaSync size={11} aria-hidden='true' /> Refresh
            </StyledButton>
          </Row>
        </>
      )}
      <Row>
        <RowLabel>
          <RowDescription>
            Connecting opens {PROVIDER_LABELS.mal} / {PROVIDER_LABELS.anilist}{' '}
            and asks only for permission to update your library list — no
            password is ever shared with Aniraku.
          </RowDescription>
        </RowLabel>
      </Row>
    </PreferencesTable>
  );

  // Account rows: email, Email verified yes/no, Member since, Sign Out —
  // session and profile data.
  const renderAccountCard = () => {
    if (!user) {
      return (
        <PreferencesTable>
          <SectionTitle>Account</SectionTitle>
          <Row>
            <RowLabel>
              <RowTitle>
                <FaLock size={12} aria-hidden='true' /> Account details need a
                session
              </RowTitle>
              <RowDescription>
                Log in to see your email, verification status and member date.
              </RowDescription>
            </RowLabel>
            <StyledButton onClick={() => navigate('/login')}>
              Log in
            </StyledButton>
          </Row>
        </PreferencesTable>
      );
    }

    return (
      <PreferencesTable>
        <SectionTitle>Account</SectionTitle>
        <Row>
          <RowLabel>
            <RowTitle>Email</RowTitle>
            <RowDescription>
              {user.email || 'No email on this account'}
            </RowDescription>
          </RowLabel>
          <Badge $ok={emailVerified}>
            {emailVerified ? 'Verified' : 'Unverified'}
          </Badge>
        </Row>
        <Row>
          <RowLabel>
            <RowTitle>Email verified</RowTitle>
            <RowDescription>{emailVerified ? 'Yes' : 'No'}</RowDescription>
          </RowLabel>
        </Row>
        {memberSince && (
          <Row>
            <RowLabel>
              <RowTitle>Member since</RowTitle>
              <RowDescription>
                {new Date(memberSince).toLocaleDateString(undefined, {
                  year: 'numeric',
                  month: 'long',
                  day: 'numeric',
                })}
              </RowDescription>
            </RowLabel>
          </Row>
        )}
        {canChangePassword && (
          <>
            <Row>
              <RowLabel>
                <RowTitle>Password</RowTitle>
                <RowDescription>
                  Update the password you use to sign in.
                </RowDescription>
              </RowLabel>
              <StyledButton onClick={() => setPwOpen((open) => !open)}>
                <FaKey size={11} aria-hidden='true' />{' '}
                {pwOpen ? 'Cancel' : 'Change'}
              </StyledButton>
            </Row>
            {pwOpen && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  paddingTop: '0.6rem',
                }}
              >
                <StyledInput
                  type='password'
                  aria-label='New password'
                  placeholder='New password'
                  value={pw}
                  onChange={(event) => setPw(event.target.value)}
                  autoComplete='new-password'
                />
                <StyledInput
                  type='password'
                  aria-label='Confirm new password'
                  placeholder='Confirm new password'
                  value={pw2}
                  onChange={(event) => setPw2(event.target.value)}
                  autoComplete='new-password'
                />
                {pwErr && <DangerMsg>{pwErr}</DangerMsg>}
                <div>
                  <StyledButton disabled={pwBusy} onClick={handlePassword}>
                    <FaCheck size={11} aria-hidden='true' />{' '}
                    {pwBusy ? 'Saving…' : 'Update Password'}
                  </StyledButton>
                </div>
              </div>
            )}
          </>
        )}
        <Row>
          <RowLabel>
            <RowTitle>Sign out</RowTitle>
            <RowDescription>End this session on this device.</RowDescription>
          </RowLabel>
          <StyledButton onClick={handleSignOut}>
            <FaSignOutAlt size={11} aria-hidden='true' /> Sign Out
          </StyledButton>
        </Row>
      </PreferencesTable>
    );
  };

  // Data card: Clear Watch History (two-step) + Clear Bookmarks
  const renderDataCard = () => (
    <PreferencesTable>
      <SectionTitle>Data</SectionTitle>
      <Row>
        <RowLabel>
          <RowDescription>
            {user
              ? 'Clearing removes this data from your account everywhere you are signed in.'
              : 'Clearing removes this data from this device only. Log in to manage account-wide data.'}
          </RowDescription>
        </RowLabel>
      </Row>
      <Row>
        <RowLabel>
          <RowTitle>
            <FaHistory size={11} aria-hidden='true' /> Watch history
          </RowTitle>
          <RowDescription>
            Episodes you have watched, and where you left off.
          </RowDescription>
        </RowLabel>
        {clearArm !== 'history' ? (
          <StyledButton
            disabled={Boolean(clearing)}
            onClick={() => armClear('history')}
          >
            Clear watch history
          </StyledButton>
        ) : (
          <DangerBtn
            disabled={Boolean(clearing)}
            onClick={() => void handleClearHistory()}
          >
            <FaTrash size={11} aria-hidden='true' />
            {clearing === 'history'
              ? 'Clearing…'
              : 'Yes, clear everything — click again'}
          </DangerBtn>
        )}
      </Row>
      <Row>
        <RowLabel>
          <RowTitle>
            <FaBookmark size={11} aria-hidden='true' /> Bookmarks
          </RowTitle>
          <RowDescription>Anime you have saved to your library.</RowDescription>
        </RowLabel>
        {clearArm !== 'bookmarks' ? (
          <StyledButton
            disabled={Boolean(clearing)}
            onClick={() => armClear('bookmarks')}
          >
            Clear Bookmarks
          </StyledButton>
        ) : (
          <DangerBtn
            disabled={Boolean(clearing)}
            onClick={() => void handleClearBookmarks()}
          >
            <FaTrash size={11} aria-hidden='true' />
            {clearing === 'bookmarks'
              ? 'Clearing…'
              : 'Yes, clear bookmarks — click again'}
          </DangerBtn>
        )}
      </Row>
      <Row>
        <RowLabel>
          <RowDescription>
            Clearing takes effect immediately. An inline Undo appears below for{' '}
            {UNDO_WINDOW_MS / 1000} seconds afterwards; after that the removal
            is final.
          </RowDescription>
        </RowLabel>
      </Row>
      {undo && (
        <UndoBar role='status' aria-live='polite'>
          <UndoText>
            {undo.kind === 'bookmarks' ? 'Bookmarks' : 'Watch history'} cleared
            — {undo.count} item{undo.count === 1 ? '' : 's'} removed. Changed
            your mind?
          </UndoText>
          <StyledButton onClick={() => void handleUndo()}>
            Undo — restore {undo.count} item{undo.count === 1 ? '' : 's'}
          </StyledButton>
        </UndoBar>
      )}
    </PreferencesTable>
  );

  // Danger Zone (Aniraku renderDangerCard: arm → type DELETE → delete)
  const renderDangerCard = () => {
    if (!user) return null;
    return (
      <DangerTable>
        <DangerTitle>Danger Zone</DangerTitle>
        <Row>
          <RowLabel>
            <RowTitle>Sign out everywhere</RowTitle>
            <RowDescription>
              Ends this account&apos;s sessions on every device and browser —
              phones, tablets, computers — not just this one. You stay signed
              in on this device only until you click; then you&apos;ll sign in
              again everywhere.
            </RowDescription>
          </RowLabel>
          {!signOutEverywhereArmed ? (
            <StyledButton onClick={() => setSignOutEverywhereArmed(true)}>
              Sign out everywhere
            </StyledButton>
          ) : (
            <DangerBtn
              disabled={signingOutEverywhere}
              onClick={() => void handleSignOutEverywhere()}
            >
              {signingOutEverywhere
                ? 'Signing out…'
                : 'Yes, sign out on all devices — click again'}
            </DangerBtn>
          )}
        </Row>
        <Row>
          <RowLabel>
            <RowTitle>Delete account</RowTitle>
            <RowDescription>
              Permanently removes your profile, watch history, bookmarks,
              settings and notifications, clears this device&apos;s copy of
              them, and signs you out. This cannot be undone.
            </RowDescription>
            <RowDescription>
              Deleting runs from your browser: if the server&apos;s
              account-deletion function is unavailable, every row this app can
              write is removed and you are signed out — the login record itself,
              and any uploaded avatars, may then need to be removed by support.
            </RowDescription>
          </RowLabel>
          {!confirmArmed ? (
            <DangerBtn onClick={() => setConfirmArmed(true)}>
              <FaTrash size={11} aria-hidden='true' /> Delete Account
            </DangerBtn>
          ) : (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem',
                alignItems: 'flex-end',
              }}
            >
              <DangerInput
                type='text'
                aria-label='Type DELETE to confirm'
                placeholder='Type "DELETE" to confirm'
                value={confirmText}
                onChange={(event) => setConfirmText(event.target.value)}
                autoFocus
              />
              <DangerBtn
                disabled={deleting || confirmText !== 'DELETE'}
                onClick={() => void handleDelete()}
              >
                {deleting ? 'Deleting…' : 'Permanently Delete'}
              </DangerBtn>
            </div>
          )}
        </Row>
        {deleteErr && <DangerMsg>{deleteErr}</DangerMsg>}
      </DangerTable>
    );
  };

  const renderShortcutsPane = (
    rows: { label: string; keys: string[] }[],
    title: string,
  ) => (
    <PreferencesTable>
      <SectionTitle>{title}</SectionTitle>
      <ShortcutList>
        {rows.map((row) => (
          <ShortcutRow key={row.label}>
            <span>{row.label}</span>
            <KbdGroup>
              {row.keys.map((key, i) => (
                <React.Fragment key={key}>
                  {i > 0 && <span>or</span>}
                  <Kbd>{key}</Kbd>
                </React.Fragment>
              ))}
            </KbdGroup>
          </ShortcutRow>
        ))}
      </ShortcutList>
    </PreferencesTable>
  );

  return (
    <SettingsDiv>
      <Title>
        <Goback onClick={handleGoback}>
          <IoArrowBack />
        </Goback>
        Settings
      </Title>

      <PaneScroll>
        <SettingsLayout>
          <NavRail aria-label='Settings sections'>
            {NAV_GROUPS.map((group) => (
              <NavGroup key={group.group}>
                <NavGroupLabel>{group.group}</NavGroupLabel>
                {group.items.map((item) => (
                  <NavItem
                    key={item.id}
                    $active={activePane === item.id}
                    onClick={() => setActivePane(item.id)}
                    aria-current={activePane === item.id ? 'page' : undefined}
                  >
                    <NavIcon $active={activePane === item.id}>
                      {item.icon}
                    </NavIcon>
                    {item.label}
                  </NavItem>
                ))}
              </NavGroup>
            ))}
            <VersionChip>v{APP_VERSION}</VersionChip>
          </NavRail>

          <div>
            {activePane === 'general' && (
              <>
                <PaneTitle>General</PaneTitle>
                <PreferencesTable>
                  <SectionTitle>Appearance</SectionTitle>
                  <Row>
                    <RowLabel>
                      <RowTitle>Theme</RowTitle>
                      <RowDescription>
                        Choose your preferred color scheme.
                      </RowDescription>
                    </RowLabel>
                  </Row>
                  <ThemeGrid>
                    {THEME_CARDS.map(({ mode, icon, label }) => (
                      <ThemeCard
                        key={mode}
                        $active={themeMode === mode}
                        onClick={() => setTheme(mode)}
                        aria-pressed={themeMode === mode}
                      >
                        {icon}
                        {label}
                      </ThemeCard>
                    ))}
                  </ThemeGrid>
                </PreferencesTable>

                <PreferencesTable>
                  <SectionTitle>Display Language</SectionTitle>
                  {DISPLAY_LANGUAGE_ROWS.map(renderRow)}
                </PreferencesTable>

                <PreferencesTable>
                  <SectionTitle>Other Settings</SectionTitle>
                  <Row>
                    <RowLabel>
                      <RowTitle>Restore Default Settings</RowTitle>
                      <RowDescription>
                        Restore all settings to their default values.
                      </RowDescription>
                    </RowLabel>
                    <StyledButton $danger onClick={handleRestoreDefaults}>
                      Restore
                    </StyledButton>
                  </Row>
                </PreferencesTable>
              </>
            )}

            {activePane === 'watch' && (
              <>
                <PaneTitle>Watch</PaneTitle>
                <PreferencesTable>
                  <SectionTitle>Watch</SectionTitle>
                  {MEDIA_ROWS.map(renderRow)}
                </PreferencesTable>
              </>
            )}

            {activePane === 'shortcuts-general' && (
              <>
                <PaneTitle>Shortcuts</PaneTitle>
                {renderShortcutsPane(SHORTCUT_GENERAL, 'Shortcuts')}
              </>
            )}

            {activePane === 'shortcuts-watching' && (
              <>
                <PaneTitle>Shortcuts</PaneTitle>
                {renderShortcutsPane(SHORTCUT_WATCHING, 'Shortcuts')}
              </>
            )}

            {activePane === 'shortcuts-player' && (
              <>
                <PaneTitle>Shortcuts</PaneTitle>
                {renderShortcutsPane(SHORTCUT_PLAYER, 'Shortcuts')}
              </>
            )}

            {activePane === 'account' && (
              <>
                <PaneTitle>Account & Data</PaneTitle>
                {renderContentCard()}
                {renderSyncCard()}
                {renderAccountCard()}
                {renderDataCard()}
                {renderDangerCard()}
              </>
            )}
          </div>
        </SettingsLayout>
      </PaneScroll>
    </SettingsDiv>
  );
};

export default Settings;
