// PWA install prompt — captures Chrome/Android's `beforeinstallprompt` and
// surfaces a small "Install Aniraku" pill (bottom-left, above the home bar)
// once per visitor until they install or dismiss it. iOS Safari doesn't fire
// the event, so nothing shows there (its install path is the share menu —
// not something a site can prompt for).
import { useCallback, useEffect, useState } from 'react';
import { FiX, FiDownload } from 'react-icons/fi';
import styled from 'styled-components';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'aniraku:install-dismissed';
/** Give the visitor a moment to land before offering the install. */
const SHOW_DELAY_MS = 6000;

let capturedPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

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

const Pill = styled.div`
  position: fixed;
  left: 14px;
  bottom: calc(14px + env(safe-area-inset-bottom, 0px));
  z-index: 620;
  display: flex;
  gap: 10px;
  align-items: center;
  max-width: min(320px, calc(100vw - 28px));
  padding: 10px 12px;
  color: var(--global-text);
  font-size: 13px;
  line-height: 1.35;
  background: var(--global-div);
  border: 1px solid var(--global-border-color);
  border-radius: 14px;
  box-shadow: 0 10px 26px rgb(0 0 0 / 35%);
  animation: install-pill-in 0.28s ease both;

  @keyframes install-pill-in {
    from {
      opacity: 0;
      transform: translateY(10px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    animation-duration: 0.01s;
  }
`;

const PillButton = styled.button`
  flex-shrink: 0;
  display: inline-flex;
  gap: 6px;
  align-items: center;
  padding: 7px 12px;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--global-primary-bg);
  background: var(--primary-accent);
  border: none;
  border-radius: 9px;
  cursor: pointer;
`;

const PillDismiss = styled.button`
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  color: var(--global-text-muted);
  background: transparent;
  border: none;
  border-radius: 8px;
  cursor: pointer;
  &:hover {
    color: var(--global-text);
  }
`;

export const InstallPrompt = () => {
  const [available, setAvailable] = useState(Boolean(capturedPrompt));
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const notify = () => setAvailable(Boolean(capturedPrompt));
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
    };
  }, []);

  useEffect(() => {
    if (!available || visible) return undefined;
    let dismissed = false;
    try {
      dismissed = localStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      // storage unavailable — still offer once per load
    }
    if (dismissed) return undefined;
    const timer = window.setTimeout(() => setVisible(true), SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [available, visible]);

  const install = useCallback(async () => {
    const prompt = capturedPrompt;
    if (!prompt) return;
    try {
      await prompt.prompt();
      const { outcome } = await prompt.userChoice;
      if (outcome === 'accepted') {
        showToastSilently('Aniraku was installed.');
      }
    } catch {
      // prompt declined/unavailable — the pill just closes
    }
    capturedPrompt = null;
    setVisible(false);
  }, []);

  const dismiss = useCallback(() => {
    setVisible(false);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // storage unavailable — dismissal lasts this page load
    }
  }, []);

  if (!visible) return null;

  return (
    <Pill role='dialog' aria-label='Install Aniraku'>
      <span>
        <strong>Install Aniraku</strong>
        <br />
        Full-screen playback, offline-ready, straight from your home screen.
      </span>
      <PillButton type='button' onClick={() => void install()}>
        <FiDownload size={13} aria-hidden='true' /> Install
      </PillButton>
      <PillDismiss
        type='button'
        onClick={dismiss}
        aria-label='Dismiss install prompt'
      >
        <FiX size={14} aria-hidden='true' />
      </PillDismiss>
    </Pill>
  );
};

function showToastSilently(message: string) {
  // Lazy import avoided — Toaster is tiny and already in the entry graph.
  void import('../components/Toaster').then(({ showToast }) => {
    showToast(message, { type: 'success' });
  });
}

export default InstallPrompt;
