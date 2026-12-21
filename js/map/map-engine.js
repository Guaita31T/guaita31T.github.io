/**
 * @fileoverview Motor cartogràfic Leaflet v2.9.0 amb capes oficials ICGC (Topogràfic, Ortofoto
 * i Divisions Administratives WMS), Cadastre WMS, catàleg dinàmic de torres, mesurador tàctic
 * de distància i rumb UTM, selector de punt al mapa, raigs i el·lipse d'incertesa al 95%.
 * @project Guaita31T
 * @module map/map-engine
 * @version 3.4.2
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import {
  latLonToUtm31T,
  utmDistanceAndBearing,
  projectUtmPoint,
  utm31TToLatLon,
  buildErrorEllipsePolygon,
  formatUtm31T,
  ROLE_PROFILE
} from '../core/geo-math.js';
import { formatValidationStatus } from '../core/labels.js';
import { getActiveTowers } from '../core/state.js';
import { renderOfflineRadar } from './offline-radar.js';
import { terrain3dEngine } from './terrain-3d.js';
import { escapeHtml } from '../utils/sanitize.js';

const RAY_LENGTH_M = 28000;
const MAX_RAY_LENGTH_M = 72000;

function isFiniteLatLon(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

export const ICGC_LIMITS_WMS_URL =
  'https://geoserveis.icgc.cat/servei/catalunya/divisions-administratives/wms';
export const ICGC_LIMITS_WMS_LAYERS = [
  'divisions_administratives_comarques_250000',
  'divisions_administratives_comarques_100000',
  'divisions_administratives_comarques_50000',
  'divisions_administratives_comarques_5000',
  'divisions_administratives_municipis_250000',
  'divisions_administratives_municipis_100000',
  'divisions_administratives_municipis_50000',
  'divisions_administratives_municipis_5000',
  'divisions_administratives_capsdemunicipi_capmunicipi',
  'divisions_administratives_capsdemunicipi_capcomarca'
].join(',');

export const CATASTRO_WMS_URL =
  'https://ovc.catastro.meh.es/Cartografia/WMS/ServidorWMS.aspx';

export class MapEngine {
  constructor() {
    this.map = null;
    this.baseLayers = {};
    this.overlayLayers = {};
    this.overlayState = { towers: true, icgc_limits: false, catastro: false };
    this.activeBase = 'icgc_topo';
    this.towersLayer = null;
    this.incidentLayer = null;
    this.measureLayer = null;
    this.radarMode = false;
    this.mode3d = false;
    this.map3dContainerId = 'map-3d-canvas';
    this.onViewModeChange = null;

    this.measureActive = false;
    this.measurePoints = [];
    this.onMeasureUpdate = null;

    this.pickCallback = null;
    this.pickCancelCallback = null;
  }

  init(mapContainerId, radarContainerId, cursorHudId = 'map-cursor-utm', map3dContainerId = 'map-3d-canvas') {
    this.mapContainerId = mapContainerId;
    this.radarContainerId = radarContainerId;
    this.cursorHudId = cursorHudId;
    this.map3dContainerId = map3dContainerId;
    if (this.map) {
      this.map.invalidateSize();
      return;
    }

    const container = document.getElementById(mapContainerId);
    if (!container) return;
    if (typeof L === 'undefined') {
      container.innerHTML =
        '<div style="display:grid;place-items:center;height:100%;padding:20px;text-align:center;color:var(--text-muted);font-size:0.86rem;font-weight:700;">Motor de mapa Leaflet no disponible offline. Fes servir el botó «Radar Offline SVG» per operar sense cobertura.</div>';
      return;
    }

    try {
      this.map = L.map(container, { zoomControl: true }).setView([41.54, 2.02], 10);
    } catch (err) {
      console.warn('[MapEngine] Error inicialitzant Leaflet, disponible Radar Offline SVG:', err?.message || err);
      this.map = null;
      return;
    }

    this.baseLayers = {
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

    this.baseLayers.icgc_topo.addTo(this.map);

    this.towersLayer = L.layerGroup().addTo(this.map);
    this.incidentLayer = L.layerGroup().addTo(this.map);
    this.measureLayer = L.layerGroup().addTo(this.map);

    this.overlayLayers = {
      towers: this.towersLayer,
      icgc_limits: L.tileLayer.wms(ICGC_LIMITS_WMS_URL, {
        layers: ICGC_LIMITS_WMS_LAYERS,
        format: 'image/png',
        transparent: true,
        opacity: 0.88,
        zIndex: 420,
        attribution: '© ICGC Divisions Administratives'
      }),
      catastro: L.tileLayer.wms(CATASTRO_WMS_URL, {
        layers: 'Catastro',
        format: 'image/png',
        transparent: true,
        opacity: 0.72,
        maxZoom: 20,
        zIndex: 430,
        attribution: '© Dirección General del Catastro'
      })
    };

    this.map.on('mousemove', (ev) => {
      const hud = document.getElementById(this.cursorHudId);
      if (!hud) return;
      const utm = latLonToUtm31T(ev.latlng.lat, ev.latlng.lng);
      hud.textContent = `ETRS89 ${formatUtm31T(utm.utmX, utm.utmY)}`;
    });

    this.map.on('click', (ev) => this.handleMapClick(ev));

    this.renderTowers();
  }

  notifyViewMode() {
    if (typeof this.onViewModeChange === 'function') {
      this.onViewModeChange({
        radarMode: this.radarMode,
        mode3d: this.mode3d,
        activeBase: this.mode3d ? terrain3dEngine.baseLayerKey : this.activeBase
      });
    }
  }

  setBaseLayer(key) {
    if (this.mode3d) {
      terrain3dEngine.setBaseLayer(key);
      this.notifyViewMode();
      return;
    }
    if (!this.map || !this.baseLayers[key]) return;
    this.setRadarMode(false);
    Object.values(this.baseLayers).forEach((layer) => this.map.removeLayer(layer));
    this.baseLayers[key].addTo(this.map);
    this.activeBase = key;
    this.notifyViewMode();
  }

  toggleOverlay(key, enabled) {
    this.overlayState[key] = Boolean(enabled);
    if (key === 'towers') {
      terrain3dEngine.setTowersVisible(enabled);
    }
    if (!this.map || !this.overlayLayers[key]) return;
    if (enabled) {
      if (!this.map.hasLayer(this.overlayLayers[key])) {
        this.overlayLayers[key].addTo(this.map);
      }
    } else if (this.map.hasLayer(this.overlayLayers[key])) {
      this.map.removeLayer(this.overlayLayers[key]);
    }
  }

  getOverlayState() {
    return { ...this.overlayState };
  }

  async set3dMode(enabled, incident = null, sightings = []) {
    const mapEl = document.getElementById(this.mapContainerId);
    const radarEl = document.getElementById(this.radarContainerId);
    const map3dEl = document.getElementById(this.map3dContainerId);
    const hud = document.getElementById(this.cursorHudId);
    if (!mapEl || !map3dEl) return false;

    if (!enabled) {
      this.mode3d = false;
      terrain3dEngine.stopOrbit();
      map3dEl.classList.add('hidden');
      if (!this.radarMode) {
        mapEl.classList.remove('hidden');
        if (hud) hud.classList.remove('hidden');
        if (this.map) setTimeout(() => this.map.invalidateSize(), 60);
      }
      this.notifyViewMode();
      return false;
    }

    this.radarMode = false;
    this.stopMeasureMode();
    this.cancelPointPick();
    this.mode3d = true;

    mapEl.classList.add('hidden');
    if (radarEl) radarEl.classList.add('hidden');
    map3dEl.classList.remove('hidden');
    if (hud) hud.classList.remove('hidden');
    this.notifyViewMode();

    const ok = await terrain3dEngine.ensureInitialized(this.map3dContainerId, this.cursorHudId, () => {
      this.set3dMode(false);
    });
    if (ok && this.mode3d) {
      terrain3dEngine.setTowersVisible(this.overlayState.towers !== false);
      terrain3dEngine.renderIncident(incident, sightings, true);
      terrain3dEngine.resize();
    }
    this.notifyViewMode();
    return ok;
  }

  setRadarMode(enabled, incident = null, sightings = []) {
    if (enabled && this.mode3d) {
      this.mode3d = false;
      terrain3dEngine.stopOrbit();
      document.getElementById(this.map3dContainerId)?.classList.add('hidden');
    }
    this.radarMode = enabled;
    const mapEl = document.getElementById(this.mapContainerId);
    const radarEl = document.getElementById(this.radarContainerId);
    const hud = document.getElementById(this.cursorHudId);
    if (!mapEl || !radarEl) return;

    mapEl.classList.toggle('hidden', enabled || this.mode3d);
    radarEl.classList.toggle('hidden', !enabled);
    if (hud) hud.classList.toggle('hidden', enabled);
    if (enabled) {
      renderOfflineRadar(radarEl, incident, sightings);
    } else if (!this.mode3d && this.map) {
      setTimeout(() => this.map.invalidateSize(), 60);
    }
    this.notifyViewMode();
  }

  /* ---- Selector de punt al mapa (per + Visual Ràdio o Gestor de Torres) ---- */
  startPointPick(onPick, onCancel = null) {
    if (!this.map) return;
    if (this.mode3d) this.set3dMode(false);
    this.setRadarMode(false);
    this.stopMeasureMode();
    this.pickCallback = onPick;
    this.pickCancelCallback = onCancel;
    this.map.getContainer().style.cursor = 'crosshair';
  }

  cancelPointPick() {
    const cancelCb = this.pickCancelCallback;
    this.pickCallback = null;
    this.pickCancelCallback = null;
    if (this.map) this.map.getContainer().style.cursor = '';
    if (typeof cancelCb === 'function') cancelCb();
  }

  /* ---- Mesurador tàctic (Regle de 2 clics: distància i rumb UTM) ---- */
  toggleMeasureMode(onUpdate = null) {
    if (this.measureActive) {
      this.stopMeasureMode();
      return false;
    }
    if (this.mode3d) this.set3dMode(false);
    this.setRadarMode(false);
    this.cancelPointPick();
    this.measureActive = true;
    this.measurePoints = [];
    this.onMeasureUpdate = onUpdate;
    if (this.measureLayer) this.measureLayer.clearLayers();
    if (this.map) this.map.getContainer().style.cursor = 'crosshair';
    if (typeof this.onMeasureUpdate === 'function') {
      this.onMeasureUpdate({ active: true, step: 0 });
    }
    return true;
  }

  clearMeasurement() {
    this.measurePoints = [];
    if (this.measureLayer) this.measureLayer.clearLayers();
    if (typeof this.onMeasureUpdate === 'function') {
      this.onMeasureUpdate({ active: this.measureActive, step: 0 });
    }
  }

  stopMeasureMode() {
    this.measureActive = false;
    this.measurePoints = [];
    if (this.measureLayer) this.measureLayer.clearLayers();
    if (this.map) this.map.getContainer().style.cursor = '';
    if (typeof this.onMeasureUpdate === 'function') {
      this.onMeasureUpdate({ active: false, step: 0 });
    }
  }

  handleMapClick(ev) {
    const lat = ev.latlng.lat;
    const lon = ev.latlng.lng;
    if (!isFiniteLatLon(lat, lon)) return;
    const utm = latLonToUtm31T(lat, lon);
    if (!Number.isFinite(utm.utmX) || !Number.isFinite(utm.utmY)) return;
    const pt = {
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
      utmX: Number(utm.utmX.toFixed(1)),
      utmY: Number(utm.utmY.toFixed(1))
    };

    if (this.pickCallback) {
      const cb = this.pickCallback;
      this.pickCallback = null;
      this.pickCancelCallback = null;
      if (this.map) this.map.getContainer().style.cursor = '';
      cb(pt);
      return;
    }

    if (!this.measureActive || !this.measureLayer) return;

    if (this.measurePoints.length >= 2) {
      this.measurePoints = [];
      this.measureLayer.clearLayers();
    }

    this.measurePoints.push(pt);

    L.circleMarker([pt.lat, pt.lon], {
      radius: 6,
      color: '#FFFFFF',
      weight: 2,
      fillColor: '#2563EB',
      fillOpacity: 1
    })
      .bindTooltip(this.measurePoints.length === 1 ? 'Punt A' : 'Punt B', { direction: 'top' })
      .addTo(this.measureLayer);

    if (this.measurePoints.length === 1) {
      if (typeof this.onMeasureUpdate === 'function') {
        this.onMeasureUpdate({ active: true, step: 1, pointA: pt });
      }
      return;
    }

    const [a, b] = this.measurePoints;
    if (!isFiniteLatLon(a.lat, a.lon) || !isFiniteLatLon(b.lat, b.lon)) return;
    const { distanceM, bearingDeg, bearingValid } = utmDistanceAndBearing(a.utmX, a.utmY, b.utmX, b.utmY);
    if (!Number.isFinite(distanceM)) return;
    const validBearing = bearingValid && Number.isFinite(bearingDeg);
    const backBearingDeg = validBearing ? (bearingDeg + 180) % 360 : NaN;
    const distLabel = distanceM >= 1000 ? `${(distanceM / 1000).toFixed(2)} km` : `${Math.round(distanceM)} m`;
    const tooltipTxt = validBearing ? `${distLabel} · ${bearingDeg.toFixed(1)}° UTM` : `${distLabel} · —`;

    const line = L.polyline(
      [
        [a.lat, a.lon],
        [b.lat, b.lon]
      ],
      { color: '#2563EB', weight: 3, dashArray: '8 6', opacity: 0.95 }
    ).addTo(this.measureLayer);

    line
      .bindTooltip(escapeHtml(tooltipTxt), {
        permanent: true,
        direction: 'center',
        className: 'measure-tooltip'
      })
      .openTooltip();

    if (typeof this.onMeasureUpdate === 'function') {
      this.onMeasureUpdate({
        active: true,
        step: 2,
        pointA: a,
        pointB: b,
        distanceM,
        distLabel,
        bearingAB: bearingDeg,
        bearingBA: backBearingDeg
      });
    }
  }

  renderTowers() {
    if (this.mode3d) terrain3dEngine.renderTowers();
    if (!this.towersLayer) return;
    this.towersLayer.clearLayers();
    const towers = getActiveTowers();
    for (const t of towers) {
      if (!t || !isFiniteLatLon(t.lat, t.lon)) continue;
      L.circleMarker([t.lat, t.lon], {
        radius: 5,
        color: '#1B4332',
        weight: 2,
        fillColor: '#FFFFFF',
        fillOpacity: 1
      })
        .bindPopup(
          `<strong>${escapeHtml(t.name)}</strong> (${escapeHtml(t.code)})<br>${escapeHtml(t.sectorName)} · ${escapeHtml(t.comarca)}<br>${escapeHtml(formatUtm31T(t.utm_x, t.utm_y))} · ${escapeHtml(t.elevation_m)} m`
        )
        .addTo(this.towersLayer);
    }
  }

  renderIncident(incident, sightings, fitBounds = false) {
    if (this.radarMode) {
      renderOfflineRadar(document.getElementById(this.radarContainerId), incident, sightings);
    }
    if (this.mode3d) {
      terrain3dEngine.renderIncident(incident, sightings, fitBounds);
    }
    if (!this.map || !this.incidentLayer) return;

    this.incidentLayer.clearLayers();
    const boundsPoints = [];
    const tri = incident?.triangulation;
    const hasConvergedFocus = Boolean(
      tri?.converged &&
      Number.isFinite(tri.utmX) &&
      Number.isFinite(tri.utmY)
    );

    for (const s of sightings || []) {
      if (!s || s.validation_status === 'descartada') continue;
      if (
        !isFiniteLatLon(s.origin_lat, s.origin_lon) ||
        !Number.isFinite(s.origin_utm_x) ||
        !Number.isFinite(s.origin_utm_y) ||
        !Number.isFinite(s.azimuth_grid_deg)
      ) {
        continue;
      }

      const profile = ROLE_PROFILE[s.observer_role] || ROLE_PROFILE.pvi;
      const rawSigma = Number(s.angular_sigma_deg ?? profile.angularSigmaDeg);
      const sigma = Number.isFinite(rawSigma) && rawSigma > 0 ? Math.min(30, rawSigma) : profile.angularSigmaDeg;

      const isPendingCitizen = s.observer_role === 'citizen' && s.validation_status === 'pendent';
      const color = s.is_outlier ? '#DC2626' : isPendingCitizen ? '#D97706' : '#1B4332';
      const opacity = isPendingCitizen ? 0.55 : 0.92;
      const dashArray = isPendingCitizen ? '7 6' : s.is_outlier ? '4 6' : null;

      let rayLengthM = RAY_LENGTH_M;
      if (hasConvergedFocus) {
        const distToFocus = Math.hypot(tri.utmX - s.origin_utm_x, tri.utmY - s.origin_utm_y);
        if (Number.isFinite(distToFocus) && distToFocus > 0) {
          rayLengthM = Math.min(MAX_RAY_LENGTH_M, Math.max(RAY_LENGTH_M, distToFocus * 1.15));
        }
      }

      const pLeftUtm = projectUtmPoint(s.origin_utm_x, s.origin_utm_y, s.azimuth_grid_deg - sigma, rayLengthM);
      const pRightUtm = projectUtmPoint(s.origin_utm_x, s.origin_utm_y, s.azimuth_grid_deg + sigma, rayLengthM);
      const pCenterUtm = projectUtmPoint(s.origin_utm_x, s.origin_utm_y, s.azimuth_grid_deg, rayLengthM);

      const pLeft = utm31TToLatLon(pLeftUtm.utmX, pLeftUtm.utmY);
      const pRight = utm31TToLatLon(pRightUtm.utmX, pRightUtm.utmY);
      const pCenter = utm31TToLatLon(pCenterUtm.utmX, pCenterUtm.utmY);

      if (isFiniteLatLon(pLeft.lat, pLeft.lon) && isFiniteLatLon(pRight.lat, pRight.lon)) {
        L.polygon(
          [
            [s.origin_lat, s.origin_lon],
            [pLeft.lat, pLeft.lon],
            [pRight.lat, pRight.lon]
          ],
          {
            color: 'transparent',
            fillColor: color,
            fillOpacity: isPendingCitizen ? 0.06 : 0.1
          }
        ).addTo(this.incidentLayer);
      }

      if (isFiniteLatLon(pCenter.lat, pCenter.lon)) {
        L.polyline(
          [
            [s.origin_lat, s.origin_lon],
            [pCenter.lat, pCenter.lon]
          ],
          { color, weight: isPendingCitizen ? 2 : 2.8, opacity, dashArray }
        ).addTo(this.incidentLayer);
      }

      L.circleMarker([s.origin_lat, s.origin_lon], {
        radius: 6,
        color: '#FFFFFF',
        weight: 2,
        fillColor: color,
        fillOpacity: 1
      })
        .bindPopup(
          `<strong>${escapeHtml(s.observer_callsign)}</strong> (${escapeHtml(profile.label)})<br>
           Rumb UTM: <strong>${s.azimuth_grid_deg.toFixed(1)}°</strong> (±${sigma}°)<br>
           Estat: ${escapeHtml(formatValidationStatus(s.validation_status))}${s.is_outlier ? ' · <b>OUTLIER</b>' : ''}<br>
           Origen: ${escapeHtml(formatUtm31T(s.origin_utm_x, s.origin_utm_y))}`
        )
        .addTo(this.incidentLayer);

      boundsPoints.push([s.origin_lat, s.origin_lon]);
    }

    if (
      tri?.converged &&
      isFiniteLatLon(tri.lat, tri.lon) &&
      Number.isFinite(tri.utmX) &&
      Number.isFinite(tri.utmY)
    ) {
      const isPrelim = tri.isPreliminary;
      const strokeColor = isPrelim ? '#D97706' : '#C8102E';

      const ellipseCoords = buildErrorEllipsePolygon(tri.utmX, tri.utmY, tri.errorEllipse).filter(
        ([eLat, eLon]) => isFiniteLatLon(eLat, eLon)
      );
      if (ellipseCoords.length >= 3) {
        L.polygon(ellipseCoords, {
          color: strokeColor,
          weight: 2.2,
          dashArray: isPrelim ? '8 6' : null,
          fillColor: strokeColor,
          fillOpacity: isPrelim ? 0.18 : 0.24
        }).addTo(this.incidentLayer);
      }

      const cutTxt = Number.isFinite(tri.maxCutAngleDeg) ? `${tri.maxCutAngleDeg.toFixed(1)}°` : '—';
      const uncTxt = Number.isFinite(tri.uncertaintyRadiusM) ? `±${tri.uncertaintyRadiusM} m` : '—';

      const beaconIcon = L.divIcon({
        className: 'map-focus-beacon',
        html: `<div class="map-focus-ring" style="border-color:${strokeColor};"></div><div class="map-focus-ring map-focus-ring-2" style="border-color:${strokeColor};"></div><div class="map-focus-core" style="background:${strokeColor};"></div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14]
      });

      L.marker([tri.lat, tri.lon], { icon: beaconIcon, zIndexOffset: 900 })
        .bindPopup(
          `<strong>${isPrelim ? 'TRIANGULACIÓ PRELIMINAR (NO CONFIRMADA)' : 'TRIANGULACIÓ OFICIAL'}</strong><br>
           ${escapeHtml(incident.title)}<br>
           <strong>${escapeHtml(formatUtm31T(tri.utmX, tri.utmY))}</strong><br>
           Incertesa 95%: ${escapeHtml(uncTxt)} · Angle tall: ${escapeHtml(cutTxt)}`
        )
        .addTo(this.incidentLayer);

      boundsPoints.push([tri.lat, tri.lon]);
    }

    if (fitBounds && boundsPoints.length > 0) {
      this.map.fitBounds(boundsPoints, { padding: [40, 40], maxZoom: 13 });
    }
  }
}

export const mapEngine = new MapEngine();
