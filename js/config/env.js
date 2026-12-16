/**
 * @fileoverview Configuració d'entorn activa per al desplegament de Guaita31T.
 * Separada del codi font base (`js/config/supabase-config.js`) per facilitar auditories
 * i canvis d'entorn (Desenvolupament / Pilot DIBA / Producció) sense tocar la lògica.
 * Conté exclusivament la URL i la clau pública publishable (protegida per RLS a Supabase).
 * @project Guaita31T
 * @module config/env
 * @version 3.4.2
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

globalThis.__GUAITA31T_ENV__ = {
  supabaseUrl: 'https://ztqkgkmemfmnvjflraao.supabase.co',
  supabaseAnonKey: 'sb_publishable_S3eMO8TSdCOOP3hI3b127w_oeJMGGH2',
  photoBucket: 'sightings-photos',
  signedUrlTtlSeconds: 3600,
  featureFlags: {
    citizenPortalEnabled: false,
    citizenEdgeFunctionName: 'submit-citizen-sighting',
    staffAdminEdgeFunctionName: 'manage-staff-users'
  }
};
