/**
 * @fileoverview Detecció automàtica del terme municipal del focus triangulat
 * amb memòria cau per quadrícula UTM de 100 m, consulta primària PostGIS RPC (EPSG:25831),
 * fallback oficial al Geocodificador Invers de l'ICGC i tolerància total al mode offline.
 * @project Guaita31T
 * @module services/geocoder-service
 * @version 3.3.1
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
 */

import { hasSupabaseCredentials } from '../config/supabase-config.js';
import { getSupabaseClient } from './auth-service.js';

const CACHE_STORAGE_KEY = 'guaita31t_municipality_cache_v1';
const ICGC_REVERSE_URL = 'https://eines.icgc.cat/geocodificador/invers';
const ICGC_TIMEOUT_MS = 4000;

const memCache = new Map();
const inflight = new Map();

function loadPersistentCache() {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === 'object' && v.municipality) {
        memCache.set(k, v);
      }
    }
  } catch {
    // Ignora errors de localStorage
  }
}

function persistCache() {
  try {
    if (typeof localStorage === 'undefined') return;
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

function cleanText(val) {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function resolveViaPostgisRpc(utmX, utmY) {
  try {
    if (!hasSupabaseCredentials()) return null;
    const sb = getSupabaseClient();
    if (!sb || typeof sb.rpc !== 'function') return null;

    const { data, error } = await sb.rpc('get_municipi_by_utm31t', {
      p_utm_x: utmX,
      p_utm_y: utmY
    });

    if (error || !data) return null;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row !== 'object') return null;

    const municipality = cleanText(row.municipality);
    if (!municipality) return null;

    const comarca = cleanText(row.comarca);
    return { municipality, comarca, placeRef: null };
  } catch {
    return null;
  }
}

async function resolveViaIcgcReverse(lat, lon) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ICGC_TIMEOUT_MS);
  try {
    const url = `${ICGC_REVERSE_URL}?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&layers=tops&size=1`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) return null;

    const data = await res.json();
    const feature = Array.isArray(data?.features) ? data.features[0] : null;
    const props = feature?.properties;
    if (!props || typeof props !== 'object') return null;

    const tipus = cleanText(props.tipus);
    const nom = cleanText(props.nom);
    const etiqueta = cleanText(props.etiqueta);

    const municipality =
      cleanText(props.municipi) ||
      cleanText(props.nomMunicipi) ||
      cleanText(props.nom_municipi) ||
      (tipus && /municipi/i.test(tipus) ? nom : null);

    if (!municipality) return null;

    const comarca =
      cleanText(props.comarca) ||
      cleanText(props.nomComarca) ||
      cleanText(props.nom_comarca) ||
      null;

    const placeRef = nom && nom !== municipality ? nom : etiqueta && etiqueta !== municipality ? etiqueta : null;

    return { municipality, comarca, placeRef };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function getCachedMunicipality(utmX, utmY) {
  if (!Number.isFinite(utmX) || !Number.isFinite(utmY)) return null;
  return memCache.get(buildGridKey(utmX, utmY)) || null;
}

/**
 * Resol el terme municipal (i comarca/topònim) per a un punt triangulat:
 * 1. Cau local per quadrícula UTM de 100 m (localStorage + memòria).
 * 2. RPC nativa PostGIS a Supabase (`get_municipi_by_utm31t` en EPSG:25831).
 * 3. Fallback oficial al Geocodificador Invers de l'ICGC (timeout 4 s).
 * Retorna null silenciosament en mode offline o si cap servei respon.
 */
export async function resolveMunicipality(lat, lon, utmX, utmY) {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    !Number.isFinite(utmX) ||
    !Number.isFinite(utmY)
  ) {
    return null;
  }

  const key = buildGridKey(utmX, utmY);
  if (memCache.has(key)) return memCache.get(key);
  if (typeof navigator !== 'undefined' && !navigator.onLine) return null;
  if (inflight.has(key)) return inflight.get(key);

  const promise = (async () => {
    try {
      let info = await resolveViaPostgisRpc(utmX, utmY);
      if (!info) {
        info = await resolveViaIcgcReverse(lat, lon);
      }
      if (!info || !info.municipality) return null;

      memCache.set(key, info);
      persistCache();
      return info;
    } catch {
      return null;
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, promise);
  return promise;
}
