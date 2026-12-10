import { defineConfig, loadEnv, UserConfigExport, ConfigEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// This is a TypeScript Vite Config file.
// Comments are retained from both original configurations for clarity.
export default ({ mode }: ConfigEnv): UserConfigExport => {
  // Load environment variables and merge them with process.env
  // You can access Vite specific env variables here like VITE_NAME using process.env.VITE_NAME
  process.env = { ...process.env, ...loadEnv(mode, process.cwd(), '') };

  const localPlaybackProxy = () => {
    const target =
      process.env.VITE_PLAYBACK_ORIGIN || 'http://127.0.0.1:8787';
    return {
      target,
      changeOrigin: true,
      configure(proxy: any) {
        proxy.on('proxyReq', (proxyReq: any) => {
          proxyReq.setHeader('origin', target);
          proxyReq.setHeader('referer', `${target}/`);
        });
      },
    };
  };

  return defineConfig({
    // Unique per build. The client compares this with localStorage and
    // clears ephemeral caches when a new deployment boots.
    define: {
      __BUILD_ID__: JSON.stringify(Date.now().toString(36)),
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
      // Service worker + PWA registration (/sw.js + registerSW.js)
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: 'script', // emits <script id="vite-plugin-pwa:register-sw" src="/registerSW.js">
        filename: 'sw.js', // live registers '/sw.js' with scope '/'
        manifest: false, // public/manifest.json is hand-maintained (Aniraku branding)
        workbox: {
          // Precache the SHELL only (html/css/fonts/svg). Precaching every
          // JS chunk made a first visit download ~2.5MB of lazy player code
          // in the background, competing with the page's own API calls and
          // images on slow connections. Lazy chunks are runtime-cached
          // CacheFirst instead — they're content-hashed immutable URLs, so
          // a cache hit is always correct.
          globPatterns: ['**/*.{css,html,woff2,svg}'],
          // Navigation must always try the network first. The old
          // navigateFallback served the precached index before the network,
          // so after a deployment an old cached index could point at deleted
          // hashed chunks — a white screen, especially on iOS Safari/PWA
          // where service-worker updates can lag. NetworkFirst keeps the
          // deployed shell fresh and falls back to the last good document
          // only when the network is unavailable.
          cleanupOutdatedCaches: true,
          // Self-heal already-open tabs that are stuck on a precached old
          // index whose hashed chunks no longer exist. The new worker
          // navigates controlled pages once on activation.
          importScripts: ['/sw-recovery.js'],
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
                networkTimeoutSeconds: 4,
                expiration: { maxEntries: 8 },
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
    // a local `wrangler pages dev` on :8787. When the backend enforces the
    // shared internal token, dev forwards it from the same .env.
    proxy: {
      // Playback + server pools must stay on the SAME backend that minted
      // the opaque k-links, or the media shield cannot decrypt them.
      // The API guard compares Origin against the request Host, so the dev
      // proxy must rewrite Host and Origin together (Vite 8 rewrites Host
      // differently from Vite 5; a mismatch is a hard 403).
      '/api/v1/proxy': localPlaybackProxy(),
      '/api/v1/stream': localPlaybackProxy(),
      '/api/v1/servers': localPlaybackProxy(),
      // AniList metadata mirror: the host gates on the Aniraku Origin and a
      // browser UA, neither of which a browser can set on a cross-origin
      // request. Proxy same-origin and add them here.
      '/api/v1/graphql': {
        target: 'https://graphql.aniraku.tech',
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (proxyReq) => {
            proxyReq.setHeader('origin', 'https://www.aniraku.tech');
            proxyReq.setHeader('referer', 'https://www.aniraku.tech/');
            proxyReq.setHeader('accept', 'application/json');
            proxyReq.setHeader('accept-encoding', 'identity');
            proxyReq.setHeader(
              'user-agent',
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            );
          });
        },
      },
      // Metadata JSON from the deployed API — its clean encoding is reliable.
      '/api/v1': {
        target: process.env.VITE_BACKEND_ORIGIN || 'https://www.aniraku.tech',
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (proxyReq) => {
            proxyReq.setHeader('origin', 'https://www.aniraku.tech');
            proxyReq.setHeader('referer', 'https://www.aniraku.tech/');
            proxyReq.setHeader('accept-encoding', 'identity');
            if (process.env.BACKEND_INTERNAL_TOKEN) {
              proxyReq.setHeader(
                'x-aniraku-internal',
                process.env.BACKEND_INTERNAL_TOKEN,
              );
            }
          });
        },
      },
      '/health': {
        target: process.env.VITE_BACKEND_ORIGIN || 'https://www.aniraku.tech',
        changeOrigin: true,
      },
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
