-- =============================================================================
-- Guaita31T v2.9.1 — Substitució completa del catàleg de torres a Supabase
-- Elimina totes les torres antigues i carrega exclusivament les 21 torres reals
-- (12 Collserola/AMB + 9 DIBA) amb coordenades oficials ETRS89 UTM 31T (EPSG:25831).
-- Executa a Supabase -> SQL Editor.
-- =============================================================================

ALTER TABLE public.fixed_points
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;

DELETE FROM public.fixed_points;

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
) AS v(code, name, sector_id, sector_name, comarca, lat, lon, elevation_m);
