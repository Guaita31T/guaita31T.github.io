/**
 * @fileoverview Motor cartogràfic Leaflet amb capes oficials ICGC (Topogràfic i Ortofoto),
 * OpenStreetMap, catàleg de torres, lectura UTM 31T sota el cursor, raigs amb con d'error
 * angular i el·lipse d'incertesa 95%.
 * @project Guaita31T
 * @module map/map-engine
 * @version 2.6.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import {
  latLonToUtm31T,
  projectUtmPoint,
  utm31TToLatLon,
  buildErrorEllipsePolygon,
  formatUtm31T,
  ROLE_PROFILE
} from '../core/geo-math.js';
import { formatValidationStatus } from '../core/labels.js';
import { TOWERS_CATALOG } from '../data/towers-catalog.js';
import { renderOfflineRadar } from './offline-radar.js';

const RAY_LENGTH_M = 28000;

export class MapEngine {
  constructor() {
    this.map = null;
    this.baseLayers = {};
    this.activeBase = 'icgc_topo';
    this.towersLayer = null;
    this.incidentLayer = null;
    this.radarMode = false;
  }

  init(mapContainerId, radarContainerId, cursorHudId = 'map-cursor-utm') {
    this.mapContainerId = mapContainerId;
    this.radarContainerId = radarContainerId;
    this.cursorHudId = cursorHudId;
    if (this.map) {
      this.map.invalidateSize();
      return;
    }

    const container = document.getElementById(mapContainerId);
    if (!container || typeof L === 'undefined') return;

    this.map = L.map(container, { zoomControl: true }).setView([41.54, 2.02], 10);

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

    // Lectura en directe de coordenades ETRS89 UTM 31T sota el cursor
    this.map.on('mousemove', (ev) => {
      const hud = document.getElementById(this.cursorHudId);
      if (!hud) return;
      const utm = latLonToUtm31T(ev.latlng.lat, ev.latlng.lng);
      hud.textContent = `ETRS89 ${formatUtm31T(utm.utmX, utm.utmY)}`;
    });

    this.renderTowers();
  }

  setBaseLayer(key) {
    if (!this.map || !this.baseLayers[key]) return;
    this.setRadarMode(false);
    Object.values(this.baseLayers).forEach((layer) => this.map.removeLayer(layer));
    this.baseLayers[key].addTo(this.map);
    this.activeBase = key;
  }

  setRadarMode(enabled, incident = null, sightings = []) {
    this.radarMode = enabled;
    const mapEl = document.getElementById(this.mapContainerId);
    const radarEl = document.getElementById(this.radarContainerId);
    const hud = document.getElementById(this.cursorHudId);
    if (!mapEl || !radarEl) return;

    mapEl.classList.toggle('hidden', enabled);
    radarEl.classList.toggle('hidden', !enabled);
    if (hud) hud.classList.toggle('hidden', enabled);
    if (enabled) {
      renderOfflineRadar(radarEl, incident, sightings);
    } else if (this.map) {
      setTimeout(() => this.map.invalidateSize(), 60);
    }
  }

  renderTowers() {
    if (!this.towersLayer) return;
    this.towersLayer.clearLayers();
    for (const t of TOWERS_CATALOG) {
      L.circleMarker([t.lat, t.lon], {
        radius: 5,
        color: '#1B4332',
        weight: 2,
        fillColor: '#FFFFFF',
        fillOpacity: 1
      })
        .bindPopup(
          `<strong>${t.name}</strong> (${t.code})<br>${t.sectorName} · ${t.comarca}<br>${formatUtm31T(t.utm_x, t.utm_y)} · ${t.elevation_m} m`
        )
        .addTo(this.towersLayer);
    }
  }

  renderIncident(incident, sightings, fitBounds = false) {
    if (this.radarMode) {
      renderOfflineRadar(document.getElementById(this.radarContainerId), incident, sightings);
    }
    if (!this.map || !this.incidentLayer) return;

    this.incidentLayer.clearLayers();
    const boundsPoints = [];

    for (const s of sightings) {
      if (s.validation_status === 'descartada') continue;
      const profile = ROLE_PROFILE[s.observer_role] || ROLE_PROFILE.pvi;
      const sigma = Number(s.angular_sigma_deg ?? profile.angularSigmaDeg);

      const isPendingCitizen = s.observer_role === 'citizen' && s.validation_status === 'pendent';
      const color = s.is_outlier ? '#DC2626' : isPendingCitizen ? '#D97706' : '#1B4332';
      const opacity = isPendingCitizen ? 0.55 : 0.92;
      const dashArray = isPendingCitizen ? '7 6' : s.is_outlier ? '4 6' : null;

      const pLeftUtm = projectUtmPoint(s.origin_utm_x, s.origin_utm_y, s.azimuth_grid_deg - sigma, RAY_LENGTH_M);
      const pRightUtm = projectUtmPoint(s.origin_utm_x, s.origin_utm_y, s.azimuth_grid_deg + sigma, RAY_LENGTH_M);
      const pCenterUtm = projectUtmPoint(s.origin_utm_x, s.origin_utm_y, s.azimuth_grid_deg, RAY_LENGTH_M);

      const pLeft = utm31TToLatLon(pLeftUtm.utmX, pLeftUtm.utmY);
      const pRight = utm31TToLatLon(pRightUtm.utmX, pRightUtm.utmY);
      const pCenter = utm31TToLatLon(pCenterUtm.utmX, pCenterUtm.utmY);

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

      L.polyline(
        [
          [s.origin_lat, s.origin_lon],
          [pCenter.lat, pCenter.lon]
        ],
        { color, weight: isPendingCitizen ? 2 : 2.8, opacity, dashArray }
      ).addTo(this.incidentLayer);

      L.circleMarker([s.origin_lat, s.origin_lon], {
        radius: 6,
        color: '#FFFFFF',
        weight: 2,
        fillColor: color,
        fillOpacity: 1
      })
        .bindPopup(
          `<strong>${s.observer_callsign}</strong> (${profile.label})<br>
           Rumb UTM: <strong>${s.azimuth_grid_deg.toFixed(1)}°</strong> (±${sigma}°)<br>
           Estat: ${formatValidationStatus(s.validation_status)}${s.is_outlier ? ' · <b>OUTLIER</b>' : ''}<br>
           Origen: ${formatUtm31T(s.origin_utm_x, s.origin_utm_y)}`
        )
        .addTo(this.incidentLayer);

      boundsPoints.push([s.origin_lat, s.origin_lon]);
    }

    const tri = incident?.triangulation;
    if (tri?.converged) {
      const isPrelim = tri.isPreliminary;
      const strokeColor = isPrelim ? '#D97706' : '#C8102E';

      const ellipseCoords = buildErrorEllipsePolygon(tri.utmX, tri.utmY, tri.errorEllipse);
      if (ellipseCoords.length > 0) {
        L.polygon(ellipseCoords, {
          color: strokeColor,
          weight: 2.2,
          dashArray: isPrelim ? '8 6' : null,
          fillColor: strokeColor,
          fillOpacity: isPrelim ? 0.18 : 0.24
        }).addTo(this.incidentLayer);
      }

      L.circleMarker([tri.lat, tri.lon], {
        radius: 9,
        color: '#FFFFFF',
        weight: 3,
        fillColor: strokeColor,
        fillOpacity: 1
      })
        .bindPopup(
          `<strong>${isPrelim ? 'TRIANGULACIÓ PRELIMINAR (NO CONFIRMADA)' : 'TRIANGULACIÓ OFICIAL'}</strong><br>
           ${incident.title}<br>
           <strong>${formatUtm31T(tri.utmX, tri.utmY)}</strong><br>
           Incertesa 95%: ±${tri.uncertaintyRadiusM} m · Angle tall: ${tri.maxCutAngleDeg.toFixed(1)}°`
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
