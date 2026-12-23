// Service worker: fa que l'app s'obri sense connexió i es pugui instal·lar.
// Quan canviïs fitxers de l'app, puja la VERSION perquè els mòbils agafin la nova versió.
const VERSION = 'v17';
const SHELL_CACHE = 'pg-shell-' + VERSION;
const LIB_CACHE = 'pg-libs-v1';
const TILE_CACHE = 'pg-tiles-v1';
const MAX_TILES = 400;

const SHELL = [
  './',
  'index.html',
  'css/styles.css',
  'js/provinces.js',
  'js/data.js?v=17',
  'js/app.js?v=17',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/favicon-32.png',
];
const LIBS = [
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet.markercluster/1.5.3/MarkerCluster.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet.markercluster/1.5.3/leaflet.markercluster.min.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    await (await caches.open(SHELL_CACHE)).addAll(SHELL);
    try { await (await caches.open(LIB_CACHE)).addAll(LIBS); } catch (e) { /* es tornarà a provar en ús */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = [SHELL_CACHE, LIB_CACHE, TILE_CACHE];
    for (const key of await caches.keys()) if (!keep.includes(key)) await caches.delete(key);
    await self.clients.claim();
  })());
});

async function trimCache(name, max) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

// Xarxa primer (per tenir sempre l'última versió), i la cache si no hi ha connexió
async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req, { cache: 'no-cache' });
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (e) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') return cache.match('index.html');
    throw e;
  }
}

// Cache primer (llibreries amb versió fixa, fonts i mosaics del mapa)
async function cacheFirst(req, cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) { // les respostes opaques no es guarden (ocupen molta quota)
    cache.put(req, res.clone());
    if (maxEntries) trimCache(cacheName, maxEntries);
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Les dades de preus les gestiona l'app (IndexedDB); aquí no s'intercepten
  const API_HOSTS = ['sedeaplicaciones.minetur.gob.es', 'energia.serviciosmin.gob.es'];
  if (API_HOSTS.includes(url.hostname)) return;

  if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(req, SHELL_CACHE));
  } else if (url.hostname === 'tile.openstreetmap.org') {
    event.respondWith(cacheFirst(req, TILE_CACHE, MAX_TILES));
  } else if (url.hostname === 'cdnjs.cloudflare.com' || url.hostname.endsWith('fonts.googleapis.com') || url.hostname.endsWith('fonts.gstatic.com')) {
    event.respondWith(cacheFirst(req, LIB_CACHE));
  }
});
