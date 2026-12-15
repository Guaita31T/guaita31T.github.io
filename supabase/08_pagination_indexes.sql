-- =============================================================================
-- Guaita31T — Índexs temporals per a sincronització paginada i estadístiques de campanya
-- Script incremental, opcional i 100% re-executable a Supabase -> SQL Editor.
-- @project Guaita31T
-- @version 3.3.7
-- @author Lluís Calsina Pipó - Guaita31T
-- @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
-- @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
-- =============================================================================

-- Optimitza la càrrega paginada d'incidents per campanya / rang de dates
CREATE INDEX IF NOT EXISTS idx_incidents_created_at_desc
  ON public.incidents (created_at DESC);

-- Optimitza la càrrega garantida d'incidents actius fora del rang de dates
CREATE INDEX IF NOT EXISTS idx_incidents_active_created_at
  ON public.incidents (created_at DESC)
  WHERE status NOT IN ('tancat', 'falsa_alarma');

-- Optimitza la càrrega paginada de visuals vinculades per lot d'incidents
CREATE INDEX IF NOT EXISTS idx_sightings_incident_captured_desc
  ON public.sightings (incident_id, captured_at DESC);

-- Optimitza la safata de visuals sense incident (pendents i arxiu de descartades per data)
CREATE INDEX IF NOT EXISTS idx_sightings_unassigned_captured_desc
  ON public.sightings (validation_status, captured_at DESC)
  WHERE incident_id IS NULL;
