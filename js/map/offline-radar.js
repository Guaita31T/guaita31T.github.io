/**
 * @fileoverview Vista cartogràfica esquemàtica vectorial (SVG) 100% operativa sense connexió
 * ni tessel·les de mapa: quadrícula UTM retallada (clipPath), torres de referència properes,
 * anells de distància (2/5/10 km), cons d'error angular (±σ), barra d'escala, punt triangulat
 * i motor anti-solapament d'etiquetes (FOCUS, observadors i torres) amb fons llegible.
 * @project Guaita31T
 * @module map/offline-radar
 * @version 3.3.1
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
 */

import { projectUtmPoint, formatUtm31T, ROLE_PROFILE } from '../core/geo-math.js';
import { getActiveTowers } from '../core/state.js';

function isFinitePoint(p) {
  return Boolean(p && Number.isFinite(p.x) && Number.isFinite(p.y));
}

function escapeSvgText(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function boxesOverlapArea(a, b, pad = 2) {
  const ox = Math.min(a.x2 + pad, b.x2 + pad) - Math.max(a.x1 - pad, b.x1 - pad);
  const oy = Math.min(a.y2 + pad, b.y2 + pad) - Math.max(a.y1 - pad, b.y1 - pad);
  if (ox <= 0 || oy <= 0) return 0;
  return ox * oy;
}

function clampBoxToBounds(x1, y1, w, h, bounds) {
  const cx1 = Math.max(bounds.x1 + 4, Math.min(bounds.x2 - w - 4, x1));
  const cy1 = Math.max(bounds.y1 + 4, Math.min(bounds.y2 - h - 4, y1));
  return { x1: cx1, y1: cy1, x2: cx1 + w, y2: cy1 + h, w, h };
}

/**
 * Motor determinista de col·locació d'etiquetes sense solapament sobre un marc SVG 2D.
 * Avalua múltiples posicions candidates al voltant de cada punt (prioritzant el costat
 * oposat al focus) i penalitza qualsevol intersecció amb altres etiquetes o marcadors.
 */
export function computeRadarLabelLayout(items, bounds, reservedBoxes = []) {
  const placed = [...reservedBoxes];
  const anchorObstacles = items.map((it) => ({
    id: it.id,
    x1: it.ax - (it.markerRadius || 6) - 2,
    y1: it.ay - (it.markerRadius || 6) - 2,
    x2: it.ax + (it.markerRadius || 6) + 2,
    y2: it.ay + (it.markerRadius || 6) + 2
  }));

  const results = [];

  for (const item of items) {
    const fontSize = item.fontSize || 11;
    const padX = item.padX ?? 6;
    const padY = item.padY ?? 3;
    const charW = fontSize * 0.62;
    const w = Math.ceil(String(item.text || '').length * charW + padX * 2);
    const h = Math.ceil(fontSize + padY * 2);

    const candidates = [];

    if (item.kind === 'focus') {
      const r1 = Math.max((item.avoidRadius || 10) + 10, 22);
      const r2 = r1 + 22;
      const rings = [r1, r2];
      for (const r of rings) {
        candidates.push(
          { x1: item.ax - w / 2, y1: item.ay - r - h, pref: 0 },          // A dalt centrat
          { x1: item.ax - w / 2, y1: item.ay + r, pref: 1 },              // A baix centrat
          { x1: item.ax - r - w, y1: item.ay - h / 2, pref: 2 },          // Esquerra
          { x1: item.ax + r, y1: item.ay - h / 2, pref: 3 },              // Dreta
          { x1: item.ax - r * 0.72 - w, y1: item.ay - r * 0.72 - h, pref: 4 }, // Dalt-esquerra
          { x1: item.ax + r * 0.72, y1: item.ay - r * 0.72 - h, pref: 5 },     // Dalt-dreta
          { x1: item.ax - r * 0.72 - w, y1: item.ay + r * 0.72, pref: 6 },     // Baix-esquerra
          { x1: item.ax + r * 0.72, y1: item.ay + r * 0.72, pref: 7 }          // Baix-dreta
        );
      }
    } else {
      // Direcció preferida cap enfora del punt de referència (el focus) per allunyar etiquetes del centre
      let dirX = 1;
      let dirY = -0.5;
      if (item.awayFrom && isFinitePoint(item.awayFrom)) {
        const vx = item.ax - item.awayFrom.x;
        const vy = item.ay - item.awayFrom.y;
        const vn = Math.hypot(vx, vy);
        if (vn > 2) {
          dirX = vx / vn;
          dirY = vy / vn;
        }
      }

      const rawOffsets = [
        { dx: 10, dy: -h - 4, ux: 0.7, uy: -0.7 },     // NE
        { dx: 11, dy: -h / 2, ux: 1, uy: 0 },          // E
        { dx: 10, dy: 6, ux: 0.7, uy: 0.7 },           // SE
        { dx: -w / 2, dy: -h - 10, ux: 0, uy: -1 },    // N
        { dx: -w / 2, dy: 10, ux: 0, uy: 1 },          // S
        { dx: -w - 10, dy: -h - 4, ux: -0.7, uy: -0.7 }, // NW
        { dx: -w - 11, dy: -h / 2, ux: -1, uy: 0 },    // W
        { dx: -w - 10, dy: 6, ux: -0.7, uy: 0.7 }      // SW
      ];

      // Segona corona més allunyada si la primera està molt congestionada
      const rings = [1, 2.1];
      for (let rIdx = 0; rIdx < rings.length; rIdx++) {
        const mult = rings[rIdx];
        for (const o of rawOffsets) {
          const align = o.ux * dirX + o.uy * dirY; // [-1, 1], més alt = més allunyat del focus
          const sx = o.dx < -w * 0.75 ? -w - 10 * mult : o.dx > 0 ? 10 * mult : o.dx;
          const sy = o.dy < -h * 0.75 ? -h - 8 * mult : o.dy > 0 ? 8 * mult : o.dy;
          candidates.push({
            x1: item.ax + sx,
            y1: item.ay + sy,
            pref: rIdx * 10 + (1 - align) * 2
          });
        }
      }
    }

    let bestBox = null;
    let bestCost = Infinity;

    for (const c of candidates) {
      const box = clampBoxToBounds(c.x1, c.y1, w, h, bounds);
      let cost = c.pref;

      // Penalització forta per solapament amb etiquetes ja col·locades o elements reservats
      for (const pb of placed) {
        const area = boxesOverlapArea(box, pb, 3);
        if (area > 0) cost += 2000 + area * 4;
      }

      // Penalització per tapar qualsevol punt/marcador (focus, observadors o torres)
      for (const ao of anchorObstacles) {
        const area = boxesOverlapArea(box, ao, 2);
        if (area > 0) cost += 1200 + area * 3;
      }

      // Penalització lleu si el clamp l'ha desplaçat massa lluny de la posició desitjada
      const clampShift = Math.hypot(box.x1 - c.x1, box.y1 - c.y1);
      if (clampShift > 1) cost += clampShift * 2;

      if (cost < bestCost) {
        bestCost = cost;
        bestBox = box;
      }
    }

    placed.push(bestBox);

    const cx = bestBox.x1 + bestBox.w / 2;
    const cy = bestBox.y1 + bestBox.h / 2;
    const distFromAnchor = Math.hypot(cx - item.ax, cy - item.ay);
    const needsLeader = item.kind === 'focus' || distFromAnchor > (item.w || w) * 0.55 + 16;

    results.push({
      ...item,
      box: bestBox,
      textX: bestBox.x1 + padX,
      textY: bestBox.y1 + padY + fontSize * 0.82,
      needsLeader
    });
  }

  return results;
}

export function renderOfflineRadar(container, incident, sightings) {
  if (!container) return;
  const W = 760;
  const H = 560;
  const PAD_L = 56;
  const PAD_R = 20;
  const PAD_T = 48; // Espai lliure sota la barra flotant .map-toolbar
  const PAD_B = 38;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;
  const plotBounds = { x1: PAD_L, y1: PAD_T, x2: PAD_L + plotW, y2: PAD_T + plotH };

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
  const labelItemsToPlace = [];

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

  // 2. Anells de distància concèntrics (2 km, 5 km, 10 km)
  const focusSvg = hasValidTri ? toSvg(tri.utmX, tri.utmY) : null;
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

  // 3. Torres de guaita de referència dins l'enquadrament (geometria ara, etiquetes al final amb menor prioritat)
  const towerLabelQueue = [];
  for (const t of getActiveTowers()) {
    if (!t || !Number.isFinite(t.utm_x) || !Number.isFinite(t.utm_y)) continue;
    if (t.utm_x < minX || t.utm_x > maxX || t.utm_y < minY || t.utm_y > maxY) continue;
    const pt = toSvg(t.utm_x, t.utm_y);
    if (!isFinitePoint(pt)) continue;
    clippedParts.push(
      `<polygon points="${pt.x.toFixed(1)},${(pt.y - 6).toFixed(1)} ${(pt.x - 5).toFixed(1)},${(pt.y + 4).toFixed(1)} ${(pt.x + 5).toFixed(1)},${(pt.y + 4).toFixed(1)}" fill="#38BDF8" fill-opacity="0.28" stroke="#38BDF8" stroke-width="1.3"/>`
    );
    towerLabelQueue.push({
      id: `tower-${t.code}`,
      kind: 'tower',
      ax: pt.x,
      ay: pt.y,
      markerRadius: 6,
      awayFrom: focusSvg,
      text: t.code,
      fontSize: 9.5,
      padX: 4,
      padY: 2,
      textColor: '#7DD3FC',
      borderColor: '#0EA5E9',
      bgOpacity: 0.72
    });
  }

  // 4. Cons d'error angular (±σ) i raigs d'azimut
  const raySpanM = Math.hypot(spanX, spanY) * 1.25;
  const observerLabelQueue = [];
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

    observerLabelQueue.push({
      id: `obs-${s.id || s.observer_callsign}`,
      kind: 'observer',
      ax: o.x,
      ay: o.y,
      markerRadius: 7,
      awayFrom: focusSvg,
      text: `${s.observer_callsign} (${s.azimuth_grid_deg.toFixed(0)}°)`,
      fontSize: 10.5,
      padX: 5,
      padY: 2.5,
      textColor: '#F8FAFC',
      borderColor: color,
      bgOpacity: 0.84
    });
  }

  // 5. Punt triangulat i zona d'incertesa al 95%
  let focusRadiusPx = 0;
  if (hasValidTri && isFinitePoint(focusSvg)) {
    const uncM = Number.isFinite(tri.uncertaintyRadiusM) && tri.uncertaintyRadiusM > 0 ? tri.uncertaintyRadiusM : 0;
    const rPx = Math.max(9, uncM * pxPerMeter);
    focusRadiusPx = Number.isFinite(rPx) ? Math.min(rPx, 90) : 12;
    const c = tri.isPreliminary ? '#F59E0B' : '#EF4444';
    if (Number.isFinite(rPx)) {
      clippedParts.push(
        `<circle cx="${focusSvg.x.toFixed(1)}" cy="${focusSvg.y.toFixed(1)}" r="${rPx.toFixed(1)}" fill="${c}" fill-opacity="0.22" stroke="${c}" stroke-width="2" stroke-dasharray="${tri.isPreliminary ? '6 4' : 'none'}"/>`
      );
    }
    clippedParts.push(
      `<circle class="radar-beacon-pulse" cx="${focusSvg.x.toFixed(1)}" cy="${focusSvg.y.toFixed(1)}" r="8" fill="none" stroke="${c}" stroke-width="2"/>`
    );
    clippedParts.push(
      `<circle class="radar-beacon-pulse radar-beacon-pulse-2" cx="${focusSvg.x.toFixed(1)}" cy="${focusSvg.y.toFixed(1)}" r="8" fill="none" stroke="${c}" stroke-width="1.5"/>`
    );
    clippedParts.push(
      `<circle cx="${focusSvg.x.toFixed(1)}" cy="${focusSvg.y.toFixed(1)}" r="6" fill="${c}" stroke="#FFFFFF" stroke-width="2"/>`
    );

    labelItemsToPlace.push({
      id: 'focus-label',
      kind: 'focus',
      ax: focusSvg.x,
      ay: focusSvg.y,
      markerRadius: 8,
      avoidRadius: focusRadiusPx,
      text: `${tri.isPreliminary ? 'PRELIMINAR' : 'FOCUS'} · ${formatUtm31T(tri.utmX, tri.utmY)}`,
      fontSize: 11,
      padX: 7,
      padY: 3.5,
      textColor: '#FFFFFF',
      borderColor: c,
      bgOpacity: 0.92
    });
  }

  // Prioritat de col·locació: 1r FOCUS -> 2n Observadors -> 3r Torres
  labelItemsToPlace.push(...observerLabelQueue, ...towerLabelQueue);

  // Zones reservades dins el marc (indicador Nord N↑, barra d'escala i capçalera inferior esquerra)
  const scaleKm = spanX > 36000 ? 10 : spanX > 16000 ? 5 : 2;
  const scalePx = scaleKm * 1000 * pxPerMeter;
  const sbX = PAD_L + plotW - scalePx - 14;
  const sbY = PAD_T + plotH - 14;

  const reservedBoxes = [
    { x1: PAD_L + plotW - 44, y1: PAD_T + 4, x2: PAD_L + plotW - 4, y2: PAD_T + 30 }, // N ↑
    { x1: sbX - 8, y1: sbY - 22, x2: PAD_L + plotW - 4, y2: PAD_T + plotH - 2 },       // Barra escala
    { x1: PAD_L + 4, y1: PAD_T + plotH - 28, x2: PAD_L + 310, y2: PAD_T + plotH - 4 }  // Estat radar
  ];

  const placedLabels = computeRadarLabelLayout(labelItemsToPlace, plotBounds, reservedBoxes);
  for (const lbl of placedLabels) {
    const b = lbl.box;
    if (lbl.needsLeader) {
      const targetX = Math.max(b.x1, Math.min(b.x2, lbl.ax));
      const targetY = Math.max(b.y1, Math.min(b.y2, lbl.ay));
      clippedParts.push(
        `<line x1="${lbl.ax.toFixed(1)}" y1="${lbl.ay.toFixed(1)}" x2="${targetX.toFixed(1)}" y2="${targetY.toFixed(1)}" stroke="${lbl.borderColor}" stroke-width="1.2" stroke-dasharray="3 2" opacity="0.85"/>`
      );
    }
    clippedParts.push(
      `<rect x="${b.x1.toFixed(1)}" y="${b.y1.toFixed(1)}" width="${b.w.toFixed(1)}" height="${b.h.toFixed(1)}" rx="4" fill="#0B1220" fill-opacity="${lbl.bgOpacity}" stroke="${lbl.borderColor}" stroke-width="${lbl.kind === 'focus' ? 1.5 : 0.9}" stroke-opacity="${lbl.kind === 'tower' ? 0.45 : 0.85}"/>`
    );
    clippedParts.push(
      `<text x="${lbl.textX.toFixed(1)}" y="${lbl.textY.toFixed(1)}" fill="${lbl.textColor}" font-size="${lbl.fontSize}" font-weight="${lbl.kind === 'tower' ? 700 : 800}">${escapeSvgText(lbl.text)}</text>`
    );
  }

  // 6. Barra d'escala gràfica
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

  const sweepCenter = isFinitePoint(rc) ? rc : { x: PAD_L + plotW / 2, y: PAD_T + plotH / 2 };
  const sweepR = Math.hypot(plotW, plotH) * 0.72;
  const sweepAngleRad = (34 * Math.PI) / 180;
  const sx1 = sweepCenter.x;
  const sy1 = sweepCenter.y - sweepR;
  const sx2 = sweepCenter.x + sweepR * Math.sin(sweepAngleRad);
  const sy2 = sweepCenter.y - sweepR * Math.cos(sweepAngleRad);
  const sweepColor = hasValidTri && tri.isPreliminary ? '#F59E0B' : '#22C55E';
  const sweepHtml = `<g class="radar-sweep-arm" style="transform-origin:${sweepCenter.x.toFixed(1)}px ${sweepCenter.y.toFixed(1)}px;">
      <path d="M ${sweepCenter.x.toFixed(1)} ${sweepCenter.y.toFixed(1)} L ${sx1.toFixed(1)} ${sy1.toFixed(1)} A ${sweepR.toFixed(1)} ${sweepR.toFixed(1)} 0 0 1 ${sx2.toFixed(1)} ${sy2.toFixed(1)} Z" fill="url(#radar-sweep-grad)" />
      <line x1="${sweepCenter.x.toFixed(1)}" y1="${sweepCenter.y.toFixed(1)}" x2="${sx2.toFixed(1)}" y2="${sy2.toFixed(1)}" stroke="${sweepColor}" stroke-width="1.3" stroke-opacity="0.48" />
    </g>`;

  container.innerHTML = `
    <svg class="radar-svg-root" viewBox="0 0 ${W} ${H}" style="width:100%;height:100%;background:#0B1220;display:block;">
      <defs>
        <clipPath id="radar-plot-clip">
          <rect x="${PAD_L}" y="${PAD_T}" width="${plotW}" height="${plotH}" />
        </clipPath>
        <linearGradient id="radar-sweep-grad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${sweepColor}" stop-opacity="0.02" />
          <stop offset="100%" stop-color="${sweepColor}" stop-opacity="0.16" />
        </linearGradient>
      </defs>

      <rect x="${PAD_L}" y="${PAD_T}" width="${plotW}" height="${plotH}" fill="#0F172A" stroke="#475569" stroke-width="1.2"/>
      ${gridParts.join('')}
      <g clip-path="url(#radar-plot-clip)">
        ${sweepHtml}
        ${clippedParts.join('')}
      </g>
      ${labelParts.join('')}

      <rect x="${PAD_L + 8}" y="${PAD_T + plotH - 24}" width="295" height="18" rx="4" fill="#0B1220" fill-opacity="0.88" stroke="#334155" stroke-width="1"/>
      <text x="${PAD_L + 15}" y="${PAD_T + plotH - 11.5}" fill="#E2E8F0" font-size="9.5" font-weight="800">RADAR OFFLINE · ${escapeSvgText(statusNote)}</text>

      <text x="${PAD_L + plotW - 14}" y="${PAD_T + 22}" text-anchor="end" fill="#EF4444" font-size="14" font-weight="900">N ↑</text>

      ${scaleBarHtml}
    </svg>`;
}
