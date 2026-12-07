/* eslint-disable no-restricted-globals */
// 3-Tier Isolated Service Worker Cache for Incremental Hot Pre-Cache Updates
const SHELL_CACHE = 'sticker-shell-v1';
const CHUNKS_CACHE = 'sticker-chunks-v1';
const MEDIA_CACHE = 'sticker-media-v1';
const META_CACHE = 'sticker-meta-v1';
const ASSET_HASHES_KEY = '/__meta__/asset-hashes.json';

const VALID_CACHES = new Set([SHELL_CACHE, CHUNKS_CACHE, MEDIA_CACHE, META_CACHE]);

function getBasePath() {
  const scopeUrl = new URL(self.registration.scope);
  return scopeUrl.pathname.endsWith('/')
    ? scopeUrl.pathname
    : `${scopeUrl.pathname}/`;
}

function isVersionManifestRequest(url) {
  return url.pathname.endsWith('/version.json') || url.pathname === '/version.json';
}

function isImmutableChunkRequest(url) {
  return /\/assets\/[^/]+-[A-Za-z0-9_-]{6,}\.(js|css)$/.test(url.pathname);
}

function isMediaOrLevelAsset(url) {
  return /\.(webp|png|jpg|jpeg|svg|avif|ogg|m4a|mp3|woff2|webmanifest)$/.test(
    url.pathname
  ) || /\/levels\/.+\.json$/.test(url.pathname);
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => !VALID_CACHES.has(key))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function networkFirstShell(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request, { cache: 'no-cache' });
    if (response && response.ok) {
      await cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    const baseShell = await cache.match(getBasePath());
    if (baseShell) return baseShell;
    throw new Error('Offline and no cached shell available');
  }
}

async function cacheFirstForever(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) {
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache version.json so updates are detected immediately
  if (isVersionManifestRequest(url)) {
    event.respondWith(fetch(request, { cache: 'no-store' }));
    return;
  }

  // Tier 1: Shell HTML / navigation -> Network-First
  if (
    request.mode === 'navigate' ||
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('/index.html')
  ) {
    event.respondWith(networkFirstShell(request));
    return;
  }

  // Tier 2: Content-hashed JS/CSS chunks -> Cache-First forever
  if (isImmutableChunkRequest(url)) {
    event.respondWith(cacheFirstForever(request, CHUNKS_CACHE));
    return;
  }

  // Tier 3: Persistent media & level assets -> Cache-First forever across code-only updates
  if (isMediaOrLevelAsset(url)) {
    event.respondWith(cacheFirstForever(request, MEDIA_CACHE));
  }
});

async function readStoredAssetHashes() {
  const metaCache = await caches.open(META_CACHE);
  const resp = await metaCache.match(ASSET_HASHES_KEY);
  if (!resp) return {};
  try {
    return await resp.json();
  } catch {
    return {};
  }
}

async function writeStoredAssetHashes(hashes) {
  const metaCache = await caches.open(META_CACHE);
  await metaCache.put(
    ASSET_HASHES_KEY,
    new Response(JSON.stringify(hashes), {
      headers: { 'Content-Type': 'application/json' },
    })
  );
}

function extractEntryChunkUrls(htmlText, baseUrl) {
  const urls = new Set();
  const attrRegex = /(?:src|href)=["']([^"']*assets\/[^"']+\.(?:js|css))["']/g;
  let match = attrRegex.exec(htmlText);
  while (match !== null) {
    try {
      urls.add(new URL(match[1], baseUrl).href);
    } catch {
      // Ignore malformed relative URLs
    }
    match = attrRegex.exec(htmlText);
  }
  return Array.from(urls);
}

async function syncDeltaUpdate(versionPayload) {
  const basePath = getBasePath();
  const baseUrl = new URL(basePath, self.location.origin).href;

  // 1. Pre-fetch fresh index.html and warm only missing hashed entry chunks
  try {
    const shellCache = await caches.open(SHELL_CACHE);
    const indexResp = await fetch(baseUrl, { cache: 'no-store' });
    if (indexResp && indexResp.ok) {
      const htmlText = await indexResp.clone().text();
      await shellCache.put(new Request(baseUrl), indexResp.clone());
      await shellCache.put(
        new Request(new URL('index.html', baseUrl).href),
        indexResp.clone()
      );

      const chunkUrls = extractEntryChunkUrls(htmlText, baseUrl);
      const chunksCache = await caches.open(CHUNKS_CACHE);
      await Promise.all(
        chunkUrls.map(async (chunkUrl) => {
          const existing = await chunksCache.match(chunkUrl);
          if (!existing) {
            const resp = await fetch(chunkUrl);
            if (resp && resp.ok) {
              await chunksCache.put(chunkUrl, resp);
            }
          }
        })
      );
    }
  } catch {
    // Best-effort shell/chunk pre-warm
  }

  // 2. Compare assetHashes and selectively refresh ONLY changed media URLs
  const remoteHashes =
    versionPayload &&
    typeof versionPayload.assetHashes === 'object' &&
    versionPayload.assetHashes !== null
      ? versionPayload.assetHashes
      : {};
  const prevHashes = await readStoredAssetHashes();
  const mediaCache = await caches.open(MEDIA_CACHE);

  const changedRelPaths = [];
  for (const [relPath, hash] of Object.entries(remoteHashes)) {
    if (prevHashes[relPath] !== hash) {
      changedRelPaths.push(relPath);
    }
  }

  const removedRelPaths = Object.keys(prevHashes).filter(
    (relPath) => !(relPath in remoteHashes)
  );

  await Promise.all(
    removedRelPaths.map(async (relPath) => {
      const fullUrl = new URL(relPath, baseUrl).href;
      await mediaCache.delete(fullUrl);
    })
  );

  await Promise.all(
    changedRelPaths.map(async (relPath) => {
      const fullUrl = new URL(relPath, baseUrl).href;
      const wasCached = await mediaCache.match(fullUrl);
      // Refresh if previously cached or if it is a small level manifest/config
      if (wasCached || relPath.endsWith('.json')) {
        try {
          const resp = await fetch(fullUrl, { cache: 'reload' });
          if (resp && resp.ok) {
            await mediaCache.put(fullUrl, resp);
          }
        } catch {
          // Ignore transient offline errors
        }
      }
    })
  );

  await writeStoredAssetHashes(remoteHashes);
}

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'SYNC_DELTA') return;

  const replyPort = event.ports && event.ports[0];
  event.waitUntil(
    syncDeltaUpdate(data.payload)
      .then(() => {
        if (replyPort) replyPort.postMessage({ ok: true });
      })
      .catch(() => {
        if (replyPort) replyPort.postMessage({ ok: false });
      })
  );
});
