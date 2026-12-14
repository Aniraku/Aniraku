#!/usr/bin/env node
// scripts/verify-seo.mjs — build gate for the prerendered surface.
//
// Fails the build when the output would recreate the Search Console bugs
// this pipeline exists to fix:
//   * a page without its own <title> / canonical, or with the homepage
//     canonical (the old SPA fallback bug),
//   * duplicate titles across indexable pages,
//   * invalid JSON-LD,
//   * a sitemap URL with no prerendered document behind it,
//   * a noindex page inside the sitemap,
//   * an inline script whose hash is missing from the CSP (white screen).

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { SITE } from './seo/site.mjs';

const DIST = path.resolve(process.argv[2] || 'dist');
const PUBLIC = path.resolve('public');

const errors = [];
const warnings = [];
const fail = (message) => errors.push(message);
const warn = (message) => warnings.push(message);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.html')) out.push(full);
  }
  return out;
}

function routeForFile(file) {
  const rel = path.relative(DIST, file).split(path.sep).join('/');
  if (rel === 'index.html') return '/';
  if (rel === 'app.html') return '/app.html';
  if (rel === '404.html') return '/404.html';
  // Cloudflare Pages serves /series from series.html; the canonical uses
  // the extensionless URL, so that is the route this document owns.
  if (rel.endsWith('.html')) return `/${rel.slice(0, -'.html'.length)}`;
  return `/${rel}`;
}

/**
 * Host-verification files (Google, Bing, Yandex) are HTML-shaped tokens, not
 * pages. They are served as-is by the host and are exempt from every SEO
 * rule below.
 */
const HOST_VERIFICATION =
  /^\/(?:google|yandex|BingSiteAuth|msvalidate)[\w-]*(?:\.html?)?$/i;

function decodeEntities(value) {
  return String(value)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function attr(tag, name) {
  const match = new RegExp(`${name}="([^"]*)"`, 'i').exec(tag);
  return match ? decodeEntities(match[1]) : null;
}

if (!fs.existsSync(DIST)) {
  console.error(`FATAL: ${DIST} does not exist — run the build first.`);
  process.exit(1);
}

const files = walk(DIST).sort();
if (files.length === 0) {
  console.error('FATAL: no HTML files in dist.');
  process.exit(1);
}

const seenTitles = new Map();
const seenDescriptions = new Map();
const canonicalByRoute = new Map();
const inlineScripts = new Set();

for (const file of files) {
  const html = fs.readFileSync(file, 'utf8');
  const route = routeForFile(file);
  if (HOST_VERIFICATION.test(route)) continue;

  const titleMatches = [...html.matchAll(/<title[^>]*>([\s\S]*?)<\/title>/gi)];
  if (titleMatches.length !== 1) {
    fail(
      `${route}: expected exactly one <title>, found ${titleMatches.length}`,
    );
  }
  const title = titleMatches[0]
    ? decodeEntities(titleMatches[0][1].trim())
    : null;
  if (!title) fail(`${route}: empty <title>`);

  const canonicalTags = [...html.matchAll(/<link[^>]+rel="canonical"[^>]*>/gi)];
  const isFallbackShell = route === '/app.html';
  const isNotFound = route === '/404.html';
  const isUtility = isFallbackShell || isNotFound;
  let canonical = null;
  if (isFallbackShell) {
    // One document, many URLs: a static canonical would consolidate every
    // non-prerendered path into /app.html. The inline resolver writes the
    // requested path instead, so the shell must ship without one.
    if (canonicalTags.length !== 0) {
      fail(
        `${route}: the SPA fallback must not declare a canonical, found ${canonicalTags.length}`,
      );
    }
    if (!html.includes('canonical-link')) {
      fail(
        `${route}: SPA fallback is missing the requested-path canonical resolver`,
      );
    }
  } else if (isNotFound) {
    // A 404 must not nominate a canonical URL; the response status is the
    // signal, and the app sets noindex again after hydration.
    if (canonicalTags.length !== 0) {
      fail(`${route}: the 404 document must not declare a canonical`);
    }
  } else {
    if (canonicalTags.length !== 1) {
      fail(
        `${route}: expected exactly one canonical link, found ${canonicalTags.length}`,
      );
    }
    canonical = canonicalTags[0] ? attr(canonicalTags[0][0], 'href') : null;

    const expected = `${SITE}${route === '/' ? '/' : route}`;
    if (canonical !== expected) {
      fail(
        `${route}: canonical is ${canonical || '(missing)'} — expected ${expected}`,
      );
    }
    if (
      canonicalByRoute.has(canonical) &&
      canonicalByRoute.get(canonical) !== route
    ) {
      fail(
        `${route}: canonical ${canonical} already claimed by ${canonicalByRoute.get(canonical)}`,
      );
    }
    canonicalByRoute.set(canonical, route);

    if (route !== '/' && canonical === `${SITE}/`) {
      fail(`${route}: still inherits the homepage canonical`);
    }
  }

  const robotsTag = /<meta[^>]+name="robots"[^>]*>/i.exec(html);
  const robots = robotsTag ? attr(robotsTag[0], 'content') || '' : '';
  const shouldNoindex = [
    '/login',
    '/signup',
    '/history',
    '/profile',
    '/settings',
    '/lists',
    '/auth/forgot-password',
    '/auth/new-password',
    '/auth/confirm',
    '/sync/callback',
  ].includes(route);

  if (shouldNoindex && !/noindex/i.test(robots)) {
    fail(`${route}: expected noindex robots, got "${robots}"`);
  }
  if (isNotFound && !/noindex/i.test(robots)) {
    fail(`${route}: the 404 document must be noindex`);
  }
  if (
    !shouldNoindex &&
    !isNotFound &&
    !/noindex/i.test(robots) &&
    !/index/i.test(robots)
  ) {
    fail(`${route}: missing an indexable robots directive`);
  }

  const ogUrlTag = /<meta[^>]+property="og:url"[^>]*>/i.exec(html);
  const ogUrl = ogUrlTag ? attr(ogUrlTag[0], 'content') : null;
  if (isFallbackShell) {
    if (ogUrlTag) {
      fail(
        `${route}: the SPA fallback must not declare og:url (the resolver sets it)`,
      );
    }
  } else if (isNotFound) {
    if (ogUrlTag) {
      fail(`${route}: the 404 document must not declare og:url`);
    }
  } else if (ogUrl !== canonical) {
    fail(`${route}: og:url (${ogUrl}) does not match canonical (${canonical})`);
  }

  if (!isUtility && !shouldNoindex) {
    if (title) {
      if (seenTitles.has(title)) {
        fail(
          `${route}: duplicate <title> also used by ${seenTitles.get(title)} — ${title}`,
        );
      } else {
        seenTitles.set(title, route);
      }
    }
    const descriptionTag = /<meta[^>]+name="description"[^>]*>/i.exec(html);
    const description = descriptionTag
      ? attr(descriptionTag[0], 'content')
      : '';
    if (!description) fail(`${route}: missing meta description`);
    if (description) {
      if (seenDescriptions.has(description)) {
        warn(
          `${route}: duplicate meta description (also ${seenDescriptions.get(description)})`,
        );
      } else {
        seenDescriptions.set(description, route);
      }
    }
  }

  for (const match of html.matchAll(
    /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    try {
      const parsed = JSON.parse(match[1]);
      if (!parsed || typeof parsed !== 'object') {
        fail(`${route}: JSON-LD block is not an object`);
      }
    } catch (error) {
      fail(`${route}: invalid JSON-LD (${error.message})`);
    }
  }

  for (const match of html.matchAll(
    /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi,
  )) {
    const attrs = match[1];
    if (/ld\+json|importmap/i.test(attrs)) continue;
    if (match[2].trim() === '') continue;
    inlineScripts.add(createHash('sha256').update(match[2]).digest('base64'));
  }
}

// ---------------------------------------------------------------------------
// Sitemap ↔ document consistency
// ---------------------------------------------------------------------------
function parseLocs(xml) {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) =>
    match[1].trim(),
  );
}

function fileForSitemapUrl(url) {
  if (!url.startsWith(SITE)) return null;
  const route = url.slice(SITE.length) || '/';
  if (route === '/') return path.join(DIST, 'index.html');
  const clean = route.replace(/^\/+|\/+$/g, '');
  return path.join(DIST, clean + '.html');
}

const sitemapIndex = path.join(PUBLIC, 'sitemap.xml');
if (!fs.existsSync(sitemapIndex)) {
  fail('public/sitemap.xml is missing');
} else {
  const children = parseLocs(fs.readFileSync(sitemapIndex, 'utf8'));
  if (children.length === 0) fail('sitemap index has no children');
  const urls = [];
  for (const child of children) {
    if (!child.startsWith(`${SITE}/sitemaps/`)) {
      fail(`sitemap index points outside /sitemaps/: ${child}`);
      continue;
    }
    const shard = path.join(PUBLIC, child.slice(SITE.length + 1));
    if (!fs.existsSync(shard)) {
      fail(`sitemap shard missing on disk: ${child}`);
      continue;
    }
    urls.push(...parseLocs(fs.readFileSync(shard, 'utf8')));
  }

  const unique = new Set();
  for (const url of urls) {
    if (unique.has(url)) {
      fail(`duplicate sitemap URL: ${url}`);
      continue;
    }
    unique.add(url);
    const file = fileForSitemapUrl(url);
    if (!file || !fs.existsSync(file)) {
      fail(`sitemap URL has no prerendered document: ${url}`);
      continue;
    }
    if (url.endsWith('/app.html')) {
      fail(`utility page must not be in the sitemap: ${url}`);
    }
    if (
      /\/(login|signup|history|profile|settings|lists|auth\/|sync\/callback)/.test(
        url,
      )
    ) {
      fail(`noindex/private route must not be in the sitemap: ${url}`);
    }
  }

  const sitemapped = unique.size;
  console.log(`Sitemap: ${children.length} shards, ${sitemapped} unique URLs`);

  // Spot-check that the high-value hub pages are present.
  for (const required of [
    '/',
    '/series',
    '/movies',
    '/trending',
    '/schedule',
    '/faq',
    '/about',
  ]) {
    if (!unique.has(`${SITE}${required === '/' ? '/' : required}`)) {
      fail(`sitemap is missing required hub page: ${required}`);
    }
  }
}

// ---------------------------------------------------------------------------
// CSP ↔ inline scripts
// ---------------------------------------------------------------------------
const headersFile = path.join(DIST, '_headers');
if (fs.existsSync(headersFile)) {
  const headers = fs.readFileSync(headersFile, 'utf8');
  const hashes = new Set(
    [...headers.matchAll(/'(sha256-[^']+)'/g)].map((match) => match[1]),
  );
  for (const hash of inlineScripts) {
    if (!hashes.has(`sha256-${hash}`)) {
      fail(
        `CSP is missing a hash for an inline script (sha256-${hash}). ` +
          'Run scripts/sync-csp.mjs after prerender.',
      );
    }
  }
}

console.log(
  `Checked ${files.length} HTML documents, ${seenTitles.size} unique titles, ` +
    `${seenDescriptions.size} unique descriptions, ${inlineScripts.size} inline scripts.`,
);

if (warnings.length > 0) {
  console.warn(`\n${warnings.length} warning(s):`);
  for (const message of warnings.slice(0, 40)) console.warn(`  - ${message}`);
  if (warnings.length > 40) console.warn(`  …and ${warnings.length - 40} more`);
}

if (errors.length > 0) {
  console.error(`\nSEO verification FAILED — ${errors.length} error(s):`);
  for (const message of errors.slice(0, 60)) console.error(`  - ${message}`);
  if (errors.length > 60) console.error(`  …and ${errors.length - 60} more`);
  process.exit(1);
}

console.log('SEO verification passed.');
