-- =============================================================================
-- Guaita31T — Capa oficial de Municipis de Catalunya en PostGIS (EPSG:25831)
-- Script incremental i 100% re-executable a Supabase -> SQL Editor.
-- @project Guaita31T
-- @version 3.3.1
-- @author Lluís Calsina Pipó - Guaita31T
-- @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
-- @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
-- =============================================================================
--
-- COM IMPORTAR LA CAPA OFICIAL «DIVISIONS ADMINISTRATIVES (MUNICIPIS)» DE L'ICGC
-- Descàrrega oficial gratuïta (ETRS89 UTM 31N / EPSG:25831, escala 1:5.000 o 1:50.000):
--   https://www.icgc.cat/ca/Geoinformacio-i-mapes/Dades-i-productes/Geoinformacio-cartografica/Divisions-administratives
--
-- OPCIÓ A — Via línia de comandes amb GDAL / ogr2ogr (recomanada per rapidesa):
--   Substitueix <DB_HOST>, <DB_PASS> i el nom del fitxer .shp/.gpkg descarregat:
--
--   ogr2ogr -f "PostgreSQL" \
--     "PG:host=<DB_HOST> port=5432 dbname=postgres user=postgres password=<DB_PASS> sslmode=require" \
--     "divisions-administratives-v2r1-municipis-50000-20240705.shp" \
--     -nln public.municipis \
--     -nlt PROMOTE_TO_MULTI \
--     -t_srs EPSG:25831 \
--     -lco GEOMETRY_NAME=geom \
--     -append \
--     -dialect SQLite \
--     -sql "SELECT CODIMUNI AS codi_muni, NOMMUNI AS nom_muni, CODICOMAR AS codi_comarca, NOMCOMAR AS nom_comarca, geometry FROM 'divisions-administratives-v2r1-municipis-50000-20240705'"
--
--   (Si ja tenies dades i vols recarregar des de zero, executa abans: TRUNCATE TABLE public.municipis;)
--
-- OPCIÓ B — Via QGIS (entorn gràfic):
--   1. Obre el Shapefile o GeoPackage oficial de municipis de l'ICGC a QGIS (CRS: EPSG:25831).
--   2. Afegeix la connexió PostgreSQL de Supabase (Navegador -> PostgreSQL -> Nova connexió, SSL: require).
--   3. Obre «Base de dades -> Administrador de bases de dades» (o l'eina «Exporta a PostgreSQL»).
--   4. Selecciona l'esquema «public», taula «municipis», geometria «geom» (MultiPolygon, EPSG:25831),
--      activa «Afegeix a una taula existent» (sense sobreescriure l'esquema ni les polítiques RLS)
--      i mapeja els camps ICGC: CODIMUNI -> codi_muni, NOMMUNI -> nom_muni,
--      CODICOMAR -> codi_comarca, NOMCOMAR -> nom_comarca.
-- =============================================================================

-- 1. Assegurar extensió PostGIS
CREATE EXTENSION IF NOT EXISTS postgis;

-- 2. Taula oficial de municipis i comarques de Catalunya (ETRS89 UTM Fus 31N)
CREATE TABLE IF NOT EXISTS public.municipis (
  codi_muni TEXT PRIMARY KEY,
  nom_muni TEXT NOT NULL,
  codi_comarca TEXT,
  nom_comarca TEXT NOT NULL,
  geom GEOMETRY(MultiPolygon, 25831) NOT NULL
);

-- 3. Índex espacial GIST per a consultes submil·lisegon ST_Contains / ST_DWithin
CREATE INDEX IF NOT EXISTS idx_municipis_geom
  ON public.municipis
  USING GIST (geom);

-- 4. Seguretat Row Level Security (RLS): lectura pública i gestió exclusiva per a coord
ALTER TABLE public.municipis ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "municipis_read_all" ON public.municipis;
CREATE POLICY "municipis_read_all"
  ON public.municipis
  FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "municipis_coord_manage" ON public.municipis;
CREATE POLICY "municipis_coord_manage"
  ON public.municipis
  FOR ALL
  TO authenticated
  USING (public.get_my_role() = 'coord')
  WITH CHECK (public.get_my_role() = 'coord');

GRANT SELECT ON public.municipis TO anon, authenticated;

-- 5. Funció RPC de geocodificació inversa nativa en ETRS89 UTM 31T (EPSG:25831)
--    1r: intersecció exacta dins polígon (ST_Contains).
--    2n: si cau a costa, embassament limítrof o frontera, municipi més proper a < 500 m (ST_DWithin).
CREATE OR REPLACE FUNCTION public.get_municipi_by_utm31t(
  p_utm_x DOUBLE PRECISION,
  p_utm_y DOUBLE PRECISION
)
RETURNS TABLE(municipality TEXT, comarca TEXT)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, extensions
AS $$
DECLARE
  v_point GEOMETRY(Point, 25831);
BEGIN
  IF p_utm_x IS NULL OR p_utm_y IS NULL THEN
    RETURN;
  END IF;

  v_point := ST_SetSRID(ST_MakePoint(p_utm_x, p_utm_y), 25831);

  -- Pas 1: punt estrictament dins del terme municipal
  RETURN QUERY
  SELECT
    m.nom_muni::TEXT AS municipality,
    m.nom_comarca::TEXT AS comarca
  FROM public.municipis AS m
  WHERE ST_Contains(m.geom, v_point)
  LIMIT 1;

  IF FOUND THEN
    RETURN;
  END IF;

  -- Pas 2: fallback de proximitat (< 500 m) per a marges de costa o frontera
  RETURN QUERY
  SELECT
    m.nom_muni::TEXT AS municipality,
    m.nom_comarca::TEXT AS comarca
  FROM public.municipis AS m
  WHERE ST_DWithin(m.geom, v_point, 500.0)
  ORDER BY ST_Distance(m.geom, v_point) ASC
  LIMIT 1;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_municipi_by_utm31t(DOUBLE PRECISION, DOUBLE PRECISION)
  TO anon, authenticated;
