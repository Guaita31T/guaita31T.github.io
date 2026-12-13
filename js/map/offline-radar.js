/**
 * @fileoverview Vista cartogràfica esquemàtica vectorial (SVG) 100% operativa sense connexió
 * ni tessel·les de mapa: quadrícula UTM retallada (clipPath), torres de referència properes,
 * anells de distància (2/5/10 km), cons d'error angular (±σ), barra d'escala i punt triangulat.
 * Blindada amb validació Number.isFinite en totes les coordenades i primitives SVG.
 * @project Guaita31T
 * @module map/offline-radar
 * @version 3.2.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { projectUtmPoint, formatUtm31T, ROLE_PROFILE } from '../core/geo-math.js';
import { getActiveTowers } from '../core/state.js';

function isFinitePoint(p) {
  return Boolean(p && Number.isFinite(p.x) && Number.isFinite(p.y));
}

export function renderOfflineRadar(container, incident, sightings) {
  if (!container) return;
  const W = 760;
  const H = 560;
  const PAD_L = 58;
  const PAD_R = 24;
  const PAD_T = 36;
  const PAD_B = 42;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;

  const activeSightings = (sightings || []).filter(
    (s) =>
      s &&
      s.validation_status !== 'descartada' &&
      Number.isFinite(s.origin_utm_x) &&
      Number.isFinite(s.origin_utm_y) &&
      Number.isFinite(s.azimuth_grid_deg)
  );
  const points = activeSightings.map((s) => ({ x: s.origin_utm_x, y: s.origin_utm_y }));
  const tri = incident?.triangulation;
  const hasValidTri = Boolean(tri?.converged && Number.isFinite(tri.utmX) && Number.isFinite(tri.utmY));
  if (hasValidTri) points.push({ x: tri.utmX, y: tri.utmY });

  if (points.length === 0) {
    container.innerHTML = `<div style="display:grid;place-items:center;height:100%;color:var(--text-muted);font-weight:700;padding:24px;text-align:center;">
      Sense visuals actives vàlides a l'incident per renderitzar al Radar Vectorial Offline.
    </div>`;
    return;
  }

  // Si només hi ha 1 visual, incloem un punt projectat a 8 km per donar context direccional
  const framePts = [...points];
  if (activeSightings.length === 1 && !hasValidTri) {
    const s0 = activeSightings[0];
    const proj = projectUtmPoint(s0.origin_utm_x, s0.origin_utm_y, s0.azimuth_grid_deg, 8000);
    if (Number.isFinite(proj.utmX) && Number.isFinite(proj.utmY)) {
      framePts.push({ x: proj.utmX, y: proj.utmY });
    }
  }

  let minX = Math.min(...framePts.map((p) => p.x)) - 4500;
  let maxX = Math.max(...framePts.map((p) => p.x)) + 4500;
  let minY = Math.min(...framePts.map((p) => p.y)) - 4500;
  let maxY = Math.max(...framePts.map((p) => p.y)) + 4500;
  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minY) || !Number.isFinite(maxY)) {
    return;
  }

  const aspect = plotW / plotH;
  let spanX = Math.max(maxX - minX, 12000);
  let spanY = Math.max(maxY - minY, 12000 / aspect);
  if (spanX / spanY > aspect) {
    spanY = spanX / aspect;
  } else {
    spanX = spanY * aspect;
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  minX = cx - spanX / 2;
  maxX = cx + spanX / 2;
  minY = cy - spanY / 2;
  maxY = cy + spanY / 2;

  if (!Number.isFinite(spanX) || spanX <= 0 || !Number.isFinite(spanY) || spanY <= 0) {
    return;
  }

  const toSvg = (utmX, utmY) => {
    if (!Number.isFinite(utmX) || !Number.isFinite(utmY)) return { x: NaN, y: NaN };
    return {
      x: PAD_L + ((utmX - minX) / spanX) * plotW,
      y: PAD_T + plotH - ((utmY - minY) / spanY) * plotH
    };
  };

  const pxPerMeter = plotW / spanX;
  const gridParts = [];
  const clippedParts = [];
  const labelParts = [];

  // 1. Quadrícula UTM ETRS89 31T
  const stepM = spanX > 42000 ? 10000 : spanX > 18000 ? 5000 : 2000;
  for (let gx = Math.ceil(minX / stepM) * stepM; gx <= maxX; gx += stepM) {
    const p = toSvg(gx, minY);
    if (!isFinitePoint(p)) continue;
    gridParts.push(
      `<line x1="${p.x.toFixed(1)}" y1="${PAD_T}" x2="${p.x.toFixed(1)}" y2="${PAD_T + plotH}" stroke="#1E293B" stroke-dasharray="4 4" stroke-width="1"/>`
    );
    labelParts.push(
      `<text x="${p.x.toFixed(1)}" y="${PAD_T + plotH + 16}" text-anchor="middle" fill="#94A3B8" font-size="10" font-family="ui-monospace,monospace">${Math.round(gx / 1000)}k E</text>`
    );
  }
  for (let gy = Math.ceil(minY / stepM) * stepM; gy <= maxY; gy += stepM) {
    const p = toSvg(minX, gy);
    if (!isFinitePoint(p)) continue;
    gridParts.push(
      `<line x1="${PAD_L}" y1="${p.y.toFixed(1)}" x2="${PAD_L + plotW}" y2="${p.y.toFixed(1)}" stroke="#1E293B" stroke-dasharray="4 4" stroke-width="1"/>`
    );
    labelParts.push(
      `<text x="${PAD_L - 6}" y="${(p.y + 3).toFixed(1)}" text-anchor="end" fill="#94A3B8" font-size="10" font-family="ui-monospace,monospace">${Math.round(gy / 1000)}k N</text>`
    );
  }

  // 2. Anells de distància concèntrics (2 km, 5 km, 10 km) centrats al focus o a l'observador únic
  const ringCenterUtm = hasValidTri
    ? { x: tri.utmX, y: tri.utmY }
    : activeSightings.length > 0
      ? { x: activeSightings[0].origin_utm_x, y: activeSightings[0].origin_utm_y }
      : null;
  const rc = ringCenterUtm ? toSvg(ringCenterUtm.x, ringCenterUtm.y) : null;
  if (isFinitePoint(rc)) {
    for (const distKm of [2, 5, 10]) {
      const rPx = distKm * 1000 * pxPerMeter;
      if (!Number.isFinite(rPx) || rPx < 14 || rPx > Math.max(plotW, plotH) * 1.1) continue;
      clippedParts.push(
        `<circle cx="${rc.x.toFixed(1)}" cy="${rc.y.toFixed(1)}" r="${rPx.toFixed(1)}" fill="none" stroke="#334155" stroke-width="1" stroke-dasharray="3 5"/>`
      );
      clippedParts.push(
        `<text x="${(rc.x + 4).toFixed(1)}" y="${(rc.y - rPx + 11).toFixed(1)}" fill="#64748B" font-size="9.5" font-weight="700">${distKm} km</text>`
      );
    }
  }

  // 3. Torres de guaita de referència dins l'enquadrament
  for (const t of getActiveTowers()) {
    if (!t || !Number.isFinite(t.utm_x) || !Number.isFinite(t.utm_y)) continue;
    if (t.utm_x < minX || t.utm_x > maxX || t.utm_y < minY || t.utm_y > maxY) continue;
    const pt = toSvg(t.utm_x, t.utm_y);
    if (!isFinitePoint(pt)) continue;
    clippedParts.push(
      `<polygon points="${pt.x.toFixed(1)},${(pt.y - 6).toFixed(1)} ${(pt.x - 5).toFixed(1)},${(pt.y + 4).toFixed(1)} ${(pt.x + 5).toFixed(1)},${(pt.y + 4).toFixed(1)}" fill="#38BDF8" fill-opacity="0.28" stroke="#38BDF8" stroke-width="1.3"/>`
    );
    clippedParts.push(
      `<text x="${(pt.x + 7).toFixed(1)}" y="${(pt.y + 3).toFixed(1)}" fill="#7DD3FC" font-size="9.5" font-weight="700">${t.code}</text>`
    );
  }

  // 4. Cons d'error angular (±σ) i raigs d'azimut (retallats dins del marc SVG)
  const raySpanM = Math.hypot(spanX, spanY) * 1.25;
  for (const s of activeSightings) {
    const profile = ROLE_PROFILE[s.observer_role] || ROLE_PROFILE.pvi;
    const rawSigma = Number(s.angular_sigma_deg ?? profile.angularSigmaDeg);
    const sigma = Number.isFinite(rawSigma) && rawSigma > 0 ? Math.min(30, rawSigma) : profile.angularSigmaDeg;

    const o = toSvg(s.origin_utm_x, s.origin_utm_y);
    const pCenter = projectUtmPoint(s.origin_utm_x, s.origin_utm_y, s.azimuth_grid_deg, raySpanM);
    const pLeft = projectUtmPoint(s.origin_utm_x, s.origin_utm_y, s.azimuth_grid_deg - sigma, raySpanM);
    const pRight = projectUtmPoint(s.origin_utm_x, s.origin_utm_y, s.azimuth_grid_deg + sigma, raySpanM);

    const eCenter = toSvg(pCenter.utmX, pCenter.utmY);
    const eLeft = toSvg(pLeft.utmX, pLeft.utmY);
    const eRight = toSvg(pRight.utmX, pRight.utmY);
    if (!isFinitePoint(o)) continue;

    const isPending = s.validation_status === 'pendent';
    const color = s.is_outlier ? '#EF4444' : isPending ? '#F59E0B' : '#22C55E';
    const dash = s.is_outlier || isPending ? '6 5' : 'none';

    if (isFinitePoint(eLeft) && isFinitePoint(eRight)) {
      clippedParts.push(
        `<polygon points="${o.x.toFixed(1)},${o.y.toFixed(1)} ${eLeft.x.toFixed(1)},${eLeft.y.toFixed(1)} ${eRight.x.toFixed(1)},${eRight.y.toFixed(1)}" fill="${color}" fill-opacity="${isPending ? 0.08 : 0.13}"/>`
      );
    }
    if (isFinitePoint(eCenter)) {
      clippedParts.push(
        `<line x1="${o.x.toFixed(1)}" y1="${o.y.toFixed(1)}" x2="${eCenter.x.toFixed(1)}" y2="${eCenter.y.toFixed(1)}" stroke="${color}" stroke-width="2.2" stroke-dasharray="${dash}" opacity="${isPending ? 0.72 : 0.96}"/>`
      );
    }
    clippedParts.push(
      `<circle cx="${o.x.toFixed(1)}" cy="${o.y.toFixed(1)}" r="5" fill="${color}" stroke="#FFFFFF" stroke-width="1.6"/>`
    );
    clippedParts.push(
      `<text x="${(o.x + 8).toFixed(1)}" y="${(o.y - 6).toFixed(1)}" fill="#F8FAFC" font-size="11" font-weight="800">${s.observer_callsign} (${s.azimuth_grid_deg.toFixed(0)}°)</text>`
    );
  }

  // 5. Punt triangulat i zona d'incertesa al 95%
  if (hasValidTri) {
    const tp = toSvg(tri.utmX, tri.utmY);
    if (isFinitePoint(tp)) {
      const uncM = Number.isFinite(tri.uncertaintyRadiusM) && tri.uncertaintyRadiusM > 0 ? tri.uncertaintyRadiusM : 0;
      const rPx = Math.max(9, uncM * pxPerMeter);
      const c = tri.isPreliminary ? '#F59E0B' : '#EF4444';
      if (Number.isFinite(rPx)) {
        clippedParts.push(
          `<circle cx="${tp.x.toFixed(1)}" cy="${tp.y.toFixed(1)}" r="${rPx.toFixed(1)}" fill="${c}" fill-opacity="0.22" stroke="${c}" stroke-width="2" stroke-dasharray="${tri.isPreliminary ? '6 4' : 'none'}"/>`
        );
      }
      clippedParts.push(
        `<circle cx="${tp.x.toFixed(1)}" cy="${tp.y.toFixed(1)}" r="6" fill="${c}" stroke="#FFFFFF" stroke-width="2"/>`
      );
      clippedParts.push(
        `<text x="${(tp.x + 10).toFixed(1)}" y="${(tp.y + 4).toFixed(1)}" fill="#FFFFFF" font-size="11.5" font-weight="800">${tri.isPreliminary ? 'PRELIMINAR' : 'FOCUS'} · ${formatUtm31T(tri.utmX, tri.utmY)}</text>`
      );
    }
  }

  // 6. Barra d'escala gràfica
  const scaleKm = spanX > 36000 ? 10 : spanX > 16000 ? 5 : 2;
  const scalePx = scaleKm * 1000 * pxPerMeter;
  const sbX = PAD_L + plotW - scalePx - 14;
  const sbY = PAD_T + plotH - 14;
  const scaleBarHtml =
    Number.isFinite(scalePx) && Number.isFinite(sbX)
      ? `<line x1="${sbX.toFixed(1)}" y1="${sbY}" x2="${(sbX + scalePx).toFixed(1)}" y2="${sbY}" stroke="#E2E8F0" stroke-width="2.5"/>
         <line x1="${sbX.toFixed(1)}" y1="${sbY - 4}" x2="${sbX.toFixed(1)}" y2="${sbY + 4}" stroke="#E2E8F0" stroke-width="2"/>
         <line x1="${(sbX + scalePx).toFixed(1)}" y1="${sbY - 4}" x2="${(sbX + scalePx).toFixed(1)}" y2="${sbY + 4}" stroke="#E2E8F0" stroke-width="2"/>
         <text x="${(sbX + scalePx / 2).toFixed(1)}" y="${sbY - 6}" text-anchor="middle" fill="#E2E8F0" font-size="10" font-weight="700">${scaleKm} km</text>`
      : '';

  const uncNote = hasValidTri && Number.isFinite(tri.uncertaintyRadiusM) ? `±${tri.uncertaintyRadiusM} m` : '—';
  const statusNote = hasValidTri
    ? `${tri.isPreliminary ? 'TRIANGULACIÓ PRELIMINAR' : 'TRIANGULACIÓ OFICIAL'} · ${uncNote}`
    : 'Visual única — afegeix una 2a visual per obtenir intersecció';

  container.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:100%;background:#0B1220;display:block;">
      <defs>
        <clipPath id="radar-plot-clip">
          <rect x="${PAD_L}" y="${PAD_T}" width="${plotW}" height="${plotH}" />
        </clipPath>
      </defs>

      <rect x="${PAD_L}" y="${PAD_T}" width="${plotW}" height="${plotH}" fill="#0F172A" stroke="#475569" stroke-width="1.2"/>
      ${gridParts.join('')}
      <g clip-path="url(#radar-plot-clip)">
        ${clippedParts.join('')}
      </g>
      ${labelParts.join('')}

      <text x="${PAD_L}" y="22" fill="#E2E8F0" font-size="11.5" font-weight="800">RADAR VECTORIAL OFFLINE · ETRS89 UTM 31T</text>
      <text x="${PAD_L + plotW}" y="22" text-anchor="end" fill="#94A3B8" font-size="10.5" font-weight="700">${statusNote}</text>

      <text x="${PAD_L + plotW - 14}" y="${PAD_T + 22}" text-anchor="end" fill="#EF4444" font-size="14" font-weight="900">N ↑</text>

      ${scaleBarHtml}
    </svg>`;
}
