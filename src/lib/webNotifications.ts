// Web episode alerts — OS notifications for new-episode rows while an
// Aniraku tab is open (hidden or visible), using the browser Notification
// API. True background push stays an Expo-app feature: the push pipeline is
// Expo-token based, which browsers cannot receive, so the website instead
// leans on its shared notifications poll (30s visible / 2 min hidden).
//
// Contract:
//   - Permission is ONLY requested from a user gesture (the bell drawer's
//     "Enable episode alerts" button) — never on page load.
//   - Alerts fire only for rows the session has not already shown, only
//     while the tab is hidden (the in-app badge covers the visible case),
//     and only for fresh rows (≤ 6h old) so a first sync never replays the
//     whole catalog.
//   - Click focuses the tab and opens the episode's watch page.

export type EpisodeAlertPermission =
  | 'granted'
  | 'denied'
  | 'default'
  | 'unsupported';

const NOTIFICATION_ICON = '/icons/icon-192.png';
/** Rows older than this never raise an OS alert (first-sync protection). */
const ALERT_MAX_AGE_MS = 6 * 60 * 60 * 1000;

/** Session-wide dedupe — a row alerts at most once per page load. */
const alertedIds = new Set<string>();

export function episodeAlertPermission(): EpisodeAlertPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission as EpisodeAlertPermission;
}

/** Must be called from a user gesture. Resolves to the new permission. */
export async function requestEpisodeAlertPermission(): Promise<EpisodeAlertPermission> {
  if (episodeAlertPermission() === 'unsupported') return 'unsupported';
  try {
    const result = await Notification.requestPermission();
    return result as EpisodeAlertPermission;
  } catch {
    return episodeAlertPermission();
  }
}

/** "Episode 7 of …" — the backend embeds the number in the message text. */
export function episodeNumberFromMessage(message: string): number | null {
  const match = /(?:episode|ep)\s*#?\s*(\d{1,4})/i.exec(String(message ?? ''));
  const parsed = match ? Number(match[1]) : NaN;
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

interface EpisodeAlertInput {
  id: string;
  message: string;
  animeId: number | null;
  createdAt: string | null;
}

/**
 * Raise an OS notification for one new-episode row. Fire-and-forget:
 * notifications are a nicety — every failure path stays silent.
 */
export function showEpisodeAlert(item: EpisodeAlertInput): void {
  if (episodeAlertPermission() !== 'granted') return;
  if (document.visibilityState === 'visible') return; // badge covers this
  if (!item?.id || alertedIds.has(item.id)) return;
  const age = item.createdAt ? Date.now() - Date.parse(item.createdAt) : 0;
  if (!Number.isFinite(age) || age < 0 || age > ALERT_MAX_AGE_MS) {
    alertedIds.add(item.id); // too old to alert — remember so we don't re-check
    return;
  }

  alertedIds.add(item.id);
  const title = 'New episode on Aniraku';
  const body = String(item.message ?? '').trim() || 'A new episode just dropped.';
  const episode = episodeNumberFromMessage(item.message);
  const watchPath =
    item.animeId != null
      ? `/watch/${item.animeId}${episode ? `?ep=${episode}` : ''}`
      : '/';

  try {
    const notification = new Notification(title, {
      body,
      tag: item.id, // one notification per row, replaces on re-alert
      icon: NOTIFICATION_ICON,
      badge: NOTIFICATION_ICON,
    });
    notification.addEventListener('click', () => {
      try {
        window.focus();
      } catch {
        // some browsers forbid programmatic focus — navigation still works
      }
      window.location.assign(watchPath);
      notification.close();
    });
  } catch {
    // Safari/permission quirks — the in-app drawer still shows the row
  }
}
