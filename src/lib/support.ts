// Support prompt rules and links. The LS key is a legacy `aniraku.*` key kept
// for continuity with existing devices.
export const PATREON_URL = 'https://patreon.com/ShoIslam';
export const SUPPORT_FUNDING_COPY =
  'Hosting, releases, and open-source development.';

// New support route (replaces the expired Binance Pay QR/UID).
export const USDT_BSC_ADDRESS =
  '0x4f30f37d12a55245b30e847bad3e2243d87f8377';
export const USDT_BSC_NETWORK = 'USDT · BEP20 (BSC)';

export const SUPPORT_PROMPT_ACTIVE_MS = 30 * 60 * 1000;
export const SUPPORT_PROMPT_DISMISS_MS = 7 * 24 * 60 * 60 * 1000;
export const SUPPORT_PROMPT_DISMISS_KEY = 'aniraku.support.dismissed-until';

export function isSupportPromptExcluded(pathname: string): boolean {
  return String(pathname || '').startsWith('/watch/');
}

export function supportDismissedUntil(now: number = Date.now()): number {
  return now + SUPPORT_PROMPT_DISMISS_MS;
}

export function isSupportPromptDismissed(
  storage: Pick<Storage, 'getItem'> | null | undefined,
  now: number = Date.now()
): boolean {
  return Number(storage?.getItem(SUPPORT_PROMPT_DISMISS_KEY) || 0) > now;
}

export function dismissSupportPrompt(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined,
  now: number = Date.now()
): number {
  const until = supportDismissedUntil(now);
  storage?.setItem(SUPPORT_PROMPT_DISMISS_KEY, String(until));
  return until;
}

export function shouldShowSupportPrompt({
  activeMs,
  pathname,
  dismissedUntil,
  now = Date.now(),
}: {
  activeMs: number;
  pathname: string;
  dismissedUntil: number;
  now?: number;
}): boolean {
  return (
    activeMs >= SUPPORT_PROMPT_ACTIVE_MS &&
    !isSupportPromptExcluded(pathname) &&
    Number(dismissedUntil || 0) <= now
  );
}
