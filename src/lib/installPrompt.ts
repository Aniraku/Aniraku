// When the "Install Aniraku" card is offered. A prompt on landing competes
// with the page for attention, so it waits for a sign the visitor wants the
// site around: a return visit (after half a minute) or a long first one.
// Closing it is remembered, so it asks again at most every two weeks and
// gives up after a few tries.

export const INSTALL_HISTORY_KEY = 'aniraku:install-prompt';

/** Half a minute is enough once a visitor has come back. */
export const RETURNING_DELAY_SECONDS = 30;
/** A first visit has to earn it. */
export const FIRST_VISIT_DELAY_SECONDS = 180;
export const REASK_AFTER_MS = 14 * 24 * 60 * 60 * 1000;
export const MAX_DISMISSALS = 2;

export interface InstallHistory {
  /** Local calendar days the site was opened on, oldest first. */
  days: string[];
  /** Times the card, or the browser's own prompt, was closed. */
  dismissals: number;
  dismissedAt: number | null;
}

const NO_HISTORY: InstallHistory = {
  days: [],
  dismissals: 0,
  dismissedAt: null,
};

/** Local calendar day as `2026-12-13`, which also sorts as text. */
export function dayKey(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/** Whatever of a saved history is well-formed; the rest starts over. */
export function readInstallHistory(raw: string | null): InstallHistory {
  if (!raw) return NO_HISTORY;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return NO_HISTORY;
  }
  if (!parsed || typeof parsed !== 'object') return NO_HISTORY;
  const { days, dismissals, dismissedAt } = parsed as Partial<InstallHistory>;
  const recent = Array.isArray(days)
    ? days.filter(
        (day) => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day),
      )
    : [];
  return {
    days: recent.slice(-30),
    dismissals:
      typeof dismissals === 'number' &&
      Number.isInteger(dismissals) &&
      dismissals >= 0
        ? dismissals
        : 0,
    dismissedAt: typeof dismissedAt === 'number' ? dismissedAt : null,
  };
}

/** `history` with the visit on `day` noted. */
export function withVisit(
  history: InstallHistory,
  day: string,
): InstallHistory {
  if (history.days.includes(day)) return history;
  return { ...history, days: [...history.days, day].slice(-30) };
}

/** `history` with one more dismissal at `now`. */
export function withDismissal(
  history: InstallHistory,
  now: number,
): InstallHistory {
  return { ...history, dismissals: history.dismissals + 1, dismissedAt: now };
}

/**
 * Seconds into the visit to wait before offering the card, or null when the
 * visitor closed it too recently (or too often) to be asked again.
 */
export function installPromptDelay(
  history: InstallHistory,
  today: string,
  now: number,
): number | null {
  if (history.dismissals >= MAX_DISMISSALS) return null;
  if (history.dismissedAt !== null) {
    const sinceDismissed = now - history.dismissedAt;
    // A dismissal dated in the future means the clock moved, not a recent no.
    if (sinceDismissed >= 0 && sinceDismissed < REASK_AFTER_MS) return null;
  }
  return history.days.some((day) => day < today)
    ? RETURNING_DELAY_SECONDS
    : FIRST_VISIT_DELAY_SECONDS;
}

/** The card stays off the player and the sign-in screens. */
export function installPromptAllowedOn(path: string): boolean {
  return !['/watch', '/login', '/signup', '/auth'].some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}
