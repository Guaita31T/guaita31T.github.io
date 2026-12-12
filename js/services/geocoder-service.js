/**
 * @fileoverview Detecció automàtica del terme municipal del focus triangulat
 * amb memòria cau per quadrícula UTM de 100 m i tolerància total al mode offline.
 * @project Guaita31T
 * @module services/geocoder-service
 * @version 2.6.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

const CACHE_STORAGE_KEY = 'guaita31t_municipality_cache_v1';
const memCache = new Map();
const inflight = new Map();

function loadPersistentCache() {
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    for (const [k, v] of Object.entries(parsed)) {
      memCache.set(k, v);
    }
  } catch {
    // Ignora errors de localStorage
  }
}

function persistCache() {
  try {
    const entries = Array.from(memCache.entries()).slice(-120);
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignora errors de quota
  }
}

loadPersistentCache();

function buildGridKey(utmX, utmY) {
  return `${Math.round(utmX / 100)}_${Math.round(utmY / 100)}`;
}

export function getCachedMunicipality(utmX, utmY) {
  if (utmX == null || utmY == null) return null;
  return memCache.get(buildGridKey(utmX, utmY)) || null;
}

/**
 * Resol el terme municipal (i referència de comarca/zona) per a un punt triangulat.
 * Retorna null silenciosament en mode offline o si el servei no respon en 4 segons.
 */
export async function resolveMunicipality(lat, lon, utmX, utmY) {
  if (lat == null || lon == null || utmX == null || utmY == null) return null;
  const key = buildGridKey(utmX, utmY);
  if (memCache.has(key)) return memCache.get(key);
  if (!navigator.onLine) return null;
  if (inflight.has(key)) return inflight.get(key);

  const promise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&zoom=14&addressdetails=1&accept-language=ca`;
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) return null;
      const data = await res.json();
      const addr = data?.address || {};
      const municipality =
        addr.municipality ||
        addr.city ||
        addr.town ||
        addr.village ||
        addr.hamlet ||
        null;
      const comarca = addr.county || addr.state_district || null;
      const placeRef = addr.natural || addr.suburb || addr.road || null;

      if (!municipality) return null;
      const info = { municipality, comarca, placeRef };
      memCache.set(key, info);
      persistCache();
      return info;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      inflight.delete(key);
    }
  })();

  inflight.set(key, promise);
  return promise;
}
