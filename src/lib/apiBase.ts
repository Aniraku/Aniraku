// Backend API base resolution — DIRECT backend in production.
//
// Cloudflare Pages Functions are intentionally NOT used for application API
// traffic: every request to a Function counts against the Pages Functions
// quota, and playback/metadata traffic is far too high. The production build
// reads the base64 backend host (VITE_BACKEND_HOST_B64, falling back to
// VITE_PLAYBACK_HOST_B64) and calls the backend directly; the backend's CORS
// gate trusts the Aniraku origins.
//
// In development the Vite proxy keeps every call same-origin so localhost's
// Origin is rewritten by the dev server.
//
//   - VITE_BACKEND_HOST_B64: base64-encoded backend host.
//   - VITE_PLAYBACK_HOST_B64: base64-encoded playback host (used as the API
//     fallback so existing deployments do not need a second variable).
const b64 = (value: string): string => atob(value);
const developmentApiBase =
  typeof window !== 'undefined' ? window.location.origin : '';

const backendHostB64 =
  (import.meta.env.VITE_BACKEND_HOST_B64 as string | undefined) ||
  (import.meta.env.VITE_PLAYBACK_HOST_B64 as string | undefined);

const configuredApiBase =
  (
    // In dev, always use the same-origin Vite proxy. The production host
    // override is for packaged builds only.
    import.meta.env.DEV
      ? ''
      : backendHostB64
        ? `https://${b64(backendHostB64)}`
        : ''
  ).replace(/\/+$/, '');

void developmentApiBase; // dev uses the vite server proxy (same-origin too)

const secureApiBase =
  typeof window !== 'undefined' && window.location.protocol === 'https:'
    ? configuredApiBase.replace(/^http:\/\//i, 'https://')
    : configuredApiBase;

/**
 * '' = same-origin fallback (development or a deployment without the base64
 * host env). Production templates use `${API_BASE}/api/v1/...`, which is an
 * absolute backend URL when the env is present.
 */
export const API_BASE = secureApiBase;

// PLAYBACK BASE — where k-links (`/api/v1/proxy?k=...`) and proxied media
// resolve. Production uses the same direct backend as API_BASE; with no
// override it is an identity function (same-origin).
const playbackHostB64 =
  (import.meta.env.VITE_PLAYBACK_HOST_B64 as string | undefined) ||
  (import.meta.env.VITE_BACKEND_HOST_B64 as string | undefined);
const configuredPlaybackBase = (
  playbackHostB64 ? `https://${b64(playbackHostB64)}` : ''
).replace(/\/+$/, '');

const securePlaybackBase =
  typeof window !== 'undefined' && window.location.protocol === 'https:'
    ? configuredPlaybackBase.replace(/^http:\/\//i, 'https://')
    : configuredPlaybackBase;

export const PLAYBACK_BASE = securePlaybackBase;

/**
 * Prefix a relative API/playback URL with the playback base. Absolute URLs
 * pass through untouched; with no override configured this is an identity
 * function (same-origin playback, exactly as before).
 */
export function playbackUrl(url: string): string {
  // If a playback host is explicitly configured, use it. Otherwise fall back
  // to the API host when one is configured: metadata and playback must not
  // split between a working backend and a dead same-origin proxy.
  const base = PLAYBACK_BASE || API_BASE;
  if (!url || !base) return url;
  if (url.startsWith(`${API_BASE}/api/v1/`) && base !== API_BASE) {
    return base + url.slice(API_BASE.length);
  }
  if (url.startsWith('/api/v1/') || url.startsWith('/ani/v1/')) {
    return base + url;
  }
  return url;
}
