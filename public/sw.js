// マイセカイ レコードチェッカー PWA Service Worker
// ビルド時に __PWA_CACHE_VERSION__ が自動置換され、デプロイ毎に古いApp Shellキャッシュを安全に更新します。
const APP_CACHE_PREFIX = 'mysekai-app-';
const APP_CACHE_NAME = `${APP_CACHE_PREFIX}__PWA_CACHE_VERSION__`;
const IMAGE_CACHE_NAME = 'mysekai-images-v1';
const MAX_IMAGE_CACHE_ENTRIES = 800;

// 最小限のApp Shellのみプリキャッシュ（700枚以上のジャケット画像はRuntime Cacheで段階的に保存）
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(APP_CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(APP_CACHE_PREFIX) && key !== APP_CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

/**
 * 画像キャッシュの上限件数を超えた古いエントリを先頭から削除する
 * @param {Cache} cache
 */
async function trimImageCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_IMAGE_CACHE_ENTRIES) return;
  const excess = keys.length - MAX_IMAGE_CACHE_ENTRIES;
  for (let i = 0; i < excess; i++) {
    await cache.delete(keys[i]);
  }
}

/**
 * 画像アセット（ジャケット・ユニットアイコン等）か判定する
 * @param {string} pathname
 */
function isImageAsset(pathname) {
  return (
    pathname.startsWith('/assets/jackets/') ||
    pathname.startsWith('/assets/units/') ||
    pathname.startsWith('/icons/') ||
    pathname === '/favicon.svg'
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // 外部ドメイン（Vercel Analytics等）やAPIエンドポイントはネットワーク直通
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // 1. ページ遷移（HTML）：Network First（オンライン時は最新データ・新曲を即時取得、オフライン時はキャッシュから起動）
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(APP_CACHE_NAME).then((cache) => cache.put('/index.html', clone));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(APP_CACHE_NAME);
          return (await cache.match('/index.html')) || (await cache.match('/'));
        })
    );
    return;
  }

  // 2. ジャケット・アイコン画像：Cache First（Runtime Cache + 上限件数管理）
  if (isImageAsset(url.pathname)) {
    event.respondWith(
      caches.open(IMAGE_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) {
          cache.put(request, response.clone()).then(() => trimImageCache(cache));
        }
        return response;
      })
    );
    return;
  }

  // 3. Viteハッシュ付き静的アセット（JS/CSS）：Cache First
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(APP_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) {
          cache.put(request, response.clone());
        }
        return response;
      })
    );
  }
});
