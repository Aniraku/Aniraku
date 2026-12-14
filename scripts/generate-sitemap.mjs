#!/usr/bin/env node
// scripts/generate-sitemap.mjs — sitemaps for the URLs that actually exist
// as prerendered, indexable documents.
//
// The previous generator submitted ~20k /info URLs whether or not there was
// a document behind them. Every one of those URLs served the same
// index.html with the homepage canonical, so Google filed them as
// "Discovered — currently not indexed" / "Alternate page". A sitemap is a
// promise: only list URLs that 200 with unique, self-canonical HTML.
//
// Output:
//   public/sitemap.xml            sitemap index
//   public/sitemaps/pages.xml     curated static routes (with real copy)
//   public/sitemaps/anime-N.xml   /info + /watch for the prerendered catalog
//
// Inputs:
//   content/anime-catalog.json    committed AniList snapshot (npm run catalog)
//   scripts/seo/pages.mjs         static route definitions
//   scripts/seo/site.mjs          shared URL/slug helpers
//
// `--fast` is kept for compatibility with the existing build script; this
// generator never touches the network either way.

import fs from 'node:fs';
import path from 'node:path';
import {
  SITE,
  loadCatalog,
  prerenderItems,
  isoDate,
  catalogLastmod,
} from './seo/site.mjs';
import { STATIC_PAGES, CONTENT_UPDATED } from './seo/pages.mjs';

const OUT_DIR = path.resolve('public');
const SITEMAPS_DIR = path.join(OUT_DIR, 'sitemaps');
const CHUNK_SIZE = 1000; // well under the 50,000-URL-per-file limit

const catalog = loadCatalog();
const items = prerenderItems(catalog);
const catalogUpdated = catalogLastmod(items) || CONTENT_UPDATED;
const pagesLastmod =
  catalogUpdated > CONTENT_UPDATED ? catalogUpdated : CONTENT_UPDATED;

console.log(
  `Sitemap input: ${items.length} prerendered anime titles from a ${catalog.length}-title catalog`,
);

// ---------------------------------------------------------------------------
// XML helpers
// ---------------------------------------------------------------------------
function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function urlEntry(loc, lastmod, changefreq, priority) {
  return `  <url>
    <loc>${SITE}${escapeXml(loc)}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>${changefreq}</changefreq>
    <priority>${priority}</priority>
  </url>`;
}

function writeSitemap(filePath, entries) {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join('\n')}
</urlset>
`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, xml, 'utf8');
  return Buffer.byteLength(xml, 'utf8');
}

function writeIndex(children) {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${children
  .map(
    (child) => `  <sitemap>
    <loc>${SITE}${escapeXml(child.loc)}</loc>
    <lastmod>${child.lastmod}</lastmod>
  </sitemap>`,
  )
  .join('\n')}
</sitemapindex>
`;
  fs.writeFileSync(path.join(OUT_DIR, 'sitemap.xml'), xml, 'utf8');
}

// ---------------------------------------------------------------------------
// 1. Static routes
// ---------------------------------------------------------------------------
const staticPages = STATIC_PAGES.filter(
  (page) => page.sitemap !== false && page.noindex !== true,
);

const staticEntries = staticPages.map((page) =>
  urlEntry(
    page.path,
    page.path === '/' || page.collection ? pagesLastmod : CONTENT_UPDATED,
    page.changefreq || 'monthly',
    page.priority || '0.5',
  ),
);
const staticSize = writeSitemap(
  path.join(SITEMAPS_DIR, 'pages.xml'),
  staticEntries,
);
console.log(
  `  sitemaps/pages.xml — ${staticEntries.length} URLs, ${staticSize} bytes`,
);

// ---------------------------------------------------------------------------
// 2. Anime pages — info (canonical landing) + watch (player)
// ---------------------------------------------------------------------------
const animeEntries = [];
for (const item of items) {
  const lastmod = isoDate(item.updated) || catalogUpdated;
  animeEntries.push(urlEntry(item.infoPath, lastmod, 'monthly', '0.7'));
  animeEntries.push(urlEntry(item.watchPath, lastmod, 'monthly', '0.6'));
}

const chunks = [];
for (let index = 0; index < animeEntries.length; index += CHUNK_SIZE) {
  chunks.push(animeEntries.slice(index, index + CHUNK_SIZE));
}

const written = new Set(['pages.xml']);
const children = [{ loc: '/sitemaps/pages.xml', lastmod: pagesLastmod }];

chunks.forEach((entries, index) => {
  const name = `anime-${index + 1}.xml`;
  const size = writeSitemap(path.join(SITEMAPS_DIR, name), entries);
  console.log(`  sitemaps/${name} — ${entries.length} URLs, ${size} bytes`);
  written.add(name);
  children.push({ loc: `/sitemaps/${name}`, lastmod: catalogUpdated });
});

// ---------------------------------------------------------------------------
// 3. Index + stale shard cleanup
// ---------------------------------------------------------------------------
writeIndex(children);
console.log(`  sitemap.xml (index) — ${children.length} children`);

for (const file of fs.readdirSync(SITEMAPS_DIR)) {
  if (file.endsWith('.xml') && !written.has(file)) {
    fs.unlinkSync(path.join(SITEMAPS_DIR, file));
    console.log(`  removed stale sitemaps/${file}`);
  }
}

const totalUrls = staticEntries.length + animeEntries.length;
console.log(`
Sitemap complete: ${totalUrls} URLs
  ${staticEntries.length} static routes
  ${items.length} anime detail pages
  ${items.length} watch pages
  lastmod uses each title's real AniList updatedAt (not the build date)
`);

// ---------------------------------------------------------------------------
// 4. llms-full.txt — the whole crawlable surface in one plain-text file.
// Answer engines (ChatGPT Search, Perplexity, Claude) quote what they can
// read cheaply; this gives them every page's title, description and section
// headings, the full FAQ, and the catalog's top titles in one fetch.
// ---------------------------------------------------------------------------
const llmsLines = [
  '# Aniraku — full site summary',
  '',
  '> Aniraku (https://www.aniraku.tech) is a free, open-source anime streaming',
  '> website. Watch anime online in HD with subtitles and English dubs. Catalog,',
  '> scores and airing schedules come from AniList. No account or payment is',
  '> required to browse or watch. Source code: https://github.com/Aniraku/Aniraku',
  '> (AGPL-3.0).',
  '',
  `Generated from the production content set on ${catalogUpdated}.`,
  '',
  '## Pages',
  '',
];

for (const page of staticPages) {
  llmsLines.push(`### ${page.h1 || page.title}`);
  llmsLines.push(`URL: ${SITE}${page.path === '/' ? '/' : page.path}`);
  llmsLines.push(`Title: ${page.title}`);
  llmsLines.push(`Summary: ${page.description}`);
  for (const section of page.sections || []) {
    llmsLines.push(`- ${section.h2}`);
  }
  llmsLines.push('');
}

const faqSource = JSON.parse(
  fs.readFileSync(path.resolve('src/data/faqs.json'), 'utf8'),
);
llmsLines.push('## Frequently asked questions', '');
for (const faq of faqSource) {
  llmsLines.push(`### ${faq.question}`);
  llmsLines.push(faq.answer, '');
}

llmsLines.push(
  '## Anime catalog (top titles by popularity)',
  '',
  'Every title below has a detail page and a watch page. Format: title — type,',
  'year, episodes, genres — detail URL.',
  '',
);
for (const item of items.slice(0, 400)) {
  const title =
    item.title?.english || item.title?.romaji || `Anime #${item.id}`;
  const bits = [
    item.format || 'TV',
    item.year || '',
    item.episodes ? `${item.episodes} episodes` : '',
    (item.genres || []).slice(0, 3).join(', '),
  ].filter(Boolean);
  llmsLines.push(
    `- ${title} — ${bits.join(', ')} — ${SITE}${item.infoPath} (watch: ${SITE}${item.watchPath})`,
  );
}
llmsLines.push(
  '',
  '## Notes',
  '',
  '- Canonical host: https://www.aniraku.tech (HTTPS, www).',
  '- All sitemap URLs are prerendered HTML with self-referential canonicals.',
  '- `?ep=` watch query strings canonicalise to the base watch URL.',
  '- NSFW titles, account pages and search-result URLs are noindex.',
  `- Sitemap: ${SITE}/sitemap.xml`,
  '',
);

fs.writeFileSync(
  path.join(OUT_DIR, 'llms-full.txt'),
  llmsLines.join('\n'),
  'utf8',
);
console.log(
  `  llms-full.txt — ${staticPages.length} pages, ${faqSource.length} Q&A, ` +
    `${Math.min(items.length, 400)} catalog entries`,
);
