/**
 * @fileoverview Mode Demo Interactiu amb activació per codi des de Coordinació, entorn sandbox
 * 100% en memòria (no modifica mai Supabase ni IndexedDB) i tutorial guiat pas a pas amb
 * finestretes explicatives i focus visual (spotlight) sobre cada element de la Sala de Control.
 * @project Guaita31T
 * @module ui/demo-tour
 * @version 3.5.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { state, getAllTowers, notifyState, generateUuid } from '../core/state.js';
import {
  latLonToUtm31T,
  utmDistanceAndBearing,
  computeMeridianConvergence,
  DEFAULT_DECLINATION_DEG,
  normalizeDeg
} from '../core/geo-math.js';
import { TOWERS_CATALOG } from '../data/towers-catalog.js';
import { syncService } from '../services/sync-service.js';
import { mapEngine } from '../map/map-engine.js';
import { showToast } from '../app.js';

export const DEMO_ACCESS_CODE = 'DIBA2027';

let tourActive = false;
let currentStepIdx = 0;
let demoScenarioIds = { inc1: null, inc2: null, inc3: null };
let keyHandler = null;
let resizeHandler = null;

function findDemoTower(code, fallbackIndex = 0) {
  const pool = getAllTowers();
  return (
    pool.find((t) => t.code.toUpperCase() === code.toUpperCase()) ||
    TOWERS_CATALOG.find((t) => t.code.toUpperCase() === code.toUpperCase()) ||
    pool[fallbackIndex] ||
    TOWERS_CATALOG[0]
  );
}

function makeDemoSighting({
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
    origin_utm_x: Number(originUtm.utmX.toFixed(1)),
    origin_utm_y: Number(originUtm.utmY.toFixed(1)),
    gps_accuracy_m: gpsAcc,
    azimuth_magnetic_deg: Number(azimuthMag.toFixed(1)),
    declination_deg: DEFAULT_DECLINATION_DEG,
    convergence_deg: Number(convergence.toFixed(2)),
    azimuth_grid_deg: Number(azimuthGrid.toFixed(1)),
    angular_sigma_deg: role === 'tower' ? 1.5 : role === 'park_ranger' ? 2.5 : role === 'citizen' ? 6.0 : 3.0,
    validation_status: validationStatus || (role === 'citizen' ? 'pendent' : 'validada'),
    weight_multiplier: 1.0,
    force_include: false,
    smoke_cant: smokeCant,
    photo_data: null,
    captured_at: capturedAt,
    synced_at: capturedAt
  };
}

export function buildDemoScenariosPayload() {
  const tL = findDemoTower('T-L', 8);
  const tM = findDemoTower('T-M', 9);
  const tObac = findDemoTower('T-OBAC', 19);
  const tCellecs = findDemoTower('T-CELLECS', 18);
  const tSantElies = findDemoTower('T-SANTELIES', 20);

  const now = Date.now();
  const inc1Id = generateUuid();
  const inc2Id = generateUuid();
  const inc3Id = generateUuid();
  demoScenarioIds = { inc1: inc1Id, inc2: inc2Id, inc3: inc3Id };

  const fire1 = { lat: 41.5255, lon: 2.0785 };
  const fire2 = { lat: 41.3850, lon: 1.9450 };
  const fire3 = { lat: 41.6480, lon: 2.4150 };

  const incidents = [
    {
      id: inc1Id,
      code: 'DEMO-2027-0101',
      title: 'Columna Serra de Galliners — Vallès Occ.',
      sectorId: 'METRO_NORD',
      comarca: 'Vallès Occidental',
      status: 'en_verificacio',
      assigned_unit: 'AG-MN-01',
      notes: 'Escenari 1 (Oficial): creuament òptim de 2 torres reals (T-L i T-M) + 1 unitat mòbil. Inclou 1 avís ciutadà pendent aïllat.',
      created_at: new Date(now - 8 * 60000).toISOString(),
      updated_at: new Date(now - 1 * 60000).toISOString()
    },
    {
      id: inc2Id,
      code: 'DEMO-2027-0102',
      title: 'Avís Preliminar — Corbera / Vallirana',
      sectorId: 'METRO_SUD',
      comarca: 'Baix Llobregat',
      status: 'detectat',
      assigned_unit: '',
      notes: 'Escenari 2 (Preliminar): generat únicament per 2 avisos ciutadans convergents. Pendent de confirmació professional.',
      created_at: new Date(now - 6 * 60000).toISOString(),
      updated_at: new Date(now - 2 * 60000).toISOString()
    },
    {
      id: inc3Id,
      code: 'DEMO-2027-0103',
      title: 'Columna Baix Montseny — Prova Outlier',
      sectorId: 'METRO_NORD',
      comarca: 'Vallès Oriental',
      status: 'en_verificacio',
      assigned_unit: 'GP-MONTSENY',
      notes: 'Escenari 3 (Filtre LOO): 2 torres convergents + 1 unitat amb error magnètic (+24°) exclosa automàticament com a OUTLIER.',
      created_at: new Date(now - 9 * 60000).toISOString(),
      updated_at: new Date(now - 3 * 60000).toISOString()
    }
  ];

  const sightings = [
    // Escenari 1: Oficial (T-L + T-M + AG-MN-01 + CIUTADA-842 pendent)
    makeDemoSighting({
      incidentId: inc1Id, callsign: tL.code, role: 'tower',
      originLat: tL.lat, originLon: tL.lon, targetLat: fire1.lat, targetLon: fire1.lon,
      errorDeg: 0.4, gpsAcc: 1, minutesAgo: 7,
      smokeCant: { color: 'gris_fosc', evolucio: 'augment', forma: 'inclinada', densitat: 'densa', baseFocus: 'unic', tipusAparent: 'forestal', alineacions: 'Rere carena Cerdanyola, direcció Sant Quirze' }
    }),
    makeDemoSighting({
      incidentId: inc1Id, callsign: tM.code, role: 'tower',
      originLat: tM.lat, originLon: tM.lon, targetLat: fire1.lat, targetLon: fire1.lon,
      errorDeg: -0.6, gpsAcc: 1, minutesAgo: 5,
      smokeCant: { color: 'gris_fosc', evolucio: 'augment', forma: 'inclinada', densitat: 'mitjana', baseFocus: 'unic', tipusAparent: 'forestal', alineacions: 'A la dreta de Sabadell sud' }
    }),
    makeDemoSighting({
      incidentId: inc1Id, callsign: 'AG-MN-01', role: 'pvi',
      originLat: 41.5410, originLon: 2.1380, targetLat: fire1.lat, targetLon: fire1.lon,
      errorDeg: 1.1, gpsAcc: 8, minutesAgo: 3,
      smokeCant: { color: 'gris_fosc', evolucio: 'augment', forma: 'bolet', densitat: 'densa', baseFocus: 'unic', tipusAparent: 'forestal', alineacions: 'Vessant nord autopista AP-7' }
    }),
    makeDemoSighting({
      incidentId: inc1Id, callsign: 'CIUTADA-842', role: 'citizen',
      originLat: 41.4980, originLon: 2.0420, targetLat: fire1.lat, targetLon: fire1.lon,
      errorDeg: 3.4, gpsAcc: 22, validationStatus: 'pendent', minutesAgo: 2,
      smokeCant: { color: 'gris_clar', tipusAparent: 'forestal', alineacions: 'Fum visible des de pista forestal (pendent de validació)' }
    }),

    // Escenari 2: Preliminar (2 avisos ciutadans pendents)
    makeDemoSighting({
      incidentId: inc2Id, callsign: 'CIUTADA-119', role: 'citizen',
      originLat: 41.4090, originLon: 1.9780, targetLat: fire2.lat, targetLon: fire2.lon,
      errorDeg: -2.0, gpsAcc: 18, validationStatus: 'pendent', minutesAgo: 5,
      smokeCant: { color: 'blanc', evolucio: 'estable', tipusAparent: 'desconegut', alineacions: 'Fum blanc darrere urbanització' }
    }),
    makeDemoSighting({
      incidentId: inc2Id, callsign: 'CIUTADA-304', role: 'citizen',
      originLat: 41.3660, originLon: 1.9020, targetLat: fire2.lat, targetLon: fire2.lon,
      errorDeg: 2.6, gpsAcc: 24, validationStatus: 'pendent', minutesAgo: 3,
      smokeCant: { color: 'gris_clar', evolucio: 'augment', tipusAparent: 'forestal', alineacions: 'Des de mirador N-340' }
    }),

    // Escenari 3: Detecció automàtica d'Outlier (LOO)
    makeDemoSighting({
      incidentId: inc3Id, callsign: tCellecs.code, role: 'tower',
      originLat: tCellecs.lat, originLon: tCellecs.lon, targetLat: fire3.lat, targetLon: fire3.lon,
      errorDeg: 0.3, gpsAcc: 1, minutesAgo: 8,
      smokeCant: { color: 'gris_fosc', evolucio: 'estable', forma: 'vertical', densitat: 'mitjana', baseFocus: 'unic', tipusAparent: 'forestal' }
    }),
    makeDemoSighting({
      incidentId: inc3Id, callsign: tSantElies.code, role: 'tower',
      originLat: tSantElies.lat, originLon: tSantElies.lon, targetLat: fire3.lat, targetLon: fire3.lon,
      errorDeg: -0.5, gpsAcc: 1, minutesAgo: 6,
      smokeCant: { color: 'gris_fosc', evolucio: 'estable', forma: 'vertical', densitat: 'mitjana', baseFocus: 'unic', tipusAparent: 'forestal' }
    }),
    makeDemoSighting({
      incidentId: inc3Id, callsign: 'AG-VO-02 (Error Mag.)', role: 'pvi',
      originLat: 41.6150, originLon: 2.3420, targetLat: fire3.lat, targetLon: fire3.lon,
      errorDeg: 24.0, gpsAcc: 14, minutesAgo: 4,
      smokeCant: { color: 'gris_clar', alineacions: 'Lectura presa al costat del vehicle (interferència magnètica simulada +24°)' }
    }),

    // Visual entrant a la safata sense agrupar (apunta exactament cap a l'Escenari 1 per demostrar l'associació intel·ligent)
    makeDemoSighting({
      incidentId: null, callsign: tObac.code, role: 'tower',
      originLat: tObac.lat, originLon: tObac.lon, targetLat: fire1.lat, targetLon: fire1.lon,
      errorDeg: 0.5, gpsAcc: 1, minutesAgo: 1,
      smokeCant: { color: 'gris_fosc', evolucio: 'augment', densitat: 'densa', tipusAparent: 'forestal', alineacions: 'Columna confirmada cap al Sud-Est (safata intel·ligent)' }
    })
  ];

  const auditLog = [
    {
      id: generateUuid(),
      incident_id: inc1Id,
      actor_callsign: 'Sala de Control (Mode Demo)',
      action: 'INCIDENT_UPDATED',
      payload_diff: { status_from: 'detectat', status_to: 'en_verificacio', unit_from: '', unit_to: 'AG-MN-01' },
      created_at: new Date(now - 3 * 60000).toISOString()
    },
    {
      id: generateUuid(),
      incident_id: inc1Id,
      actor_callsign: tM.code,
      action: 'SIGHTING_RECEIVED',
      payload_diff: { callsign: tM.code, azimuth_grid_deg: sightings[1].azimuth_grid_deg },
      created_at: new Date(now - 5 * 60000).toISOString()
    },
    {
      id: generateUuid(),
      incident_id: inc1Id,
      actor_callsign: 'Sala de Control (Mode Demo)',
      action: 'INCIDENT_CREATED',
      payload_diff: { code: 'DEMO-2027-0101', status: 'detectat' },
      created_at: new Date(now - 8 * 60000).toISOString()
    }
  ];

  const profiles = [
    { id: 'demo-coord-1', callsign: 'COORD-DIBA', role: 'coord', sector_id: 'METRO_NORD', is_active: true, is_admin: true },
    { id: 'demo-pvi-1', callsign: 'AG-MN-01', role: 'pvi', sector_id: 'METRO_NORD', is_active: true },
    { id: 'demo-pvi-2', callsign: 'AG-MS-02', role: 'pvi', sector_id: 'METRO_SUD', is_active: true },
    { id: 'demo-tower-1', callsign: 'T-OBAC', role: 'tower', sector_id: 'METRO_NORD', is_active: true },
    { id: 'demo-ranger-1', callsign: 'GP-MONTSENY', role: 'park_ranger', sector_id: 'METRO_NORD', is_active: true },
    { id: 'demo-adf-1', callsign: 'ADF-247', role: 'adf', sector_id: 'METRO_NORD', is_active: true }
  ];

  return { incidents, sightings, auditLog, profiles, selectedIncidentId: inc1Id };
}

/* ============================================================================
 * DEFINICIÓ DELS 14 PASSOS DEL TUTORIAL INTERACTIU PAS A PAS
 * ========================================================================== */
function getTourSteps() {
  return [
    {
      selector: null,
      badge: 'ENTORN SANDBOX SEGUR',
      title: 'Benvingut al Mode Demo Interactiu de Guaita31T',
      body: 'Aquest recorregut pas a pas t’ensenya totes les capacitats de la Sala de Control sobre 3 escenaris forestals realistes carregats exclusivament en memòria.',
      tip: 'Cap canvi que facis aquí (validar visuals, fusionar, afegir torres o eliminar incidents) s’escriu a la base de dades real de Supabase. En sortir del Mode Demo, tot torna intacte.'
    },
    {
      selector: '#sala-tools-card',
      badge: 'EINES DE SALA DE CONTROL',
      title: 'Gestió completa sense sortir de pantalla',
      body: 'Des d’aquesta barra superior accedeixes en 1 clic a les quatre eines clau de coordinació: «+ Visual Ràdio» (per rumbs cantats per emissora en 5 s), «Torres» (catàleg dinàmic de les 21 torres amb importació CSV), «Estadístiques» (KPIs de campanya) i «Personal» (gestió d’usuaris i bloquejos sense tocar SQL).',
      tip: 'Al final del tutorial podràs obrir lliurement cada botó i provar-ho tot en directe.'
    },
    {
      selector: '#coord-incidents-card',
      badge: 'CICLE DE VIDA I FILTRES',
      title: 'Incidents actius, filtres territorials i estats',
      body: 'Filtra a l’instant entre Actius, Tots o Arxivats (tancats i falses alarmes), així com per Sector i Comarca. Cada targeta mostra una etiqueta clara segons la qualitat del càlcul: Oficial (verd), Preliminar (ambre) o Pendent (vermell).',
      tip: 'Ara tenim 3 escenaris carregats: 1 Oficial al Vallès, 1 Preliminar ciutadà al Baix Llobregat i 1 prova d’Outlier al Baix Montseny.'
    },
    {
      selector: '#coord-inbox-card',
      badge: 'SAFATA INTEL·LIGENT + AVÍS ACÚSTIC',
      title: 'Visuals entrants amb agrupació suggerida en 1 clic',
      body: 'Quan una torre, un agent o un ciutadà envia una visual nova, entra aquí amb avís acústic bitonal. El motor analitza si el raig apunta cap a algun incident actiu (< 1,5 km i <= 12°) i et proposa directament agrupar-la (com ara T-OBAC cap a DEMO-2027-0101).',
      tip: 'També pots crear un incident nou a partir d’una visual o buidar la safata arxivant els descarts a l’auditoria.'
    },
    {
      selector: '.map-toolbar',
      badge: 'CARTOGRAFIA OFICIAL ICGC + WMS',
      title: 'Capes oficials de Catalunya i Cadastre superposables',
      body: 'Alterna entre ICGC Topogràfic, ICGC Ortofoto i OpenStreetMap. Les caselles superposables activen en directe els Límits Municipals i Comarcals (WMS ICGC), el parcel·lari del Cadastre i les 21 Torres actives.',
      tip: 'També disposes del Regle Tàctic de 2 clics per mesurar a l’instant la distància exacta i el rumb UTM fins a una urbanització, pista o punt d’aigua.'
    },
    {
      selector: '#offline-radar-canvas',
      badge: '100% OPERATIU SENSE INTERNET',
      title: 'Radar Vectorial SVG Offline',
      body: 'Hem activat en directe el Radar Offline SVG. Si cau la xarxa o els servidors de mapes, Sala de Control continua veient els raigs, els cons d’incertesa angular, l’el·lipse d’error, les torres properes i anells de 2, 5 i 10 km en coordenades UTM 31T reals.',
      tip: 'En passar al següent pas tornarem automàticament al visor cartogràfic ICGC.',
      onEnter: () => {
        const inc = state.incidents.find((i) => i.id === demoScenarioIds.inc1) || state.incidents[0];
        if (inc) {
          state.selectedIncidentId = inc.id;
          notifyState('demo_step');
          const sights = state.sightings.filter((s) => s.incident_id === inc.id);
          mapEngine.setRadarMode(true, inc, sights);
        }
      },
      onLeave: () => {
        mapEngine.setRadarMode(false);
      }
    },
    {
      selector: '#map-canvas',
      badge: 'MOTOR GEODÈSIC ETRS89 UTM 31T',
      title: 'Raigs, cons d’error angular i el·lipse al 95%',
      body: 'Cada observador dibuixa un raig amb el seu con d’incertesa (±1,5° torres, ±3° agents, ±6° ciutadans). L’estimador IRLS pondera perfil, precisió GPS i distància per dibuixar el punt focus i l’el·lipse d’incertesa estadística al 95%.',
      tip: 'A la cantonada inferior esquerra del mapa veus sempre les coordenades ETRS89 UTM 31T en temps real allà on mous el cursor.',
      onEnter: () => {
        mapEngine.setRadarMode(false);
        if (demoScenarioIds.inc1) {
          state.selectedIncidentId = demoScenarioIds.inc1;
          state.activeSightingsTab = 'validada';
          notifyState('demo_step');
        }
      }
    },
    {
      selector: '#coord-detail-main-card',
      badge: 'TRIANGULACIÓ OFICIAL + MUNICIPI',
      title: 'Coordenades exactes, GDOP i terme municipal',
      body: 'Aquesta fitxa concentra la lectura oficial: coordenades ETRS89 UTM 31T, municipi detectat automàticament, incertesa (±m), angle de tall entre raigs (amb alerta GDOP si < 15°), estat de l’incident, unitat assignada i botons d’exportació SIG (GPX, KML, GeoJSON, CSV, JSON i Informe imprimible).',
      tip: 'També inclou el botó «Fusionar» per unir dos incidents duplicats conservant totes les visuals i l’auditoria.'
    },
    {
      selector: '#btn-dispatch-emergencies',
      badge: 'DESPATX IMMEDIAT EN 1 CLIC',
      title: 'Enviar ubicació a Bombers, Agents Rurals i ADF',
      body: 'Aquest botó obre el panell de despatx operatiu: genera un missatge curt per WhatsApp/Ràdio, fitxer GPX per a OsmAnd/Garmin, enllaç directe al Visor Focus ICGC (sense login, amb xinxeta exacta i seguiment GPS propi) i un Codi QR offline escanejable directament des de la pantalla.',
      tip: 'En acabar el tutorial, fes clic aquí i prova d’escanejar el Codi QR amb el teu mòbil.'
    },
    {
      selector: '#coord-radio-suggest-box',
      fallbackSelector: '#btn-inc-add-radio',
      badge: 'INTEL·LIGÈNCIA OPERATIVA DE SALA',
      title: 'Suggeridor automàtic de torres per ràdio',
      body: 'El sistema analitza totes les torres actives que encara no han donat visual i et suggereix les 2 millors per demanar confirmació creuada per emissora, indicant el rumb UTM exacte on han de mirar i la distància en quilòmetres.',
      tip: 'Amb el botó «+ Ràdio» de la secció inferior introdueixes el rumb cantat en menys de 5 segons.'
    },
    {
      selector: '#coord-sightings-card',
      badge: 'MODERACIÓ I BLINDATGE CIUTADÀ',
      title: 'Visuals classificades en 3 pestanyes i control de pes',
      body: 'Les visuals s’organitzen en Validades, Nous avisos i Descartades (restaurables). A cada visual hi veus la descripció de la columna de fum, la fotografia amb segell HUD i un selector de pes estadístic (×0,25 a ×2,0).',
      tip: 'Fixa’t que hi ha «1 nou avís» ciutadà (CIUTADA-842): queda aïllat en discontínua perquè mai no alteri una Triangulació Oficial.'
    },
    {
      selector: '#coord-detail-main-card',
      badge: 'ESCENARI 2 · TRIANGULACIÓ PRELIMINAR',
      title: 'Com gestionem avisos ciutadans abans de confirmar',
      body: 'Hem seleccionat automàticament l’incident DEMO-2027-0102 (Corbera / Vallirana), format només per 2 avisos ciutadans pendents. El sistema calcula una Triangulació Preliminar (No Confirmada) en color ambre perquè Sala tingui una orientació immediata sense confondre-la mai amb un focus oficial.',
      tip: 'Tan bon punt entrin visuals professionals o validis els avisos, l’incident ascendeix automàticament a Oficial.',
      onEnter: () => {
        if (demoScenarioIds.inc2) {
          state.selectedIncidentId = demoScenarioIds.inc2;
          state.activeSightingsTab = 'pendent';
          notifyState('demo_step');
        }
      }
    },
    {
      selector: '#coord-sightings-card',
      badge: 'ESCENARI 3 · DETECCIÓ AUTOMÀTICA D’OUTLIERS',
      title: 'Filtre estadístic Leave-One-Out (LOO)',
      body: 'Ara hem saltat a l’incident DEMO-2027-0103 (Baix Montseny): 2 torres creuen correctament, però la unitat mòbil AG-VO-02 té un error magnètic de +24° per interferència d’un vehicle. L’algoritme LOO la detecta, la marca en vermell com a OUTLIER i l’exclou automàticament del focus!',
      tip: 'El coordinador manté sempre l’última paraula amb el botó «Forçar inclusió» si calgués.',
      onEnter: () => {
        if (demoScenarioIds.inc3) {
          state.selectedIncidentId = demoScenarioIds.inc3;
          state.activeSightingsTab = 'validada';
          notifyState('demo_step');
        }
      }
    },
    {
      selector: '#inc-audit-details',
      fallbackSelector: '#coord-detail-panel',
      badge: 'TRAÇABILITAT FORENSE I FINAL DEL TUTORIAL',
      title: 'Auditoria immutable, Mode Nit i exploració lliure',
      body: 'Cada creació, validació, canvi d’estat o fusió queda registrada de forma immutable a l’Historial d’Auditoria. A dalt a la dreta també disposes del Mode Nit per a guàrdies prolongades, control de So i instal·lació nativa PWA.',
      tip: 'En prémer «Explorar en Mode Demo» pots tocar-ho tot lliurement (obrir Estadístiques, Torres, Despatx QR o provar el Regle Tàctic). Quan vulguis tornar a les dades reals, prem «Sortir del Mode Demo» a la barra superior.',
      onEnter: () => {
        if (demoScenarioIds.inc1) {
          state.selectedIncidentId = demoScenarioIds.inc1;
          state.activeSightingsTab = 'validada';
          notifyState('demo_step');
          setTimeout(() => {
            const det = document.getElementById('inc-audit-details');
            if (det) det.open = true;
          }, 80);
        }
      }
    }
  ];
}

/* ============================================================================
 * RENDERITZACIÓ DEL SPOTLIGHT I LA FINESTRETA EXPLICATIVA FLOTANT
 * ========================================================================== */
function removeTourOverlayDom() {
  document.getElementById('demo-tour-backdrop')?.remove();
  document.getElementById('demo-tour-spotlight')?.remove();
  document.getElementById('demo-tour-popover')?.remove();
  if (keyHandler) {
    window.removeEventListener('keydown', keyHandler);
    keyHandler = null;
  }
  if (resizeHandler) {
    window.removeEventListener('resize', resizeHandler);
    resizeHandler = null;
  }
}

export function closeDemoTour() {
  if (!tourActive) return;
  const steps = getTourSteps();
  const prevStep = steps[currentStepIdx];
  if (prevStep?.onLeave) prevStep.onLeave();
  tourActive = false;
  removeTourOverlayDom();
}

function positionTourElements(step) {
  const spotlight = document.getElementById('demo-tour-spotlight');
  const popover = document.getElementById('demo-tour-popover');
  if (!spotlight || !popover) return;

  let targetEl = step.selector ? document.querySelector(step.selector) : null;
  if ((!targetEl || targetEl.offsetParent === null) && step.fallbackSelector) {
    targetEl = document.querySelector(step.fallbackSelector);
  }

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const pw = Math.min(390, vw - 24);
  popover.style.width = `${pw}px`;
  const ph = popover.offsetHeight || 260;

  if (!targetEl || targetEl.offsetParent === null) {
    // Centered welcome/fallback mode
    spotlight.style.opacity = '0';
    spotlight.style.width = '0px';
    spotlight.style.height = '0px';
    popover.style.left = `${Math.max(12, Math.round((vw - pw) / 2))}px`;
    popover.style.top = `${Math.max(16, Math.round((vh - ph) / 2))}px`;
    return;
  }

  targetEl.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
  const r = targetEl.getBoundingClientRect();
  const pad = 6;
  const sx = Math.max(4, r.left - pad);
  const sy = Math.max(4, r.top - pad);
  const sw = Math.min(vw - sx - 4, r.width + pad * 2);
  const sh = Math.min(vh - sy - 4, r.height + pad * 2);

  spotlight.style.opacity = '1';
  spotlight.style.left = `${sx}px`;
  spotlight.style.top = `${sy}px`;
  spotlight.style.width = `${sw}px`;
  spotlight.style.height = `${sh}px`;

  // Smart popover placement: right -> left -> bottom -> top -> centered bottom
  const gap = 16;
  let left = 12;
  let top = 12;

  if (vw - (sx + sw) >= pw + gap + 12) {
    left = sx + sw + gap;
    top = sy + Math.min(0, vh - sy - ph - 16);
  } else if (sx >= pw + gap + 12) {
    left = sx - pw - gap;
    top = sy + Math.min(0, vh - sy - ph - 16);
  } else if (vh - (sy + sh) >= ph + gap + 12) {
    left = sx + (sw - pw) / 2;
    top = sy + sh + gap;
  } else if (sy >= ph + gap + 12) {
    left = sx + (sw - pw) / 2;
    top = sy - ph - gap;
  } else {
    left = (vw - pw) / 2;
    top = vh - ph - 18;
  }

  left = Math.max(12, Math.min(vw - pw - 12, Math.round(left)));
  top = Math.max(12, Math.min(vh - ph - 12, Math.round(top)));

  popover.style.left = `${left}px`;
  popover.style.top = `${top}px`;
}

function renderTourStep() {
  const steps = getTourSteps();
  const step = steps[currentStepIdx];
  if (!step) return;

  if (step.onEnter) step.onEnter();

  // Wait one frame for any state re-render (incident switch / radar toggle / details open)
  requestAnimationFrame(() => {
    setTimeout(() => {
      if (!tourActive) return;

      let backdrop = document.getElementById('demo-tour-backdrop');
      if (!backdrop) {
        backdrop = document.createElement('div');
        backdrop.id = 'demo-tour-backdrop';
        backdrop.className = 'demo-tour-backdrop';
        document.body.appendChild(backdrop);
      }

      let spotlight = document.getElementById('demo-tour-spotlight');
      if (!spotlight) {
        spotlight = document.createElement('div');
        spotlight.id = 'demo-tour-spotlight';
        spotlight.className = 'demo-tour-spotlight';
        document.body.appendChild(spotlight);
      }

      let popover = document.getElementById('demo-tour-popover');
      if (!popover) {
        popover = document.createElement('div');
        popover.id = 'demo-tour-popover';
        popover.className = 'demo-tour-popover';
        popover.setAttribute('role', 'dialog');
        popover.setAttribute('aria-modal', 'true');
        document.body.appendChild(popover);
      }

      const total = steps.length;
      const pct = Math.round(((currentStepIdx + 1) / total) * 100);
      const isFirst = currentStepIdx === 0;
      const isLast = currentStepIdx === total - 1;

      popover.innerHTML = `
        <div class="demo-popover-head">
          <span class="demo-popover-badge">${step.badge}</span>
          <span class="demo-popover-counter">Pas ${currentStepIdx + 1} de ${total}</span>
          <button id="demo-tour-x" type="button" class="btn btn-secondary btn-sm" style="padding:2px 7px;" title="Tancar tutorial">✕</button>
        </div>
        <div class="demo-progress-track"><div class="demo-progress-fill" style="width:${pct}%;"></div></div>
        <h3 class="demo-popover-title">${step.title}</h3>
        <p class="demo-popover-body">${step.body}</p>
        ${step.tip ? `<div class="demo-popover-tip"><strong>Clau operativa:</strong> ${step.tip}</div>` : ''}
        <div class="demo-popover-actions">
          <button id="demo-tour-prev" type="button" class="btn btn-secondary btn-sm" ${isFirst ? 'disabled' : ''}>← Anterior</button>
          <div style="display:flex;gap:6px;">
            ${
              isLast
                ? `<button id="demo-tour-exit-all" type="button" class="btn btn-danger-outline btn-sm">Sortir Mode Demo</button>
                   <button id="demo-tour-finish" type="button" class="btn btn-forest btn-sm">Explorar lliurement</button>`
                : `<button id="demo-tour-skip" type="button" class="btn btn-secondary btn-sm">Explorar</button>
                   <button id="demo-tour-next" type="button" class="btn btn-primary btn-sm">Següent →</button>`
            }
          </div>
        </div>
      `;

      popover.classList.remove('demo-popover-enter');
      void popover.offsetWidth;
      popover.classList.add('demo-popover-enter');
      positionTourElements(step);

      document.getElementById('demo-tour-x').onclick = () => closeDemoTour();

      const prevBtn = document.getElementById('demo-tour-prev');
      if (prevBtn && !isFirst) {
        prevBtn.onclick = () => goToStep(currentStepIdx - 1);
      }

      const nextBtn = document.getElementById('demo-tour-next');
      if (nextBtn) {
        nextBtn.onclick = () => goToStep(currentStepIdx + 1);
      }

      const skipBtn = document.getElementById('demo-tour-skip');
      if (skipBtn) {
        skipBtn.onclick = () => {
          closeDemoTour();
          showToast('Tutorial pausat. Pots explorar lliurement en Mode Demo o reobrir-lo des de la barra superior.');
        };
      }

      const finBtn = document.getElementById('demo-tour-finish');
      if (finBtn) {
        finBtn.onclick = () => {
          closeDemoTour();
          showToast('Tutorial completat! Ara pots provar totes les eines en Mode Demo sense afectar Supabase.');
        };
      }

      const exitAllBtn = document.getElementById('demo-tour-exit-all');
      if (exitAllBtn) {
        exitAllBtn.onclick = async () => {
          await exitDemoMode();
        };
      }
    }, 90);
  });
}

function goToStep(nextIdx) {
  const steps = getTourSteps();
  if (nextIdx < 0 || nextIdx >= steps.length) return;
  const prevStep = steps[currentStepIdx];
  if (prevStep?.onLeave) prevStep.onLeave();
  currentStepIdx = nextIdx;
  renderTourStep();
}

export function startGuidedDemoTour(startIndex = 0) {
  if (!state.demoMode) return;
  tourActive = true;
  currentStepIdx = Math.max(0, startIndex);

  if (keyHandler) window.removeEventListener('keydown', keyHandler);
  keyHandler = (e) => {
    if (!tourActive) return;
    if (e.key === 'Escape') {
      closeDemoTour();
    } else if (e.key === 'ArrowRight') {
      goToStep(currentStepIdx + 1);
    } else if (e.key === 'ArrowLeft') {
      goToStep(currentStepIdx - 1);
    }
  };
  window.addEventListener('keydown', keyHandler);

  if (resizeHandler) window.removeEventListener('resize', resizeHandler);
  resizeHandler = () => {
    if (!tourActive) return;
    const steps = getTourSteps();
    if (steps[currentStepIdx]) positionTourElements(steps[currentStepIdx]);
  };
  window.addEventListener('resize', resizeHandler);

  renderTourStep();
}

/* ============================================================================
 * ENTRADA PER CODI, REINICI I SORTIDA DEL MODE DEMO
 * ========================================================================== */
export function activateDemoMode(launchTour = true) {
  const payload = buildDemoScenariosPayload();
  syncService.enterDemoSandbox(payload);
  showToast('Mode Demo activat (dades simulades en memòria · Supabase protegit).');
  if (launchTour) {
    setTimeout(() => startGuidedDemoTour(0), 160);
  }
}

export function resetDemoScenarios() {
  if (!state.demoMode) return;
  closeDemoTour();
  mapEngine.set3dMode(false);
  mapEngine.setRadarMode(false);
  const payload = buildDemoScenariosPayload();
  syncService.reloadDemoSandbox(payload);
  showToast('Escenaris del Mode Demo reiniciats.');
}

export async function exitDemoMode() {
  closeDemoTour();
  mapEngine.set3dMode(false);
  mapEngine.setRadarMode(false);
  if (!state.demoMode) return;
  state.role = 'coord';
  await syncService.exitDemoSandbox();
  showToast('Has sortit del Mode Demo. Dades reals restaurades.');
}

export function openDemoCodeModal() {
  // Si ja som dins el Mode Demo, rellança directament el tutorial pas a pas
  if (state.demoMode) {
    startGuidedDemoTour(0);
    return;
  }

  let modal = document.getElementById('demo-code-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'demo-code-modal';
    modal.className = 'modal-backdrop';
    document.body.appendChild(modal);
  }

  modal.innerHTML = `
    <div class="card modal-card" style="max-width:420px;">
      <div class="card-title">
        <span>Activar Mode Demo Interactiu</span>
        <button id="dc-close" type="button" class="btn btn-secondary btn-sm">✕</button>
      </div>
      <p style="margin:0 0 10px 0;font-size:0.84rem;color:var(--text-muted);line-height:1.45;">
        Introdueix el codi d’activació per obrir una demostració guiada pas a pas amb 3 escenaris forestals simulats (Oficial, Preliminar i Outlier LOO).
      </p>
      <div class="sub-card" style="margin-bottom:12px;font-size:0.78rem;color:var(--forest-green);font-weight:700;">
        Entorn 100% aïllat: les accions del Mode Demo s’executen només en memòria i mai no modifiquen les dades reals de producció.
      </div>
      <form id="dc-form" style="display:flex;flex-direction:column;gap:10px;">
        <label class="field-lbl">Codi d'accés Demo
          <input id="dc-input" type="password" autocomplete="off" required placeholder="Introdueix el codi d'activació" autofocus />
        </label>
        <div id="dc-error" class="hidden" style="color:var(--danger);font-size:0.8rem;font-weight:700;"></div>
        <div style="display:flex;gap:8px;">
          <button type="submit" class="btn btn-primary" style="flex:1;">Iniciar Mode Demo</button>
          <button id="dc-cancel" type="button" class="btn btn-secondary">Cancel·lar</button>
        </div>
      </form>
    </div>
  `;

  modal.classList.remove('hidden');
  const close = () => modal.classList.add('hidden');
  document.getElementById('dc-close').onclick = close;
  document.getElementById('dc-cancel').onclick = close;

  const input = document.getElementById('dc-input');
  const errEl = document.getElementById('dc-error');
  setTimeout(() => input?.focus(), 40);

  document.getElementById('dc-form').onsubmit = (e) => {
    e.preventDefault();
    const entered = (input.value || '').trim().toUpperCase();
    if (entered !== DEMO_ACCESS_CODE) {
      errEl.textContent = 'Codi incorrecte. Verifica el codi de demostració.';
      errEl.classList.remove('hidden');
      input.select();
      return;
    }
    close();
    activateDemoMode(true);
  };
}
