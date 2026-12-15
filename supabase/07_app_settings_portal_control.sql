-- =============================================================================
-- Guaita31T — Control del Portal Ciutadà des de Coordinació Especial (sense tocar Supabase)
-- Script incremental i 100% re-executable a Supabase -> SQL Editor.
-- @project Guaita31T
-- @version 3.3.7
-- @author Lluís Calsina Pipó - Guaita31T
-- @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
-- @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
-- =============================================================================

-- 1. Afegir permís de Coordinació Especial (Direcció / Cap de Servei) a public.profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT false;

-- 2. Funció auxiliar de comprovació de Coordinació Especial
CREATE OR REPLACE FUNCTION public.is_special_coordinator()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'coord'
      AND is_active = true
      AND is_admin = true
  );
$$;

-- 3. Protecció anti-escalada de privilegis:
--    Un coordinador ordinari (is_admin = false) MAI pot promocionar-se a Coordinació Especial
--    ni modificar/bloquejar un compte de Coordinació Especial.
CREATE OR REPLACE FUNCTION public.protect_profiles_is_admin()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Permet execucions des de SQL Editor o service_role (auth.uid() IS NULL)
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.is_admin = true AND NOT public.is_special_coordinator() THEN
      RAISE EXCEPTION 'ONLY_SPECIAL_COORDINATOR_CAN_GRANT_ADMIN';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.is_admin IS DISTINCT FROM OLD.is_admin AND NOT public.is_special_coordinator() THEN
      RAISE EXCEPTION 'ONLY_SPECIAL_COORDINATOR_CAN_CHANGE_ADMIN';
    END IF;
    IF OLD.is_admin = true AND NOT public.is_special_coordinator() THEN
      RAISE EXCEPTION 'ONLY_SPECIAL_COORDINATOR_CAN_MODIFY_ADMIN_PROFILE';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_protect_is_admin ON public.profiles;
CREATE TRIGGER trg_profiles_protect_is_admin
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profiles_is_admin();

-- 4. Taula de configuració operativa global (fila única id = 1)
CREATE TABLE IF NOT EXISTS public.app_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  citizen_portal_enabled BOOLEAN NOT NULL DEFAULT false,
  updated_reason TEXT NOT NULL DEFAULT '',
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by_callsign TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.app_settings (id, citizen_portal_enabled, updated_reason, updated_by_callsign)
VALUES (1, false, 'Configuració inicial en mode 100% intern (PVI)', 'Sistema')
ON CONFLICT (id) DO NOTHING;

-- 5. Funció SQL ràpida per a polítiques RLS (sightings i storage)
CREATE OR REPLACE FUNCTION public.is_citizen_portal_enabled()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT citizen_portal_enabled FROM public.app_settings WHERE id = 1),
    false
  );
$$;

-- 6. RLS estricte sobre public.app_settings:
--    - Lectura pública (anon/authenticated) per saber si el portal és obert o tancat.
--    - Modificació EXCLUSIVA per a Coordinació Especial (is_special_coordinator()).
--    - Sense INSERT ni DELETE per a usuaris client.
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "app_settings_read_all" ON public.app_settings;
CREATE POLICY "app_settings_read_all"
  ON public.app_settings
  FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "app_settings_update_special_coord" ON public.app_settings;
CREATE POLICY "app_settings_update_special_coord"
  ON public.app_settings
  FOR UPDATE
  TO authenticated
  USING (public.is_special_coordinator())
  WITH CHECK (public.is_special_coordinator() AND id = 1);

REVOKE INSERT, DELETE ON public.app_settings FROM anon, authenticated;
GRANT SELECT ON public.app_settings TO anon, authenticated;
GRANT UPDATE ON public.app_settings TO authenticated;

-- 7. Trigger de metadades i auditoria forense immutable en activar/desactivar el portal
CREATE OR REPLACE FUNCTION public.prepare_app_settings_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_callsign TEXT;
BEGIN
  NEW.updated_at := now();
  IF auth.uid() IS NOT NULL THEN
    NEW.updated_by := auth.uid();
    SELECT callsign INTO v_callsign FROM public.profiles WHERE id = auth.uid();
    NEW.updated_by_callsign := COALESCE(NULLIF(trim(v_callsign), ''), 'Coordinació Especial');
  ELSIF COALESCE(trim(NEW.updated_by_callsign), '') = '' THEN
    NEW.updated_by_callsign := 'Sistema';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_app_settings_prepare ON public.app_settings;
CREATE TRIGGER trg_app_settings_prepare
  BEFORE UPDATE ON public.app_settings
  FOR EACH ROW EXECUTE FUNCTION public.prepare_app_settings_update();

CREATE OR REPLACE FUNCTION public.log_app_settings_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.citizen_portal_enabled IS DISTINCT FROM NEW.citizen_portal_enabled THEN
    INSERT INTO public.incident_audit_log (incident_id, sighting_id, actor_id, action, payload_diff)
    VALUES (
      NULL,
      NULL,
      COALESCE(auth.uid(), NEW.updated_by),
      'APP_SETTING_CHANGED',
      jsonb_build_object(
        'setting', 'citizen_portal_enabled',
        'from', OLD.citizen_portal_enabled,
        'to', NEW.citizen_portal_enabled,
        'reason', COALESCE(NEW.updated_reason, ''),
        'actor_callsign', COALESCE(NEW.updated_by_callsign, 'Coordinació Especial')
      )
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_app_settings_audit ON public.app_settings;
CREATE TRIGGER trg_app_settings_audit
  AFTER UPDATE ON public.app_settings
  FOR EACH ROW EXECUTE FUNCTION public.log_app_settings_audit();

-- 8. Tancament REAL en servidor: vincular RLS d'insercions anònimes i fotos a is_citizen_portal_enabled()
DROP POLICY IF EXISTS "sightings_insert_citizen_anon" ON public.sightings;
CREATE POLICY "sightings_insert_citizen_anon"
  ON public.sightings
  FOR INSERT
  TO anon
  WITH CHECK (
    public.is_citizen_portal_enabled() = true
    AND observer_role = 'citizen'
    AND validation_status = 'pendent'
    AND weight_multiplier = 1.0
    AND force_include = false
    AND observer_id IS NULL
  );

DROP POLICY IF EXISTS "photos_upload_citizen_folder" ON storage.objects;
CREATE POLICY "photos_upload_citizen_folder"
  ON storage.objects
  FOR INSERT
  TO anon
  WITH CHECK (
    public.is_citizen_portal_enabled() = true
    AND bucket_id = 'sightings-photos'
    AND (storage.foldername(name))[1] = 'citizen'
  );

-- 9. Activar Realtime per a public.app_settings (canvi immediat a totes les pantalles)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'app_settings'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.app_settings;
  END IF;
END $$;

-- 10. Arrencada inicial còmoda: si encara NO existeix cap Coordinador Especial,
--     promociona automàticament el primer compte actiu amb rol 'coord' existent.
--     Un cop n'hi hagi com a mínim un, re-executar aquest script no modificarà cap permís.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE role = 'coord' AND is_admin = true
  ) THEN
    UPDATE public.profiles
    SET is_admin = true
    WHERE id = (
      SELECT id FROM public.profiles
      WHERE role = 'coord' AND is_active = true
      ORDER BY created_at ASC
      LIMIT 1
    );
  END IF;
END $$;

-- Per assignar o revocar manualment Coordinació Especial a un correu concret en el futur
-- (tot i que també es pot fer directament des del panell «Personal» dins l'app):
-- UPDATE public.profiles p
-- SET is_admin = true
-- FROM auth.users u
-- WHERE p.id = u.id AND u.email = 'el_teu_correu@exemple.cat' AND p.role = 'coord';
