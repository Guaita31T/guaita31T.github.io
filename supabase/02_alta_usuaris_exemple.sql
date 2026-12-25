-- =============================================================================
-- Guaita31T — Plantilla d'alta individual d'usuaris (Coordinació i Vigilants/Agents)
-- Executa a Supabase -> SQL Editor després de crear cada usuari a Authentication -> Users
-- (amb "Auto Confirm User" marcat).
-- =============================================================================

-- 1. Exemple d'usuari de COORDINACIÓ (accés exclusiu pel botó "Accés Coordinació")
INSERT INTO public.profiles (id, callsign, role, sector_id)
VALUES ('<UUID_COORDINADOR>', 'CECAT', 'coord', 'METRO_NORD')
ON CONFLICT (id) DO UPDATE SET callsign = EXCLUDED.callsign, role = EXCLUDED.role, sector_id = EXCLUDED.sector_id;

-- 2. Exemple d'usuaris individuals de VIGILANT / AGENT (accés pel botó "Accés Agent")
-- Cada agent té el seu propi usuari, contrasenya i indicatiu oficial bloquejat.
INSERT INTO public.profiles (id, callsign, role, sector_id)
VALUES
  ('<UUID_AGENT_01>', 'AG-MN-01', 'pvi', 'METRO_NORD'),
  ('<UUID_AGENT_02>', 'AG-MN-02', 'pvi', 'METRO_NORD'),
  ('<UUID_TORRE_OBAC>', 'T-OBAC', 'tower', 'METRO_NORD'),
  ('<UUID_GUARDA_PARC>', 'GP-SANTLL', 'park_ranger', 'METRO_NORD'),
  ('<UUID_ADF_247>', 'ADF-247', 'adf', 'METRO_NORD')
ON CONFLICT (id) DO UPDATE SET callsign = EXCLUDED.callsign, role = EXCLUDED.role, sector_id = EXCLUDED.sector_id;
