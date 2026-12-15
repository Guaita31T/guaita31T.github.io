/**
 * @fileoverview Visor directe de focus triangulat sobre cartografia oficial ICGC (Topogràfic,
 * Ortofoto, Límits municipals i Cadastre). Adapta els botons entre ordinador (GPX + Codi QR)
 * i mòbil (obertura directa a OsmAnd/OruxMaps via geo: + GPS en directe).
 * @project Guaita31T
 * @module ui/focus-view
 * @version 3.3.1
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
 */

import { latLonToUtm31T, utmDistanceAndBearing, formatUtm31T } from '../core/geo-math.js';
import { startGpsWatch } from '../hardware/geo-sensor.js';
import { ICGC_LIMITS_WMS_URL, ICGC_LIMITS_WMS_LAYERS, CATASTRO_WMS_URL } from '../map/map-engine.js';
import { openQrModal } from '../utils/qr-svg.js';
import { escapeHtml, escapeAttr, safeHttpUrl } from '../utils/sanitize.js';
import { APP_VERSION } from '../config/supabase-config.js';
import { showToast } from '../app.js';

let focusMap = null;
let responderMarker = null;
let responderLine = null;

function isMobileDevice() {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
    (navigator.maxTouchPoints > 1 && window.innerWidth < 900);
}

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function downloadSingleFocusGpx({ lat, lon, radiusM, code, muni, utmText }) {
  const desc = `${code}${muni ? ` · ${muni}` : ''} | ETRS89 ${utmText}${radiusM > 0 ? ` (±${Math.round(radiusM)} m)` : ''}`;
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Guaita31T v${APP_VERSION}" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${escapeXml(`Guaita31T · ${code}`)}</name>
    <time>${new Date().toISOString()}</time>
  </metadata>
  <wpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}">
    <name>${escapeXml(`${code} FOCUS`)}</name>
    <desc>${escapeXml(desc)}</desc>
    <sym>Flag, Red</sym>
  </wpt>
</gpx>`;
  const blob = new Blob([gpx], { type: 'application/gpx+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${code.replace(/[^A-Za-z0-9_-]/g, '_')}.gpx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function parseFocusFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('focus');
  if (!raw) return null;

  const parts = raw.split(',').map((v) => Number(v.trim()));
  if (parts.length !== 2 || parts.some((n) => Number.isNaN(n))) return null;

  const [lat, lon] = parts;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;

  const radiusM = Math.max(0, Number(params.get('r') || 0)) || 0;
  const code = (params.get('c') || 'FOCUS').slice(0, 40);
  const muni = (params.get('m') || '').slice(0, 60);
  const mode = params.get('p') === '1' ? 'preliminary' : 'official';

  return { lat, lon, radiusM, code, muni, mode };
}

export function renderFocusView(focusData) {
  const container = document.getElementById('view-focus');
  if (!container || !focusData) return;

  const { lat, lon, radiusM, code, muni, mode } = focusData;
  const utm = latLonToUtm31T(lat, lon);
  const utmText = formatUtm31T(utm.utmX, utm.utmY);
  const isPrelim = mode === 'preliminary';
  const mobile = isMobileDevice();

  const gMapsDir = `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lon.toFixed(6)}`;
  const geoUri = `geo:${lat.toFixed(6)},${lon.toFixed(6)}?q=${lat.toFixed(6)},${lon.toFixed(6)}(${encodeURIComponent(code)})`;
  const vissirUrl = `https://visors.icgc.cat/vissir/#loc=17.50/${lat.toFixed(6)}/${lon.toFixed(6)}`;

  container.innerHTML = `
    <div class="focus-layout">
      <div class="focus-bar">
        <div class="focus-bar-info">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:1rem;">${escapeHtml(code)}</strong>
            <span class="pill ${isPrelim ? 'pill-warn' : 'pill-official'}">${isPrelim ? 'Preliminar' : 'Focus Oficial'}</span>
            ${muni ? `<span style="font-size:0.82rem;color:var(--forest-green);font-weight:700;">${escapeHtml(muni)}</span>` : ''}
          </div>
          <div class="focus-utm-line">
            ETRS89 <strong>${escapeHtml(utmText)}</strong>${radiusM > 0 ? ` · Incertesa ±${Math.round(radiusM)} m` : ''} · WGS84 ${lat.toFixed(5)}, ${lon.toFixed(5)}
          </div>
          <div id="focus-gps-dist" class="focus-gps-dist hidden"></div>
        </div>
        <div class="focus-bar-actions">
          <button id="focus-btn-gps" type="button" class="btn btn-forest btn-sm">La meva posició (GPS)</button>
          <a href="${escapeAttr(safeHttpUrl(gMapsDir))}" target="_blank" rel="noopener" class="btn btn-primary btn-sm">Ruta Google Maps</a>
          ${
            mobile
              ? `<a href="${escapeAttr(safeHttpUrl(geoUri, { allowGeo: true }))}" class="btn btn-amber btn-sm" title="Obrir punt a OsmAnd, OruxMaps o app GPS del mòbil">App GPS (OsmAnd)</a>`
              : ''
          }
          <button id="focus-btn-gpx" type="button" class="btn btn-amber btn-sm" title="Descarregar punt GPX per a OsmAnd, QGIS o Garmin">Descarregar GPX</button>
          <button id="focus-btn-qr" type="button" class="btn btn-secondary btn-sm" title="Escanejar amb un telèfon mòbil">Codi QR</button>
          <a href="${escapeAttr(safeHttpUrl(vissirUrl))}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">VISSIR ICGC</a>
          <button id="focus-btn-copy" type="button" class="btn btn-secondary btn-sm">Copiar UTM</button>
        </div>
      </div>

      <div class="focus-map-wrap">
        <div class="map-toolbar">
          <button class="btn btn-secondary btn-sm" data-focus-layer="icgc_topo">ICGC Topogràfic</button>
          <button class="btn btn-secondary btn-sm" data-focus-layer="icgc_orto">ICGC Ortofoto</button>
          <button class="btn btn-secondary btn-sm" data-focus-layer="osm">OSM</button>
          <label class="overlay-chip"><input type="checkbox" data-focus-overlay="icgc_limits" /> Límits ICGC</label>
          <label class="overlay-chip"><input type="checkbox" data-focus-overlay="catastro" /> Cadastre</label>
        </div>
        <div id="focus-map-canvas"></div>
      </div>
    </div>
  `;

  if (focusMap) {
    focusMap.remove();
    focusMap = null;
  }

  const mapEl = document.getElementById('focus-map-canvas');
  if (!mapEl || typeof L === 'undefined') return;

  focusMap = L.map(mapEl, { zoomControl: true }).setView([lat, lon], 16);

  const layers = {
    icgc_topo: L.tileLayer(
      'https://geoserveis.icgc.cat/icc_mapesmultibase/noutm/wmts/topo/GRID3857/{z}/{x}/{y}.png',
      { maxZoom: 18, attribution: '© Institut Cartogràfic i Geològic de Catalunya (ICGC)' }
    ),
    icgc_orto: L.tileLayer(
      'https://geoserveis.icgc.cat/icc_mapesmultibase/noutm/wmts/orto/GRID3857/{z}/{x}/{y}.png',
      { maxZoom: 18, attribution: '© ICGC Ortofoto' }
    ),
    osm: L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap'
    })
  };
  layers.icgc_topo.addTo(focusMap);

  const overlays = {
    icgc_limits: L.tileLayer.wms(ICGC_LIMITS_WMS_URL, {
      layers: ICGC_LIMITS_WMS_LAYERS,
      format: 'image/png',
      transparent: true,
      opacity: 0.88,
      attribution: '© ICGC Divisions Administratives'
    }),
    catastro: L.tileLayer.wms(CATASTRO_WMS_URL, {
      layers: 'Catastro',
      format: 'image/png',
      transparent: true,
      opacity: 0.72,
      maxZoom: 20,
      attribution: '© Dirección General del Catastro'
    })
  };

  const strokeColor = isPrelim ? '#D97706' : '#C8102E';

  if (radiusM > 0) {
    L.circle([lat, lon], {
      radius: radiusM,
      color: strokeColor,
      weight: 2.2,
      dashArray: isPrelim ? '8 6' : null,
      fillColor: strokeColor,
      fillOpacity: 0.2
    }).addTo(focusMap);
  }

  const pinIcon = L.divIcon({
    className: 'focus-pin-wrap',
    html: `<div class="focus-pin-dot" style="background:${strokeColor};"></div><div class="focus-pin-pulse" style="border-color:${strokeColor};"></div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14]
  });

  L.marker([lat, lon], { icon: pinIcon })
    .addTo(focusMap)
    .bindPopup(
      `<strong>${escapeHtml(code)}</strong>${muni ? ` · ${escapeHtml(muni)}` : ''}<br><strong>${escapeHtml(utmText)}</strong>${radiusM > 0 ? `<br>Incertesa 95%: ±${Math.round(radiusM)} m` : ''}`
    )
    .openPopup();

  container.querySelectorAll('[data-focus-layer]').forEach((btn) => {
    btn.onclick = () => {
      const key = btn.dataset.focusLayer;
      if (!layers[key]) return;
      Object.values(layers).forEach((l) => focusMap.removeLayer(l));
      layers[key].addTo(focusMap);
    };
  });

  container.querySelectorAll('[data-focus-overlay]').forEach((chk) => {
    chk.onchange = () => {
      const layer = overlays[chk.dataset.focusOverlay];
      if (!layer) return;
      if (chk.checked) layer.addTo(focusMap);
      else focusMap.removeLayer(layer);
    };
  });

  document.getElementById('focus-btn-gpx').onclick = () => {
    downloadSingleFocusGpx({ lat, lon, radiusM, code, muni, utmText });
    showToast(`Fitxer ${code}.gpx descarregat (OsmAnd / Garmin / QGIS).`);
  };

  document.getElementById('focus-btn-qr').onclick = () => {
    openQrModal({
      url: window.location.href,
      title: `Codi QR · ${code}`,
      subtitle: `ETRS89 ${utmText}${muni ? ` · ${muni}` : ''}`
    });
  };

  document.getElementById('focus-btn-copy').onclick = async () => {
    await navigator.clipboard?.writeText(`ETRS89 ${utmText}`).catch(() => {});
    showToast('Coordenades ETRS89 UTM 31T copiades.');
  };

  document.getElementById('focus-btn-gps').onclick = async () => {
    try {
      const fix = await startGpsWatch();
      const { distanceM, bearingDeg, bearingValid } = utmDistanceAndBearing(fix.utmX, fix.utmY, utm.utmX, utm.utmY);
      const distEl = document.getElementById('focus-gps-dist');
      if (distEl) {
        const distTxt = Number.isFinite(distanceM) ? `${(distanceM / 1000).toFixed(2)} km` : '—';
        const bearingTxt =
          bearingValid && Number.isFinite(bearingDeg) ? `${bearingDeg.toFixed(0)}° UTM` : '— (sobre el focus)';
        distEl.textContent = `Distància en línia recta al focus: ${distTxt} · Rumb ${bearingTxt} (±${fix.accuracyM} m GPS)`;
        distEl.classList.remove('hidden');
      }

      if (responderMarker) focusMap.removeLayer(responderMarker);
      if (responderLine) focusMap.removeLayer(responderLine);

      responderMarker = L.circleMarker([fix.lat, fix.lon], {
        radius: 7,
        color: '#FFFFFF',
        weight: 2.5,
        fillColor: '#2563EB',
        fillOpacity: 1
      })
        .bindPopup(`<strong>La teva posició</strong><br>${escapeHtml(formatUtm31T(fix.utmX, fix.utmY))}`)
        .addTo(focusMap);

      responderLine = L.polyline(
        [
          [fix.lat, fix.lon],
          [lat, lon]
        ],
        { color: '#2563EB', weight: 2, dashArray: '6 6', opacity: 0.85 }
      ).addTo(focusMap);

      focusMap.fitBounds(
        [
          [fix.lat, fix.lon],
          [lat, lon]
        ],
        { padding: [50, 50], maxZoom: 16 }
      );
    } catch (err) {
      showToast(err.message);
    }
  };
}
