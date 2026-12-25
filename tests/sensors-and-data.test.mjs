/**
 * @fileoverview Tests unitaris de sensors (AdaptiveCircularLowPass, Nord Vertader iOS)
 * i sanejament de catàleg de torres (normalizeTowerRecord, parseTowersCsv).
 * Execució: node --test tests/sensors-and-data.test.mjs
 * @project Guaita31T
 * @version 3.5.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AdaptiveCircularLowPass,
  resolveCompassHeadingToGrid
} from '../js/hardware/compass-hud.js';
import {
  toFiniteOrNull,
  normalizeTowerRecord,
  parseTowersCsv,
  SMOKE_CANT_OPTIONS,
  parseStaffCsv,
  buildStaffCsvTemplate
} from '../js/data/towers-catalog.js';
import { computeMeridianConvergence, normalizeDeg } from '../js/core/geo-math.js';
import { generateNextIncidentCode, getArchivedDiscardedSightings } from '../js/core/state.js';
import { computeRadarLabelLayout } from '../js/map/offline-radar.js';
import { formatSmokeCantSummary } from '../js/core/labels.js';
import { escapeHtml, escapeAttr, safeImageSrc, safeHttpUrl } from '../js/utils/sanitize.js';
import { APP_VERSION, FEATURE_FLAGS, SUPABASE_CONFIG } from '../js/config/supabase-config.js';

test('1. AdaptiveCircularLowPass: ignora NaN/Infinity sense corrompre sinState/cosState', () => {
  const filter = new AdaptiveCircularLowPass();

  // NaN inicial abans de cap lectura vàlida
  const r0 = filter.update(NaN, 1000);
  assert.equal(r0.ignored, true);
  assert.equal(r0.filteredDeg, null);
  assert.equal(filter.sinState, null);
  assert.equal(filter.cosState, null);

  // Lectura vàlida
  const r1 = filter.update(90, 1050);
  assert.equal(r1.ignored, false);
  assert.ok(Math.abs(r1.filteredDeg - 90) < 1e-6);

  const prevSin = filter.sinState;
  const prevCos = filter.cosState;

  // Lectures corruptes posteriors (NaN, Infinity, -Infinity) no corrompen l'estat
  for (const bad of [NaN, Infinity, -Infinity]) {
    const rb = filter.update(bad, 1100);
    assert.equal(rb.ignored, true);
    assert.ok(Math.abs(rb.filteredDeg - 90) < 1e-6);
    assert.equal(filter.sinState, prevSin);
    assert.equal(filter.cosState, prevCos);
  }

  // Continuïtat normal després de lectures corruptes
  const r2 = filter.update(95, 1150);
  assert.equal(r2.ignored, false);
  assert.ok(Number.isFinite(r2.filteredDeg) && r2.filteredDeg > 90 && r2.filteredDeg <= 95);
});

test('2. AdaptiveCircularLowPass: sense divisió per zero quan fastDeg === deadbandDeg o fastDeg < deadbandDeg', () => {
  const fEq = new AdaptiveCircularLowPass({ deadbandDeg: 5.0, fastDeg: 5.0 });
  const a1 = fEq.update(10, 1000);
  const a2 = fEq.update(20, 1100);
  assert.ok(Number.isFinite(a1.filteredDeg));
  assert.ok(Number.isFinite(a2.filteredDeg));
  assert.ok(Number.isFinite(fEq.sinState) && Number.isFinite(fEq.cosState));

  const fInv = new AdaptiveCircularLowPass({ deadbandDeg: 10.0, fastDeg: 5.0 });
  fInv.update(350, 1000);
  const b2 = fInv.update(10, 1100);
  assert.ok(Number.isFinite(b2.filteredDeg));
  assert.ok(Number.isFinite(fInv.sinState) && Number.isFinite(fInv.cosState));
});

test('3. resolveCompassHeadingToGrid: iOS True North aplica només -convergenceDeg sense doble declinació', () => {
  const lat = 41.55;
  const lon = 2.11;
  const decl = 1.9;
  const trueHeading = 180.0;
  const conv = computeMeridianConvergence(lat, lon);

  const iosRes = resolveCompassHeadingToGrid(trueHeading, lat, lon, decl, true);
  const expectedGrid = normalizeDeg(trueHeading - conv);
  assert.ok(Math.abs(iosRes.gridDeg - expectedGrid) < 1e-9);
  // I l'equivalent magnètic reconstrueix exactament el mateix rumb UTM en sumar declinació
  assert.ok(Math.abs(normalizeDeg(iosRes.magDeg + decl - conv) - expectedGrid) < 1e-9);

  // Contrast amb sensor magnètic estàndard (sí suma declinació)
  const magRes = resolveCompassHeadingToGrid(trueHeading, lat, lon, decl, false);
  assert.ok(Math.abs(magRes.gridDeg - normalizeDeg(trueHeading + decl - conv)) < 1e-9);
});

test('4. normalizeTowerRecord: lat "" -> null (no 0), lon 0 -> 0 conservat i conversió UTM correcta', () => {
  assert.equal(toFiniteOrNull(''), null);
  assert.equal(toFiniteOrNull('   '), null);
  assert.equal(toFiniteOrNull(0), 0);
  assert.equal(toFiniteOrNull('0'), 0);

  // Cas A: cadena buida a lat/lon amb coordenades UTM -> NO s'interpreta com a 0°N, 0°E; calcula lat/lon des d'UTM
  const fromUtm = normalizeTowerRecord({
    code: 'T-UTM',
    name: 'Torre només UTM',
    lat: '',
    lon: '   ',
    utm_x: 425000,
    utm_y: 4595000
  });
  assert.ok(Number.isFinite(fromUtm.lat) && fromUtm.lat > 41 && fromUtm.lat < 42);
  assert.ok(Number.isFinite(fromUtm.lon) && fromUtm.lon > 2 && fromUtm.lon < 3);

  // Cas B: sense cap coordenada -> retorna null (mai 0)
  const emptyCoords = normalizeTowerRecord({
    code: 'T-EMPTY',
    name: 'Sense coordenades',
    lat: '',
    lon: '',
    utm_x: '',
    utm_y: ''
  });
  assert.equal(emptyCoords.lat, null);
  assert.equal(emptyCoords.lon, null);
  assert.equal(emptyCoords.utm_x, null);
  assert.equal(emptyCoords.utm_y, null);

  // Cas C: meridià de Greenwich (lon: 0 i lon: "0") -> es conserva 0 i calcula UTM 31T (~249.000 E)
  const greenwichNum = normalizeTowerRecord({
    code: 'T-G0',
    name: 'Meridià 0 numèric',
    lat: 41.5,
    lon: 0
  });
  assert.equal(greenwichNum.lon, 0);
  assert.ok(Number.isFinite(greenwichNum.utm_x) && greenwichNum.utm_x > 200000 && greenwichNum.utm_x < 300000);

  const greenwichStr = normalizeTowerRecord({
    code: 'T-G0S',
    name: 'Meridià 0 string',
    lat: '41.5',
    lon: '0'
  });
  assert.equal(greenwichStr.lon, 0);
  assert.equal(greenwichStr.utm_x, greenwichNum.utm_x);
});

test('5. parseTowersCsv: accepta lon === 0 (meridià de Greenwich) i descarta files sense coordenades', () => {
  const csv = [
    'code,name,sector_id,comarca,lat,lon,utm_x,utm_y,elevation_m',
    'T-MER0,Torre Meridià Zero,CAT_CENTRAL,Anoia,41.500000,0,,,520',
    'T-UTM1,Torre UTM,METRO_NORD,Vallès Occidental,,,420000,4600000,610',
    'T-BAD,Torre Sense Dades,METRO_NORD,Barcelonès,,,,,100'
  ].join('\n');

  const rows = parseTowersCsv(csv);
  assert.equal(rows.length, 2);

  const mer0 = rows.find((r) => r.code === 'T-MER0');
  assert.ok(mer0);
  assert.equal(mer0.lat, 41.5);
  assert.equal(mer0.lon, 0);
  assert.equal(mer0.utm_x, null);
  assert.equal(mer0.utm_y, null);

  const utm1 = rows.find((r) => r.code === 'T-UTM1');
  assert.ok(utm1);
  assert.equal(utm1.utm_x, 420000);
  assert.equal(utm1.utm_y, 4600000);
  assert.equal(utm1.lat, null);
  assert.equal(utm1.lon, null);
});

test('6. generateNextIncidentCode: no col·lisiona després de fusions/eliminacions ni en creuar 9999', () => {
  // Cas real del bug: G31T-2026-0001 fusionat dins G31T-2026-0002 -> només queda 1 incident, però el següent ha de ser 0003
  assert.equal(
    generateNextIncidentCode([{ code: 'G31T-2026-0002' }], 'G31T', 2026),
    'G31T-2026-0003'
  );

  // Forats múltiples i altres anys/prefixos ignorats
  assert.equal(
    generateNextIncidentCode(
      [
        { code: 'G31T-2025-0099' },
        { code: 'G31T-2026-0002' },
        { code: 'G31T-2026-0014' },
        { code: 'DEMO-2026-0103' }
      ],
      'G31T',
      2026
    ),
    'G31T-2026-0015'
  );

  // Mode Demo després de fusionar DEMO-2026-0101 dins DEMO-2026-0103
  assert.equal(
    generateNextIncidentCode([{ code: 'DEMO-2026-0103' }], 'DEMO', 2026),
    'DEMO-2026-0104'
  );

  // Pas de 4 a 5 dígits sense error lexicogràfic
  assert.equal(
    generateNextIncidentCode([{ code: 'G31T-2026-9999' }, { code: 'G31T-2026-10000' }], 'G31T', 2026),
    'G31T-2026-10001'
  );
});

test('7. getArchivedDiscardedSightings: filtra només descartades sense incident i ordena de més recent a més antiga', () => {
  const sample = [
    { id: '1', incident_id: null, validation_status: 'descartada', captured_at: '2026-07-15T10:00:00.000Z' },
    { id: '2', incident_id: 'inc-1', validation_status: 'descartada', captured_at: '2026-07-15T12:00:00.000Z' },
    { id: '3', incident_id: null, validation_status: 'pendent', captured_at: '2026-07-15T13:00:00.000Z' },
    { id: '4', incident_id: null, validation_status: 'descartada', captured_at: '2026-07-15T14:00:00.000Z' }
  ];
  const archived = getArchivedDiscardedSightings(sample);
  assert.deepEqual(archived.map((x) => x.id), ['4', '1']);
});

test('8. computeRadarLabelLayout: evita solapament entre etiqueta FOCUS i observador proper', () => {
  const bounds = { x1: 56, y1: 48, x2: 740, y2: 522 };
  const focusPt = { x: 350, y: 240 };
  const items = [
    {
      id: 'focus-label',
      kind: 'focus',
      ax: focusPt.x,
      ay: focusPt.y,
      markerRadius: 8,
      avoidRadius: 42,
      text: 'FOCUS · 31T 421100 E · 4597409 N',
      fontSize: 11,
      padX: 7,
      padY: 3.5
    },
    {
      id: 'obs-623',
      kind: 'observer',
      ax: 440,
      ay: 248,
      markerRadius: 7,
      awayFrom: focusPt,
      text: 'CIUTADA-623 (275°)',
      fontSize: 10.5,
      padX: 5,
      padY: 2.5
    },
    {
      id: 'obs-963',
      kind: 'observer',
      ax: 430,
      ay: 192,
      markerRadius: 7,
      awayFrom: focusPt,
      text: 'CIUTADA-963 (246°)',
      fontSize: 10.5,
      padX: 5,
      padY: 2.5
    }
  ];

  const placed = computeRadarLabelLayout(items, bounds, []);
  assert.equal(placed.length, 3);

  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i].box;
      const b = placed[j].box;
      const overlapX = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
      const overlapY = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
      assert.equal(overlapX > 0 && overlapY > 0, false, `Solapament detectat entre ${placed[i].id} i ${placed[j].id}`);
    }
  }
});

test('9. SMOKE_CANT_OPTIONS i formatSmokeCantSummary: sense ventDir ni distanciaEst i suport de baseFocus', () => {
  assert.equal('ventDir' in SMOKE_CANT_OPTIONS, false);
  assert.equal('distanciaEst' in SMOKE_CANT_OPTIONS, false);
  assert.ok(Array.isArray(SMOKE_CANT_OPTIONS.color) && SMOKE_CANT_OPTIONS.color.length > 0);
  assert.ok(Array.isArray(SMOKE_CANT_OPTIONS.baseFocus) && SMOKE_CANT_OPTIONS.baseFocus.length > 0);

  // Buit -> cadena buida (sense valors inventats per defecte)
  assert.equal(formatSmokeCantSummary({}), '');

  // Amb selecció parcial -> només els camps marcats
  assert.equal(
    formatSmokeCantSummary({ color: 'gris_fosc', evolucio: 'augment', baseFocus: 'unic', tipusAparent: 'forestal' }),
    'Gris fosc · En augment · Focus únic · Forestal'
  );
});

test('10. sanitize.js: bloqueja Stored XSS i Reflected XSS (notes, paràmetres URL i esquemes perillosos)', () => {
  // null / undefined -> ''
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeAttr(null), '');

  // Payload d'atac en notes: <img src=x onerror=alert(1)>
  const notesPayload = '<img src=x onerror=alert(1)>';
  const safeNotes = escapeHtml(notesPayload);
  assert.equal(safeNotes, '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(safeNotes.includes('<'), false);
  assert.equal(safeNotes.includes('>'), false);

  // Payload d'atac en paràmetre URL ?focus=41.5,2.1&c=<script>alert(1)</script>
  const urlCodePayload = '<script>alert(1)</script>';
  const safeCode = escapeHtml(urlCodePayload);
  assert.equal(safeCode, '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(safeCode.includes('<script>'), false);

  // Escapat de cometes i backticks en atributs
  assert.equal(escapeAttr('a"b\'c`d&e'), 'a&quot;b&#39;c&#96;d&amp;e');

  // safeImageSrc: només https/http i data:image/(jpeg|png|webp);base64,
  assert.equal(safeImageSrc('https://cdn.example.com/foto.jpg'), 'https://cdn.example.com/foto.jpg');
  assert.equal(safeImageSrc('http://localhost/foto.png'), 'http://localhost/foto.png');
  assert.equal(safeImageSrc('data:image/jpeg;base64,/9j/4AAQ'), 'data:image/jpeg;base64,/9j/4AAQ');
  assert.equal(safeImageSrc('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(safeImageSrc('data:image/webp;base64,UklGRh4='), 'data:image/webp;base64,UklGRh4=');
  assert.equal(safeImageSrc('javascript:alert(1)'), '');
  assert.equal(safeImageSrc('data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+'), '');
  assert.equal(safeImageSrc('data:text/html,<script>alert(1)</script>'), '');

  // safeHttpUrl: només https/http (i geo: només amb allowGeo: true)
  assert.equal(safeHttpUrl('https://visors.icgc.cat/vissir/'), 'https://visors.icgc.cat/vissir/');
  assert.equal(safeHttpUrl('http://localhost:8080/'), 'http://localhost:8080/');
  assert.equal(safeHttpUrl('geo:41.5,2.1?q=41.5,2.1'), '');
  assert.equal(safeHttpUrl('geo:41.5,2.1?q=41.5,2.1', { allowGeo: true }), 'geo:41.5,2.1?q=41.5,2.1');
  assert.equal(safeHttpUrl('javascript:alert(1)', { allowGeo: true }), '');
  assert.equal(safeHttpUrl('data:text/html,hi'), '');
});

test('11. parseStaffCsv + buildStaffCsvTemplate: suporta plantilla Excel en català (BOM + ;) i format tècnic', () => {
  // 1) La plantilla generada s'ha de poder re-importar directament amb 0 errors
  const tpl = buildStaffCsvTemplate();
  assert.equal(tpl.startsWith('\uFEFFCorreu;Contrasenya;Indicatiu;Rol;Sector;Estat'), true);
  const parsedTpl = parseStaffCsv(tpl);
  assert.equal(parsedTpl.errors.length, 0);
  assert.equal(parsedTpl.rows.length, 5);
  assert.equal(parsedTpl.rows[0].role, 'pvi');
  assert.equal(parsedTpl.rows[0].sector_id, 'METRO_NORD');
  assert.equal(parsedTpl.rows[0].is_active, true);
  assert.equal(parsedTpl.rows[2].role, 'park_ranger');
  assert.equal(parsedTpl.rows[2].sector_id, 'CAT_CENTRAL');
  assert.equal(parsedTpl.rows[3].role, 'adf');
  assert.equal(parsedTpl.rows[3].callsign, 'ADF-247');
  assert.equal(parsedTpl.rows[4].sector_id, 'METRO_SUD');
  assert.equal(parsedTpl.rows[4].is_active, false);

  // 2) Format tècnic + validació de files errònies
  const csv = [
    'email;password;callsign;role;sector_id;is_active',
    'agent01@diba.cat;Segura2026!;ag-mn-01;pvi;metro_nord;true',
    'torre.mola@diba.cat;Torre2026!;T-MOLA;tower;METRO_NORD;si',
    'adf.sabadell@diba.cat;;ADF-247;adf;METRO_NORD;actiu',
    'agent.baixa@diba.cat;;AG-MS-04;pvi;METRO_SUD;baixa',
    'correu-invalid;12345678;AG-ERR;pvi;METRO_NORD;true',
    'rol.erroni@diba.cat;12345678;AG-ERR2;admin;METRO_NORD;true',
    'pass.curta@diba.cat;1234;AG-ERR3;pvi;METRO_NORD;true'
  ].join('\n');

  const { rows, errors } = parseStaffCsv(csv);
  assert.equal(rows.length, 4);
  assert.equal(errors.length, 3);
  assert.equal(rows[0].callsign, 'AG-MN-01');
  assert.equal(rows[2].role, 'adf');
  assert.equal(rows[3].is_active, false);
});

test('12. Configuració pre-auditoria v3.5.0: versió unificada, portal ciutadà desactivat i codi base sense claus', () => {
  assert.equal(APP_VERSION, '3.5.0');
  assert.equal(FEATURE_FLAGS.citizenPortalEnabled, false);
  assert.equal(FEATURE_FLAGS.staffAdminEdgeFunctionName, 'manage-staff-users');
  // Sense env.js carregat a Node, el codi base no conté credencials hardcodejades
  assert.equal(SUPABASE_CONFIG.url, '');
  assert.equal(SUPABASE_CONFIG.anonKey, '');
});

test('13. Control del Portal Ciutadà: validació de frase de confirmació i estat intern per defecte', async () => {
  const { isCitizenPortalActive } = await import('../js/core/state.js');
  const { matchesCitizenPortalConfirmPhrase, CITIZEN_PORTAL_CONFIRM_PHRASE } = await import('../js/ui/coord-modals.js');

  assert.equal(isCitizenPortalActive(), false);
  assert.equal(CITIZEN_PORTAL_CONFIRM_PHRASE, 'ACTIVAR PORTAL CIUTADA');
  assert.equal(matchesCitizenPortalConfirmPhrase('ACTIVAR PORTAL CIUTADA'), true);
  assert.equal(matchesCitizenPortalConfirmPhrase('  activar   portal ciutadà  '), true);
  assert.equal(matchesCitizenPortalConfirmPhrase('ACTIVAR'), false);
  assert.equal(matchesCitizenPortalConfirmPhrase(''), false);
});

test('14. Paginació real (>1000 registres), chunking i finestres de campanya/dates (v3.3.7)', async () => {
  const { resolveDateRangeWindow, isTimestampInWindow } = await import('../js/core/state.js');
  const { fetchAllPages, chunkArray } = await import('../js/services/sync-service.js');

  const refNow = new Date('2026-07-15T12:00:00.000Z');
  const yCur = resolveDateRangeWindow('campaign_year', { now: refNow });
  assert.equal(yCur.label, 'Campanya 2026');
  assert.equal(yCur.fromIso, '2026-01-01T00:00:00.000Z');
  assert.equal(yCur.toIso, '2026-12-31T23:59:59.999Z');
  assert.equal(isTimestampInWindow('2026-08-01T10:00:00.000Z', yCur), true);
  assert.equal(isTimestampInWindow('2025-08-01T10:00:00.000Z', yCur), false);

  const yPrev = resolveDateRangeWindow('prev_year', { now: refNow });
  assert.equal(yPrev.label, 'Campanya 2025');

  const customSwapped = resolveDateRangeWindow('custom', {
    customFrom: '2026-09-30',
    customTo: '2026-06-01'
  });
  assert.equal(customSwapped.customFrom, '2026-06-01');
  assert.equal(customSwapped.customTo, '2026-09-30');
  assert.equal(customSwapped.label, '2026-06-01 → 2026-09-30');

  const allWin = resolveDateRangeWindow('all', { now: refNow });
  assert.equal(allWin.fromIso, null);
  assert.equal(allWin.toIso, null);
  assert.equal(isTimestampInWindow('2021-07-10T12:00:00.000Z', allWin), true);

  // Simula una campanya amb 2.350 visuals (superant el límit de 500 i el màxim PostgREST de 1.000)
  const fakeTable = Array.from({ length: 2350 }, (_, idx) => ({ id: `s-${idx + 1}` }));
  let calls = 0;
  const { rows, truncated } = await fetchAllPages(async (from, to) => {
    calls++;
    return { data: fakeTable.slice(from, to + 1), error: null };
  }, { pageSize: 1000, maxPages: 10 });

  assert.equal(rows.length, 2350);
  assert.equal(calls, 3);
  assert.equal(truncated, false);

  // Chunking de 245 IDs d'incidents en blocs de 100 -> [100, 100, 45]
  const chunks = chunkArray(Array.from({ length: 245 }, (_, i) => i), 100);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 100);
  assert.equal(chunks[2].length, 45);
});

test('15. Vista 3D Tàctica: generació GeoJSON (cons, raigs, el·lipse, torres) i càmera des de torre (v3.4.0)', async () => {
  const { buildIncident3dGeoJson, computeTowerLookCamera } = await import('../js/map/terrain-3d.js');
  const { latLonToUtm31T } = await import('../js/core/geo-math.js');

  const obsLL = { lat: 41.610, lon: 2.010 };
  const obsUtm = latLonToUtm31T(obsLL.lat, obsLL.lon);
  const focLL = { lat: 41.540, lon: 2.080 };
  const focUtm = latLonToUtm31T(focLL.lat, focLL.lon);

  const mockIncident = {
    id: 'inc-3d-1',
    title: 'Prova 3D Montserrat',
    triangulation: {
      converged: true,
      isPreliminary: false,
      lat: focLL.lat,
      lon: focLL.lon,
      utmX: focUtm.utmX,
      utmY: focUtm.utmY,
      uncertaintyRadiusM: 185,
      maxCutAngleDeg: 64.5,
      errorEllipse: { semiMajorM: 210, semiMinorM: 120, angleDeg: 35 }
    }
  };

  const mockSightings = [
    {
      id: 's-valid',
      observer_callsign: 'T-OBAC',
      observer_role: 'tower',
      origin_lat: obsLL.lat,
      origin_lon: obsLL.lon,
      origin_utm_x: obsUtm.utmX,
      origin_utm_y: obsUtm.utmY,
      azimuth_grid_deg: 142.5,
      angular_sigma_deg: 1.5,
      validation_status: 'validada',
      is_outlier: false
    },
    {
      id: 's-discarded',
      observer_callsign: 'DESC-1',
      observer_role: 'citizen',
      origin_lat: obsLL.lat,
      origin_lon: obsLL.lon,
      origin_utm_x: obsUtm.utmX,
      origin_utm_y: obsUtm.utmY,
      azimuth_grid_deg: 90,
      validation_status: 'descartada'
    }
  ];

  const geo = buildIncident3dGeoJson(mockIncident, mockSightings, TOWERS_CATALOG);
  assert.equal(geo.towers.features.length, TOWERS_CATALOG.length);
  assert.equal(geo.observers.length, 1);
  assert.equal(geo.cones.features.length, 1);
  assert.equal(geo.rays.features.length, 1);
  assert.equal(geo.ellipse.features.length, 1);
  assert.ok(geo.focus);
  assert.equal(geo.focus.isPrelim, false);

  const cam = computeTowerLookCamera(geo.observers[0], geo.focus);
  assert.ok(cam);
  assert.equal(cam.pitch, 72);
  assert.ok(cam.bearing > 120 && cam.bearing < 160);
  assert.ok(cam.zoom >= 11 && cam.zoom <= 14);
});

test('16. Lector natiu Excel (.xlsx) sobre la plantilla oficial (inclòs rol ADF) i detecció de duplicats (v3.5.0)', async () => {
  const { readFileSync } = await import('node:fs');
  const { readXlsxWorkbook, pickStaffWorksheet } = await import('../js/utils/xlsx-reader.js');
  const { parseStaffMatrix } = await import('../js/data/towers-catalog.js');

  const xlsxBuf = readFileSync(new URL('../assets/templates/guaita31t_plantilla_personal.xlsx', import.meta.url));
  const wb = await readXlsxWorkbook(new Uint8Array(xlsxBuf));
  assert.ok(wb.sheets.length >= 3);

  const sheet = pickStaffWorksheet(wb);
  assert.equal(sheet.name, 'Personal');

  const parsed = parseStaffMatrix(sheet.rows);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.rows.length, 5);
  assert.equal(parsed.rows[0].email, 'agent01@diba.cat');
  assert.equal(parsed.rows[0].callsign, 'AG-MN-01');
  assert.equal(parsed.rows[0].role, 'pvi');
  assert.equal(parsed.rows[0].sector_id, 'METRO_NORD');
  assert.equal(parsed.rows[0].is_active, true);
  assert.equal(parsed.rows[0].password, '');
  assert.equal(parsed.rows[3].email, 'adf247@diba.cat');
  assert.equal(parsed.rows[3].callsign, 'ADF-247');
  assert.equal(parsed.rows[3].role, 'adf');
  assert.equal(parsed.rows[4].is_active, false);

  const dupTest = parseStaffMatrix([
    { rowNumber: 1, cells: ['Correu', 'Indicatiu', 'Rol', 'Sector', 'Estat'] },
    { rowNumber: 2, cells: ['dup@diba.cat', 'AG-1', 'Vigilant', 'Metropolità Nord', 'Actiu'] },
    { rowNumber: 3, cells: ['dup@diba.cat', 'AG-2', 'Vigilant', 'Metropolità Nord', 'Actiu'] }
  ]);
  assert.equal(dupTest.rows.length, 1);
  assert.equal(dupTest.errors.length, 1);
  assert.equal(dupTest.errors[0].line, 3);
});
