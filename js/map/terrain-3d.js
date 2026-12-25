/**
 * @fileoverview Motor de Vista 3D Tàctica per a Coordinació (MapLibre GL JS en local ./vendor/maplibre/):
 * - Relleu 3D real (DEM Terrarium + hillshade) amb capes oficials ICGC Ortofoto, ICGC Topogràfic i OSM.
 * - Projecció sobre el terreny dels cons d'incertesa, raigs, el·lipse d'error al 95%, torres i balisa de focus.
 * - Punt de vista directe des de cada torre/observador cap al focus triangulat, exageració de relleu i òrbita 360°.
 * - Lectura en directe de coordenades ETRS89 UTM 31T i cota aproximada del terreny (m).
 * - Càrrega diferida (lazy load) 100% local sense CDN extern i degradació segura si falta WebGL o ./vendor/maplibre/.
 * @project Guaita31T
 * @module map/terrain-3d
 * @version 3.5.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import {
  latLonToUtm31T,
  utm31TToLatLon,
  utmDistanceAndBearing,
  projectUtmPoint,
  buildErrorEllipsePolygon,
  formatUtm31T,
  ROLE_PROFILE
} from '../core/geo-math.js';
import { formatValidationStatus } from '../core/labels.js';
import { getActiveTowers } from '../core/state.js';
import { escapeHtml, escapeAttr } from '../utils/sanitize.js';

const RAY_LENGTH_M = 28000;
const MAX_RAY_LENGTH_M = 72000;
const MAPLIBRE_JS_URL = './vendor/maplibre/maplibre-gl.js';
const MAPLIBRE_CSS_URL = './vendor/maplibre/maplibre-gl.css';

export const TERRAIN_DEM_TILES = [
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
];

export const TERRAIN_3D_BASE_LAYERS = {
  icgc_orto: {
    label: 'ICGC Orto',
    tiles: ['https://geoserveis.icgc.cat/icc_mapesmultibase/noutm/wmts/orto/GRID3857/{z}/{x}/{y}.png'],
    attribution: '© Institut Cartogràfic i Geològic de Catalunya (ICGC) · Ortofoto',
    maxzoom: 18
  },
  icgc_topo: {
    label: 'ICGC Topo',
    tiles: ['https://geoserveis.icgc.cat/icc_mapesmultibase/noutm/wmts/topo/GRID3857/{z}/{x}/{y}.png'],
    attribution: '© Institut Cartogràfic i Geològic de Catalunya (ICGC) · Topogràfic',
    maxzoom: 18
  },
  osm: {
    label: 'OSM',
    tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    attribution: '© OpenStreetMap contributors',
    maxzoom: 19
  }
};

function isFiniteLatLon(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

export function isWebGlSupported() {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl'))
    );
  } catch {
    return false;
  }
}

/**
 * Construeix els FeatureCollections GeoJSON (cons, raigs, el·lipse 95% i torres) per a MapLibre GL JS.
 * Funció pura exportada també per a tests unitaris.
 */
export function buildIncident3dGeoJson(incident = null, sightings = [], towers = []) {
  const coneFeatures = [];
  const rayFeatures = [];
  const ellipseFeatures = [];
  const towerFeatures = [];
  const activeObservers = [];

  for (const t of towers || []) {
    if (!t || !isFiniteLatLon(t.lat, t.lon)) continue;
    towerFeatures.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [t.lon, t.lat] },
      properties: {
        id: t.id || t.code,
        code: t.code || 'TORRE',
        name: t.name || t.code || 'Torre',
        sectorName: t.sectorName || t.sector_id || '',
        comarca: t.comarca || '',
        elevation_m: Number.isFinite(Number(t.elevation_m)) ? Math.round(Number(t.elevation_m)) : 0,
        utmLabel: Number.isFinite(t.utm_x) && Number.isFinite(t.utm_y) ? formatUtm31T(t.utm_x, t.utm_y) : ''
      }
    });
  }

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
    const isOutlier = Boolean(s.is_outlier);
    const color = isOutlier ? '#DC2626' : isPendingCitizen ? '#D97706' : '#22C55E';
    const dashed = isPendingCitizen || isOutlier;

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
      coneFeatures.push({
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [s.origin_lon, s.origin_lat],
              [pLeft.lon, pLeft.lat],
              [pRight.lon, pRight.lat],
              [s.origin_lon, s.origin_lat]
            ]
          ]
        },
        properties: {
          color,
          opacity: isPendingCitizen ? 0.08 : 0.14
        }
      });
    }

    if (isFiniteLatLon(pCenter.lat, pCenter.lon)) {
      rayFeatures.push({
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: [
            [s.origin_lon, s.origin_lat],
            [pCenter.lon, pCenter.lat]
          ]
        },
        properties: {
          color,
          dashed: dashed ? 1 : 0,
          width: isPendingCitizen ? 2.2 : 3.2,
          opacity: isPendingCitizen ? 0.72 : 0.96
        }
      });
    }

    activeObservers.push({
      id: s.id,
      callsign: s.observer_callsign || 'UNITAT',
      roleLabel: profile.label,
      lat: s.origin_lat,
      lon: s.origin_lon,
      utmX: s.origin_utm_x,
      utmY: s.origin_utm_y,
      azimuthGridDeg: s.azimuth_grid_deg,
      sigmaDeg: sigma,
      validationStatus: s.validation_status,
      isOutlier,
      color
    });
  }

  let focus = null;
  if (
    tri?.converged &&
    isFiniteLatLon(tri.lat, tri.lon) &&
    Number.isFinite(tri.utmX) &&
    Number.isFinite(tri.utmY)
  ) {
    const isPrelim = Boolean(tri.isPreliminary);
    const strokeColor = isPrelim ? '#F59E0B' : '#E11D48';
    const rawPoly = buildErrorEllipsePolygon(tri.utmX, tri.utmY, tri.errorEllipse).filter(
      ([eLat, eLon]) => isFiniteLatLon(eLat, eLon)
    );
    if (rawPoly.length >= 3) {
      const ring = rawPoly.map(([eLat, eLon]) => [eLon, eLat]);
      ring.push(ring[0]);
      ellipseFeatures.push({
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [ring]
        },
        properties: {
          color: strokeColor,
          isPrelim: isPrelim ? 1 : 0,
          fillOpacity: isPrelim ? 0.2 : 0.26
        }
      });
    }
    focus = {
      lat: tri.lat,
      lon: tri.lon,
      utmX: tri.utmX,
      utmY: tri.utmY,
      isPrelim,
      color: strokeColor,
      uncertaintyRadiusM: tri.uncertaintyRadiusM,
      maxCutAngleDeg: tri.maxCutAngleDeg
    };
  }

  return {
    cones: { type: 'FeatureCollection', features: coneFeatures },
    rays: { type: 'FeatureCollection', features: rayFeatures },
    ellipse: { type: 'FeatureCollection', features: ellipseFeatures },
    towers: { type: 'FeatureCollection', features: towerFeatures },
    observers: activeObservers,
    focus
  };
}

/**
 * Calcula els paràmetres de càmera 3D per situar la vista darrere d'un observador o torre
 * mirant directament al llarg del seu azimut cap al focus triangulat (o cap al seu rumb UTM).
 */
export function computeTowerLookCamera(observer, focus = null) {
  if (!observer || !Number.isFinite(observer.utmX) || !Number.isFinite(observer.utmY)) {
    return null;
  }

  let bearingDeg = Number.isFinite(observer.azimuthGridDeg) ? observer.azimuthGridDeg : 0;
  let targetLat = observer.lat;
  let targetLon = observer.lon;
  let zoom = 12.6;

  if (focus && Number.isFinite(focus.utmX) && Number.isFinite(focus.utmY)) {
    const res = utmDistanceAndBearing(observer.utmX, observer.utmY, focus.utmX, focus.utmY);
    if (res.bearingValid && Number.isFinite(res.bearingDeg)) {
      bearingDeg = res.bearingDeg;
    }
    // Centre de la càmera al ~38% del camí entre la torre i el focus perquè surtin tots dos en perspectiva
    const midX = observer.utmX + (focus.utmX - observer.utmX) * 0.38;
    const midY = observer.utmY + (focus.utmY - observer.utmY) * 0.38;
    const midLL = utm31TToLatLon(midX, midY);
    if (isFiniteLatLon(midLL.lat, midLL.lon)) {
      targetLat = midLL.lat;
      targetLon = midLL.lon;
    }
    const distKm = (res.distanceM || 4000) / 1000;
    zoom = distKm > 16 ? 11.4 : distKm > 9 ? 12.1 : distKm > 4 ? 12.9 : 13.7;
  } else {
    const ahead = projectUtmPoint(observer.utmX, observer.utmY, bearingDeg, 2200);
    const aheadLL = utm31TToLatLon(ahead.utmX, ahead.utmY);
    if (isFiniteLatLon(aheadLL.lat, aheadLL.lon)) {
      targetLat = aheadLL.lat;
      targetLon = aheadLL.lon;
    }
  }

  return {
    center: [targetLon, targetLat],
    bearing: Number((((bearingDeg % 360) + 360) % 360).toFixed(1)),
    pitch: 72,
    zoom
  };
}

let mapLibreLoadPromise = null;

function ensureMapLibreLoaded() {
  if (typeof window !== 'undefined' && window.maplibregl) {
    return Promise.resolve(window.maplibregl);
  }
  if (mapLibreLoadPromise) return mapLibreLoadPromise;

  mapLibreLoadPromise = new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('ENTORN_SENSE_DOM'));
      return;
    }

    if (!document.querySelector('link[data-guaita-maplibre="css"]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = MAPLIBRE_CSS_URL;
      link.setAttribute('data-guaita-maplibre', 'css');
      document.head.appendChild(link);
    }

    const existingScript = document.querySelector('script[data-guaita-maplibre="js"]');
    if (existingScript) {
      existingScript.addEventListener('load', () =>
        window.maplibregl ? resolve(window.maplibregl) : reject(new Error('MAPLIBRE_MISSING'))
      );
      existingScript.addEventListener('error', () => reject(new Error('MAPLIBRE_MISSING')));
      return;
    }

    const script = document.createElement('script');
    script.src = MAPLIBRE_JS_URL;
    script.async = true;
    script.setAttribute('data-guaita-maplibre', 'js');
    script.onload = () => {
      if (window.maplibregl) {
        resolve(window.maplibregl);
      } else {
        mapLibreLoadPromise = null;
        reject(new Error('MAPLIBRE_MISSING'));
      }
    };
    script.onerror = () => {
      script.remove();
      mapLibreLoadPromise = null;
      reject(new Error('MAPLIBRE_MISSING'));
    };
    document.head.appendChild(script);
  });

  return mapLibreLoadPromise;
}

class Terrain3dEngine {
  constructor() {
    this.map = null;
    this.ready = false;
    this.containerId = null;
    this.cursorHudId = null;
    this.baseLayerKey = 'icgc_orto';
    this.towersVisible = true;
    this.exaggeration = 1.4;
    this.orbitActive = false;
    this.orbitFrameId = null;
    this.lastIncident = null;
    this.lastSightings = [];
    this.lastGeo = null;
    this.domMarkers = [];
    this.onExitRequest = null;
  }

  buildStyleJson() {
    const sources = {
      terrain_dem: {
        type: 'raster-dem',
        tiles: TERRAIN_DEM_TILES,
        tileSize: 256,
        encoding: 'terrarium',
        maxzoom: 15,
        attribution: 'Relleu 3D: Mapzen / AWS Open Data Terrarium DEM'
      },
      hillshade_dem: {
        type: 'raster-dem',
        tiles: TERRAIN_DEM_TILES,
        tileSize: 256,
        encoding: 'terrarium',
        maxzoom: 15
      },
      g31t_cones: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      g31t_rays: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      g31t_ellipse: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      g31t_towers: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }
    };

    const layers = [];

    for (const [key, cfg] of Object.entries(TERRAIN_3D_BASE_LAYERS)) {
      sources[`base_${key}`] = {
        type: 'raster',
        tiles: cfg.tiles,
        tileSize: 256,
        maxzoom: cfg.maxzoom,
        attribution: cfg.attribution
      };
      layers.push({
        id: `layer_base_${key}`,
        type: 'raster',
        source: `base_${key}`,
        layout: {
          visibility: key === this.baseLayerKey ? 'visible' : 'none'
        }
      });
    }

    layers.push(
      {
        id: 'layer_hillshade',
        type: 'hillshade',
        source: 'hillshade_dem',
        paint: {
          'hillshade-exaggeration': 0.28,
          'hillshade-shadow-color': '#0F172A',
          'hillshade-highlight-color': '#FFFFFF',
          'hillshade-accent-color': '#1E293B'
        }
      },
      {
        id: 'layer_cones_fill',
        type: 'fill',
        source: 'g31t_cones',
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': ['get', 'opacity']
        }
      },
      {
        id: 'layer_ellipse_fill',
        type: 'fill',
        source: 'g31t_ellipse',
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': ['get', 'fillOpacity']
        }
      },
      {
        id: 'layer_ellipse_outline',
        type: 'line',
        source: 'g31t_ellipse',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 2.6,
          'line-opacity': 0.95
        }
      },
      {
        id: 'layer_rays_casing',
        type: 'line',
        source: 'g31t_rays',
        paint: {
          'line-color': '#FFFFFF',
          'line-width': ['+', ['get', 'width'], 2.2],
          'line-opacity': 0.55
        }
      },
      {
        id: 'layer_rays_solid',
        type: 'line',
        source: 'g31t_rays',
        filter: ['==', ['get', 'dashed'], 0],
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['get', 'width'],
          'line-opacity': ['get', 'opacity']
        }
      },
      {
        id: 'layer_rays_dashed',
        type: 'line',
        source: 'g31t_rays',
        filter: ['==', ['get', 'dashed'], 1],
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['get', 'width'],
          'line-opacity': ['get', 'opacity'],
          'line-dasharray': [3, 2.2]
        }
      },
      {
        id: 'layer_towers_circle',
        type: 'circle',
        source: 'g31t_towers',
        layout: {
          visibility: this.towersVisible ? 'visible' : 'none'
        },
        paint: {
          'circle-radius': 5.5,
          'circle-color': '#FFFFFF',
          'circle-stroke-color': '#1B4332',
          'circle-stroke-width': 2.4
        }
      }
    );

    return {
      version: 8,
      sources,
      layers,
      terrain: {
        source: 'terrain_dem',
        exaggeration: this.exaggeration
      }
    };
  }

  renderFallback(container, reason) {
    const psCmd =
      'New-Item -ItemType Directory -Force -Path ".\\vendor\\maplibre" | Out-Null; ' +
      'Invoke-WebRequest "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js" -OutFile ".\\vendor\\maplibre\\maplibre-gl.js"; ' +
      'Invoke-WebRequest "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css" -OutFile ".\\vendor\\maplibre\\maplibre-gl.css"';

    const isMissingVendor = reason === 'MAPLIBRE_MISSING';
    container.innerHTML = `
      <div class="map3d-fallback-wrap">
        <div class="card map3d-fallback-card">
          <div class="card-title">
            <span>${isMissingVendor ? 'Falta instal·lar MapLibre GL JS a ./vendor/maplibre/' : 'Vista 3D no disponible en aquest dispositiu'}</span>
          </div>
          ${
            isMissingVendor
              ? `<p style="margin:0 0 10px 0;font-size:0.84rem;color:var(--text-muted);line-height:1.45;">
                   Per mantenir l'arquitectura <strong>100% local sense CDN externs</strong>, la Vista 3D carrega MapLibre GL JS des de <code>./vendor/maplibre/</code>. Executa aquesta comanda a PowerShell dins la carpeta del repositori i puja els 2 fitxers a GitHub Pages:
                 </p>
                 <pre class="map3d-code-box" id="map3d-ps-cmd">${escapeHtml(psCmd)}</pre>
                 <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
                   <button id="map3d-copy-ps" type="button" class="btn btn-forest btn-sm">Copiar comanda PowerShell</button>
                   <button id="map3d-back-2d" type="button" class="btn btn-secondary btn-sm">Tornar al mapa 2D</button>
                 </div>`
              : `<p style="margin:0 0 12px 0;font-size:0.84rem;color:var(--text-muted);line-height:1.45;">
                   El navegador o la targeta gràfica no admet acceleració <strong>WebGL</strong> necessària per al relleu 3D. El mapa 2D Leaflet i el Radar Offline SVG continuen plenament operatius.
                 </p>
                 <button id="map3d-back-2d" type="button" class="btn btn-primary btn-sm">Tornar al mapa 2D</button>`
          }
        </div>
      </div>`;

    const copyBtn = document.getElementById('map3d-copy-ps');
    if (copyBtn) {
      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(psCmd);
          copyBtn.textContent = 'Comanda copiada!';
          setTimeout(() => {
            copyBtn.textContent = 'Copiar comanda PowerShell';
          }, 2000);
        } catch {}
      };
    }
    const backBtn = document.getElementById('map3d-back-2d');
    if (backBtn) {
      backBtn.onclick = () => {
        if (typeof this.onExitRequest === 'function') this.onExitRequest();
      };
    }
  }

  async ensureInitialized(containerId, cursorHudId, onExitRequest = null) {
    this.containerId = containerId;
    this.cursorHudId = cursorHudId;
    if (onExitRequest) this.onExitRequest = onExitRequest;

    const container = document.getElementById(containerId);
    if (!container) return false;

    if (this.map && this.ready) {
      this.map.resize();
      return true;
    }

    if (!isWebGlSupported()) {
      this.renderFallback(container, 'NO_WEBGL');
      return false;
    }

    let maplibregl;
    try {
      maplibregl = await ensureMapLibreLoaded();
    } catch {
      this.renderFallback(container, 'MAPLIBRE_MISSING');
      return false;
    }

    container.innerHTML = `
      <div id="map3d-stage" class="map3d-stage"></div>
      <div id="map3d-hud" class="map3d-hud"></div>
    `;

    const stage = document.getElementById('map3d-stage');
    if (!stage) return false;

    try {
      this.map = new maplibregl.Map({
        container: stage,
        style: this.buildStyleJson(),
        center: [2.05, 41.54],
        zoom: 10.6,
        pitch: 60,
        bearing: -15,
        maxPitch: 80,
        antialias: true
      });
    } catch (err) {
      console.warn('[Terrain3D] Error inicialitzant WebGL/MapLibre:', err?.message || err);
      this.map = null;
      this.renderFallback(container, 'NO_WEBGL');
      return false;
    }

    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');

    const stopOnInteract = () => this.stopOrbit();
    this.map.on('mousedown', stopOnInteract);
    this.map.on('touchstart', stopOnInteract);
    this.map.on('wheel', stopOnInteract);

    this.map.on('mousemove', (ev) => {
      const hud = document.getElementById(this.cursorHudId);
      if (!hud || !ev?.lngLat) return;
      const utm = latLonToUtm31T(ev.lngLat.lat, ev.lngLat.lng);
      let elevTxt = '';
      try {
        const elev = this.map.queryTerrainElevation(ev.lngLat, { exaggerated: false });
        if (Number.isFinite(elev)) {
          elevTxt = ` · Cota ~${Math.round(elev)} m`;
        }
      } catch {}
      hud.textContent = `3D · ETRS89 ${formatUtm31T(utm.utmX, utm.utmY)}${elevTxt}`;
    });

    await new Promise((resolve) => {
      this.map.once('load', () => {
        try {
          if (typeof this.map.setSky === 'function') {
            this.map.setSky({
              'sky-color': '#78A9DF',
              'sky-horizon-blend': 0.5,
              'horizon-color': '#DCE8F5',
              'horizon-fog-blend': 0.45,
              'fog-color': '#E2E8F0',
              'fog-ground-blend': 0.35
            });
          }
        } catch {}

        // Popup informatiu en clicar una torre sobre el relleu 3D
        this.map.on('click', 'layer_towers_circle', (ev) => {
          const feat = ev.features?.[0];
          if (!feat) return;
          const p = feat.properties || {};
          new window.maplibregl.Popup({ offset: 10 })
            .setLngLat(feat.geometry.coordinates)
            .setHTML(
              `<strong>${escapeHtml(p.name)}</strong> (${escapeHtml(p.code)})<br>` +
                `${escapeHtml(p.sectorName)} · ${escapeHtml(p.comarca)}<br>` +
                `${escapeHtml(p.utmLabel)} · <strong>${escapeHtml(p.elevation_m)} m</strong>`
            )
            .addTo(this.map);
        });
        this.map.on('mouseenter', 'layer_towers_circle', () => {
          this.map.getCanvas().style.cursor = 'pointer';
        });
        this.map.on('mouseleave', 'layer_towers_circle', () => {
          this.map.getCanvas().style.cursor = '';
        });

        this.ready = true;
        resolve();
      });
    });

    this.renderHudControls();
    return true;
  }

  setBaseLayer(key) {
    if (!TERRAIN_3D_BASE_LAYERS[key]) return;
    this.baseLayerKey = key;
    if (this.map && this.ready) {
      for (const k of Object.keys(TERRAIN_3D_BASE_LAYERS)) {
        const layerId = `layer_base_${k}`;
        if (this.map.getLayer(layerId)) {
          this.map.setLayoutProperty(layerId, 'visibility', k === key ? 'visible' : 'none');
        }
      }
    }
    this.renderHudControls();
  }

  setTowersVisible(enabled) {
    this.towersVisible = Boolean(enabled);
    if (this.map && this.ready && this.map.getLayer('layer_towers_circle')) {
      this.map.setLayoutProperty('layer_towers_circle', 'visibility', this.towersVisible ? 'visible' : 'none');
    }
    this.renderHudControls();
  }

  setExaggeration(value) {
    const clamped = Math.max(0.5, Math.min(3.0, Number(value) || 1.4));
    this.exaggeration = clamped;
    if (this.map && this.ready && typeof this.map.setTerrain === 'function') {
      this.map.setTerrain({ source: 'terrain_dem', exaggeration: clamped });
    }
    this.renderHudControls();
  }

  clearDomMarkers() {
    for (const m of this.domMarkers) {
      try {
        m.remove();
      } catch {}
    }
    this.domMarkers = [];
  }

  renderTowers() {
    if (!this.map || !this.ready) return;
    const src = this.map.getSource('g31t_towers');
    if (!src) return;
    const geo = buildIncident3dGeoJson(this.lastIncident, this.lastSightings, getActiveTowers());
    src.setData(geo.towers);
  }

  renderIncident(incident, sightings, flyToFocus = false) {
    this.lastIncident = incident;
    this.lastSightings = sightings || [];
    if (!this.map || !this.ready) return;

    const geo = buildIncident3dGeoJson(incident, sightings, getActiveTowers());
    this.lastGeo = geo;

    this.map.getSource('g31t_cones')?.setData(geo.cones);
    this.map.getSource('g31t_rays')?.setData(geo.rays);
    this.map.getSource('g31t_ellipse')?.setData(geo.ellipse);
    this.map.getSource('g31t_towers')?.setData(geo.towers);

    this.clearDomMarkers();

    // Marcadors d'observadors de l'incident actiu (etiqueta tàctica + popup)
    for (const obs of geo.observers) {
      const el = document.createElement('div');
      el.className = 'map3d-obs-marker';
      el.innerHTML = `<span class="map3d-obs-dot" style="background:${obs.color};"></span><span class="map3d-obs-tag">${escapeHtml(obs.callsign)}</span>`;
      const popup = new window.maplibregl.Popup({ offset: 14 }).setHTML(
        `<strong>${escapeHtml(obs.callsign)}</strong> (${escapeHtml(obs.roleLabel)})<br>` +
          `Rumb UTM: <strong>${obs.azimuthGridDeg.toFixed(1)}°</strong> (±${obs.sigmaDeg}°)<br>` +
          `Estat: ${escapeHtml(formatValidationStatus(obs.validationStatus))}${obs.isOutlier ? ' · <b>OUTLIER</b>' : ''}<br>` +
          `Origen: ${escapeHtml(formatUtm31T(obs.utmX, obs.utmY))}`
      );
      const marker = new window.maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([obs.lon, obs.lat])
        .setPopup(popup)
        .addTo(this.map);
      this.domMarkers.push(marker);
    }

    // Balisa polsant al focus triangulat amb cota 3D estimada
    if (geo.focus) {
      const f = geo.focus;
      const el = document.createElement('div');
      el.className = 'map-focus-beacon map3d-focus-beacon';
      el.style.width = '28px';
      el.style.height = '28px';
      el.innerHTML = `<div class="map-focus-ring" style="border-color:${f.color};"></div><div class="map-focus-ring map-focus-ring-2" style="border-color:${f.color};"></div><div class="map-focus-core" style="background:${f.color};"></div>`;

      const cutTxt = Number.isFinite(f.maxCutAngleDeg) ? `${f.maxCutAngleDeg.toFixed(1)}°` : '—';
      const uncTxt = Number.isFinite(f.uncertaintyRadiusM) ? `±${f.uncertaintyRadiusM} m` : '—';
      let elevLine = '';
      try {
        const elev = this.map.queryTerrainElevation([f.lon, f.lat], { exaggerated: false });
        if (Number.isFinite(elev)) elevLine = `<br>Cota estimada MDE: <strong>~${Math.round(elev)} m</strong>`;
      } catch {}

      const popup = new window.maplibregl.Popup({ offset: 16 }).setHTML(
        `<strong>${f.isPrelim ? 'TRIANGULACIÓ PRELIMINAR (NO CONFIRMADA)' : 'TRIANGULACIÓ OFICIAL'}</strong><br>` +
          `${escapeHtml(incident?.title || 'Incident')}<br>` +
          `<strong>${escapeHtml(formatUtm31T(f.utmX, f.utmY))}</strong>${elevLine}<br>` +
          `Incertesa 95%: ${escapeHtml(uncTxt)} · Angle tall: ${escapeHtml(cutTxt)}`
      );

      const focusMarker = new window.maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([f.lon, f.lat])
        .setPopup(popup)
        .addTo(this.map);
      this.domMarkers.push(focusMarker);
    }

    this.renderHudControls();

    if (flyToFocus) {
      this.flyToFocusView();
    }
  }

  flyToFocusView() {
    if (!this.map || !this.ready) return;
    this.stopOrbit();
    const f = this.lastGeo?.focus;
    if (f) {
      this.map.flyTo({
        center: [f.lon, f.lat],
        zoom: 13.1,
        pitch: 62,
        bearing: -20,
        duration: 1100,
        essential: true
      });
      return;
    }
    const firstObs = this.lastGeo?.observers?.[0];
    if (firstObs) {
      const cam = computeTowerLookCamera(firstObs, null);
      if (cam) {
        this.map.flyTo({ ...cam, duration: 1000, essential: true });
      }
    }
  }

  flyToObserverView(observerId) {
    if (!this.map || !this.ready) return;
    this.stopOrbit();
    const obs = this.lastGeo?.observers?.find((o) => o.id === observerId);
    if (!obs) return;
    const cam = computeTowerLookCamera(obs, this.lastGeo?.focus || null);
    if (cam) {
      this.map.flyTo({ ...cam, duration: 1200, essential: true });
    }
  }

  toggleOrbit() {
    if (this.orbitActive) {
      this.stopOrbit();
      return;
    }
    if (!this.map || !this.ready) return;
    if (this.lastGeo?.focus) {
      this.map.easeTo({
        center: [this.lastGeo.focus.lon, this.lastGeo.focus.lat],
        pitch: 64,
        zoom: Math.max(this.map.getZoom(), 12.6),
        duration: 500
      });
    }
    this.orbitActive = true;
    this.renderHudControls();
    let lastTs = performance.now();
    const step = (ts) => {
      if (!this.orbitActive || !this.map) return;
      const dt = Math.min(80, ts - lastTs);
      lastTs = ts;
      const nextBearing = (this.map.getBearing() + dt * 0.012) % 360;
      this.map.setBearing(nextBearing);
      this.orbitFrameId = requestAnimationFrame(step);
    };
    this.orbitFrameId = requestAnimationFrame(step);
  }

  stopOrbit() {
    if (!this.orbitActive && !this.orbitFrameId) return;
    this.orbitActive = false;
    if (this.orbitFrameId) {
      cancelAnimationFrame(this.orbitFrameId);
      this.orbitFrameId = null;
    }
    this.renderHudControls();
  }

  renderHudControls() {
    const hud = document.getElementById('map3d-hud');
    if (!hud) return;

    const observers = this.lastGeo?.observers || [];
    const callsignCounts = new Map();
    for (const o of observers) {
      callsignCounts.set(o.callsign, (callsignCounts.get(o.callsign) || 0) + 1);
    }
    const obsButtons = observers
      .slice(0, 5)
      .map((o) => {
        const dup = (callsignCounts.get(o.callsign) || 0) > 1;
        const azTag = dup && Number.isFinite(o.azimuthGridDeg) ? ` (${Math.round(o.azimuthGridDeg)}°)` : '';
        return `<button type="button" class="map3d-chip" data-m3d-obs="${escapeAttr(o.id)}" title="Mirar el terreny des de ${escapeAttr(o.callsign)}${escapeAttr(azTag)} cap al focus">Des de ${escapeHtml(o.callsign)}${escapeHtml(azTag)}</button>`;
      })
      .join('');

    const layerChips = [
      { key: 'icgc_orto', short: 'Orto' },
      { key: 'icgc_topo', short: 'Topo' },
      { key: 'osm', short: 'OSM' }
    ]
      .map(
        (l) =>
          `<button type="button" class="map3d-mini ${this.baseLayerKey === l.key ? 'active' : ''}" data-m3d-layer="${l.key}">${l.short}</button>`
      )
      .join('');

    hud.innerHTML = `
      <div class="map3d-hud-row">
        <span class="map3d-badge">VISTA 3D · RELLEU REAL</span>
        <button type="button" class="map3d-chip" id="m3d-focus" title="Centrar càmera sobre el focus triangulat">Focus 3D</button>
        <button type="button" class="map3d-chip ${this.orbitActive ? 'active' : ''}" id="m3d-orbit" title="Gir panoràmic automàtic 360° al voltant del focus">Òrbita 360°</button>
        <button type="button" class="map3d-chip" id="m3d-north" title="Reorientar al Nord geogràfic">N ↑</button>
        <div class="map3d-exag-group" title="Exageració vertical del relleu 3D">
          <span>Relleu</span>
          ${[1.0, 1.4, 2.0]
            .map(
              (v) =>
                `<button type="button" class="map3d-mini ${Math.abs(this.exaggeration - v) < 0.05 ? 'active' : ''}" data-m3d-exag="${v}">${v === 1 ? '1×' : `${v}×`}</button>`
            )
            .join('')}
        </div>
        <div class="map3d-exag-group" title="Capa cartogràfica base en 3D">
          <span>Capa</span>
          ${layerChips}
        </div>
        <button type="button" class="map3d-chip ${this.towersVisible ? 'is-on' : ''}" id="m3d-towers" title="Mostrar o amagar les torres de guaita">Torres</button>
        <button type="button" class="map3d-chip map3d-exit" id="m3d-exit-2d">Sortir a 2D</button>
      </div>
      ${obsButtons ? `<div class="map3d-hud-row"><span class="map3d-sub-lbl">Perspectiva des d'observador:</span>${obsButtons}</div>` : ''}
    `;

    const focusBtn = document.getElementById('m3d-focus');
    if (focusBtn) focusBtn.onclick = () => this.flyToFocusView();

    const orbitBtn = document.getElementById('m3d-orbit');
    if (orbitBtn) orbitBtn.onclick = () => this.toggleOrbit();

    const northBtn = document.getElementById('m3d-north');
    if (northBtn) {
      northBtn.onclick = () => {
        this.stopOrbit();
        this.map?.easeTo({ bearing: 0, pitch: 58, duration: 550 });
      };
    }

    const towersBtn = document.getElementById('m3d-towers');
    if (towersBtn) {
      towersBtn.onclick = () => {
        const chk = document.querySelector('#view-coord [data-overlay="towers"]');
        if (chk) {
          chk.checked = !this.towersVisible;
          chk.dispatchEvent(new Event('change'));
        } else {
          this.setTowersVisible(!this.towersVisible);
        }
      };
    }

    const exitBtn = document.getElementById('m3d-exit-2d');
    if (exitBtn) {
      exitBtn.onclick = () => {
        this.stopOrbit();
        if (typeof this.onExitRequest === 'function') this.onExitRequest();
      };
    }

    hud.querySelectorAll('[data-m3d-exag]').forEach((btn) => {
      btn.onclick = () => this.setExaggeration(Number(btn.dataset.m3dExag));
    });

    hud.querySelectorAll('[data-m3d-layer]').forEach((btn) => {
      btn.onclick = () => this.setBaseLayer(btn.dataset.m3dLayer);
    });

    hud.querySelectorAll('[data-m3d-obs]').forEach((btn) => {
      btn.onclick = () => this.flyToObserverView(btn.dataset.m3dObs);
    });
  }

  resize() {
    if (this.map && this.ready) {
      setTimeout(() => this.map?.resize(), 60);
    }
  }
}

export const terrain3dEngine = new Terrain3dEngine();
