/**
 * @fileoverview Suite de tests unitaris del nucli geodèsic i de triangulació (js/core/geo-math.js).
 * Execució: node --test tests/geo-math.test.mjs
 * @project Guaita31T
 * @version 3.3.3
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_OFFICIAL_DIST_M,
  latLonToUtm31T,
  utm31TToLatLon,
  isValidUtm31T,
  isInsideZone31T,
  utmDistanceAndBearing,
  projectUtmPoint,
  formatUtm31T,
  buildErrorEllipsePolygon,
  resolveIncidentTriangulation,
  suggestConfirmationTowers,
  suggestIncidentMatchForSighting
} from '../js/core/geo-math.js';

const NOW_ISO = new Date('2026-07-15T14:00:00.000Z').toISOString();

function makeRay({
  id,
  ox,
  oy,
  az,
  role = 'pvi',
  status = 'validada',
  gpsAcc,
  sigma,
  weight = 1.0,
  capturedAt = NOW_ISO,
  forceInclude = false,
  callsign = 'UNITAT'
}) {
  return {
    id,
    observer_callsign: callsign,
    observer_role: role,
    validation_status: status,
    origin_utm_x: ox,
    origin_utm_y: oy,
    azimuth_grid_deg: az,
    gps_accuracy_m: gpsAcc,
    angular_sigma_deg: sigma,
    weight_multiplier: weight,
    captured_at: capturedAt,
    force_include: forceInclude
  };
}

function rayToward({
  id,
  ox,
  oy,
  targetX,
  targetY,
  errorDeg = 0,
  ...rest
}) {
  const { bearingDeg } = utmDistanceAndBearing(ox, oy, targetX, targetY);
  const az = ((bearingDeg + errorDeg) % 360 + 360) % 360;
  return makeRay({ id, ox, oy, az, ...rest });
}

test('1. Visuals exactament paral·leles (0°) i antiparal·leles (180°) -> converged: false, reason: parallel', () => {
  const parallelRes = resolveIncidentTriangulation([
    makeRay({ id: 'p1', ox: 410000, oy: 4590000, az: 90, role: 'tower' }),
    makeRay({ id: 'p2', ox: 410000, oy: 4595000, az: 90, role: 'tower' })
  ]);
  assert.equal(parallelRes.converged, false);
  assert.equal(parallelRes.mode, 'official_divergent');
  assert.equal(parallelRes.reason, 'parallel');

  const antiparallelRes = resolveIncidentTriangulation([
    makeRay({ id: 'a1', ox: 410000, oy: 4590000, az: 90, role: 'tower' }),
    makeRay({ id: 'a2', ox: 420000, oy: 4590000, az: 270, role: 'tower' })
  ]);
  assert.equal(antiparallelRes.converged, false);
  assert.equal(antiparallelRes.mode, 'official_divergent');
  assert.equal(antiparallelRes.reason, 'parallel');
});

test('2. Visuals quasi antiparal·leles encarades (89° i 271°) -> convergeixen amb gdopWarning: true', () => {
  const res = resolveIncidentTriangulation([
    makeRay({ id: 'q1', ox: 410000, oy: 4590000, az: 89, role: 'tower' }),
    makeRay({ id: 'q2', ox: 412000, oy: 4590000, az: 271, role: 'tower' })
  ]);
  assert.equal(res.converged, true);
  assert.equal(res.mode, 'official');
  assert.equal(res.gdopWarning, true);
  assert.ok(res.maxCutAngleDeg >= 1.5 && res.maxCutAngleDeg < 15.0);
  assert.ok(Number.isFinite(res.utmX) && Number.isFinite(res.utmY));
});

test('3. Visuals perpendiculars (90°) amb desequilibri extrem de pesos -> convergeix sense fals parallel ni fals gdopWarning', () => {
  const targetX = 420000;
  const targetY = 4600000;
  const thirtyMinAgo = new Date(new Date(NOW_ISO).getTime() - 30 * 60000).toISOString();

  // Torre a 300 m al Sud mirant al Nord (0°), Ciutadà a 25 km a l'Oest mirant a l'Est (90°), 30 min antic, GPS ±50 m
  const tower = makeRay({
    id: 't-near',
    ox: targetX,
    oy: targetY - 300,
    az: 0,
    role: 'tower',
    gpsAcc: 1,
    capturedAt: NOW_ISO
  });
  const citizen = makeRay({
    id: 'c-far',
    ox: targetX - 25000,
    oy: targetY,
    az: 90,
    role: 'citizen',
    status: 'validada',
    gpsAcc: 50,
    capturedAt: thirtyMinAgo
  });

  const res = resolveIncidentTriangulation([tower, citizen]);
  assert.equal(res.converged, true);
  assert.equal(res.mode, 'official');
  assert.equal(res.gdopWarning, false);
  assert.ok(Math.abs(res.maxCutAngleDeg - 90) < 0.01);
  assert.ok(Math.hypot(res.utmX - targetX, res.utmY - targetY) < 1.0);
  assert.ok(Number.isFinite(res.uncertaintyRadiusM) && res.uncertaintyRadiusM > 0);
});

test('4. Observadors a 5 m de distància (short baseline) -> converged: false, reason: short_baseline', () => {
  const resOfficial = resolveIncidentTriangulation([
    makeRay({ id: 'sb1', ox: 420000, oy: 4600000, az: 0, role: 'tower' }),
    makeRay({ id: 'sb2', ox: 420005, oy: 4600000, az: 315, role: 'tower' })
  ]);
  assert.equal(resOfficial.converged, false);
  assert.equal(resOfficial.mode, 'official_divergent');
  assert.equal(resOfficial.reason, 'short_baseline');

  const resPrelim = resolveIncidentTriangulation([
    makeRay({ id: 'sbp1', ox: 420000, oy: 4600000, az: 0, role: 'citizen', status: 'pendent' }),
    makeRay({ id: 'sbp2', ox: 420005, oy: 4600000, az: 315, role: 'citizen', status: 'pendent' })
  ]);
  assert.equal(resPrelim.converged, false);
  assert.equal(resPrelim.mode, 'preliminary_divergent');
  assert.equal(resPrelim.reason, 'short_baseline');
});

test('5. Mode oficial amb intersecció a > 60 km -> mode: official_divergent, reason: too_far', () => {
  const farTargetX = 420000;
  const farTargetY = 4675000; // 75 km al Nord
  const res = resolveIncidentTriangulation([
    rayToward({ id: 'f1', ox: 400000, oy: 4600000, targetX: farTargetX, targetY: farTargetY, role: 'tower' }),
    rayToward({ id: 'f2', ox: 440000, oy: 4600000, targetX: farTargetX, targetY: farTargetY, role: 'tower' })
  ]);
  assert.equal(MAX_OFFICIAL_DIST_M, 60000);
  assert.equal(res.converged, false);
  assert.equal(res.mode, 'official_divergent');
  assert.equal(res.reason, 'too_far');
});

test('6. Entrades corruptes (NaN, Infinity, dates i sigmes invàlids) -> mai converged: true amb NaN', () => {
  // 6a. Coordenades corruptes descarten la visual; si en queden < 2, no convergeix
  const resCorruptCoords = resolveIncidentTriangulation([
    makeRay({ id: 'bad1', ox: NaN, oy: 4600000, az: 45, role: 'tower' }),
    makeRay({ id: 'bad2', ox: 420000, oy: Infinity, az: 315, role: 'tower' })
  ]);
  assert.equal(resCorruptCoords.converged, false);

  // 6b. Metadades corruptes (captured_at invàlida, gps_accuracy_m 'abc', angular_sigma_deg 90 i -5) sanejades amb seguretat
  const targetX = 420000;
  const targetY = 4600000;
  const resSanitized = resolveIncidentTriangulation([
    rayToward({
      id: 's1',
      ox: 414000,
      oy: 4594000,
      targetX,
      targetY,
      role: 'pvi',
      capturedAt: 'invalid-date',
      gpsAcc: 'abc',
      sigma: 90,
      weight: NaN
    }),
    rayToward({
      id: 's2',
      ox: 426000,
      oy: 4594000,
      targetX,
      targetY,
      role: 'pvi',
      capturedAt: 'not-a-date',
      gpsAcc: -10,
      sigma: -5,
      weight: Infinity
    })
  ]);
  assert.equal(resSanitized.converged, true);
  assert.ok(Number.isFinite(resSanitized.utmX));
  assert.ok(Number.isFinite(resSanitized.utmY));
  assert.ok(Number.isFinite(resSanitized.lat));
  assert.ok(Number.isFinite(resSanitized.lon));
  assert.ok(Number.isFinite(resSanitized.uncertaintyRadiusM));

  // 6c. formatUtm31T, utmDistanceAndBearing, projectUtmPoint i buildErrorEllipsePolygon contra NaN/Infinity
  assert.equal(formatUtm31T(Infinity, 4600000), '—');
  assert.equal(formatUtm31T(420000, NaN), '—');
  const zeroDist = utmDistanceAndBearing(420000, 4600000, 420000.2, 4600000.1);
  assert.equal(zeroDist.bearingValid, false);
  assert.ok(Number.isNaN(zeroDist.bearingDeg));
  assert.ok(Number.isNaN(projectUtmPoint(NaN, 4600000, 90, 1000).utmX));
  assert.deepEqual(buildErrorEllipsePolygon(NaN, 4600000, { semiMajorM: 500, semiMinorM: 250, angleDeg: 0 }), []);
});

test('7a. Filtre LOO amb 3 visuals (2 oficials bones + 1 outlier +30°) -> expulsa NOMÉS l’outlier sense swamping', () => {
  const targetX = 420000;
  const targetY = 4600000;
  const res = resolveIncidentTriangulation([
    rayToward({ id: 't1', ox: 412000, oy: 4595000, targetX, targetY, errorDeg: 0.3, role: 'tower' }),
    rayToward({ id: 't2', ox: 428000, oy: 4596000, targetX, targetY, errorDeg: -0.4, role: 'tower' }),
    rayToward({ id: 'out1', ox: 419000, oy: 4590000, targetX, targetY, errorDeg: 30.0, role: 'pvi' })
  ]);

  assert.equal(res.converged, true);
  assert.equal(res.mode, 'official');
  assert.deepEqual(res.outlierIds, ['out1']);
  assert.deepEqual(res.usedSightingIds.sort(), ['t1', 't2']);
  assert.ok(Math.hypot(res.utmX - targetX, res.utmY - targetY) < 150);
});

test('7b. Filtre LOO amb 3 visuals (2 quasi paral·leles + 1 perpendicular bona) -> NO expulsa la perpendicular', () => {
  const targetX = 420000;
  const targetY = 4600000;
  // Dues visuals gairebé paral·leles des del Sud (angle de tall ~4° < 10°) + una perpendicular des de l'Est
  const res = resolveIncidentTriangulation([
    rayToward({ id: 'par1', ox: 419650, oy: 4590000, targetX, targetY, errorDeg: 1.5, role: 'pvi' }),
    rayToward({ id: 'par2', ox: 420350, oy: 4590000, targetX, targetY, errorDeg: -1.5, role: 'pvi' }),
    rayToward({ id: 'perp', ox: 428000, oy: 4600000, targetX, targetY, errorDeg: 0.0, role: 'tower' })
  ]);

  assert.equal(res.converged, true);
  assert.equal(res.outlierIds.includes('perp'), false);
  assert.equal(res.usedSightingIds.includes('perp'), true);
});

test('8. Domini UTM 31T: isValidUtm31T, singularitat lat=0/lon=93 sense NaN i outOfZone', () => {
  // Validació UTM 31T
  assert.equal(isValidUtm31T(425000, 4585000), true);
  assert.equal(isValidUtm31T(4585000, 425000), false);   // intercanvi X/Y
  assert.equal(isValidUtm31T(4250000, 4585000), false);  // dígit extra a X
  assert.equal(isValidUtm31T(425000, 45850000), false);  // dígit extra a Y
  assert.equal(isValidUtm31T(NaN, 4585000), false);

  // Zona 31T
  assert.equal(isInsideZone31T(41.55, 2.11), true);
  assert.equal(isInsideZone31T(40.42, -3.70), false);
  assert.equal(isInsideZone31T(39.50, 2.11), false);
  assert.equal(isInsideZone31T(41.55, 6.50), false);

  // Singularitat lat=0, lon=93 (dLam=90°) -> mai NaN ni Infinity
  const sing = latLonToUtm31T(0, 93);
  assert.ok(Number.isFinite(sing.utmX));
  assert.ok(Number.isFinite(sing.utmY));
  assert.equal(sing.zone, '31T');
  assert.equal(sing.outOfZone, true);

  // Punt dins de Catalunya -> outOfZone: false i anada/tornada exacta
  const catUtm = latLonToUtm31T(41.5463, 2.1086);
  assert.equal(catUtm.outOfZone, false);
  const catBack = utm31TToLatLon(catUtm.utmX, catUtm.utmY);
  assert.equal(catBack.outOfZone, false);
  assert.ok(Math.abs(catBack.lat - 41.5463) < 1e-6);
  assert.ok(Math.abs(catBack.lon - 2.1086) < 1e-6);

  // Desbordament extrem a utm31TToLatLon -> protegit sense Infinity/NaN
  const extremeBack = utm31TToLatLon(1e12, 1e12);
  assert.ok(Number.isFinite(extremeBack.lat));
  assert.ok(Number.isFinite(extremeBack.lon));
  assert.equal(extremeBack.outOfZone, true);
});

test('9a. suggestIncidentMatchForSighting contra un incident amb 1 sola visual (calc_utm_x == null)', () => {
  const targetX = 420000;
  const targetY = 4600000;

  const incSingle = {
    id: 'inc-single',
    code: 'G31T-001',
    title: 'Columna pendent 2a visual',
    status: 'detectat',
    calc_utm_x: null,
    calc_utm_y: null,
    created_at: NOW_ISO,
    updated_at: NOW_ISO
  };

  const existingSighting = {
    ...rayToward({ id: 's-exist', ox: 414000, oy: 4594000, targetX, targetY, role: 'tower' }),
    incident_id: 'inc-single'
  };

  const incomingSighting = rayToward({
    id: 's-new',
    ox: 426000,
    oy: 4594000,
    targetX,
    targetY,
    role: 'pvi'
  });

  const match = suggestIncidentMatchForSighting(incomingSighting, [incSingle], 1500, [existingSighting], 6);
  assert.ok(match !== null);
  assert.equal(match.incidentId, 'inc-single');
  assert.equal(match.matchType, 'single_ray_intersection');
});

test('9b. suggestIncidentMatchForSighting: tolerància a 30 km dins con angular i a 1 km dins radi d’incertesa (> 12°)', () => {
  // Cas 30 km: torre (sigma 1.5°, con 3*sigma=4.5°) amb desviació de 3.2° (~1675 m > 1500 m, però dins 2.5*expectedSigmaM)
  const inc30km = {
    id: 'inc-30k',
    code: 'G31T-30K',
    title: 'Columna llunyana',
    status: 'en_verificacio',
    calc_utm_x: 420000,
    calc_utm_y: 4630000,
    uncertainty_radius_m: 400,
    updated_at: NOW_ISO
  };
  const tower30km = rayToward({
    id: 't-30k',
    ox: 420000,
    oy: 4600000,
    targetX: 420000,
    targetY: 4630000,
    errorDeg: 3.2,
    role: 'tower',
    gpsAcc: 1
  });
  const match30 = suggestIncidentMatchForSighting(tower30km, [inc30km], 1500, [], 6);
  assert.ok(match30 !== null);
  assert.equal(match30.incidentId, 'inc-30k');
  assert.ok(match30.perpDistM > 1500);

  // Cas 1 km: dins el radi d'incertesa (300 m + 20 m GPS) encara que l'angle superi 12° (~15.6°)
  const inc1km = {
    id: 'inc-1k',
    code: 'G31T-1K',
    title: 'Focus proper',
    status: 'en_verificacio',
    calc_utm_x: 420000,
    calc_utm_y: 4601000,
    uncertainty_radius_m: 300,
    updated_at: NOW_ISO
  };
  // Desviació de 15.6° a 1 km -> perpDistM ≈ 1000 * sin(15.6°) ≈ 269 m <= 300 + 20
  const agent1km = rayToward({
    id: 'a-1k',
    ox: 420000,
    oy: 4600000,
    targetX: 420000,
    targetY: 4601000,
    errorDeg: 15.6,
    role: 'pvi',
    gpsAcc: 20
  });
  const match1 = suggestIncidentMatchForSighting(agent1km, [inc1km], 1500, [], 6);
  assert.ok(match1 !== null);
  assert.equal(match1.incidentId, 'inc-1k');
  assert.ok(match1.angularDiffDeg > 12.0);
});

test('9c. suggestIncidentMatchForSighting: desempat per z-score normalitzat (llunyà ben alineat guanya a proper desviat)', () => {
  // Visual mirant exactament cap al Nord (0°) des de (420000, 4600000)
  const sighting = makeRay({
    id: 's-tie',
    ox: 420000,
    oy: 4600000,
    az: 0,
    role: 'pvi',
    gpsAcc: 12,
    sigma: 3.0
  });

  // Focus A: proper (2 km), però desviat 350 m a l'Est (expectedSigmaM ≈ 183 m -> zScore ≈ 1.91)
  const incNearDeviated = {
    id: 'inc-near',
    code: 'G31T-NEAR',
    title: 'Proper desviat',
    status: 'en_verificacio',
    calc_utm_x: 420350,
    calc_utm_y: 4602000,
    uncertainty_radius_m: 150,
    updated_at: NOW_ISO
  };

  // Focus B: llunyà (20 km), desviat 450 m a l'Est (perpDistM brut més gran que 350 m, però expectedSigmaM ≈ 1090 m -> zScore ≈ 0.41)
  const incFarAligned = {
    id: 'inc-far',
    code: 'G31T-FAR',
    title: 'Llunyà ben alineat',
    status: 'en_verificacio',
    calc_utm_x: 420450,
    calc_utm_y: 4620000,
    uncertainty_radius_m: 300,
    updated_at: NOW_ISO
  };

  const match = suggestIncidentMatchForSighting(sighting, [incNearDeviated, incFarAligned], 1500, [], 6);
  assert.ok(match !== null);
  assert.equal(match.incidentId, 'inc-far');
});

test('Extra: suggestConfirmationTowers descarta torres a < 150 m del focus i ellipse reflecteix weight_multiplier', () => {
  const inc = {
    id: 'inc-t',
    calc_utm_x: 420000,
    calc_utm_y: 4600000,
    triangulation: { converged: true }
  };
  const towers = [
    { id: 'too-close', code: 'T-ZERO', name: 'Sobre el focus', comarca: 'Vallès', utm_x: 420040, utm_y: 4600020 },
    { id: 'good-t', code: 'T-GOOD', name: 'Torre vàlida', comarca: 'Vallès', utm_x: 426000, utm_y: 4600000 }
  ];
  const res = suggestConfirmationTowers(inc, towers, [], 2);
  assert.equal(res.towers.length, 1);
  assert.equal(res.towers[0].code, 'T-GOOD');

  // Rebaixar weight_multiplier d'una visual amplia l'el·lipse d'incertesa de manera coherent
  const targetX = 420000;
  const targetY = 4600000;
  const highW = resolveIncidentTriangulation([
    rayToward({ id: 'w1', ox: 414000, oy: 4594000, targetX, targetY, role: 'pvi', weight: 1.0 }),
    rayToward({ id: 'w2', ox: 426000, oy: 4594000, targetX, targetY, role: 'pvi', weight: 1.0 })
  ]);
  const lowW = resolveIncidentTriangulation([
    rayToward({ id: 'w1', ox: 414000, oy: 4594000, targetX, targetY, role: 'pvi', weight: 1.0 }),
    rayToward({ id: 'w2', ox: 426000, oy: 4594000, targetX, targetY, role: 'pvi', weight: 0.25 })
  ]);
  assert.equal(highW.converged, true);
  assert.equal(lowW.converged, true);
  assert.ok(lowW.uncertaintyRadiusM > highW.uncertaintyRadiusM);
});

test('10. 2 torres separades 500 m + 1 visual amb GPS ±300 m -> NO tomba per short_baseline i evita doble penalització a l’el·lipse', () => {
  const targetX = 420250;
  const targetY = 4602500;
  const t1 = rayToward({ id: 'tw1', ox: 420000, oy: 4600000, targetX, targetY, role: 'tower', gpsAcc: 1 });
  const t2 = rayToward({ id: 'tw2', ox: 420500, oy: 4600000, targetX, targetY, role: 'tower', gpsAcc: 1 });
  const badGps = rayToward({ id: 'bad-gps', ox: 420250, oy: 4600000, targetX, targetY, role: 'citizen', status: 'validada', gpsAcc: 300 });

  const res = resolveIncidentTriangulation([t1, t2, badGps]);
  assert.equal(res.converged, true);
  assert.equal(res.mode, 'official');
  assert.ok(Number.isFinite(res.utmX) && Number.isFinite(res.utmY));
  assert.ok(Math.hypot(res.utmX - targetX, res.utmY - targetY) < 10);

  // Comprovació que l'el·lipse amb 2 visuals ciutadanes recents (weight=1) NO aplica doble penalització de baseWeight/fGps
  const c1 = rayToward({ id: 'c1', ox: 416000, oy: 4596000, targetX: 420000, targetY: 4600000, role: 'citizen', status: 'validada', gpsAcc: 25 });
  const c2 = rayToward({ id: 'c2', ox: 424000, oy: 4596000, targetX: 420000, targetY: 4600000, role: 'citizen', status: 'validada', gpsAcc: 25 });
  const resCit = resolveIncidentTriangulation([c1, c2]);
  assert.equal(resCit.converged, true);
  // Amb 2 raigs perpendiculars a ~5.66 km i sigma=6° (sigmaPerp ≈ 595 m), semiMajor95 = sqrt(5.991) * 595 ≈ 1457 m (sense inflar-lo x1/sqrt(0.35*0.59) ≈ 3200 m)
  assert.ok(resCit.uncertaintyRadiusM > 1200 && resCit.uncertaintyRadiusM < 1800);
});
