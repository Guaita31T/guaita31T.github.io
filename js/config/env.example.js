/**
 * @fileoverview Plantilla de configuració d'entorn de Guaita31T (sense credencials).
 * Copia aquest fitxer a `js/config/env.js` i omple la URL i la clau pública (anon/publishable)
 * del teu projecte Supabase. Si `supabaseUrl` o `supabaseAnonKey` queden buits, l'aplicació
 * arrenca automàticament en Mode Simulador Local sense backend.
 *
 * IMPORTANT: No introdueixis MAI una clau `service_role` en aquest fitxer client.
 * @project Guaita31T
 * @module config/env.example
 * @version 3.3.1
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
 */

globalThis.__GUAITA31T_ENV__ = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  photoBucket: 'sightings-photos',
  signedUrlTtlSeconds: 3600,
  featureFlags: {
    // Desactivat per defecte per a desplegaments 100% interns (PVI / PICFOR / Administració)
    citizenPortalEnabled: false,
    // Opcional (si citizenPortalEnabled = true): ex. 'submit-citizen-sighting'
    citizenEdgeFunctionName: '',
    // Edge Function per a altes, baixes i importació massiva CSV d'usuaris des de Coordinació
    staffAdminEdgeFunctionName: 'manage-staff-users'
  }
};
