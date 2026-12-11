/**
 * @fileoverview Configuració del backend Supabase. Si url o anonKey estan buits,
 * Guaita31T arrenca automàticament en Mode Simulador DIBA sense servidor.
 * @project Guaita31T
 * @module config/supabase-config
 * @version 2.0.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

export const SUPABASE_CONFIG = {
  // Omple aquests dos camps amb els valors de Supabase -> Project Settings -> API
  url: 'https://ztqkgkmemfmnvjflraao.supabase.co',
  anonKey: 'https://ztqkgkmemfmnvjflraao.supabase.co/rest/v1/',
  photoBucket: 'sightings-photos',
  signedUrlTtlSeconds: 3600
};

export function hasSupabaseCredentials() {
  return Boolean(SUPABASE_CONFIG.url && SUPABASE_CONFIG.anonKey && typeof window.supabase !== 'undefined');
}
