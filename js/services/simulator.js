/**
 * @fileoverview Generador d'escenaris realistes per a demostracions institucionals (DIBA / PVI):
 * 1) Triangulació oficial creuada al Vallès / Collserola.
 * 2) Alerta preliminar ciutadana a l'Ordal / Baix Llobregat (per provar el pas a Oficial).
 * 3) Incident amb 3 visuals i 1 outlier a la Catalunya Central (Bages).
 * @project Guaita31T
 * @module services/simulator
 * @version 1.0.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import {
  latLonToUtm31T,
  utmDistanceAndBearing,
  computeMeridianConvergence,
  DEFAULT_DECLINATION_DEG,
  normalizeDeg
} from '../core/geo-math.js';
import { getTowerById } from '../data/towers-catalog.js';
import { offlineStorage } from './storage-offline.js';
import { syncService } from './sync-service.js';
import { state, generateUuid } from '../core/state.js';

function createSimulatedSighting({
  incidentId,
  callsign,
  role,
  originLat,
  originLon,
  targetLat,
  targetLon,
  errorDeg = 0,
  gpsAcc = 5,
  validationStatus,
  minutesAgo = 2,
  smokeCant = {}
}) {
  const originUtm = latLonToUtm31T(originLat, originLon);
  const targetUtm = latLonToUtm31T(targetLat, targetLon);
  const { bearingDeg } = utmDistanceAndBearing(originUtm.utmX, originUtm.utmY, targetUtm.utmX, targetUtm.utmY);

  const azimuthGrid = normalizeDeg(bearingDeg + errorDeg);
  const convergence = computeMeridianConvergence(originLat, originLon);
  const azimuthMag = normalizeDeg(azimuthGrid - DEFAULT_DECLINATION_DEG + convergence);
  const capturedAt = new Date(Date.now() - minutesAgo * 60000).toISOString();

  return {
    id: generateUuid(),
    incident_id: incidentId,
    observer_callsign: callsign,
    observer_role: role,
    origin_lat: originLat,
    origin_lon: originLon,
    origin_utm_x: originUtm.utmX,
    origin_utm_y: originUtm.utmY,
    gps_accuracy_m: gpsAcc,
    azimuth_magnetic_deg: Number(azimuthMag.toFixed(1)),
    declination_deg: DEFAULT_DECLINATION_DEG,
    convergence_deg: Number(convergence.toFixed(2)),
    azimuth_grid_deg: Number(azimuthGrid.toFixed(1)),
    validation_status: validationStatus || (role === 'citizen' ? 'pendent' : 'validada'),
    weight_multiplier: 1.0,
    smoke_cant: smokeCant,
    captured_at: capturedAt,
    synced_at: new Date().toISOString()
  };
}

export async function loadDibaDemoScenarios() {
  await offlineStorage.clearOperationalData();
  state.incidents = [];
  state.sightings = [];

  const tCollserola = getTowerById('t-collserola');
  const tPuigCreu = getTowerById('t-puigcreu');
  const tCellecs = getTowerById('t-cellecs');
  const tMontserrat = getTowerById('t-santjeroni');
  const tCastelltallat = getTowerById('t-castelltallat');

  const inc1 = await syncService.pushIncident({
    code: 'G31T-2026-0101',
    title: 'Columna Serra de Galliners — Vallès Occ.',
    sectorId: 'METRO_NORD',
    comarca: 'Vallès Occidental',
    status: 'en_verificacio',
    assigned_unit: 'PVI-MN-04',
    notes: 'Creuament òptim de 2 torres fixes i 1 unitat mòbil. Visual ciutadana pendent com a referència.'
  });
  const fire1 = { lat: 41.5255, lon: 2.0785 };

  await syncService.pushSighting(createSimulatedSighting({
    incidentId: inc1.id, callsign: tCollserola.code, role: 'tower',
    originLat: tCollserola.lat, originLon: tCollserola.lon,
    targetLat: fire1.lat, targetLon: fire1.lon, errorDeg: 0.4, gpsAcc: 1, minutesAgo: 6,
    smokeCant: { color: 'gris_fosc', evolucio: 'augment', forma: 'inclinada', ventDir: 'NE', densitat: 'densa', baseFocus: 'unic', distanciaEst: '>10km', tipusAparent: 'forestal', alineacions: 'Rere carena Cerdanyola, direcció Sant Quirze' }
  }));

  await syncService.pushSighting(createSimulatedSighting({
    incidentId: inc1.id, callsign: tPuigCreu.code, role: 'tower',
    originLat: tPuigCreu.lat, originLon: tPuigCreu.lon,
    targetLat: fire1.lat, targetLon: fire1.lon, errorDeg: -0.6, gpsAcc: 1, minutesAgo: 4,
    smokeCant: { color: 'gris_fosc', evolucio: 'augment', forma: 'inclinada', ventDir: 'NE', densitat: 'mitjana', baseFocus: 'unic', distanciaEst: '>10km', tipusAparent: 'forestal', alineacions: 'A la dreta de Sabadell sud' }
  }));

  await syncService.pushSighting(createSimulatedSighting({
    incidentId: inc1.id, callsign: 'PVI-MN-04', role: 'pvi',
    originLat: 41.5410, originLon: 2.1380,
    targetLat: fire1.lat, targetLon: fire1.lon, errorDeg: 1.2, gpsAcc: 8, minutesAgo: 2,
    smokeCant: { color: 'gris_fosc', evolucio: 'augment', forma: 'bolet', densitat: 'densa', baseFocus: 'unic', distanciaEst: '5-10km', tipusAparent: 'forestal', alineacions: 'Vessant nord autopista AP-7' }
  }));

  await syncService.pushSighting(createSimulatedSighting({
    incidentId: inc1.id, callsign: 'CIUTADA-842', role: 'citizen',
    originLat: 41.4980, originLon: 2.0420,
    targetLat: fire1.lat, targetLon: fire1.lon, errorDeg: 3.5, gpsAcc: 22, validationStatus: 'pendent', minutesAgo: 1,
    smokeCant: { color: 'gris_clar', tipusAparent: 'forestal', alineacions: 'Fum visible des de pista forestal' }
  }));

  const inc2 = await syncService.pushIncident({
    code: 'G31T-2026-0102',
    title: 'Avís Preliminar — Vallirana / Ordal',
    sectorId: 'METRO_SUD',
    comarca: 'Baix Llobregat',
    status: 'detectat',
    assigned_unit: '',
    notes: 'Generat automàticament per 2 avisos ciutadans. Pendent de visual professional o validació.'
  });
  const fire2 = { lat: 41.3850, lon: 1.9210 };

  await syncService.pushSighting(createSimulatedSighting({
    incidentId: inc2.id, callsign: 'CIUTADA-119', role: 'citizen',
    originLat: 41.4090, originLon: 1.9580,
    targetLat: fire2.lat, targetLon: fire2.lon, errorDeg: -2.1, gpsAcc: 18, validationStatus: 'pendent', minutesAgo: 5,
    smokeCant: { color: 'blanc', evolucio: 'estable', tipusAparent: 'desconegut', alineacions: 'Fum blanc darrere urbanització' }
  }));

  await syncService.pushSighting(createSimulatedSighting({
    incidentId: inc2.id, callsign: 'CIUTADA-304', role: 'citizen',
    originLat: 41.3660, originLon: 1.8820,
    targetLat: fire2.lat, targetLon: fire2.lon, errorDeg: 2.8, gpsAcc: 24, validationStatus: 'pendent', minutesAgo: 3,
    smokeCant: { color: 'gris_clar', evolucio: 'augment', tipusAparent: 'forestal', alineacions: 'Des de mirador N-340' }
  }));

  const inc3 = await syncService.pushIncident({
    code: 'G31T-2026-0103',
    title: 'Columna Bages Sud — Prova Outlier',
    sectorId: 'CAT_CENTRAL',
    comarca: 'Bages',
    status: 'en_verificacio',
    assigned_unit: 'GP-SANTLL',
    notes: 'Demostració de filtre LOO: la unitat mòbil presenta error magnètic (+24°) i és exclosa automàticament.'
  });
  const fire3 = { lat: 41.7010, lon: 1.7750 };

  await syncService.pushSighting(createSimulatedSighting({
    incidentId: inc3.id, callsign: tMontserrat.code, role: 'tower',
    originLat: tMontserrat.lat, originLon: tMontserrat.lon,
    targetLat: fire3.lat, targetLon: fire3.lon, errorDeg: 0.3, gpsAcc: 1, minutesAgo: 7,
    smokeCant: { color: 'gris_fosc', evolucio: 'estable', forma: 'vertical', densitat: 'mitjana', baseFocus: 'unic', tipusAparent: 'forestal' }
  }));

  await syncService.pushSighting(createSimulatedSighting({
    incidentId: inc3.id, callsign: tCastelltallat.code, role: 'tower',
    originLat: tCastelltallat.lat, originLon: tCastelltallat.lon,
    targetLat: fire3.lat, targetLon: fire3.lon, errorDeg: -0.5, gpsAcc: 1, minutesAgo: 6,
    smokeCant: { color: 'gris_fosc', evolucio: 'estable', forma: 'vertical', densitat: 'mitjana', baseFocus: 'unic', tipusAparent: 'forestal' }
  }));

  await syncService.pushSighting(createSimulatedSighting({
    incidentId: inc3.id, callsign: 'PVI-CC-02 (Error Mag.)', role: 'pvi',
    originLat: 41.6780, originLon: 1.8620,
    targetLat: fire3.lat, targetLon: fire3.lon, errorDeg: 24.0, gpsAcc: 14, minutesAgo: 4,
    smokeCant: { color: 'gris_clar', alineacions: 'Lectura presa al costat del vehicle (possible interferència)' }
  }));

  await syncService.pushSighting(createSimulatedSighting({
    incidentId: null, callsign: tCellecs.code, role: 'tower',
    originLat: tCellecs.lat, originLon: tCellecs.lon,
    targetLat: fire1.lat, targetLon: fire1.lon, errorDeg: 0.7, gpsAcc: 1, minutesAgo: 1,
    smokeCant: { color: 'gris_fosc', evolucio: 'augment', densitat: 'mitjana', tipusAparent: 'forestal', alineacions: "Columna llunyana cap a l'Oest" }
  }));

  state.selectedIncidentId = inc1.id;
  syncService.broadcast('RESET_DEMO', {});
  return { inc1, inc2, inc3 };
}

export async function injectLiveProfessionalConfirmation(incidentId) {
  const tOrdal = getTowerById('t-ordal');
  const tVicenc = getTowerById('t-puigvicenc');
  const fire2 = { lat: 41.3850, lon: 1.9210 };

  await syncService.pushSighting(createSimulatedSighting({
    incidentId,
    callsign: tOrdal.code,
    role: 'tower',
    originLat: tOrdal.lat,
    originLon: tOrdal.lon,
    targetLat: fire2.lat,
    targetLon: fire2.lon,
    errorDeg: 0.3,
    gpsAcc: 1,
    minutesAgo: 0,
    smokeCant: { color: 'gris_fosc', evolucio: 'augment', forma: 'inclinada', ventDir: 'SE', densitat: 'densa', baseFocus: 'unic', tipusAparent: 'forestal', alineacions: 'Confirmat des de torre Ordal' }
  }));

  await syncService.pushSighting(createSimulatedSighting({
    incidentId,
    callsign: tVicenc.code,
    role: 'tower',
    originLat: tVicenc.lat,
    originLon: tVicenc.lon,
    targetLat: fire2.lat,
    targetLon: fire2.lon,
    errorDeg: -0.4,
    gpsAcc: 1,
    minutesAgo: 0,
    smokeCant: { color: 'gris_fosc', evolucio: 'augment', forma: 'inclinada', ventDir: 'SE', densitat: 'densa', baseFocus: 'unic', tipusAparent: 'forestal', alineacions: 'Creuament confirmat des de Puig Vicenç' }
  }));
}
