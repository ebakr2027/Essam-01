import { defineConfig } from 'vite'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// PWA Service Worker Builder Plugin
// Injects exact build version and all hashed assets into dist/sw.js
function pwaServiceWorkerPlugin() {
  let config
  return {
    name: 'pwa-service-worker-plugin',
    configResolved(resolvedConfig) {
      config = resolvedConfig
    },
    closeBundle() {
      if (config.command !== 'build') return

      const distDir = path.resolve(__dirname, 'dist')
      const assetsDir = path.join(distDir, 'assets')
      const iconsDir = path.join(distDir, 'icons')

      const buildTimestamp = Date.now()
      const buildVersion = '1.0.0-' + buildTimestamp

      const assetFiles = fs.existsSync(assetsDir)
        ? fs.readdirSync(assetsDir).filter(f => !f.endsWith('.map')).map(f => './assets/' + f)
        : []

      const iconFiles = fs.existsSync(iconsDir)
        ? fs.readdirSync(iconsDir).map(f => './icons/' + f)
        : []

      const precacheAssets = [
        './',
        './index.html',
        './manifest.webmanifest',
        './favicon.ico',
        './favicon.svg',
        './apple-touch-icon.png',
        ...assetFiles,
        ...iconFiles
      ]

      const swContent = `// Service Worker for مصنع البكر ERP (PWA)
// Automatically generated during build: ${new Date(buildTimestamp).toISOString()}
// Build Version: ${buildVersion}

const CACHE_PREFIX = 'bakr-meat-erp-';
const CACHE_NAME = CACHE_PREFIX + 'v${buildVersion}';

const PRECACHE_ASSETS = ${JSON.stringify(precacheAssets, null, 2)};

// Install: Cache all essential app shell files with exact build hashes
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // If any essential file fails to download, cache.addAll rejects.
      // This prevents activating an incomplete or broken release.
      return cache.addAll(PRECACHE_ASSETS);
    })
  );
});

// Activate: Delete ONLY caches belonging to this app (matching prefix) and not current version
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) {
            console.log('[SW] Cleaned old app cache:', key);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Message listener for skipWaiting trigger from update prompt
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Fetch: Secure static asset caching without touching user data or API calls
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (!url.protocol.startsWith('http')) return;

  // 1. Navigation requests (HTML documents)
  // Network first with cache fallback for offline PWA startup
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          return (await cache.match(request)) ||
                 (await cache.match('./index.html')) ||
                 (await cache.match('./'));
        })
    );
    return;
  }

  // 2. Static assets (Vite JS/CSS bundles, fonts, icons)
  const isStatic =
    url.pathname.includes('/assets/') ||
    url.pathname.includes('/icons/') ||
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('fonts.gstatic.com') ||
    request.destination === 'style' ||
    request.destination === 'script' ||
    request.destination === 'font' ||
    request.destination === 'image';

  if (isStatic) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        if (cachedResponse) {
          // Serve immediately from cache, fetch update in background
          fetch(request).then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              caches.open(CACHE_NAME).then((cache) => cache.put(request, networkResponse));
            }
          }).catch(() => {});
          return cachedResponse;
        }

        return fetch(request).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return networkResponse;
        });
      })
    );
  }
});
`

      fs.writeFileSync(path.join(distDir, 'sw.js'), swContent.trim() + '\n', 'utf-8')
      console.log(`[PWA Plugin] Generated dist/sw.js with ${precacheAssets.length} precached assets (Version: ${buildVersion})`)
    }
  }
}

function apiServerPlugin() {
  return {
    name: 'api-server-plugin',
    async configureServer(server) {
      const { handleApiRequest } = await import('./server/api.js')
      const { initDb } = await import('./server/db.js')
      initDb()
      server.middlewares.use((req, res, next) => {
        handleApiRequest(req, res, next)
      })
    },
    async configurePreviewServer(server) {
      const { handleApiRequest } = await import('./server/api.js')
      const { initDb } = await import('./server/db.js')
      initDb()
      server.middlewares.use((req, res, next) => {
        handleApiRequest(req, res, next)
      })
    }
  }
}

export default defineConfig({
  // Configurable base URL: supports root '/', subpaths (e.g. '/meat-factory/'), or relative './' (default)
  base: process.env.VITE_BASE_URL || './',
  server: {
    host: '127.0.0.1',
    port: 5173,
    // strictPort: false allows Vite to automatically switch to the next available port if 5173 is busy
    strictPort: false
  },
  plugins: [
    apiServerPlugin(),
    pwaServiceWorkerPlugin()
  ]
})
