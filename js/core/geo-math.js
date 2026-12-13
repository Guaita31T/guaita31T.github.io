/**
 * @fileoverview Nucli geodèsic natiu (ETRS89/GRS80 <-> UTM 31T) i algoritme de triangulació
 * ponderada IRLS amb el·lipse d'error 95%, control GDOP, detecció d'outliers LOO i mode híbrid.
 * @project Guaita31T
 * @module core/geo-math
 * @version 2.5.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

const GRS80_A = 6378137.0;
const GRS80_F = 1 / 298.257222101;
const UTM_K0 = 0.9996;
const UTM_E0 = 500000.0;
const UTM_N0 = 0.0;
const UTM_ZONE31_LON0 = 3.0 * DEG2RAD;

const N_FLAT = GRS80_F / (2 - GRS80_F);
const N2 = N_FLAT * N_FLAT;
const N3 = N2 * N_FLAT;
const N4 = N3 * N_FLAT;

const A_RECT = (GRS80_A / (1 + N_FLAT)) * (1 + N2 / 4 + N4 / 64);

const ALPHA = [
  0,
  (1 / 2) * N_FLAT - (2 / 3) * N2 + (5 / 16) * N3 + (41 / 180) * N4,
  (13 / 48) * N2 - (3 / 5) * N3 + (557 / 1440) * N4,
  (61 / 240) * N3 - (103 / 140) * N4,
  (49561 / 161280) * N4
];

const BETA = [
  0,
  (1 / 2) * N_FLAT - (2 / 3) * N2 + (37 / 96) * N3 - (1 / 360) * N4,
  (1 / 48) * N2 + (1 / 15) * N3 - (437 / 1440) * N4,
  (17 / 480) * N3 - (37 / 840) * N4,
  (4397 / 161280) * N4
];

const DELTA = [
  0,
  2 * N_FLAT - (2 / 3) * N2 - 2 * N3 + (116 / 45) * N4,
  (7 / 3) * N2 - (8 / 5) * N3 - (227 / 45) * N4,
  (56 / 15) * N3 - (136 / 35) * N4,
  (4279 / 630) * N4
];

export const ROLE_PROFILE = {
  tower:       { baseWeight: 1.00, angularSigmaDeg: 1.5, defaultGpsAcc: 1.0,  label: 'Torre / Guaita fixa' },
  pvi:         { baseWeight: 0.78, angularSigmaDeg: 3.0, defaultGpsAcc: 12.0, label: 'Vigilant / Agent' },
  park_ranger: { baseWeight: 0.78, angularSigmaDeg: 3.0, defaultGpsAcc: 12.0, label: 'Guarda de Parc' },
  coord:       { baseWeight: 0.85, angularSigmaDeg: 2.0, defaultGpsAcc: 5.0,  label: 'Coordinació' },
  citizen:     { baseWeight: 0.35, angularSigmaDeg: 6.0, defaultGpsAcc: 25.0, label: 'Ciutadà' }
};

export const DEFAULT_DECLINATION_DEG = 1.9;
const CHI2_2DF_95 = 5.9914645471;
const HALF_LIFE_MINUTES = 30.0;

export function normalizeDeg(deg) {
  return ((deg % 360) + 360) % 360;
}

export function wrapSignedDeg(deg) {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  return d === -180 ? 180 : d;
}

export function latLonToUtm31T(latDeg, lonDeg) {
  const phi = latDeg * DEG2RAD;
  const lam = lonDeg * DEG2RAD;
  const dLam = lam - UTM_ZONE31_LON0;

  const sinPhi = Math.sin(phi);
  const c = (2 * Math.sqrt(N_FLAT)) / (1 + N_FLAT);
  const t = Math.sinh(Math.atanh(sinPhi) - c * Math.atanh(c * sinPhi));

  const xiP = Math.atan2(t, Math.cos(dLam));
  const etaP = Math.atanh(Math.sin(dLam) / Math.hypot(1, t));

  let xi = xiP;
  let eta = etaP;
  for (let j = 1; j <= 4; j++) {
    xi += ALPHA[j] * Math.sin(2 * j * xiP) * Math.cosh(2 * j * etaP);
    eta += ALPHA[j] * Math.cos(2 * j * xiP) * Math.sinh(2 * j * etaP);
  }

  return {
    utmX: UTM_E0 + UTM_K0 * A_RECT * eta,
    utmY: UTM_N0 + UTM_K0 * A_RECT * xi,
    zone: '31T'
  };
}

export function utm31TToLatLon(utmX, utmY) {
  const xi = (utmY - UTM_N0) / (UTM_K0 * A_RECT);
  const eta = (utmX - UTM_E0) / (UTM_K0 * A_RECT);

  let xiP = xi;
  let etaP = eta;
  for (let j = 1; j <= 4; j++) {
    xiP -= BETA[j] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    etaP -= BETA[j] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }

  const chi = Math.asin(Math.max(-1, Math.min(1, Math.sin(xiP) / Math.cosh(etaP))));
  let phi = chi;
  for (let j = 1; j <= 4; j++) {
    phi += DELTA[j] * Math.sin(2 * j * chi);
  }

  const lam = UTM_ZONE31_LON0 + Math.atan2(Math.sinh(etaP), Math.cos(xiP));
  return {
    lat: phi * RAD2DEG,
    lon: lam * RAD2DEG
  };
}

export function computeMeridianConvergence(latDeg, lonDeg) {
  const phi = latDeg * DEG2RAD;
  const dLam = (lonDeg - 3.0) * DEG2RAD;
  return Math.atan(Math.tan(dLam) * Math.sin(phi)) * RAD2DEG;
}

export function magneticToGridAzimuth(magDeg, latDeg, lonDeg, declinationDeg = DEFAULT_DECLINATION_DEG) {
  const convergenceDeg = computeMeridianConvergence(latDeg, lonDeg);
  const gridDeg = normalizeDeg(magDeg + declinationDeg - convergenceDeg);
  return { gridDeg, convergenceDeg, declinationDeg };
}

export function utmDistanceAndBearing(x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const distanceM = Math.hypot(dx, dy);
  const bearingDeg = normalizeDeg(Math.atan2(dx, dy) * RAD2DEG);
  return { distanceM, bearingDeg };
}

export function projectUtmPoint(utmX, utmY, azimuthGridDeg, distanceM) {
  const rad = azimuthGridDeg * DEG2RAD;
  return {
    utmX: utmX + Math.sin(rad) * distanceM,
    utmY: utmY + Math.cos(rad) * distanceM
  };
}

function computeBaseConfidence(sighting, newestTimestampMs) {
  const profile = ROLE_PROFILE[sighting.observer_role] || ROLE_PROFILE.pvi;
  const isTower = sighting.observer_role === 'tower';
  const gpsAcc = Math.max(1, Number(sighting.gps_accuracy_m ?? profile.defaultGpsAcc));
  const fGps = isTower ? 1.0 : 1.0 / (1.0 + Math.pow(gpsAcc / 30.0, 2));

  const ts = new Date(sighting.captured_at || Date.now()).getTime();
  const ageMin = Math.max(0, (newestTimestampMs - ts) / 60000);
  const fTime = Math.max(0.25, Math.pow(2, -ageMin / HALF_LIFE_MINUTES));

  const manualMult = Math.max(0.1, Math.min(3.0, Number(sighting.weight_multiplier ?? 1.0)));
  return profile.baseWeight * fGps * fTime * manualMult;
}

function solveWeightedLeastSquaresCore(rays) {
  if (rays.length < 2) return null;

  // Centrat local al baricentre dels orígens per evitar pèrdua de precisió amb coordenades UTM (~4.580.000 m)
  const cx = rays.reduce((acc, r) => acc + r.origin_utm_x, 0) / rays.length;
  const cy = rays.reduce((acc, r) => acc + r.origin_utm_y, 0) / rays.length;

  const newestTs = Math.max(...rays.map((r) => new Date(r.captured_at || Date.now()).getTime()));
  const prepared = rays.map((r) => {
    const profile = ROLE_PROFILE[r.observer_role] || ROLE_PROFILE.pvi;
    const rad = r.azimuth_grid_deg * DEG2RAD;
    const ux = Math.sin(rad);
    const uy = Math.cos(rad);
    const nx = Math.cos(rad);
    const ny = -Math.sin(rad);
    const sigmaDeg = Number(r.angular_sigma_deg ?? profile.angularSigmaDeg);
    const gpsAcc = Math.max(1, Number(r.gps_accuracy_m ?? profile.defaultGpsAcc));
    const baseConf = computeBaseConfidence(r, newestTs);
    return {
      raw: r,
      ox: r.origin_utm_x,
      oy: r.origin_utm_y,
      lx: r.origin_utm_x - cx,
      ly: r.origin_utm_y - cy,
      ux, uy, nx, ny,
      tanSigma: Math.tan(sigmaDeg * DEG2RAD),
      sigmaDeg,
      gpsAcc,
      baseConf,
      sigmaPerp2: gpsAcc * gpsAcc + Math.pow(5000 * Math.tan(sigmaDeg * DEG2RAD), 2)
    };
  });

  let lpx = 0;
  let lpy = 0;
  let detNorm = 0;

  for (let iter = 0; iter < 4; iter++) {
    const rawWeights = prepared.map((r) =>
      iter === 0 ? r.baseConf : r.baseConf / Math.max(1.0, r.sigmaPerp2)
    );
    const sumW = rawWeights.reduce((acc, v) => acc + v, 0);
    if (sumW <= 0) {
      return { converged: false, reason: 'parallel' };
    }

    let a11 = 0, a12 = 0, a22 = 0;
    let b1 = 0, b2 = 0;

    for (let i = 0; i < prepared.length; i++) {
      const r = prepared[i];
      // Normalització de pesos (Σ w = 1): determinant invariant a l'escala i sense subdesbordament numèric
      const w = rawWeights[i] / sumW;
      const d = r.nx * r.lx + r.ny * r.ly;
      a11 += w * r.nx * r.nx;
      a12 += w * r.nx * r.ny;
      a22 += w * r.ny * r.ny;
      b1 += w * d * r.nx;
      b2 += w * d * r.ny;
    }

    const det = a11 * a22 - a12 * a12;
    detNorm = det;
    if (det < 1e-6) {
      return { converged: false, reason: 'parallel' };
    }

    const nextLpx = (a22 * b1 - a12 * b2) / det;
    const nextLpy = (-a12 * b1 + a11 * b2) / det;

    const shift = iter === 0 ? Infinity : Math.hypot(nextLpx - lpx, nextLpy - lpy);
    lpx = nextLpx;
    lpy = nextLpy;

    for (const r of prepared) {
      const dist = Math.max(250, Math.hypot(lpx - r.lx, lpy - r.ly));
      r.sigmaPerp2 = r.gpsAcc * r.gpsAcc + Math.pow(dist * r.tanSigma, 2);
    }

    if (shift < 0.5) break;
  }

  const px = cx + lpx;
  const py = cy + lpy;

  let anyBehind = false;
  let maxDistM = 0;
  let chi2Sum = 0;
  const perRay = [];

  for (const r of prepared) {
    const dx = px - r.ox;
    const dy = py - r.oy;
    const tFront = r.ux * dx + r.uy * dy;
    const dPerp = r.nx * dx + r.ny * dy;
    const distM = Math.hypot(dx, dy);
    const actualBearing = normalizeDeg(Math.atan2(dx, dy) * RAD2DEG);
    const angularResidualDeg = wrapSignedDeg(actualBearing - r.raw.azimuth_grid_deg);

    if (tFront <= 0) anyBehind = true;
    if (distM > maxDistM) maxDistM = distM;
    chi2Sum += (dPerp * dPerp) / Math.max(1.0, r.sigmaPerp2);

    perRay.push({
      id: r.raw.id,
      distanceM: distM,
      tFront,
      perpErrorM: Math.abs(dPerp),
      angularResidualDeg,
      sigmaDeg: r.sigmaDeg
    });
  }

  let maxCutAngleDeg = 0;
  for (let i = 0; i < prepared.length; i++) {
    for (let j = i + 1; j < prepared.length; j++) {
      const dot = Math.min(1, Math.abs(prepared[i].ux * prepared[j].ux + prepared[i].uy * prepared[j].uy));
      const angle = Math.acos(dot) * RAD2DEG;
      if (angle > maxCutAngleDeg) maxCutAngleDeg = angle;
    }
  }

  let h11 = 0, h12 = 0, h22 = 0;
  for (const r of prepared) {
    const invVar = 1.0 / Math.max(1.0, r.sigmaPerp2);
    h11 += invVar * r.nx * r.nx;
    h12 += invVar * r.nx * r.ny;
    h22 += invVar * r.ny * r.ny;
  }

  const hDet = h11 * h22 - h12 * h12;
  const hSum = h11 + h22;
  const hDetNorm = hSum > 0 ? hDet / (hSum * hSum) : 0;
  const dofScale = prepared.length > 2 ? Math.max(1.0, chi2Sum / (prepared.length - 2)) : 1.0;

  let semiMajorM = 500;
  let semiMinorM = 250;
  let angleDeg = 0;

  if (hDet > 0 && hDetNorm > 1e-8) {
    const c11 = (dofScale * h22) / hDet;
    const c12 = (-dofScale * h12) / hDet;
    const c22 = (dofScale * h11) / hDet;

    const trace = c11 + c22;
    const disc = Math.sqrt(Math.max(0, Math.pow(c11 - c22, 2) + 4 * c12 * c12));
    const eig1 = Math.max(1, 0.5 * (trace + disc));
    const eig2 = Math.max(1, 0.5 * (trace - disc));

    semiMajorM = Math.sqrt(CHI2_2DF_95 * eig1);
    semiMinorM = Math.sqrt(CHI2_2DF_95 * eig2);

    const thetaMathRad = 0.5 * Math.atan2(2 * c12, c11 - c22);
    angleDeg = normalizeDeg(90 - thetaMathRad * RAD2DEG);
  }

  const latLon = utm31TToLatLon(px, py);
  const gdopWarning = maxCutAngleDeg < 15.0 || detNorm < 0.015;

  return {
    converged: true,
    anyBehind,
    utmX: px,
    utmY: py,
    lat: latLon.lat,
    lon: latLon.lon,
    maxCutAngleDeg,
    gdopWarning,
    maxDistM,
    uncertaintyRadiusM: Math.round(semiMajorM),
    errorEllipse: {
      semiMajorM: Math.round(semiMajorM),
      semiMinorM: Math.round(semiMinorM),
      angleDeg: Number(angleDeg.toFixed(1))
    },
    perRay
  };
}

function triangulatePoolWithOutliers(pool) {
  if (pool.length < 2) return null;

  const outlierIds = new Set();

  if (pool.length >= 3) {
    for (let i = 0; i < pool.length; i++) {
      const candidate = pool[i];
      if (candidate.force_include) continue;

      const subset = pool.filter((_, idx) => idx !== i);
      const subResult = solveWeightedLeastSquaresCore(subset);
      if (!subResult || !subResult.converged) continue;

      const dx = subResult.utmX - candidate.origin_utm_x;
      const dy = subResult.utmY - candidate.origin_utm_y;
      const rad = candidate.azimuth_grid_deg * DEG2RAD;
      const tFront = Math.sin(rad) * dx + Math.cos(rad) * dy;
      const expectedBearing = normalizeDeg(Math.atan2(dx, dy) * RAD2DEG);
      const residualDeg = wrapSignedDeg(expectedBearing - candidate.azimuth_grid_deg);

      const profile = ROLE_PROFILE[candidate.observer_role] || ROLE_PROFILE.pvi;
      const sigmaDeg = Number(candidate.angular_sigma_deg ?? profile.angularSigmaDeg);
      const thresholdDeg = Math.max(10.0, 2.5 * sigmaDeg);

      if (tFront <= 0 || Math.abs(residualDeg) > thresholdDeg) {
        outlierIds.add(candidate.id);
      }
    }
  }

  let inliers = pool.filter((s) => !outlierIds.has(s.id));
  if (inliers.length < 2) {
    outlierIds.clear();
    inliers = pool;
  }

  const finalSol = solveWeightedLeastSquaresCore(inliers);
  if (!finalSol || !finalSol.converged) {
    return { converged: false, outlierIds: [], residuals: {} };
  }

  const residuals = {};
  for (const r of finalSol.perRay) {
    residuals[r.id] = Number(r.angularResidualDeg.toFixed(2));
  }
  for (const id of outlierIds) {
    const s = pool.find((x) => x.id === id);
    if (s) {
      const { bearingDeg } = utmDistanceAndBearing(s.origin_utm_x, s.origin_utm_y, finalSol.utmX, finalSol.utmY);
      residuals[id] = Number(wrapSignedDeg(bearingDeg - s.azimuth_grid_deg).toFixed(2));
    }
  }

  return {
    ...finalSol,
    usedSightingIds: inliers.map((s) => s.id),
    outlierIds: Array.from(outlierIds),
    residuals
  };
}

export function resolveIncidentTriangulation(sightings = []) {
  const active = sightings.filter((s) => s.validation_status !== 'descartada');
  const officialPool = active.filter((s) => s.validation_status === 'validada');
  const pendingCitizenPool = active.filter(
    (s) => s.observer_role === 'citizen' && s.validation_status === 'pendent'
  );

  // 1. Triangulació OFICIAL: estrictament amb visuals validades (>= 2), mai contaminada per avisos pendents
  if (officialPool.length >= 2) {
    const sol = triangulatePoolWithOutliers(officialPool);
    if (!sol || !sol.converged || sol.anyBehind) {
      return {
        mode: 'official_divergent',
        isPreliminary: false,
        converged: false,
        officialCount: officialPool.length,
        pendingCitizenCount: pendingCitizenPool.length,
        reason: sol?.anyBehind ? 'divergent' : 'parallel',
        outlierIds: [],
        residuals: {}
      };
    }
    return {
      mode: 'official',
      isPreliminary: false,
      officialCount: officialPool.length,
      pendingCitizenCount: pendingCitizenPool.length,
      ...sol
    };
  }

  // 2. Triangulació PRELIMINAR (NO CONFIRMADA):
  //    Activa quan hi ha >= 2 avisos ciutadans pendents, o bé 1 visual validada + >= 1 avís ciutadà pendent.
  const preliminaryPool = [...officialPool, ...pendingCitizenPool];
  if (preliminaryPool.length >= 2) {
    const sol = triangulatePoolWithOutliers(preliminaryPool);
    if (!sol || !sol.converged || sol.anyBehind || sol.maxDistM > 45000) {
      const reason = !sol || !sol.converged
        ? 'parallel'
        : sol.anyBehind
          ? 'divergent'
          : 'too_far';
      return {
        mode: 'preliminary_divergent',
        isPreliminary: true,
        converged: false,
        officialCount: officialPool.length,
        pendingCitizenCount: pendingCitizenPool.length,
        reason,
        outlierIds: [],
        residuals: {}
      };
    }

    return {
      mode: 'preliminary',
      isPreliminary: true,
      officialCount: officialPool.length,
      pendingCitizenCount: pendingCitizenPool.length,
      ...sol
    };
  }

  if (officialPool.length === 1) {
    return {
      mode: 'official_single',
      isPreliminary: false,
      converged: false,
      officialCount: 1,
      pendingCitizenCount: pendingCitizenPool.length,
      outlierIds: [],
      residuals: {}
    };
  }

  return {
    mode: 'none',
    isPreliminary: false,
    converged: false,
    officialCount: officialPool.length,
    pendingCitizenCount: pendingCitizenPool.length,
    outlierIds: [],
    residuals: {}
  };
}

export function buildErrorEllipsePolygon(utmX, utmY, ellipse, segments = 48) {
  if (!ellipse) return [];
  const { semiMajorM, semiMinorM, angleDeg } = ellipse;
  const rotRad = (90 - angleDeg) * DEG2RAD;
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);
  const coords = [];

  for (let i = 0; i < segments; i++) {
    const t = (2 * Math.PI * i) / segments;
    const lx = semiMajorM * Math.cos(t);
    const ly = semiMinorM * Math.sin(t);
    const ex = utmX + lx * cosR - ly * sinR;
    const ey = utmY + lx * sinR + ly * cosR;
    const { lat, lon } = utm31TToLatLon(ex, ey);
    coords.push([lat, lon]);
  }
  return coords;
}

export function formatUtm31T(utmX, utmY) {
  if (utmX == null || utmY == null || Number.isNaN(utmX) || Number.isNaN(utmY)) {
    return '—';
  }
  return `31T ${Math.round(utmX)} E · ${Math.round(utmY)} N`;
}

/**
 * Suggereix les millors torres fixes del catàleg per demanar confirmació creuada per ràdio.
 * - Si l'incident ja té punt triangulat: calcula rumb UTM exacte i distància real des de cada torre
 *   que encara no ha aportat visual activa, prioritzant proximitat i bon angle de tall.
 * - Si només hi ha 1 visual activa: projecta un punt de referència a 6 km i busca les torres
 *   més properes amb millor geometria de creuament (>= 25°).
 */
export function suggestConfirmationTowers(incident, towersCatalog = [], incidentSightings = [], limit = 2) {
  if (!incident || !towersCatalog.length) return { isEstimated: false, towers: [] };

  const activeSightings = incidentSightings.filter((s) => s.validation_status !== 'descartada');
  const tri = incident.triangulation || {};

  let targetX = null;
  let targetY = null;
  let isEstimated = false;

  if (tri.converged && incident.calc_utm_x != null && incident.calc_utm_y != null) {
    targetX = incident.calc_utm_x;
    targetY = incident.calc_utm_y;
  } else if (activeSightings.length === 1) {
    const single = activeSightings[0];
    const proj = projectUtmPoint(single.origin_utm_x, single.origin_utm_y, single.azimuth_grid_deg, 6000);
    targetX = proj.utmX;
    targetY = proj.utmY;
    isEstimated = true;
  } else {
    return { isEstimated: false, towers: [] };
  }

  const usedCodes = new Set(activeSightings.map((s) => (s.observer_callsign || '').toUpperCase()));
  const existingVectors = activeSightings.map((s) => {
    const rad = s.azimuth_grid_deg * DEG2RAD;
    return { ux: Math.sin(rad), uy: Math.cos(rad) };
  });

  const candidates = [];
  for (const t of towersCatalog) {
    if (usedCodes.has(t.code.toUpperCase())) continue;
    const tooCloseToExisting = activeSightings.some(
      (s) => Math.hypot(s.origin_utm_x - t.utm_x, s.origin_utm_y - t.utm_y) < 150
    );
    if (tooCloseToExisting) continue;

    const { distanceM, bearingDeg } = utmDistanceAndBearing(t.utm_x, t.utm_y, targetX, targetY);
    const tRad = bearingDeg * DEG2RAD;
    const tux = Math.sin(tRad);
    const tuy = Math.cos(tRad);

    let bestCutAngleDeg = 90;
    if (existingVectors.length > 0) {
      bestCutAngleDeg = Math.max(
        ...existingVectors.map((v) => {
          const dot = Math.min(1, Math.abs(tux * v.ux + tuy * v.uy));
          return Math.acos(dot) * RAD2DEG;
        })
      );
    }

    // Puntuació combinada: proximitat (km) penalitzant angles de tall pobres (< 25°)
    const distKm = distanceM / 1000;
    const geometryPenalty = bestCutAngleDeg < 20 ? 25 : bestCutAngleDeg < 30 ? 8 : 0;
    const score = distKm + geometryPenalty;

    candidates.push({
      id: t.id,
      code: t.code,
      name: t.name,
      comarca: t.comarca,
      bearingDeg: Number(bearingDeg.toFixed(0)),
      distanceKm: Number(distKm.toFixed(1)),
      bestCutAngleDeg: Number(bestCutAngleDeg.toFixed(0)),
      score
    });
  }

  candidates.sort((a, b) => a.score - b.score);
  return {
    isEstimated,
    towers: candidates.slice(0, limit)
  };
}

/**
 * Analitza si una visual sense agrupar apunta de forma coherent a algun incident actiu.
 * Comprova orientació frontal (tFront > 0), distància perpendicular <= maxPerpDistM
 * i desviació angular <= 12°. Retorna la millor coincidència o null.
 */
export function suggestIncidentMatchForSighting(sighting, incidents = [], maxPerpDistM = 1500) {
  if (!sighting || !incidents.length) return null;

  const rad = sighting.azimuth_grid_deg * DEG2RAD;
  const ux = Math.sin(rad);
  const uy = Math.cos(rad);
  const nx = Math.cos(rad);
  const ny = -Math.sin(rad);

  let bestMatch = null;

  for (const inc of incidents) {
    if (inc.status === 'tancat' || inc.status === 'falsa_alarma') continue;
    if (inc.calc_utm_x == null || inc.calc_utm_y == null) continue;

    const dx = inc.calc_utm_x - sighting.origin_utm_x;
    const dy = inc.calc_utm_y - sighting.origin_utm_y;
    const tFront = ux * dx + uy * dy;
    if (tFront <= 0) continue;

    const distM = Math.hypot(dx, dy);
    if (distM > 45000) continue;

    const perpDistM = Math.abs(nx * dx + ny * dy);
    const actualBearing = normalizeDeg(Math.atan2(dx, dy) * RAD2DEG);
    const angularDiffDeg = Math.abs(wrapSignedDeg(actualBearing - sighting.azimuth_grid_deg));

    // Tolerància adaptativa: <= 1,5 km perpendicular o dins el con angular raonable (<= 12°)
    if (perpDistM <= maxPerpDistM && angularDiffDeg <= 12.0) {
      if (!bestMatch || perpDistM < bestMatch.perpDistM) {
        bestMatch = {
          incidentId: inc.id,
          incidentCode: inc.code,
          incidentTitle: inc.title,
          perpDistM: Math.round(perpDistM),
          angularDiffDeg: Number(angularDiffDeg.toFixed(1)),
          distanceKm: Number((distM / 1000).toFixed(1))
        };
      }
    }
  }

  return bestMatch;
}
