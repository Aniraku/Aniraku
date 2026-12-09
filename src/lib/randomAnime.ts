// Random Anime picker.
//
// A random list page from the popularity ladder gives a broad, safe pool
// (no unrated/hentai entries) for one cheap request. The pool is kept in
// sessionStorage so the next click resolves without a network round-trip;
// a fresh page is warmed in the background after each pick.

import { fetchAdvancedSearch, type Anime } from '../index';

const POOL_KEY = 'aniraku:random-pool:v1';
const MIN_POOL = 4;
const MAX_PAGE = 30;
const PAGE_SIZE = 20;

let pool: Anime[] = [];
let warming: Promise<void> | null = null;

function readPool(): Anime[] {
  try {
    const raw = sessionStorage.getItem(POOL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item) => item && item.id && !item.isAdult)
      : [];
  } catch {
    return [];
  }
}

function writePool(next: Anime[]): void {
  try {
    sessionStorage.setItem(POOL_KEY, JSON.stringify(next));
  } catch {
    // private mode / quota — the in-memory pool still works
  }
}

/** Fill the pool from a random page of the popularity ladder. */
export function warmRandomPool(): Promise<void> {
  if (warming) return warming;
  warming = (async () => {
    const page = 1 + Math.floor(Math.random() * MAX_PAGE);
    const data = await fetchAdvancedSearch(
      '',
      page,
      PAGE_SIZE,
      { sort: ['POPULARITY_DESC'] },
      'low',
    );
    const fresh = data.results.filter((item: Anime) => item.id && !item.isAdult);
    // Merge rather than replace: a click may have just consumed the pool,
    // and a duplicate request should never shrink the variety.
    const seen = new Set(pool.map((item) => String(item.id)));
    pool = [
      ...pool,
      ...fresh.filter((item: Anime) => !seen.has(String(item.id))),
    ];
    writePool(pool);
  })().finally(() => {
    warming = null;
  });
  return warming;
}

/** Draw one title. Resolves immediately when the warm pool has entries. */
export async function pickRandomAnime(): Promise<Anime | null> {
  if (pool.length === 0) pool = readPool();
  if (pool.length < MIN_POOL) {
    try {
      await warmRandomPool();
    } catch {
      // fall through with whatever the pool has
    }
  }
  if (pool.length === 0) return null;
  const index = Math.floor(Math.random() * pool.length);
  const [picked] = pool.splice(index, 1);
  writePool(pool);
  void warmRandomPool().catch(() => {});
  return picked ?? null;
}
