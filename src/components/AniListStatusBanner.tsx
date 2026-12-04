import { useEffect, useState } from 'react';

// AniList outage banner, driven by the `aniraku:anilist-status` window event
// dispatched by useApi.ts after each failed or successful AniList GraphQL
// fetch. Uses role/aria-live and the standard outage copy.
//
// Dismissal is session-level state; a success event re-arms the banner for
// the next outage. There is no "Try again" button: the banner clears on the
// next successful fetch.

// Mirrors useApi.ts's ANILIST_STATUS_EVENT (kept in sync by hand).
const ANILIST_STATUS_EVENT = 'aniraku:anilist-status';

type AniListStatusDetail = { unavailable?: boolean };

export function AniListStatusBanner() {
  const [unavailable, setUnavailable] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const onStatus = (event: Event) => {
      const detail = (event as CustomEvent<AniListStatusDetail>).detail;
      const down = Boolean(detail?.unavailable);
      setUnavailable(down);
      // Recovery re-arms the banner so a later outage shows again.
      if (!down) setDismissed(false);
    };
    window.addEventListener(ANILIST_STATUS_EVENT, onStatus);
    return () => window.removeEventListener(ANILIST_STATUS_EVENT, onStatus);
  }, []);

  if (!unavailable || dismissed) return null;

  return (
    <div
      role='status'
      aria-live='polite'
      className='anilistOutageNotice'
    >
      <span>
        <strong>AniList is temporarily unavailable.</strong> Discovery, search,
        and some metadata will recover automatically when the upstream service
        responds.
      </span>
      <button
        type='button'
        onClick={() => setDismissed(true)}
        aria-label='Dismiss AniList outage notice'
        className='anilistOutageDismiss'
      >
        Dismiss
      </button>
    </div>
  );
}

export default AniListStatusBanner;
