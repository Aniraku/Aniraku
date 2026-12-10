// "Download my data" — one JSON file with everything Aniraku holds for the
// signed-in account, mirroring the Android app's exportAccountData() contract
// (lib/account.ts): identity, bookmarks, watch history, and device
// preferences. Session tokens are deliberately excluded — an export must
// never leak credentials.
//
// Episode ratings are per-anime server reads (no account-wide endpoint), so
// they are not included here; the app's export has the same boundary.

import { supabase } from './supabase';
import {
  fetchServerHistoryRows,
  readLocalBookmarks,
  type BookmarkEntry,
} from './sync';
import { readLocalHistoryRows, type HistoryRow } from './watchHistory';

export interface AccountExportPayload {
  app: 'Aniraku';
  exportedAt: string;
  account: {
    id: string;
    email: string | null;
    createdAt: string | null;
    lastSignInAt: string | null;
    emailConfirmedAt: string | null;
  } | null;
  bookmarks: {
    server: BookmarkEntry[];
    local: BookmarkEntry[];
  };
  watchHistory: {
    server: HistoryRow[];
    local: HistoryRow[];
  };
  /** Every `aniraku*` localStorage entry — device preferences and caches. */
  preferences: Record<string, unknown>;
  notes: string[];
}

/** Device preference keys (`aniraku*`) — read-only, best effort. */
function collectPreferences(): Record<string, unknown> {
  const preferences: Record<string, unknown> = {};
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.toLowerCase().startsWith('aniraku')) continue;
      const raw = localStorage.getItem(key);
      if (raw == null) continue;
      try {
        preferences[key] = JSON.parse(raw);
      } catch {
        preferences[key] = raw;
      }
    }
  } catch {
    // privacy mode — preferences stay partial
  }
  return preferences;
}

export async function buildAccountExport(): Promise<AccountExportPayload> {
  const { data: auth } = await supabase.auth.getUser();
  const user = auth?.user ?? null;

  // Server rows via the user's own RLS-scoped reads; guest → empty arrays.
  let serverBookmarks: BookmarkEntry[] = [];
  let serverHistory: HistoryRow[] = [];
  if (user) {
    try {
      const { data } = await supabase
        .from('bookmarks')
        .select(
          'id,anime_id,title,image,score,type,added_at,status,total_episodes',
        )
        .eq('user_id', user.id);
      serverBookmarks = ((Array.isArray(data) ? data : []) as unknown) as BookmarkEntry[];
    } catch {
      // offline — the local mirror still exports
    }
    try {
      serverHistory = await fetchServerHistoryRows(user.id);
    } catch {
      // offline — the local rows still export
    }
  }

  return {
    app: 'Aniraku',
    exportedAt: new Date().toISOString(),
    account: user
      ? {
          id: user.id,
          email: user.email ?? null,
          createdAt: user.created_at ?? null,
          lastSignInAt: user.last_sign_in_at ?? null,
          emailConfirmedAt: user.email_confirmed_at ?? null,
        }
      : null,
    bookmarks: {
      server: serverBookmarks,
      local: readLocalBookmarks(),
    },
    watchHistory: {
      server: serverHistory,
      local: readLocalHistoryRows(),
    },
    preferences: collectPreferences(),
    notes: [
      'Session tokens are excluded — this file never contains credentials.',
      'Episode ratings are not included (they are stored per-title on the server).',
    ],
  };
}

/** Serializes and hands the JSON to the browser as a dated download. */
export function downloadAccountExport(payload: AccountExportPayload): void {
  const date = new Date().toISOString().slice(0, 10);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `aniraku-data-${date}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoke on the next tick — Chrome cancels in-flight downloads otherwise.
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
