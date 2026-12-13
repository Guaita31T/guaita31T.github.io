/**
 * @fileoverview Tests unitaris de sensors (AdaptiveCircularLowPass, Nord Vertader iOS)
 * i sanejament de catàleg de torres (normalizeTowerRecord, parseTowersCsv).
 * Execució: node --test tests/sensors-and-data.test.mjs
 * @project Guaita31T
 * @version 3.2.0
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
  parseTowersCsv
} from '../js/data/towers-catalog.js';
import { computeMeridianConvergence, normalizeDeg } from '../js/core/geo-math.js';
import { generateNextIncidentCode } from '../js/core/state.js';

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
