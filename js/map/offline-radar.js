/**
 * @fileoverview Vista cartogràfica esquemàtica vectorial (SVG) 100% operativa sense connexió
 * ni tessel·les de mapa: dibuixa quadrícula UTM, torres, raigs, cons i punt triangulat.
 * @project Guaita31T
 * @module map/offline-radar
 * @version 2.0.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { projectUtmPoint, formatUtm31T } from '../core/geo-math.js';

export function renderOfflineRadar(container, incident, sightings) {
  if (!container) return;
  const W = 760;
  const H = 560;
  const PAD = 60;

  const points = [];
  for (const s of sightings) points.push({ x: s.origin_utm_x, y: s.origin_utm_y });
  const tri = incident?.triangulation;
  if (tri?.converged) points.push({ x: tri.utmX, y: tri.utmY });

  if (points.length === 0) {
    container.innerHTML = `<div style="display:grid;place-items:center;height:100%;color:var(--text-muted);font-weight:700;">
      Sense visuals a l'incident per renderitzar al Radar Offline.
    </div>`;
    return;
  }

  let minX = Math.min(...points.map((p) => p.x)) - 4000;
  let maxX = Math.max(...points.map((p) => p.x)) + 4000;
  let minY = Math.min(...points.map((p) => p.y)) - 4000;
  let maxY = Math.max(...points.map((p) => p.y)) + 4000;

  const span = Math.max(maxX - minX, maxY - minY, 8000);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  minX = cx - span / 2;
  maxX = cx + span / 2;
  minY = cy - span / 2;
  maxY = cy + span / 2;

  const toSvg = (utmX, utmY) => ({
    x: PAD + ((utmX - minX) / span) * (W - 2 * PAD),
    y: H - PAD - ((utmY - minY) / span) * (H - 2 * PAD)
  });

  const pxPerMeter = (W - 2 * PAD) / span;
  const parts = [];

  const stepM = span > 35000 ? 10000 : 5000;
  for (let gx = Math.ceil(minX / stepM) * stepM; gx <= maxX; gx += stepM) {
    const p = toSvg(gx, minY);
    parts.push(`<line x1="${p.x}" y1="${PAD}" x2="${p.x}" y2="${H - PAD}" stroke="#334155" stroke-dasharray="4 4" stroke-width="1"/>`);
    parts.push(`<text x="${p.x + 3}" y="${H - PAD + 14}" fill="#94A3B8" font-size="10">${Math.round(gx / 1000)}k E</text>`);
  }
  for (let gy = Math.ceil(minY / stepM) * stepM; gy <= maxY; gy += stepM) {
    const p = toSvg(minX, gy);
    parts.push(`<line x1="${PAD}" y1="${p.y}" x2="${W - PAD}" y2="${p.y}" stroke="#334155" stroke-dasharray="4 4" stroke-width="1"/>`);
    parts.push(`<text x="6" y="${p.y + 3}" fill="#94A3B8" font-size="10">${Math.round(gy / 1000)}k N</text>`);
  }

  for (const s of sightings) {
    if (s.validation_status === 'descartada') continue;
    const o = toSvg(s.origin_utm_x, s.origin_utm_y);
    const endUtm = projectUtmPoint(s.origin_utm_x, s.origin_utm_y, s.azimuth_grid_deg, span * 0.9);
    const e = toSvg(endUtm.utmX, endUtm.utmY);
    const isPending = s.validation_status === 'pendent';
    const color = s.is_outlier ? '#EF4444' : isPending ? '#F59E0B' : '#22C55E';
    const dash = s.is_outlier || isPending ? '6 5' : 'none';

    parts.push(`<line x1="${o.x}" y1="${o.y}" x2="${e.x}" y2="${e.y}" stroke="${color}" stroke-width="2" stroke-dasharray="${dash}" opacity="${isPending ? 0.65 : 0.95}"/>`);
    parts.push(`<circle cx="${o.x}" cy="${o.y}" r="5" fill="${color}" stroke="#FFFFFF" stroke-width="1.5"/>`);
    parts.push(`<text x="${o.x + 7}" y="${o.y - 6}" fill="#F8FAFC" font-size="11" font-weight="700">${s.observer_callsign} (${s.azimuth_grid_deg.toFixed(0)}°)</text>`);
  }

  if (tri?.converged) {
    const tp = toSvg(tri.utmX, tri.utmY);
    const rPx = Math.max(8, tri.uncertaintyRadiusM * pxPerMeter);
    const c = tri.isPreliminary ? '#F59E0B' : '#EF4444';
    parts.push(`<circle cx="${tp.x}" cy="${tp.y}" r="${rPx}" fill="${c}" fill-opacity="0.22" stroke="${c}" stroke-width="2" stroke-dasharray="${tri.isPreliminary ? '6 4' : 'none'}"/>`);
    parts.push(`<circle cx="${tp.x}" cy="${tp.y}" r="6" fill="${c}" stroke="#FFFFFF" stroke-width="2"/>`);
    parts.push(`<text x="${tp.x + 10}" y="${tp.y + 4}" fill="#FFFFFF" font-size="12" font-weight="800">${tri.isPreliminary ? 'PRELIMINAR' : 'FOCUS'} · ${formatUtm31T(tri.utmX, tri.utmY)}</text>`);
  }

  container.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:100%;background:#0B1220;display:block;">
      <rect x="${PAD}" y="${PAD}" width="${W - 2 * PAD}" height="${H - 2 * PAD}" fill="#0F172A" stroke="#475569"/>
      ${parts.join('')}
      <text x="${W - PAD - 22}" y="${PAD + 20}" fill="#EF4444" font-size="14" font-weight="900">N ↑</text>
      <text x="${PAD + 8}" y="${PAD + 18}" fill="#94A3B8" font-size="11" font-weight="700">RADAR VECTORIAL OFFLINE · ETRS89 UTM 31T</text>
    </svg>`;
}
