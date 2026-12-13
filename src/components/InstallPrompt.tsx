// PWA install prompt — captures Chrome/Android's `beforeinstallprompt` and
// offers an "Install Aniraku" card once the visitor has settled in: a later
// visit, or a long first one (lib/installPrompt). It stays off the player and
// the sign-in screens, is offered once per visit, and waits two weeks before
// asking again after being closed. iOS Safari doesn't fire the event, so
// nothing shows there (its install path is the share menu — not something a
// site can prompt for).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { FiX, FiDownload } from 'react-icons/fi';
import styled from 'styled-components';
import { BRAND_LOGO } from '../lib/brand';
import {
  INSTALL_HISTORY_KEY,
  type InstallHistory,
  dayKey,
  installPromptAllowedOn,
  installPromptDelay,
  readInstallHistory,
  withDismissal,
  withVisit,
} from '../lib/installPrompt';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let capturedPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

// The visit is timed from the app booting, so time spent on earlier pages
// counts even if this component mounts later.
const bootedAt = Date.now();

// Module-level capture: the event can fire before React mounts.
window.addEventListener(
  'beforeinstallprompt',
  (event) => {
    event.preventDefault();
    capturedPrompt = event as BeforeInstallPromptEvent;
    for (const notify of listeners) notify();
  },
  { once: true },
);

window.addEventListener('appinstalled', () => {
  capturedPrompt = null;
  for (const notify of listeners) notify();
});

const Card = styled.aside`
  position: fixed;
  z-index: 620;
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(340px, calc(100vw - 24px));
  padding: 14px;
  color: var(--global-text);
  background: var(--global-div);
  border: 1px solid var(--global-border-color);
  border-radius: 16px;
  box-shadow: 0 14px 36px rgb(0 0 0 / 40%);
  animation: install-card-in 0.32s cubic-bezier(0.2, 0.8, 0.2, 1) both;

  @keyframes install-card-in {
    from {
      opacity: 0;
      transform: translateY(12px) scale(0.97);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    animation-duration: 0.01ms;
  }

  @media (max-width: 768px) {
    right: 12px;
    bottom: calc(14px + env(safe-area-inset-bottom, 0px));
    left: 12px;
    width: auto;
    /* Clear of the mobile tab bar where one is showing. */
    body.has-bottom-nav & {
      bottom: calc(82px + env(safe-area-inset-bottom, 0px));
    }
  }

  @media (min-width: 769px) {
    bottom: calc(16px + env(safe-area-inset-bottom, 0px));
    left: 16px;
  }
`;

const CardHead = styled.div`
  display: flex;
  gap: 12px;
  align-items: flex-start;
`;

const AppIcon = styled.span`
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  overflow: hidden;
  background: var(--global-primary-bg);
  border: 1px solid var(--global-border-color);
  border-radius: 12px;

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
`;

const CardText = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  padding-top: 2px;

  strong {
    font-size: 14.5px;
    font-weight: 700;
    line-height: 1.25;
  }

  span {
    font-size: 12.5px;
    line-height: 1.4;
    color: var(--global-text-muted);
  }
`;

const CloseButton = styled.button`
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  margin: -4px -6px 0 0;
  color: var(--global-text-muted);
  background: transparent;
  border: none;
  border-radius: 8px;
  cursor: pointer;

  &:hover {
    color: var(--global-text);
    background: rgb(255 255 255 / 6%);
  }

  &:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 2px;
  }
`;

const CardActions = styled.div`
  display: flex;
  gap: 8px;
`;

const InstallButton = styled.button`
  display: inline-flex;
  flex: 1;
  gap: 7px;
  align-items: center;
  justify-content: center;
  min-height: 38px;
  padding: 8px 14px;
  font-size: 13px;
  font-weight: 700;
  color: var(--primary-accent-contrast);
  background: var(--primary-accent);
  border: none;
  border-radius: 10px;
  cursor: pointer;
  transition:
    filter 0.15s ease,
    transform 0.15s ease;

  &:hover {
    filter: brightness(1.08);
  }

  &:active {
    transform: scale(0.98);
  }

  &:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 2px;
  }
`;

const LaterButton = styled.button`
  min-height: 38px;
  padding: 8px 14px;
  font-size: 13px;
  font-weight: 600;
  color: var(--global-text-muted-strong);
  background: transparent;
  border: 1px solid var(--global-border-color);
  border-radius: 10px;
  cursor: pointer;
  transition:
    color 0.15s ease,
    border-color 0.15s ease;

  &:hover {
    color: var(--global-text);
    border-color: rgb(255 255 255 / 18%);
  }

  &:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 2px;
  }
`;

export const InstallPrompt = () => {
  const location = useLocation();
  const [available, setAvailable] = useState(Boolean(capturedPrompt));
  const [visible, setVisible] = useState(false);
  const [engaged, setEngaged] = useState(false);
  // The card is offered once per visit: installing, closing it, or leaving
  // for the player all end it.
  const offered = useRef(false);

  // Today's visit is noted on boot, so a visitor who leaves before the card
  // is due still counts as returning next time.
  const [history] = useState(() => {
    const today = dayKey(new Date());
    let saved: InstallHistory = { days: [], dismissals: 0, dismissedAt: null };
    try {
      saved = readInstallHistory(localStorage.getItem(INSTALL_HISTORY_KEY));
    } catch {
      // storage unavailable
    }
    const noted = withVisit(saved, today);
    try {
      localStorage.setItem(INSTALL_HISTORY_KEY, JSON.stringify(noted));
    } catch {
      // storage unavailable
    }
    return { noted, delay: installPromptDelay(noted, today, Date.now()) };
  });

  useEffect(() => {
    const notify = () => setAvailable(Boolean(capturedPrompt));
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
    };
  }, []);

  useEffect(() => {
    if (history.delay === null) return undefined;
    const remaining = Math.max(
      0,
      history.delay * 1000 - (Date.now() - bootedAt),
    );
    const timer = window.setTimeout(() => setEngaged(true), remaining);
    return () => window.clearTimeout(timer);
  }, [history.delay]);

  const allowedHere = installPromptAllowedOn(location.pathname);

  useEffect(() => {
    if (!available) setVisible(false);
  }, [available]);

  useEffect(() => {
    if (!available || !engaged || !allowedHere || offered.current) return;
    offered.current = true;
    setVisible(true);
  }, [available, engaged, allowedHere]);

  const rememberDismissal = useCallback(() => {
    try {
      localStorage.setItem(
        INSTALL_HISTORY_KEY,
        JSON.stringify(withDismissal(history.noted, Date.now())),
      );
    } catch {
      // storage unavailable
    }
  }, [history.noted]);

  const dismiss = useCallback(() => {
    setVisible(false);
    rememberDismissal();
  }, [rememberDismissal]);

  const install = useCallback(async () => {
    const prompt = capturedPrompt;
    capturedPrompt = null;
    setAvailable(false);
    setVisible(false);
    if (!prompt) return;
    try {
      await prompt.prompt();
      const { outcome } = await prompt.userChoice;
      if (outcome === 'dismissed') rememberDismissal();
      else showToastSilently('Aniraku was installed.');
    } catch {
      // The browser could not show its prompt — wait before offering again.
      rememberDismissal();
    }
  }, [rememberDismissal]);

  if (!visible) return null;

  return (
    <Card role='dialog' aria-label='Install Aniraku'>
      <CardHead>
        <AppIcon>
          <img src={BRAND_LOGO} alt='' width='44' height='44' />
        </AppIcon>
        <CardText>
          <strong>Install Aniraku</strong>
          <span>One tap from your home screen, playing full screen.</span>
        </CardText>
        <CloseButton
          type='button'
          onClick={dismiss}
          aria-label='Dismiss install prompt'
        >
          <FiX size={16} aria-hidden='true' />
        </CloseButton>
      </CardHead>
      <CardActions>
        <InstallButton type='button' onClick={() => void install()}>
          <FiDownload size={14} aria-hidden='true' /> Install
        </InstallButton>
        <LaterButton type='button' onClick={dismiss}>
          Not now
        </LaterButton>
      </CardActions>
    </Card>
  );
};

function showToastSilently(message: string) {
  // Lazy import avoided — Toaster is tiny and already in the entry graph.
  void import('../components/Toaster').then(({ showToast }) => {
    showToast(message, { type: 'success' });
  });
}

export default InstallPrompt;
