/**
 * @fileoverview Service Worker de Guaita31T: App Shell offline i memòria cau de tessel·les ICGC/OSM.
 * @project Guaita31T
 * @module sw
 * @version 3.4.2
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

const SHELL_CACHE = 'guaita31t-shell-v3.4.2-fix1';
const TILES_CACHE = 'guaita31t-tiles-v3.4.2';
const MAX_TILES_CACHED = 900;

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './assets/icons/icon-192.svg',
  './assets/icons/icon-512.svg',
  './assets/icons/icon-180.png',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './vendor/leaflet/leaflet.css',
  './vendor/leaflet/leaflet.js',
  './vendor/supabase/supabase.min.js',
  './css/tokens.css',
  './css/layout.css',
  './css/components.css',
  './css/hud.css',
  './js/app.js',
  './js/config/env.js',
  './js/config/supabase-config.js',
  './js/core/geo-math.js',
  './js/core/state.js',
  './js/core/i18n.js',
  './js/core/labels.js',
  './js/locales/ca.json',
  './js/data/towers-catalog.js',
  './js/hardware/geo-sensor.js',
  './js/hardware/compass-hud.js',
  './js/map/map-engine.js',
  './js/map/offline-radar.js',
  './js/map/terrain-3d.js',
  './js/services/auth-service.js',
  './js/services/audio-alert.js',
  './js/services/pwa-install.js',
  './js/services/storage-offline.js',
  './js/services/sync-service.js',
  './js/services/simulator.js',
  './js/services/export-service.js',
  './js/services/geocoder-service.js',
  './js/ui/auth-modal.js',
  './js/ui/confirm-overlay.js',
  './js/utils/qr-svg.js',
  './js/utils/sanitize.js',
  './js/utils/xlsx-reader.js',
  './assets/templates/guaita31t_plantilla_personal.xlsx',
  './js/ui/coord-modals.js',
  './js/ui/demo-tour.js',
  './js/ui/coord-view.js',
  './js/ui/field-view.js',
  './js/ui/focus-view.js',
  './js/ui/citizen-view.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(APP_SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== SHELL_CACHE && k !== TILES_CACHE)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

async function trimTileCache() {
  const cache = await caches.open(TILES_CACHE);
  const keys = await cache.keys();
  if (keys.length > MAX_TILES_CACHED) {
    const removeCount = keys.length - MAX_TILES_CACHED;
    await Promise.all(keys.slice(0, removeCount).map((req) => cache.delete(req)));
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // No interceptar crides API/Realtime/Storage de Supabase, Geocodificador ICGC ni WMS dinàmics
  if (url.hostname.includes('supabase.co') || url.hostname.includes('supabase.in') || url.hostname.includes('eines.icgc.cat') || url.hostname.includes('catastro.meh.es') || url.pathname.includes('/divisions-administratives/wms')) {
    return;
  }

  const isMapTile =
    url.hostname.includes('geoserveis.icgc.cat') ||
    url.hostname.includes('tile.openstreetmap.org') ||
    url.hostname.includes('elevation-tiles-prod');

  if (isMapTile) {
    event.respondWith(
      caches.open(TILES_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const networkRes = await fetch(request);
          if (networkRes && networkRes.ok) {
            cache.put(request, networkRes.clone());
            trimTileCache();
          }
          return networkRes;
        } catch {
          return new Response('', { status: 504, statusText: 'Offline Tile' });
        }
      })
    );
    return;
  }

  event.respondWith(
    caches.match(request, { ignoreSearch: request.mode === 'navigate' }).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((networkRes) => {
          if (networkRes && networkRes.ok && url.origin === self.location.origin) {
            const copy = networkRes.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
          }
          return networkRes;
        })
        .catch(() =>
          request.mode === 'navigate'
            ? caches.match('./index.html')
            : new Response('', { status: 503, statusText: 'Offline' })
        );
    })
  );
});
