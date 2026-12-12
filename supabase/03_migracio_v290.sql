-- =============================================================================
-- Guaita31T — Migració incremental a v2.9.0 (segura i re-executable)
-- Executa a Supabase -> SQL Editor sobre una base de dades ja creada.
-- =============================================================================

-- 1. Afegir estat actiu/inactiu al catàleg dinàmic de torres / punts de guaita
ALTER TABLE public.fixed_points
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;

-- 2. Assegurar política d'eliminació d'incidents per a Coordinació (inclou fusió d'incidents)
DROP POLICY IF EXISTS "incidents_delete_coord" ON public.incidents;
CREATE POLICY "incidents_delete_coord"
  ON public.incidents FOR DELETE TO authenticated
  USING (public.get_my_role() = 'coord');

-- 3. Activar Realtime per a la taula de punts fixos / torres (si no hi era ja)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'fixed_points'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.fixed_points;
  END IF;
END $$;
