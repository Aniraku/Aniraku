// Shared anime path helpers — the single source for slug-bearing navigation.
//
// The slug MUST be byte-identical to the server/sitemap:
//   - src/hooks/useApi.ts animeSlug/infoPath (client canonical + sitemap)
//   - scripts/generate-sitemap.mjs animeSlug
// Cloudflare Pages Functions are retired (function quota); client navigation
// and the sitemap are the canonical URL source.
// The old shortest-title/NFD variant here produced a second URL for the same
// anime, which is what Search Console reported as duplicate/alternate pages.
//
// Spec: english || romaji || 'anime' → lowercase → every non-alphanumeric run
// becomes '-', trim edge dashes. Always emit /info|watch/{id}/{slug}; never
// the bare id form.

// Legacy display slug (kept for callers that only need a filename/label).
export const slugify = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');

export interface LinkableTitle {
  english?: string | null;
  romaji?: string | null;
  native?: string | null;
  userPreferred?: string | null;
}

// Legacy shortest-title display helper (kept for callers that need it).
export const pickTitle = (title: LinkableTitle | undefined, fallbackId: string): string => {
  const candidates = [title?.english, title?.romaji]
    .map((s) => s?.trim())
    .filter((s): s is string => Boolean(s));
  if (candidates.length > 0) {
    return [...candidates].sort((a, b) => a.length - b.length)[0];
  }
  return title?.native ?? String(fallbackId);
};

export interface Linkable {
  id: string | number;
  title?: LinkableTitle;
}

// Canonical slug — exact port of useApi.animeSlug().
export const canonicalAnimeSlug = (
  title?: { english?: string | null; romaji?: string | null } | null,
  fallback = 'anime',
): string => {
  const raw = title?.english || title?.romaji || fallback;
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || fallback;
};

// /info/{id}/{slug} — always slug-bearing, matching the sitemap/canonical.
export const infoPathFor = (item: Linkable): string => {
  const slug = canonicalAnimeSlug(item.title, 'anime');
  return `/info/${item.id}/${slug}`;
};

// /watch/{id}/{slug} (+ ?ep= only when ep != null).
export const watchPathFor = (item: Linkable, episode?: number | null): string => {
  const slug = canonicalAnimeSlug(item.title, 'anime');
  const base = `/watch/${item.id}/${slug}`;
  return episode == null ? base : `${base}?ep=${episode}`;
};
