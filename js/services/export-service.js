/**
 * @fileoverview Exportació immediata de fitxes d'incident: text estructurat per ràdio/WhatsApp,
 * enllaços directes a Google Maps i Vissir ICGC, descàrrega JSON/CSV i informe imprimible.
 * @project Guaita31T
 * @module services/export-service
 * @version 2.4.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { formatUtm31T, utmDistanceAndBearing } from '../core/geo-math.js';

export function buildMapLinks(lat, lon, utmX, utmY) {
  if (lat == null || lon == null) return { googleMaps: '', icgcVissir: '' };
  const googleMaps = `https://www.google.com/maps?q=${lat.toFixed(6)},${lon.toFixed(6)}`;
  const icgcVissir = `https://visors.icgc.cat/vissir3/?lang=ca&x=${Math.round(utmX)}&y=${Math.round(utmY)}&z=15`;
  return { googleMaps, icgcVissir };
}

export function buildRadioWhatsAppSummary(incident, sightings) {
  const tri = incident.triangulation || {};
  const modeLabel = tri.isPreliminary
    ? 'TRIANGULACIÓ PRELIMINAR (NO CONFIRMADA)'
    : tri.mode === 'official'
      ? 'TRIANGULACIÓ OFICIAL'
      : 'SENSE INTERSECCIÓ';

  const links = buildMapLinks(incident.calc_lat, incident.calc_lon, incident.calc_utm_x, incident.calc_utm_y);
  const lines = [
    `🔥 *GUAITA31T · ${incident.code}*`,
    `*Incident:* ${incident.title}`,
    `*Sector / Comarca:* ${incident.sectorId} · ${incident.comarca}`,
    `*Estat:* ${incident.status.toUpperCase()} | *Tipus càlcul:* ${modeLabel}`,
    `*Unitat confirmació:* ${incident.assigned_unit || 'Pendent d’assignar'}`
  ];

  if (tri.converged) {
    lines.push(
      `*ETRS89 UTM 31T:* ${formatUtm31T(incident.calc_utm_x, incident.calc_utm_y)}`,
      `*WGS84:* ${incident.calc_lat.toFixed(5)}, ${incident.calc_lon.toFixed(5)}`,
      `*Incertesa (95%):* ±${incident.uncertainty_radius_m} m | *Angle tall:* ${incident.max_cut_angle_deg.toFixed(1)}°${incident.gdop_warning ? ' ⚠️ GDOP' : ''}`,
      `*Google Maps:* ${links.googleMaps}`,
      `*ICGC Vissir:* ${links.icgcVissir}`
    );
  }

  lines.push(`\n*Visuals (${sightings.length}):*`);
  for (const s of sightings) {
    const distInfo =
      tri.converged
        ? ` · ${(utmDistanceAndBearing(s.origin_utm_x, s.origin_utm_y, incident.calc_utm_x, incident.calc_utm_y).distanceM / 1000).toFixed(2)} km`
        : '';
    const flag = s.is_outlier ? ' [OUTLIER]' : '';
    lines.push(
      `- ${s.observer_callsign} (${s.validation_status}): ${s.azimuth_grid_deg.toFixed(1)}° UTM${distInfo}${flag}`
    );
  }

  return lines.join('\n');
}

function triggerDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportIncidentJson(incident, sightings) {
  const payload = {
    exported_at: new Date().toISOString(),
    system: 'Guaita31T v2.4.0',
    crs: 'ETRS89 / UTM zone 31N (EPSG:25831)',
    incident,
    sightings
  };
  triggerDownload(`${incident.code}.json`, JSON.stringify(payload, null, 2), 'application/json');
}

export function exportIncidentCsv(incident, sightings) {
  const header = [
    'incident_code', 'sighting_id', 'callsign', 'role', 'validation_status',
    'origin_utm_x', 'origin_utm_y', 'gps_accuracy_m', 'azimuth_mag_deg',
    'azimuth_grid_deg', 'weight_multiplier', 'is_outlier', 'residual_deg', 'captured_at'
  ];
  const rows = sightings.map((s) =>
    [
      incident.code, s.id, `"${s.observer_callsign}"`, s.observer_role, s.validation_status,
      s.origin_utm_x.toFixed(1), s.origin_utm_y.toFixed(1), s.gps_accuracy_m,
      s.azimuth_magnetic_deg, s.azimuth_grid_deg, s.weight_multiplier,
      s.is_outlier ? 'TRUE' : 'FALSE', s.angular_residual_deg ?? '', s.captured_at
    ].join(',')
  );
  triggerDownload(`${incident.code}.csv`, [header.join(','), ...rows].join('\n'), 'text/csv;charset=utf-8');
}

export function openPrintableReport(incident, sightings) {
  const tri = incident.triangulation || {};
  const links = buildMapLinks(incident.calc_lat, incident.calc_lon, incident.calc_utm_x, incident.calc_utm_y);
  const win = window.open('', '_blank', 'width=900,height=700');
  if (!win) return;

  const rowsHtml = sightings
    .map(
      (s) => `
      <tr>
        <td>${s.observer_callsign}</td>
        <td>${s.observer_role}</td>
        <td>${s.validation_status}${s.is_outlier ? ' (OUTLIER)' : ''}</td>
        <td>${formatUtm31T(s.origin_utm_x, s.origin_utm_y)}</td>
        <td>${s.azimuth_grid_deg.toFixed(1)}°</td>
        <td>${s.angular_residual_deg != null ? `${s.angular_residual_deg}°` : '—'}</td>
        <td>${new Date(s.captured_at).toLocaleTimeString('ca-ES')}</td>
      </tr>`
    )
    .join('');

  win.document.write(`<!DOCTYPE html>
  <html lang="ca"><head><meta charset="utf-8"><title>Informe ${incident.code} — Guaita31T</title>
  <style>
    body { font-family: system-ui, sans-serif; color: #0F172A; margin: 24px; }
    h1 { color: #C8102E; border-bottom: 2px solid #C8102E; padding-bottom: 8px; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; background: #F8FAFC; padding: 14px; border: 1px solid #CBD5E1; border-radius: 6px; margin-bottom: 18px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border: 1px solid #CBD5E1; padding: 8px; text-align: left; }
    th { background: #1B4332; color: #FFF; }
    .footer { margin-top: 24px; font-size: 11px; color: #475569; border-top: 1px solid #CBD5E1; padding-top: 8px; }
  </style></head><body>
    <h1>Guaita31T · Fitxa d'Incident ${incident.code}</h1>
    <div class="meta">
      <div><strong>Títol:</strong> ${incident.title}</div>
      <div><strong>Estat:</strong> ${incident.status.toUpperCase()}</div>
      <div><strong>Sector / Comarca:</strong> ${incident.sectorId} · ${incident.comarca}</div>
      <div><strong>Unitat assignada:</strong> ${incident.assigned_unit || 'Pendent'}</div>
      <div><strong>ETRS89 UTM 31T:</strong> ${formatUtm31T(incident.calc_utm_x, incident.calc_utm_y)}</div>
      <div><strong>Incertesa (95%) / Tall:</strong> ${tri.converged ? `±${incident.uncertainty_radius_m} m · ${incident.max_cut_angle_deg.toFixed(1)}°` : 'Sense intersecció'}</div>
    </div>
    <p><strong>Observacions:</strong> ${incident.notes || 'Sense observacions.'}</p>
    ${tri.converged ? `<p><strong>Enllaços:</strong> <a href="${links.icgcVissir}">ICGC Vissir</a> · <a href="${links.googleMaps}">Google Maps</a></p>` : ''}
    <table>
      <thead><tr><th>Indicatiu</th><th>Rol</th><th>Estat</th><th>Origen UTM 31T</th><th>Rumb UTM</th><th>Residu</th><th>Hora</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div class="footer">© 2026 Lluís Calsina Pipó — Guaita31T · Generat el ${new Date().toLocaleString('ca-ES')}</div>
    <script>window.print();</script>
  </body></html>`);
  win.document.close();
}
