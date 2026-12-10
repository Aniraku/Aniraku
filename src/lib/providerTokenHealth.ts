// Pure provider-token health helpers — no imports, so both the UIs and the
// test suite can use them without pulling the API/storage layer into Node.

/** Row of GET /api/v1/sync — keyed by provider (`mal`, `anilist`). */
export interface SyncProviderStatus {
  connected?: boolean;
  /** Backend reports whether the OAuth grant is configured (Watch predicate). */
  configured?: boolean;
  username?: string;
  reason?: string;
  expires_at?: number;
}

/** Flat view of one provider's connection state for the settings/library UIs. */
export interface SyncProviderStatusView {
  connected: boolean;
  username: string;
  reason: string;
  expiresAt: number;
}

/** One provider's status row, with every "unset" field normalized. */
export function syncProviderStatus(
  status?: SyncProviderStatus,
): SyncProviderStatusView {
  return {
    connected: Boolean(status?.connected),
    username: status?.username || '',
    reason: status?.reason || '',
    expiresAt: status?.expires_at || 0,
  };
}

export const TOKEN_EXPIRED_MESSAGE =
  'token expired — progress will refresh it automatically';

/** Is the stored OAuth grant past its expiry (the MAL 401 class of failure). */
export function tokenIsExpired(expiresAt: number): boolean {
  if (!expiresAt) return false;
  return expiresAt - Date.now() / 1000 <= 0;
}

/**
 * Human token-health line for the provider rows (Settings + Profile Library
 * share it, so both surfaces report OAuth grants identically). Empty string
 * when the backend did not report an expiry.
 */
export function tokenHealth(expiresAt: number): string {
  if (!expiresAt) return '';
  const daysLeft = Math.floor((expiresAt - Date.now() / 1000) / 86400);
  if (daysLeft > 30) return `token valid ~${Math.floor(daysLeft / 30)}mo`;
  if (daysLeft > 0) return `token expires in ${daysLeft}d`;
  return TOKEN_EXPIRED_MESSAGE;
}
