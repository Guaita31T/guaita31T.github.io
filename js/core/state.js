/**
 * @fileoverview Store reactiu pub/sub per a incidents, visuals, torres dinàmiques,
 * perfils de personal, filtres territorials, alertes acústiques i càlcul determinista.
 * @project Guaita31T
 * @module core/state
 * @version 3.3.6
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { DEFAULT_DECLINATION_DEG, resolveIncidentTriangulation } from './geo-math.js';
import { TOWERS_CATALOG } from '../data/towers-catalog.js';
import { FEATURE_FLAGS } from '../config/supabase-config.js';

const listeners = new Set();

export const state = {
  role: 'coord',
  theme: 'day',
  demoMode: false,
  soundAlertsEnabled: true,
  lastIncomingSightingTs: 0,
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  declinationDeg: DEFAULT_DECLINATION_DEG,
  activeSectorFilter: 'ALL',
  activeComarcaFilter: 'ALL',
  activeStatusScope: 'ACTIVE', // 'ACTIVE' | 'ALL' | 'CLOSED'
  activeSightingsTab: 'validada', // 'validada' | 'pendent' | 'descartada'
  selectedIncidentId: null,
  incidents: [],
  sightings: [],
  towers: TOWERS_CATALOG.map((t) => ({ ...t })),
  profiles: [],
  offlineQueueCount: 0,
  appSettings: {
    citizenPortalEnabled: Boolean(FEATURE_FLAGS.citizenPortalEnabled),
    updatedReason: '',
    updatedByCallsign: '',
    updatedAt: null,
    source: 'env'
  },
  fieldProfile: {
    callsign: 'AG-MN-01',
    observerRole: 'pvi',
    towerId: null,
    sectorId: 'METRO_NORD'
  }
};

export function isCitizenPortalActive() {
  return Boolean(state.appSettings?.citizenPortalEnabled);
}

export function subscribeState(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notifyState(reason = 'update') {
  for (const fn of listeners) {
    try {
      fn(state, reason);
    } catch (err) {
      console.error('[state] Error en subscriptor:', err);
    }
  }
}

export function getAllTowers() {
  return state.towers && state.towers.length > 0 ? state.towers : TOWERS_CATALOG;
}

export function getActiveTowers() {
  return getAllTowers().filter((t) => t.is_active !== false);
}

export function getTowerByIdFromState(id) {
  return getAllTowers().find((t) => t.id === id) || null;
}

export function getIncidentSightings(incidentId) {
  return state.sightings.filter((s) => s.incident_id === incidentId);
}

/**
 * Retorna només les visuals sense incident assignat que NO han estat descartades.
 * Les descartades queden arxivades per auditoria sense embrutar la safata operativa.
 */
export function getUnassignedSightings() {
  return state.sightings.filter((s) => !s.incident_id && s.validation_status !== 'descartada');
}

/**
 * Retorna les visuals descartades sense incident assignat (provinents d'incidents eliminats
 * o descartades des de la safata), ordenades de més recent a més antiga.
 */
export function getArchivedDiscardedSightings(sightingsList = state.sightings) {
  return (sightingsList || [])
    .filter((s) => s && !s.incident_id && s.validation_status === 'descartada')
    .sort((a, b) => new Date(b.captured_at || 0).getTime() - new Date(a.captured_at || 0).getTime());
}

export function recomputeAllTriangulations() {
  for (const inc of state.incidents) {
    const relSightings = getIncidentSightings(inc.id);
    const result = resolveIncidentTriangulation(relSightings);
    inc.triangulation = result;

    const outlierSet = new Set(result.outlierIds || []);
    for (const s of relSightings) {
      s.is_outlier = outlierSet.has(s.id);
      s.angular_residual_deg =
        result.residuals && result.residuals[s.id] != null ? result.residuals[s.id] : null;
    }

    if (result.converged) {
      inc.calc_utm_x = result.utmX;
      inc.calc_utm_y = result.utmY;
      inc.calc_lat = result.lat;
      inc.calc_lon = result.lon;
      inc.uncertainty_radius_m = result.uncertaintyRadiusM;
      inc.error_ellipse = result.errorEllipse;
      inc.max_cut_angle_deg = result.maxCutAngleDeg;
      inc.gdop_warning = result.gdopWarning;
    } else {
      inc.calc_utm_x = null;
      inc.calc_utm_y = null;
      inc.calc_lat = null;
      inc.calc_lon = null;
      inc.uncertainty_radius_m = null;
      inc.error_ellipse = null;
      inc.max_cut_angle_deg = null;
      inc.gdop_warning = false;
    }
  }
}

export function isClosedStatus(status) {
  return status === 'tancat' || status === 'falsa_alarma';
}

export function getFilteredIncidents() {
  return state.incidents.filter((inc) => {
    if (state.activeSectorFilter !== 'ALL' && inc.sectorId !== state.activeSectorFilter) {
      return false;
    }
    if (state.activeComarcaFilter !== 'ALL' && inc.comarca !== state.activeComarcaFilter) {
      return false;
    }
    if (state.activeStatusScope === 'ACTIVE' && isClosedStatus(inc.status)) {
      return false;
    }
    if (state.activeStatusScope === 'CLOSED' && !isClosedStatus(inc.status)) {
      return false;
    }
    return true;
  });
}

export function generateUuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Calcula el següent codi correlatiu d'incident (ex. G31T-2026-0003) buscant el màxim
 * numèric real entre els incidents existents, evitant col·lisions després de fusions o eliminacions.
 */
export function generateNextIncidentCode(
  existingIncidents = [],
  prefix = 'G31T',
  year = new Date().getFullYear(),
  minSeq = 0
) {
  const safePrefix = String(prefix || 'G31T').trim();
  const escapedPrefix = safePrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${escapedPrefix}-${year}-(\\d+)$`, 'i');
  let maxSeq = Number.isFinite(minSeq) && minSeq > 0 ? Math.floor(minSeq) : 0;

  for (const item of existingIncidents || []) {
    const codeStr = typeof item === 'string' ? item : item?.code;
    if (!codeStr) continue;
    const match = re.exec(String(codeStr).trim());
    if (match) {
      const num = parseInt(match[1], 10);
      if (Number.isFinite(num) && num > maxSeq) {
        maxSeq = num;
      }
    }
  }

  return `${safePrefix}-${year}-${String(maxSeq + 1).padStart(4, '0')}`;
}
