/**
 * @fileoverview Nucli geodèsic natiu (ETRS89/GRS80 <-> UTM 31T) i algoritme de triangulació
 * ponderada IRLS amb el·lipse d'error 95%, control GDOP geomètric, detecció iterativa d'outliers
 * LOO, validació de domini UTM 31T i agrupació adaptativa d'avisos.
 * @project Guaita31T
 * @module core/geo-math
 * @version 3.5.0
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
const UTM_ZONE31_LON0_DEG = 3.0;
const UTM_ZONE31_LON0 = UTM_ZONE31_LON0_DEG * DEG2RAD;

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
  adf:         { baseWeight: 0.78, angularSigmaDeg: 3.0, defaultGpsAcc: 12.0, label: 'ADF' },
  coord:       { baseWeight: 0.85, angularSigmaDeg: 2.0, defaultGpsAcc: 5.0,  label: 'Coordinació' },
  citizen:     { baseWeight: 0.35, angularSigmaDeg: 6.0, defaultGpsAcc: 25.0, label: 'Ciutadà' }
};

export const DEFAULT_DECLINATION_DEG = 1.9;
export const MAX_OFFICIAL_DIST_M = 60000;
export const MAX_PRELIMINARY_DIST_M = 45000;

const CHI2_2DF_95 = 5.9914645471;
const HALF_LIFE_MINUTES = 30.0;
const MIN_CUT_ANGLE_DEG = 1.5;
const MIN_WEIGHT_RATIO = 1e-3;
const SIGMA_DEG_MIN = 0.2;
const SIGMA_DEG_MAX = 30.0;
const MAX_SAFE_LAT_DEG = 84.9999;
const MAX_SAFE_DLAM_DEG = 84.9999;
const MAX_SAFE_ATANH_ARG = 1 - 1e-12;
const MAX_SAFE_UTM_ETA = 3.0;
const MAX_SAFE_UTM_XI = Math.PI * 0.499;

/* ============================================================================
 * UTILITATS DE SANEJAMENT NUMÈRIC I VALIDACIÓ DE DOMINI
 * ========================================================================== */

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return NaN;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function sanitizeTimestampMs(raw, fallbackMs) {
  if (raw === null || raw === undefined || raw === '') return fallbackMs;
  const ts = raw instanceof Date ? raw.getTime() : new Date(raw).getTime();
  return Number.isFinite(ts) ? ts : fallbackMs;
}

function sanitizeGpsAcc(raw, fallbackAcc) {
  const n = toFiniteNumber(raw);
  if (!Number.isFinite(n) || n <= 0) {
    return Math.max(1, fallbackAcc);
  }
  return Math.max(1, n);
}

function sanitizeSigmaDeg(raw, fallbackSigma) {
  const n = toFiniteNumber(raw);
  const base = Number.isFinite(n) ? n : fallbackSigma;
  return clamp(base, SIGMA_DEG_MIN, SIGMA_DEG_MAX);
}

function sanitizeWeightMultiplier(raw) {
  const n = toFiniteNumber(raw);
  if (!Number.isFinite(n)) return 1.0;
  return clamp(n, 0.1, 3.0);
}

function isValidRay(sighting) {
  if (!sighting || typeof sighting !== 'object') return false;
  const ox = toFiniteNumber(sighting.origin_utm_x);
  const oy = toFiniteNumber(sighting.origin_utm_y);
  const az = toFiniteNumber(sighting.azimuth_grid_deg);
  return Number.isFinite(ox) && Number.isFinite(oy) && Number.isFinite(az);
}

export function normalizeDeg(deg) {
  const n = toFiniteNumber(deg);
  if (!Number.isFinite(n)) return NaN;
  return ((n % 360) + 360) % 360;
}

export function wrapSignedDeg(deg) {
  const n = toFiniteNumber(deg);
  if (!Number.isFinite(n)) return NaN;
  const d = ((n + 180) % 360 + 360) % 360 - 180;
  return d === -180 ? 180 : d;
}

export function isValidUtm31T(utmX, utmY) {
  const x = toFiniteNumber(utmX);
  const y = toFiniteNumber(utmY);
  return (
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    x >= 100000 &&
    x <= 900000 &&
    y >= 3500000 &&
    y <= 5500000
  );
}

export function isInsideZone31T(lat, lon) {
  const la = toFiniteNumber(lat);
  const lo = toFiniteNumber(lon);
  return (
    Number.isFinite(la) &&
    Number.isFinite(lo) &&
    lo >= 0 &&
    lo <= 6 &&
    la >= 40 &&
    la <= 48
  );
}

/* ============================================================================
 * PROJECCIÓ GEODÈSICA ETRS89 / GRS80 <-> UTM FUS 31T (KRÜGER 4T ORDRE)
 * ========================================================================== */

export function latLonToUtm31T(latDeg, lonDeg) {
  const lat = toFiniteNumber(latDeg);
  const lon = toFiniteNumber(lonDeg);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { utmX: NaN, utmY: NaN, zone: '31T', outOfZone: true };
  }

  const outOfZone = !isInsideZone31T(lat, lon);
  const dLamDegRaw = wrapSignedDeg(lon - UTM_ZONE31_LON0_DEG);
  const safeLatDeg = clamp(lat, -MAX_SAFE_LAT_DEG, MAX_SAFE_LAT_DEG);
  const safeDLamDeg = clamp(dLamDegRaw, -MAX_SAFE_DLAM_DEG, MAX_SAFE_DLAM_DEG);

  const phi = safeLatDeg * DEG2RAD;
  const dLam = safeDLamDeg * DEG2RAD;

  const sinPhi = clamp(Math.sin(phi), -MAX_SAFE_ATANH_ARG, MAX_SAFE_ATANH_ARG);
  const c = (2 * Math.sqrt(N_FLAT)) / (1 + N_FLAT);
  const t = Math.sinh(Math.atanh(sinPhi) - c * Math.atanh(clamp(c * sinPhi, -MAX_SAFE_ATANH_ARG, MAX_SAFE_ATANH_ARG)));

  const xiP = Math.atan2(t, Math.cos(dLam));
  const etaArg = clamp(Math.sin(dLam) / Math.hypot(1, t), -MAX_SAFE_ATANH_ARG, MAX_SAFE_ATANH_ARG);
  const etaP = Math.atanh(etaArg);

  let xi = xiP;
  let eta = etaP;
  for (let j = 1; j <= 4; j++) {
    xi += ALPHA[j] * Math.sin(2 * j * xiP) * Math.cosh(2 * j * etaP);
    eta += ALPHA[j] * Math.cos(2 * j * xiP) * Math.sinh(2 * j * etaP);
  }

  const utmX = UTM_E0 + UTM_K0 * A_RECT * eta;
  const utmY = UTM_N0 + UTM_K0 * A_RECT * xi;

  if (!Number.isFinite(utmX) || !Number.isFinite(utmY)) {
    return { utmX: NaN, utmY: NaN, zone: '31T', outOfZone: true };
  }

  return {
    utmX,
    utmY,
    zone: '31T',
    outOfZone
  };
}

export function utm31TToLatLon(utmX, utmY) {
  const x = toFiniteNumber(utmX);
  const y = toFiniteNumber(utmY);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return { lat: NaN, lon: NaN, outOfZone: true };
  }

  const xiRaw = (y - UTM_N0) / (UTM_K0 * A_RECT);
  const etaRaw = (x - UTM_E0) / (UTM_K0 * A_RECT);
  if (!Number.isFinite(xiRaw) || !Number.isFinite(etaRaw)) {
    return { lat: NaN, lon: NaN, outOfZone: true };
  }

  const xi = clamp(xiRaw, -MAX_SAFE_UTM_XI, MAX_SAFE_UTM_XI);
  const eta = clamp(etaRaw, -MAX_SAFE_UTM_ETA, MAX_SAFE_UTM_ETA);

  let xiP = xi;
  let etaP = eta;
  for (let j = 1; j <= 4; j++) {
    xiP -= BETA[j] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    etaP -= BETA[j] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }

  const coshEtaP = Math.cosh(etaP);
  if (!Number.isFinite(coshEtaP) || coshEtaP === 0) {
    return { lat: NaN, lon: NaN, outOfZone: true };
  }

  const chi = Math.asin(clamp(Math.sin(xiP) / coshEtaP, -1, 1));
  let phi = chi;
  for (let j = 1; j <= 4; j++) {
    phi += DELTA[j] * Math.sin(2 * j * chi);
  }

  const lam = UTM_ZONE31_LON0 + Math.atan2(Math.sinh(etaP), Math.cos(xiP));
  const lat = phi * RAD2DEG;
  const lon = lam * RAD2DEG;

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { lat: NaN, lon: NaN, outOfZone: true };
  }

  return {
    lat,
    lon,
    outOfZone: !isInsideZone31T(lat, lon)
  };
}

export function computeMeridianConvergence(latDeg, lonDeg) {
  const lat = toFiniteNumber(latDeg);
  const lon = toFiniteNumber(lonDeg);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return NaN;
  const phi = clamp(lat, -MAX_SAFE_LAT_DEG, MAX_SAFE_LAT_DEG) * DEG2RAD;
  const dLam = clamp(wrapSignedDeg(lon - UTM_ZONE31_LON0_DEG), -MAX_SAFE_DLAM_DEG, MAX_SAFE_DLAM_DEG) * DEG2RAD;
  return Math.atan(Math.tan(dLam) * Math.sin(phi)) * RAD2DEG;
}

export function magneticToGridAzimuth(magDeg, latDeg, lonDeg, declinationDeg = DEFAULT_DECLINATION_DEG) {
  const mag = toFiniteNumber(magDeg);
  const decl = Number.isFinite(toFiniteNumber(declinationDeg)) ? toFiniteNumber(declinationDeg) : DEFAULT_DECLINATION_DEG;
  const convergenceDeg = computeMeridianConvergence(latDeg, lonDeg);
  if (!Number.isFinite(mag) || !Number.isFinite(convergenceDeg)) {
    return { gridDeg: NaN, convergenceDeg: NaN, declinationDeg: decl };
  }
  const gridDeg = normalizeDeg(mag + decl - convergenceDeg);
  return { gridDeg, convergenceDeg, declinationDeg: decl };
}

export function utmDistanceAndBearing(x1, y1, x2, y2) {
  const nx1 = toFiniteNumber(x1);
  const ny1 = toFiniteNumber(y1);
  const nx2 = toFiniteNumber(x2);
  const ny2 = toFiniteNumber(y2);
  if (!Number.isFinite(nx1) || !Number.isFinite(ny1) || !Number.isFinite(nx2) || !Number.isFinite(ny2)) {
    return { distanceM: NaN, bearingDeg: NaN, bearingValid: false };
  }
  const dx = nx2 - nx1;
  const dy = ny2 - ny1;
  const distanceM = Math.hypot(dx, dy);
  if (!Number.isFinite(distanceM) || distanceM < 1.0) {
    return {
      distanceM: Number.isFinite(distanceM) ? distanceM : NaN,
      bearingDeg: NaN,
      bearingValid: false
    };
  }
  const bearingDeg = normalizeDeg(Math.atan2(dx, dy) * RAD2DEG);
  return { distanceM, bearingDeg, bearingValid: true };
}

export function projectUtmPoint(utmX, utmY, azimuthGridDeg, distanceM) {
  const x = toFiniteNumber(utmX);
  const y = toFiniteNumber(utmY);
  const az = toFiniteNumber(azimuthGridDeg);
  const dist = toFiniteNumber(distanceM);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(az) || !Number.isFinite(dist)) {
    return { utmX: NaN, utmY: NaN };
  }
  const rad = az * DEG2RAD;
  return {
    utmX: x + Math.sin(rad) * dist,
    utmY: y + Math.cos(rad) * dist
  };
}

/* ============================================================================
 * CONFIANÇA BASE I SOLVER IRLS BLINDAT (SEPARACIÓ GEOMETRIA / PESOS)
 * ========================================================================== */

function computeConfidenceFactors(sighting, newestTimestampMs) {
  const profile = ROLE_PROFILE[sighting.observer_role] || ROLE_PROFILE.pvi;
  const isTower = sighting.observer_role === 'tower';
  const gpsAcc = sanitizeGpsAcc(sighting.gps_accuracy_m, profile.defaultGpsAcc);
  const fGps = isTower ? 1.0 : 1.0 / (1.0 + Math.pow(gpsAcc / 30.0, 2));

  const fallbackNow = Number.isFinite(newestTimestampMs) ? newestTimestampMs : Date.now();
  const ts = sanitizeTimestampMs(sighting.captured_at, fallbackNow);
  const ageMin = Math.max(0, (fallbackNow - ts) / 60000);
  const fTime = Math.max(0.25, Math.pow(2, -ageMin / HALF_LIFE_MINUTES));

  const manualMult = sanitizeWeightMultiplier(sighting.weight_multiplier);
  const timeAndManualFactor =
    Number.isFinite(fTime * manualMult) && fTime * manualMult > 0 ? fTime * manualMult : 0.25;
  const conf = profile.baseWeight * fGps * timeAndManualFactor;
  const baseConf = Number.isFinite(conf) && conf > 0 ? conf : profile.baseWeight * 0.25;

  return { baseConf, timeAndManualFactor, fGps, fTime, manualMult };
}

function computeBaseConfidence(sighting, newestTimestampMs) {
  return computeConfidenceFactors(sighting, newestTimestampMs).baseConf;
}

function solveWeightedLeastSquaresCore(rays) {
  if (!Array.isArray(rays) || rays.length < 2) {
    return { converged: false, reason: 'invalid_input' };
  }

  const validRays = rays.filter(isValidRay);
  if (validRays.length < 2) {
    return { converged: false, reason: 'invalid_input' };
  }

  const nowMs = Date.now();
  const timestamps = validRays.map((r) => sanitizeTimestampMs(r.captured_at, nowMs));
  const newestTs = Math.max(...timestamps);

  // Centrat local al baricentre dels orígens per evitar pèrdua de precisió en coma flotant
  const cx = validRays.reduce((acc, r) => acc + toFiniteNumber(r.origin_utm_x), 0) / validRays.length;
  const cy = validRays.reduce((acc, r) => acc + toFiniteNumber(r.origin_utm_y), 0) / validRays.length;
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
    return { converged: false, reason: 'invalid_input' };
  }

  const prepared = validRays.map((r) => {
    const profile = ROLE_PROFILE[r.observer_role] || ROLE_PROFILE.pvi;
    const ox = toFiniteNumber(r.origin_utm_x);
    const oy = toFiniteNumber(r.origin_utm_y);
    const azimuthGridDeg = normalizeDeg(toFiniteNumber(r.azimuth_grid_deg));
    const rad = azimuthGridDeg * DEG2RAD;
    const ux = Math.sin(rad);
    const uy = Math.cos(rad);
    const nx = Math.cos(rad);
    const ny = -Math.sin(rad);
    const sigmaDeg = sanitizeSigmaDeg(r.angular_sigma_deg, profile.angularSigmaDeg);
    const gpsAcc = sanitizeGpsAcc(r.gps_accuracy_m, profile.defaultGpsAcc);
    const { baseConf, timeAndManualFactor } = computeConfidenceFactors(r, newestTs);
    const tanSigma = Math.tan(sigmaDeg * DEG2RAD);
    return {
      raw: r,
      ox,
      oy,
      lx: ox - cx,
      ly: oy - cy,
      azimuthGridDeg,
      ux, uy, nx, ny,
      tanSigma,
      sigmaDeg,
      gpsAcc,
      baseConf,
      timeAndManualFactor,
      sigmaPerp2: gpsAcc * gpsAcc + Math.pow(5000 * tanSigma, 2)
    };
  });

  // 1. Pre-avaluació geomètrica pura (independent de pesos estadístics)
  let maxCutAngleDeg = 0;
  let maxBaselineM = 0;
  let hasValidGeometricPair = false;

  for (let i = 0; i < prepared.length; i++) {
    for (let j = i + 1; j < prepared.length; j++) {
      const dot = clamp(Math.abs(prepared[i].ux * prepared[j].ux + prepared[i].uy * prepared[j].uy), 0, 1);
      const angle = Math.acos(dot) * RAD2DEG;
      if (Number.isFinite(angle) && angle > maxCutAngleDeg) {
        maxCutAngleDeg = angle;
      }

      const pairDistM = Math.hypot(prepared[i].ox - prepared[j].ox, prepared[i].oy - prepared[j].oy);
      if (Number.isFinite(pairDistM) && pairDistM > maxBaselineM) {
        maxBaselineM = pairDistM;
      }

      const pairMinBaseline = Math.max(50, 2 * Math.max(prepared[i].gpsAcc, prepared[j].gpsAcc));
      if (Number.isFinite(pairDistM) && pairDistM >= pairMinBaseline && Number.isFinite(angle) && angle >= MIN_CUT_ANGLE_DEG) {
        hasValidGeometricPair = true;
      }
    }
  }

  if (!Number.isFinite(maxCutAngleDeg) || maxCutAngleDeg < MIN_CUT_ANGLE_DEG) {
    return { converged: false, reason: 'parallel', maxCutAngleDeg, maxBaselineM };
  }

  if (!Number.isFinite(maxBaselineM) || !hasValidGeometricPair) {
    return { converged: false, reason: 'short_baseline', maxCutAngleDeg, maxBaselineM };
  }

  // Determinant geomètric sense pesos (per a GDOP purament geomètric)
  let ga11 = 0, ga12 = 0, ga22 = 0;
  const invN = 1 / prepared.length;
  for (const r of prepared) {
    ga11 += invN * r.nx * r.nx;
    ga12 += invN * r.nx * r.ny;
    ga22 += invN * r.ny * r.ny;
  }
  const geomDetNorm = ga11 * ga22 - ga12 * ga12;
  if (!Number.isFinite(geomDetNorm) || geomDetNorm <= 1e-10) {
    return { converged: false, reason: 'parallel', maxCutAngleDeg, maxBaselineM };
  }

  // 2. Iteracions IRLS amb acotació de ràtio de pesos (evita col·lapse numèric torre vs ciutadà)
  let lpx = 0;
  let lpy = 0;

  for (let iter = 0; iter < 4; iter++) {
    const rawWeights = prepared.map((r) => {
      const w = iter === 0 ? r.baseConf : r.baseConf / Math.max(1.0, r.sigmaPerp2);
      return Number.isFinite(w) && w > 0 ? w : 0;
    });

    const maxRawW = Math.max(...rawWeights);
    if (!Number.isFinite(maxRawW) || maxRawW <= 0) {
      return { converged: false, reason: 'parallel', maxCutAngleDeg, maxBaselineM };
    }

    const minAllowedW = MIN_WEIGHT_RATIO * maxRawW;
    const boundedWeights = rawWeights.map((w) => Math.max(w, minAllowedW));
    const sumW = boundedWeights.reduce((acc, v) => acc + v, 0);
    if (!Number.isFinite(sumW) || sumW <= 0) {
      return { converged: false, reason: 'parallel', maxCutAngleDeg, maxBaselineM };
    }

    let a11 = 0, a12 = 0, a22 = 0;
    let b1 = 0, b2 = 0;

    for (let i = 0; i < prepared.length; i++) {
      const r = prepared[i];
      const w = boundedWeights[i] / sumW;
      const d = r.nx * r.lx + r.ny * r.ly;
      a11 += w * r.nx * r.nx;
      a12 += w * r.nx * r.ny;
      a22 += w * r.ny * r.ny;
      b1 += w * d * r.nx;
      b2 += w * d * r.ny;
    }

    const det = a11 * a22 - a12 * a12;
    if (!Number.isFinite(det) || det <= 1e-10) {
      return { converged: false, reason: 'parallel', maxCutAngleDeg, maxBaselineM };
    }

    const nextLpx = (a22 * b1 - a12 * b2) / det;
    const nextLpy = (-a12 * b1 + a11 * b2) / det;
    if (!Number.isFinite(nextLpx) || !Number.isFinite(nextLpy)) {
      return { converged: false, reason: 'parallel', maxCutAngleDeg, maxBaselineM };
    }

    const shift = iter === 0 ? Infinity : Math.hypot(nextLpx - lpx, nextLpy - lpy);
    lpx = nextLpx;
    lpy = nextLpy;

    for (const r of prepared) {
      const dist = Math.max(250, Math.hypot(lpx - r.lx, lpy - r.ly));
      r.sigmaPerp2 = r.gpsAcc * r.gpsAcc + Math.pow(dist * r.tanSigma, 2);
    }

    if (Number.isFinite(shift) && shift < 0.5) break;
  }

  const px = cx + lpx;
  const py = cy + lpy;
  if (!Number.isFinite(px) || !Number.isFinite(py)) {
    return { converged: false, reason: 'invalid_input', maxCutAngleDeg, maxBaselineM };
  }

  // 3. Residus per raig, chi2 ponderat i matriu d'informació H coherent amb baseConf/weight_multiplier
  let anyBehind = false;
  let maxDistM = 0;
  let chi2Sum = 0;
  let h11 = 0, h12 = 0, h22 = 0;
  const perRay = [];

  for (const r of prepared) {
    const dx = px - r.ox;
    const dy = py - r.oy;
    const tFront = r.ux * dx + r.uy * dy;
    const dPerp = r.nx * dx + r.ny * dy;
    const distM = Math.hypot(dx, dy);

    if (!Number.isFinite(tFront) || !Number.isFinite(dPerp) || !Number.isFinite(distM)) {
      return { converged: false, reason: 'invalid_input', maxCutAngleDeg, maxBaselineM };
    }

    let actualBearing = null;
    let angularResidualDeg = null;
    if (distM >= 1.0) {
      actualBearing = normalizeDeg(Math.atan2(dx, dy) * RAD2DEG);
      angularResidualDeg = wrapSignedDeg(actualBearing - r.azimuthGridDeg);
    }

    if (tFront <= 0) anyBehind = true;
    if (distM > maxDistM) maxDistM = distM;

    // Pes efectiu d'informació: només antiguitat i multiplicador manual (rol i GPS ja són dins sigmaPerp2)
    const effInvVar = r.timeAndManualFactor / Math.max(1.0, r.sigmaPerp2);
    chi2Sum += effInvVar * dPerp * dPerp;
    h11 += effInvVar * r.nx * r.nx;
    h12 += effInvVar * r.nx * r.ny;
    h22 += effInvVar * r.ny * r.ny;

    perRay.push({
      id: r.raw.id,
      distanceM: distM,
      tFront,
      perpErrorM: Math.abs(dPerp),
      actualBearing,
      angularResidualDeg,
      sigmaDeg: r.sigmaDeg,
      baseConf: r.baseConf
    });
  }

  // 4. El·lipse d'incertesa al 95% i control GDOP purament geomètric
  const hDet = h11 * h22 - h12 * h12;
  const hSum = h11 + h22;
  const hDetNorm = Number.isFinite(hSum) && hSum > 0 ? hDet / (hSum * hSum) : NaN;
  const dofScale =
    prepared.length > 2 && Number.isFinite(chi2Sum)
      ? Math.max(1.0, chi2Sum / (prepared.length - 2))
      : 1.0;

  let gdopWarning = maxCutAngleDeg < 15.0 || geomDetNorm < 0.015;
  let semiMajorM;
  let semiMinorM;
  let angleDeg = 0;

  if (Number.isFinite(hDet) && hDet > 0 && Number.isFinite(hDetNorm) && hDetNorm > 1e-8) {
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
  } else {
    // Matriu H singular o numèricament degenerada: mai fallback inventat 500x250 m
    if (!Number.isFinite(hDet) || hDet < 0 || !Number.isFinite(hSum) || hSum <= 0) {
      return { converged: false, reason: 'degenerate_covariance', maxCutAngleDeg, maxBaselineM };
    }
    gdopWarning = true;
    const perpSigmas = prepared.map((r) => Math.sqrt(Math.max(1.0, r.sigmaPerp2 / Math.max(0.05, r.timeAndManualFactor))));
    const maxSigmaPerp = Math.max(...perpSigmas);
    const minSigmaPerp = Math.min(...perpSigmas);
    const sinCut = Math.max(Math.sin(Math.max(maxCutAngleDeg, 0.5) * DEG2RAD), 0.01);
    semiMajorM = Math.sqrt(CHI2_2DF_95 * dofScale) * (maxSigmaPerp / sinCut);
    semiMinorM = Math.sqrt(CHI2_2DF_95 * dofScale) * minSigmaPerp;
    if (semiMinorM > semiMajorM) {
      const tmp = semiMajorM;
      semiMajorM = semiMinorM;
      semiMinorM = tmp;
    }
    // Orientació al llarg del raig amb més confiança
    const strongest = prepared.reduce((best, cur) => (cur.baseConf > best.baseConf ? cur : best), prepared[0]);
    angleDeg = strongest.azimuthGridDeg;
  }

  const latLon = utm31TToLatLon(px, py);
  if (
    !Number.isFinite(latLon.lat) ||
    !Number.isFinite(latLon.lon) ||
    !Number.isFinite(semiMajorM) ||
    !Number.isFinite(semiMinorM) ||
    !Number.isFinite(angleDeg)
  ) {
    return { converged: false, reason: 'invalid_input', maxCutAngleDeg, maxBaselineM };
  }

  return {
    converged: true,
    anyBehind,
    utmX: px,
    utmY: py,
    lat: latLon.lat,
    lon: latLon.lon,
    outOfZone: latLon.outOfZone,
    maxCutAngleDeg,
    maxBaselineM,
    gdopWarning,
    maxDistM,
    chi2Sum,
    uncertaintyRadiusM: Math.round(semiMajorM),
    errorEllipse: {
      semiMajorM: Math.round(semiMajorM),
      semiMinorM: Math.round(semiMinorM),
      angleDeg: Number(angleDeg.toFixed(1))
    },
    perRay
  };
}

/* ============================================================================
 * FILTRE ITERATIU (STEPWISE) D'OUTLIERS LOO AMB PROTECCIÓ CONTRA SWAMPING
 * ========================================================================== */

function triangulatePoolWithOutliers(pool, options = {}) {
  const maxDistM = Number.isFinite(toFiniteNumber(options.maxDistM))
    ? toFiniteNumber(options.maxDistM)
    : MAX_OFFICIAL_DIST_M;

  if (!Array.isArray(pool) || pool.length < 2) {
    return { converged: false, reason: 'invalid_input', outlierIds: [], residuals: {} };
  }

  const validPool = pool.filter(isValidRay);
  if (validPool.length < 2) {
    return { converged: false, reason: 'invalid_input', outlierIds: [], residuals: {} };
  }

  const outlierIds = new Set();
  let inliers = [...validPool];

  while (inliers.length >= 3) {
    const nowMs = Date.now();
    const newestTs = Math.max(...inliers.map((r) => sanitizeTimestampMs(r.captured_at, nowMs)));
    const confById = new Map(inliers.map((r) => [r.id, computeBaseConfidence(r, newestTs)]));
    const totalConf = Array.from(confById.values()).reduce((acc, v) => acc + v, 0);

    const suspicious = [];

    for (let i = 0; i < inliers.length; i++) {
      const candidate = inliers[i];
      if (candidate.force_include) continue;

      const subset = inliers.filter((_, idx) => idx !== i);
      const subResult = solveWeightedLeastSquaresCore(subset);

      // Ignora qualsevol subconjunt no convergent, divergent, quasi paral·lel (< 10°) o massa llunyà
      if (
        !subResult ||
        !subResult.converged ||
        subResult.anyBehind ||
        !Number.isFinite(subResult.maxCutAngleDeg) ||
        subResult.maxCutAngleDeg < 10.0 ||
        !Number.isFinite(subResult.maxDistM) ||
        subResult.maxDistM > maxDistM
      ) {
        continue;
      }

      const ox = toFiniteNumber(candidate.origin_utm_x);
      const oy = toFiniteNumber(candidate.origin_utm_y);
      const az = normalizeDeg(toFiniteNumber(candidate.azimuth_grid_deg));
      const dx = subResult.utmX - ox;
      const dy = subResult.utmY - oy;
      const distM = Math.hypot(dx, dy);
      const rad = az * DEG2RAD;
      const tFront = Math.sin(rad) * dx + Math.cos(rad) * dy;

      const profile = ROLE_PROFILE[candidate.observer_role] || ROLE_PROFILE.pvi;
      const sigmaDeg = sanitizeSigmaDeg(candidate.angular_sigma_deg, profile.angularSigmaDeg);
      const thresholdDeg = Math.max(10.0, 2.5 * sigmaDeg);

      let absResidualDeg = 0;
      if (distM >= 1.0) {
        const expectedBearing = normalizeDeg(Math.atan2(dx, dy) * RAD2DEG);
        absResidualDeg = Math.abs(wrapSignedDeg(expectedBearing - az));
      }

      const isBehind = !Number.isFinite(tFront) || tFront <= 0;
      const isAngularOutlier = distM >= 1.0 && absResidualDeg > thresholdDeg;
      if (!isBehind && !isAngularOutlier) continue;

      const normResidual = distM >= 1.0 ? absResidualDeg / sigmaDeg : 0;
      const subConf = subset.reduce((acc, s) => acc + (confById.get(s.id) || 0), 0);

      let expulsionScore = 0;
      if (inliers.length === 3) {
        // Amb exactament 3 visuals, tota parella té residu intern 0:
        // prioritzem expulsar visuals cap enrere i conservar la parella amb més confiança acumulada i millor geometria
        const behindBonus = isBehind ? 100.0 : 0.0;
        const confRatio = totalConf > 0 ? subConf / totalConf : 0.67;
        const geomQuality =
          Math.sin(Math.min(90.0, subResult.maxCutAngleDeg) * DEG2RAD) /
          (1.0 + subResult.maxDistM / 20000.0);
        const cappedNormRes = Math.min(normResidual, 15.0) / 15.0;
        expulsionScore = behindBonus + confRatio * 10.0 + geomQuality * 1.0 + cappedNormRes * 0.8;
      } else {
        // Amb >= 4 visuals, el subconjunt net (sense l'outlier) té un ajust intern molt millor
        const subMaxNormRes = Math.max(
          0,
          ...subResult.perRay.map((r) =>
            Number.isFinite(r.angularResidualDeg) ? Math.abs(r.angularResidualDeg) / r.sigmaDeg : 0
          )
        );
        const subsetFitScore = 10.0 / (1.0 + subMaxNormRes);
        const confRatio = totalConf > 0 ? subConf / totalConf : 0.75;
        expulsionScore =
          (isBehind ? 50.0 : 0.0) +
          subsetFitScore +
          confRatio * 2.0 +
          Math.min(normResidual, 20.0) * 0.5;
      }

      suspicious.push({
        index: i,
        id: candidate.id,
        expulsionScore,
        normResidual
      });
    }

    if (suspicious.length === 0) break;

    suspicious.sort((a, b) => b.expulsionScore - a.expulsionScore || b.normResidual - a.normResidual);
    const worst = suspicious[0];
    outlierIds.add(worst.id);
    inliers = inliers.filter((_, idx) => idx !== worst.index);
  }

  const finalSol = solveWeightedLeastSquaresCore(inliers);
  if (!finalSol || !finalSol.converged) {
    return {
      converged: false,
      reason: finalSol?.reason || 'parallel',
      outlierIds: Array.from(outlierIds),
      residuals: {}
    };
  }

  const residuals = {};
  for (const r of finalSol.perRay) {
    residuals[r.id] = Number.isFinite(r.angularResidualDeg)
      ? Number(r.angularResidualDeg.toFixed(2))
      : null;
  }
  for (const id of outlierIds) {
    const s = validPool.find((x) => x.id === id);
    if (s) {
      const { distanceM, bearingDeg, bearingValid } = utmDistanceAndBearing(
        s.origin_utm_x,
        s.origin_utm_y,
        finalSol.utmX,
        finalSol.utmY
      );
      residuals[id] =
        bearingValid && Number.isFinite(bearingDeg) && distanceM >= 1.0
          ? Number(wrapSignedDeg(bearingDeg - toFiniteNumber(s.azimuth_grid_deg)).toFixed(2))
          : null;
    }
  }

  return {
    ...finalSol,
    usedSightingIds: inliers.map((s) => s.id),
    outlierIds: Array.from(outlierIds),
    residuals
  };
}

/* ============================================================================
 * RESOLUCIÓ HÍBRIDA D'INCIDENT (OFICIAL VS. PRELIMINAR)
 * ========================================================================== */

function classifyFailureReason(sol, maxDistM) {
  if (!sol || !sol.converged) {
    return sol?.reason || 'parallel';
  }
  if (sol.anyBehind) {
    return 'divergent';
  }
  if (!Number.isFinite(sol.maxDistM) || sol.maxDistM > maxDistM) {
    return 'too_far';
  }
  return 'parallel';
}

export function resolveIncidentTriangulation(sightings = [], options = {}) {
  const maxOfficialDistM = Number.isFinite(toFiniteNumber(options.maxOfficialDistM))
    ? toFiniteNumber(options.maxOfficialDistM)
    : MAX_OFFICIAL_DIST_M;
  const maxPreliminaryDistM = Number.isFinite(toFiniteNumber(options.maxPreliminaryDistM))
    ? toFiniteNumber(options.maxPreliminaryDistM)
    : MAX_PRELIMINARY_DIST_M;

  const list = Array.isArray(sightings) ? sightings : [];
  const active = list.filter((s) => s && s.validation_status !== 'descartada');
  const officialPool = active.filter((s) => s.validation_status === 'validada');
  const pendingCitizenPool = active.filter(
    (s) => s.observer_role === 'citizen' && s.validation_status === 'pendent'
  );

  // 1. Triangulació OFICIAL: estrictament amb visuals validades (>= 2), mai contaminada per avisos pendents
  if (officialPool.length >= 2) {
    const sol = triangulatePoolWithOutliers(officialPool, { maxDistM: maxOfficialDistM });
    if (!sol || !sol.converged || sol.anyBehind || !Number.isFinite(sol.maxDistM) || sol.maxDistM > maxOfficialDistM) {
      return {
        mode: 'official_divergent',
        isPreliminary: false,
        converged: false,
        officialCount: officialPool.length,
        pendingCitizenCount: pendingCitizenPool.length,
        reason: classifyFailureReason(sol, maxOfficialDistM),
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
    const sol = triangulatePoolWithOutliers(preliminaryPool, { maxDistM: maxPreliminaryDistM });
    if (!sol || !sol.converged || sol.anyBehind || !Number.isFinite(sol.maxDistM) || sol.maxDistM > maxPreliminaryDistM) {
      return {
        mode: 'preliminary_divergent',
        isPreliminary: true,
        converged: false,
        officialCount: officialPool.length,
        pendingCitizenCount: pendingCitizenPool.length,
        reason: classifyFailureReason(sol, maxPreliminaryDistM),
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

/* ============================================================================
 * VISUALITZACIÓ D'EL·LIPSE I FORMAT ETRS89 UTM 31T
 * ========================================================================== */

export function buildErrorEllipsePolygon(utmX, utmY, ellipse, segments = 48) {
  const x = toFiniteNumber(utmX);
  const y = toFiniteNumber(utmY);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !ellipse || typeof ellipse !== 'object') {
    return [];
  }

  const semiMajorM = toFiniteNumber(ellipse.semiMajorM);
  const semiMinorM = toFiniteNumber(ellipse.semiMinorM);
  const angleDeg = toFiniteNumber(ellipse.angleDeg);
  const segCount = Math.floor(toFiniteNumber(segments));

  if (
    !Number.isFinite(semiMajorM) ||
    semiMajorM <= 0 ||
    !Number.isFinite(semiMinorM) ||
    semiMinorM <= 0 ||
    !Number.isFinite(angleDeg) ||
    !Number.isFinite(segCount) ||
    segCount < 3
  ) {
    return [];
  }

  const rotRad = (90 - angleDeg) * DEG2RAD;
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);
  const coords = [];

  for (let i = 0; i < segCount; i++) {
    const t = (2 * Math.PI * i) / segCount;
    const lx = semiMajorM * Math.cos(t);
    const ly = semiMinorM * Math.sin(t);
    const ex = x + lx * cosR - ly * sinR;
    const ey = y + lx * sinR + ly * cosR;
    const { lat, lon } = utm31TToLatLon(ex, ey);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      coords.push([lat, lon]);
    }
  }
  return coords;
}

export function formatUtm31T(utmX, utmY) {
  const x = toFiniteNumber(utmX);
  const y = toFiniteNumber(utmY);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return '—';
  }
  return `31T ${Math.round(x)} E · ${Math.round(y)} N`;
}

/* ============================================================================
 * INTEL·LIGÈNCIA OPERATIVA: SUGGERIDOR DE TORRES I AGRUPACIÓ D'AVISOS
 * ========================================================================== */

/**
 * Suggereix les millors torres fixes del catàleg per demanar confirmació creuada per ràdio.
 * Descarta torres ja actives a l'incident, massa properes a un observador existent (< 150 m)
 * o massa properes al punt objectiu (< 150 m) per evitar rumbs indefinits.
 */
export function suggestConfirmationTowers(incident, towersCatalog = [], incidentSightings = [], limit = 2) {
  if (!incident || !Array.isArray(towersCatalog) || !towersCatalog.length) {
    return { isEstimated: false, towers: [] };
  }

  const activeSightings = (Array.isArray(incidentSightings) ? incidentSightings : []).filter(
    (s) => s && s.validation_status !== 'descartada' && isValidRay(s)
  );
  const tri = incident.triangulation || {};

  let targetX = null;
  let targetY = null;
  let isEstimated = false;

  const calcX = toFiniteNumber(incident.calc_utm_x);
  const calcY = toFiniteNumber(incident.calc_utm_y);

  if (tri.converged && Number.isFinite(calcX) && Number.isFinite(calcY)) {
    targetX = calcX;
    targetY = calcY;
  } else if (activeSightings.length === 1) {
    const single = activeSightings[0];
    const proj = projectUtmPoint(single.origin_utm_x, single.origin_utm_y, single.azimuth_grid_deg, 6000);
    if (!Number.isFinite(proj.utmX) || !Number.isFinite(proj.utmY)) {
      return { isEstimated: false, towers: [] };
    }
    targetX = proj.utmX;
    targetY = proj.utmY;
    isEstimated = true;
  } else {
    return { isEstimated: false, towers: [] };
  }

  const usedCodes = new Set(activeSightings.map((s) => String(s.observer_callsign || '').toUpperCase()));
  const existingVectors = activeSightings.map((s) => {
    const rad = normalizeDeg(toFiniteNumber(s.azimuth_grid_deg)) * DEG2RAD;
    return { ux: Math.sin(rad), uy: Math.cos(rad) };
  });

  const candidates = [];
  for (const t of towersCatalog) {
    if (!t) continue;
    const tx = toFiniteNumber(t.utm_x);
    const ty = toFiniteNumber(t.utm_y);
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) continue;
    if (usedCodes.has(String(t.code || '').toUpperCase())) continue;

    const tooCloseToExisting = activeSightings.some(
      (s) => Math.hypot(toFiniteNumber(s.origin_utm_x) - tx, toFiniteNumber(s.origin_utm_y) - ty) < 150
    );
    if (tooCloseToExisting) continue;

    const { distanceM, bearingDeg, bearingValid } = utmDistanceAndBearing(tx, ty, targetX, targetY);
    // Descarta torres sobre el mateix punt objectiu (< 150 m) per evitar score=0 i rumb indefinit
    if (!bearingValid || !Number.isFinite(distanceM) || distanceM < 150 || !Number.isFinite(bearingDeg)) {
      continue;
    }

    const tRad = bearingDeg * DEG2RAD;
    const tux = Math.sin(tRad);
    const tuy = Math.cos(tRad);

    let bestCutAngleDeg = 90;
    if (existingVectors.length > 0) {
      bestCutAngleDeg = Math.max(
        ...existingVectors.map((v) => {
          const dot = clamp(Math.abs(tux * v.ux + tuy * v.uy), 0, 1);
          return Math.acos(dot) * RAD2DEG;
        })
      );
    }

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
 * - Cas A (incident triangulat): tolerància adaptativa basada en el con angular + incertesa del focus
 *   i desempat pel z-score normalitzat (perpDistM / expectedSigmaM).
 * - Cas B (incident amb 1 sola visual activa): intersecció frontal de 2 raigs amb allSightings.
 */
export function suggestIncidentMatchForSighting(
  sighting,
  incidents = [],
  maxPerpDistM = 1500,
  allSightings = [],
  maxAgeHours = 6
) {
  if (!isValidRay(sighting) || !Array.isArray(incidents) || !incidents.length) {
    return null;
  }

  const ox = toFiniteNumber(sighting.origin_utm_x);
  const oy = toFiniteNumber(sighting.origin_utm_y);
  const az = normalizeDeg(toFiniteNumber(sighting.azimuth_grid_deg));
  const rad = az * DEG2RAD;
  const ux = Math.sin(rad);
  const uy = Math.cos(rad);
  const nx = Math.cos(rad);
  const ny = -Math.sin(rad);

  const profile = ROLE_PROFILE[sighting.observer_role] || ROLE_PROFILE.pvi;
  const sigmaDeg = sanitizeSigmaDeg(sighting.angular_sigma_deg, profile.angularSigmaDeg);
  const sigmaRad = sigmaDeg * DEG2RAD;
  const gpsAcc = sanitizeGpsAcc(sighting.gps_accuracy_m, profile.defaultGpsAcc);
  const basePerpLimit = Number.isFinite(toFiniteNumber(maxPerpDistM)) && toFiniteNumber(maxPerpDistM) > 0
    ? toFiniteNumber(maxPerpDistM)
    : 1500;

  const hasSightingTs = sighting.captured_at !== null && sighting.captured_at !== undefined && sighting.captured_at !== '';
  const sightingTs = hasSightingTs ? new Date(sighting.captured_at).getTime() : NaN;
  const maxAgeMs = Number.isFinite(toFiniteNumber(maxAgeHours)) && toFiniteNumber(maxAgeHours) > 0
    ? toFiniteNumber(maxAgeHours) * 3600000
    : null;

  const sightingsList = Array.isArray(allSightings) ? allSightings : [];

  let bestMatch = null;

  for (const inc of incidents) {
    if (!inc || inc.status === 'tancat' || inc.status === 'falsa_alarma') continue;

    // Filtre temporal (s'omet si falta alguna data o no és vàlida)
    if (maxAgeMs !== null && Number.isFinite(sightingTs)) {
      const incRawTs = inc.updated_at || inc.created_at;
      const incTs = incRawTs ? new Date(incRawTs).getTime() : NaN;
      if (Number.isFinite(incTs) && Math.abs(sightingTs - incTs) > maxAgeMs) {
        continue;
      }
    }

    const calcX = toFiniteNumber(inc.calc_utm_x);
    const calcY = toFiniteNumber(inc.calc_utm_y);

    // CAS A: Incident ja triangulat
    if (Number.isFinite(calcX) && Number.isFinite(calcY)) {
      const dx = calcX - ox;
      const dy = calcY - oy;
      const tFront = ux * dx + uy * dy;
      if (!Number.isFinite(tFront) || tFront <= 0) continue;

      const distM = Math.hypot(dx, dy);
      if (!Number.isFinite(distM) || distM > MAX_OFFICIAL_DIST_M) continue;

      const perpDistM = Math.abs(nx * dx + ny * dy);
      const angularDiffDeg =
        distM >= 1.0
          ? Math.abs(wrapSignedDeg(normalizeDeg(Math.atan2(dx, dy) * RAD2DEG) - az))
          : 0;

      const rawIncRadius = toFiniteNumber(inc.uncertainty_radius_m);
      const incRadiusM = Number.isFinite(rawIncRadius) && rawIncRadius > 0 ? rawIncRadius : 250;

      const expectedSigmaM = Math.hypot(distM * Math.tan(sigmaRad), gpsAcc, incRadiusM);
      if (!Number.isFinite(expectedSigmaM) || expectedSigmaM <= 0) continue;

      const adaptivePerpLimit = Math.max(basePerpLimit, 2.5 * expectedSigmaM);
      const maxAngularDiffDeg = Math.max(12.0, 3.0 * sigmaDeg);

      const isMatched =
        (perpDistM <= adaptivePerpLimit && angularDiffDeg <= maxAngularDiffDeg) ||
        (perpDistM <= incRadiusM + gpsAcc);

      if (isMatched) {
        const zScore = perpDistM / expectedSigmaM;
        if (!bestMatch || zScore < bestMatch.zScore) {
          bestMatch = {
            incidentId: inc.id,
            incidentCode: inc.code,
            incidentTitle: inc.title,
            perpDistM: Math.round(perpDistM),
            angularDiffDeg: Number(angularDiffDeg.toFixed(1)),
            distanceKm: Number((distM / 1000).toFixed(1)),
            zScore: Number(zScore.toFixed(3)),
            matchType: 'triangulated'
          };
        }
      }
      continue;
    }

    // CAS B: Incident amb 1 sola visual activa (calc_utm_x == null)
    if (sightingsList.length > 0) {
      const incActive = sightingsList.filter(
        (s) =>
          s &&
          s.incident_id === inc.id &&
          s.validation_status !== 'descartada' &&
          s.id !== sighting.id
      );
      if (incActive.length !== 1 || !isValidRay(incActive[0])) continue;

      const single = incActive[0];
      const sx = toFiniteNumber(single.origin_utm_x);
      const sy = toFiniteNumber(single.origin_utm_y);
      const baselineM = Math.hypot(sx - ox, sy - oy);
      if (!Number.isFinite(baselineM) || baselineM < 100) continue;

      const sol = solveWeightedLeastSquaresCore([single, sighting]);
      if (
        !sol ||
        !sol.converged ||
        sol.anyBehind ||
        !Number.isFinite(sol.maxCutAngleDeg) ||
        sol.maxCutAngleDeg < 10.0 ||
        !Number.isFinite(sol.maxDistM) ||
        sol.maxDistM > 35000
      ) {
        continue;
      }

      const distFromSightingM = Math.hypot(sol.utmX - ox, sol.utmY - oy);
      // Z-score sintètic moderat per prioritzar incidents ja triangulats ben alineats (z < 1)
      const zScore = 1.0 + (sol.maxDistM / 35000) * 0.5 + (sol.maxCutAngleDeg < 20 ? 0.5 : 0);

      if (!bestMatch || zScore < bestMatch.zScore) {
        bestMatch = {
          incidentId: inc.id,
          incidentCode: inc.code,
          incidentTitle: inc.title,
          perpDistM: 0,
          angularDiffDeg: 0,
          distanceKm: Number((distFromSightingM / 1000).toFixed(1)),
          zScore: Number(zScore.toFixed(3)),
          cutAngleDeg: Number(sol.maxCutAngleDeg.toFixed(1)),
          matchType: 'single_ray_intersection'
        };
      }
    }
  }

  return bestMatch;
}
