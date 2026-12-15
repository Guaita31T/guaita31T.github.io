/**
 * @fileoverview Configuració base desacoblada de Guaita31T i font única de versió (`APP_VERSION`).
 * Llegeix la configuració d'entorn des de `globalThis.__GUAITA31T_ENV__` (carregada per
 * `js/config/env.js`) sense contenir URLs ni claus incrustades al codi font base.
 * Si no hi ha credencials d'entorn, Guaita31T arrenca automàticament en Mode Simulador Local.
 * @project Guaita31T
 * @module config/supabase-config
 * @version 3.3.1
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
 */

export const APP_VERSION = '3.3.1';

const rawEnv =
  typeof globalThis !== 'undefined' &&
  globalThis.__GUAITA31T_ENV__ &&
  typeof globalThis.__GUAITA31T_ENV__ === 'object'
    ? globalThis.__GUAITA31T_ENV__
    : {};

const rawFlags =
  rawEnv.featureFlags && typeof rawEnv.featureFlags === 'object'
    ? rawEnv.featureFlags
    : {};

export const SUPABASE_CONFIG = {
  url: typeof rawEnv.supabaseUrl === 'string' ? rawEnv.supabaseUrl.trim() : '',
  anonKey: typeof rawEnv.supabaseAnonKey === 'string' ? rawEnv.supabaseAnonKey.trim() : '',
  photoBucket:
    typeof rawEnv.photoBucket === 'string' && rawEnv.photoBucket.trim()
      ? rawEnv.photoBucket.trim()
      : 'sightings-photos',
  signedUrlTtlSeconds:
    Number.isFinite(Number(rawEnv.signedUrlTtlSeconds)) && Number(rawEnv.signedUrlTtlSeconds) > 0
      ? Number(rawEnv.signedUrlTtlSeconds)
      : 3600
};

export const FEATURE_FLAGS = {
  // Desactivat per defecte (eina 100% interna PVI / Administració; activable com a mòdul opcional)
  citizenPortalEnabled: rawFlags.citizenPortalEnabled === true,
  // Si s'omple (ex. 'submit-citizen-sighting'), els avisos ciutadans passen per l'Edge Function
  citizenEdgeFunctionName:
    typeof rawFlags.citizenEdgeFunctionName === 'string'
      ? rawFlags.citizenEdgeFunctionName.trim()
      : '',
  // Edge Function administrativa per a altes, baixes i càrrega massiva CSV d'usuaris
  staffAdminEdgeFunctionName:
    typeof rawFlags.staffAdminEdgeFunctionName === 'string' && rawFlags.staffAdminEdgeFunctionName.trim()
      ? rawFlags.staffAdminEdgeFunctionName.trim()
      : 'manage-staff-users'
};

export function hasSupabaseCredentials() {
  return Boolean(
    SUPABASE_CONFIG.url &&
      SUPABASE_CONFIG.anonKey &&
      typeof window !== 'undefined' &&
      typeof window.supabase?.createClient === 'function'
  );
}
