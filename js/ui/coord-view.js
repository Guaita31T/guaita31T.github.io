/**
 * @fileoverview Interfície de Sala de Control / Coordinació v2.6.0:
 * filtratge Actius/Tots/Arxivats, etiquetes ortogràficament netes, coordenades UTM sota cursor,
 * detecció automàtica de municipi, despatx directe a equips d'emergència (WhatsApp/GPX/ICGC/Maps),
 * safata intel·ligent, suggeriment de torres per ràdio, KML/GeoJSON i auditoria forense.
 * @project Guaita31T
 * @module ui/coord-view
 * @version 3.5.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import {
  state,
  isClosedStatus,
  getFilteredIncidents,
  getIncidentSightings,
  getUnassignedSightings,
  getArchivedDiscardedSightings,
  getActiveTowers,
  notifyState,
  isCitizenPortalActive
} from '../core/state.js';
import {
  formatUtm31T,
  utmDistanceAndBearing,
  suggestConfirmationTowers,
  suggestIncidentMatchForSighting,
  ROLE_PROFILE
} from '../core/geo-math.js';
import {
  INCIDENT_STATUS_OPTIONS,
  formatIncidentStatus,
  formatValidationStatus,
  formatSmokeCantSummary
} from '../core/labels.js';
import { SECTORS_CATALOG, getAllComarques } from '../data/towers-catalog.js';
import { syncService } from '../services/sync-service.js';
import { authService } from '../services/auth-service.js';
import { getCachedMunicipality, resolveMunicipality } from '../services/geocoder-service.js';
import { openAuthModal } from './auth-modal.js';
import {
  openRadioSightingModal,
  openMergeIncidentModal,
  openTowersManagerModal,
  openStatsModal,
  openStaffManagerModal,
  openDiscardedArchiveModal,
  openDemoSightingModal,
  openCitizenPortalModal
} from './coord-modals.js';
import {
  openDemoCodeModal,
  startGuidedDemoTour,
  resetDemoScenarios,
  exitDemoMode,
  closeDemoTour
} from './demo-tour.js';
import { openQrModal } from '../utils/qr-svg.js';
import { escapeHtml, escapeAttr, safeImageSrc, safeHttpUrl } from '../utils/sanitize.js';
import { loadDibaDemoScenarios, injectLiveProfessionalConfirmation } from '../services/simulator.js';
import {
  buildEmergencyDispatchMessage,
  buildRadioWhatsAppSummary,
  buildMapLinks,
  exportIncidentGpx,
  exportIncidentJson,
  exportIncidentCsv,
  exportIncidentKml,
  exportIncidentGeoJson,
  openPrintableReport
} from '../services/export-service.js';
import { mapEngine } from '../map/map-engine.js';
import { showToast } from '../app.js';

let initialized = false;
let lastRenderedIncidentId = null;
let lastTabIncidentId = null;
let lastDetailIncidentId = null;
const syncedTerritoryKeys = new Set();

function normalizeTerritoryName(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/^(?:el|la|els|les)\s+|^l['’]/i, '')
    .trim();
}

function resolveTerritoryFromComarca(rawComarca) {
  const trimmed = String(rawComarca || '').trim();
  if (!trimmed) return null;
  const normTarget = normalizeTerritoryName(trimmed);
  for (const sec of SECTORS_CATALOG) {
    for (const catComarca of sec.comarques) {
      if (normalizeTerritoryName(catComarca) === normTarget) {
        return { comarca: catComarca, sectorId: sec.id };
      }
    }
  }
  return { comarca: trimmed, sectorId: null };
}

function syncIncidentTerritoryFromGeocoder(inc, resolved) {
  if (!inc || !resolved?.comarca) return;
  const canEdit =
    state.demoMode ||
    syncService.mode === 'simulator' ||
    authService.isCoordinator();
  if (!canEdit) return;

  const matched = resolveTerritoryFromComarca(resolved.comarca);
  if (!matched || !matched.comarca) return;

  const nextComarca = matched.comarca;
  const nextSectorId = matched.sectorId || inc.sectorId;
  if (nextComarca === inc.comarca && nextSectorId === inc.sectorId) return;

  const syncKey = `${inc.id}|${nextSectorId}|${nextComarca}`;
  if (syncedTerritoryKeys.has(syncKey)) return;
  syncedTerritoryKeys.add(syncKey);

  const currentInc = state.incidents.find((i) => i.id === inc.id);
  if (!currentInc) return;
  syncService
    .applyIncidentLocal({
      ...currentInc,
      comarca: nextComarca,
      sectorId: nextSectorId
    })
    .catch((err) => {
      syncedTerritoryKeys.delete(syncKey);
      console.warn('[CoordView] Error actualitzant comarca/sector:', err?.message || err);
    });
}

function formatAuditEntry(entry) {
  const time = new Date(entry.created_at).toLocaleString('ca-ES', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
  const d = entry.payload_diff || {};
  let summary = entry.action;

  if (entry.action === 'INCIDENT_CREATED') {
    summary = `Incident creat (${d.code || ''}, estat: ${formatIncidentStatus(d.status || 'detectat')})`;
  } else if (entry.action === 'INCIDENT_UPDATED') {
    const parts = [];
    if (d.status_from !== d.status_to) {
      parts.push(`estat ${formatIncidentStatus(d.status_from)} → ${formatIncidentStatus(d.status_to)}`);
    }
    if (d.unit_from !== d.unit_to) parts.push(`unitat "${d.unit_to || 'cap'}"`);
    summary = `Incident actualitzat: ${parts.join(', ') || 'dades modificades'}`;
  } else if (entry.action === 'SIGHTING_MODERATED') {
    const parts = [];
    if (d.validation_from !== d.validation_to) {
      parts.push(`validació ${formatValidationStatus(d.validation_from)} → ${formatValidationStatus(d.validation_to)}`);
    }
    if (d.weight_from !== d.weight_to && d.weight_to != null) parts.push(`pes ×${d.weight_to}`);
    if (d.incident_from !== d.incident_to) parts.push(d.incident_to ? 'agrupada a incident' : 'desassignada');
    if (d.force_include) parts.push('inclusió forçada');
    summary = `Visual moderada${d.callsign ? ` (${d.callsign})` : ''}: ${parts.join(', ') || 'actualitzada'}`;
  } else if (entry.action === 'INCIDENT_MERGED') {
    summary = `Fusió d'incident duplicat (${d.source_code || ''}, ${d.moved_sightings ?? 0} visuals traslladades)`;
  } else if (entry.action === 'SIGHTING_RECEIVED') {
    summary = `Visual rebuda (${d.callsign || 'Unitat'} · ${d.azimuth_grid_deg ?? '—'}°)`;
  } else if (entry.action === 'APP_SETTING_CHANGED') {
    summary = `Portal Ciutadà ${d.to ? 'ACTIVAT (Públic)' : 'TANCAT (Intern)'}${d.reason ? ` — ${d.reason}` : ''}`;
  }

  return `
    <div class="audit-row">
      <div class="audit-row-head">
        <strong>${escapeHtml(entry.actor_callsign || 'Sistema')}</strong>
        <span>${escapeHtml(time)}</span>
      </div>
      <div class="audit-row-desc">${escapeHtml(summary)}</div>
    </div>`;
}

function openEmergencyDispatchModal(inc, sightings, municipalityInfo) {
  let modal = document.getElementById('dispatch-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'dispatch-modal';
    modal.style.cssText =
      'position:fixed;inset:0;z-index:2600;background:rgba(15,23,42,0.75);display:grid;place-items:center;padding:16px;';
    document.body.appendChild(modal);
  }

  const msg = buildEmergencyDispatchMessage(inc, municipalityInfo);
  const links = buildMapLinks(inc.calc_lat, inc.calc_lon, inc.calc_utm_x, inc.calc_utm_y, {
    code: inc.code,
    radiusM: inc.uncertainty_radius_m,
    municipality: municipalityInfo?.municipality || getCachedMunicipality(inc.calc_utm_x, inc.calc_utm_y)?.municipality || '',
    isPreliminary: Boolean(inc.triangulation?.isPreliminary)
  });
  const waUrl = `https://wa.me/?text=${encodeURIComponent(msg)}`;
  const canWebShare = typeof navigator.share === 'function';

  modal.innerHTML = `
    <div class="card" style="width:100%;max-width:520px;display:flex;flex-direction:column;gap:12px;">
      <div class="card-title" style="margin:0;">
        <span>Enviar ubicació a Equips d'Emergència</span>
        <button id="dispatch-close" class="btn btn-secondary btn-sm">✕</button>
      </div>

      <p style="margin:0;font-size:0.82rem;color:var(--text-muted);">
        Inclou coordenades oficials <strong>ETRS89 UTM 31T</strong> (ràdio RESCAT), ruta per carretera (Google Maps) i pistes forestals (ICGC Vissir).
      </p>

      <textarea id="dispatch-msg" rows="9" style="width:100%;font-family:ui-monospace,monospace;font-size:0.8rem;line-height:1.4;">${escapeHtml(msg)}</textarea>

      <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(150px, 1fr));gap:8px;">
        <a id="dispatch-wa" href="${escapeAttr(safeHttpUrl(waUrl))}" target="_blank" rel="noopener" class="btn btn-forest">Enviar per WhatsApp</a>
        ${canWebShare ? '<button id="dispatch-share" type="button" class="btn btn-primary">Compartir (Apps)</button>' : ''}
        <button id="dispatch-copy" type="button" class="btn btn-secondary">Copiar missatge</button>
        <button id="dispatch-gpx" type="button" class="btn btn-amber">Descarregar GPX (OsmAnd)</button>
        <button id="dispatch-qr" type="button" class="btn btn-secondary">Codi QR (Mòbil)</button>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;border-top:1px solid var(--border);padding-top:10px;">
        <a href="${escapeAttr(safeHttpUrl(links.googleMapsDir))}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm" style="flex:1;">Obrir ruta Google Maps</a>
        <a href="${escapeAttr(safeHttpUrl(links.icgcFocusMap))}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm" style="flex:1;">Obrir topogràfic ICGC (punt exacte)</a>
      </div>
    </div>
  `;

  modal.classList.remove('hidden');
  document.getElementById('dispatch-close').onclick = () => modal.classList.add('hidden');

  const msgArea = document.getElementById('dispatch-msg');
  msgArea.oninput = () => {
    const waLink = document.getElementById('dispatch-wa');
    if (waLink) waLink.href = `https://wa.me/?text=${encodeURIComponent(msgArea.value)}`;
  };

  document.getElementById('dispatch-copy').onclick = async () => {
    await navigator.clipboard?.writeText(msgArea.value).catch(() => {});
    showToast("Missatge d'emergències copiat al porta-retalls.");
  };

  const shareBtn = document.getElementById('dispatch-share');
  if (shareBtn) {
    shareBtn.onclick = async () => {
      try {
        await navigator.share({ title: `Focus ${inc.code}`, text: msgArea.value });
      } catch {
        // Cancel·lat per l'usuari
      }
    };
  }

  document.getElementById('dispatch-gpx').onclick = () => {
    exportIncidentGpx(inc, sightings, municipalityInfo);
    showToast(`Fitxer ${inc.code}.gpx descarregat (OsmAnd / Garmin).`);
  };

  document.getElementById('dispatch-qr').onclick = () => {
    openQrModal({
      url: links.icgcFocusMap,
      title: `Codi QR · ${inc.code}`,
      subtitle: `ETRS89 ${formatUtm31T(inc.calc_utm_x, inc.calc_utm_y)}${municipalityInfo?.municipality ? ` · ${municipalityInfo.municipality}` : ''}`
    });
  };
}

function buildShell(container) {
  const isSim = syncService.mode === 'simulator';
  container.innerHTML = `
    <div id="demo-mode-banner" class="demo-banner hidden" role="status" aria-live="polite">
      <div class="demo-banner-info">
        <span class="pill pill-warn">MODE DEMO</span>
        <span><strong>Entorn simulat actiu</strong> · Les accions no modifiquen les dades reals de producció.</span>
      </div>
      <div class="demo-banner-actions">
        <button id="btn-demo-sim-sight" type="button" class="btn btn-forest btn-sm" title="Injectar una visual de prova de Ciutadà, Agent o Torre">+ Simular visual (Agent / Ciutadà)</button>
        <button id="btn-demo-tour-play" type="button" class="btn btn-primary btn-sm">Tutorial pas a pas</button>
        <button id="btn-demo-reset" type="button" class="btn btn-secondary btn-sm">Reiniciar escenaris</button>
        <button id="btn-demo-exit" type="button" class="btn btn-danger-outline btn-sm">Sortir del Mode Demo</button>
      </div>
    </div>

    <div class="coord-grid">
      <aside class="coord-sidebar">
        <div class="card sala-tools-card" id="sala-tools-card">
          <div class="sala-tools-grid">
            <button id="btn-tool-radio" type="button" class="btn btn-primary btn-sm" title="Registrar un rumb cantat per emissora">+ Visual Ràdio</button>
            <button id="btn-tool-towers" type="button" class="btn btn-secondary btn-sm" title="Gestionar catàleg de torres i punts de guaita">Torres</button>
            <button id="btn-tool-stats" type="button" class="btn btn-secondary btn-sm" title="KPIs i estadístiques de campanya">Estadístiques</button>
            <button id="btn-tool-staff" type="button" class="btn btn-secondary btn-sm" title="Gestionar usuaris i sectors sense SQL">Personal</button>
          </div>
          <button id="btn-tool-citizen-portal" type="button" class="btn btn-secondary btn-sm portal-status-btn" style="width:100%;margin-top:6px;" title="Control del canal públic ciutadà (Coordinació Especial)">
            <span class="portal-dot" aria-hidden="true"></span>
            <span id="portal-btn-label">Portal Ciutadà: TANCAT (Intern)</span>
          </button>
          <button id="btn-tool-demo" type="button" class="btn btn-amber btn-sm" style="width:100%;margin-top:6px;" title="Activar Mode Demo guiat pas a pas mitjançant codi">Mode Demo (Tutorial)</button>
        </div>

        <div class="card" id="coord-incidents-card">
          <div class="card-title">
            <span>Incidents</span>
            <button id="btn-new-incident" class="btn btn-primary btn-sm">+ Nou</button>
          </div>
          <div class="scope-tabs" role="tablist" aria-label="Filtre d'estat dels incidents">
            <button type="button" class="scope-tab active" data-scope="ACTIVE">Actius (<span id="cnt-active">0</span>)</button>
            <button type="button" class="scope-tab" data-scope="ALL">Tots (<span id="cnt-all">0</span>)</button>
            <button type="button" class="scope-tab" data-scope="CLOSED">Arxivats (<span id="cnt-closed">0</span>)</button>
          </div>
          <div class="form-grid" style="margin-bottom:6px;">
            <select id="filter-sector" aria-label="Filtrar per sector">
              <option value="ALL">Tots els sectors</option>
              ${SECTORS_CATALOG.map((s) => `<option value="${escapeAttr(s.id)}">${escapeHtml(s.name)}</option>`).join('')}
            </select>
            <select id="filter-comarca" aria-label="Filtrar per comarca">
              <option value="ALL">Totes les comarques</option>
              ${getAllComarques().map((c) => `<option value="${escapeAttr(c)}">${escapeHtml(c)}</option>`).join('')}
            </select>
          </div>
          <div class="sync-range-bar" id="coord-sync-range-bar">
            <select id="filter-sync-range" aria-label="Període de campanya carregat">
              <option value="campaign_year">Campanya ${new Date().getFullYear()}</option>
              <option value="30d">Últims 30 dies</option>
              <option value="prev_year">Campanya ${new Date().getFullYear() - 1}</option>
              <option value="all">Tot l'històric</option>
            </select>
            <button id="btn-sync-refresh" type="button" class="btn btn-secondary btn-sm" title="Recarregar dades paginades d'aquest període">↻</button>
          </div>
          <div id="coord-sync-meta" class="sync-range-meta"></div>
          <div id="coord-incident-list" style="display:flex;flex-direction:column;gap:8px;"></div>
        </div>

        <div class="card" id="coord-inbox-card">
          <div class="card-title">
            <span>Visuals pendents d'agrupar</span>
            <div style="display:flex;align-items:center;gap:6px;">
              <span id="unassigned-count" class="pill pill-warn">0</span>
              <button id="btn-clear-inbox" class="btn btn-danger-outline btn-sm hidden" title="Descartar totes les visuals pendents">Buidar safata</button>
            </div>
          </div>
          <div id="coord-unassigned-list" style="display:flex;flex-direction:column;gap:6px;"></div>
          <div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <span style="font-size:0.72rem;color:var(--text-muted);">Visuals descartades / eliminades</span>
            <button id="btn-open-discarded-archive" type="button" class="btn btn-secondary btn-sm" title="Consultar i recuperar visuals descartades o d'incidents eliminats">
              Arxiu (<span id="archived-discarded-count">0</span>)
            </button>
          </div>
        </div>

        ${
          isSim
            ? `<div class="card" id="coord-backend-card">
                 <div class="card-title">Mode Simulador DIBA</div>
                 <div style="display:flex;flex-direction:column;gap:6px;">
                   <button id="btn-load-demo" class="btn btn-forest btn-sm">Carregar 3 Escenaris Demo DIBA</button>
                   <button id="btn-inject-confirm" class="btn btn-amber btn-sm">Simular creuament Torres a l'incident actiu</button>
                 </div>
               </div>`
            : ''
        }
      </aside>

      <div class="coord-map-wrap">
        <div class="map-toolbar">
          <button class="btn btn-secondary btn-sm" data-layer="icgc_topo">ICGC Topo</button>
          <button class="btn btn-secondary btn-sm" data-layer="icgc_orto">ICGC Orto</button>
          <button class="btn btn-secondary btn-sm" data-layer="osm">OSM</button>
          <label class="overlay-chip" title="Límits municipals i comarcals oficials ICGC"><input type="checkbox" data-overlay="icgc_limits" /> Límits ICGC</label>
          <label class="overlay-chip" title="Parcel·lari del Cadastre"><input type="checkbox" data-overlay="catastro" /> Cadastre</label>
          <label class="overlay-chip" title="Mostrar punts fixos al mapa"><input type="checkbox" data-overlay="towers" checked /> Torres</label>
          <button id="btn-toggle-measure" type="button" class="btn btn-secondary btn-sm" title="Mesurar distància i rumb UTM entre 2 punts">Regle Tàctic</button>
          <button id="btn-toggle-3d" type="button" class="btn btn-forest btn-sm" title="Visualitzar el relleu 3D oficial amb raigs, torres i vista des d'observadors">Vista 3D</button>
          <button id="btn-toggle-radar" type="button" class="btn btn-amber btn-sm">Radar Offline SVG</button>
        </div>
        <div id="map-pick-hud" class="map-float-hud hidden"></div>
        <div id="map-measure-hud" class="map-float-hud hidden"></div>
        <div id="map-canvas"></div>
        <div id="map-3d-canvas" class="hidden"></div>
        <div id="map-cursor-utm" class="map-cursor-utm" aria-live="off">ETRS89 31T — Mou el cursor sobre el mapa</div>
        <div id="offline-radar-canvas" class="hidden"></div>
      </div>

      <aside class="coord-detail" id="coord-detail-panel"></aside>
    </div>
  `;

  container.querySelectorAll('[data-scope]').forEach((btn) => {
    btn.onclick = () => {
      state.activeStatusScope = btn.dataset.scope;
      notifyState('scope_changed');
    };
  });

  document.getElementById('filter-sector').onchange = (e) => {
    state.activeSectorFilter = e.target.value;
    notifyState('filter_changed');
  };
  document.getElementById('filter-comarca').onchange = (e) => {
    state.activeComarcaFilter = e.target.value;
    notifyState('filter_changed');
  };

  document.getElementById('filter-sync-range').onchange = async (e) => {
    const preset = e.target.value;
    try {
      await syncService.setSyncRange({ preset });
      showToast(`Període carregat: ${state.syncRange.label} (${state.incidents.length} incidents · ${state.sightings.length} visuals).`);
    } catch (err) {
      showToast(`Error carregant període: ${err.message}`);
    }
  };

  document.getElementById('btn-sync-refresh').onclick = async () => {
    if (state.demoMode || syncService.mode !== 'supabase') {
      showToast(`Dades locals al dia (${state.incidents.length} incidents · ${state.sightings.length} visuals).`);
      return;
    }
    try {
      await syncService.pullRemoteSnapshot();
      showToast(`Sincronització completa: ${state.incidents.length} incidents · ${state.sightings.length} visuals.`);
    } catch (err) {
      showToast(`Error recarregant dades: ${err.message}`);
    }
  };

  document.getElementById('btn-new-incident').onclick = async () => {
    if (syncService.mode === 'supabase' && !authService.isAuthenticatedStaff()) {
      openAuthModal('coord');
      return;
    }
    const title = prompt('Nom de la nova columna / incident:', 'Nova columna detectada');
    if (!title) return;
    try {
      const inc = await syncService.pushIncident({
        title,
        sectorId: state.activeSectorFilter === 'ALL' ? 'METRO_NORD' : state.activeSectorFilter,
        comarca: state.activeComarcaFilter === 'ALL' ? 'Vallès Occidental' : state.activeComarcaFilter
      });
      state.activeStatusScope = 'ACTIVE';
      state.selectedIncidentId = inc.id;
      notifyState('incident_created');
      showToast(`Incident ${inc.code} creat.`);
    } catch (err) {
      showToast(`No s'ha pogut crear l'incident: ${err.message}`);
    }
  };

  document.getElementById('btn-clear-inbox').onclick = async () => {
    const count = getUnassignedSightings().length;
    if (!count) return;
    const ok = confirm(
      `Vols descartar totes les ${count} visuals pendents de la safata?

Quedaran arxivades per auditoria i desapareixeran d'aquesta llista.`
    );
    if (!ok) return;
    try {
      const removed = await syncService.discardAllUnassignedSightings();
      showToast(`${removed} visuals descartades i arxivades.`);
    } catch (err) {
      showToast(`Error en buidar la safata: ${err.message}`);
    }
  };

  const btnDemo = document.getElementById('btn-load-demo');
  if (btnDemo) {
    btnDemo.onclick = async () => {
      await loadDibaDemoScenarios();
      showToast('Escenaris DIBA carregats (Oficial, Preliminar i Outlier).');
    };
  }

  const btnInject = document.getElementById('btn-inject-confirm');
  if (btnInject) {
    btnInject.onclick = async () => {
      if (!state.selectedIncidentId) return;
      await injectLiveProfessionalConfirmation(state.selectedIncidentId);
      showToast('Confirmació de 2 torres injectada: pas automàtic a Triangulació Oficial.');
    };
  }

  container.querySelectorAll('[data-layer]').forEach((btn) => {
    btn.onclick = () => mapEngine.setBaseLayer(btn.dataset.layer);
  });

  const mapToolbar = container.querySelector('.map-toolbar');
  const btn3d = document.getElementById('btn-toggle-3d');
  const btnRadar = document.getElementById('btn-toggle-radar');

  mapEngine.onViewModeChange = ({ radarMode, mode3d }) => {
    if (mapToolbar) {
      mapToolbar.classList.toggle('hidden', Boolean(mode3d));
    }
    if (btn3d) {
      btn3d.textContent = mode3d ? 'Vista 2D' : 'Vista 3D';
      btn3d.classList.toggle('btn-primary', mode3d);
      btn3d.classList.toggle('btn-forest', !mode3d);
    }
    if (btnRadar) {
      btnRadar.textContent = radarMode ? 'Sortir Radar' : 'Radar Offline SVG';
    }
  };

  btn3d.onclick = async () => {
    const inc = state.incidents.find((i) => i.id === state.selectedIncidentId);
    const sights = inc ? getIncidentSightings(inc.id) : [];
    await mapEngine.set3dMode(!mapEngine.mode3d, inc, sights);
  };

  btnRadar.onclick = () => {
    const inc = state.incidents.find((i) => i.id === state.selectedIncidentId);
    const sights = inc ? getIncidentSightings(inc.id) : [];
    mapEngine.setRadarMode(!mapEngine.radarMode, inc, sights);
  };

  document.getElementById('btn-tool-radio').onclick = () => openRadioSightingModal(state.selectedIncidentId);
  document.getElementById('btn-tool-towers').onclick = () => openTowersManagerModal();
  document.getElementById('btn-tool-stats').onclick = () => openStatsModal(state.activeSectorFilter);
  document.getElementById('btn-tool-staff').onclick = () => openStaffManagerModal();
  document.getElementById('btn-tool-citizen-portal').onclick = () => openCitizenPortalModal();
  document.getElementById('btn-tool-demo').onclick = () => openDemoCodeModal();
  document.getElementById('btn-open-discarded-archive').onclick = () => openDiscardedArchiveModal();
  document.getElementById('btn-demo-sim-sight').onclick = () => openDemoSightingModal();
  document.getElementById('btn-demo-tour-play').onclick = () => startGuidedDemoTour(0);
  document.getElementById('btn-demo-reset').onclick = () => resetDemoScenarios();
  document.getElementById('btn-demo-exit').onclick = () => exitDemoMode();

  container.querySelectorAll('[data-overlay]').forEach((chk) => {
    chk.onchange = () => mapEngine.toggleOverlay(chk.dataset.overlay, chk.checked);
  });

  const btnMeasure = document.getElementById('btn-toggle-measure');
  const measureHud = document.getElementById('map-measure-hud');
  btnMeasure.onclick = () => {
    const active = mapEngine.toggleMeasureMode((info) => {
      if (!info.active) {
        measureHud.classList.add('hidden');
        btnMeasure.classList.remove('btn-primary');
        btnMeasure.classList.add('btn-secondary');
        return;
      }
      measureHud.classList.remove('hidden');
      if (info.step === 0) {
        measureHud.innerHTML = `<span><strong>Regle Tàctic:</strong> Fes clic al punt d'origen (A) sobre el mapa.</span><button id="m-stop" type="button" class="btn btn-secondary btn-sm">Tancar</button>`;
      } else if (info.step === 1) {
        measureHud.innerHTML = `<span><strong>Punt A fixat</strong> (${escapeHtml(formatUtm31T(info.pointA.utmX, info.pointA.utmY))}). Fes clic al punt destí (B).</span><button id="m-stop" type="button" class="btn btn-secondary btn-sm">Tancar</button>`;
      } else {
        const abTxt = Number.isFinite(info.bearingAB) ? `${info.bearingAB.toFixed(1)}° UTM` : '—';
        const baTxt = Number.isFinite(info.bearingBA) ? `${info.bearingBA.toFixed(1)}°` : '—';
        measureHud.innerHTML = `
          <span><strong>${escapeHtml(info.distLabel)}</strong> · Rumb A→B: <strong>${escapeHtml(abTxt)}</strong> (invers ${escapeHtml(baTxt)})</span>
          <div style="display:flex;gap:4px;">
            <button id="m-clear" type="button" class="btn btn-secondary btn-sm">Nova mida</button>
            <button id="m-stop" type="button" class="btn btn-secondary btn-sm">Tancar</button>
          </div>`;
        const cBtn = document.getElementById('m-clear');
        if (cBtn) cBtn.onclick = () => mapEngine.clearMeasurement();
      }
      const sBtn = document.getElementById('m-stop');
      if (sBtn) sBtn.onclick = () => mapEngine.stopMeasureMode();
    });
    btnMeasure.classList.toggle('btn-primary', active);
    btnMeasure.classList.toggle('btn-secondary', !active);
  };

  mapEngine.init('map-canvas', 'offline-radar-canvas', 'map-cursor-utm', 'map-3d-canvas');
  initialized = true;
}

export function renderCoordView() {
  const container = document.getElementById('view-coord');
  if (!container) return;

  if (syncService.mode === 'supabase' && !authService.isCoordinator()) {
    closeDemoTour();
    initialized = false;
    container.innerHTML = `
      <div class="mobile-shell">
        <div class="card" style="text-align:center;padding:24px;">
          <h2 style="margin:0 0 8px 0;">Accés restringit a Coordinació</h2>
          <p style="font-size:0.88rem;color:var(--text-muted);margin:0 0 14px 0;">
            Només els comptes amb rol <strong>coord</strong> (Sala de Control / Coordinació PVI) poden accedir a aquest tauler.
          </p>
          <button id="coord-login-gate" class="btn btn-primary">Accés Coordinació</button>
        </div>
      </div>`;
    const btn = document.getElementById('coord-login-gate');
    if (btn) btn.onclick = () => openAuthModal('coord');
    return;
  }

  if (!initialized) buildShell(container);

  const demoBanner = document.getElementById('demo-mode-banner');
  if (demoBanner) demoBanner.classList.toggle('hidden', !state.demoMode);
  const demoBtn = document.getElementById('btn-tool-demo');
  if (demoBtn) {
    demoBtn.textContent = state.demoMode ? 'Obrir Tutorial Demo' : 'Mode Demo (Tutorial)';
  }

  const portalBtn = document.getElementById('btn-tool-citizen-portal');
  const portalLbl = document.getElementById('portal-btn-label');
  if (portalBtn && portalLbl) {
    const portalOpen = isCitizenPortalActive();
    const isSpecial = authService.isSpecialCoordinator(syncService.mode);
    portalBtn.classList.toggle('is-open', portalOpen);
    portalBtn.classList.toggle('is-locked', !isSpecial);
    portalLbl.textContent = portalOpen
      ? `Portal Ciutadà: OBERT (Públic)${isSpecial ? '' : ' · Només lectura'}`
      : `Portal Ciutadà: TANCAT (Intern)${isSpecial ? '' : ' · Només lectura'}`;
  }

  // Sincronitza el selector i indicador de període / paginació
  const rangeSel = document.getElementById('filter-sync-range');
  const rangeMeta = document.getElementById('coord-sync-meta');
  const refreshBtn = document.getElementById('btn-sync-refresh');
  if (rangeSel && state.syncRange) {
    const curPreset = state.syncRange.preset || 'campaign_year';
    if (curPreset === 'custom') {
      let opt = rangeSel.querySelector('option[value="custom"]');
      if (!opt) {
        opt = document.createElement('option');
        opt.value = 'custom';
        rangeSel.appendChild(opt);
      }
      opt.textContent = state.syncRange.label || 'Rang personalitzat';
    }
    if (Array.from(rangeSel.options).some((o) => o.value === curPreset)) {
      rangeSel.value = curPreset;
    }
    rangeSel.disabled = Boolean(state.syncRange.loading);
  }
  if (refreshBtn) {
    refreshBtn.disabled = Boolean(state.syncRange?.loading);
    refreshBtn.textContent = state.syncRange?.loading ? '…' : '↻';
  }
  if (rangeMeta) {
    if (state.syncRange?.loading) {
      rangeMeta.textContent = 'Carregant pàgines de Supabase…';
    } else {
      const truncTxt = state.syncRange?.truncated ? ' · Límit màx. seguretat assolit' : '';
      rangeMeta.textContent = `${state.incidents.length} inc. · ${state.sightings.length} visuals carregades${truncTxt}`;
    }
  }

  // Comptadors Actius / Tots / Arxivats
  const activeCount = state.incidents.filter((i) => !isClosedStatus(i.status)).length;
  const closedCount = state.incidents.length - activeCount;
  const elActive = document.getElementById('cnt-active');
  const elAll = document.getElementById('cnt-all');
  const elClosed = document.getElementById('cnt-closed');
  if (elActive) elActive.textContent = String(activeCount);
  if (elAll) elAll.textContent = String(state.incidents.length);
  if (elClosed) elClosed.textContent = String(closedCount);

  container.querySelectorAll('[data-scope]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.scope === state.activeStatusScope);
  });

  const incidents = getFilteredIncidents();
  if (!state.selectedIncidentId || !incidents.some((i) => i.id === state.selectedIncidentId)) {
    state.selectedIncidentId = incidents[0]?.id || null;
  }

  // 1. Llista d'incidents
  const listEl = document.getElementById('coord-incident-list');
  listEl.innerHTML = incidents.length
    ? incidents
        .map((inc) => {
          const tri = inc.triangulation || {};
          const badgeClass = tri.isPreliminary ? 'pill-warn' : tri.mode === 'official' ? 'pill-official' : 'pill-danger';
          const badgeText = tri.isPreliminary ? 'Preliminar' : tri.mode === 'official' ? 'Oficial' : 'Pendent';
          const itemClass = tri.isPreliminary ? 'preliminary' : tri.mode === 'official' ? 'official' : '';
          return `
            <div class="incident-item ${itemClass} ${inc.id === state.selectedIncidentId ? 'selected' : ''}" data-inc-id="${escapeAttr(inc.id)}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                <strong>${escapeHtml(inc.code)}</strong>
                <span class="pill ${badgeClass}">${badgeText}</span>
              </div>
              <div style="font-weight:700;font-size:0.86rem;">${escapeHtml(inc.title)}</div>
              <div style="font-size:0.75rem;color:var(--text-muted);">${escapeHtml(inc.comarca)} · Estat: ${escapeHtml(formatIncidentStatus(inc.status))}</div>
            </div>`;
        })
        .join('')
    : `<p style="font-size:0.82rem;color:var(--text-muted);">${
        syncService.mode === 'supabase' && !authService.isAuthenticatedStaff()
          ? 'Inicia sessió professional per carregar la Sala de Control.'
          : 'Cap incident amb aquest filtre.'
      }</p>`;

  listEl.querySelectorAll('[data-inc-id]').forEach((el) => {
    el.onclick = () => {
      state.selectedIncidentId = el.dataset.incId;
      notifyState('select_incident');
    };
  });

  // 2. Safata de visuals pendents d'agrupar
  const unassigned = getUnassignedSightings();
  document.getElementById('unassigned-count').textContent = String(unassigned.length);
  const archCntEl = document.getElementById('archived-discarded-count');
  if (archCntEl) archCntEl.textContent = String(getArchivedDiscardedSightings().length);

  const btnClearInbox = document.getElementById('btn-clear-inbox');
  if (btnClearInbox) btnClearInbox.classList.toggle('hidden', unassigned.length === 0);

  const inboxCard = document.getElementById('coord-inbox-card');
  if (inboxCard) {
    const isFreshAlert = Date.now() - state.lastIncomingSightingTs < 3500;
    inboxCard.classList.toggle('inbox-flash', isFreshAlert);
  }

  const unEl = document.getElementById('coord-unassigned-list');
  unEl.innerHTML = unassigned.length
    ? unassigned
        .map((s) => {
          const match = suggestIncidentMatchForSighting(s, state.incidents, 1500, state.sightings);
          const matchSummary =
            match?.matchType === 'single_ray_intersection'
              ? `creuament estimat a ~${match.distanceKm} km · tall ${match.cutAngleDeg}°`
              : match
                ? `desv. ${match.angularDiffDeg}° (${match.perpDistM} m)`
                : '';
          const matchHtml = match
            ? `<div class="match-box">
                 <span>Coincideix amb <strong>${escapeHtml(match.incidentCode)}</strong> · ${escapeHtml(matchSummary)}</span>
                 <button class="btn btn-forest btn-sm" data-assign-target="${escapeAttr(match.incidentId)}" data-sight-id="${escapeAttr(s.id)}">
                   Agrupar a ${escapeHtml(match.incidentCode)}
                 </button>
               </div>`
            : '';

          return `
          <div class="sighting-card pending">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
              <strong>${escapeHtml(s.observer_callsign)}</strong>
              <span style="font-weight:800;">${Number.isFinite(s.azimuth_grid_deg) ? `${s.azimuth_grid_deg.toFixed(1)}° UTM` : '—'}</span>
            </div>
            <div style="font-size:0.74rem;color:var(--text-muted);">${escapeHtml(s.smoke_cant?.alineacions || 'Sense observacions')}</div>
            ${matchHtml}
            <div style="display:flex;gap:5px;flex-wrap:wrap;">
              <button class="btn btn-forest btn-sm" style="flex:1;" data-assign-sight="${escapeAttr(s.id)}" ${!state.selectedIncidentId ? 'disabled' : ''}>
                Agrupar a l'actiu
              </button>
              <button class="btn btn-primary btn-sm" data-new-inc-from-sight="${escapeAttr(s.id)}" title="Crear un nou incident a partir d'aquesta visual">
                + Nou
              </button>
              <button class="btn btn-danger-outline btn-sm" data-discard-unassigned="${escapeAttr(s.id)}" title="Descartar aquesta visual">
                Descartar
              </button>
            </div>
          </div>`;
        })
        .join('')
    : '<span style="font-size:0.78rem;color:var(--text-muted);">Cap visual pendent d’agrupació.</span>';

  unEl.querySelectorAll('[data-assign-target]').forEach((btn) => {
    btn.onclick = async () => {
      const s = state.sightings.find((x) => x.id === btn.dataset.sightId);
      const targetId = btn.dataset.assignTarget;
      if (!s || !targetId) return;
      await syncService.applySightingLocal({ ...s, incident_id: targetId });
      state.selectedIncidentId = targetId;
      notifyState('sighting_auto_matched');
      showToast(`Visual ${s.observer_callsign} agrupada a l'incident suggerit.`);
    };
  });

  unEl.querySelectorAll('[data-assign-sight]').forEach((btn) => {
    btn.onclick = async () => {
      const s = state.sightings.find((x) => x.id === btn.dataset.assignSight);
      if (!s || !state.selectedIncidentId) return;
      await syncService.applySightingLocal({ ...s, incident_id: state.selectedIncidentId });
      showToast(`Visual ${s.observer_callsign} agrupada a l'incident.`);
    };
  });

  unEl.querySelectorAll('[data-new-inc-from-sight]').forEach((btn) => {
    btn.onclick = async () => {
      const s = state.sightings.find((x) => x.id === btn.dataset.newIncFromSight);
      if (!s) return;
      const defaultTitle = s.smoke_cant?.alineacions
        ? `Columna — ${s.smoke_cant.alineacions.slice(0, 42)}`
        : `Columna detectada per ${s.observer_callsign}`;
      const title = prompt('Nom del nou incident:', defaultTitle);
      if (!title) return;
      try {
        const matchedTower = getActiveTowers().find(
          (t) => String(t.code || '').toUpperCase() === String(s.observer_callsign || '').toUpperCase()
        );
        const towerComarca = matchedTower?.comarca ? String(matchedTower.comarca).split('/')[0].trim() : '';
        const inc = await syncService.pushIncident({
          title,
          sectorId:
            state.activeSectorFilter !== 'ALL'
              ? state.activeSectorFilter
              : matchedTower?.sectorId || 'METRO_NORD',
          comarca:
            state.activeComarcaFilter !== 'ALL'
              ? state.activeComarcaFilter
              : towerComarca || 'Vallès Occidental'
        });
        await syncService.applySightingLocal({ ...s, incident_id: inc.id });
        state.activeStatusScope = 'ACTIVE';
        state.selectedIncidentId = inc.id;
        notifyState('incident_created_from_sighting');
        showToast(`Incident ${inc.code} creat amb la visual de ${s.observer_callsign}.`);
      } catch (err) {
        showToast(`Error creant incident: ${err.message}`);
      }
    };
  });

  unEl.querySelectorAll('[data-discard-unassigned]').forEach((btn) => {
    btn.onclick = async () => {
      const s = state.sightings.find((x) => x.id === btn.dataset.discardUnassigned);
      if (!s) return;
      try {
        await syncService.discardSighting(s.id);
        showToast(`Visual ${s.observer_callsign} descartada i arxivada.`);
      } catch (err) {
        showToast(`Error en descartar la visual: ${err.message}`);
      }
    };
  });

  // 3. Panell de detall i mapa
  const selected = state.incidents.find((i) => i.id === state.selectedIncidentId) || null;
  const sightings = selected ? getIncidentSightings(selected.id) : [];
  const shouldFit = selected && selected.id !== lastRenderedIncidentId;
  lastRenderedIncidentId = selected?.id || null;
  mapEngine.renderTowers();
  mapEngine.renderIncident(selected, sightings, shouldFit);

  renderDetailPanel(selected, sightings);
}

function renderDetailPanel(inc, sightings) {
  const detailEl = document.getElementById('coord-detail-panel');
  if (!inc) {
    lastDetailIncidentId = null;
    detailEl.innerHTML = '<div class="card">Selecciona o crea un incident per operar.</div>';
    return;
  }

  const isSameIncident = lastDetailIncidentId === inc.id;
  const savedScrollTop = isSameIncident ? detailEl.scrollTop : 0;
  lastDetailIncidentId = inc.id;

  const tri = inc.triangulation || {};
  let muniInfo = tri.converged ? getCachedMunicipality(inc.calc_utm_x, inc.calc_utm_y) : null;
  const links = buildMapLinks(inc.calc_lat, inc.calc_lon, inc.calc_utm_x, inc.calc_utm_y, {
    code: inc.code,
    radiusM: inc.uncertainty_radius_m,
    municipality: muniInfo?.municipality || '',
    isPreliminary: Boolean(inc.triangulation?.isPreliminary)
  });
  const radioSuggest = suggestConfirmationTowers(inc, getActiveTowers(), sightings, 2);

  const cutAngleTxt = Number.isFinite(inc.max_cut_angle_deg) ? `${inc.max_cut_angle_deg.toFixed(1)}°` : '—';
  const alertsHtml = [
    tri.converged && tri.isPreliminary
      ? `<div class="banner-alert banner-prelim">TRIANGULACIÓ PRELIMINAR (NO CONFIRMADA): inclou avisos ciutadans pendents de validació. En validar-les o rebre una segona visual professional, passarà a Oficial.</div>`
      : '',
    inc.gdop_warning
      ? `<div class="banner-alert banner-gdop">GEOMETRIA DESFAVORABLE (GDOP): angle de tall ${cutAngleTxt} (&lt; 15°). Demana una visual creuada.</div>`
      : '',
    tri.mode === 'official_divergent'
      ? `<div class="banner-alert banner-gdop">${
          tri.reason === 'too_far'
            ? 'INTERSECCIÓ MASSA LLUNYANA (> 60 km): els raigs es creuen fora del rang operatiu. Revisa els rumbs o demana una visual més propera.'
            : tri.reason === 'short_baseline'
              ? 'LÍNIA BASE INSUFICIENT: els observadors són massa propers entre si respecte al marge GPS per calcular un creuament fiable.'
              : 'VISUALS DIVERGENTS O PARAL·LELES: els raigs no es creuen davant dels observadors.'
        }</div>`
      : '',
    tri.mode === 'preliminary_divergent'
      ? `<div class="banner-alert banner-gdop">${
          tri.reason === 'too_far'
            ? 'INTERSECCIÓ MASSA LLUNYANA (> 45 km): els rumbs ciutadans es creuen massa lluny. Verifica els graus o espera una visual de torre.'
            : tri.reason === 'short_baseline'
              ? 'LÍNIA BASE INSUFICIENT: els avisos ciutadans provenen de posicions massa properes respecte al marge GPS per triangular.'
              : 'AVISOS DIVERGENTS O PARAL·LELS: les visuals ciutadanes no es creuen davant dels observadors (revisa els rumbs o si les posicions són massa properes).'
        }</div>`
      : ''
  ].join('');

  const radioSuggestHtml = radioSuggest.towers.length
    ? `<div class="radio-suggest-box" id="coord-radio-suggest-box">
         <div class="radio-suggest-title">
           Demana confirmació per ràdio ${radioSuggest.isEstimated ? '(estimació sobre visual única)' : ''}
         </div>
         ${radioSuggest.towers
           .map(
             (t) => `<div class="radio-suggest-item">
               <strong>${escapeHtml(t.code)}</strong> (${escapeHtml(t.name)}) · Rumb <strong>${escapeHtml(t.bearingDeg)}° UTM</strong> · ${escapeHtml(t.distanceKm)} km · tall ~${escapeHtml(t.bestCutAngleDeg)}°
             </div>`
           )
           .join('')}
       </div>`
    : '';

  // Classificació de visuals associades en 3 blocs nets: Validades, Nous avisos i Descartades
  const validatedSightings = sightings.filter((s) => s.validation_status === 'validada');
  const pendingSightings = sightings.filter((s) => s.validation_status === 'pendent');
  const discardedSightings = sightings.filter((s) => s.validation_status === 'descartada');

  if (lastTabIncidentId !== inc.id) {
    lastTabIncidentId = inc.id;
    if (validatedSightings.length === 0 && pendingSightings.length > 0) {
      state.activeSightingsTab = 'pendent';
    } else {
      state.activeSightingsTab = 'validada';
    }
  }

  const activeTab = state.activeSightingsTab || 'validada';
  const visibleSightings =
    activeTab === 'pendent'
      ? pendingSightings
      : activeTab === 'descartada'
        ? discardedSightings
        : validatedSightings;

  const emptySightingMsg =
    activeTab === 'pendent'
      ? 'Cap avís nou pendent de validació en aquest incident.'
      : activeTab === 'descartada'
        ? 'Cap visual descartada en aquest incident.'
        : 'Cap visual validada encara en aquest incident.';

  const distRows = tri.converged
    ? sightings
        .filter((s) => s.validation_status !== 'descartada')
        .map((s) => {
          const { distanceM, bearingDeg, bearingValid } = utmDistanceAndBearing(
            s.origin_utm_x,
            s.origin_utm_y,
            inc.calc_utm_x,
            inc.calc_utm_y
          );
          const distTxt = Number.isFinite(distanceM) ? `${(distanceM / 1000).toFixed(2)} km` : '—';
          const obsAzTxt = Number.isFinite(s.azimuth_grid_deg) ? `${s.azimuth_grid_deg.toFixed(1)}°` : '—';
          const realAzTxt = bearingValid && Number.isFinite(bearingDeg) ? `${bearingDeg.toFixed(1)}°` : '—';
          const resTxt =
            s.angular_residual_deg != null && Number.isFinite(s.angular_residual_deg)
              ? `${s.angular_residual_deg}°`
              : '—';
          return `<tr>
            <td><strong>${escapeHtml(s.observer_callsign)}</strong></td>
            <td>${escapeHtml(distTxt)}</td>
            <td>${escapeHtml(obsAzTxt)} / ${escapeHtml(realAzTxt)}</td>
            <td>${escapeHtml(resTxt)}</td>
          </tr>`;
        })
        .join('')
    : '';

  detailEl.innerHTML = `
    ${alertsHtml}
    <div class="card" id="coord-detail-main-card">
      <div class="card-title">
        <span>${escapeHtml(inc.code)}</span>
        <span class="pill ${tri.converged ? (tri.isPreliminary ? 'pill-warn' : 'pill-official') : 'pill-danger'}">${tri.converged ? (tri.isPreliminary ? 'Preliminar' : 'Oficial') : 'Pendent'}</span>
      </div>
      <div style="font-weight:800;margin-bottom:8px;">${escapeHtml(inc.title)}</div>

      <div class="utm-box">${tri.converged ? escapeHtml(formatUtm31T(inc.calc_utm_x, inc.calc_utm_y)) : 'Sense intersecció calculable'}</div>
      ${
        tri.converged
          ? `<div id="inc-municipality-line" class="muni-line">
               ${
                 muniInfo?.municipality
                   ? `Terme municipal estimat: <strong>${escapeHtml(muniInfo.municipality)}</strong>${muniInfo.comarca ? ` (${escapeHtml(muniInfo.comarca)})` : ''}`
                   : state.online
                     ? 'Detectant terme municipal...'
                     : 'Mode offline (municipi no consultable)'
               }
             </div>
             <div style="font-size:0.78rem;color:var(--text-muted);margin:4px 0 8px 0;">
               Incertesa 95%: <strong>±${escapeHtml(inc.uncertainty_radius_m)} m</strong> (El·lipse ${escapeHtml(inc.error_ellipse.semiMajorM)}×${escapeHtml(inc.error_ellipse.semiMinorM)} m) · Tall: <strong>${inc.max_cut_angle_deg.toFixed(1)}°</strong>
             </div>
             <button id="btn-dispatch-emergencies" class="btn btn-primary" style="width:100%;margin-bottom:6px;">
               Enviar ubicació a Equips d'Emergència
             </button>`
          : ''
      }

      ${radioSuggestHtml}

      <div class="form-grid" style="margin-top:8px;">
        <label class="field-lbl">Estat incident
          <select id="inc-status">
            ${INCIDENT_STATUS_OPTIONS.map(
              (opt) => `<option value="${escapeAttr(opt.value)}" ${inc.status === opt.value ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`
            ).join('')}
          </select>
        </label>
        <label class="field-lbl">Unitat confirmació
          <input id="inc-unit" type="text" value="${escapeAttr(inc.assigned_unit || '')}" placeholder="Ex. AG-MN-01" />
        </label>
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px;">
        <button id="exp-radio" class="btn btn-secondary btn-sm">Copiar Ràdio</button>
        ${tri.converged ? `<a class="btn btn-forest btn-sm" href="${escapeAttr(safeHttpUrl(links.icgcFocusMap))}" target="_blank" rel="noopener" title="Obrir topogràfic ICGC amb punt exacte i cercle d'incertesa">ICGC Punt</a>` : ''}
        ${tri.converged ? `<a class="btn btn-secondary btn-sm" href="${escapeAttr(safeHttpUrl(links.googleMapsDir))}" target="_blank" rel="noopener">Ruta Maps</a>` : ''}
        ${tri.converged ? `<button id="exp-gpx" class="btn btn-secondary btn-sm" title="Obrir a OsmAnd / Garmin">GPX</button>` : ''}
        <button id="exp-kml" class="btn btn-secondary btn-sm" title="Obrir a Google Earth o QGIS">KML</button>
        <button id="exp-geojson" class="btn btn-secondary btn-sm" title="Importar a QGIS / SIG">GeoJSON</button>
        <button id="exp-csv" class="btn btn-secondary btn-sm">CSV</button>
        <button id="exp-json" class="btn btn-secondary btn-sm">JSON</button>
        <button id="exp-print" class="btn btn-secondary btn-sm">Informe</button>
        <div style="display:flex;gap:6px;margin-left:auto;">
          ${state.incidents.length >= 2 ? '<button id="btn-merge-inc" class="btn btn-secondary btn-sm" title="Fusionar aquest incident duplicat dins un altre">Fusionar</button>' : ''}
          <button id="btn-delete-inc" class="btn btn-danger-outline btn-sm">Eliminar incident</button>
        </div>
      </div>
    </div>

    ${
      tri.converged
        ? `<div class="card">
             <div class="card-title">Distàncies i residus angulars</div>
             <table class="data-table">
               <thead><tr><th>Unitat</th><th>Dist.</th><th>Rumb / Real</th><th>Residu</th></tr></thead>
               <tbody>${distRows}</tbody>
             </table>
           </div>`
        : ''
    }

    <div class="card" id="coord-sightings-card">
      <div class="card-title">
        <span>Visuals associades (${sightings.length})</span>
        <div style="display:flex;align-items:center;gap:5px;">
          ${pendingSightings.length > 0 ? `<span class="pill pill-warn">${pendingSightings.length} nous</span>` : ''}
          <button id="btn-inc-add-radio" type="button" class="btn btn-secondary btn-sm" title="Afegir visual cantada per emissora a aquest incident">+ Ràdio</button>
        </div>
      </div>
      <div class="sighting-tabs" role="tablist" aria-label="Classificació de visuals associades">
        <button type="button" class="sighting-tab ${activeTab === 'validada' ? 'active' : ''}" data-sight-tab="validada">
          Validades (${validatedSightings.length})
        </button>
        <button type="button" class="sighting-tab ${activeTab === 'pendent' ? 'active' : ''} ${pendingSightings.length > 0 ? 'has-pending' : ''}" data-sight-tab="pendent">
          Nous avisos (${pendingSightings.length})
        </button>
        <button type="button" class="sighting-tab ${activeTab === 'descartada' ? 'active' : ''}" data-sight-tab="descartada">
          Descartades (${discardedSightings.length})
        </button>
      </div>
      <div id="inc-sightings-list" style="display:flex;flex-direction:column;gap:8px;">
        ${
          visibleSightings.length
            ? visibleSightings.map((s) => renderSightingCard(s)).join('')
            : `<p style="font-size:0.8rem;color:var(--text-muted);margin:4px 0;">${emptySightingMsg}</p>`
        }
      </div>
    </div>

    <div class="card">
      <details id="inc-audit-details" class="audit-details">
        <summary>Historial d'auditoria (traçabilitat oficial)</summary>
        <div id="inc-audit-body" class="audit-list">Prem per carregar el registre...</div>
      </details>
    </div>
  `;

  // Sincronització automàtica de comarca i sector amb el focus triangulat (PostGIS / ICGC)
  if (tri.converged && muniInfo?.comarca) {
    queueMicrotask(() => syncIncidentTerritoryFromGeocoder(inc, muniInfo));
  }

  // Resolució asíncrona del terme municipal (amb caché de 100 m)
  if (tri.converged && !muniInfo && state.online) {
    const targetId = inc.id;
    resolveMunicipality(inc.calc_lat, inc.calc_lon, inc.calc_utm_x, inc.calc_utm_y).then((resolved) => {
      if (resolved?.comarca) {
        syncIncidentTerritoryFromGeocoder(inc, resolved);
      }
      if (state.selectedIncidentId !== targetId) return;
      muniInfo = resolved;
      const line = document.getElementById('inc-municipality-line');
      if (!line) return;
      if (resolved?.municipality) {
        line.innerHTML = `Terme municipal estimat: <strong>${escapeHtml(resolved.municipality)}</strong>${resolved.comarca ? ` (${escapeHtml(resolved.comarca)})` : ''}`;
      } else {
        line.textContent = `Comarca assignada: ${inc.comarca}`;
      }
    });
  }

  document.getElementById('inc-status').onchange = (e) =>
    syncService.applyIncidentLocal({ ...inc, status: e.target.value });
  document.getElementById('inc-unit').onchange = (e) =>
    syncService.applyIncidentLocal({ ...inc, assigned_unit: e.target.value.trim() });

  const dispatchBtn = document.getElementById('btn-dispatch-emergencies');
  if (dispatchBtn) {
    dispatchBtn.onclick = () => openEmergencyDispatchModal(inc, sightings, muniInfo);
  }

  document.getElementById('exp-radio').onclick = async () => {
    const txt = buildRadioWhatsAppSummary(inc, sightings, muniInfo);
    await navigator.clipboard?.writeText(txt).catch(() => {});
    showToast('Fitxa estructurada copiada al porta-retalls.');
  };
  const gpxBtn = document.getElementById('exp-gpx');
  if (gpxBtn) gpxBtn.onclick = () => exportIncidentGpx(inc, sightings, muniInfo);
  document.getElementById('exp-kml').onclick = () => exportIncidentKml(inc, sightings, muniInfo);
  document.getElementById('exp-geojson').onclick = () => exportIncidentGeoJson(inc, sightings);
  document.getElementById('exp-csv').onclick = () => exportIncidentCsv(inc, sightings);
  document.getElementById('exp-json').onclick = () => exportIncidentJson(inc, sightings);
  document.getElementById('exp-print').onclick = () => openPrintableReport(inc, sightings, muniInfo);

  const mergeBtn = document.getElementById('btn-merge-inc');
  if (mergeBtn) mergeBtn.onclick = () => openMergeIncidentModal(inc);

  const incRadioBtn = document.getElementById('btn-inc-add-radio');
  if (incRadioBtn) incRadioBtn.onclick = () => openRadioSightingModal(inc.id);

  const delBtn = document.getElementById('btn-delete-inc');
  if (delBtn) {
    delBtn.onclick = async () => {
      const ok = confirm(
        `Vols eliminar definitivament l'incident ${inc.code} ("${inc.title}")?

Les visuals associades quedaran a l'Arxiu de visuals descartades (es podran consultar i recuperar en qualsevol moment).`
      );
      if (!ok) return;
      try {
        await syncService.deleteIncident(inc.id);
        showToast(`Incident ${inc.code} eliminat i visuals arxivades.`);
      } catch (err) {
        showToast(`No s'ha pogut eliminar l'incident: ${err.message}`);
      }
    };
  }

  const auditDetails = document.getElementById('inc-audit-details');
  if (auditDetails) {
    auditDetails.ontoggle = async () => {
      if (!auditDetails.open) return;
      const body = document.getElementById('inc-audit-body');
      if (!body) return;
      body.textContent = 'Carregant historial...';
      const rows = await syncService.getIncidentAuditLog(inc.id);
      body.innerHTML = rows.length
        ? rows.map(formatAuditEntry).join('')
        : '<span style="font-size:0.78rem;color:var(--text-muted);">Encara no hi ha moviments registrats en aquest incident.</span>';
    };
  }

  const bindSightingCardEvents = (rootEl) => {
    rootEl.querySelectorAll('[data-sight-action]').forEach((btn) => {
      btn.onclick = async () => {
        const s = state.sightings.find((x) => x.id === btn.dataset.sightId);
        if (!s) return;
        const act = btn.dataset.sightAction;
        if (act === 'validate') await syncService.applySightingLocal({ ...s, validation_status: 'validada' });
        if (act === 'discard') await syncService.applySightingLocal({ ...s, validation_status: 'descartada' });
        if (act === 'force') await syncService.applySightingLocal({ ...s, force_include: !s.force_include });
      };
    });

    rootEl.querySelectorAll('[data-weight-id]').forEach((sel) => {
      sel.onchange = async () => {
        const s = state.sightings.find((x) => x.id === sel.dataset.weightId);
        if (!s) return;
        await syncService.applySightingLocal({ ...s, weight_multiplier: Number(sel.value) });
      };
    });
  };

  // Canvi de pestanya in-place (sense reescriure tot el panell ni fer saltar l'scroll)
  detailEl.querySelectorAll('[data-sight-tab]').forEach((btn) => {
    btn.onclick = () => {
      const nextTab = btn.dataset.sightTab;
      state.activeSightingsTab = nextTab;

      detailEl.querySelectorAll('[data-sight-tab]').forEach((tBtn) => {
        tBtn.classList.toggle('active', tBtn.dataset.sightTab === nextTab);
      });

      const listHost = document.getElementById('inc-sightings-list');
      if (!listHost) return;

      const listData =
        nextTab === 'pendent'
          ? pendingSightings
          : nextTab === 'descartada'
            ? discardedSightings
            : validatedSightings;

      const emptyTxt =
        nextTab === 'pendent'
          ? 'Cap avís nou pendent de validació en aquest incident.'
          : nextTab === 'descartada'
            ? 'Cap visual descartada en aquest incident.'
            : 'Cap visual validada encara en aquest incident.';

      listHost.innerHTML = listData.length
        ? listData.map((s) => renderSightingCard(s)).join('')
        : `<p style="font-size:0.8rem;color:var(--text-muted);margin:4px 0;">${emptyTxt}</p>`;

      bindSightingCardEvents(listHost);
    };
  });

  bindSightingCardEvents(detailEl);

  // Restaurar la posició d'scroll exacta quan es re-renderitza el mateix incident
  detailEl.scrollTop = savedScrollTop;
}

function renderSightingCard(s) {
  const profile = ROLE_PROFILE[s.observer_role] || ROLE_PROFILE.pvi;
  const cant = s.smoke_cant || {};
  const cantSummary = formatSmokeCantSummary(cant);
  const photoSrc = safeImageSrc(s.photo_data || s.photo_url);
  const isDiscarded = s.validation_status === 'descartada';
  const pillClass = s.is_outlier
    ? 'pill-danger'
    : s.validation_status === 'validada'
      ? 'pill-official'
      : isDiscarded
        ? 'pill-muted'
        : 'pill-warn';

  return `
    <div class="sighting-card ${s.is_outlier ? 'outlier' : ''} ${s.validation_status === 'pendent' ? 'pending' : ''} ${isDiscarded ? 'discarded' : ''}">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
        <strong>${escapeHtml(s.observer_callsign)} <span style="font-weight:500;color:var(--text-muted);">(${escapeHtml(profile.label)})</span></strong>
        <span class="pill ${pillClass}">
          ${s.is_outlier ? 'OUTLIER' : escapeHtml(formatValidationStatus(s.validation_status))}
        </span>
      </div>
      <div>Rumb: <strong>${Number.isFinite(s.azimuth_grid_deg) ? `${s.azimuth_grid_deg.toFixed(1)}° UTM` : '—'}</strong> (${escapeHtml(s.azimuth_magnetic_deg)}° MAG) · GPS ±${escapeHtml(s.gps_accuracy_m)} m</div>
      ${cantSummary ? `<div style="color:var(--text-muted);">${escapeHtml(cantSummary)}</div>` : ''}
      ${cant.alineacions ? `<div style="font-style:italic;">“${escapeHtml(cant.alineacions)}”</div>` : ''}
      ${photoSrc ? `<img class="photo-thumb" src="${escapeAttr(photoSrc)}" alt="Foto columna capturada per ${escapeAttr(s.observer_callsign)}" />` : ''}
      <div style="display:flex;flex-wrap:wrap;gap:5px;align-items:center;margin-top:4px;">
        ${s.validation_status !== 'validada' ? `<button class="btn btn-forest btn-sm" data-sight-action="validate" data-sight-id="${escapeAttr(s.id)}">${isDiscarded ? 'Restaurar i validar' : 'Validar'}</button>` : ''}
        ${!isDiscarded ? `<button class="btn btn-secondary btn-sm" data-sight-action="discard" data-sight-id="${escapeAttr(s.id)}">Descartar</button>` : ''}
        ${s.is_outlier ? `<button class="btn btn-amber btn-sm" data-sight-action="force" data-sight-id="${escapeAttr(s.id)}">Forçar inclusió</button>` : ''}
        ${
          !isDiscarded
            ? `<select data-weight-id="${escapeAttr(s.id)}" aria-label="Pes estadístic" style="padding:4px 6px;font-size:0.75rem;">
                 ${[0.25, 0.5, 1.0, 1.5, 2.0]
                   .map((w) => `<option value="${w}" ${Number(s.weight_multiplier) === w ? 'selected' : ''}>Pes ×${w}</option>`)
                   .join('')}
               </select>`
            : ''
        }
      </div>
    </div>`;
}
