/**
 * @fileoverview Exportació immediata i despatx a equips d'emergència:
 * missatge estructurat per a Bombers/ADF/Agents (UTM 31T + ruta Google Maps + ICGC Vissir),
 * GPX 1.1 (OsmAnd/Garmin), KML (Google Earth/QGIS), GeoJSON, JSON, CSV i informe imprimible.
 * @project Guaita31T
 * @module services/export-service
 * @version 3.3.1
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
 */

import {
  formatUtm31T,
  utmDistanceAndBearing,
  projectUtmPoint,
  utm31TToLatLon,
  buildErrorEllipsePolygon
} from '../core/geo-math.js';
import { formatIncidentStatus, formatValidationStatus } from '../core/labels.js';
import { escapeHtml, escapeAttr, safeHttpUrl } from '../utils/sanitize.js';
import { APP_VERSION } from '../config/supabase-config.js';

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildMapLinks(lat, lon, utmX, utmY, meta = {}) {
  if (lat == null || lon == null) {
    return { googleMaps: '', googleMapsDir: '', icgcFocusMap: '', icgcVissir: '', geoUri: '' };
  }
  const googleMaps = `https://www.google.com/maps?q=${lat.toFixed(6)},${lon.toFixed(6)}`;
  const googleMapsDir = `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lon.toFixed(6)}`;
  const icgcVissir = `https://visors.icgc.cat/vissir/#loc=17.50/${lat.toFixed(6)}/${lon.toFixed(6)}`;
  const geoUri = `geo:${lat.toFixed(6)},${lon.toFixed(6)}?q=${lat.toFixed(6)},${lon.toFixed(6)}(${encodeURIComponent(meta.code || 'Focus')})`;

  const baseUrl = `${window.location.origin}${window.location.pathname}`;
  const qs = new URLSearchParams();
  qs.set('focus', `${lat.toFixed(6)},${lon.toFixed(6)}`);
  if (meta.radiusM) qs.set('r', String(Math.round(meta.radiusM)));
  if (meta.code) qs.set('c', meta.code);
  if (meta.municipality) qs.set('m', meta.municipality);
  if (meta.isPreliminary) qs.set('p', '1');
  const icgcFocusMap = `${baseUrl}?${qs.toString()}`;

  return { googleMaps, googleMapsDir, icgcFocusMap, icgcVissir, geoUri };
}

/**
 * Construeix el missatge operatiu curt per enviar directament als equips d'emergència
 * (Bombers, ADF, Agents Rurals, PVI) via WhatsApp, Telegram, SMS o emissora.
 */
export function buildEmergencyDispatchMessage(incident, municipalityInfo = null) {
  const tri = incident.triangulation || {};
  if (!tri.converged) return '';

  const links = buildMapLinks(incident.calc_lat, incident.calc_lon, incident.calc_utm_x, incident.calc_utm_y, {
    code: incident.code,
    radiusM: incident.uncertainty_radius_m,
    municipality: municipalityInfo?.municipality || '',
    isPreliminary: Boolean(tri.isPreliminary)
  });
  const modeLabel = tri.isPreliminary
    ? 'TRIANGULACIÓ PRELIMINAR (NO CONFIRMADA)'
    : 'TRIANGULACIÓ OFICIAL';

  const lines = [
    `*AVÍS FOCUS · ${incident.code}*`,
    `*Incident:* ${incident.title}`,
    `*Estat:* ${formatIncidentStatus(incident.status)} (${modeLabel})`
  ];

  if (municipalityInfo?.municipality) {
    const extra = municipalityInfo.comarca ? ` (${municipalityInfo.comarca})` : '';
    lines.push(`*Terme municipal:* ${municipalityInfo.municipality}${extra}`);
  } else {
    lines.push(`*Comarca:* ${incident.comarca}`);
  }

  lines.push(
    `*ETRS89 UTM 31T:* ${formatUtm31T(incident.calc_utm_x, incident.calc_utm_y)} (±${incident.uncertainty_radius_m} m)`,
    `*WGS84:* ${incident.calc_lat.toFixed(5)}, ${incident.calc_lon.toFixed(5)}`,
    `*Ruta carretera (Google Maps):* ${links.googleMapsDir}`,
    `*Mapa topogràfic ICGC (punt exacte):* ${links.icgcFocusMap}`
  );

  if (incident.assigned_unit) {
    lines.push(`*Unitat assignada:* ${incident.assigned_unit}`);
  }

  return lines.join('\n');
}

export function buildRadioWhatsAppSummary(incident, sightings, municipalityInfo = null) {
  const tri = incident.triangulation || {};
  const modeLabel = tri.isPreliminary
    ? 'TRIANGULACIÓ PRELIMINAR (NO CONFIRMADA)'
    : tri.mode === 'official'
      ? 'TRIANGULACIÓ OFICIAL'
      : 'SENSE INTERSECCIÓ';

  const links = buildMapLinks(incident.calc_lat, incident.calc_lon, incident.calc_utm_x, incident.calc_utm_y, {
    code: incident.code,
    radiusM: incident.uncertainty_radius_m,
    municipality: municipalityInfo?.municipality || '',
    isPreliminary: Boolean(tri.isPreliminary)
  });
  const lines = [
    `*GUAITA31T · ${incident.code}*`,
    `*Incident:* ${incident.title}`,
    `*Sector / Comarca:* ${incident.sectorId} · ${incident.comarca}`,
    ...(municipalityInfo?.municipality ? [`*Municipi estimat:* ${municipalityInfo.municipality}`] : []),
    `*Estat:* ${formatIncidentStatus(incident.status)} | *Tipus càlcul:* ${modeLabel}`,
    `*Unitat confirmació:* ${incident.assigned_unit || 'Pendent d’assignar'}`
  ];

  if (tri.converged) {
    lines.push(
      `*ETRS89 UTM 31T:* ${formatUtm31T(incident.calc_utm_x, incident.calc_utm_y)}`,
      `*WGS84:* ${incident.calc_lat.toFixed(5)}, ${incident.calc_lon.toFixed(5)}`,
      `*Incertesa (95%):* ±${incident.uncertainty_radius_m} m | *Angle tall:* ${incident.max_cut_angle_deg.toFixed(1)}°${incident.gdop_warning ? ' [ALERTA GDOP]' : ''}`,
      `*Ruta Google Maps:* ${links.googleMapsDir}`,
      `*Topogràfic ICGC (punt exacte):* ${links.icgcFocusMap}`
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
      `- ${s.observer_callsign} (${formatValidationStatus(s.validation_status)}): ${s.azimuth_grid_deg.toFixed(1)}° UTM${distInfo}${flag}`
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

/**
 * Exporta el punt triangulat (i observadors) en format GPX 1.1
 * per carregar directament a OsmAnd, OruxMaps, Wikiloc o GPS Garmin de vehicles d'emergència.
 */
export function exportIncidentGpx(incident, sightings, municipalityInfo = null) {
  const tri = incident.triangulation || {};
  const waypoints = [];

  if (tri.converged) {
    const muniTxt = municipalityInfo?.municipality ? ` · Municipi: ${municipalityInfo.municipality}` : '';
    const desc = `${incident.title}${muniTxt} | ETRS89 UTM 31T: ${formatUtm31T(tri.utmX, tri.utmY)} | Incertesa 95%: ±${tri.uncertaintyRadiusM} m | Estat: ${formatIncidentStatus(incident.status)}`;
    waypoints.push(`  <wpt lat="${tri.lat.toFixed(6)}" lon="${tri.lon.toFixed(6)}">
    <name>${escapeXml(`${incident.code} FOCUS`)}</name>
    <desc>${escapeXml(desc)}</desc>
    <sym>Flag, Red</sym>
  </wpt>`);
  }

  for (const s of sightings) {
    if (s.validation_status === 'descartada') continue;
    waypoints.push(`  <wpt lat="${s.origin_lat.toFixed(6)}" lon="${s.origin_lon.toFixed(6)}">
    <name>${escapeXml(`${s.observer_callsign} (${s.azimuth_grid_deg.toFixed(0)}°)`)}</name>
    <desc>${escapeXml(`Visual ${formatValidationStatus(s.validation_status)} · Origen: ${formatUtm31T(s.origin_utm_x, s.origin_utm_y)}`)}</desc>
    <sym>Triangle, Green</sym>
  </wpt>`);
  }

  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Guaita31T v${APP_VERSION}" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${escapeXml(`Guaita31T · ${incident.code}`)}</name>
    <time>${new Date().toISOString()}</time>
  </metadata>
${waypoints.join('\n')}
</gpx>`;

  triggerDownload(`${incident.code}.gpx`, gpx, 'application/gpx+xml');
}

export function exportIncidentJson(incident, sightings) {
  const payload = {
    exported_at: new Date().toISOString(),
    system: `Guaita31T v${APP_VERSION}`,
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
      incident.code, s.id, `"${s.observer_callsign}"`, s.observer_role, formatValidationStatus(s.validation_status),
      s.origin_utm_x.toFixed(1), s.origin_utm_y.toFixed(1), s.gps_accuracy_m,
      s.azimuth_magnetic_deg, s.azimuth_grid_deg, s.weight_multiplier,
      s.is_outlier ? 'TRUE' : 'FALSE', s.angular_residual_deg ?? '', s.captured_at
    ].join(',')
  );
  triggerDownload(`${incident.code}.csv`, [header.join(','), ...rows].join('\n'), 'text/csv;charset=utf-8');
}

export function exportIncidentGeoJson(incident, sightings) {
  const tri = incident.triangulation || {};
  const features = [];

  if (tri.converged) {
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [Number(tri.lon.toFixed(6)), Number(tri.lat.toFixed(6))] },
      properties: {
        feature_type: 'triangulated_focus',
        code: incident.code,
        title: incident.title,
        status: formatIncidentStatus(incident.status),
        mode: tri.isPreliminary ? 'preliminary' : 'official',
        utm_31t: formatUtm31T(tri.utmX, tri.utmY),
        utm_x: Math.round(tri.utmX),
        utm_y: Math.round(tri.utmY),
        uncertainty_radius_m: tri.uncertaintyRadiusM,
        max_cut_angle_deg: Number(tri.maxCutAngleDeg.toFixed(1)),
        gdop_warning: Boolean(tri.gdopWarning)
      }
    });

    const ellipsePts = buildErrorEllipsePolygon(tri.utmX, tri.utmY, tri.errorEllipse, 48);
    if (ellipsePts.length > 2) {
      const ring = ellipsePts.map(([lat, lon]) => [Number(lon.toFixed(6)), Number(lat.toFixed(6))]);
      ring.push(ring[0]);
      features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [ring] },
        properties: {
          feature_type: 'error_ellipse_95',
          code: incident.code,
          semi_major_m: tri.errorEllipse.semiMajorM,
          semi_minor_m: tri.errorEllipse.semiMinorM,
          angle_deg: tri.errorEllipse.angleDeg
        }
      });
    }
  }

  for (const s of sightings) {
    if (s.validation_status === 'descartada') continue;
    const rayLen = tri.converged
      ? Math.max(8000, utmDistanceAndBearing(s.origin_utm_x, s.origin_utm_y, tri.utmX, tri.utmY).distanceM * 1.25)
      : 22000;
    const endUtm = projectUtmPoint(s.origin_utm_x, s.origin_utm_y, s.azimuth_grid_deg, rayLen);
    const endLl = utm31TToLatLon(endUtm.utmX, endUtm.utmY);

    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [Number(s.origin_lon.toFixed(6)), Number(s.origin_lat.toFixed(6))] },
      properties: {
        feature_type: 'observer',
        callsign: s.observer_callsign,
        role: s.observer_role,
        validation_status: formatValidationStatus(s.validation_status),
        utm_31t: formatUtm31T(s.origin_utm_x, s.origin_utm_y),
        azimuth_grid_deg: s.azimuth_grid_deg,
        is_outlier: Boolean(s.is_outlier)
      }
    });

    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [
          [Number(s.origin_lon.toFixed(6)), Number(s.origin_lat.toFixed(6))],
          [Number(endLl.lon.toFixed(6)), Number(endLl.lat.toFixed(6))]
        ]
      },
      properties: {
        feature_type: 'azimuth_ray',
        callsign: s.observer_callsign,
        role: s.observer_role,
        validation_status: formatValidationStatus(s.validation_status),
        azimuth_grid_deg: s.azimuth_grid_deg,
        angular_residual_deg: s.angular_residual_deg,
        is_outlier: Boolean(s.is_outlier)
      }
    });
  }

  const fc = {
    type: 'FeatureCollection',
    name: `${incident.code}_Guaita31T`,
    features
  };
  triggerDownload(`${incident.code}.geojson`, JSON.stringify(fc, null, 2), 'application/geo+json');
}

export function exportIncidentKml(incident, sightings, municipalityInfo = null) {
  const tri = incident.triangulation || {};
  const placemarks = [];

  if (tri.converged) {
    const modeTxt = tri.isPreliminary ? 'TRIANGULACIÓ PRELIMINAR (NO CONFIRMADA)' : 'TRIANGULACIÓ OFICIAL';
    const focusStyle = tri.isPreliminary ? '#style-prelim' : '#style-official';
    const muniTxt = municipalityInfo?.municipality ? ` | Municipi: ${municipalityInfo.municipality}` : '';
    placemarks.push(`
      <Placemark>
        <name>${escapeXml(`${incident.code} · ${modeTxt}`)}</name>
        <description>${escapeXml(
          `${incident.title}${muniTxt} | ETRS89 UTM 31T: ${formatUtm31T(tri.utmX, tri.utmY)} | Incertesa 95%: ±${tri.uncertaintyRadiusM} m | Tall: ${tri.maxCutAngleDeg.toFixed(1)}°`
        )}</description>
        <styleUrl>${focusStyle}</styleUrl>
        <Point><coordinates>${tri.lon.toFixed(6)},${tri.lat.toFixed(6)},0</coordinates></Point>
      </Placemark>`);

    const ellipsePts = buildErrorEllipsePolygon(tri.utmX, tri.utmY, tri.errorEllipse, 48);
    if (ellipsePts.length > 2) {
      const coordStr = [...ellipsePts, ellipsePts[0]]
        .map(([lat, lon]) => `${lon.toFixed(6)},${lat.toFixed(6)},0`)
        .join(' ');
      placemarks.push(`
      <Placemark>
        <name>El·lipse d'incertesa 95% (±${tri.uncertaintyRadiusM} m)</name>
        <styleUrl>${focusStyle}</styleUrl>
        <Polygon>
          <outerBoundaryIs><LinearRing><coordinates>${coordStr}</coordinates></LinearRing></outerBoundaryIs>
        </Polygon>
      </Placemark>`);
    }
  }

  for (const s of sightings) {
    if (s.validation_status === 'descartada') continue;
    const rayLen = tri.converged
      ? Math.max(8000, utmDistanceAndBearing(s.origin_utm_x, s.origin_utm_y, tri.utmX, tri.utmY).distanceM * 1.25)
      : 22000;
    const endUtm = projectUtmPoint(s.origin_utm_x, s.origin_utm_y, s.azimuth_grid_deg, rayLen);
    const endLl = utm31TToLatLon(endUtm.utmX, endUtm.utmY);

    const styleUrl = s.is_outlier
      ? '#style-outlier'
      : s.validation_status === 'pendent'
        ? '#style-pending'
        : '#style-ray';

    placemarks.push(`
      <Placemark>
        <name>${escapeXml(`${s.observer_callsign} (${s.azimuth_grid_deg.toFixed(1)}° UTM)`)}</name>
        <description>${escapeXml(`Rol: ${s.observer_role} | Estat: ${formatValidationStatus(s.validation_status)} | Origen: ${formatUtm31T(s.origin_utm_x, s.origin_utm_y)}`)}</description>
        <styleUrl>${styleUrl}</styleUrl>
        <Point><coordinates>${s.origin_lon.toFixed(6)},${s.origin_lat.toFixed(6)},0</coordinates></Point>
      </Placemark>
      <Placemark>
        <name>${escapeXml(`Visual ${s.observer_callsign}`)}</name>
        <styleUrl>${styleUrl}</styleUrl>
        <LineString>
          <tessellate>1</tessellate>
          <coordinates>${s.origin_lon.toFixed(6)},${s.origin_lat.toFixed(6)},0 ${endLl.lon.toFixed(6)},${endLl.lat.toFixed(6)},0</coordinates>
        </LineString>
      </Placemark>`);
  }

  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(`Guaita31T · ${incident.code} · ${incident.title}`)}</name>
    <description>${escapeXml(`Exportació cartogràfica generada per Guaita31T v${APP_VERSION} (ETRS89 UTM 31T)`)}</description>
    <Style id="style-official">
      <LineStyle><color>ff2e10c8</color><width>3</width></LineStyle>
      <PolyStyle><color>442e10c8</color></PolyStyle>
    </Style>
    <Style id="style-prelim">
      <LineStyle><color>ff0677d9</color><width>3</width></LineStyle>
      <PolyStyle><color>440677d9</color></PolyStyle>
    </Style>
    <Style id="style-ray">
      <LineStyle><color>ff32431b</color><width>2.5</width></LineStyle>
    </Style>
    <Style id="style-pending">
      <LineStyle><color>aa0677d9</color><width>2</width></LineStyle>
    </Style>
    <Style id="style-outlier">
      <LineStyle><color>ff2626dc</color><width>2</width></LineStyle>
    </Style>
    ${placemarks.join('')}
  </Document>
</kml>`;

  triggerDownload(`${incident.code}.kml`, kml, 'application/vnd.google-earth.kml+xml');
}

export function openPrintableReport(incident, sightings, municipalityInfo = null) {
  const tri = incident.triangulation || {};
  const links = buildMapLinks(incident.calc_lat, incident.calc_lon, incident.calc_utm_x, incident.calc_utm_y, {
    code: incident.code,
    radiusM: incident.uncertainty_radius_m,
    municipality: municipalityInfo?.municipality || '',
    isPreliminary: Boolean(tri.isPreliminary)
  });
  const win = window.open('', '_blank', 'width=900,height=700');
  if (!win) return;

  const rowsHtml = sightings
    .map(
      (s) => `
      <tr>
        <td>${escapeHtml(s.observer_callsign)}</td>
        <td>${escapeHtml(s.observer_role)}</td>
        <td>${escapeHtml(formatValidationStatus(s.validation_status))}${s.is_outlier ? ' (OUTLIER)' : ''}</td>
        <td>${escapeHtml(formatUtm31T(s.origin_utm_x, s.origin_utm_y))}</td>
        <td>${Number.isFinite(s.azimuth_grid_deg) ? `${s.azimuth_grid_deg.toFixed(1)}°` : '—'}</td>
        <td>${s.angular_residual_deg != null ? `${escapeHtml(s.angular_residual_deg)}°` : '—'}</td>
        <td>${escapeHtml(new Date(s.captured_at).toLocaleTimeString('ca-ES'))}</td>
      </tr>`
    )
    .join('');

  win.document.write(`<!DOCTYPE html>
  <html lang="ca"><head><meta charset="utf-8"><title>Informe ${escapeHtml(incident.code)} — Guaita31T</title>
  <style>
    body { font-family: system-ui, sans-serif; color: #0F172A; margin: 24px; }
    h1 { color: #C8102E; border-bottom: 2px solid #C8102E; padding-bottom: 8px; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; background: #F8FAFC; padding: 14px; border: 1px solid #CBD5E1; border-radius: 6px; margin-bottom: 18px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border: 1px solid #CBD5E1; padding: 8px; text-align: left; }
    th { background: #1B4332; color: #FFF; }
    .footer { margin-top: 24px; font-size: 11px; color: #475569; border-top: 1px solid #CBD5E1; padding-top: 8px; }
  </style></head><body>
    <h1>Guaita31T · Fitxa d'Incident ${escapeHtml(incident.code)}</h1>
    <div class="meta">
      <div><strong>Títol:</strong> ${escapeHtml(incident.title)}</div>
      <div><strong>Estat:</strong> ${escapeHtml(formatIncidentStatus(incident.status))}</div>
      <div><strong>Sector / Comarca:</strong> ${escapeHtml(incident.sectorId)} · ${escapeHtml(incident.comarca)}</div>
      <div><strong>Terme municipal estimat:</strong> ${escapeHtml(municipalityInfo?.municipality || '—')}</div>
      <div><strong>Unitat assignada:</strong> ${escapeHtml(incident.assigned_unit || 'Pendent')}</div>
      <div><strong>ETRS89 UTM 31T:</strong> ${escapeHtml(formatUtm31T(incident.calc_utm_x, incident.calc_utm_y))}</div>
      <div><strong>Incertesa (95%) / Tall:</strong> ${tri.converged ? `±${escapeHtml(incident.uncertainty_radius_m)} m · ${Number.isFinite(incident.max_cut_angle_deg) ? incident.max_cut_angle_deg.toFixed(1) : '—'}°` : 'Sense intersecció'}</div>
    </div>
    <p><strong>Observacions:</strong> ${escapeHtml(incident.notes || 'Sense observacions.')}</p>
    ${tri.converged ? `<p><strong>Enllaços:</strong> <a href="${escapeAttr(safeHttpUrl(links.icgcFocusMap))}">Topogràfic ICGC (punt exacte)</a> · <a href="${escapeAttr(safeHttpUrl(links.googleMapsDir))}">Ruta Google Maps</a></p>` : ''}
    <table>
      <thead><tr><th>Indicatiu</th><th>Rol</th><th>Estat</th><th>Origen UTM 31T</th><th>Rumb UTM</th><th>Residu</th><th>Hora</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div class="footer">© 2026 Lluís Calsina Pipó — Guaita31T v${APP_VERSION} · Generat el ${new Date().toLocaleString('ca-ES')}</div>
    <script>window.print();</script>
  </body></html>`);
  win.document.close();
}
