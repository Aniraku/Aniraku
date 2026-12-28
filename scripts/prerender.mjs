#!/usr/bin/env node
// scripts/prerender.mjs — write one real HTML document per indexable URL.
//
// Before this step every route on the site was the same index.html: the same
// homepage <title>, the same homepage canonical and the same 200 status. That
// is why Search Console showed ~20k "Discovered — currently not indexed",
// hundreds of duplicates and a pile of soft 404s.
//
// After `vite build` this script writes:
//   dist/index.html                         home
//   dist/{route}.html                       every static route
//   dist/info/{id}/{slug}.html              curated anime detail pages
//   dist/watch/{id}/{slug}.html             matching player pages
//   dist/app.html                           neutral fallback for Vercel
//   dist/404.html                           real 404 for paths without a document
//
// Cloudflare Pages serves the extensionless URL (`/series`) straight from
// `series.html`; a root `404.html` makes paths without a document return
// HTTP 404 instead of falling back to the homepage, while still booting the
// app bundle so client-side routes keep working. A `_redirects` catch-all
// would override the prerendered files, so it is not shipped.
//
// Each document keeps the real app bundle (so boot is unchanged) but ships
// this route's title, description, canonical, Open Graph and JSON-LD, plus
// readable content a crawler can index without executing JavaScript.
//
// Usage: node scripts/prerender.mjs [distDir]

import fs from 'node:fs';
import path from 'node:path';
import {
  DIST_DIR,
  loadCatalog,
  prerenderItems,
  displayTitle,
  isoDate,
} from './seo/site.mjs';
import { STATIC_PAGES, NOINDEX_PAGES, FAQS } from './seo/pages.mjs';
import {
  renderHead,
  renderStaticBody,
  staticPageJsonLd,
  renderAnimeBody,
  renderAnimeHead,
  renderFallbackBody,
  renderFallbackHead,
  renderNotFoundBody,
  renderNotFoundHead,
  renderNoindexBody,
  assembleDocument,
  SEO_START,
} from './seo/render.mjs';

const distDir = path.resolve(process.argv[2] || DIST_DIR);
const baseFile = path.join(distDir, 'index.html');

if (!fs.existsSync(baseFile)) {
  console.error(`FATAL: ${baseFile} not found — run \`vite build\` first.`);
  process.exit(1);
}

const rawBaseHtml = fs.readFileSync(baseFile, 'utf8');
if (!rawBaseHtml.includes(SEO_START)) {
  console.error(
    'FATAL: dist/index.html has no <!--seo:start--> marker. The prerenderer ' +
      'would emit duplicate <title> tags.',
  );
  process.exit(1);
}
// Cloudflare Rocket Loader rewrites/defer every script tag unless it carries
// data-cfasync="false". The Vite plugin marks build-time scripts; the PWA
// registration script is injected after that hook, so normalize the base
// document once here — every prerendered route is assembled from it.
const baseHtml = rawBaseHtml.replace(
  /<script(?![^>]*\bdata-cfasync\b)/g,
  '<script data-cfasync="false"',
);

const catalog = loadCatalog();
const items = prerenderItems(catalog).map((item) => ({
  ...item,
  titleText: displayTitle(item),
  descText: item.desc || '',
  alt:
    item.title?.romaji && item.title.romaji !== displayTitle(item)
      ? item.title.romaji
      : null,
}));

console.log(
  `Prerendering ${items.length} anime titles from a ${catalog.length}-title catalog ` +
    `(SEO_PRERENDER_LIMIT=${process.env.SEO_PRERENDER_LIMIT || 19000})`,
);

// Genre + fallback indexes for static internal links on anime pages.
const byGenre = new Map();
for (const item of items) {
  for (const genre of item.genres || []) {
    const list = byGenre.get(genre) || [];
    if (list.length < 300) list.push(item);
    byGenre.set(genre, list);
  }
}

function relatedFor(item, limit = 8) {
  const picked = [];
  const seen = new Set([item.id]);
  for (const genre of item.genres || []) {
    for (const candidate of byGenre.get(genre) || []) {
      if (picked.length >= limit) break;
      if (seen.has(candidate.id)) continue;
      seen.add(candidate.id);
      picked.push(candidate);
    }
    if (picked.length >= limit) break;
  }
  if (picked.length < limit) {
    for (const candidate of items) {
      if (picked.length >= limit) break;
      if (seen.has(candidate.id)) continue;
      seen.add(candidate.id);
      picked.push(candidate);
    }
  }
  return picked;
}

function collectionFor(kind) {
  if (kind === 'movies') return items.filter((item) => item.format === 'MOVIE');
  if (kind === 'series') return items.filter((item) => item.format !== 'MOVIE');
  if (kind === 'airing')
    return items.filter((item) => item.status === 'RELEASING');
  return items;
}

function routeFile(routePath) {
  if (routePath === '/') return path.join(distDir, 'index.html');
  const clean = routePath.replace(/^\/+|\/+$/g, '');
  return path.join(distDir, clean + '.html');
}

function writeRoute(routePath, html) {
  const file = routeFile(routePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html, 'utf8');
  return file;
}

const stats = {
  static: 0,
  anime: 0,
  watch: 0,
  noindex: 0,
  files: 0,
  bytes: 0,
};

function writeDocument(routePath, head, body, more = {}) {
  const html = assembleDocument(baseHtml, { head, body, ...more });
  writeRoute(routePath, html);
  stats.files++;
  stats.bytes += Buffer.byteLength(html, 'utf8');
  return html;
}

// ---------------------------------------------------------------------------
// 1. Static routes
// ---------------------------------------------------------------------------
for (const page of STATIC_PAGES) {
  const collectionItems = page.collection
    ? collectionFor(page.collection).map((item) => ({
        path: item.watchPath,
        titleText: item.titleText,
        format: item.format,
        year: item.year,
        episodes: item.episodes,
        score: item.score,
      }))
    : [];

  const jsonLd = staticPageJsonLd(page, {
    faqs: page.faq ? FAQS : [],
    collectionItems: page.collection ? collectionItems : [],
  });

  const head = renderHead({
    title: page.title,
    description: page.description,
    path: page.path,
    noindex: page.noindex === true,
    ogType: page.ogType,
    keywords: page.keywords,
    jsonLd,
  });

  const body = renderStaticBody(page, {
    collectionItems,
    faqs: page.faq ? FAQS : [],
  });

  writeDocument(page.path, head, body);
  stats.static++;
}

// ---------------------------------------------------------------------------
// 2. Anime detail + watch pages (curated catalog)
// ---------------------------------------------------------------------------
// One canonical HTML document per anime: /watch/{id}/{slug}. /info/{id}/{slug}
// is a 301 to it (public/_redirects) — two near-identical pages per title
// doubled the file count (20k-file Cloudflare limit) and split the index.
const animePages = items.map((item) => ({ item, kind: 'watch', suffix: '' }));

// Duplicate <title> disambiguation: remakes and specials can share an
// English title. Only the colliding pages get " (year)" appended, so the
// common case keeps a clean SERP title.
const titleCounts = new Map();
for (const entry of animePages) {
  const { title } = renderAnimeHead(entry.item, entry.kind);
  titleCounts.set(title, (titleCounts.get(title) || 0) + 1);
}
for (const entry of animePages) {
  const { title } = renderAnimeHead(entry.item, entry.kind);
  if ((titleCounts.get(title) || 0) > 1) {
    entry.suffix = ` (${entry.item.year || entry.item.id})`;
    titleCounts.set(title, titleCounts.get(title) - 1);
  }
}

for (const entry of animePages) {
  const { item, kind, suffix } = entry;
  const { head } = renderAnimeHead(item, kind, suffix);
  const body = renderAnimeBody(item, kind, relatedFor(item));
  writeDocument(kind === 'watch' ? item.watchPath : item.infoPath, head, body);
  if (kind === 'watch') stats.watch++;
  else stats.anime++;
}

// ---------------------------------------------------------------------------
// 3. Noindex utility routes (never sitemapped)
// ---------------------------------------------------------------------------
for (const page of NOINDEX_PAGES) {
  const jsonLd = staticPageJsonLd({
    ...page,
    path: page.path,
    schema: 'WebPage',
  });
  const head = renderHead({
    title: page.title,
    description: page.description,
    path: page.path,
    noindex: true,
    jsonLd,
  });
  writeDocument(page.path, head, renderNoindexBody(page));
  stats.noindex++;
}

// ---------------------------------------------------------------------------
// 4. Fallback shell for Vercel + the real 404 document for Cloudflare Pages
// ---------------------------------------------------------------------------
const fallback = renderFallbackHead();
fs.writeFileSync(
  path.join(distDir, 'app.html'),
  assembleDocument(baseHtml, {
    head: fallback.head,
    body: renderFallbackBody(),
  }),
  'utf8',
);
stats.files++;
stats.bytes += fs.statSync(path.join(distDir, 'app.html')).size;

// A root 404.html makes Cloudflare Pages answer unknown paths with HTTP 404
// instead of falling back to index.html (which is the homepage and would
// claim `/` as canonical for every missing URL). The app bundle is included,
// so valid client-side routes outside the prerendered catalog still render.
const notFound = renderNotFoundHead();
fs.writeFileSync(
  path.join(distDir, '404.html'),
  assembleDocument(baseHtml, {
    head: notFound.head,
    body: renderNotFoundBody(),
  }),
  'utf8',
);
stats.files++;
stats.bytes += fs.statSync(path.join(distDir, '404.html')).size;

// ---------------------------------------------------------------------------
// 5. Report
// ---------------------------------------------------------------------------
const mb = (stats.bytes / 1024 / 1024).toFixed(2);
console.log(`
Prerender complete:
  static pages      ${stats.static}
  anime info pages  ${stats.anime}
  watch pages       ${stats.watch}
  noindex pages     ${stats.noindex}
  utility files     2 (app.html, 404.html)
  documents         ${stats.files}  (${mb} MiB)

  Home           dist/index.html
  Cloudflare     dist/404.html (real 404 for paths without a document)
  Vercel         dist/app.html (rewrite fallback)
  Canonical      every indexable page points at itself
`);

if (stats.files > 19200) {
  console.warn(
    `WARNING: ${stats.files} files risks the 20,000-file Cloudflare Pages ` +
      'limit once assets are added. Lower SEO_PRERENDER_LIMIT.',
  );
}

const latest = isoDate(
  Math.max(...items.map((item) => Number(item.updated) || 0)),
);
if (latest) {
  const ageDays = Math.round((Date.now() - Date.parse(latest)) / 86400000);
  if (ageDays > 45) {
    console.warn(
      `WARNING: catalog metadata is ${ageDays} days old (latest update ${latest}). ` +
        'Run `npm run catalog` to refresh titles.',
    );
  }
}
