/**
 * @fileoverview Configuració del backend Supabase. Si url o anonKey estan buits,
 * Guaita31T arrenca automàticament en Mode Simulador DIBA sense servidor.
 * @project Guaita31T
 * @module config/supabase-config
 * @version 3.2.11
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

export const SUPABASE_CONFIG = {
  url: 'https://ztqkgkmemfmnvjflraao.supabase.co',
  anonKey: 'sb_publishable_S3eMO8TSdCOOP3hI3b127w_oeJMGGH2',
  photoBucket: 'sightings-photos',
  signedUrlTtlSeconds: 3600
};

export const FEATURE_FLAGS = {
  citizenPortalEnabled: true, // Posar a false per a desplegaments 100% interns (ex. PVI/PICFOR DIBA)
  citizenEdgeFunctionName: '' // Si s'omple (ex. 'submit-citizen-sighting'), els avisos ciutadans passen per l'Edge Function
};

export function hasSupabaseCredentials() {
  return Boolean(SUPABASE_CONFIG.url && SUPABASE_CONFIG.anonKey && typeof window !== 'undefined' && typeof window.supabase?.createClient === 'function');
}
