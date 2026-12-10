import { supabase } from './supabase';
import { fetchAnimeEpisodes, anilistQuery } from '../hooks/useApi';
import { API_BASE } from './apiBase';
import { showEpisodeAlert } from './webNotifications';
import {
  type HistoryRow,
  healUnifiedHistory,
  historyRowKey,
  historyRowEquals,
  readLocalHistoryRows,
  mergeHistoryRow,
  reconcileLocalHistory,
  publishWatchHistory,
  purgeUnplayedSelectionsLocal,
  removeEpisodeFromServer,
  LOCAL_HISTORY_KEYS,
} from './watchHistory';

// Data-sync layer: bookmarks, watch history, notifications, and
// MAL/AniList provider sync.
//
//  - Session bridge via `supabase.auth` only (no auth hook import); this
//    module keeps its own user state.
//  - bookmarks          → table `bookmarks`,    LS `aniraku:bookmarks`
//                         (+ legacy `aniraku-bookmarks` merged on login)
//  - watch_history      → throttled 10s diff-upsert engine + merge-on-login
//  - notifications      → backend API `${API_BASE}/api/v1/notifications`
//                         (Bearer fetch, 30s session poll, PUT
//                         `/notifications/{id}/read`; server `read` column
//                         is the authority — the LS key
//                         `aniraku:notifications-read` is retired and no
//                         longer read/written here), plus the new-episode
//                         insert loop with LS tracker
//  - provider sync      → MAL/AniList grant endpoints (`/api/v1/sync*`,
//                         `/api/v1/import|export/{provider}`) — unfiltered
//                         payloads (no NSFW or rating filter anywhere; the
//                         nsfw_enabled toggle only gates browse/display)
//
// Every network call is best-effort: the client may be a placeholder when
// VITE_SUPABASE_* is unset, so all paths swallow errors and local-first UX
// keeps working.

// Session bridge (supabase.auth.getSession / onAuthStateChange)

type SessionListener = (userId: string | null) => void;

let bridgeStarted = false;
let currentUserId: string | null = null;
const sessionListeners = new Set<SessionListener>();

function setUserId(next: string | null): void {
  if (currentUserId === next) return;
  currentUserId = next;
  if (!next) {
    // fresh login later must re-run the merges
    mergedBookmarksUsers.clear();
    mergedHistoryUsers.clear();
  }
  sessionListeners.forEach((listener) => {
    try {
      listener(next);
    } catch {
      // a broken listener must not break the bridge
    }
  });
}

function startBridge(): void {
  if (bridgeStarted) return;
  bridgeStarted = true;
  supabase.auth
    .getSession()
    .then(({ data }) => setUserId(data.session?.user?.id ?? null))
    .catch(() => {});
  try {
    supabase.auth.onAuthStateChange((_event, session) => {
      setUserId(session?.user?.id ?? null);
    });
  } catch {
    // client unavailable — bridge stays idle
  }
}

/** Current Supabase user id (also refreshed opportunistically). */
export async function getSessionUserId(): Promise<string | null> {
  startBridge();
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.user?.id ?? currentUserId;
  } catch {
    return currentUserId;
  }
}

/**
 * Subscribe to session changes; the listener fires immediately with the
 * last-known id. Safe to call from any component (auth-hook free).
 */
export function subscribeToSession(listener: SessionListener): () => void {
  startBridge();
  sessionListeners.add(listener);
  try {
    listener(currentUserId);
  } catch {
    // ignore listener errors
  }
  return () => {
    sessionListeners.delete(listener);
  };
}

// Bookmarks: local store plus server passthrough.

import {
  normalizeListStatus,
  deriveStatusAfterWatch,
  statusForNewBookmark,
  LIST_STATUSES,
  LIST_STATUS_LABELS,
  type ListStatus,
} from './listStatus';

export type { ListStatus } from './listStatus';

export const BOOKMARKS_KEY = 'aniraku:bookmarks';
export const ANIRAKU_BOOKMARKS_KEY = 'aniraku-bookmarks';

/** Window event broadcast on local bookmark writes. */
export const BOOKMARKS_EVENT = 'aniraku:bookmarks-changed';

export function publishBookmarks(detail?: { type?: string }): void {
  try {
    window.dispatchEvent(new CustomEvent(BOOKMARKS_EVENT, { detail }));
  } catch {
    // window unavailable (SSR/test) — nothing to notify
  }
}

/** Local (same-tab CustomEvent) + cross-tab `storage` subscription. */
export function subscribeToBookmarks(listener: () => void): () => void {
  const handleChange = () => listener();
  const handleStorage = (event: StorageEvent) => {
    if (
      event.key === null ||
      event.key === BOOKMARKS_KEY ||
      event.key === ANIRAKU_BOOKMARKS_KEY
    ) {
      listener();
    }
  };
  window.addEventListener(BOOKMARKS_EVENT, handleChange);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener(BOOKMARKS_EVENT, handleChange);
    window.removeEventListener('storage', handleStorage);
  };
}

export interface BookmarkEntry {
  id: number;
  title: string;
  image: string;
  added_at?: number;
  /**
   * List status (hidden bookmark mechanism). Null when the row predates
   * the status column / import-saved statuses — call sites fall back to
   * the legacy watching/completed derivation.
   */
  status?: ListStatus | null;
  /** Known episode total, when seen (drives auto-COMPLETED). */
  total_episodes?: number | null;
}

function readArray<T>(key: string): T[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeBookmarksLocal(list: BookmarkEntry[]): void {
  try {
    localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(list));
  } catch {
    // storage unavailable
  }
  publishBookmarks();
}

const toBookmark = (raw: unknown): BookmarkEntry | null => {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const id = Number(item.id ?? item.anime_id);
  if (!Number.isFinite(id) || id <= 0) return null;
  const total =
    item.total_episodes ?? item.totalEpisodes ?? item.episodes ?? null;
  return {
    id,
    title: String(item.title ?? ''),
    image: String(item.image ?? ''),
    added_at:
      typeof item.added_at === 'number' ? item.added_at : undefined,
    status: normalizeListStatus(item.status),
    total_episodes:
      total === null || total === undefined || Number.isNaN(Number(total))
        ? null
        : Math.max(0, Math.floor(Number(total))),
  };
};

/** Union of `aniraku:bookmarks` and legacy `aniraku-bookmarks` (aniraku: key takes precedence). */
export function readLocalBookmarks(): BookmarkEntry[] {
  const byId = new Map<number, BookmarkEntry>();
  for (const raw of readArray<unknown>(ANIRAKU_BOOKMARKS_KEY)) {
    const entry = toBookmark(raw);
    if (entry) byId.set(entry.id, entry);
  }
  for (const raw of readArray<unknown>(BOOKMARKS_KEY)) {
    const entry = toBookmark(raw);
    if (entry) byId.set(entry.id, entry);
  }
  return [...byId.values()];
}

export function writeLocalBookmarks(list: BookmarkEntry[]): void {
  writeBookmarksLocal(list);
}

/** Server rows for `bookmarks` (RLS-scoped by user_id). */
export async function fetchServerBookmarks(
  userId: string,
): Promise<BookmarkEntry[]> {
  // `status` / `total_episodes` columns postdate older projects: select
  // them optimistically and retry without them when the schema lacks them.
  const withStatus = 'anime_id,title,image,added_at,status,total_episodes';
  const legacy = 'anime_id,title,image,added_at';
  try {
    const attempt = async (columns: string) =>
      supabase.from('bookmarks').select(columns).eq('user_id', userId).limit(2000);
    let { data, error } = await attempt(withStatus);
    if (error && isMissingColumnError(error)) {
      ({ data, error } = await attempt(legacy));
    }
    if (error || !data) return [];
    const rows = data as unknown as Array<Record<string, unknown>>;
    return rows
      .map((row) => toBookmark({ ...row, id: row['anime_id'] }))
      .filter((row): row is BookmarkEntry => row !== null);
  } catch {
    return [];
  }
}

/** PostgREST "column does not exist" shape (schema predates a column). */
function isMissingColumnError(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;
  if (code === '42703') return true;
  const message = String((error as { message?: unknown })?.message ?? '');
  return /column .* does not exist/i.test(message);
}

const mergedBookmarksUsers = new Set<string>();

/**
 * Merge-on-login: read cloud, upsert the local-only rows (from
 * `aniraku:bookmarks` and `aniraku-bookmarks`), then store the union
 * locally. Runs once per user per session.
 */
export async function mergeBookmarksOnLogin(
  userId: string,
): Promise<BookmarkEntry[]> {
  const cloud = await fetchServerBookmarks(userId);
  const local = readLocalBookmarks();
  const cloudIds = new Set(cloud.map((entry) => entry.id));
  const localOnly = local.filter((entry) => !cloudIds.has(entry.id));

  if (localOnly.length) {
    try {
      await supabase.from('bookmarks').upsert(
        localOnly.map((entry) => ({
          user_id: userId,
          anime_id: entry.id,
          title: entry.title || '',
          image: entry.image || '',
          added_at: entry.added_at ?? Date.now(),
          // New local rows land as PLANNING unless a status is known;
          // the column may not exist yet — a missing-column failure must
          // not break the merge (union still lands locally below).
          status: entry.status ?? statusForNewBookmark(),
          total_episodes: entry.total_episodes ?? null,
        })),
        { onConflict: 'user_id,anime_id' },
      );
    } catch {
      // cloud unreachable — union still lands locally below
    }
  }

  const union = [...cloud, ...localOnly];
  writeLocalBookmarks(union);
  mergedBookmarksUsers.add(userId);
  return union;
}

/** Idempotent wrapper (first call per session does the merge). */
export async function ensureBookmarksMerged(
  userId: string,
): Promise<BookmarkEntry[]> {
  if (mergedBookmarksUsers.has(userId)) return readLocalBookmarks();
  return mergeBookmarksOnLogin(userId);
}

/**
 * Adopt the server bookmark truth into the local mirror — statuses,
 * totals and titles as import just wrote them — so later watch
 * derivations and exports build on import state instead of clobbering
 * it with stale pre-import values. Local-only rows (never uploaded,
 * e.g. toggled offline) are preserved and pushed up. Always publishes,
 * so the bookmark UI refreshes. No-op for guests (LS is the truth).
 */
export async function refreshLocalBookmarks(
  userId?: string | null,
): Promise<BookmarkEntry[]> {
  const uid = userId ?? (await getSessionUserId().catch(() => null));
  if (!uid) {
    publishBookmarks({ type: 'refresh' });
    return readLocalBookmarks();
  }
  try {
    const cloud = await fetchServerBookmarks(uid);
    const cloudIds = new Set(cloud.map((entry) => entry.id));
    const local = readLocalBookmarks();
    const localOnly = local.filter((entry) => !cloudIds.has(entry.id));
    if (localOnly.length) {
      await Promise.allSettled(
        localOnly.map((entry) => upsertBookmarkRow(uid, entry)),
      );
    }
    const union = [...cloud, ...localOnly];
    writeLocalBookmarks(union);
    mergedBookmarksUsers.add(uid);
    return union;
  } catch {
    publishBookmarks({ type: 'refresh' });
    return readLocalBookmarks();
  }
}

/** Authed add — LS optimistic write happens in the hook; this is the passthrough. */
export async function upsertBookmarkRow(
  userId: string,
  entry: BookmarkEntry,
): Promise<void> {
  const payload: Record<string, unknown> = {
    user_id: userId,
    anime_id: entry.id,
    title: entry.title || '',
    image: entry.image || '',
    added_at: entry.added_at ?? Date.now(),
  };
  // Status columns postdate older projects: try with them, fall back to
  // the legacy shape when the schema lacks them.
  const withStatus = {
    ...payload,
    status: entry.status ?? statusForNewBookmark(),
    total_episodes: entry.total_episodes ?? null,
  };
  try {
    const first = await supabase
      .from('bookmarks')
      .upsert(withStatus, { onConflict: 'user_id,anime_id' });
    if (first.error && isMissingColumnError(first.error)) {
      await supabase
        .from('bookmarks')
        .upsert(payload, { onConflict: 'user_id,anime_id' });
    }
  } catch {
    // keep the local mirror usable when the cloud request is unavailable
  }
}

/**
 * Persist a list-status transition (watch-event auto-advance or explicit
 * user action). Updates the local union optimistically, then the server
 * row (title/image/total preserved). No-op for guests (LS is the truth).
 */
export async function setBookmarkStatus(
  userId: string | null,
  animeId: number,
  status: ListStatus,
  totalEpisodes?: number | null,
): Promise<void> {
  if (!Number.isFinite(animeId) || animeId <= 0) return;
  const local = readLocalBookmarks();
  const existing = local.find((entry) => entry.id === animeId);
  if (!existing) return; // only bookmarked titles carry a status
  if (existing.status === status) return;
  const next = local.map((entry) =>
    entry.id === animeId
      ? {
          ...entry,
          status,
          total_episodes:
            totalEpisodes ?? entry.total_episodes ?? null,
        }
      : entry,
  );
  writeLocalBookmarks(next);
  if (!userId) return;
  try {
    await upsertBookmarkRow(userId, next.find((entry) => entry.id === animeId)!);
  } catch {
    // local status already applied; cloud sync retries on next merge
  }
}

export async function deleteBookmarkRow(
  userId: string,
  animeId: number,
): Promise<void> {
  try {
    await supabase
      .from('bookmarks')
      .delete()
      .eq('user_id', userId)
      .eq('anime_id', animeId);
  } catch {
    // ditto
  }
}

const bookmarkHealRanFor = new Set<string>();

/**
 * Repair false-COMPLETED bookmarks (once per session scope).
 *
 * Root cause fixed alongside this: watch events used to derive the series
 * total from the LOADED episode-list length, so 6 aired of 12 derived
 * COMPLETED at 6 watched and persisted `total_episodes: 6` — which export
 * then pushed to every provider as a completed series. This pass
 * re-verifies every COMPLETED row against the authoritative AniList total
 * (bulked ≤50 ids/request via `anilistBatchDetail`) and local watch
 * evidence, demoting only the corrupt signature:
 *   local watched > 0 AND watched < authoritative AND stored ≤ watched.
 * Provider-imported COMPLETED rows (no/low local watches, sane stored
 * total) are never touched. Stored totals below the authoritative value
 * are repaired monotonically. Best-effort; guests heal LS-only.
 */
export async function healBookmarkStatuses(
  force = false,
): Promise<{ checked: number; fixed: number }> {
  const summary = { checked: 0, fixed: 0 };
  let uid: string | null;
  try {
    uid = await getSessionUserId();
  } catch {
    uid = null;
  }
  const scope = uid ?? 'guest';
  if (!force && bookmarkHealRanFor.has(scope)) return summary;
  bookmarkHealRanFor.add(scope);

  try {
    const bookmarks = readLocalBookmarks();
    const candidates = bookmarks.filter((b) => b.status === 'COMPLETED');
    if (!candidates.length) return summary;
    summary.checked = candidates.length;

    let watched: Record<string, Array<{ number?: unknown }>> = {};
    try {
      watched =
        JSON.parse(
          localStorage.getItem(LOCAL_HISTORY_KEYS.WATCHED_EPISODES) || '{}',
        ) || {};
    } catch {
      watched = {};
    }

    const changed: BookmarkEntry[] = [];
    for (let i = 0; i < candidates.length; i += 50) {
      const chunk = candidates.slice(i, i + 50);
      if (i > 0) await sleepMs(2500); // gentle on the official API (main)
      let detail: Record<string, { episodes: number | null } | null> = {};
      try {
        detail = await anilistBatchDetail(chunk.map((b) => b.id));
      } catch {
        continue;
      }
      for (const entry of chunk) {
        const media = detail[entry.id];
        const authoritative =
          media && Number.isFinite(Number(media.episodes))
            ? Math.floor(Number(media.episodes))
            : 0;
        if (!(authoritative > 0)) continue; // unknown total — unverifiable
        const list = Array.isArray(watched[String(entry.id)])
          ? watched[String(entry.id)]
          : [];
        const seen = new Set<number>();
        for (const ep of list) {
          const n = Math.floor(Number((ep as { number?: unknown })?.number));
          if (Number.isFinite(n) && n > 0) seen.add(n);
        }
        const watchedCount = seen.size;
        const stored = Math.max(
          0,
          Math.floor(Number(entry.total_episodes ?? 0)) || 0,
        );
        let dirty = false;
        if (authoritative > stored) {
          entry.total_episodes = authoritative;
          dirty = true;
        }
        // Corrupt signature: locally watched some but fewer than the real
        // total, while the stored total was at/below what was watched
        // (i.e. derived from a truncated list) → back to Watching.
        if (
          watchedCount > 0 &&
          watchedCount < authoritative &&
          stored <= watchedCount
        ) {
          entry.status = deriveStatusAfterWatch({
            previous: null,
            watchedCount,
            total: authoritative,
          });
          dirty = true;
        }
        if (dirty) {
          changed.push({ ...entry });
          summary.fixed += 1;
        }
      }
    }

    if (changed.length) {
      writeLocalBookmarks(bookmarks);
      if (uid) {
        for (const entry of changed) {
          try {
            await upsertBookmarkRow(uid, entry);
          } catch {
            // local repair already applied; cloud retries on next merge
          }
        }
      }
    }
  } catch {
    // best-effort — bookmarks stay as they were
  }
  return summary;
}

// Watch history — server transport + merge-on-login + throttled upserts

const HISTORY_SYNC_INTERVAL_MS = 10000; // Aniraku's save cadence (10 ticks/s)
const UPsert_CHUNK = 100;

const mergedHistoryUsers = new Set<string>();
let historySyncTimer: ReturnType<typeof setInterval> | null = null;
let historySyncUser: string | null = null;
// Last synced row per key — compared with tolerant `historyRowEquals`
// (duration ±2s) so reconstructed durations don't cause an upload loop.
const syncedRows = new Map<string, HistoryRow>();

/** Debug fingerprint (progress|duration|timestamp|title|image). */
export const rowFingerprint = (row: HistoryRow): string =>
  `${row.progress}|${row.duration}|${row.timestamp}|${row.anime_title}|${row.anime_image}`;

/** Full server history for the user (single page — table is per-account). */
export async function fetchServerHistoryRows(
  userId: string,
): Promise<HistoryRow[]> {
  try {
    const { data, error } = await supabase
      .from('watch_history')
      .select(
        'anime_id,anime_title,anime_image,episode_number,progress,duration,timestamp',
      )
      .eq('user_id', userId)
      // Newest first, so the 1000-row cap truncates the OLDEST rows —
      // without an ORDER BY, Postgres truncates in arbitrary physical order
      // and a heavy user's most recent episodes could silently vanish.
      .order('timestamp', { ascending: false })
      .limit(1000);
    if (error || !Array.isArray(data)) return [];
    return data
      .map((row) => ({
        anime_id: Number(row.anime_id),
        anime_title: String(row.anime_title ?? ''),
        anime_image: String(row.anime_image ?? ''),
        episode_number: Number(row.episode_number),
        progress: Number(row.progress ?? 0) || 0,
        duration: Number(row.duration ?? 0) || 0,
        timestamp: Number(row.timestamp ?? 0) || 0,
      }))
      .filter(
        (row) =>
          Number.isFinite(row.anime_id) &&
          row.anime_id > 0 &&
          Number.isFinite(row.episode_number) &&
          row.episode_number > 0,
      );
  } catch {
    return [];
  }
}

/** Chunked upsert, `onConflict: user_id,anime_id,episode_number`. */
export async function upsertHistoryRows(
  userId: string,
  rows: HistoryRow[],
): Promise<void> {
  for (let i = 0; i < rows.length; i += UPsert_CHUNK) {
    const chunk = rows.slice(i, i + UPsert_CHUNK);
    try {
      await supabase.from('watch_history').upsert(
        chunk.map((row) => ({
          user_id: userId,
          anime_id: row.anime_id,
          anime_title: row.anime_title,
          anime_image: row.anime_image,
          episode_number: row.episode_number,
          progress: row.progress,
          duration: row.duration,
          timestamp: row.timestamp,
        })),
        { onConflict: 'user_id,anime_id,episode_number' },
      );
    } catch {
      // offline / unconfigured — retried by the next engine tick
    }
  }
}

/**
 * MERGE-ON-LOGIN (history):
 *  1. local = readLocalHistoryRows()  (`aniraku:watching`-native + `aniraku-watch-history`)
 *  2. server = fetchServerHistoryRows(userId)
 *  3. union by `anime_id:episode_number` → max(progress), tie → newest timestamp
 *  4. upload every row the server lacks or loses (local winner only)
 *  5. reconcile local from the union (resume prefers max(server, local))
 * Runs once per user per session.
 */
export async function mergeHistoryOnLogin(userId: string): Promise<void> {
  // Heal first: suffixed-only watches must join the union before the
  // server diff, or they'd upload as local-only rows AND stay invisible.
  healUnifiedHistory();
  const localRows = readLocalHistoryRows();
  const serverRows = await fetchServerHistoryRows(userId);

  const serverByKey = new Map(serverRows.map((row) => [historyRowKey(row), row]));
  const merged = new Map<string, HistoryRow>();
  const union = (row: HistoryRow) => {
    const key = historyRowKey(row);
    const existing = merged.get(key);
    merged.set(key, existing ? mergeHistoryRow(existing, row) : row);
  };
  for (const row of localRows) union(row);
  for (const row of serverRows) union(row);

  const toUpload = [...merged.values()].filter((row) => {
    const server = serverByKey.get(historyRowKey(row));
    return !server || !historyRowEquals(server, row);
  });
  if (toUpload.length) await upsertHistoryRows(userId, toUpload);

  reconcileLocalHistory([...merged.values()]);
  for (const row of merged.values()) {
    syncedRows.set(historyRowKey(row), { ...row });
  }
  mergedHistoryUsers.add(userId);
  publishWatchHistory({ type: 'sync', keys: [...merged.keys()] });

  // Purge "selected but never played" leftovers (older builds recorded on
  // select/navigation): drop their local entries AND their 0-progress
  // server rows so bulk export counts only genuinely played episodes.
  // Runs after reconcile so server-only 0-rows (synthesized locally above)
  // are caught too.
  try {
    const purged = purgeUnplayedSelectionsLocal();
    if (purged.length) {
      for (const p of purged) forgetSyncedEpisode(p.animeId, p.episode);
      await Promise.allSettled(
        purged.map((p) => removeEpisodeFromServer(userId, p.animeId, p.episode)),
      );
    }
  } catch {
    // best-effort — merge already landed
  }
}

/** Diff-flush the local rows against the last synced snapshot (throttled).
 * Uses tolerant `historyRowEquals` (duration ±2s, empty-title guard in merge)
 * so rounding-error reconstructions and visit-only changes don't loop. */
async function flushHistorySync(userId: string): Promise<void> {
  const rows = readLocalHistoryRows();
  // Skip empty-title locals when the server already has a titled row —
  // prevents `anime_title: ''` clobber on first login merge.
  const changed = rows.filter((row) => {
    const key = historyRowKey(row);
    const prev = syncedRows.get(key);
    if (!prev) return true;
    if (!row.anime_title && prev.anime_title) return false;
    return !historyRowEquals(prev, row);
  });
  if (!changed.length) return;
  await upsertHistoryRows(userId, changed);
  for (const row of changed) {
    syncedRows.set(historyRowKey(row), { ...row });
  }
  publishWatchHistory({ type: 'upsert', keys: changed.map(historyRowKey) });
}

/**
 * DELTA 2(c) — same-tab progress publish: push the rows the server is
 * missing/stale RIGHT NOW instead of waiting for the 10s engine tick.
 * Thin wrapper over the private `flushHistorySync` (diff-upsert against the
 * synced fingerprint — semantics unchanged, idempotent, unfiltered). No-op
 * for guests (uid resolves null); safe to call at any time from Watch/Player
 * save paths.
 */
export async function publishHistoryNow(
  userId?: string | null,
): Promise<void> {
  const uid = userId ?? (await getSessionUserId());
  if (!uid) return;
  await flushHistorySync(uid);
}

/** Drop an anime's synced snapshot after a local/server removal, so the
 *  throttled engine cannot re-upload rows the user just deleted. */
export function forgetSyncedAnime(animeId: string | number): void {
  const prefix = `${String(animeId)}:`;
  for (const key of [...syncedRows.keys()]) {
    if (key.startsWith(prefix)) syncedRows.delete(key);
  }
}

/** Drop a single episode's synced snapshot (per-episode removal path). */
export function forgetSyncedEpisode(
  animeId: string | number,
  episodeNumber: number,
): void {
  syncedRows.delete(`${String(animeId)}:${Math.floor(Number(episodeNumber))}`);
}

function stopHistorySync(): void {
  if (historySyncTimer !== null) {
    clearInterval(historySyncTimer);
    historySyncTimer = null;
  }
  historySyncUser = null;
  syncedRows.clear();
}

/**
 * Start (or keep) the throttled `watch_history` upsert engine for a user.
 * Idempotent — safe to call from every hook instance.
 */
export function ensureDataSync(userId: string | null): void {
  if (!userId) {
    stopHistorySync();
    return;
  }
  void ensureBookmarksMerged(userId);
  if (!mergedHistoryUsers.has(userId)) void mergeHistoryOnLogin(userId);
  if (historySyncUser === userId && historySyncTimer !== null) return;
  stopHistorySync();
  historySyncUser = userId;
  historySyncTimer = setInterval(() => {
    if (!historySyncUser) return;
    // Hidden tabs skip the read-diff-merge pass entirely — the dirty rows
    // stay queued locally and flush on the first visible tick.
    if (document.hidden) return;
    void flushHistorySync(historySyncUser);
  }, HISTORY_SYNC_INTERVAL_MS);
}

// Module-level bridge: importing this file arms the session bridge + engine
// for guests → the timer only starts once a session user exists.
startBridge();

// Backend Bearer helper — every `/api/v1/*` call authenticates with the

async function authHeaders(
  extra: Record<string, string> = {},
): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    return {
      ...extra,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  } catch {
    return { ...extra };
  }
}

// Notifications — Aniraku's EXACT mechanism
//   GET  ${API_BASE}/api/v1/notifications          (Bearer, poll every 30s)
//   PUT  ${API_BASE}/api/v1/notifications/{id}/read (Bearer, on click)
// Payload = array; server `read` column is the authority. Module-level store
// + session-driven shared poller; `useNotifications()` (Notifications.tsx)
// subscribes here. The LS key `aniraku:notifications-read` is retired as
// authority (no reads/writes below) — `readNotificationReadIds()` now derives
// from the server rows so the Navbar badge shim stays correct.

export const NOTIFICATIONS_READ_KEY = 'aniraku:notifications-read'; // legacy key — AuthProvider still clears it on sign-out; no longer read/written
export const EPISODE_TRACK_KEY = 'aniraku:episode-track';

export interface NotificationItem {
  id: string;
  type: string;
  message: string;
  animeId: number | null;
  createdAt: string | null;
  /** Server `read` column (authority). */
  read: boolean;
}

let notificationItems: NotificationItem[] = [];
const notificationListeners = new Set<(items: NotificationItem[]) => void>();

function setNotificationItems(next: NotificationItem[]): void {
  notificationItems = next;
  notificationListeners.forEach((listener) => {
    try {
      listener(next);
    } catch {
      // a broken listener must not break the store
    }
  });
}

/** Snapshot of the current server-backed rows. */
export function getNotifications(): NotificationItem[] {
  return notificationItems;
}

/** Subscribe to the store; fires immediately with the current rows. */
export function subscribeNotifications(
  listener: (items: NotificationItem[]) => void,
): () => void {
  notificationListeners.add(listener);
  try {
    listener(notificationItems);
  } catch {
    // ignore listener errors
  }
  return () => {
    notificationListeners.delete(listener);
  };
}

/** Map one API row (`id, read, message, created_at, anime_id, type?`). */
const mapApiNotification = (row: unknown): NotificationItem | null => {
  if (!row || typeof row !== 'object') return null;
  const raw = row as Record<string, unknown>;
  if (raw.id === undefined || raw.id === null) return null;
  return {
    id: String(raw.id),
    type: String(raw.type ?? 'new_episode'),
    message: String(raw.message ?? ''),
    animeId:
      raw.anime_id === null || raw.anime_id === undefined
        ? null
        : Number(raw.anime_id),
    createdAt:
      raw.created_at === undefined || raw.created_at === null
        ? null
        : String(raw.created_at),
    read: raw.read === true || raw.read === 'true' || raw.read === 1,
  };
};


/**
 * FETCH: own Supabase rows always refresh; backend rows come from the
 * `/api/v1/notifications` GET and fall back to the last-known payload when
 * that fetch fails — a backend outage must not also freeze episode alerts
 * and export receipts, which live outside the backend entirely.
 * Returns the rows the store now holds.
 *
 * Export-compat shims (the Navbar badge depends on these names):
 * the legacy `(userId, limit)` parameters are accepted but ignored — the
 * endpoint is session-scoped (Bearer), so callers stay source-compatible.
 */
let lastKnownBackendRows: NotificationItem[] = [];

export async function fetchNotifications(
  _userId?: string,
  _limit?: number,
): Promise<NotificationItem[]> {
  try {
    const headers = await authHeaders();
    if (!headers.Authorization) return notificationItems; // guest — bridge clears the store

    // Own Supabase rows first (episode alerts, export receipts — user-
    // actionable): refreshed unconditionally, independent of backend health.
    const ownRows = await fetchOwnSupabaseNotifications();

    let backendRows = lastKnownBackendRows;
    try {
      const res = await fetch(`${API_BASE}/api/v1/notifications`, { headers });
      if (!res.ok) throw new Error(`backend ${res.status}`);
      const payload: unknown = await res.json();
      backendRows = (Array.isArray(payload) ? payload : [])
        .map(mapApiNotification)
        .filter((row): row is NotificationItem => row !== null);
      lastKnownBackendRows = backendRows;
    } catch {
      // backend unreachable / bad payload — keep its last-known rows
    }

    // Then backend rows; id spaces are disjoint, deduped anyway.
    const rows = [...ownRows, ...backendRows];
    const seen = new Set<string>();
    const merged = rows.filter((row) => {
      if (seen.has(row.id)) return false;
      seen.add(row.id);
      return true;
    });

    // New-episode OS alerts: rows this session has never shown, arriving
    // AFTER the baseline fetch (a first sync only records — see
    // alertBaselineDone). The alert layer re-gates on permission, visibility
    // and row age (lib/webNotifications.ts).
    const previousIds = new Set(notificationItems.map((item) => item.id));
    if (alertBaselineDone) {
      for (const row of merged) {
        if (row.type === 'new_episode' && !row.read && !previousIds.has(row.id)) {
          showEpisodeAlert(row);
        }
      }
    }
    alertBaselineDone = true;

    setNotificationItems(merged);
    return merged;
  } catch {
    // offline / unconfigured — keep last-known rows
    return notificationItems;
  }
}

/**
 * Own Supabase `notifications` rows. Same shape the backend serves
 * (`id, type, message, anime_id, read, created_at`), so mapApiNotification
 * parses them unchanged. RLS scopes to the signed-in user automatically.
 */
async function fetchOwnSupabaseNotifications(): Promise<NotificationItem[]> {
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const uid = sessionData.session?.user.id;
    if (!uid) return [];
    const { data, error } = await supabase
      .from('notifications')
      .select('id,type,message,anime_id,read,created_at')
      .eq('user_id', uid)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error || !Array.isArray(data)) return [];
    return data
      .map(mapApiNotification)
      .filter((row): row is NotificationItem => row !== null);
  } catch {
    return [];
  }
}

/** Manual refresh for `useNotifications().refresh` / the drawer reload. */
export async function refreshNotifications(): Promise<void> {
  await fetchNotifications();
}

/**
 * Read ids derived from the server `read` column (shim over the new layer —
 * the LS read-set is no longer consulted; authority = backend).
 */
export function readNotificationReadIds(): Set<string> {
  return new Set(
    notificationItems.filter((item) => item.read).map((item) => item.id),
  );
}

/** PUT /notifications/{id}/read with the session Bearer (Aniraku markRead). */
async function putNotificationRead(id: string): Promise<void> {
  try {
    const headers = await authHeaders();
    if (!headers.Authorization) return;
    await fetch(`${API_BASE}/api/v1/notifications/${id}/read`, {
      method: 'PUT',
      headers,
    });
  } catch {
    // offline — the next 30s poll reconciles the row with the server
  }
  // Supabase-owned rows (episode alerts, export receipts) live outside the
  // backend — flip them directly; backend-owned ids match nothing here.
  try {
    await supabase.from('notifications').update({ read: true }).eq('id', id);
  } catch {
    // RLS/offline — row stays unread until the next successful pass
  }
}

/**
 * Mark read: optimistic store flip, then the PUT — only for a row that is
 * currently unread (the drawer triggers it on clicking an unread row).
 * Keeps the legacy sync signature returning the updated read-id set.
 */
export function markNotificationRead(id: string): Set<string> {
  const target = notificationItems.find((item) => item.id === id);
  if (target && !target.read) {
    setNotificationItems(
      notificationItems.map((item) =>
        item.id === id ? { ...item, read: true } : item,
      ),
    );
    void putNotificationRead(id);
  }
  return readNotificationReadIds();
}

/** Mark several rows read (drawer "Mark all read" — one PUT per unread id). */
export function markAllNotificationsRead(ids: string[]): Set<string> {
  const wanted = new Set(ids);
  const unread = notificationItems.filter(
    (item) => wanted.has(item.id) && !item.read,
  );
  if (unread.length) {
    setNotificationItems(
      notificationItems.map((item) =>
        wanted.has(item.id) ? { ...item, read: true } : item,
      ),
    );
    for (const item of unread) void putNotificationRead(item.id);
  }
  return readNotificationReadIds();
}

const NOTIFICATION_POLL_MS = 30000;
/** Hidden-tab poll cadence: slow enough to be cheap, fast enough for alerts. */
const HIDDEN_POLL_MS = 120000;
let notificationPollTimer: ReturnType<typeof setInterval> | null = null;
let pollUserId: string | null = null;
let lastPollAt = 0;
/** First fetch per session only RECORDS rows — otherwise sign-in would
 *  replay the whole history as OS alerts. */
let alertBaselineDone = false;

function startNotificationPoll(userId: string): void {
  pollUserId = userId;
  notificationPollTimer = setInterval(() => {
    const now = Date.now();
    // Hidden tabs slow-poll every 2 minutes (instead of the visible 30s) —
    // they stop burning requests every tick but still catch new episodes in
    // time to raise OS notifications. The badge catches up instantly via the
    // visibilitychange fetch below.
    if (document.hidden && now - lastPollAt < HIDDEN_POLL_MS) return;
    lastPollAt = now;
    void fetchNotifications();
  }, NOTIFICATION_POLL_MS);
}

function stopNotificationPoll(): void {
  pollUserId = null;
  if (notificationPollTimer !== null) {
    clearInterval(notificationPollTimer);
    notificationPollTimer = null;
  }
}

// Session-driven poll: immediate fetch plus an interval while the user
// exists, cleared on cleanup / user change. The bridge fires on module load
// (via getSession), on sign-in/out and on
// user switch, so the interval always tracks the live session. A hidden
// tab that becomes visible fetches immediately instead of waiting for the
// next tick.
subscribeToSession((userId) => {
  stopNotificationPoll();
  if (!userId) {
    lastKnownBackendRows = [];
    alertBaselineDone = false;
    setNotificationItems([]); // sign-out / guest — drawer & badge reset
    return;
  }
  void fetchNotifications();
  startNotificationPoll(userId);
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && pollUserId) void fetchNotifications();
});

/** AniList metadata batch read via the shared `ANILIST_GRAPHQL` endpoint
 * (at most 50 ids per batch).
 * Preview points it at the mirror, main at the official API — either way
 * there is no client-side limiter here; provider write pacing lives in the
 * backend. */
async function anilistBatchDetail(
  ids: number[],
): Promise<
  Record<
    string,
    {
      status: string;
      episodes: number | null;
      nextAiringEpisode?: { episode?: number } | null;
    }
  >
> {
  const safeIds = ids
    .filter((id) => Number.isInteger(id) && id > 0)
    .slice(0, 50);
  if (!safeIds.length) return {};
  try {
    const data = await anilistQuery(
      `query ($ids: [Int], $page: Int, $perPage: Int) {
        Page(page: $page, perPage: $perPage) {
          media(id_in: $ids, type: ANIME) {
            id status episodes nextAiringEpisode { episode airingAt }
          }
        }
      }`,
      { ids: safeIds, page: 1, perPage: 50 },
      'low',
    );
    const result: Record<
      string,
      {
        status: string;
        episodes: number | null;
        nextAiringEpisode?: { episode?: number } | null;
      }
    > = {};
    for (const node of data?.Page?.media ?? []) {
      if (node?.id) result[node.id] = node;
    }
    return result;
  } catch {
    return {};
  }
}

let episodeCheckInFlight = false;

/**
 * NEW-EPISODE NOTIFICATION LOOP (logged-in only; mounted from the Home page
 * `pages/Home.tsx`):
 *  bookmarks (LS union, server rows override) → 6h-cooled tracker
 *  `aniraku:episode-track` → AniList batch (RELEASING only, last aired ep)
 *  → episode-availability check → dedupe lookup on
 *  (user_id, type='new_episode', anime_id, message) → insert
 *  `{user_id, type, message, anime_id}` (unique-violation 23505 ignored).
 */
export async function runNewEpisodeNotifications(
  userId: string,
): Promise<{ checked: number; inserted: number }> {
  if (episodeCheckInFlight) return { checked: 0, inserted: 0 };
  episodeCheckInFlight = true;
  const summary = { checked: 0, inserted: 0 };
  try {
    let bookmarks = readLocalBookmarks().map((entry) => ({
      id: entry.id,
      title: entry.title,
    }));
    try {
      const { data } = await supabase
        .from('bookmarks')
        .select('anime_id,title')
        .eq('user_id', userId);
      if (data?.length) {
        bookmarks = data.map((bookmark) => ({
          id: Number(bookmark.anime_id),
          title: String(bookmark.title ?? ''),
        }));
      }
    } catch {
      // server bookmarks are optional for this notification
    }
    if (!bookmarks.length) return summary;

    let lastKnown: Record<string, { e?: number; t?: number }> = {};
    try {
      lastKnown =
        JSON.parse(localStorage.getItem(EPISODE_TRACK_KEY) || '{}') || {};
    } catch {
      // stale storage is non-fatal
    }

    // NO cooldown gate: the AniList read is ONE batched request for up to
    // 50 ids — a 6h gate let fresh episodes sit unnoticed for hours. The
    // episode-number comparison below handles dedupe/ignore logic; the
    // Supabase unique-violation catch handles double inserts.
    const now = Date.now();
    const toCheck = bookmarks;
    summary.checked = toCheck.length;
    if (!toCheck.length) return summary;

    const batch = await anilistBatchDetail(toCheck.map((b) => b.id));
    for (const bookmark of toCheck) {
      const media = batch[bookmark.id];
      if (!media || media.status !== 'RELEASING') continue;
      const episode = media.nextAiringEpisode?.episode
        ? media.nextAiringEpisode.episode - 1
        : media.episodes || 0;
      if (episode <= (lastKnown[bookmark.id]?.e || 0)) continue;

      let episodes: { number?: unknown }[] = [];
      try {
        episodes = (await fetchAnimeEpisodes(String(bookmark.id))) as {
          number?: unknown;
        }[];
      } catch {
        continue;
      }
      const hasEpisode = Array.isArray(episodes)
        ? episodes.some(
            (item, index) => Number(item?.number ?? index + 1) === episode,
          )
        : false;
      if (!hasEpisode) continue;

      const message = `Episode ${episode} of ${bookmark.title} is now available`;
      let existing: { id?: unknown } | null = null;
      let lookupError: unknown = null;
      try {
        const result = await supabase
          .from('notifications')
          .select('id')
          .eq('user_id', userId)
          .eq('type', 'new_episode')
          .eq('anime_id', bookmark.id)
          .eq('message', message)
          .limit(1)
          .maybeSingle();
        existing = (result.data as { id?: unknown } | null) ?? null;
        lookupError = result.error ?? null;
      } catch (error) {
        lookupError = error;
      }
      if (lookupError || existing) continue;

      lastKnown[bookmark.id] = { e: episode, t: now };
      try {
        localStorage.setItem(EPISODE_TRACK_KEY, JSON.stringify(lastKnown));
      } catch {
        // storage unavailable
      }

      try {
        const { error: insertError } = await supabase
          .from('notifications')
          .insert({
            user_id: userId,
            type: 'new_episode',
            message,
            anime_id: bookmark.id,
          });
        if (!insertError) summary.inserted += 1;
        else if ((insertError as { code?: string }).code !== '23505') continue;
      } catch {
        continue;
      }
    }
  } finally {
    episodeCheckInFlight = false;
  }
  return summary;
}

// MAL / AniList watch-progress sync: provider status, OAuth connect/disconnect,
// import/export, and progress/score updates. Requests use authHeaders and
// API_BASE.
// Unfiltered: no NSFW or rating filter applies anywhere in this chain.

// Row type + token-health helpers live in providerTokenHealth.ts (pure, no
// API-layer imports) and are re-exported here for the UIs' existing imports.
import type { SyncProviderStatus } from './providerTokenHealth';
export {
  syncProviderStatus,
  tokenHealth,
  tokenIsExpired,
  TOKEN_EXPIRED_MESSAGE,
} from './providerTokenHealth';
export type {
  SyncProviderStatus,
  SyncProviderStatusView,
} from './providerTokenHealth';

/** Payload of GET /api/v1/sync — keyed by provider (`mal`, `anilist`). */
export type SyncStatus = Record<string, SyncProviderStatus>;

export async function getSyncStatus(): Promise<SyncStatus | null> {
  try {
    const res = await fetch(`${API_BASE}/api/v1/sync`, {
      cache: 'no-store',
      headers: await authHeaders(),
    });
    if (!res.ok) return null;
    return (await res.json()) as SyncStatus;
  } catch {
    return null;
  }
}

// Fetch the provider's authorize URL, then hand the browser off to it.
// A plain location redirect can't carry the auth header, so the URL must
// be requested first.
export async function syncAuthorize(provider: string): Promise<string | null> {
  try {
    const res = await fetch(`${API_BASE}/api/v1/sync/${provider}/authorize`, {
      headers: await authHeaders(),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { url?: string } | null;
    return data?.url || null;
  } catch {
    return null;
  }
}

export async function completeSyncCallback(
  _provider: string, // kept for Aniraku signature parity; backend resolves the provider from its OAuth state store
  code: string,
  state: string,
): Promise<Record<string, unknown>> {
  try {
    // Provider-agnostic callback: MAL / AniList redirect back with only
    // ?code=&state= (no provider), and the backend resolves the provider
    // from its pending OAuth state store.
    const res = await fetch(`${API_BASE}/api/v1/sync/callback`, {
      method: 'POST',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ code, state }),
    });
    return (await res.json().catch(() => ({}))) as Record<string, unknown>;
  } catch {
    return { error: 'network' };
  }
}

export async function syncDisconnect(provider: string): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/api/v1/sync/${provider}`, {
      method: 'DELETE',
      headers: await authHeaders(),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Push watch progress to one provider via
 * `POST /api/v1/sync/update {provider, animeId, episode, progress, status}`.
 * Called on video ended (`completed`) and at the 60% threshold (`watching`),
 * fire-and-forget from Watch/Player with toast aggregation at the call site.
 */
export async function updateSyncProgress({
  provider,
  animeId,
  episode,
  progress,
  status,
}: {
  provider: string;
  animeId: number;
  episode: number;
  progress: number;
  status: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${API_BASE}/api/v1/sync/update`, {
      method: 'POST',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ provider, animeId, episode, progress, status }),
    });
    if (res.ok) return { ok: true };
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: data?.error || `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, error: (err as Error)?.message || 'network error' };
  }
}

export const PROVIDER_LABELS: Record<string, string> = {
  mal: 'MyAnimeList',
  anilist: 'AniList',
};

export const PROVIDER_LOGO: Record<string, string> = {
  mal: 'M',
  anilist: 'A',
};

// Import / Export (provider library ↔ Aniraku favorites)
// These reuse the OAuth tokens stored by the sync feature, so the
// provider must be connected in Settings first. UNFILTERED — the full
// library pushes/pulls with no rating filter (per user decision).

export interface ImportResult {
  error?: string;
  imported?: number;
  already?: number;
  episodes?: number;
  scores?: number;
  unmapped?: number;
  limited?: boolean;
  /** Per-status title counts, when the backend reports them. */
  statuses?: Record<string, number>;
  /** Existing rows whose list status the import refreshed. */
  statuses_updated?: number;
}

export interface ExportResult {
  error?: string;
  exported?: number;
  scores?: number;
  skipped?: number;
  failed?: number;
  limited?: boolean;
  /** Per-status title counts, when the backend reports them. */
  statuses?: Record<string, number>;
}

export async function importProviderList(
  provider: string,
): Promise<ImportResult> {
  try {
    const res = await fetch(`${API_BASE}/api/v1/import/${provider}`, {
      method: 'POST',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({}),
    });
    const data = (await res.json().catch(() => ({}))) as ImportResult;
    if (!res.ok) return { error: data.error || 'Import failed' };
    return data;
  } catch {
    return { error: 'Could not reach the server' };
  }
}

/** True when an export error payload/status smells like provider throttling. */
export function isRateLimitError(message: string | undefined): boolean {
  if (!message) return false;
  return /429|too many requests|rate[\s-_]*limit/i.test(message);
}

/** Parse a `Retry-After` header (delta-seconds or HTTP-date) into ms. */
function parseRetryAfterMs(value: string | null): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const when = Date.parse(trimmed);
  if (!Number.isNaN(when)) return Math.max(0, when - Date.now());
  return null;
}

const EXPORT_ATTEMPTS = 5;
const EXPORT_RETRY_MAX_MS = 120000;

export async function exportProviderList(
  provider: string,
): Promise<ExportResult> {
  for (let attempt = 0; attempt < EXPORT_ATTEMPTS; attempt += 1) {
    const last = attempt === EXPORT_ATTEMPTS - 1;
    try {
      const res = await fetch(`${API_BASE}/api/v1/export/${provider}`, {
        method: 'POST',
        headers: await authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({}),
      });
      // Read text once: edge errors (524/502) are HTML, not the backend's
      // JSON, and res.json() would turn every one into a generic failure.
      const raw = await res.text();
      let data: ExportResult = {};
      try {
        data = raw ? (JSON.parse(raw) as ExportResult) : {};
      } catch {
        data = {};
      }
      if (res.ok) return data;
      const retryable =
        res.status === 408 || res.status === 429 || res.status >= 500;
      if (!retryable || last) {
        return {
          error:
            data.error ||
            (res.status === 524
              ? 'Export timed out at the edge — the next run will continue'
              : `Export failed (HTTP ${res.status})`),
        };
      }
      // Honor the server's Retry-After on 429 (AniList window); otherwise
      // exponential backoff. Caps keep a background job from stalling forever.
      const headerWait =
        res.status === 429
          ? parseRetryAfterMs(res.headers.get('Retry-After'))
          : null;
      const backoff = 1000 * 2 ** attempt;
      await sleepMs(
        Math.min(EXPORT_RETRY_MAX_MS, Math.max(0, headerWait ?? backoff)),
      );
    } catch {
      if (last) return { error: 'Could not reach the server' };
      await sleepMs(Math.min(EXPORT_RETRY_MAX_MS, 1000 * 2 ** attempt));
    }
  }
  return { error: 'Export failed' };
}

// Human-readable count summary for import/export results.
export function describeImport(r: ImportResult | null | undefined): string {
  if (!r) return '';
  if (r.error) return r.error;
  const parts: string[] = [];
  if ((r.imported ?? 0) > 0) parts.push(`${r.imported} imported`);
  if ((r.already ?? 0) > 0) parts.push(`${r.already} already in your library`);
  if ((r.episodes ?? 0) > 0) parts.push(`${r.episodes} episodes of progress`);
  if ((r.scores ?? 0) > 0) parts.push(`${r.scores} scores`);
  if ((r.unmapped ?? 0) > 0) parts.push(`${r.unmapped} had no Aniraku match`);
  const statusLine = describeStatusBreakdown(r.statuses);
  if (statusLine) parts.push(statusLine);
  if ((r.statuses_updated ?? 0) > 0)
    parts.push(`${r.statuses_updated} statuses refreshed`);
  if (r.limited) parts.push('more episodes remain — import again to continue');
  return parts.join(' · ') || 'Nothing new to import';
}

export function describeExport(r: ExportResult | null | undefined): string {
  if (!r) return '';
  if (r.error) return r.error;
  const parts: string[] = [];
  if ((r.exported ?? 0) > 0) parts.push(`${r.exported} titles updated`);
  if ((r.scores ?? 0) > 0) parts.push(`${r.scores} scores`);
  // Skipped = provider already matched our status + progress (not merely
  // "completed") — see the backend diff-then-write.
  if ((r.skipped ?? 0) > 0) parts.push(`${r.skipped} already up to date`);
  if ((r.failed ?? 0) > 0) parts.push(`${r.failed} failed`);
  const statusLine = describeStatusBreakdown(r.statuses);
  if (statusLine) parts.push(statusLine);
  if (r.limited) parts.push('more titles remain — export again to continue');
  return parts.join(' · ') || 'Nothing to export';
}

/** "3 Watching · 2 Plan to Watch" style breakdown for import/export. */
function describeStatusBreakdown(
  statuses: Record<string, number> | null | undefined,
): string {
  if (!statuses || typeof statuses !== 'object') return '';
  const parts: string[] = [];
  for (const status of LIST_STATUSES) {
    const count = Math.floor(Number(statuses[status] ?? 0)) || 0;
    if (count > 0) parts.push(`${count} ${LIST_STATUS_LABELS[status]}`);
  }
  return parts.join(' · ');
}

// Background export runner (rate-limited, Supabase-notified)
// The provider mutations themselves run inside the backend
// (`POST /api/v1/export/{provider}`), which processes one chunk per call and
// answers `limited: true` while titles remain. This runner loops those chunk
// calls WITHOUT blocking the UI and paces them at 10 batched requests/min
// (AniList allows 30 req/min — we stay 3x under), with larger chunks scaling
// the gap by entry volume. True per-mutation
// pacing inside a chunk lives in the Go backend; this spaces chunk requests.
// On terminal state it inserts a Supabase `notifications` row (type
// `export_complete` / `export_failed`) so the bell badge + drawer — which
// merge Supabase rows in fetchNotifications — notify the user even if they
// navigated away. Job state persists in LS (one slot per provider); a reload
// marks a mid-flight job `interrupted` (chunks are idempotent server-side
// via skipped/already handling, so re-running is safe).

export type ExportJobStatus = 'running' | 'done' | 'error' | 'interrupted';

export interface ExportJobState {
  provider: string;
  status: ExportJobStatus;
  startedAt: number;
  updatedAt: number;
  chunks: number;
  exported: number;
  scores: number;
  skipped: number;
  failed: number;
  /** Final human-readable line (terminal states only). */
  message?: string;
  /** Transient progress line (e.g. rate-limit waits). Cleared on progress. */
  note?: string;
}

export type ExportJobs = Record<string, ExportJobState>;

const EXPORT_JOB_KEY = 'aniraku:export-job';
// AniList allows 30 req/min; exports run at a conservative 10 batched
// requests/min (one chunk POST per 6s) so backend bursts stay under the cap.
// Larger chunks additionally scale the gap by entry volume.
const EXPORT_MIN_INTERVAL_MS = 6000;
const EXPORT_PACE_MAX_MS = 120000;
const EXPORT_ENTRIES_PER_MINUTE = 30;
// AniList's documented window is 60s; wait a full window + margin when the
// provider throttles us, then retry the SAME chunk (up to the cap below).
const EXPORT_RATE_WAIT_MS = 65000;
const EXPORT_RATE_RETRIES = 8;

const exportJobsInFlight = new Set<string>();
let exportJobs: ExportJobs = {};
const exportJobListeners = new Set<(jobs: ExportJobs) => void>();

function readExportJobs(): void {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(EXPORT_JOB_KEY);
  } catch {
    return; // storage unavailable — jobs stay memory-only
  }
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw) as Record<string, ExportJobState>;
    for (const [provider, job] of Object.entries(parsed)) {
      if (!job || typeof job !== 'object') continue;
      exportJobs[provider] = {
        ...job,
        provider,
        status: job.status === 'running' ? 'interrupted' : job.status,
        updatedAt: Date.now(),
      };
    }
  } catch {
    // corrupt payload — start clean
  }
}

readExportJobs();

function persistExportJobs(): void {
  try {
    window.localStorage.setItem(EXPORT_JOB_KEY, JSON.stringify(exportJobs));
  } catch {
    // storage unavailable — memory-only
  }
}

function setExportJob(next: ExportJobState): void {
  exportJobs = { ...exportJobs, [next.provider]: next };
  persistExportJobs();
  exportJobListeners.forEach((listener) => {
    try {
      listener(exportJobs);
    } catch {
      // a broken listener must not break the store
    }
  });
}

/** Snapshot of the background export jobs, keyed by provider. */
export function getExportJobs(): ExportJobs {
  return exportJobs;
}

/** Subscribe to export-job updates; fires immediately with current jobs. */
export function subscribeExportJobs(
  listener: (jobs: ExportJobs) => void,
): () => void {
  exportJobListeners.add(listener);
  try {
    listener(exportJobs);
  } catch {
    // ignore listener errors
  }
  return () => {
    exportJobListeners.delete(listener);
  };
}

function exportPaceDelayMs(entries: number): number {
  const paced = Math.round(
    (Math.max(0, entries) / EXPORT_ENTRIES_PER_MINUTE) * 60000,
  );
  return Math.min(EXPORT_PACE_MAX_MS, Math.max(EXPORT_MIN_INTERVAL_MS, paced));
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function notifyExportFinished(
  provider: string,
  totals: { exported: number; scores: number; skipped: number; failed: number },
  error?: string,
): Promise<string> {
  const label = PROVIDER_LABELS[provider] ?? provider;
  const message = error
    ? `Export to ${label} stopped after ${totals.exported} titles: ${error} — run export again to continue`
    : `Export to ${label} finished: ${describeExport({ ...totals, limited: false })}`;
  try {
    const { data } = await supabase.auth.getSession();
    const uid = data.session?.user.id;
    if (uid) {
      await supabase.from('notifications').insert({
        user_id: uid,
        type: error ? 'export_failed' : 'export_complete',
        message,
        anime_id: null,
      });
    }
  } catch {
    // notification insert is best-effort; the bell refresh below still runs
  }
  try {
    await fetchNotifications();
  } catch {
    // store keeps last-known rows
  }
  return message;
}

/**
 * Run the provider export in the background: loops chunk POSTs while the
 * backend answers `limited`, pacing chunk requests at 10 batched req/min.
 * Non-blocking — resolves with the terminal snapshot; progress flows through
 * subscribeExportJobs and completion lands in the notifications bell.
 */
export async function runExportJob(provider: string): Promise<ExportJobState> {
  const current = exportJobs[provider];
  // Per-provider mutex (MAL and AniList export in parallel; same provider
  // never runs twice).
  if (exportJobsInFlight.has(provider) || current?.status === 'running') {
    return (
      current ?? {
        provider,
        status: 'running',
        startedAt: Date.now(),
        updatedAt: Date.now(),
        chunks: 0,
        exported: 0,
        scores: 0,
        skipped: 0,
        failed: 0,
      }
    );
  }
  exportJobsInFlight.add(provider);
  const startedAt = Date.now();
  const totals = { exported: 0, scores: 0, skipped: 0, failed: 0 };
  let chunks = 0;
  let rateWaits = 0;
  const progress = (note?: string): ExportJobState => ({
    provider,
    status: 'running',
    startedAt,
    updatedAt: Date.now(),
    chunks,
    ...totals,
    ...(note ? { note } : {}),
  });
  setExportJob(progress());
  // The backend exports from the SERVER tables, so flush pending local
  // history first — otherwise progress watched in the last seconds (after
  // the 10s engine tick) is silently missing from the provider.
  await publishHistoryNow().catch(() => {});
  try {
    for (;;) {
      const chunk = await exportProviderList(provider);
      chunks += 1;
      if (chunk.error) {
        // Provider throttling is transient: wait out the rate window and
        // retry the same chunk instead of failing the whole job.
        if (isRateLimitError(chunk.error) && rateWaits < EXPORT_RATE_RETRIES) {
          rateWaits += 1;
          setExportJob(
            progress(
              `Rate limited by ${PROVIDER_LABELS[provider] ?? provider} — ` +
                `waiting ${Math.round(EXPORT_RATE_WAIT_MS / 1000)}s before ` +
                `retrying (attempt ${rateWaits}/${EXPORT_RATE_RETRIES})…`,
            ),
          );
          await sleepMs(EXPORT_RATE_WAIT_MS);
          continue;
        }
        const message = await notifyExportFinished(
          provider,
          totals,
          chunk.error,
        );
        const terminal: ExportJobState = {
          ...progress(),
          status: 'error',
          message,
        };
        setExportJob(terminal);
        return terminal;
      }
      rateWaits = 0; // a clean chunk resets the throttle budget
      totals.exported += chunk.exported ?? 0;
      totals.scores += chunk.scores ?? 0;
      totals.skipped += chunk.skipped ?? 0;
      totals.failed += chunk.failed ?? 0;
      if (!chunk.limited) {
        const message = await notifyExportFinished(provider, totals);
        const terminal: ExportJobState = {
          ...progress(),
          status: 'done',
          message,
        };
        setExportJob(terminal);
        return terminal;
      }
      setExportJob(progress());
      await sleepMs(
        exportPaceDelayMs(chunk.exported ?? EXPORT_ENTRIES_PER_MINUTE),
      );
    }
  } finally {
    exportJobsInFlight.delete(provider);
  }
}

/** Fire-and-forget wrapper for UI handlers. */
export function startExportJob(provider: string): ExportJobState {
  void runExportJob(provider);
  const snapshot = getExportJobs()[provider];
  return (
    snapshot ?? {
      provider,
      status: 'running',
      startedAt: Date.now(),
      updatedAt: Date.now(),
      chunks: 0,
      exported: 0,
      scores: 0,
      skipped: 0,
      failed: 0,
    }
  );
}

// Background import runner (auto-loop on `limited`, Supabase-notified)
// Mirrors the export runner: the backend answers `limited: true` while
// provider pages remain. Loops chunk POSTs with the same 6s floor pacing,
// aggregates imported/already/episodes/scores/unmapped + status breakdown,
// notifies via Supabase `notifications` (import_complete / import_failed),
// persists per-provider job state (reload → `interrupted`).

export type ImportJobStatus = 'running' | 'done' | 'error' | 'interrupted';

export interface ImportJobState {
  provider: string;
  status: ImportJobStatus;
  startedAt: number;
  updatedAt: number;
  chunks: number;
  imported: number;
  already: number;
  episodes: number;
  scores: number;
  unmapped: number;
  statuses_updated: number;
  message?: string;
  note?: string;
}

export type ImportJobs = Record<string, ImportJobState>;

const IMPORT_JOB_KEY = 'aniraku:import-job';

const importJobsInFlight = new Set<string>();
let importJobs: ImportJobs = {};
const importJobListeners = new Set<(jobs: ImportJobs) => void>();

function readImportJobs(): void {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(IMPORT_JOB_KEY);
  } catch {
    return;
  }
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw) as Record<string, ImportJobState>;
    for (const [provider, job] of Object.entries(parsed)) {
      if (!job || typeof job !== 'object') continue;
      importJobs[provider] = {
        ...job,
        provider,
        status: job.status === 'running' ? 'interrupted' : job.status,
        updatedAt: Date.now(),
      };
    }
  } catch {
    // corrupt payload — start clean
  }
}

readImportJobs();

function persistImportJobs(): void {
  try {
    window.localStorage.setItem(IMPORT_JOB_KEY, JSON.stringify(importJobs));
  } catch {
    // storage unavailable — memory-only
  }
}

function setImportJob(next: ImportJobState): void {
  importJobs = { ...importJobs, [next.provider]: next };
  persistImportJobs();
  importJobListeners.forEach((listener) => {
    try {
      listener(importJobs);
    } catch {
      // a broken listener must not break the store
    }
  });
}

export function getImportJobs(): ImportJobs {
  return importJobs;
}

export function subscribeImportJobs(
  listener: (jobs: ImportJobs) => void,
): () => void {
  importJobListeners.add(listener);
  try {
    listener(importJobs);
  } catch {
    // ignore listener errors
  }
  return () => {
    importJobListeners.delete(listener);
  };
}

async function notifyImportFinished(
  provider: string,
  totals: {
    imported: number;
    already: number;
    episodes: number;
    scores: number;
    unmapped: number;
    statuses_updated: number;
  },
  error?: string,
): Promise<string> {
  const label = PROVIDER_LABELS[provider] ?? provider;
  const message = error
    ? `Import from ${label} stopped after ${totals.imported} titles: ${error} — run import again to continue`
    : `Import from ${label} finished: ${describeImport({ ...totals, limited: false })}`;
  try {
    const { data } = await supabase.auth.getSession();
    const uid = data.session?.user.id;
    if (uid) {
      await supabase.from('notifications').insert({
        user_id: uid,
        type: error ? 'import_failed' : 'import_complete',
        message,
        anime_id: null,
      });
    }
  } catch {
    // best-effort
  }
  try {
    await fetchNotifications();
  } catch {
    // store keeps last-known rows
  }
  return message;
}

export async function runImportJob(provider: string): Promise<ImportJobState> {
  const current = importJobs[provider];
  if (importJobsInFlight.has(provider) || current?.status === 'running') {
    return (
      current ?? {
        provider,
        status: 'running',
        startedAt: Date.now(),
        updatedAt: Date.now(),
        chunks: 0,
        imported: 0,
        already: 0,
        episodes: 0,
        scores: 0,
        unmapped: 0,
        statuses_updated: 0,
      }
    );
  }
  importJobsInFlight.add(provider);
  const startedAt = Date.now();
  const totals = {
    imported: 0,
    already: 0,
    episodes: 0,
    scores: 0,
    unmapped: 0,
    statuses_updated: 0,
  };
  let chunks = 0;
  const progress = (note?: string): ImportJobState => ({
    provider,
    status: 'running',
    startedAt,
    updatedAt: Date.now(),
    chunks,
    ...totals,
    ...(note ? { note } : {}),
  });
  setImportJob(progress());
  try {
    for (;;) {
      const chunk = await importProviderList(provider);
      chunks += 1;
      if (chunk.error) {
        if (isRateLimitError(chunk.error)) {
          setImportJob(
            progress(
              `Rate limited by ${PROVIDER_LABELS[provider] ?? provider} — waiting before retrying…`,
            ),
          );
          await sleepMs(EXPORT_RATE_WAIT_MS);
          continue;
        }
        const message = await notifyImportFinished(provider, totals, chunk.error);
        const terminal: ImportJobState = { ...progress(), status: 'error', message };
        setImportJob(terminal);
        return terminal;
      }
      totals.imported += chunk.imported ?? 0;
      totals.already += chunk.already ?? 0;
      totals.episodes += chunk.episodes ?? 0;
      totals.scores += chunk.scores ?? 0;
      totals.unmapped += chunk.unmapped ?? 0;
      totals.statuses_updated += chunk.statuses_updated ?? 0;
      if (!chunk.limited) {
        // Adopt the import as local truth so later watches/exports build
        // on it instead of clobbering it with stale pre-import values:
        //  - episode progress: pull SERVER `watch_history` into the native
        //    stores (History, Continue Watching, resume show it at once —
        //    previously invisible until the next login);
        //  - list state: adopt server bookmarks (imported statuses/totals)
        //    into the LS mirror and bookmark UI.
        // Both publish, waking every subscriber.
        try {
          const uid = await getSessionUserId();
          if (uid) {
            const rows = await fetchServerHistoryRows(uid);
            if (rows.length) reconcileLocalHistory(rows);
            for (const row of rows) {
              syncedRows.set(historyRowKey(row), { ...row });
            }
            publishWatchHistory({ type: 'sync', keys: rows.map(historyRowKey) });
            await refreshLocalBookmarks(uid);
          }
        } catch {
          // offline — merge-on-login picks the rows up next session
        }
        const message = await notifyImportFinished(provider, totals);
        const terminal: ImportJobState = { ...progress(), status: 'done', message };
        setImportJob(terminal);
        return terminal;
      }
      setImportJob(progress());
      await sleepMs(exportPaceDelayMs(chunk.imported ?? EXPORT_ENTRIES_PER_MINUTE));
    }
  } finally {
    importJobsInFlight.delete(provider);
  }
}

export function startImportJob(provider: string): ImportJobState {
  void runImportJob(provider);
  const snapshot = getImportJobs()[provider];
  return (
    snapshot ?? {
      provider,
      status: 'running',
      startedAt: Date.now(),
      updatedAt: Date.now(),
      chunks: 0,
      imported: 0,
      already: 0,
      episodes: 0,
      scores: 0,
      unmapped: 0,
      statuses_updated: 0,
    }
  );
}
