import { defineConfig, loadEnv, UserConfigExport, ConfigEnv } from 'vite';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// This is a TypeScript Vite Config file.
// Comments are retained from both original configurations for clarity.
export default ({ mode }: ConfigEnv): UserConfigExport => {
  // Load environment variables and merge them with process.env
  // You can access Vite specific env variables here like VITE_NAME using process.env.VITE_NAME
  process.env = { ...process.env, ...loadEnv(mode, process.cwd(), '') };

  // The backend gates on the Aniraku Origin/Referer + a browser UA. A
  // browser cannot set those on a cross-origin request, so the dev server
  // rewrites them here and keeps every call same-origin.
  const SITE_ORIGIN = 'https://www.aniraku.tech';
  const BROWSER_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  const BACKEND_TARGET = (
    process.env.VITE_BACKEND_ORIGIN ||
    process.env.BACKEND_ORIGIN ||
    'https://api.aniraku.tech'
  ).replace(/\/+$/, '');
  const GRAPHQL_TARGET = (
    process.env.VITE_GRAPHQL_ORIGIN || 'https://graphql.aniraku.tech'
  ).replace(/\/+$/, '');

  // Metadata fans out in bursts (hero + rails + tabs). Keep-alive reuses the
  // TLS connection to the backend instead of paying a handshake per query.
  const keepAliveAgent = (target: string) =>
    target.startsWith('https:')
      ? new HttpsAgent({ keepAlive: true, maxSockets: 16 })
      : new HttpAgent({ keepAlive: true, maxSockets: 16 });

  const applyBackendHeaders = (proxyReq: any) => {
    proxyReq.setHeader('origin', SITE_ORIGIN);
    proxyReq.setHeader('referer', `${SITE_ORIGIN}/`);
    proxyReq.setHeader('accept', 'application/json');
    proxyReq.setHeader('accept-encoding', 'identity');
    proxyReq.setHeader('user-agent', BROWSER_UA);
    if (process.env.BACKEND_INTERNAL_TOKEN) {
      proxyReq.setHeader(
        'x-aniraku-internal',
        process.env.BACKEND_INTERNAL_TOKEN,
      );
    }
  };

  const backendProxy = (target: string, timeout = 45_000) => ({
    target,
    changeOrigin: true,
    agent: keepAliveAgent(target),
    timeout,
    proxyTimeout: timeout,
    configure(proxy: any) {
      proxy.on('proxyReq', applyBackendHeaders);
    },
  });

  // Unique per build. The client compares this with localStorage and clears
  // ephemeral caches when a new deployment boots. The service worker is
  // stamped with the same value (plugin below) and swaps an open tab over to
  // the new build by comparing the two.
  const BUILD_ID = Date.now().toString(36);

  return defineConfig({
    define: {
      __BUILD_ID__: JSON.stringify(BUILD_ID),
    },
    plugins: [
      react(), // Using React plugin from Vite
      // Aniraku dev-server plugin: same-origin /health for local dev
      // (production serves it from server/server.ts)
      {
        name: 'aniraku-health-endpoint',
        configureServer(server) {
          server.middlewares.use('/health', (_req, res) => {
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                status: 'ok',
                timestamp: new Date().toISOString(),
                version: '1.14.2',
              }),
            );
          });
        },
      },
      // Cloudflare Rocket Loader rewrites and defers every square-bracket
      // script tag unless it opts out with data-cfasync="false". On the live
      // zone that turned the module entry into a deferred loader hop and
      // delayed boot on every device; mark every script (inline + built
      // module) as opted out. Prerender copies this base document, so every
      // route inherits the attribute.
      {
        name: 'aniraku-cfasync-opt-out',
        apply: 'build',
        transformIndexHtml: {
          order: 'post',
          handler(html: string) {
            return html.replace(
              /<script(?![^>]*\bdata-cfasync\b)/g,
              '<script data-cfasync="false"',
            );
          },
        },
      },
      // Stamps the service worker with the build it ships with, for
      // public/sw-recovery.js.
      {
        name: 'aniraku-sw-build-stamp',
        apply: 'build',
        generateBundle() {
          this.emitFile({
            type: 'asset',
            // Carries the build in its URL, so no cache can hand a new
            // worker an older stamp.
            fileName: `sw-build-${BUILD_ID}.js`,
            source: `self.__ANIRAKU_BUILD = ${JSON.stringify(BUILD_ID)};\n`,
          });
        },
      },
      // Service worker + PWA registration (/sw.js + registerSW.js)
      VitePWA({
        registerType: 'autoUpdate',
        // Registration lives in public/registerSW.js so it can pass
        // updateViaCache: 'none' — update checks must bypass the HTTP cache.
        injectRegister: null,
        filename: 'sw.js', // live registers '/sw.js' with scope '/'
        manifest: false, // public/manifest.json is hand-maintained (Aniraku branding)
        workbox: {
          // Precache the SHELL (css/fonts/svg) and no HTML. Precaching every
          // JS chunk made a first visit download ~2.5MB of lazy player code
          // in the background, competing with the page's own API calls and
          // images on slow connections. Lazy chunks are runtime-cached
          // CacheFirst instead — they're content-hashed immutable URLs, so
          // a cache hit is always correct.
          //
          // index.html is left out on purpose. The worker answers a request
          // for any precached file from its own copy before the routes below
          // are consulted, and it reads `/` as `/index.html`. With the page
          // precached, the first visit after a deployment was handed the
          // previous version's page by the old worker: the old UI first, then
          // a reload, whatever the connection. Offline, the page comes from
          // the last good copy the navigation route kept instead.
          // Decorative player fonts (Homemade Apple / Butterfly Kids, 123 KB)
          // are only needed inside the Watch player's subtitle settings; skip
          // them in the install-time precache so first visits on mobile don't
          // fetch them. They are runtime-cached CacheFirst like other assets.
          globPatterns: ['**/*.{css,woff2,svg}'],
          globIgnores: [
            '**/Homemade-Apple-*.woff2',
            '**/Butterfly-Kids-*.woff2',
          ],
          // Navigation must always try the network first. The old
          // navigateFallback served the precached index before the network,
          // so after a deployment an old cached index could point at deleted
          // hashed chunks — a white screen, especially on iOS Safari/PWA
          // where service-worker updates can lag. NetworkFirst keeps the
          // deployed shell fresh and falls back to the last good document
          // only when the network is unavailable. The wait is long enough
          // that a slow connection still gets the deployed page rather than
          // the previous one: showing that first is what made the site look
          // out of date until it reloaded.
          cleanupOutdatedCaches: true,
          // Swaps already-open tabs over to the new build once per
          // deployment — only the ones still running the previous build,
          // plus any left blank on a page whose files the deploy deleted.
          importScripts: [`/sw-build-${BUILD_ID}.js`, '/sw-recovery.js'],
          // Disable the plugin's default navigation route. A precached
          // index.html is served before the network after a deploy and can
          // point at deleted hashed chunks — the iOS blank-screen failure.
          // Navigation is handled by the NetworkFirst route below.
          navigateFallback: null as unknown as string,
          runtimeCaching: [
            {
              urlPattern: ({ request }: { request: Request }) =>
                request.mode === 'navigate',
              handler: 'NetworkFirst',
              options: {
                cacheName: 'aniraku-documents-v2',
                // 20s blocked repeat visits on slow mobile networks until the
                // network gave up. After 3.5s the cached document paints and
                // the network response refreshes it in the background.
                networkTimeoutSeconds: 3.5,
                expiration: { maxEntries: 30 },
                cacheableResponse: { statuses: [200] },
              },
            },
            {
              urlPattern: ({ url }: { url: URL }) =>
                url.pathname.startsWith('/assets/') ||
                url.pathname === '/registerSW.js',
              handler: 'CacheFirst',
              options: {
                cacheName: 'aniraku-assets',
                expiration: { maxEntries: 80, maxAgeSeconds: 365 * 24 * 60 * 60 },
                cacheableResponse: { statuses: [200] },
              },
            },
          ],
          // Take control ASAP: without clientsClaim, tabs opened before a
          // deploy keep running the old bundle for hours (SPA navigation
          // never reloads), so stale code keeps reading/writing stale
          // shapes. skipWaiting activates the new worker immediately,
          // clientsClaim hands existing tabs over on next navigation.
          skipWaiting: true,
          clientsClaim: true,
        },
      }),
    ],

    build: {
      chunkSizeWarningLimit: 2000, // Control the size before showing a warning for chunk size
      outDir: 'dist', // Specify your desired output directory
      // Vite's modern default can emit syntax newer than older iPhones
      // accept; a blank page on every route is the usual symptom. Target
      // Safari 14 (iOS 14+) so the entry bundle parses on older iOS Safari.
      target: 'safari14',
      cssTarget: 'safari14',
      rollupOptions: {
        output: {
          // Vite 8 / Rolldown: advancedChunks replaces the old
          // manualChunks map. Keep React in its own long-lived chunk.
          advancedChunks: {
            groups: [
              {
                name: 'vendor',
                test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              },
            ],
          },
        } as any,
      },
    },

    server: {
    // Same-origin API in dev: mirrors the production rewrite. The backend
    // origin is a local secret (.env — gitignored), never a repo literal.
    // Prefer VITE_BACKEND_ORIGIN, then the backend-side BACKEND_ORIGIN, then
    // the deployed API. When the backend enforces the shared internal token,
    // dev forwards it from the same .env.
    proxy: {
      // Playback + server pools must stay on the SAME backend that minted
      // the opaque k-links, or the media shield cannot decrypt them.
      '/api/v1/proxy': backendProxy(BACKEND_TARGET, 90_000),
      '/api/v1/stream': backendProxy(BACKEND_TARGET, 90_000),
      '/api/v1/servers': backendProxy(BACKEND_TARGET, 90_000),
      // AniList metadata mirror: the host gates on the Aniraku Origin and a
      // browser UA, neither of which a browser can set on a cross-origin
      // request. Proxy same-origin and add them here.
      '/api/v1/graphql': backendProxy(GRAPHQL_TARGET, 15_000),
      // Metadata JSON (episodes, info, search) from the deployed API.
      '/api/v1': backendProxy(BACKEND_TARGET),
      '/health': backendProxy(BACKEND_TARGET, 10_000),
    },
      port: parseInt(process.env.VITE_PORT || '3000'), // Dev on :3000 (Aniraku CORS allowlist)
      open: true, // Automatically open the default browser when starting the server
      cors: true,
    },
    preview: {
      port: parseInt(process.env.VITE_PORT || '3000'),
    },
  });
};
