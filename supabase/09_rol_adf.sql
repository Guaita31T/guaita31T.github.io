-- =============================================================================
-- Guaita31T — Incorporació del rol dedicat 'adf' (Agrupacions de Defensa Forestal)
-- Script incremental i 100% re-executable en 1 sol clic a Supabase -> SQL Editor.
-- @project Guaita31T
-- @version 3.5.0
-- @author Lluís Calsina Pipó - Guaita31T
-- @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
-- @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
-- =============================================================================

-- 1. Afegir el valor 'adf' al tipus enumerat public.user_role
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'adf';

-- Nota tècnica PostgreSQL: comparem amb `::text` dins les polítiques RLS perquè
-- aquest script es pugui executar en una sola transacció sense l'error 55P04
-- ("unsafe use of new value of enum type").

-- 2. Actualitzar política de lectura d'incidents per incloure comptes d'ADF
DROP POLICY IF EXISTS "incidents_read_staff" ON public.incidents;
CREATE POLICY "incidents_read_staff"
  ON public.incidents
  FOR SELECT
  TO authenticated
  USING (public.get_my_role()::text IN ('coord', 'tower', 'pvi', 'park_ranger', 'adf'));

-- 3. Actualitzar política de lectura de visuals per incloure comptes d'ADF
DROP POLICY IF EXISTS "sightings_read_staff" ON public.sightings;
CREATE POLICY "sightings_read_staff"
  ON public.sightings
  FOR SELECT
  TO authenticated
  USING (public.get_my_role()::text IN ('coord', 'tower', 'pvi', 'park_ranger', 'adf'));

-- 4. Actualitzar política d'inserció de visuals (mantenint l'enduriment de 06_rls_hardening.sql):
--    - coord: flexibilitat total per registrar visuals per ràdio.
--    - tower / pvi / park_ranger / adf: només poden inserir en nom propi, a safata
--      (incident_id IS NULL) i sense alterar pesos ni inclusió forçada.
DROP POLICY IF EXISTS "sightings_insert_staff" ON public.sightings;
CREATE POLICY "sightings_insert_staff"
  ON public.sightings
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.get_my_role()::text = 'coord'
    OR (
      public.get_my_role()::text IN ('tower', 'pvi', 'park_ranger', 'adf')
      AND observer_id = auth.uid()
      AND observer_role::text = public.get_my_role()::text
      AND incident_id IS NULL
      AND weight_multiplier = 1.0
      AND force_include = false
    )
  );

-- 5. Actualitzar polítiques del bucket privat de fotografies (sightings-photos)
DROP POLICY IF EXISTS "photos_upload_staff" ON storage.objects;
CREATE POLICY "photos_upload_staff"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'sightings-photos'
    AND public.get_my_role()::text IN ('coord', 'tower', 'pvi', 'park_ranger', 'adf')
  );

DROP POLICY IF EXISTS "photos_read_staff" ON storage.objects;
CREATE POLICY "photos_read_staff"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'sightings-photos'
    AND public.get_my_role()::text IN ('coord', 'tower', 'pvi', 'park_ranger', 'adf')
  );
