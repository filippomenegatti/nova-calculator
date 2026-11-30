/* Offline-first PWA. All code and data remain on the device. */
const CACHE_NAME = 'nova-calculator-pwa-v3';
const APP_FILES = [
  './', './index.html', './styles.css', './engine.mjs', './app.mjs',
  './manifest.webmanifest', './favicon.svg', './icon-192.png', './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_FILES.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((name) => name.startsWith('nova-calculator-pwa-') && name !== CACHE_NAME)
        .map((name) => caches.delete(name))
    )).then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  // Network-first keeps HTML, CSS and JS in sync after an update; the cache is the offline fallback.
  event.respondWith(
    fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
      }
      return response;
    }).catch(async () => (await caches.match(request))
      || (request.mode === 'navigate' && await caches.match('./index.html'))
      || Response.error())
  );
});
