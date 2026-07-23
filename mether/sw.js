const CACHE_NAME = 'proweather-v1';
const ASSETS = [
    './',
    './index.html',
    './styles.css',
    './script.js'
];

// Install Service Worker
self.addEventListener('install', (e) => {
    e.waitUntil(
        caches.open(CACHE_NAME).then(cache => {
            return cache.addAll(ASSETS);
        })
    );
});

// Fetch from Cache first, then Network
self.addEventListener('fetch', (e) => {
    // Only cache GET requests, ignore API calls (we want fresh weather)
    if (e.request.method !== 'GET' || e.request.url.includes('api.open-meteo.com')) return;

    e.respondWith(
        caches.match(e.request).then(response => {
            return response || fetch(e.request);
        })
    );
});