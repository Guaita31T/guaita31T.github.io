-- =============================================================================
-- Guaita31T — Esquema PostgreSQL / PostGIS, Seguretat RLS, Auditoria i Realtime
-- @version 3.5.0
-- @author Lluís Calsina Pipó - Guaita31T
-- @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
-- @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
-- =============================================================================

-- 1. EXTENSIONS
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS postgis;

-- 2. TIPUS ENUMERATS
DO $$ BEGIN
  CREATE TYPE public.user_role AS ENUM ('coord', 'tower', 'pvi', 'park_ranger', 'adf', 'citizen');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.incident_status AS ENUM ('detectat', 'en_verificacio', 'confirmat', 'falsa_alarma', 'tancat');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.validation_state AS ENUM ('pendent', 'validada', 'descartada');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 3. TAULA DE PUNTS FIXOS / TORRES DE GUAITA (ETRS89 UTM 31T · EPSG:25831)
CREATE TABLE IF NOT EXISTS public.fixed_points (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  sector_id TEXT NOT NULL,
  sector_name TEXT NOT NULL,
  comarca TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lon DOUBLE PRECISION NOT NULL,
  utm_x DOUBLE PRECISION NOT NULL,
  utm_y DOUBLE PRECISION NOT NULL,
  elevation_m INTEGER NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  geom_31t GEOMETRY(Point, 25831) GENERATED ALWAYS AS (
    ST_SetSRID(ST_MakePoint(utm_x, utm_y), 25831)
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. TAULA DE PERFILS OPERATIUS (ENLLAÇADA A auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  callsign TEXT NOT NULL,
  role public.user_role NOT NULL DEFAULT 'pvi',
  sector_id TEXT NOT NULL DEFAULT 'METRO_NORD',
  default_tower_id UUID REFERENCES public.fixed_points(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. TAULA D'INCIDENTS / COLUMNES DE FUM
CREATE TABLE IF NOT EXISTS public.incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  sector_id TEXT NOT NULL,
  comarca TEXT NOT NULL,
  status public.incident_status NOT NULL DEFAULT 'detectat',
  assigned_unit TEXT DEFAULT '',
  calc_utm_x DOUBLE PRECISION,
  calc_utm_y DOUBLE PRECISION,
  calc_lat DOUBLE PRECISION,
  calc_lon DOUBLE PRECISION,
  uncertainty_radius_m DOUBLE PRECISION,
  error_ellipse JSONB,
  max_cut_angle_deg DOUBLE PRECISION,
  gdop_warning BOOLEAN NOT NULL DEFAULT false,
  notes TEXT DEFAULT '',
  geom_31t GEOMETRY(Point, 25831) GENERATED ALWAYS AS (
    CASE
      WHEN calc_utm_x IS NOT NULL AND calc_utm_y IS NOT NULL
      THEN ST_SetSRID(ST_MakePoint(calc_utm_x, calc_utm_y), 25831)
      ELSE NULL
    END
  ) STORED,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_incidents_sector_status ON public.incidents (sector_id, status);
CREATE INDEX IF NOT EXISTS idx_incidents_geom ON public.incidents USING GIST (geom_31t);

-- 6. TAULA DE VISUALS / RUMBS CAPTURATS
CREATE TABLE IF NOT EXISTS public.sightings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID REFERENCES public.incidents(id) ON DELETE SET NULL,
  observer_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  observer_callsign TEXT NOT NULL,
  observer_role public.user_role NOT NULL,
  origin_utm_x DOUBLE PRECISION NOT NULL,
  origin_utm_y DOUBLE PRECISION NOT NULL,
  origin_lat DOUBLE PRECISION NOT NULL,
  origin_lon DOUBLE PRECISION NOT NULL,
  gps_accuracy_m DOUBLE PRECISION NOT NULL DEFAULT 15,
  azimuth_magnetic_deg DOUBLE PRECISION NOT NULL CHECK (azimuth_magnetic_deg >= 0 AND azimuth_magnetic_deg < 360),
  declination_deg DOUBLE PRECISION NOT NULL DEFAULT 1.9,
  convergence_deg DOUBLE PRECISION NOT NULL DEFAULT 0,
  azimuth_grid_deg DOUBLE PRECISION NOT NULL CHECK (azimuth_grid_deg >= 0 AND azimuth_grid_deg < 360),
  angular_sigma_deg DOUBLE PRECISION NOT NULL DEFAULT 3.0,
  validation_status public.validation_state NOT NULL DEFAULT 'pendent',
  weight_multiplier DOUBLE PRECISION NOT NULL DEFAULT 1.0 CHECK (weight_multiplier >= 0.1 AND weight_multiplier <= 3.0),
  force_include BOOLEAN NOT NULL DEFAULT false,
  is_outlier BOOLEAN NOT NULL DEFAULT false,
  angular_residual_deg DOUBLE PRECISION,
  smoke_cant JSONB NOT NULL DEFAULT '{}'::jsonb,
  photo_path TEXT,
  device_hash TEXT,
  geom_origin_31t GEOMETRY(Point, 25831) GENERATED ALWAYS AS (
    ST_SetSRID(ST_MakePoint(origin_utm_x, origin_utm_y), 25831)
  ) STORED,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sightings_incident ON public.sightings (incident_id, validation_status);
CREATE INDEX IF NOT EXISTS idx_sightings_device_rate ON public.sightings (device_hash, captured_at DESC)
  WHERE observer_role = 'citizen';

-- 7. TAULA D'AUDITORIA INSTITUCIONAL (IMMUTABLE)
CREATE TABLE IF NOT EXISTS public.incident_audit_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  incident_id UUID REFERENCES public.incidents(id) ON DELETE SET NULL,
  sighting_id UUID REFERENCES public.sightings(id) ON DELETE SET NULL,
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  payload_diff JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. FUNCIONS AUXILIARS I TRIGGERS
CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() AND is_active = true;
$$;

CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_incidents_touch ON public.incidents;
CREATE TRIGGER trg_incidents_touch
  BEFORE UPDATE ON public.incidents
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_profiles_touch ON public.profiles;
CREATE TRIGGER trg_profiles_touch
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE OR REPLACE FUNCTION public.enforce_citizen_rate_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.observer_role = 'citizen' THEN
    IF NEW.device_hash IS NULL OR length(NEW.device_hash) < 8 THEN
      RAISE EXCEPTION 'DEVICE_HASH_REQUIRED';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.sightings
      WHERE observer_role = 'citizen'
        AND device_hash = NEW.device_hash
        AND synced_at > now() - INTERVAL '60 seconds'
    ) THEN
      RAISE EXCEPTION 'RATE_LIMIT_EXCEEDED';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sightings_citizen_rate ON public.sightings;
CREATE TRIGGER trg_sightings_citizen_rate
  BEFORE INSERT ON public.sightings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_citizen_rate_limit();

CREATE OR REPLACE FUNCTION public.log_incident_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.incident_audit_log (incident_id, actor_id, action, payload_diff)
    VALUES (NEW.id, auth.uid(), 'INCIDENT_CREATED', jsonb_build_object('code', NEW.code, 'status', NEW.status));
  ELSIF TG_OP = 'UPDATE' AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.assigned_unit IS DISTINCT FROM NEW.assigned_unit) THEN
    INSERT INTO public.incident_audit_log (incident_id, actor_id, action, payload_diff)
    VALUES (
      NEW.id,
      auth.uid(),
      'INCIDENT_UPDATED',
      jsonb_build_object(
        'status_from', OLD.status, 'status_to', NEW.status,
        'unit_from', OLD.assigned_unit, 'unit_to', NEW.assigned_unit
      )
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_incidents_audit ON public.incidents;
CREATE TRIGGER trg_incidents_audit
  AFTER INSERT OR UPDATE ON public.incidents
  FOR EACH ROW EXECUTE FUNCTION public.log_incident_audit();

CREATE OR REPLACE FUNCTION public.log_sighting_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (
    OLD.validation_status IS DISTINCT FROM NEW.validation_status OR
    OLD.weight_multiplier IS DISTINCT FROM NEW.weight_multiplier OR
    OLD.incident_id IS DISTINCT FROM NEW.incident_id OR
    OLD.force_include IS DISTINCT FROM NEW.force_include
  ) THEN
    INSERT INTO public.incident_audit_log (incident_id, sighting_id, actor_id, action, payload_diff)
    VALUES (
      NEW.incident_id,
      NEW.id,
      auth.uid(),
      'SIGHTING_MODERATED',
      jsonb_build_object(
        'validation_from', OLD.validation_status, 'validation_to', NEW.validation_status,
        'weight_from', OLD.weight_multiplier, 'weight_to', NEW.weight_multiplier,
        'incident_from', OLD.incident_id, 'incident_to', NEW.incident_id,
        'force_include', NEW.force_include
      )
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sightings_audit ON public.sightings;
CREATE TRIGGER trg_sightings_audit
  AFTER UPDATE ON public.sightings
  FOR EACH ROW EXECUTE FUNCTION public.log_sighting_audit();

-- 9. ROW LEVEL SECURITY (RLS) PER ROLS
ALTER TABLE public.fixed_points ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sightings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incident_audit_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "fixed_points_read_all"
  ON public.fixed_points FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "fixed_points_coord_manage"
  ON public.fixed_points FOR ALL TO authenticated
  USING (public.get_my_role() = 'coord')
  WITH CHECK (public.get_my_role() = 'coord');

CREATE POLICY "profiles_read_own_or_coord"
  ON public.profiles FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.get_my_role() = 'coord');
CREATE POLICY "profiles_coord_manage"
  ON public.profiles FOR ALL TO authenticated
  USING (public.get_my_role() = 'coord')
  WITH CHECK (public.get_my_role() = 'coord');

CREATE POLICY "incidents_read_staff"
  ON public.incidents FOR SELECT TO authenticated
  USING (public.get_my_role() IN ('coord', 'tower', 'pvi', 'park_ranger', 'adf'));
CREATE POLICY "incidents_insert_staff"
  ON public.incidents FOR INSERT TO authenticated
  WITH CHECK (public.get_my_role() IN ('coord', 'tower', 'pvi', 'park_ranger', 'adf'));
CREATE POLICY "incidents_update_coord"
  ON public.incidents FOR UPDATE TO authenticated
  USING (public.get_my_role() = 'coord')
  WITH CHECK (public.get_my_role() = 'coord');
CREATE POLICY "incidents_delete_coord"
  ON public.incidents FOR DELETE TO authenticated
  USING (public.get_my_role() = 'coord');

CREATE POLICY "sightings_read_staff"
  ON public.sightings FOR SELECT TO authenticated
  USING (public.get_my_role() IN ('coord', 'tower', 'pvi', 'park_ranger', 'adf'));

CREATE POLICY "sightings_insert_citizen_anon"
  ON public.sightings FOR INSERT TO anon
  WITH CHECK (
    observer_role = 'citizen'
    AND validation_status = 'pendent'
    AND weight_multiplier = 1.0
    AND force_include = false
    AND observer_id IS NULL
  );

CREATE POLICY "sightings_insert_staff"
  ON public.sightings FOR INSERT TO authenticated
  WITH CHECK (
    public.get_my_role() IN ('coord', 'tower', 'pvi', 'park_ranger', 'adf')
    AND (observer_id = auth.uid() OR public.get_my_role() = 'coord')
  );

CREATE POLICY "sightings_update_coord"
  ON public.sightings FOR UPDATE TO authenticated
  USING (public.get_my_role() = 'coord')
  WITH CHECK (public.get_my_role() = 'coord');

CREATE POLICY "audit_read_coord"
  ON public.incident_audit_log FOR SELECT TO authenticated
  USING (public.get_my_role() = 'coord');

-- 10. STORAGE PRIVAT PER A FOTOS DEL VISOR HUD
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('sightings-photos', 'sightings-photos', false, 3145728, ARRAY['image/jpeg', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "photos_upload_citizen_folder"
  ON storage.objects FOR INSERT TO anon
  WITH CHECK (bucket_id = 'sightings-photos' AND (storage.foldername(name))[1] = 'citizen');

CREATE POLICY "photos_upload_staff"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'sightings-photos'
    AND public.get_my_role() IN ('coord', 'tower', 'pvi', 'park_ranger', 'adf')
  );

CREATE POLICY "photos_read_staff"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'sightings-photos'
    AND public.get_my_role() IN ('coord', 'tower', 'pvi', 'park_ranger', 'adf')
  );

-- 11. PUBLICACIÓ SUPABASE REALTIME
ALTER PUBLICATION supabase_realtime ADD TABLE public.incidents;
ALTER PUBLICATION supabase_realtime ADD TABLE public.sightings;
ALTER PUBLICATION supabase_realtime ADD TABLE public.fixed_points;

-- 12. CÀRREGA INICIAL DE LES 21 TORRES REALS (XARXA COLLSEROLA/AMB I XARXA DIBA · ETRS89 UTM 31T)
INSERT INTO public.fixed_points (code, name, sector_id, sector_name, comarca, lat, lon, utm_x, utm_y, elevation_m, is_active)
SELECT
  v.code, v.name, v.sector_id, v.sector_name, v.comarca, v.lat, v.lon,
  ROUND(ST_X(ST_Transform(ST_SetSRID(ST_MakePoint(v.lon, v.lat), 4326), 25831))::numeric, 1),
  ROUND(ST_Y(ST_Transform(ST_SetSRID(ST_MakePoint(v.lon, v.lat), 4326), 25831))::numeric, 1),
  v.elevation_m,
  true
FROM (VALUES
  ('T-A', 'Torre A - Turó de Galzeran', 'METRO_NORD', 'Metropolità Nord', 'Maresme / Vallès Oriental', 41.504217, 2.266139, 484),
  ('T-B', 'Torre B - Can Ruti (Badalona)', 'METRO_NORD', 'Metropolità Nord', 'Barcelonès', 41.492147, 2.229276, 305),
  ('T-C', 'Torre C - Turó de la Guinarda', 'METRO_NORD', 'Metropolità Nord', 'Barcelonès', 41.466109, 2.202763, 354),
  ('T-E', 'Torre E - Turó de Valldaura', 'METRO_NORD', 'Metropolità Nord', 'Barcelonès', 41.444633, 2.132847, 421),
  ('T-G', 'Torre G - Sant Pere Màrtir', 'METRO_NORD', 'Metropolità Nord', 'Barcelonès', 41.393955, 2.097662, 399),
  ('T-I', 'Torre I - Turó del Fumet (Les Planes)', 'METRO_NORD', 'Metropolità Nord', 'Vallès Occidental', 41.438206, 2.087101, 377),
  ('T-J', 'Torre J - Creu d''Aregall (Corbera)', 'METRO_SUD', 'Metropolità Sud', 'Baix Llobregat', 41.432491, 1.915245, 550),
  ('T-K', 'Torre K - Puig d''Olorda', 'METRO_SUD', 'Metropolità Sud', 'Baix Llobregat', 41.412181, 2.055016, 436),
  ('T-L', 'Torre L - Puig de la Guàrdia', 'METRO_NORD', 'Metropolità Nord', 'Vallès Occidental', 41.476679, 2.136205, 196),
  ('T-M', 'Torre M - Puig Madrona', 'METRO_NORD', 'Metropolità Nord', 'Vallès Occidental', 41.451287, 2.024075, 341),
  ('T-R', 'Torre R - Romeo (Sant Boi)', 'METRO_SUD', 'Metropolità Sud', 'Baix Llobregat', 41.344903, 1.987576, 293),
  ('T-S', 'Torre S - Gavà', 'METRO_SUD', 'Metropolità Sud', 'Baix Llobregat', 41.316267, 1.947134, 315),
  ('T-TALAIA', 'La Talaia', 'METRO_SUD', 'Metropolità Sud', 'Garraf / Alt Penedès', 41.246739, 1.669797, 268),
  ('T-CARBONELL', 'Puig d''en Carbonell', 'METRO_SUD', 'Metropolità Sud', 'Garraf', 41.272685, 1.817671, 326),
  ('T-ALIGA', 'Puig de l''Àliga', 'METRO_SUD', 'Metropolità Sud', 'Alt Penedès / Garraf', 41.284488, 1.697911, 464),
  ('T-PUIGMOLA', 'Puig de la Mola (Garraf)', 'METRO_SUD', 'Metropolità Sud', 'Baix Llobregat / Garraf', 41.319265, 1.847781, 534),
  ('T-BALDIRI', 'Sant Baldiri / Turó d''en Baldiri', 'METRO_NORD', 'Metropolità Nord', 'Maresme', 41.508240, 2.329220, 427),
  ('T-RAIGUER', 'Torre del Raiguer', 'METRO_NORD', 'Metropolità Nord', 'Vallès Oriental', 41.552541, 2.259463, 443),
  ('T-CELLECS', 'Turó de Céllecs', 'METRO_NORD', 'Metropolità Nord', 'Vallès Oriental / Maresme', 41.559296, 2.337922, 536),
  ('T-OBAC', 'Torre de l''Obac', 'METRO_NORD', 'Metropolità Nord', 'Vallès Occidental', 41.629396, 1.963826, 924),
  ('T-SANTELIES', 'Turó de Sant Elies (Montseny)', 'METRO_NORD', 'Metropolità Nord', 'Vallès Oriental', 41.729963, 2.379689, 999)
) AS v(code, name, sector_id, sector_name, comarca, lat, lon, elevation_m)
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  sector_id = EXCLUDED.sector_id,
  sector_name = EXCLUDED.sector_name,
  comarca = EXCLUDED.comarca,
  lat = EXCLUDED.lat,
  lon = EXCLUDED.lon,
  utm_x = EXCLUDED.utm_x,
  utm_y = EXCLUDED.utm_y,
  elevation_m = EXCLUDED.elevation_m,
  is_active = true;
