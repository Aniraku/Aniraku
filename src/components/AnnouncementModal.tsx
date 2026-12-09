// AnnouncementModal — popup for repo-driven site notices
// (`src/data/announcements.json` via lib/announcements). Shows the first
// active, not-yet-dismissed entry shortly after mount (once per id —
// dismissal persists), skipped on /watch/* like the support prompt so
// playback is never interrupted.
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import styled from 'styled-components';
import { FaBullhorn, FaTimes } from 'react-icons/fa';
import {
  dismissAnnouncement,
  nextAnnouncement,
  type Announcement,
} from '../lib/announcements';

const SHOW_DELAY_MS = 1500;

const AnnouncementModal = () => {
  const { pathname } = useLocation();
  const [item, setItem] = useState<Announcement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    if (pathname.startsWith('/watch/')) return undefined;
    const timer = window.setTimeout(() => {
      setItem(nextAnnouncement());
    }, SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  if (!item) return null;

  const close = () => {
    dismissAnnouncement(item.id);
    setItem(null);
  };

  return (
    <Backdrop
      role='presentation'
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <Sheet role='dialog' aria-modal='true' aria-labelledby='announcement-title'>
        <Top>
          <Signal aria-hidden='true'>
            <i />
            <i />
            <i />
            <i />
          </Signal>
          <span>Aniraku announcement</span>
          <CloseButton type='button' onClick={close} aria-label='Dismiss announcement'>
            <FaTimes />
          </CloseButton>
        </Top>
        <Mark aria-hidden='true'>
          <FaBullhorn />
        </Mark>
        <h2 id='announcement-title'>{item.title}</h2>
        <p>{item.message}</p>
        {item.link && (
          <ActionLink to={item.link} onClick={close}>
            {item.linkLabel || 'Learn more'}
          </ActionLink>
        )}
        <LaterButton type='button' onClick={close}>
          Got it — don&apos;t show again
        </LaterButton>
      </Sheet>
    </Backdrop>
  );
};

const Backdrop = styled.div`
  position: fixed; z-index: 1450; inset: 0; display: grid; align-items: center; justify-items: center; padding: 24px;
  background: rgba(0, 0, 0, 0.78);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
  animation: announcementFadeIn 180ms cubic-bezier(0.23, 1, 0.32, 1);
  @keyframes announcementFadeIn { from { opacity: 0; } to { opacity: 1; } }
  @media (max-width: 520px) { align-items: end; padding: 12px; }
`;

const Sheet = styled.section`
  position: relative; width: min(100%, 520px); max-height: min(82vh, 720px); padding: clamp(18px, 4vw, 26px); overflow-y: auto; color: var(--global-text);
  border: 1px solid var(--line-strong); border-radius: 1.15rem;
  background: var(--surface-1); box-shadow: 0 24px 70px rgba(0,0,0,.62);
  animation: announcementSheetIn 240ms cubic-bezier(.23,1,.32,1);
  scrollbar-width: thin;
  @media (prefers-reduced-motion: reduce) { animation: none; }
  h2 { margin: 14px 0 8px; max-width: 20ch; font-size: clamp(1.55rem, 5vw, 2rem); font-weight: 760; letter-spacing: -.045em; line-height: 1.08; }
  > p { margin: 0; color: var(--global-text-muted-strong); font-size: .86rem; line-height: 1.65; }
  @keyframes announcementSheetIn { from { opacity: 0; transform: translateY(16px) scale(.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
`;

const Top = styled.div`
  display: flex; align-items: center; gap: 8px; color: var(--global-text-muted); font-size: .78rem;
  > span { flex: 1; }
`;

const Signal = styled.span`
  display: grid; grid-template-columns: repeat(2,4px); gap: 3px; width: 11px;
  i { width: 4px; height: 4px; border-radius: 50%; background: var(--primary-accent); }
`;

const CloseButton = styled.button`
  display: grid; width: 32px; height: 32px; place-items: center; color: var(--global-text-muted); border: 1px solid var(--global-border-color); border-radius: var(--radius-sm); background: transparent; transition: color 150ms ease, border-color 150ms ease;
  &:hover { color: var(--global-text); border-color: var(--global-text-muted); }
`;

const Mark = styled.div`
  display: grid; width: 44px; height: 44px; place-items: center; margin-top: 20px; color: var(--primary-accent-contrast); background: var(--primary-accent); border-radius: var(--radius-sm); font-size: 1.2rem;
`;

/* The primary action — the white house button. */
const ActionLink = styled(Link)`
  display: flex; width: 100%; min-height: 46px; align-items: center; justify-content: center; margin-top: 16px; padding: 0 14px; box-sizing: border-box; color: var(--global-primary-bg); background: var(--global-text); border-radius: 999px; font-family: var(--app-font-family); font-size: .9rem; font-weight: 700; letter-spacing: .01em; text-decoration: none; transition: transform 150ms ease;
  &:hover { background: #fffdf8; }
  &:active { transform: scale(.98); }
`;

const LaterButton = styled.button`
  display: block; width: 100%; margin-top: 9px; padding: 8px; color: var(--global-text-muted); background: transparent; border: none; cursor: pointer; font-family: var(--app-font-family); font-size: .8rem; font-weight: 500;
  @media (hover: hover) and (pointer: fine) {
    &:hover { color: var(--global-text); }
  }
`;

export default AnnouncementModal;
