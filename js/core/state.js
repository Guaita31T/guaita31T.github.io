/**
 * @fileoverview Store reactiu pub/sub per a incidents, visuals, torres dinàmiques,
 * perfils de personal, filtres territorials, alertes acústiques i càlcul determinista.
 * @project Guaita31T
 * @module core/state
 * @version 3.1.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { DEFAULT_DECLINATION_DEG, resolveIncidentTriangulation } from './geo-math.js';
import { TOWERS_CATALOG } from '../data/towers-catalog.js';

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
  fieldProfile: {
    callsign: 'AG-MN-01',
    observerRole: 'pvi',
    towerId: null,
    sectorId: 'METRO_NORD'
  }
};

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
