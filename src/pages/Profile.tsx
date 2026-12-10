// Profile page: overview and bookmarks.
//   - Overview: identity card (avatar/username/display/email/verified),
//     sign-out, guest login prompt, and the edit card with avatar preset
//     selection plus username/display_name/bio editing.
//   - Bookmarks: server bookmarks (anime_id, title, image) rendered as cards.
//
// Settings opens as a modal (?settings=1 plus <Settings />) from the gear;
// the App /settings routes and GlobalShortcutsBridge depend on it.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { Link, useNavigate } from 'react-router-dom';
import { IoLogOutOutline } from 'react-icons/io5';
import { CgProfile } from 'react-icons/cg';
import { FiSettings } from 'react-icons/fi';
import { FaLock } from 'react-icons/fa';
import { useSeo } from '../utils/seo';
import { useAuth } from '../hooks/useAuth';
import { supabase } from '../lib/supabase';
import {
  AVATAR_LIST,
  avatarUrl,
  defaultAvatar,
  listAvatars,
  type Avatar,
} from '../lib/avatars';
// Private avatar uploads: the owner-only bucket pipeline shared with the
// Android app (512px JPEG → private "User Avatars" bucket → signed URL).
import {
  clearUserAvatar,
  uploadUserAvatar,
} from '../lib/userAvatars';
// Library tab: import/export plus the provider rows and status copy.
// Transports live in lib/sync.ts; import and export run as background jobs
// (auto-loop on `limited`, per-provider mutex, bell notifications).
import {
  describeExport,
  describeImport,
  getExportJobs,
  getImportJobs,
  getSyncStatus,
  healBookmarkStatuses,
  startExportJob,
  startImportJob,
  subscribeExportJobs,
  subscribeImportJobs,
  syncProviderStatus,
  tokenHealth,
  tokenIsExpired,
  PROVIDER_LABELS,
  type ExportJobs,
  type ExportJobStatus,
  type ImportJobs,
  type ImportJobStatus,
  type SyncStatus,
} from '../lib/sync';
import { normalizeListStatus, type ListStatus } from '../lib/listStatus';
import ProviderIcon from '../components/ProviderIcon';
import { showToast } from '../components/Toaster';
// "Download my data": account JSON export (app-parity contract).
import {
  buildAccountExport,
  downloadAccountExport,
} from '../lib/accountExport';

// Same as the.vh helper (visually hidden heading)
const VisuallyHidden = styled.h1`
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
`;

// profile details column (banner UI removed
// per delta 3 — no banner_url upload/edit/preview anywhere on Profile)
const ProfileShell = styled.div`
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 1.5rem;
  width: 100%;
  text-align: left;
`;

// Editorial account header: kicker, large title, lede and floating actions.
const ProfileHeader = styled.header`
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1.5rem;
  padding: clamp(2rem, 5vw, 4.5rem) 0 clamp(1.25rem, 3vw, 2rem);
  border-bottom: 1px solid var(--line-soft);

  @media (max-width: 560px) {
    align-items: flex-start;
  }
`;

const HeaderCopy = styled.div`
  display: flex;
  flex: 1 1 24rem;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.85rem;
  min-width: 0;

  .pageTitle {
    max-width: 16ch;
  }

  .pageLede {
    max-width: 52ch;
  }
`;

const HeaderActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: center;
`;

const SettingsPill = styled.button`
  display: inline-flex;
  gap: 0.45rem;
  align-items: center;
  justify-content: center;
  min-height: 2.75rem;
  padding: 0 1.05rem;
  color: var(--global-text);
  font-family: var(--app-font-family);
  font-size: 0.82rem;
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
`;

const TopContainer = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
  align-items: start;
  width: 100%;
  gap: 1rem;

  > * {
    min-width: 0;
  }

  @media (max-width: 980px) {
    grid-template-columns: 1fr;
  }
`;

const ProfileContainer = styled.div`
  box-sizing: border-box;
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
  gap: 0.6rem;
  padding: clamp(1.4rem, 2.5vw, 2rem);
  background:
    radial-gradient(
      130% 130% at 100% 0%,
      var(--primary-accent-dk-tr),
      transparent 58%
    ),
    var(--surface-1);
  border: 1px solid var(--line-soft);
  border-radius: 1.1rem;
  text-align: left;
  font-size: 0.9rem;

`;

const StatRow = styled.div`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.5rem;
  width: 100%;
  margin-top: 0.85rem;
`;

const StatCell = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  padding: 0.75rem 0.9rem;
  background: var(--global-div-tr);
  border: 1px solid var(--line-soft);
  border-radius: 0.75rem;

  strong {
    color: var(--global-text);
    font-size: 1.15rem;
    font-weight: 720;
    letter-spacing: -0.035em;
  }

  span {
    color: var(--global-text-muted);
    font-size: 0.68rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
`;

const Username = styled.h2`
  margin: 0;
  color: var(--global-text);
  font-size: clamp(1.6rem, 3vw, 2.2rem);
  font-weight: 760;
  letter-spacing: -0.045em;
  line-height: 1.05;
`;

const IdentityLine = styled.p`
  margin: 0;
  overflow-wrap: anywhere;
  color: var(--global-text-muted);
  font-size: 0.85rem;
`;

const NameRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  flex-wrap: wrap;
`;

const VerifiedBadge = styled.span`
  display: inline-flex;
  align-items: center;
  padding: 3px 9px;
  color: var(--primary-accent-contrast);
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.08em;
  background: var(--primary-accent);
  border-radius: var(--radius-pill);
`;

const ActionsRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 0.6rem;
  align-items: center;
  width: 100%;
  margin-top: 0.75rem;
`;

const PreferencesContainer = styled.div`
  width: 100%;
  max-width: var(--page-max);
  margin: 0 auto;
  padding-bottom: 5rem;
`;

const Loginbutton = styled.div`
  display: inline-flex;
  gap: 0.4rem;
  align-items: center;
  justify-content: center;
  min-height: 2.75rem;
  padding: 0 1.15rem;
  color: var(--global-text);
  font-size: 0.82rem;
  font-weight: 650;
  cursor: pointer;
  background: rgba(244, 241, 234, 0.06);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-pill);
  transition:
    background-color 160ms ease,
    border-color 160ms ease,
    transform 160ms ease;
  width: auto;

  &:hover,
  &:focus-visible {
    color: var(--global-text);
    background-color: rgba(244, 241, 234, 0.11);
    border-color: rgba(244, 241, 234, 0.3);
  }
  &:active {
    transform: scale(0.97);
  }

  .svg-wrapper {
    display: inline-flex;
    margin: 0;
    font-size: 1.05rem;
  }
`;

// Aniraku Profile edit card / list sections
const EditCard = styled.section`
  box-sizing: border-box;
  width: 100%;
  padding: clamp(1.35rem, 2.5vw, 2rem);
  text-align: left;
  background: var(--surface-1);
  border: 1px solid var(--line-soft);
  border-radius: 1.1rem;

  h3 {
    margin: 0 0 1.15rem;
    color: var(--global-text);
    font-size: 1.05rem;
    font-weight: 700;
    letter-spacing: -0.025em;
  }

  @media (max-width: 768px) {
    padding: 1.1rem;
  }
`;

const ListSection = styled.section`
  box-sizing: border-box;
  width: 100%;
  margin-top: 0.25rem;
  padding: clamp(1.35rem, 2.5vw, 2rem);
  text-align: left;
  background: var(--surface-1);
  border: 1px solid var(--line-soft);
  border-radius: 1.1rem;

  h3 {
    margin: 0 0 1rem;
    color: var(--global-text);
    font-size: 1.05rem;
    font-weight: 700;
    letter-spacing: -0.025em;
  }

  @media (max-width: 768px) {
    padding: 1.1rem;
  }
`;

// Profile section tabs
// Aniraku `.profile-tabs` (Profile / Avatars / Bookmarks
// / Library; History + Badges stay out of scope — history has its own page),
// restyled onto our CSS vars.
const TabBar = styled.nav`
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 0.4rem;
  width: 100%;
  padding: 0.35rem;
  overflow-x: auto;
  background: var(--global-div-tr);
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-pill);
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
`;

const TabButton = styled.button`
  flex: 0 0 auto;
  min-height: 2.75rem;
  padding: 0.45rem 1.15rem;
  color: var(--global-text-muted);
  font-family: var(--app-font-family);
  font-size: 0.84rem;
  font-weight: 650;
  white-space: nowrap;
  cursor: pointer;
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--radius-pill);
  transition:
    color 160ms ease,
    background-color 160ms ease,
    border-color 160ms ease;

  &:hover,
  &:focus-visible {
    color: var(--global-text);
    background: rgba(244, 241, 234, 0.06);
  }

  &[data-active='true'] {
    color: var(--global-primary-bg);
    background: var(--global-text);
    border-color: var(--global-text);
  }
`;

// Private-upload row: picker button, live preview of the signed upload and
// the remove action, with the privacy hint beside them.
const UploadRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  margin-bottom: 16px;

  .uploadPreview {
    width: 44px;
    height: 44px;
    object-fit: cover;
    border: 2px solid var(--primary-accent);
    border-radius: 10px;
  }

  .uploadHint {
    color: var(--global-text-muted);
    font-size: 12.5px;
    line-height: 1.45;
  }
`;

// Avatars tab grid with a 3px accent ring while selected.
const AvatarGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
  gap: 12px;
  max-height: 320px;
  overflow-y: auto;
  padding: 2px;

  @media (max-width: 768px) {
    grid-template-columns: repeat(auto-fill, minmax(56px, 1fr));
    gap: 8px;
  }
`;

const AvatarTile = styled.button<{ $selected: boolean }>`
  width: 100%;
  aspect-ratio: 1 / 1;
  padding: 0;
  overflow: hidden;
  cursor: pointer;
  background: var(--global-secondary-bg);
  border: ${(p) =>
    p.$selected
      ? '3px solid var(--primary-accent)'
      : '3px solid var(--global-border-color)'};
  border-radius: 12px;

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
`;

// Library tab provider rows, result box, and export confirmation on our
// card chrome (ListSection above supplies the surrounding card).
const LibraryRow = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 1rem 1.1rem;
  margin-bottom: 0.65rem;
  background: var(--global-div-tr);
  border: 1px solid var(--line-soft);
  border-radius: 0.9rem;

  &:last-child {
    margin-bottom: 0;
  }
`;

const LibraryRowHead = styled.div`
  display: flex;
  align-items: center;
  gap: 0.8rem;
  flex-wrap: wrap;
`;

const ProviderGlyphBox = styled.div<{ $connected: boolean }>`
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 2.6rem;
  height: 2.6rem;
  background: ${(p) =>
    p.$connected ? 'var(--primary-accent)' : 'var(--global-secondary-bg)'};
  border: 1px solid
    ${(p) => (p.$connected ? 'transparent' : 'var(--line-soft)')};
  border-radius: 0.7rem;
`;

const ProviderInfo = styled.div`
  flex: 1;
  min-width: 140px;
`;

const ProviderHead = styled.div`
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
`;

const ProviderName = styled.span`
  color: var(--global-text);
  font-size: 0.92rem;
  font-weight: 650;
  letter-spacing: -0.015em;
`;

const ProviderBadge = styled.span<{ $connected: boolean }>`
  padding: 0.15rem 0.55rem;
  color: ${(p) =>
    p.$connected ? 'var(--ongoing)' : 'var(--global-text-muted)'};
  font-size: 0.64rem;
  font-weight: 750;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  background: var(--global-secondary-bg);
  border: 1px solid
    ${(p) => (p.$connected ? 'var(--ongoing)' : 'var(--line-soft)')};
  border-radius: var(--radius-pill);
`;

const ProviderMeta = styled.div`
  margin-top: 0.2rem;
  color: var(--global-text-muted);
  font-size: 0.74rem;
`;

/* OAuth grant health, Settings-parity (lib/sync.ts tokenHealth): amber-ish
   while time remains, red once the token expired — the 401 class of failure
   users hit as a stalled import/export. */
const ProviderToken = styled.span<{ $stale?: boolean }>`
  display: block;
  margin-top: 0.15rem;
  color: ${p => (p.$stale ? '#fca5a5' : 'var(--global-text-muted)')};
  font-size: 0.74rem;
`;

const BtnRow = styled.div`
  display: flex;
  gap: 0.45rem;
  flex-wrap: wrap;
`;

const SmallBtn = styled.button<{ $primary: boolean }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 2.75rem;
  padding: 0 1rem;
  color: ${(p) => (p.$primary ? '#0b0d0b' : 'var(--global-text)')};
  font-family: inherit;
  font-size: 0.78rem;
  font-weight: 650;
  cursor: pointer;
  background: ${(p) =>
    p.$primary ? 'var(--global-text)' : 'rgba(244, 241, 234, 0.06)'};
  border: 1px solid
    ${(p) => (p.$primary ? 'transparent' : 'var(--line-strong)')};
  border-radius: var(--radius-pill);
  transition:
    background-color 160ms ease,
    border-color 160ms ease,
    transform 160ms ease;

  &:hover:not(:disabled) {
    background: ${(p) =>
      p.$primary ? '#fffdf8' : 'rgba(244, 241, 234, 0.11)'};
    border-color: ${(p) =>
      p.$primary ? 'transparent' : 'rgba(244, 241, 234, 0.3)'};
  }
  &:active:not(:disabled) {
    transform: scale(0.97);
  }

  &:disabled {
    opacity: 0.6;
    cursor: wait;
  }
`;

const GhostLink = styled(Link)`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 2.75rem;
  padding: 0 1rem;
  color: var(--global-text-muted-strong);
  font-size: 0.78rem;
  font-weight: 650;
  text-decoration: none;
  background: rgba(244, 241, 234, 0.06);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-pill);
  transition:
    color 160ms ease,
    background-color 160ms ease;

  &:hover {
    color: var(--global-text);
    background: rgba(244, 241, 234, 0.11);
  }
`;

// Result box — Aniraku.
const ResultBox = styled.div<{ $tone: 'ok' | 'error' }>`
  margin-top: 0.65rem;
  padding: 0.55rem 0.8rem;
  color: ${(p) =>
    p.$tone === 'error'
      ? 'var(--cancelled-indicator-color)'
      : 'var(--ongoing)'};
  font-size: 0.78rem;
  line-height: 1.5;
  background: var(--global-secondary-bg);
  border: 1px solid
    ${(p) =>
      p.$tone === 'error'
        ? 'var(--cancelled-indicator-color)'
        : 'var(--ongoing)'};
  border-radius: 0.7rem;
`;

// Export confirm — Aniraku.
const ConfirmBox = styled.div`
  margin-top: 0.65rem;
  padding: 0.8rem 0.9rem;
  font-size: 0.78rem;
  line-height: 1.5;
  background: var(--global-secondary-bg);
  border: 1px solid var(--not-yet-aired-indicator-color);
  border-radius: 0.7rem;

  p {
    margin: 0 0 0.65rem;
    color: var(--global-text);
  }
`;

// Guest "Sync needs an account" row.
const AccountNeededRow = styled.div`
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
  justify-content: space-between;
  padding: 0.9rem 1rem;
  margin-top: 0.5rem;
  background: var(--global-div-tr);
  border: 1px solid var(--line-soft);
  border-radius: 0.8rem;

  h4 {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0 0 0.25rem;
    color: var(--global-text);
    font-size: 0.85rem;
  }

  p {
    margin: 0;
    color: var(--global-text-muted);
    font-size: 0.78rem;
  }
`;

const SaveMessage = styled.div<{ $tone: 'ok' | 'error' }>`
  padding: 0.65rem 0.9rem;
  color: ${(p) =>
    p.$tone === 'ok' ? 'var(--ongoing)' : 'var(--cancelled-indicator-color)'};
  font-size: 0.82rem;
  line-height: 1.55;
  background: var(--global-div-tr);
  border: 1px solid
    ${(p) =>
      p.$tone === 'ok'
        ? 'var(--ongoing)'
        : 'var(--cancelled-indicator-color)'};
  border-radius: 0.7rem;
`;

const PrimaryBtn = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 2.85rem;
  padding: 0 1.4rem;
  color: var(--global-primary-bg);
  font-family: var(--app-font-family);
  font-size: 0.86rem;
  font-weight: 700;
  cursor: pointer;
  background: var(--global-text);
  border: 0;
  border-radius: var(--radius-pill);
  transition:
    background-color 160ms ease,
    transform 160ms ease;

  &:hover:not(:disabled) {
    background: #fffdf8;
  }
  &:active:not(:disabled) {
    transform: scale(0.97);
  }

  &:disabled {
    opacity: 0.65;
    cursor: wait;
  }
`;

const EmptyState = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.9rem;
  padding: clamp(2rem, 6vw, 3.5rem) 1rem;
  color: var(--global-text-muted);
  text-align: center;
  background: var(--global-div-tr);
  border: 1px solid var(--line-soft);
  border-radius: 1rem;

  p {
    margin: 0;
    line-height: 1.6;
  }

  .emptyActions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    justify-content: center;
  }
`;

const GuestPrompt = styled.div`
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.85rem;
  width: min(38rem, 100%);
  margin: 0 auto;
  padding: clamp(2.5rem, 7vw, 5rem) 1.5rem;
  color: var(--global-text);
  text-align: center;
  background:
    radial-gradient(
      120% 130% at 50% 0%,
      var(--primary-accent-dk-tr),
      transparent 60%
    ),
    var(--surface-1);
  border: 1px solid var(--line-soft);
  border-radius: 1.25rem;

  > svg {
    color: var(--primary-accent);
  }

  h2 {
    margin: 0.5rem 0 0;
    font-size: clamp(1.5rem, 4vw, 2.1rem);
    font-weight: 760;
    letter-spacing: -0.04em;
  }

  p {
    max-width: 36ch;
    margin: 0;
    color: var(--global-text-muted);
    font-size: 0.9rem;
    line-height: 1.6;
  }

  a {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 2.85rem;
    margin-top: 0.9rem;
    padding: 0 1.75rem;
    color: var(--global-primary-bg);
    font-size: 0.88rem;
    font-weight: 700;
    text-decoration: none;
    background: var(--global-text);
    border-radius: var(--radius-pill);
    transition: transform 160ms ease, background-color 160ms ease;
  }

  a:hover {
    background: #fffdf8;
  }

  a:active {
    transform: scale(0.97);
  }
`;

const LoadingDots = styled.div`
  display: flex;
  gap: 0.4rem;
  align-items: center;
  justify-content: center;
  width: 100%;
  padding: 3rem 0;
  color: var(--global-text-muted);
  font-size: 0.85rem;

  span {
    width: 0.5rem;
    height: 0.5rem;
    background-color: var(--primary-accent);
    border-radius: 50%;
    animation: profileDotPulse 1.2s ease-in-out infinite;
  }
  span:nth-child(2) {
    animation-delay: 0.2s;
  }
  span:nth-child(3) {
    animation-delay: 0.4s;
  }

  @keyframes profileDotPulse {
    0%,
    100% {
      opacity: 0.4;
      transform: scale(0.8);
    }
    50% {
      opacity: 1;
      transform: scale(1);
    }
  }
`;

// Library tab intro paragraph.
const libraryDescStyle: React.CSSProperties = {
  color: 'var(--global-text-muted)',
  fontSize: 13,
  marginBottom: 20,
  lineHeight: 1.6,
};

// Avatars tab intro.
const avatarDescStyle: React.CSSProperties = {
  color: 'var(--global-text-muted)',
  fontSize: 13,
  marginBottom: 16,
  lineHeight: 1.6,
};

interface BookmarkEntry {
  id: number | string;
  title: string | null;
  image: string | null;
  status?: ListStatus | null;
  total_episodes?: number | null;
}

// Tab set (Aniraku; History + Badges stay out
// of scope — history has its own page, badges not in this port). Guests get
// Profile + Library only: Library shows the account-needed row instead of
// the import/export rows.
type ProfileTab = 'profile' | 'avatars' | 'bookmarks' | 'library';

const TABS: Array<{ id: ProfileTab; label: string; authedOnly?: boolean }> = [
  { id: 'profile', label: 'Profile' },
  { id: 'avatars', label: 'Avatars', authedOnly: true },
  { id: 'library', label: 'Library' },
];

// Profile component
export const Profile: React.FC = () => {
  // User-specific / transient route — keep crawlers out so the index
  // stays free of per-account duplicates.
  useSeo({ title: 'Profile — Aniraku', noindex: true });
  const navigate = useNavigate();
  const auth = useAuth();
  const user = auth?.user ?? null;
  const profile = auth?.profile ?? null;
  const loading = auth?.loading ?? true;
  const signOut = auth?.signOut;
  const updateProfile = auth?.updateProfile;

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState<'ok' | 'error'>('ok');
  const [bookmarks, setBookmarks] = useState<BookmarkEntry[]>([]);
  const [avatars, setAvatars] = useState<Avatar[]>(AVATAR_LIST);
  // Private uploaded avatar: the owner-only signed URL lives in AuthProvider
  // (single source shared with navbar/side menu; re-minted on tab return).
  const refreshAvatar = auth?.refreshAvatar;
  const uploadedUrl = auth?.uploadedAvatarUrl ?? null;
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const avatarFileInputRef = useRef<HTMLInputElement | null>(null);
  // One-shot re-mint guard for expired signed URLs: after a refresh the URL
  // string changes, so the next error is allowed to re-mint again.
  const avatarRetryUrlRef = useRef<string | null>(null);
  const handleAvatarImgError = () => {
    const url = uploadedUrl;
    if (!url || avatarRetryUrlRef.current === url) return;
    avatarRetryUrlRef.current = url;
    void refreshAvatar?.();
  };

  // Section tabs + Library
  // import/export state + avatar-library readiness
  // Deep-link: `/profile?tab=bookmarks` (Info split button's "Open List
  // Editor"). Any `?tab=` matching a tab id seeds the initial tab; the guard
  // effect below clamps authed-only tabs for real guests (auth is async, so
  // we can't trust the null-user-during-loading state here).
  const [activeTab, setActiveTab] = useState<ProfileTab>(() => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    return TABS.some((tab) => tab.id === requested)
      ? (requested as ProfileTab)
      : 'profile';
  });
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [syncResult, setSyncResult] = useState<
    Record<string, { type: 'ok' | 'error'; text: string } | null>
  >({});
  const [confirmExport, setConfirmExport] = useState(''); // provider being confirmed
  const [avatarLibraryReady, setAvatarLibraryReady] = useState(false);
  // Background jobs (lib/sync.ts runners): import + export progress render
  // below, terminal transitions toast + fill the result slot. Seen-status
  // refs keep toasts to genuine running→done/error edges (no stale toasts).
  // Per-provider mutexes allow MAL + AniList in parallel.
  const [exportJobs, setExportJobs] = useState<ExportJobs>(() => getExportJobs());
  const exportSeenRef = useRef<Record<string, ExportJobStatus>>({});
  const [importJobs, setImportJobs] = useState<ImportJobs>(() => getImportJobs());
  const importSeenRef = useRef<Record<string, ImportJobStatus>>({});

  useEffect(
    () =>
      subscribeExportJobs((jobs) => {
        setExportJobs({ ...jobs });
        for (const [provider, job] of Object.entries(jobs)) {
          const prev = exportSeenRef.current[provider];
          exportSeenRef.current[provider] = job.status;
          if (prev !== 'running') continue;
          if (job.status === 'done') {
            const text =
              job.message ??
              describeExport({
                exported: job.exported,
                scores: job.scores,
                skipped: job.skipped,
                failed: job.failed,
                limited: false,
              });
            setSyncResult((r) => ({ ...r, [provider]: { type: 'ok', text } }));
            showToast(text, { type: 'success' });
          } else if (job.status === 'error') {
            const text = job.message ?? 'Export failed';
            setSyncResult((r) => ({ ...r, [provider]: { type: 'error', text } }));
            showToast(text, { type: 'error' });
          }
        }
      }),
    [],
  );

  useEffect(
    () =>
      subscribeImportJobs((jobs) => {
        setImportJobs({ ...jobs });
        for (const [provider, job] of Object.entries(jobs)) {
          const prev = importSeenRef.current[provider];
          importSeenRef.current[provider] = job.status;
          if (prev !== 'running') continue;
          if (job.status === 'done') {
            const text =
              job.message ??
              describeImport({
                imported: job.imported,
                already: job.already,
                episodes: job.episodes,
                scores: job.scores,
                unmapped: job.unmapped,
                limited: false,
              });
            setSyncResult((r) => ({ ...r, [provider]: { type: 'ok', text } }));
            showToast(text, { type: 'success' });
            refreshSyncStatus();
            loadBookmarks();
          } else if (job.status === 'error') {
            const text = job.message ?? 'Import failed';
            setSyncResult((r) => ({ ...r, [provider]: { type: 'error', text } }));
            showToast(text, { type: 'error' });
          }
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const guest = !user;

  // Deep-link guard: a real guest landing on `/profile?tab=bookmarks` (or
  // `avatars`) gets bounced to Profile once auth has settled (`!loading`),
  // since those tabs are authed-only and would render nothing. Runs after
  // load so a signed-in user mid-session-load isn't clamped early.
  useEffect(() => {
    if (loading || !guest) return;
    const tab = TABS.find((t) => t.id === activeTab);
    if (tab?.authedOnly) setActiveTab('profile');
  }, [loading, guest, activeTab]);

  const resolvedUsername = profile?.username || username || '';
  const resolvedDisplayName = profile?.display_name || profile?.username || 'User';

  // Profile Page Document Title (Aniraku convention: `… · Aniraku`)
  useEffect(() => {
    document.title = guest ? 'Profile · Aniraku' : `${resolvedDisplayName} · Profile · Aniraku`;
  }, [guest, resolvedDisplayName]);

  // Seed the edit form from the loaded profile.
  useEffect(() => {
    if (profile) {
      setUsername(profile.username || '');
      setDisplayName(profile.display_name || '');
      setBio(profile.bio || '');
    }
  }, [profile]);

  // Server bookmark rows — one loader shared by the Bookmarks tab effect
  // and the Library import flow (merge-on-login lives in lib/sync).
  const loadBookmarks = useCallback(() => {
    if (!user) {
      setBookmarks([]);
      return;
    }
    supabase
      .from('bookmarks')
      // `status` / `total_episodes` postdate older projects: the shared
      // toBookmark normalizes their absence to null, and the select
      // falls back below when the schema lacks the columns.
      .select('anime_id,title,image,status,total_episodes')
      .eq('user_id', user.id)
      .then(
        ({ data, error }) => {
          if (error && /column .* does not exist/i.test(error.message ?? '')) {
            supabase
              .from('bookmarks')
              .select('anime_id,title,image')
              .eq('user_id', user.id)
              .then(
                (fallback) => {
                  const mapped: BookmarkEntry[] = ((fallback.data || []) as Array<Record<string, unknown>>).map(
                    (b) => ({
                      id: Number(b['anime_id']),
                      title: String(b['title'] ?? ''),
                      image: String(b['image'] ?? ''),
                    }),
                  );
                  setBookmarks(mapped);
                },
                (err: unknown) => console.error('bookmarks fetch error:', err),
              );
            return;
          }
          const mapped: BookmarkEntry[] = ((data || []) as Array<Record<string, unknown>>).map(
            (b: Record<string, unknown>) => ({
              id: Number(b['anime_id']),
              title: String(b['title'] ?? ''),
              image: String(b['image'] ?? ''),
              status: normalizeListStatus(b['status']),
              total_episodes:
                b['total_episodes'] === null || b['total_episodes'] === undefined
                  ? null
                  : Math.max(0, Math.floor(Number(b['total_episodes']))),
            }),
          );
          setBookmarks(mapped);
        },
        (err: unknown) => console.error('bookmarks fetch error:', err),
      );
  }, [user]);

  // Bookmarks list — cloud rows are the source of
  // truth; local mirrors are owned by the Watch scope, never written here.
  // Watch history intentionally absent: history has its own page (delta 3).
  useEffect(() => {
    loadBookmarks();
  }, [loadBookmarks]);

  // Avatar library: the storage bucket is the source of truth — one load per
  // signed-in user, no polling or realtime channel; static AVATAR_LIST
  // remains the fallback.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    listAvatars()
      .then((list) => {
        if (!cancelled && list.length) setAvatars(list);
      })
      .catch(() => {
        // offline / unconfigured storage — static presets stay visible
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  // Avatars tab — ONE bucket load per tab open. The previous 15s poll +
  // storage-wide realtime channel kept network timers and a websocket alive
  // for a catalog that changes a handful of times a year; the static
  // AVATAR_LIST fallback already covers offline/unconfigured storage.
  // The private upload's signed URL is OWNED by AuthProvider
  // (uploadedAvatarUrl): one state shared by profile, navbar and side menu,
  // re-minted by the provider on tab return — refreshAvatar() here only
  // aligns it after uploads/removes and tab entry.
  useEffect(() => {
    if (activeTab !== 'avatars' || !user) return undefined;
    let cancelled = false;

    const loadAvatarLibrary = async () => {
      try {
        const next = await listAvatars();
        if (!cancelled) {
          setAvatars(next.length ? next : AVATAR_LIST);
          setAvatarLibraryReady(true);
        }
      } catch (err) {
        console.error('avatar library fetch error:', err);
        if (!cancelled) {
          setAvatars(AVATAR_LIST);
          setAvatarLibraryReady(true);
        }
      }
    };

    void loadAvatarLibrary();
    void refreshAvatar?.();
    return () => {
      cancelled = true;
    };
  }, [activeTab, user?.id, refreshAvatar]);

  const handleSave = async () => {
    if (!updateProfile) return;
    setSaving(true);
    setMessage('');
    try {
      await updateProfile({
        username: username.trim().toLowerCase(),
        display_name: displayName.trim() || username.trim(),
        bio: bio.trim() || null,
      });
      setMessageTone('ok');
      setMessage('Profile updated');
    } catch (err) {
      setMessageTone('error');
      setMessage((err as Error).message || 'Failed to update');
    }
    setSaving(false);
  };

  // a preset click saves immediately — and retires any private upload, so
  // the two avatar sources never compete (updateProfile clears the
  // owner-only object and the provider's signed URL state).
  const selectAvatar = async (av: Avatar) => {
    if (!updateProfile) return;
    try {
      await updateProfile({ avatar_url: av.url });
      setMessageTone('ok');
      setMessage('Avatar updated');
    } catch (err) {
      setMessageTone('error');
      setMessage((err as Error).message || 'Failed to set avatar');
    }
  };

  // Private upload: compress → private bucket → owner-only pointer row.
  // The input resets after each pick so selecting the SAME file again still
  // fires onChange; the provider's refreshAvatar() re-mints and republishes
  // the signed URL to profile + navbar + side menu in one state update.
  const handleAvatarFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !user) return;
    setUploadingAvatar(true);
    setMessage('');
    try {
      await uploadUserAvatar(user.id, file);
      await refreshAvatar?.();
      setMessageTone('ok');
      setMessage('Avatar uploaded');
    } catch (err) {
      setMessageTone('error');
      setMessage((err as Error).message || 'Failed to upload avatar');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleRemoveUploadedAvatar = async () => {
    if (!user) return;
    setUploadingAvatar(true);
    setMessage('');
    try {
      await clearUserAvatar(user.id);
      await refreshAvatar?.();
      setMessageTone('ok');
      setMessage('Uploaded avatar removed');
    } catch (err) {
      setMessageTone('error');
      setMessage((err as Error).message || 'Failed to remove avatar');
    } finally {
      setUploadingAvatar(false);
    }
  };

  // Download my data: build the export payload, then hand the JSON to the
  // browser. Guest clicks are pointed at sign-in first.
  const [exportingData, setExportingData] = useState(false);
  const handleDownloadData = async () => {
    if (!user) {
      showToast('Sign in to download your data.', { type: 'warning' });
      return;
    }
    setExportingData(true);
    try {
      const payload = await buildAccountExport();
      downloadAccountExport(payload);
      showToast('Data export downloaded.', { type: 'success' });
    } catch (err) {
      showToast(
        (err as Error).message || 'The export could not be built.',
        { type: 'error' },
      );
    } finally {
      setExportingData(false);
    }
  };

  // Library import / export.
  // Both run as background jobs (auto-loop on `limited`, per-provider
  // mutex): Import pulls provider library → bookmarks + statuses +
  // progress + scores; Export writes status + progress + average score.
  const refreshSyncStatus = useCallback(() => {
    if (!user) return;
    getSyncStatus().then((data) => {
      if (data) setSyncStatus(data);
    });
  }, [user]);

  // Refresh the provider status when the Library tab opens, plus re-verify
  // COMPLETED bookmark rows against authoritative series totals (repairs
  // false-COMPLETED derived from truncated episode lists).
  // Runs once per session inside the lib; reloads when it fixed anything.
  useEffect(() => {
    if (activeTab === 'library' && user) refreshSyncStatus();
    if (activeTab === 'library') {
      void healBookmarkStatuses()
        .then((result) => {
          if (result.fixed > 0) {
            loadBookmarks();
            refreshSyncStatus();
          }
        })
        .catch(() => {
          // best-effort — library renders from current state
        });
    }
  }, [activeTab, user, refreshSyncStatus]);

  const providerConnected = (provider: string): boolean =>
    !!(syncStatus?.[provider]?.connected);
  const providerUsername = (provider: string): string =>
    syncStatus?.[provider]?.username || '';

  const runImport = (provider: string) => {
    const job = getImportJobs()[provider];
    if (job?.status === 'running') {
      showToast(
        `Import from ${PROVIDER_LABELS[provider]} is already running in the background`,
        { type: 'warning' },
      );
      return;
    }
    setSyncResult((r) => ({ ...r, [provider]: null }));
    startImportJob(provider);
  };

  // Background export: fire-and-forget paced chunk loop (lib/sync.ts runner,
  // per-provider mutex). Progress renders below; completion lands in the bell.
  const runExport = (provider: string) => {
    setConfirmExport('');
    const job = getExportJobs()[provider];
    if (job?.status === 'running') {
      showToast(
        `Export to ${PROVIDER_LABELS[provider]} is already running in the background`,
        { type: 'warning' },
      );
      return;
    }
    setSyncResult((r) => ({ ...r, [provider]: null }));
    startExportJob(provider);
  };

  const handleSignOut = async () => {
    if (!signOut) return;
    await signOut();
    navigate('/');
  };

  const openSettings = () => navigate('/settings');

  const avatarSrc =
    // An upload is the clearest "use my photo" intent, so it wins over a
    // lingering preset; removing it falls back to the preset automatically.
    uploadedUrl ||
    avatarUrl(profile?.avatar_url) ||
    defaultAvatar((resolvedUsername || 'u').charCodeAt(0)).url ||
    undefined;

  const memberSince = user?.created_at
    ? new Date(user.created_at).toLocaleDateString(undefined, {
        month: 'short',
        year: 'numeric',
      })
    : null;

  return (
    <PreferencesContainer>
      <VisuallyHidden>Profile</VisuallyHidden>
      <ProfileShell>
        <ProfileHeader>
          <HeaderCopy>
            <p className='pageKicker'>Account</p>
            <h2 className='pageTitle'>Your profile</h2>
            <p className='pageLede'>
              {guest
                ? 'Sign in to keep your list, watch history and ratings in sync on every device. Your shelves stay yours.'
                : 'Your identity, avatars and connected services. Saved titles live on their own shelf in My List.'}
            </p>
          </HeaderCopy>
          <HeaderActions>
            <Link to='/lists' className='ghostButton'>
              My List
            </Link>
            <SettingsPill
              type='button'
              onClick={openSettings}
              aria-label='Open settings'
            >
              <FiSettings size={16} aria-hidden='true' />
              Settings
            </SettingsPill>
          </HeaderActions>
        </ProfileHeader>

        {/* Section tabs (Aniraku Profile.jsx:353-371). Guests only get
            Profile + Library — Library renders the account-needed row. */}
        <TabBar role='tablist' aria-label='Profile sections'>
          {TABS.filter((tab) => !tab.authedOnly || !guest).map((tab) => (
            <TabButton
              key={tab.id}
              type='button'
              role='tab'
              data-active={String(activeTab === tab.id)}
              aria-current={activeTab === tab.id ? 'page' : undefined}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </TabButton>
          ))}
        </TabBar>

        {/* Status message (Aniraku Profile.jsx:373-377 — global under tabs). */}
        {message && (
          <SaveMessage $tone={messageTone} role='status'>
            {message}
          </SaveMessage>
        )}

        {activeTab === 'profile' &&
          (loading ? (
          <LoadingDots aria-label='Loading profile'>
            <span />
            <span />
            <span />
          </LoadingDots>
        ) : guest ? (
          <GuestPrompt>
            <CgProfile size={'3rem'} aria-hidden='true' />
            <h2>You are not logged in</h2>
            <p>
              Sign in to keep your library, history, and ratings in sync on
              every device.
            </p>
            <Link to='/login'>Log In</Link>
          </GuestPrompt>
        ) : (
          <TopContainer>
            <ProfileContainer>
              <div className='profileIdentity'>
                <img
                  src={avatarSrc}
                  alt={`${resolvedDisplayName}'s avatar`}
                  onError={handleAvatarImgError}
                />
                <div className='profileIdentityCopy'>
                  <NameRow>
                    <Username>{resolvedDisplayName}</Username>
                    {user.email_confirmed_at && (
                      <VerifiedBadge>Verified</VerifiedBadge>
                    )}
                  </NameRow>
                  <IdentityLine>@{resolvedUsername}</IdentityLine>
                  <IdentityLine>{user.email}</IdentityLine>
                </div>
              </div>
              <StatRow>
                <StatCell>
                  <strong>{bookmarks.length}</strong>
                  <span>Saved titles</span>
                </StatCell>
                <StatCell>
                  <strong>{memberSince ?? '—'}</strong>
                  <span>Member since</span>
                </StatCell>
              </StatRow>
              <ActionsRow>
                <Link to='/lists' className='primaryButton profileActionPrimary'>
                  Open My List
                </Link>
                <Loginbutton onClick={handleSignOut} role='button'>
                  Sign Out
                  <span className='svg-wrapper'>
                    <IoLogOutOutline />
                  </span>
                </Loginbutton>
              </ActionsRow>
            </ProfileContainer>

            <EditCard>
              <h3>Edit profile</h3>
              <p className='profileFormHint'>
                This is how your name and bio appear across Aniraku.
              </p>
              <div className='profileAvatarRow'>
                <img src={avatarSrc} alt='' onError={handleAvatarImgError} />
                <div className='profileAvatarCopy'>
                  <strong>Avatar</strong>
                  <span>
                    Upload your own photo or pick a preset from the avatar
                    library.
                  </span>
                </div>
                <button
                  type='button'
                  className='ghostButton'
                  onClick={() => setActiveTab('avatars')}
                >
                  Change avatar
                </button>
              </div>
              <div className='profileFormGrid'>
                <label className='profileField' htmlFor='profile-username'>
                  <span>Username</span>
                  <input
                    id='profile-username'
                    type='text'
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    maxLength={20}
                  />
                </label>
                <label className='profileField' htmlFor='profile-display-name'>
                  <span>Display name</span>
                  <input
                    id='profile-display-name'
                    type='text'
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                  />
                </label>
                <label
                  className='profileField profileField--wide'
                  htmlFor='profile-bio'
                >
                  <span>Bio</span>
                  <textarea
                    id='profile-bio'
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    rows={3}
                  />
                </label>
              </div>
              <div className='profileFormActions'>
                <PrimaryBtn onClick={handleSave} disabled={saving}>
                  {saving ? 'Saving…' : 'Save Changes'}
                </PrimaryBtn>
              </div>
            </EditCard>
          </TopContainer>
        ))}

        {/* Avatars tab — presets load once per tab open (no polling);
            select saves immediately via updateProfile. Upload flow added
            2026-12: private owner-only bucket, shared with the Android
            app's contract (512px JPEG, signed URLs). */}
        {activeTab === 'avatars' && !guest && (
          <ListSection>
            <h3>Choose an avatar</h3>
            <p style={avatarDescStyle}>
              Community presets from the Aniraku avatar library — or upload
              your own photo, visible only to your account.
            </p>
            {/* Private upload: square-cropped to 512px in the browser and
                stored under the owner's uid in the private bucket, so nobody
                else can load or reuse it. */}
            <UploadRow>
              <input
                ref={avatarFileInputRef}
                type='file'
                accept='image/jpeg,image/png,image/webp'
                style={{ display: 'none' }}
                onChange={handleAvatarFileChange}
              />
              <button
                type='button'
                className='ghostButton'
                disabled={uploadingAvatar}
                onClick={() => avatarFileInputRef.current?.click()}
              >
                {uploadingAvatar ? 'Working…' : 'Upload your own photo'}
              </button>
              {uploadedUrl ? (
                <>
                  <img
                    className='uploadPreview'
                    src={uploadedUrl}
                    alt='Your uploaded avatar'
                    decoding='async'
                    onError={handleAvatarImgError}
                  />
                  <button
                    type='button'
                    className='ghostButton'
                    disabled={uploadingAvatar}
                    onClick={handleRemoveUploadedAvatar}
                  >
                    Remove uploaded photo
                  </button>
                </>
              ) : (
                <span className='uploadHint'>
                  Square crop · JPG, PNG or WebP · private to your account
                </span>
              )}
            </UploadRow>
            {avatarLibraryReady && avatars.length === 0 ? (
              <EmptyState>
                <p>No avatars are currently available.</p>
              </EmptyState>
            ) : (
              <AvatarGrid>
                {avatars.map((av) => {
                  const selected =
                    !uploadedUrl &&
                    (profile?.avatar_url === av.url ||
                      Boolean(profile?.avatar_url?.endsWith(av.name)));
                  return (
                    <AvatarTile
                      key={av.name}
                      type='button'
                      $selected={selected}
                      title={av.name}
                      aria-label={`Use avatar ${av.name}`}
                      aria-pressed={selected}
                      onClick={() => selectAvatar(av)}
                    >
                      <img
                        src={av.url ?? undefined}
                        alt=''
                        loading='lazy'
                        decoding='async'
                        onError={(e) => {
                          const fallback = defaultAvatar(av.id).url;
                          if (fallback) e.currentTarget.src = fallback;
                        }}
                      />
                    </AvatarTile>
                  );
                })}
              </AvatarGrid>
            )}
          </ListSection>
        )}

        {/* Library tab — import/export (Aniraku Profile.jsx:554-672); guest
            gets the account-needed row (Settings.jsx:644-660 copy). */}
        {activeTab === 'library' &&
          (guest ? (
            <ListSection>
              <h3>Library</h3>
              <p style={{ ...libraryDescStyle, marginBottom: 8 }}>
                Keep Aniraku in step with your MyAnimeList and AniList
                libraries. When you finish an episode here, your progress is
                pushed to every connected service.
              </p>
              <AccountNeededRow>
                <div>
                  <h4>
                    <FaLock size={13} aria-hidden='true' /> Sync needs an
                    account
                  </h4>
                  <p>
                    Log in to connect your library and push watch progress
                    automatically.
                  </p>
                </div>
                <GhostLink to='/login'>Log in</GhostLink>
              </AccountNeededRow>
            </ListSection>
          ) : (
            <ListSection>
              <h3>Library</h3>
              <p style={libraryDescStyle}>
                Move your list between Aniraku and your streaming accounts.
                Import pulls a provider's library into Aniraku — favorites
                with their list statuses (Watching, Plan to Watch,
                Completed, …), episode progress and scores (progress only
                advances, existing ratings are kept). Export writes each
                title's current status, watch progress and average score
                there, skipping titles that already match. Both
                use the connection from{' '}
                <Link
                  to='/profile/settings'
                  style={{ color: 'var(--primary-accent)' }}
                >
                  Settings → Library Sync
                </Link>
                .
              </p>

              {['mal', 'anilist'].map((provider) => {
                const connected = providerConnected(provider);
                // Shared status view (lib/sync.ts) — carries the OAuth expiry
                // so the Library rows can warn about the expired-token 401
                // class exactly like the Settings rows do.
                const health = syncProviderStatus(syncStatus?.[provider]);
                const result = syncResult[provider];
                const exportJob = exportJobs[provider];
                const importJob = importJobs[provider];
                const exportRunning = exportJob?.status === 'running';
                const importRunning = importJob?.status === 'running';
                const busy = exportRunning || importRunning;
                const confirming = confirmExport === provider;
                return (
                  <LibraryRow key={provider}>
                    <LibraryRowHead>
                      <ProviderGlyphBox $connected={connected}>
                        <ProviderIcon
                          provider={provider}
                          size={22}
                          color={connected ? '#fff' : 'var(--global-text-muted)'}
                        />
                      </ProviderGlyphBox>
                      <ProviderInfo>
                        <ProviderHead>
                          <ProviderName>{PROVIDER_LABELS[provider]}</ProviderName>
                          <ProviderBadge $connected={connected}>
                            {connected ? 'Connected' : 'Off'}
                          </ProviderBadge>
                        </ProviderHead>
                        <ProviderMeta>
                          {connected
                            ? `Ready as ${providerUsername(provider) || 'your account'}`
                            : 'Connect this account in Settings to import or export'}
                        </ProviderMeta>
                        {connected && health.expiresAt ? (
                          <ProviderToken
                            $stale={tokenIsExpired(health.expiresAt)}
                          >
                            {tokenHealth(health.expiresAt)}
                          </ProviderToken>
                        ) : null}
                      </ProviderInfo>
                      {connected ? (
                        <BtnRow>
                          <SmallBtn
                            $primary
                            type='button'
                            disabled={busy}
                            onClick={() => void runImport(provider)}
                          >
                            {importRunning ? 'Importing…' : 'Import list'}
                          </SmallBtn>
                          <SmallBtn
                            $primary={false}
                            type='button'
                            disabled={busy}
                            onClick={() => setConfirmExport(provider)}
                          >
                            {exportRunning ? 'Exporting…' : 'Export'}
                          </SmallBtn>
                        </BtnRow>
                      ) : (
                        <GhostLink to='/profile/settings'>
                          Connect in Settings
                        </GhostLink>
                      )}
                    </LibraryRowHead>

                    {result && (
                      <ResultBox $tone={result.type} role='status'>
                        {result.type === 'error' ? '⚠ ' : '✓ '}
                        {result.text}
                      </ResultBox>
                    )}

                    {importRunning && (
                      <ResultBox $tone='ok' role='status'>
                        Importing from {PROVIDER_LABELS[provider]} in the
                        background… {importJob.imported} titles so far (chunk{' '}
                        {importJob.chunks}) — you can leave this page, the bell
                        will notify you when it finishes.
                        {importJob.note ? (
                          <>
                            <br />
                            {importJob.note}
                          </>
                        ) : null}
                      </ResultBox>
                    )}

                    {exportRunning && (
                      <ResultBox $tone='ok' role='status'>
                        Exporting to {PROVIDER_LABELS[provider]} in the
                        background… {exportJob.exported} titles so far (chunk{' '}
                        {exportJob.chunks}) — you can leave this page, the bell
                        will notify you when it finishes.
                        {exportJob.note ? (
                          <>
                            <br />
                            {exportJob.note}
                          </>
                        ) : null}
                      </ResultBox>
                    )}

                    {confirming && (
                      <ConfirmBox>
                        <p>
                          Add your Aniraku favorites to your{' '}
                          {PROVIDER_LABELS[provider]} library, preserving list
                          status, watch progress and scores?
                          Titles that already match are skipped.
                        </p>
                        <BtnRow>
                          <SmallBtn
                            $primary
                            type='button'
                            disabled={busy}
                            onClick={() => void runExport(provider)}
                          >
                            {exportRunning ? 'Exporting…' : 'Yes, export'}
                          </SmallBtn>
                          <SmallBtn
                            $primary={false}
                            type='button'
                            disabled={busy}
                            onClick={() => setConfirmExport('')}
                          >
                            Cancel
                          </SmallBtn>
                        </BtnRow>
                      </ConfirmBox>
                    )}
                  </LibraryRow>
                );
              })}

              {/* Download my data — one JSON file with the account's
                  bookmarks, watch history and device preferences (the same
                  contract the Android app exports; never any credentials). */}
              <LibraryRow>
                <LibraryRowHead>
                  <ProviderGlyphBox $connected={false}>
                    <FaLock size={18} aria-hidden='true' />
                  </ProviderGlyphBox>
                  <ProviderInfo>
                    <ProviderHead>
                      <ProviderName>Download my data</ProviderName>
                    </ProviderHead>
                    <ProviderMeta>
                      One JSON file with your bookmarks, watch history and
                      preferences — the same export the Aniraku app offers.
                      Never contains credentials.
                    </ProviderMeta>
                  </ProviderInfo>
                  <BtnRow>
                    <SmallBtn
                      $primary
                      type='button'
                      disabled={exportingData}
                      onClick={() => void handleDownloadData()}
                    >
                      {exportingData ? 'Preparing…' : 'Download JSON'}
                    </SmallBtn>
                  </BtnRow>
                </LibraryRowHead>
              </LibraryRow>
            </ListSection>
          ))}
      </ProfileShell>
    </PreferencesContainer>
  );
};

export default Profile;
