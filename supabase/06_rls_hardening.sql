-- =============================================================================
-- Guaita31T — Enduriment de seguretat RLS, immutabilitat forense i suport IP-hash
-- Script incremental i 100% re-executable a Supabase -> SQL Editor.
-- @project Guaita31T
-- @version 3.5.0
-- @author Lluís Calsina Pipó - Guaita31T
-- @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
-- @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
-- =============================================================================

-- 1. Columna opcional ip_hash a public.sightings i índex parcial per a rate-limit per IP
ALTER TABLE public.sightings
  ADD COLUMN IF NOT EXISTS ip_hash TEXT;

CREATE INDEX IF NOT EXISTS idx_sightings_ip_rate
  ON public.sightings (ip_hash, captured_at DESC)
  WHERE observer_role = 'citizen';

-- 2. Restringir INSERT a public.incidents exclusivament a Coordinació (role = 'coord')
--    Coherent amb field-view.js (els agents només envien visuals a safata, no creen incidents).
DROP POLICY IF EXISTS "incidents_insert_staff" ON public.incidents;
CREATE POLICY "incidents_insert_staff"
  ON public.incidents
  FOR INSERT
  TO authenticated
  WITH CHECK (public.get_my_role() = 'coord');

-- 3. Endurir INSERT a public.sightings per a personal autenticat:
--    - coord: flexibilitat total per registrar visuals per ràdio en nom de torres o unitats.
--    - tower / pvi / park_ranger / adf: només poden inserir en nom propi, sense agrupar ni alterar pesos.
DROP POLICY IF EXISTS "sightings_insert_staff" ON public.sightings;
CREATE POLICY "sightings_insert_staff"
  ON public.sightings
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.get_my_role() = 'coord'
    OR (
      public.get_my_role() IN ('tower', 'pvi', 'park_ranger', 'adf')
      AND observer_id = auth.uid()
      AND observer_role = public.get_my_role()
      AND incident_id IS NULL
      AND weight_multiplier = 1.0
      AND force_include = false
    )
  );

-- 4. Immutabilitat forense garantida a public.incident_audit_log i public.sightings:
--    - Assegurem RLS actiu.
--    - Eliminem qualsevol política DELETE que pogués existir per a cap rol.
--    - Revoquem explícitament el privilegi DELETE (i INSERT/UPDATE sobre l'audit_log) a anon i authenticated.
ALTER TABLE public.sightings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incident_audit_log ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('sightings', 'incident_audit_log')
      AND cmd IN ('DELETE', 'ALL')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I;', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END $$;

REVOKE DELETE ON public.sightings FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.incident_audit_log FROM anon, authenticated;

-- -----------------------------------------------------------------------------
-- NOTA OPCIONAL PER A DESPLEGAMENTS 100% INTERNS O AMB EDGE FUNCTION OBLIGATÒRIA
-- -----------------------------------------------------------------------------
-- Si configureu FEATURE_FLAGS.citizenPortalEnabled = false (desplegament intern DIBA)
-- o FEATURE_FLAGS.citizenEdgeFunctionName = 'submit-citizen-sighting' (tots els avisos
-- ciutadans passen per l'Edge Function amb service_role), podeu descomentar i executar
-- aquestes línies per bloquejar l'INSERT directe del rol anon:
--
-- DROP POLICY IF EXISTS "sightings_insert_citizen_anon" ON public.sightings;
-- DROP POLICY IF EXISTS "photos_upload_citizen_folder" ON storage.objects;
-- =============================================================================
