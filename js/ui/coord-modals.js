/**
 * @fileoverview Modals avançats de Sala de Control (Coordinació) v2.9.0:
 * - Entrada ràpida "+ Visual per Ràdio" (torre, clic al mapa o UTM)
 * - Fusió d'incidents duplicats amb traçabilitat
 * - Gestor dinàmic de Torres i Punts de Guaita (CRUD + importació/exportació CSV)
 * - Panell d'Estadístiques de Campanya (KPIs, rànquing d'activitat, CSV i informe imprimible)
 * - Control de personal / agents sense SQL (public.profiles)
 * @project Guaita31T
 * @module ui/coord-modals
 * @version 3.5.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import {
  state,
  isClosedStatus,
  getAllTowers,
  getActiveTowers,
  getTowerByIdFromState,
  getIncidentSightings,
  getArchivedDiscardedSightings,
  notifyState,
  isCitizenPortalActive,
  resolveDateRangeWindow,
  isTimestampInWindow
} from '../core/state.js';
import {
  magneticToGridAzimuth,
  utm31TToLatLon,
  latLonToUtm31T,
  utmDistanceAndBearing,
  isValidUtm31T,
  formatUtm31T,
  ROLE_PROFILE
} from '../core/geo-math.js';
import { formatIncidentStatus } from '../core/labels.js';
import {
  SECTORS_CATALOG,
  getAllComarques,
  getSectorNameById,
  parseTowersCsv,
  parseStaffCsv,
  parseStaffMatrix,
  buildStaffCsvTemplate
} from '../data/towers-catalog.js';
import { readXlsxWorkbook, pickStaffWorksheet } from '../utils/xlsx-reader.js';
import { APP_VERSION, FEATURE_FLAGS } from '../config/supabase-config.js';

export { parseTowersCsv, parseStaffCsv, buildStaffCsvTemplate };

function validateUtm31TInput(utmX, utmY) {
  if (!Number.isFinite(utmX) || !Number.isFinite(utmY)) {
    return 'Coordenades UTM 31T no vàlides: cal introduir valors numèrics.';
  }
  if (isValidUtm31T(utmX, utmY)) return null;
  if (utmX > 1000000 && utmY < 1000000) {
    return 'Sembla que has intercanviat X (Est) i Y (Nord): X ha de tenir 6 dígits (100.000–900.000) i Y 7 dígits (3.500.000–5.500.000).';
  }
  if (utmX < 100000 || utmX > 900000) {
    return 'Coordenada Est (X) fora del rang UTM 31T (100.000–900.000): comprova si hi ha un dígit de més o de menys.';
  }
  if (utmY < 3500000 || utmY > 5500000) {
    return 'Coordenada Nord (Y) fora del rang UTM 31T (3.500.000–5.500.000): comprova si hi ha un dígit de més o de menys.';
  }
  return 'Coordenades fora del domini vàlid ETRS89 UTM Fus 31T.';
}
import { syncService } from '../services/sync-service.js';
import { authService, validatePasswordStrength, formatAuthErrorMessage, PASSWORD_POLICY_HINT } from '../services/auth-service.js';
import { mapEngine } from '../map/map-engine.js';
import { showToast } from '../app.js';
import { escapeHtml, escapeAttr, safeImageSrc } from '../utils/sanitize.js';

function getOrCreateModal(id) {
  let modal = document.getElementById(id);
  if (!modal) {
    modal = document.createElement('div');
    modal.id = id;
    modal.className = 'modal-backdrop';
    document.body.appendChild(modal);
  }
  return modal;
}

function downloadFile(filename, content, mimeType) {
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

function showPickBanner(message, onCancel) {
  const hud = document.getElementById('map-pick-hud');
  if (!hud) return;
  hud.innerHTML = `
    <span>${escapeHtml(message)}</span>
    <button id="map-pick-cancel" type="button" class="btn btn-secondary btn-sm">Cancel·lar</button>
  `;
  hud.classList.remove('hidden');
  document.getElementById('map-pick-cancel').onclick = () => {
    hud.classList.add('hidden');
    mapEngine.cancelPointPick();
    if (typeof onCancel === 'function') onCancel();
  };
}

function hidePickBanner() {
  const hud = document.getElementById('map-pick-hud');
  if (hud) hud.classList.add('hidden');
}

/* ============================================================================
 * 1. ENTRADA RÀPIDA «+ VISUAL PER RÀDIO» DES DE COORDINACIÓ
 * ========================================================================== */
export function openRadioSightingModal(defaultIncidentId = null, prefill = null) {
  const modal = getOrCreateModal('radio-sighting-modal');
  const towers = getActiveTowers();
  const activeIncidents = state.incidents.filter((i) => !isClosedStatus(i.status));
  const selectedIncId = prefill?.incidentId ?? defaultIncidentId ?? state.selectedIncidentId ?? '';

  const draft = {
    sourceMode: prefill?.sourceMode || 'tower',
    towerId: prefill?.towerId || (towers[0]?.id || ''),
    callsign: prefill?.callsign || (towers[0]?.code || 'T-GUAITA'),
    role: prefill?.role || 'tower',
    utmX: prefill?.utmX ?? (towers[0]?.utm_x || 425000),
    utmY: prefill?.utmY ?? (towers[0]?.utm_y || 4598000),
    azimuth: prefill?.azimuth ?? '',
    bearingRef: prefill?.bearingRef || 'grid', // 'grid' (alidada/UTM) | 'magnetic'
    incidentId: selectedIncId,
    notes: prefill?.notes || ''
  };

  modal.innerHTML = `
    <div class="card modal-card" style="max-width:500px;">
      <div class="card-title">
        <span>+ Entrada Ràpida de Visual per Ràdio</span>
        <button id="radio-close" type="button" class="btn btn-secondary btn-sm">✕</button>
      </div>
      <p style="margin:0 0 10px 0;font-size:0.8rem;color:var(--text-muted);">
        Introdueix en segons un rumb cantat per emissora (Torre, Unitat PVI, ADF o Guarda) sense que l'agent hagi d'usar el mòbil.
      </p>

      <form id="radio-form" style="display:flex;flex-direction:column;gap:10px;">
        <div class="form-grid">
          <label class="field-lbl">Origen de la visual
            <select id="r-tower">
              <option value="">— Punt manual / Clic al mapa —</option>
              ${towers.map((t) => `<option value="${escapeAttr(t.id)}" ${draft.towerId === t.id && draft.sourceMode === 'tower' ? 'selected' : ''}>${escapeHtml(t.code)} · ${escapeHtml(t.name)}</option>`).join('')}
            </select>
          </label>
          <label class="field-lbl">Destí
            <select id="r-incident">
              <option value="">— Safata pendent d'agrupar —</option>
              ${activeIncidents.map((i) => `<option value="${escapeAttr(i.id)}" ${draft.incidentId === i.id ? 'selected' : ''}>${escapeHtml(i.code)} · ${escapeHtml((i.title || '').slice(0, 28))}</option>`).join('')}
            </select>
          </label>
        </div>

        <div class="form-grid">
          <label class="field-lbl">Indicatiu unitat / torre
            <input id="r-callsign" type="text" required value="${escapeAttr(draft.callsign)}" placeholder="Ex. T-OBAC o ADF-247" />
          </label>
          <label class="field-lbl">Rol observador
            <select id="r-role">
              <option value="tower" ${draft.role === 'tower' ? 'selected' : ''}>Torre / Guaita fixa (±1.5°)</option>
              <option value="pvi" ${draft.role === 'pvi' ? 'selected' : ''}>Vigilant / Agent (±3°)</option>
              <option value="park_ranger" ${draft.role === 'park_ranger' ? 'selected' : ''}>Guarda de Parc (±3°)</option>
              <option value="adf" ${draft.role === 'adf' ? 'selected' : ''}>ADF (±3°)</option>
              ${state.demoMode || syncService.mode === 'simulator' ? `<option value="citizen" ${draft.role === 'citizen' ? 'selected' : ''}>Ciutadà (±6° · Pendent)</option>` : ''}
            </select>
          </label>
        </div>

        <div class="form-grid" style="align-items:end;">
          <label class="field-lbl">UTM 31T Est (X)
            <input id="r-utmx" type="number" step="1" required value="${Math.round(draft.utmX)}" />
          </label>
          <label class="field-lbl">UTM 31T Nord (Y)
            <input id="r-utmy" type="number" step="1" required value="${Math.round(draft.utmY)}" />
          </label>
        </div>
        <button id="r-pick-map" type="button" class="btn btn-secondary btn-sm">Marcar posició de l'observador al mapa (1 clic)</button>

        <div class="form-grid">
          <label class="field-lbl">Azimut cantat (0–359.9°)
            <input id="r-azimuth" type="number" min="0" max="359.9" step="0.1" required value="${escapeAttr(draft.azimuth)}" placeholder="Ex. 184.5" autofocus />
          </label>
          <label class="field-lbl">Referència del rumb
            <select id="r-ref">
              <option value="grid" ${draft.bearingRef === 'grid' ? 'selected' : ''}>Alidada / Nord Mapa (UTM)</option>
              <option value="magnetic" ${draft.bearingRef === 'magnetic' ? 'selected' : ''}>Brúixola Magnètica (aplica δ +1.9°)</option>
            </select>
          </label>
        </div>

        <label class="field-lbl">Observacions de la columna (opcional)
          <input id="r-notes" type="text" value="${escapeAttr(draft.notes)}" placeholder="Ex. fum gris fosc en augment rere carena" />
        </label>

        <div style="display:flex;gap:8px;margin-top:4px;">
          <button type="submit" class="btn btn-primary" style="flex:1;">Registrar Visual i Recalcular</button>
          <button id="radio-cancel" type="button" class="btn btn-secondary">Cancel·lar</button>
        </div>
      </form>
    </div>
  `;

  modal.classList.remove('hidden');
  const close = () => modal.classList.add('hidden');
  document.getElementById('radio-close').onclick = close;
  document.getElementById('radio-cancel').onclick = close;

  const selTower = document.getElementById('r-tower');
  const inpCallsign = document.getElementById('r-callsign');
  const selRole = document.getElementById('r-role');
  const inpX = document.getElementById('r-utmx');
  const inpY = document.getElementById('r-utmy');

  selTower.onchange = () => {
    const t = getTowerByIdFromState(selTower.value);
    if (!t) return;
    inpCallsign.value = t.code;
    selRole.value = 'tower';
    inpX.value = Math.round(t.utm_x);
    inpY.value = Math.round(t.utm_y);
  };

  document.getElementById('r-pick-map').onclick = () => {
    const currentSnapshot = {
      sourceMode: 'manual',
      towerId: '',
      callsign: inpCallsign.value.trim() || 'UNITAT-RADIO',
      role: selRole.value === 'tower' ? 'pvi' : selRole.value,
      azimuth: document.getElementById('r-azimuth').value,
      bearingRef: document.getElementById('r-ref').value,
      incidentId: document.getElementById('r-incident').value,
      notes: document.getElementById('r-notes').value
    };
    close();
    showPickBanner('Fes clic sobre el mapa per fixar la posició de la unitat de ràdio.', () => {
      openRadioSightingModal(defaultIncidentId, currentSnapshot);
    });
    mapEngine.startPointPick((pt) => {
      hidePickBanner();
      openRadioSightingModal(defaultIncidentId, {
        ...currentSnapshot,
        utmX: pt.utmX,
        utmY: pt.utmY
      });
      showToast(`Posició capturada: ${formatUtm31T(pt.utmX, pt.utmY)}`);
    });
  };

  document.getElementById('radio-form').onsubmit = async (e) => {
    e.preventDefault();
    const utmX = Number(inpX.value);
    const utmY = Number(inpY.value);
    const rawAz = Number(document.getElementById('r-azimuth').value);
    const utmErr = validateUtm31TInput(utmX, utmY);
    if (utmErr) {
      showToast(utmErr);
      return;
    }
    if (!Number.isFinite(rawAz) || rawAz < 0 || rawAz >= 360) {
      showToast('Revisa l’azimut cantat (ha d’estar entre 0 i 359.9°).');
      return;
    }

    const ll = utm31TToLatLon(utmX, utmY);
    if (!Number.isFinite(ll.lat) || !Number.isFinite(ll.lon)) {
      showToast('No s’han pogut convertir les coordenades UTM 31T.');
      return;
    }
    const refMode = document.getElementById('r-ref').value;
    let magDeg = rawAz;
    let gridDeg = rawAz;
    let convDeg = 0;

    if (refMode === 'magnetic') {
      const conv = magneticToGridAzimuth(rawAz, ll.lat, ll.lon, state.declinationDeg);
      gridDeg = conv.gridDeg;
      convDeg = conv.convergenceDeg;
    } else {
      const conv = magneticToGridAzimuth(0, ll.lat, ll.lon, state.declinationDeg);
      convDeg = conv.convergenceDeg;
      magDeg = ((rawAz - state.declinationDeg + convDeg) % 360 + 360) % 360;
    }

    const role = selRole.value;
    const profile = ROLE_PROFILE[role] || ROLE_PROFILE.pvi;
    const targetIncId = document.getElementById('r-incident').value || null;
    const noteTxt = document.getElementById('r-notes').value.trim();

    try {
      await syncService.pushSighting({
        incident_id: targetIncId,
        observer_callsign: inpCallsign.value.trim().toUpperCase(),
        observer_role: role,
        origin_lat: Number(ll.lat.toFixed(6)),
        origin_lon: Number(ll.lon.toFixed(6)),
        origin_utm_x: Number(utmX.toFixed(1)),
        origin_utm_y: Number(utmY.toFixed(1)),
        gps_accuracy_m: role === 'tower' ? 1 : 15,
        azimuth_magnetic_deg: Number(magDeg.toFixed(1)),
        declination_deg: state.declinationDeg,
        convergence_deg: Number(convDeg.toFixed(2)),
        azimuth_grid_deg: Number(gridDeg.toFixed(1)),
        angular_sigma_deg: profile.angularSigmaDeg,
        validation_status: role === 'citizen' ? 'pendent' : 'validada',
        smoke_cant: { alineacions: noteTxt ? (role === 'citizen' ? noteTxt : `[Ràdio] ${noteTxt}`) : (role === 'citizen' ? 'Avís ciutadà simulat' : 'Visual introduïda per emissora des de Sala de Control') }
      });

      if (targetIncId) state.selectedIncidentId = targetIncId;
      notifyState('radio_sighting_added');
      close();
      showToast(`Visual de ${inpCallsign.value.trim().toUpperCase()} (${gridDeg.toFixed(1)}° UTM) registrada.`);
    } catch (err) {
      showToast(`Error registrant visual per ràdio: ${err.message}`);
    }
  };
}

/* ============================================================================
 * 2. FUSIÓ D'INCIDENTS DUPLICATS
 * ========================================================================== */
export function openMergeIncidentModal(sourceIncident) {
  if (!sourceIncident) return;
  const others = state.incidents.filter((i) => i.id !== sourceIncident.id);
  if (!others.length) {
    showToast('Cal tenir com a mínim 2 incidents per poder fusionar-ne un.');
    return;
  }

  const modal = getOrCreateModal('merge-incident-modal');
  const sourceSightings = getIncidentSightings(sourceIncident.id);

  modal.innerHTML = `
    <div class="card modal-card" style="max-width:460px;">
      <div class="card-title">
        <span>Fusionar incident duplicat</span>
        <button id="merge-close" type="button" class="btn btn-secondary btn-sm">✕</button>
      </div>
      <p style="margin:0 0 10px 0;font-size:0.84rem;color:var(--text-muted);">
        Les <strong>${sourceSightings.length} visuals</strong> de <strong>${escapeHtml(sourceIncident.code)}</strong> («${escapeHtml(sourceIncident.title)}») es traslladaran a l'incident destí seleccionat, es recalcularà la triangulació i el duplicat quedarà eliminat amb registre a l'auditoria.
      </p>

      <label class="field-lbl" style="margin-bottom:12px;">Incident principal (destí)
        <select id="merge-target-select">
          ${others
            .map(
              (o) => `<option value="${escapeAttr(o.id)}">${escapeHtml(o.code)} · ${escapeHtml(o.title)} (${escapeHtml(formatIncidentStatus(o.status))})</option>`
            )
            .join('')}
        </select>
      </label>

      <div style="display:flex;gap:8px;">
        <button id="merge-confirm" type="button" class="btn btn-primary" style="flex:1;">Confirmar Fusió</button>
        <button id="merge-cancel" type="button" class="btn btn-secondary">Cancel·lar</button>
      </div>
    </div>
  `;

  modal.classList.remove('hidden');
  const close = () => modal.classList.add('hidden');
  document.getElementById('merge-close').onclick = close;
  document.getElementById('merge-cancel').onclick = close;

  document.getElementById('merge-confirm').onclick = async () => {
    const targetId = document.getElementById('merge-target-select').value;
    if (!targetId) return;
    try {
      const res = await syncService.mergeIncidents(sourceIncident.id, targetId);
      close();
      showToast(`${res.sourceCode} fusionat dins ${res.targetCode} (${res.movedCount} visuals traslladades).`);
    } catch (err) {
      showToast(`Error en fusionar incidents: ${err.message}`);
    }
  };
}

/* ============================================================================
 * 3. GESTOR DINÀMIC DE TORRES I PUNTS DE GUAITA (+ CSV)
 * ========================================================================== */
// parseTowersCsv importada i re-exportada des de data/towers-catalog.js

export function openTowersManagerModal(editDraft = null) {
  const modal = getOrCreateModal('towers-manager-modal');
  const towers = getAllTowers();
  const d = editDraft || {
    id: '',
    code: '',
    name: '',
    sectorId: 'METRO_NORD',
    comarca: 'Vallès Occidental',
    utm_x: '',
    utm_y: '',
    elevation_m: ''
  };
  const selectedSectorId = d.sectorId || d.sector_id || 'METRO_NORD';
  const baseComarques = getAllComarques();
  const comarcaOptions =
    d.comarca && !baseComarques.includes(d.comarca)
      ? [d.comarca, ...baseComarques]
      : baseComarques;

  modal.innerHTML = `
    <div class="card modal-card" style="max-width:760px;max-height:88dvh;overflow-y:auto;">
      <div class="card-title">
        <span>Catàleg Dinàmic de Torres i Punts de Guaita (${towers.length})</span>
        <button id="tm-close" type="button" class="btn btn-secondary btn-sm">✕</button>
      </div>

      <form id="tm-form" class="sub-card" style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px;">
        <div style="font-size:0.8rem;font-weight:800;color:var(--forest-green);">
          ${d.id ? `Editant punt fix: ${escapeHtml(d.code)}` : 'Afegir nova torre o punt fix'}
        </div>
        <div class="form-grid-3">
          <label class="field-lbl">Codi (indicatiu)
            <input id="tm-code" type="text" required value="${escapeAttr(d.code)}" placeholder="Ex. T-MOLA" />
          </label>
          <label class="field-lbl">Nom del punt
            <input id="tm-name" type="text" required value="${escapeAttr(d.name)}" placeholder="Ex. La Mola (Sant Llorenç)" />
          </label>
          <label class="field-lbl">Altitud (m)
            <input id="tm-elev" type="number" value="${escapeAttr(d.elevation_m)}" placeholder="1104" />
          </label>
        </div>
        <div class="form-grid-4">
          <label class="field-lbl">Sector
            <select id="tm-sector">
              ${SECTORS_CATALOG.map((s) => `<option value="${escapeAttr(s.id)}" ${selectedSectorId === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
            </select>
          </label>
          <label class="field-lbl">Comarca
            <select id="tm-comarca">
              ${comarcaOptions.map((c) => `<option value="${escapeAttr(c)}" ${d.comarca === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
            </select>
          </label>
          <label class="field-lbl">UTM 31T Est (X)
            <input id="tm-utmx" type="number" step="0.1" required value="${escapeAttr(d.utm_x)}" placeholder="418050" />
          </label>
          <label class="field-lbl">UTM 31T Nord (Y)
            <input id="tm-utmy" type="number" step="0.1" required value="${escapeAttr(d.utm_y)}" placeholder="4610200" />
          </label>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          <button type="submit" class="btn btn-forest btn-sm">${d.id ? 'Guardar canvis' : '+ Afegir punt fix'}</button>
          <button id="tm-pick-map" type="button" class="btn btn-secondary btn-sm">Triar coordenades al mapa</button>
          ${d.id ? '<button id="tm-reset-form" type="button" class="btn btn-secondary btn-sm">Cancel·lar edició</button>' : ''}
          <label class="btn btn-secondary btn-sm" style="margin-left:auto;cursor:pointer;">
            Importar CSV
            <input id="tm-csv-file" type="file" accept=".csv,text/csv" style="display:none;" />
          </label>
          <button id="tm-csv-tpl" type="button" class="btn btn-secondary btn-sm">Plantilla CSV</button>
        </div>
      </form>

      <div style="overflow-x:auto;">
        <table class="data-table">
          <thead>
            <tr>
              <th>Codi</th>
              <th>Nom</th>
              <th>Sector / Comarca</th>
              <th>ETRS89 UTM 31T</th>
              <th>Estat</th>
              <th>Accions</th>
            </tr>
          </thead>
          <tbody>
            ${towers
              .map(
                (t) => `
                <tr style="${t.is_active === false ? 'opacity:0.55;' : ''}">
                  <td style="white-space:nowrap;"><strong>${escapeHtml(t.code)}</strong></td>
                  <td>${escapeHtml(t.name)} <span style="color:var(--text-muted);white-space:nowrap;">(${escapeHtml(t.elevation_m)}&nbsp;m)</span></td>
                  <td>${escapeHtml(t.sectorName)}<br><span style="color:var(--text-muted);font-size:0.72rem;">${escapeHtml(t.comarca)}</span></td>
                  <td style="font-family:ui-monospace,monospace;font-size:0.74rem;white-space:nowrap;">${Number.isFinite(t.utm_x) ? `${Math.round(t.utm_x)} E` : '—'} · ${Number.isFinite(t.utm_y) ? `${Math.round(t.utm_y)} N` : '—'}</td>
                  <td>
                    <button type="button" class="btn btn-sm ${t.is_active !== false ? 'btn-forest' : 'btn-secondary'}" data-tm-toggle="${escapeAttr(t.id)}">
                      ${t.is_active !== false ? 'Activa' : 'Inactiva'}
                    </button>
                  </td>
                  <td style="white-space:nowrap;">
                    <button type="button" class="btn btn-secondary btn-sm" data-tm-edit="${escapeAttr(t.id)}">Editar</button>
                    <button type="button" class="btn btn-danger-outline btn-sm" data-tm-del="${escapeAttr(t.id)}">Eliminar</button>
                  </td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  modal.classList.remove('hidden');
  const close = () => modal.classList.add('hidden');
  document.getElementById('tm-close').onclick = close;

  const resetBtn = document.getElementById('tm-reset-form');
  if (resetBtn) resetBtn.onclick = () => openTowersManagerModal(null);

  document.getElementById('tm-pick-map').onclick = () => {
    const snap = {
      id: d.id,
      code: document.getElementById('tm-code').value.trim(),
      name: document.getElementById('tm-name').value.trim(),
      sectorId: document.getElementById('tm-sector').value,
      comarca: document.getElementById('tm-comarca').value,
      elevation_m: document.getElementById('tm-elev').value
    };
    close();
    showPickBanner('Fes clic al mapa per situar la torre o punt de guaita.', () => {
      openTowersManagerModal(snap);
    });
    mapEngine.startPointPick((pt) => {
      hidePickBanner();
      openTowersManagerModal({ ...snap, utm_x: pt.utmX, utm_y: pt.utmY });
      showToast(`Coordenades de torre capturades: ${formatUtm31T(pt.utmX, pt.utmY)}`);
    });
  };

  document.getElementById('tm-form').onsubmit = async (e) => {
    e.preventDefault();
    const utmX = Number(document.getElementById('tm-utmx').value);
    const utmY = Number(document.getElementById('tm-utmy').value);
    const utmErr = validateUtm31TInput(utmX, utmY);
    if (utmErr) {
      showToast(utmErr);
      return;
    }
    const sectorId = document.getElementById('tm-sector').value;
    try {
      await syncService.saveTower({
        id: d.id || undefined,
        code: document.getElementById('tm-code').value.trim().toUpperCase(),
        name: document.getElementById('tm-name').value.trim(),
        sectorId,
        sectorName: getSectorNameById(sectorId),
        comarca: document.getElementById('tm-comarca').value,
        utm_x: utmX,
        utm_y: utmY,
        elevation_m: Number(document.getElementById('tm-elev').value || 0) || 0,
        is_active: true
      });
      mapEngine.renderTowers();
      showToast('Catàleg de torres actualitzat.');
      openTowersManagerModal(null);
    } catch (err) {
      showToast(`Error desant torre: ${err.message}`);
    }
  };

  document.getElementById('tm-csv-tpl').onclick = () => {
    const csv = [
      'code,name,sector_id,comarca,utm_x,utm_y,elevation_m',
      'T-MOLA,La Mola (Sant Llorenç),METRO_NORD,Vallès Occidental,418037,4610134,1104',
      'T-TAGA,Tagamanent,METRO_NORD,Vallès Oriental,441812,4621810,1055'
    ].join('\n');
    downloadFile('guaita31t_plantilla_torres.csv', csv, 'text/csv;charset=utf-8');
  };

  document.getElementById('tm-csv-file').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const rows = parseTowersCsv(text);
      if (!rows.length) {
        showToast('El CSV no conté files vàlides (calen code, name i utm_x/utm_y o lat/lon).');
        return;
      }
      const imported = await syncService.importTowersBatch(rows);
      mapEngine.renderTowers();
      showToast(`${imported} punts fixos importats correctament.`);
      openTowersManagerModal(null);
    } catch (err) {
      showToast(`Error important CSV: ${err.message}`);
    }
  };

  modal.querySelectorAll('[data-tm-toggle]').forEach((btn) => {
    btn.onclick = async () => {
      const t = getTowerByIdFromState(btn.dataset.tmToggle);
      if (!t) return;
      try {
        await syncService.saveTower({ ...t, is_active: !(t.is_active !== false) });
        mapEngine.renderTowers();
        openTowersManagerModal(null);
      } catch (err) {
        showToast(`Error actualitzant estat: ${err.message}`);
      }
    };
  });

  modal.querySelectorAll('[data-tm-edit]').forEach((btn) => {
    btn.onclick = () => {
      const t = getTowerByIdFromState(btn.dataset.tmEdit);
      if (t) openTowersManagerModal(t);
    };
  });

  modal.querySelectorAll('[data-tm-del]').forEach((btn) => {
    btn.onclick = async () => {
      const t = getTowerByIdFromState(btn.dataset.tmDel);
      if (!t) return;
      if (!confirm(`Vols eliminar el punt fix ${t.code} (${t.name})?`)) return;
      try {
        await syncService.deleteTower(t.id);
        mapEngine.renderTowers();
        showToast(`Punt fix ${t.code} eliminat.`);
        openTowersManagerModal(null);
      } catch (err) {
        showToast(`Error eliminant torre: ${err.message}`);
      }
    };
  });
}

/* ============================================================================
 * 4. PANELL DE RESUM OPERATIU I ESTADÍSTIQUES DE CAMPANYA (KPIs)
 * ========================================================================== */
function computeCampaignStats(sectorFilter = 'ALL', dateWindow = null) {
  const incidents = state.incidents.filter((i) => {
    if (sectorFilter !== 'ALL' && i.sectorId !== sectorFilter) return false;
    if (dateWindow && !isTimestampInWindow(i.created_at, dateWindow)) return false;
    return true;
  });
  const incIds = new Set(incidents.map((i) => i.id));
  const sightings = state.sightings.filter((s) => {
    if (s.incident_id) {
      return incIds.has(s.incident_id);
    }
    if (sectorFilter !== 'ALL') return false;
    if (dateWindow && !isTimestampInWindow(s.captured_at, dateWindow)) return false;
    return true;
  });

  const byStatus = { detectat: 0, en_verificacio: 0, confirmat: 0, falsa_alarma: 0, tancat: 0 };
  const bySector = {};
  const byComarca = {};
  const uncertainties = [];
  const cutAngles = [];
  const timesToConfirmMin = [];
  let officialCount = 0;
  let prelimCount = 0;
  let gdopCount = 0;

  for (const inc of incidents) {
    byStatus[inc.status] = (byStatus[inc.status] || 0) + 1;
    const secName = getSectorNameById(inc.sectorId);
    bySector[secName] = (bySector[secName] || 0) + 1;
    byComarca[inc.comarca || 'Sense comarca'] = (byComarca[inc.comarca || 'Sense comarca'] || 0) + 1;

    const tri = inc.triangulation || {};
    if (tri.converged) {
      uncertainties.push(inc.uncertainty_radius_m);
      cutAngles.push(inc.max_cut_angle_deg);
      if (tri.isPreliminary) prelimCount++;
      else officialCount++;
      if (inc.gdop_warning) gdopCount++;

      // Temps fins a la 2a visual validada (temps real fins a triangulació oficial)
      const valSights = getIncidentSightings(inc.id)
        .filter((s) => s.validation_status === 'validada')
        .sort((a, b) => new Date(a.captured_at) - new Date(b.captured_at));
      if (valSights.length >= 2) {
        const diffMin = Math.max(
          0,
          (new Date(valSights[1].captured_at) - new Date(valSights[0].captured_at)) / 60000
        );
        if (diffMin <= 240) timesToConfirmMin.push(diffMin);
      }
    }
  }

  const unitMap = new Map();
  for (const s of sightings) {
    const key = s.observer_callsign || 'DESCONEGUT';
    if (!unitMap.has(key)) {
      unitMap.set(key, { callsign: key, role: s.observer_role, total: 0, valid: 0, outliers: 0 });
    }
    const u = unitMap.get(key);
    u.total++;
    if (s.validation_status === 'validada') u.valid++;
    if (s.is_outlier) u.outliers++;
  }
  const topUnits = Array.from(unitMap.values())
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);

  return {
    totalIncidents: incidents.length,
    activeIncidents: incidents.filter((i) => !isClosedStatus(i.status)).length,
    totalSightings: sightings.length,
    byStatus,
    bySector,
    byComarca,
    officialCount,
    prelimCount,
    gdopCount,
    avgUncertaintyM: avg(uncertainties),
    avgCutAngleDeg: avg(cutAngles),
    avgTimeToTriMin: avg(timesToConfirmMin),
    topUnits
  };
}

export function openStatsModal(sectorFilter = 'ALL', rangeOpts = null) {
  const modal = getOrCreateModal('stats-modal');
  const curYear = new Date().getFullYear();
  const activeRange = rangeOpts
    ? resolveDateRangeWindow(rangeOpts.preset || 'campaign_year', rangeOpts)
    : resolveDateRangeWindow(state.syncRange?.preset || 'campaign_year', state.syncRange || {});
  const st = computeCampaignStats(sectorFilter, activeRange);

  const isCustom = activeRange.preset === 'custom';
  const defFrom = activeRange.customFrom || `${curYear}-06-01`;
  const defTo = activeRange.customTo || `${curYear}-09-30`;
  const isRemoteLive = syncService.mode === 'supabase' && !state.demoMode;
  const syncNote = state.syncRange?.loading
    ? 'Carregant totes les pàgines de Supabase…'
    : isRemoteLive
      ? `Dades paginades sense tall (${activeRange.label}${state.syncRange?.truncated ? ' · límit seguretat assolit' : ''})`
      : `Mode local · Període: ${activeRange.label}`;

  modal.innerHTML = `
    <div class="card modal-card" style="max-width:800px;max-height:88dvh;overflow-y:auto;">
      <div class="card-title">
        <span>Estadístiques i Resum Operatiu de Campanya</span>
        <button id="stats-close" type="button" class="btn btn-secondary btn-sm">✕</button>
      </div>

      <div class="sub-card" style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px;">
        <div style="display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;">
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <select id="stats-sector-filter" aria-label="Sector estadístiques" style="max-width:200px;">
              <option value="ALL" ${sectorFilter === 'ALL' ? 'selected' : ''}>Tots els sectors</option>
              ${SECTORS_CATALOG.map((s) => `<option value="${escapeAttr(s.id)}" ${sectorFilter === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
            </select>
            <select id="stats-range-preset" aria-label="Període de campanya" style="max-width:190px;">
              <option value="campaign_year" ${activeRange.preset === 'campaign_year' ? 'selected' : ''}>Campanya ${curYear}</option>
              <option value="30d" ${activeRange.preset === '30d' ? 'selected' : ''}>Últims 30 dies</option>
              <option value="prev_year" ${activeRange.preset === 'prev_year' ? 'selected' : ''}>Campanya ${curYear - 1}</option>
              <option value="all" ${activeRange.preset === 'all' ? 'selected' : ''}>Tot l'històric</option>
              <option value="custom" ${isCustom ? 'selected' : ''}>Rang personalitzat…</option>
            </select>
          </div>
          <div style="display:flex;gap:6px;">
            <button id="stats-exp-csv" type="button" class="btn btn-secondary btn-sm">Exportar KPIs CSV</button>
            <button id="stats-print" type="button" class="btn btn-forest btn-sm">Informe de Campanya</button>
          </div>
        </div>

        <div id="stats-custom-dates" class="${isCustom ? '' : 'hidden'}" style="display:flex;gap:8px;align-items:end;flex-wrap:wrap;">
          <label class="field-lbl" style="flex:1;min-width:140px;">Des de
            <input id="stats-date-from" type="date" value="${escapeAttr(defFrom)}" />
          </label>
          <label class="field-lbl" style="flex:1;min-width:140px;">Fins a
            <input id="stats-date-to" type="date" value="${escapeAttr(defTo)}" />
          </label>
          <button id="stats-apply-custom" type="button" class="btn btn-primary btn-sm">Aplicar rang</button>
        </div>

        <div id="stats-sync-status" style="font-size:0.74rem;color:var(--text-muted);">${escapeHtml(syncNote)}</div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <span>Incidents totals</span>
          <strong>${st.totalIncidents}</strong>
          <small>${st.activeIncidents} actius · ${st.byStatus.tancat} tancats</small>
        </div>
        <div class="kpi-card">
          <span>Confirmats / Falses alarmes</span>
          <strong>${st.byStatus.confirmat} / ${st.byStatus.falsa_alarma}</strong>
          <small>${st.byStatus.en_verificacio} en verificació</small>
        </div>
        <div class="kpi-card">
          <span>Precisió mitjana (95%)</span>
          <strong>${st.avgUncertaintyM != null ? `±${Math.round(st.avgUncertaintyM)} m` : '—'}</strong>
          <small>Tall mitjà: ${st.avgCutAngleDeg != null ? `${st.avgCutAngleDeg.toFixed(1)}°` : '—'}</small>
        </div>
        <div class="kpi-card">
          <span>Temps mitjà creuament</span>
          <strong>${st.avgTimeToTriMin != null ? `${st.avgTimeToTriMin.toFixed(1)} min` : '—'}</strong>
          <small>${st.officialCount} oficials · ${st.prelimCount} prelim.</small>
        </div>
      </div>

      <div class="form-grid" style="margin-top:12px;">
        <div class="sub-card">
          <div class="card-title" style="font-size:0.84rem;">Incidents per Sector</div>
          <table class="data-table">
            <thead><tr><th>Sector</th><th>Total</th></tr></thead>
            <tbody>
              ${
                Object.entries(st.bySector).length
                  ? Object.entries(st.bySector).map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td><strong>${v}</strong></td></tr>`).join('')
                  : '<tr><td colspan="2">Sense dades</td></tr>'
              }
            </tbody>
          </table>
        </div>

        <div class="sub-card">
          <div class="card-title" style="font-size:0.84rem;">Incidents per Comarca</div>
          <table class="data-table">
            <thead><tr><th>Comarca</th><th>Total</th></tr></thead>
            <tbody>
              ${
                Object.entries(st.byComarca).length
                  ? Object.entries(st.byComarca).map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td><strong>${v}</strong></td></tr>`).join('')
                  : '<tr><td colspan="2">Sense dades</td></tr>'
              }
            </tbody>
          </table>
        </div>
      </div>

      <div class="sub-card" style="margin-top:12px;">
        <div class="card-title" style="font-size:0.84rem;">Rànquing d'activitat de Torres i Unitats (Visuals totals: ${st.totalSightings})</div>
        <table class="data-table">
          <thead><tr><th>Indicatiu</th><th>Perfil</th><th>Visuals</th><th>Validades</th><th>Outliers</th></tr></thead>
          <tbody>
            ${
              st.topUnits.length
                ? st.topUnits
                    .map(
                      (u) => `<tr>
                        <td><strong>${escapeHtml(u.callsign)}</strong></td>
                        <td>${escapeHtml(ROLE_PROFILE[u.role]?.label || u.role)}</td>
                        <td>${u.total}</td>
                        <td>${u.valid}</td>
                        <td>${u.outliers}</td>
                      </tr>`
                    )
                    .join('')
                : '<tr><td colspan="5">Sense visuals registrades en aquest període.</td></tr>'
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  modal.classList.remove('hidden');
  document.getElementById('stats-close').onclick = () => modal.classList.add('hidden');

  const applyRangeAndReload = async (nextSector, nextRange) => {
    const statusEl = document.getElementById('stats-sync-status');
    const changedRemoteWindow =
      isRemoteLive &&
      (nextRange.preset !== state.syncRange?.preset ||
        (nextRange.preset === 'custom' &&
          (nextRange.customFrom !== state.syncRange?.customFrom ||
            nextRange.customTo !== state.syncRange?.customTo)));

    if (changedRemoteWindow) {
      if (statusEl) statusEl.textContent = 'Carregant totes les pàgines de Supabase per a aquest període…';
      try {
        await syncService.setSyncRange(nextRange);
      } catch (err) {
        showToast(`Error carregant estadístiques del període: ${err.message}`);
      }
    } else if (!isRemoteLive) {
      await syncService.setSyncRange?.(nextRange);
    }
    openStatsModal(nextSector, nextRange);
  };

  document.getElementById('stats-sector-filter').onchange = (e) => {
    openStatsModal(e.target.value, activeRange);
  };

  const presetSel = document.getElementById('stats-range-preset');
  const customBox = document.getElementById('stats-custom-dates');
  presetSel.onchange = async (e) => {
    const val = e.target.value;
    if (val === 'custom') {
      customBox.classList.remove('hidden');
      return;
    }
    customBox.classList.add('hidden');
    await applyRangeAndReload(sectorFilter, { preset: val });
  };

  const applyCustomBtn = document.getElementById('stats-apply-custom');
  if (applyCustomBtn) {
    applyCustomBtn.onclick = async () => {
      const f = document.getElementById('stats-date-from').value;
      const t = document.getElementById('stats-date-to').value;
      if (!f && !t) {
        showToast('Selecciona com a mínim una data d’inici o de fi.');
        return;
      }
      await applyRangeAndReload(sectorFilter, { preset: 'custom', customFrom: f, customTo: t });
    };
  }

  document.getElementById('stats-exp-csv').onclick = () => {
    const safePeriod = activeRange.label.replace(/[^a-zA-Z0-9_-]+/g, '_').toLowerCase();
    const lines = [
      'Metrica;Valor',
      `Periode;${activeRange.label}`,
      `Sector;${sectorFilter === 'ALL' ? 'Tots els sectors' : getSectorNameById(sectorFilter)}`,
      `Incidents totals;${st.totalIncidents}`,
      `Incidents actius;${st.activeIncidents}`,
      `Confirmats;${st.byStatus.confirmat}`,
      `Falses alarmes;${st.byStatus.falsa_alarma}`,
      `Tancats;${st.byStatus.tancat}`,
      `Triangulacions oficials;${st.officialCount}`,
      `Triangulacions preliminars;${st.prelimCount}`,
      `Incertesa mitjana (m);${st.avgUncertaintyM != null ? Math.round(st.avgUncertaintyM) : ''}`,
      `Angle tall mitja (deg);${st.avgCutAngleDeg != null ? st.avgCutAngleDeg.toFixed(1) : ''}`,
      `Temps mitja creuament (min);${st.avgTimeToTriMin != null ? st.avgTimeToTriMin.toFixed(1) : ''}`,
      `Visuals totals;${st.totalSightings}`
    ];
    downloadFile(
      `guaita31t_estadistiques_${sectorFilter.toLowerCase()}_${safePeriod}.csv`,
      '\uFEFF' + lines.join('\r\n') + '\r\n',
      'text/csv;charset=utf-8'
    );
    showToast('Estadístiques exportades en CSV (format Excel).');
  };

  document.getElementById('stats-print').onclick = () => {
    const win = window.open('', '_blank', 'width=900,height=700');
    if (!win) return;
    win.document.write(`<!DOCTYPE html>
    <html lang="ca"><head><meta charset="utf-8"><title>Memòria Estadística de Campanya — Guaita31T</title>
    <style>
      body { font-family: system-ui, sans-serif; color: #0F172A; margin: 28px; }
      h1 { color: #C8102E; border-bottom: 2px solid #C8102E; padding-bottom: 6px; }
      .sub { color: #475569; font-size: 13px; margin: -4px 0 14px 0; font-weight: 700; }
      .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 16px 0; }
      .box { border: 1px solid #CBD5E1; background: #F8FAFC; padding: 10px; border-radius: 6px; }
      .box strong { display: block; font-size: 20px; margin-top: 4px; }
      table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
      th, td { border: 1px solid #CBD5E1; padding: 7px; text-align: left; }
      th { background: #1B4332; color: #FFF; }
      .footer { margin-top: 24px; font-size: 11px; color: #475569; border-top: 1px solid #CBD5E1; padding-top: 8px; }
    </style></head><body>
      <h1>Guaita31T · Resum Operatiu de Campanya (${escapeHtml(sectorFilter === 'ALL' ? 'Tots els sectors' : getSectorNameById(sectorFilter))})</h1>
      <div class="sub">Període analitzat: ${escapeHtml(activeRange.label)} · Visuals computades: ${st.totalSightings}</div>
      <div class="grid">
        <div class="box">Incidents totals<strong>${st.totalIncidents}</strong></div>
        <div class="box">Confirmats / Falses<strong>${st.byStatus.confirmat} / ${st.byStatus.falsa_alarma}</strong></div>
        <div class="box">Precisió mitjana<strong>${st.avgUncertaintyM != null ? `±${Math.round(st.avgUncertaintyM)} m` : '—'}</strong></div>
        <div class="box">Temps creuament<strong>${st.avgTimeToTriMin != null ? `${st.avgTimeToTriMin.toFixed(1)} min` : '—'}</strong></div>
      </div>
      <h3>Activitat de Torres i Unitats</h3>
      <table>
        <thead><tr><th>Indicatiu</th><th>Perfil</th><th>Visuals</th><th>Validades</th><th>Outliers</th></tr></thead>
        <tbody>
          ${st.topUnits.map((u) => `<tr><td>${escapeHtml(u.callsign)}</td><td>${escapeHtml(ROLE_PROFILE[u.role]?.label || u.role)}</td><td>${u.total}</td><td>${u.valid}</td><td>${u.outliers}</td></tr>`).join('')}
        </tbody>
      </table>
      <div class="footer">© 2026 Lluís Calsina Pipó — Guaita31T v${APP_VERSION} · Generat el ${new Date().toLocaleString('ca-ES')}</div>
      <script>window.print();</script>
    </body></html>`);
    win.document.close();
  };
}

/* ============================================================================
 * 5. CONTROL DE PERSONAL / AGENTS SENSE SQL (public.profiles)
 * ========================================================================== */
function generateStrongTempPassword() {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*';
  const all = upper + lower + digits + symbols;
  const randBytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(randBytes);
  } else {
    for (let i = 0; i < randBytes.length; i++) randBytes[i] = Math.floor(Math.random() * 256);
  }
  const chars = [
    upper[randBytes[0] % upper.length],
    lower[randBytes[1] % lower.length],
    digits[randBytes[2] % digits.length],
    symbols[randBytes[3] % symbols.length]
  ];
  for (let i = 4; i < 12; i++) {
    chars.push(all[randBytes[i] % all.length]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randBytes[(i + 4) % randBytes.length] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export async function openStaffManagerModal() {
  const modal = getOrCreateModal('staff-manager-modal');
  modal.innerHTML = `
    <div class="card modal-card" style="max-width:780px;">
      <div class="card-title">
        <span>Gestió de Personal i Accessos (sense consola Supabase)</span>
        <button id="sm-close" type="button" class="btn btn-secondary btn-sm">✕</button>
      </div>
      <p style="font-size:0.84rem;color:var(--text-muted);">Carregant usuaris operatius...</p>
    </div>`;
  modal.classList.remove('hidden');
  document.getElementById('sm-close').onclick = () => modal.classList.add('hidden');

  let profiles = [];
  let sectorFilter = 'ALL';
  let roleFilter = 'ALL';
  let staffEmailsById = {};
  try {
    profiles = await syncService.loadProfiles();
    staffEmailsById = (await syncService.listStaffEmails?.()) || {};
    profiles = profiles.map((p) => (staffEmailsById[p.id] ? { ...p, email: staffEmailsById[p.id] } : p));
  } catch (err) {
    showToast(`No s'han pogut carregar els perfils: ${err.message}`);
    return;
  }

  const renderStaff = () => {
    const visibleProfiles = profiles.filter(
      (p) => (sectorFilter === 'ALL' || p.sector_id === sectorFilter) && (roleFilter === 'ALL' || p.role === roleFilter)
    );
    const activeNonCoordCount = visibleProfiles.filter((p) => p.is_active && p.role !== 'coord').length;

    modal.innerHTML = `
      <div class="card modal-card" style="max-width:820px;max-height:88dvh;overflow-y:auto;">
        <div class="card-title">
          <span>Gestió de Personal i Accessos (${profiles.length} comptes)</span>
          <button id="sm-close" type="button" class="btn btn-secondary btn-sm">✕</button>
        </div>

        <p style="margin:0 0 10px 0;font-size:0.8rem;color:var(--text-muted);line-height:1.4;">
          Dona d'alta comptes nous, importa altes/baixes massives per CSV en canvis de torn o bloqueja l'accés d'un sector sencer sense tocar Supabase. (En entorns corporatius també compatible amb SSO SAML 2.0 / OIDC).
        </p>

        <form id="sm-create-form" class="sub-card" style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-size:0.8rem;font-weight:800;color:var(--forest-green);">+ Alta de nou usuari operatiu</span>
            <label class="overlay-chip" style="font-size:0.74rem;" title="Envia un correu de benvinguda amb guia d'ús i enllaç d'un sol ús perquè l'usuari defineixi la seva pròpia contrasenya (recomanat ENS)">
              <input id="sm-send-invite" type="checkbox" checked />
              Enviar correu de benvinguda (crear clau via enllaç · ENS)
            </label>
          </div>
          <div class="form-grid-3">
            <label class="field-lbl">Correu electrònic
              <input id="sm-new-email" type="email" required placeholder="agent12@diba.cat" />
            </label>
            <label class="field-lbl" id="sm-pass-wrap">Contrasenya (opcional si s'envia correu)
              <div style="display:flex;gap:4px;">
                <input id="sm-new-pass" type="text" minlength="8" disabled placeholder="Es definirà via enllaç segur al correu" style="flex:1;" />
                <button id="sm-gen-pass" type="button" class="btn btn-secondary btn-sm" disabled title="Generar contrasenya segura aleatòria">Gen.</button>
              </div>
              <span id="sm-pass-hint" class="hidden" style="font-size:0.7rem;font-weight:600;color:var(--forest-green);line-height:1.3;">${escapeHtml(PASSWORD_POLICY_HINT)}</span>
            </label>
            <label class="field-lbl">Indicatiu oficial
              <input id="sm-new-callsign" type="text" required placeholder="Ex. AG-MN-12 o ADF-247" />
            </label>
          </div>
          <div class="form-grid-3" style="align-items:end;">
            <label class="field-lbl">Rol operatiu
              <select id="sm-new-role">
                <option value="pvi">Vigilant / Agent</option>
                <option value="tower">Torre / Guaita</option>
                <option value="park_ranger">Guarda de Parc</option>
                <option value="adf">ADF</option>
                <option value="coord">Coordinació</option>
              </select>
            </label>
            <label class="field-lbl">Sector
              <select id="sm-new-sector">
                ${SECTORS_CATALOG.map((s) => `<option value="${escapeAttr(s.id)}">${escapeHtml(s.name)}</option>`).join('')}
              </select>
            </label>
            <button id="sm-create-submit" type="submit" class="btn btn-forest btn-sm" style="height:36px;">+ Convidar i crear compte</button>
          </div>
          <details style="font-size:0.73rem;color:var(--text-muted);">
            <summary style="cursor:pointer;font-weight:700;">Configuració SMTP a Supabase (Via 1 · Opció A)</summary>
            <div style="margin-top:4px;line-height:1.45;">
              Perquè els correus arribin a qualsevol adreça externa, configura el servidor SMTP a <strong>Supabase → Authentication → SMTP Settings</strong> (ex. Brevo, Gmail App Password o <code>smtp.diba.cat</code>) i enganxa la plantilla HTML <code>supabase/email_template_benvinguda_rpi.html</code> a <strong>Authentication → Email Templates → Invite user</strong>.
            </div>
          </details>
        </form>

        <div class="sub-card" style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px;">
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <select id="sm-filter-sector" aria-label="Filtrar comptes per sector" style="max-width:190px;">
              <option value="ALL" ${sectorFilter === 'ALL' ? 'selected' : ''}>Tots els sectors (${profiles.length})</option>
              ${SECTORS_CATALOG.map((s) => `<option value="${escapeAttr(s.id)}" ${sectorFilter === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
            </select>
            <select id="sm-filter-role" aria-label="Filtrar comptes per rol" style="max-width:165px;">
              <option value="ALL" ${roleFilter === 'ALL' ? 'selected' : ''}>Tots els rols</option>
              <option value="pvi" ${roleFilter === 'pvi' ? 'selected' : ''}>Vigilant / Agent</option>
              <option value="tower" ${roleFilter === 'tower' ? 'selected' : ''}>Torre / Guaita</option>
              <option value="park_ranger" ${roleFilter === 'park_ranger' ? 'selected' : ''}>Guarda de Parc</option>
              <option value="adf" ${roleFilter === 'adf' ? 'selected' : ''}>ADF</option>
              <option value="coord" ${roleFilter === 'coord' ? 'selected' : ''}>Coordinació</option>
            </select>
            <label class="btn btn-forest btn-sm" style="cursor:pointer;" title="Puja un arxiu Excel (.xlsx) o CSV per revisar les altes i enviar els correus de benvinguda">
              Importar Excel (.xlsx / .csv)
              <input id="sm-csv-file" type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" style="display:none;" />
            </label>
            <button id="sm-xlsx-tpl" type="button" class="btn btn-secondary btn-sm" title="Descarrega la plantilla oficial d'Excel (.xlsx) amb desplegables, resum i instruccions">Plantilla Excel (.xlsx)</button>
            <button id="sm-csv-tpl" type="button" class="btn btn-secondary btn-sm" title="Descarrega la plantilla alternativa en format CSV">CSV</button>
            <button id="sm-bulk-deact" type="button" class="btn btn-danger-outline btn-sm" style="margin-left:auto;" ${activeNonCoordCount === 0 ? 'disabled' : ''} title="Bloqueja tots els agents no-coord del filtre actual (canvi de torn o fi de campanya)">
              Baixa massiva (${activeNonCoordCount})
            </button>
          </div>
          <div style="font-size:0.73rem;color:var(--text-muted);line-height:1.4;">
            <strong>Alta massiva per Excel (.xlsx o .csv):</strong> Descarrega la <em>Plantilla Excel (.xlsx)</em>, omple els correus i indicatius deixant <em>Contrasenya</em> en blanc, i puja el fitxer aquí. Veuràs una <strong>previsualització abans d'enviar cap correu</strong>.
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;">
          ${
            visibleProfiles.length
              ? visibleProfiles
                  .map((p) => {
                    const isSelf = Boolean(authService.user?.id && authService.user.id === p.id);
                    const callerSpecial = authService.isSpecialCoordinator(syncService.mode);
                    const lockAdminRow = Boolean(p.is_admin && !callerSpecial);
                    return `
                  <div class="staff-row ${p.is_active ? '' : 'is-inactive'}" data-staff-id="${escapeAttr(p.id)}">
                    <input type="text" class="sm-callsign" value="${escapeAttr(p.callsign)}" aria-label="Indicatiu" title="${p.email ? escapeAttr(p.email) : 'Indicatiu'}" ${lockAdminRow ? 'disabled' : ''} />
                    <select class="sm-role" aria-label="Rol" ${lockAdminRow ? 'disabled' : ''}>
                      <option value="coord" ${p.role === 'coord' ? 'selected' : ''}>Coordinació${p.is_admin ? ' ★' : ''}</option>
                      <option value="pvi" ${p.role === 'pvi' ? 'selected' : ''}>Vigilant / Agent</option>
                      <option value="tower" ${p.role === 'tower' ? 'selected' : ''}>Torre / Guaita</option>
                      <option value="park_ranger" ${p.role === 'park_ranger' ? 'selected' : ''}>Guarda de Parc</option>
                      <option value="adf" ${p.role === 'adf' ? 'selected' : ''}>ADF</option>
                    </select>
                    <select class="sm-sector" aria-label="Sector" ${lockAdminRow ? 'disabled' : ''}>
                      ${SECTORS_CATALOG.map((s) => `<option value="${escapeAttr(s.id)}" ${p.sector_id === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
                    </select>
                    <div style="display:flex;flex-direction:column;gap:4px;">
                      <label class="overlay-chip" style="justify-content:center;">
                        <input type="checkbox" class="sm-active" ${p.is_active ? 'checked' : ''} ${lockAdminRow ? 'disabled' : ''} />
                        ${p.is_active ? 'Actiu' : 'Bloquejat'}
                      </label>
                      ${
                        callerSpecial && p.role === 'coord'
                          ? `<label class="overlay-chip" style="justify-content:center;font-size:0.7rem;" title="Permet activar o tancar el Portal Ciutadà i gestionar altres coordinadors especials">
                               <input type="checkbox" class="sm-admin" ${p.is_admin ? 'checked' : ''} ${isSelf ? 'disabled' : ''} />
                               Especial
                             </label>`
                          : p.is_admin
                            ? '<span class="pill pill-warn" style="font-size:0.65rem;text-align:center;">Especial</span>'
                            : ''
                      }
                    </div>
                    <div class="staff-row-actions">
                      <button type="button" class="btn btn-forest btn-sm sm-save" ${lockAdminRow ? 'disabled title="Només Coordinació Especial pot editar aquest compte"' : ''}>Guardar</button>
                      <button type="button" class="btn btn-secondary btn-sm sm-send-link" ${lockAdminRow || !p.is_active ? 'disabled title="Envia enllaç segur per crear o restablir contrasenya"' : 'title="Envia per correu un enllaç segur per crear o restablir la contrasenya"'}>Enllaç clau</button>
                      <button type="button" class="btn btn-danger-outline btn-sm sm-delete" ${isSelf || lockAdminRow ? 'disabled title="Compte protegit"' : 'title="Eliminar definitivament aquest compte"'}>Eliminar</button>
                    </div>
                  </div>`;
                  })
                  .join('')
              : '<p style="font-size:0.84rem;color:var(--text-muted);">No hi ha comptes amb aquest filtre.</p>'
          }
        </div>
      </div>
    `;

    document.getElementById('sm-close').onclick = () => modal.classList.add('hidden');

    const chkInvite = document.getElementById('sm-send-invite');
    const inpPass = document.getElementById('sm-new-pass');
    const btnGenPass = document.getElementById('sm-gen-pass');
    const submitCreateBtn = document.getElementById('sm-create-submit');

    const passHintEl = document.getElementById('sm-pass-hint');
    const syncInviteModeUi = () => {
      const inviteMode = Boolean(chkInvite?.checked);
      inpPass.disabled = inviteMode;
      inpPass.required = !inviteMode;
      btnGenPass.disabled = inviteMode;
      if (passHintEl) passHintEl.classList.toggle('hidden', inviteMode);
      if (inviteMode) {
        inpPass.value = '';
        inpPass.placeholder = 'Es definirà via enllaç segur al correu';
        submitCreateBtn.textContent = '+ Convidar i crear compte';
      } else {
        inpPass.placeholder = 'Mín. 8: Maj., min., núm. i signe';
        submitCreateBtn.textContent = '+ Crear compte';
      }
    };
    if (chkInvite) {
      chkInvite.onchange = syncInviteModeUi;
      syncInviteModeUi();
    }

    btnGenPass.onclick = () => {
      inpPass.value = generateStrongTempPassword();
    };

    document.getElementById('sm-filter-sector').onchange = (e) => {
      sectorFilter = e.target.value;
      renderStaff();
    };
    const roleFilterEl = document.getElementById('sm-filter-role');
    if (roleFilterEl) {
      roleFilterEl.onchange = (e) => {
        roleFilter = e.target.value;
        renderStaff();
      };
    }

    document.getElementById('sm-create-form').onsubmit = async (e) => {
      e.preventDefault();
      const sendInvite = Boolean(chkInvite?.checked);
      const email = document.getElementById('sm-new-email').value.trim().toLowerCase();
      const password = inpPass.value.trim();
      const callsign = document.getElementById('sm-new-callsign').value.trim().toUpperCase();
      const role = document.getElementById('sm-new-role').value;
      const sector_id = document.getElementById('sm-new-sector').value;

      if (!sendInvite) {
        const strength = validatePasswordStrength(password);
        if (!strength.valid) {
          showToast(strength.message);
          inpPass.focus();
          return;
        }
      }

      submitCreateBtn.disabled = true;
      submitCreateBtn.textContent = sendInvite ? 'Enviant invitació...' : 'Creant...';
      try {
        await syncService.createStaffUser({
          email,
          password: sendInvite ? '' : password,
          callsign,
          role,
          sector_id,
          is_active: true,
          send_invite: sendInvite
        });
        profiles = [...state.profiles];
        showToast(
          sendInvite
            ? `Correu de benvinguda enviat a ${email} (${callsign}). L'usuari ja pot crear la seva contrasenya.`
            : `Compte ${callsign} (${email}) creat i activat.`
        );
        renderStaff();
      } catch (err) {
        submitCreateBtn.disabled = false;
        syncInviteModeUi();
        showToast(`Error creant usuari: ${formatAuthErrorMessage(err)}`);
      }
    };

    document.getElementById('sm-xlsx-tpl').onclick = async () => {
      try {
        const res = await fetch('./assets/templates/guaita31t_plantilla_personal.xlsx');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'guaita31t_plantilla_personal.xlsx';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        showToast('Plantilla Excel oficial (.xlsx) descarregada amb desplegables i instruccions.');
      } catch {
        downloadFile('guaita31t_plantilla_personal.csv', buildStaffCsvTemplate(), 'text/csv;charset=utf-8');
        showToast('Plantilla alternativa CSV descarregada.');
      }
    };

    document.getElementById('sm-csv-tpl').onclick = () => {
      downloadFile('guaita31t_plantilla_personal.csv', buildStaffCsvTemplate(), 'text/csv;charset=utf-8');
      showToast('Plantilla CSV per a Excel descarregada (separador ; i columnes en català).');
    };

    document.getElementById('sm-csv-file').onchange = async (e) => {
      const inputEl = e.target;
      const file = inputEl.files?.[0];
      if (!file) return;
      inputEl.value = '';

      try {
        const lowerName = file.name.toLowerCase();
        let rows = [];
        let parseErrs = [];
        let sourceLabel = file.name;

        if (lowerName.endsWith('.xlsx')) {
          const buf = await file.arrayBuffer();
          const workbook = await readXlsxWorkbook(buf);
          const sheet = pickStaffWorksheet(workbook);
          if (!sheet || !sheet.rows.length) {
            showToast("L'arxiu Excel no conté cap fila de dades a la pestanya de personal.");
            return;
          }
          const parsed = parseStaffMatrix(sheet.rows);
          rows = parsed.rows;
          parseErrs = parsed.errors;
          sourceLabel = `${file.name} (pestanya «${sheet.name}»)`;
        } else if (lowerName.endsWith('.xls')) {
          showToast('El format antic .xls no és compatible. Desa el fitxer com a Excel modern (.xlsx) o CSV.');
          return;
        } else {
          const text = await file.text();
          const parsed = parseStaffCsv(text);
          rows = parsed.rows;
          parseErrs = parsed.errors;
        }

        if (!rows.length && !parseErrs.length) {
          showToast('El fitxer no conté files vàlides (calen les columnes Correu, Indicatiu, Rol i Sector).');
          return;
        }

        openStaffImportPreviewModal({
          sourceLabel,
          rows,
          parseErrors: parseErrs,
          existingProfiles: profiles,
          onCompleted: async () => {
            profiles = await syncService.loadProfiles();
            const map = (await syncService.listStaffEmails?.()) || {};
            profiles = profiles.map((p) => (map[p.id] ? { ...p, email: map[p.id] } : p));
            renderStaff();
          }
        });
      } catch (err) {
        showToast(`Error llegint el fitxer de personal: ${err.message}`);
      }
    };

    document.getElementById('sm-bulk-deact').onclick = async () => {
      const scopeLabel = sectorFilter === 'ALL' ? 'tots els sectors' : getSectorNameById(sectorFilter);
      const targetRoles =
        roleFilter !== 'ALL' && roleFilter !== 'coord'
          ? [roleFilter]
          : ['pvi', 'tower', 'park_ranger', 'adf'];
      const roleScopeLabel =
        roleFilter !== 'ALL' && roleFilter !== 'coord'
          ? ` (rol ${ROLE_PROFILE[roleFilter]?.label || roleFilter})`
          : '';
      const ok = confirm(
        `Vols donar de baixa (bloquejar l'accés) als ${activeNonCoordCount} comptes operatius actius de ${scopeLabel}${roleScopeLabel}?\n\nEls comptes de Coordinació no es veuran afectats i qualsevol compte es podrà reactivar després.`
      );
      if (!ok) return;
      try {
        const res = await syncService.bulkDeactivateStaff({ sectorId: sectorFilter, roles: targetRoles });
        profiles = [...state.profiles];
        showToast(`${res.deactivatedCount || 0} comptes operatius desactivats (${scopeLabel}${roleScopeLabel}).`);
        renderStaff();
      } catch (err) {
        showToast(`Error en baixa massiva: ${err.message}`);
      }
    };

    modal.querySelectorAll('.staff-row').forEach((row) => {
      const id = row.dataset.staffId;
      const saveBtn = row.querySelector('.sm-save');
      const delBtn = row.querySelector('.sm-delete');

      saveBtn.onclick = async () => {
        saveBtn.disabled = true;
        saveBtn.textContent = 'Desant...';
        try {
          const adminChk = row.querySelector('.sm-admin');
          const updated = await syncService.updateProfile({
            id,
            callsign: row.querySelector('.sm-callsign').value.trim().toUpperCase(),
            role: row.querySelector('.sm-role').value,
            sector_id: row.querySelector('.sm-sector').value,
            is_active: row.querySelector('.sm-active').checked,
            ...(adminChk ? { is_admin: adminChk.checked } : {})
          });
          profiles = profiles.map((x) => (x.id === updated.id ? updated : x));
          showToast(`Perfil ${updated.callsign} actualitzat (${updated.is_active ? 'Actiu' : 'Desactivat'}).`);
          renderStaff();
        } catch (err) {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Guardar';
          showToast(`Error desant perfil: ${err.message}`);
        }
      };

      const linkBtn = row.querySelector('.sm-send-link');
      if (linkBtn && !linkBtn.disabled) {
        linkBtn.onclick = async () => {
          const callsign = row.querySelector('.sm-callsign').value.trim().toUpperCase() || 'aquest usuari';
          linkBtn.disabled = true;
          linkBtn.textContent = 'Enviant...';
          try {
            const res = await syncService.sendStaffPasswordLink(id);
            showToast(
              res?.mode === 'invite'
                ? `Correu de benvinguda reenviat a ${res.email || callsign}.`
                : `Enllaç per restablir contrasenya enviat a ${res?.email || callsign}.`
            );
          } catch (err) {
            showToast(`Error enviant enllaç: ${err.message}`);
          } finally {
            linkBtn.disabled = false;
            linkBtn.textContent = 'Enllaç clau';
          }
        };
      }

      if (delBtn && !delBtn.disabled) {
        delBtn.onclick = async () => {
          const callsign = row.querySelector('.sm-callsign').value.trim().toUpperCase() || 'aquest usuari';
          const ok = confirm(
            `Vols eliminar definitivament el compte ${callsign}?\n\nL'usuari perdrà l'accés i s'esborrarà de Supabase Auth i del llistat de personal. Les visuals i l'auditoria anteriors es conserven intactes.`
          );
          if (!ok) return;
          delBtn.disabled = true;
          delBtn.textContent = 'Eliminant...';
          try {
            await syncService.deleteStaffUser(id);
            profiles = profiles.filter((x) => x.id !== id);
            showToast(`Compte ${callsign} eliminat definitivament.`);
            renderStaff();
          } catch (err) {
            delBtn.disabled = false;
            delBtn.textContent = 'Eliminar';
            showToast(`Error eliminant usuari: ${err.message}`);
          }
        };
      }
    });
  };

  renderStaff();
}


function openStaffImportPreviewModal({
  sourceLabel,
  rows = [],
  parseErrors = [],
  existingProfiles = [],
  onCompleted
}) {
  const modal = getOrCreateModal('staff-import-preview-modal');
  const existingEmailSet = new Set(
    existingProfiles.map((p) => String(p.email || '').trim().toLowerCase()).filter(Boolean)
  );

  const roleLabels = {
    coord: 'Coordinació',
    pvi: 'Vigilant / Agent',
    tower: 'Torre / Guaita',
    park_ranger: 'Guarda de Parc',
    adf: 'ADF'
  };

  let sendInvites = true;
  let running = false;
  let report = null;

  const classifyRow = (r) => {
    const exists = existingEmailSet.has(r.email);
    if (exists) {
      return r.is_active
        ? { kind: 'update', pillClass: 'pill-warn', pillText: 'Actualització', sendsEmail: false }
        : { kind: 'deactivate', pillClass: 'pill-danger', pillText: 'Baixa / Bloqueig', sendsEmail: false };
    }
    if (!r.is_active) {
      return { kind: 'new_blocked', pillClass: 'pill-danger', pillText: 'Alta bloquejada', sendsEmail: false };
    }
    if (!r.password && sendInvites) {
      return { kind: 'invite', pillClass: 'pill-official', pillText: 'Alta + Correu ENS', sendsEmail: true };
    }
    return { kind: 'new_manual', pillClass: 'pill-online', pillText: 'Alta clau manual', sendsEmail: false };
  };

  const render = () => {
    const classified = rows.map((r) => ({ ...r, meta: classifyRow(r) }));
    const newCount = classified.filter((r) => ['invite', 'new_manual', 'new_blocked'].includes(r.meta.kind)).length;
    const inviteCount = classified.filter((r) => r.meta.sendsEmail).length;
    const updateCount = classified.filter((r) => ['update', 'deactivate'].includes(r.meta.kind)).length;
    const tooMany = rows.length > 100;

    if (report) {
      const repRows = report.results || [];
      const repErrors = report.errors || [];
      modal.innerHTML = `
        <div class="card modal-card" style="max-width:820px;max-height:88dvh;overflow-y:auto;">
          <div class="card-title">
            <span>Resultat de la Importació Massiva</span>
            <button id="sip-close" type="button" class="btn btn-secondary btn-sm">✕</button>
          </div>
          <p style="margin:0 0 12px 0;font-size:0.82rem;color:var(--text-muted);">
            Fitxer processat: <strong>${escapeHtml(sourceLabel)}</strong>
          </p>
          <div class="kpi-grid" style="margin-bottom:12px;">
            <div class="kpi-card">
              <span>Altes noves</span>
              <strong>${report.created || 0}</strong>
              <small>Comptes creats</small>
            </div>
            <div class="kpi-card">
              <span>Correus enviats</span>
              <strong style="color:var(--forest-green);">${report.invitesSent || 0}</strong>
              <small>Benvinguda + enllaç ENS</small>
            </div>
            <div class="kpi-card">
              <span>Actualitzats / Baixes</span>
              <strong>${report.updated || 0}</strong>
              <small>Comptes existents</small>
            </div>
            <div class="kpi-card">
              <span>Errors</span>
              <strong style="color:${repErrors.length ? 'var(--brand-red)' : 'var(--text-main)'};">${repErrors.length}</strong>
              <small>Files amb incidència</small>
            </div>
          </div>

          ${
            repRows.length
              ? `<div class="sub-card" style="max-height:300px;overflow-y:auto;margin-bottom:12px;">
                   <table class="data-table">
                     <thead><tr><th>Fila</th><th>Correu</th><th>Indicatiu</th><th>Resultat</th></tr></thead>
                     <tbody>
                       ${repRows
                         .map((it) => {
                           const badge =
                             it.status === 'invited'
                               ? 'pill-official'
                               : it.status === 'error'
                                 ? 'pill-danger'
                                 : it.status === 'deactivated'
                                   ? 'pill-warn'
                                   : 'pill-online';
                           return `<tr>
                             <td>${escapeHtml(it.row)}</td>
                             <td>${escapeHtml(it.email)}</td>
                             <td><strong>${escapeHtml(it.callsign)}</strong></td>
                             <td><span class="pill ${badge}">${escapeHtml(it.detail || it.status)}</span></td>
                           </tr>`;
                         })
                         .join('')}
                     </tbody>
                   </table>
                 </div>`
              : ''
          }

          <div style="display:flex;justify-content:flex-end;">
            <button id="sip-done" type="button" class="btn btn-forest">Tancar i veure personal</button>
          </div>
        </div>
      `;
      modal.classList.remove('hidden');
      const closeFn = () => modal.classList.add('hidden');
      document.getElementById('sip-close').onclick = closeFn;
      document.getElementById('sip-done').onclick = closeFn;
      return;
    }

    const ctaText = running
      ? `Processant ${rows.length} comptes i enviant correus...`
      : inviteCount > 0
        ? `Confirmar i enviar ${inviteCount} ${inviteCount === 1 ? 'correu' : 'correus'} de benvinguda`
        : `Confirmar importació (${rows.length} ${rows.length === 1 ? 'compte' : 'comptes'})`;

    modal.innerHTML = `
      <div class="card modal-card" style="max-width:860px;max-height:88dvh;overflow-y:auto;">
        <div class="card-title">
          <span>Previsualització d'Importació Excel / CSV</span>
          <button id="sip-close" type="button" class="btn btn-secondary btn-sm" ${running ? 'disabled' : ''}>✕</button>
        </div>

        <p style="margin:0 0 10px 0;font-size:0.82rem;color:var(--text-muted);line-height:1.4;">
          Fitxer carregat: <strong>${escapeHtml(sourceLabel)}</strong>. Revisa el resum abans de confirmar l'alta i l'enviament de correus.
        </p>

        <div class="kpi-grid" style="margin-bottom:12px;">
          <div class="kpi-card">
            <span>Altes noves</span>
            <strong>${newCount}</strong>
            <small>Comptes nous a crear</small>
          </div>
          <div class="kpi-card">
            <span>Correus a enviar</span>
            <strong style="color:var(--forest-green);">${inviteCount}</strong>
            <small>Benvinguda amb enllaç ENS</small>
          </div>
          <div class="kpi-card">
            <span>Actualitzacions</span>
            <strong>${updateCount}</strong>
            <small>Sense reenviar correu</small>
          </div>
          <div class="kpi-card">
            <span>Files amb error</span>
            <strong style="color:${parseErrors.length ? 'var(--brand-red)' : 'var(--text-main)'};">${parseErrors.length}</strong>
            <small>S'ometran automàticament</small>
          </div>
        </div>

        ${
          tooMany
            ? `<div class="sub-card" style="border-color:var(--brand-red);color:var(--brand-red);font-size:0.8rem;font-weight:700;margin-bottom:10px;">
                 El fitxer supera el límit de 100 comptes per lot (${rows.length} files vàlides). Divideix l'Excel en blocs de màxim 100 files.
               </div>`
            : ''
        }

        <div class="sub-card" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
          <label class="overlay-chip" style="font-size:0.78rem;">
            <input id="sip-send-invites" type="checkbox" ${sendInvites ? 'checked' : ''} ${running ? 'disabled' : ''} />
            Enviar correu de benvinguda (enllaç ENS) a totes les altes noves actives sense contrasenya manual
          </label>
          <span style="font-size:0.73rem;color:var(--text-muted);">Pausa automàtica SMTP entre enviaments</span>
        </div>

        ${
          parseErrors.length
            ? `<div class="sub-card" style="border-left:4px solid var(--brand-red);margin-bottom:10px;max-height:150px;overflow-y:auto;">
                 <div style="font-size:0.78rem;font-weight:800;color:var(--brand-red);margin-bottom:6px;">
                   Errors de validació detectats (${parseErrors.length} ${parseErrors.length === 1 ? 'fila omesa' : 'files omeses'}):
                 </div>
                 <table class="data-table">
                   <thead><tr><th>Fila</th><th>Correu</th><th>Motiu</th></tr></thead>
                   <tbody>
                     ${parseErrors
                       .map(
                         (err) => `<tr>
                           <td><strong>${escapeHtml(err.line)}</strong></td>
                           <td>${escapeHtml(err.email || '—')}</td>
                           <td style="color:var(--brand-red);">${escapeHtml(err.reason)}</td>
                         </tr>`
                       )
                       .join('')}
                   </tbody>
                 </table>
               </div>`
            : ''
        }

        ${
          classified.length
            ? `<div class="sub-card" style="max-height:270px;overflow-y:auto;margin-bottom:12px;">
                 <table class="data-table">
                   <thead><tr><th>Fila</th><th>Acció</th><th>Correu</th><th>Indicatiu</th><th>Rol</th><th>Sector</th></tr></thead>
                   <tbody>
                     ${classified
                       .map(
                         (r) => `<tr>
                           <td>${escapeHtml(r.line)}</td>
                           <td><span class="pill ${r.meta.pillClass}">${escapeHtml(r.meta.pillText)}</span></td>
                           <td>${escapeHtml(r.email)}</td>
                           <td><strong>${escapeHtml(r.callsign)}</strong></td>
                           <td>${escapeHtml(roleLabels[r.role] || r.role)}</td>
                           <td>${escapeHtml(getSectorNameById(r.sector_id))}</td>
                         </tr>`
                       )
                       .join('')}
                   </tbody>
                 </table>
               </div>`
            : '<p style="font-size:0.84rem;color:var(--text-muted);">No hi ha cap fila vàlida per importar. Corregeix els errors a l’Excel i torna-ho a provar.</p>'
        }

        <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
          <button id="sip-cancel" type="button" class="btn btn-secondary" ${running ? 'disabled' : ''}>Cancel·lar</button>
          <button id="sip-confirm" type="button" class="btn btn-forest" ${running || !classified.length || tooMany ? 'disabled' : ''}>
            ${escapeHtml(ctaText)}
          </button>
        </div>
      </div>
    `;

    modal.classList.remove('hidden');

    const closeBtn = document.getElementById('sip-close');
    const cancelBtn = document.getElementById('sip-cancel');
    if (closeBtn) closeBtn.onclick = () => !running && modal.classList.add('hidden');
    if (cancelBtn) cancelBtn.onclick = () => !running && modal.classList.add('hidden');

    const chkInv = document.getElementById('sip-send-invites');
    if (chkInv) {
      chkInv.onchange = () => {
        sendInvites = chkInv.checked;
        render();
      };
    }

    const confirmBtn = document.getElementById('sip-confirm');
    if (confirmBtn) {
      confirmBtn.onclick = async () => {
        if (running || !rows.length || tooMany) return;
        running = true;
        render();
        try {
          const res = await syncService.bulkImportStaffUsers(rows, { sendInvites });
          report = res || { created: 0, updated: 0, invitesSent: 0, errors: [], results: [] };
          running = false;
          render();
          showToast(
            `Lot completat: ${report.created || 0} altes (${report.invitesSent || 0} correus enviats), ${report.updated || 0} actualitzacions.`
          );
          if (typeof onCompleted === 'function') {
            await onCompleted();
          }
        } catch (err) {
          running = false;
          render();
          showToast(`Error processant l'Excel de personal: ${err.message}`);
        }
      };
    }
  };

  render();
}

/* ============================================================================
 * 6. ARXIU DE VISUALS DESCARTADES (CONSULTA I RECUPERACIÓ EN 1 CLIC)
 * ========================================================================== */
export function openDiscardedArchiveModal() {
  const modal = getOrCreateModal('discarded-archive-modal');
  let searchQuery = '';
  let roleFilter = 'ALL';

  const renderArchive = () => {
    const allArchived = getArchivedDiscardedSightings();
    const q = searchQuery.trim().toLowerCase();
    const filtered = allArchived.filter((s) => {
      if (roleFilter !== 'ALL' && s.observer_role !== roleFilter) return false;
      if (!q) return true;
      const hay = `${s.observer_callsign || ''} ${s.smoke_cant?.alineacions || ''} ${formatUtm31T(s.origin_utm_x, s.origin_utm_y)}`.toLowerCase();
      return hay.includes(q);
    });

    const activeSelectedInc = state.incidents.find(
      (i) => i.id === state.selectedIncidentId && !isClosedStatus(i.status)
    );

    const rowsHtml = filtered.length
      ? filtered
          .map((s) => {
            const prof = ROLE_PROFILE[s.observer_role] || ROLE_PROFILE.pvi;
            const dt = s.captured_at
              ? new Date(s.captured_at).toLocaleString('ca-ES', {
                  day: '2-digit',
                  month: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit'
                })
              : '—';
            const gridTxt = Number.isFinite(s.azimuth_grid_deg) ? `${s.azimuth_grid_deg.toFixed(1)}° UTM` : '—';
            const magTxt = Number.isFinite(s.azimuth_magnetic_deg) ? `${s.azimuth_magnetic_deg.toFixed(1)}° MAG` : '—';
            const utmTxt = formatUtm31T(s.origin_utm_x, s.origin_utm_y);
            const noteTxt = s.smoke_cant?.alineacions || 'Sense observacions';
            const photoSrc = safeImageSrc(s.photo_url || s.photo_data);

            return `
              <div class="sub-card" style="display:flex;flex-direction:column;gap:6px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                  <div>
                    <strong>${escapeHtml(s.observer_callsign || 'UNITAT')}</strong>
                    <span class="pill" style="margin-left:4px;font-size:0.68rem;">${escapeHtml(prof.label)}</span>
                  </div>
                  <span style="font-size:0.74rem;color:var(--text-muted);">${dt} · <strong>${gridTxt}</strong> (${magTxt})</span>
                </div>
                <div style="font-size:0.75rem;color:var(--text-muted);font-family:ui-monospace,monospace;">
                  Origen: ${escapeHtml(utmTxt)}
                </div>
                <div style="font-size:0.78rem;color:var(--text);">
                  ${escapeHtml(noteTxt)}
                </div>
                ${
                  photoSrc
                    ? `<div><a href="${escapeAttr(photoSrc)}" target="_blank" rel="noopener" style="font-size:0.74rem;font-weight:700;color:var(--forest-green);">Veure fotografia adjunta ↗</a></div>`
                    : ''
                }
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px;">
                  <button type="button" class="btn btn-forest btn-sm" data-arch-inbox="${escapeAttr(s.id)}">
                    Tornar a la safata
                  </button>
                  <button type="button" class="btn btn-secondary btn-sm" data-arch-assign="${escapeAttr(s.id)}" ${activeSelectedInc ? '' : 'disabled'} title="${activeSelectedInc ? `Assignar a ${escapeAttr(activeSelectedInc.code)}` : 'Selecciona un incident actiu primer'}">
                    ${activeSelectedInc ? `Assignar a ${escapeHtml(activeSelectedInc.code)}` : "Assignar a l'actiu"}
                  </button>
                  <button type="button" class="btn btn-primary btn-sm" data-arch-newinc="${escapeAttr(s.id)}">
                    + Nou incident
                  </button>
                </div>
              </div>
            `;
          })
          .join('')
      : `<p style="margin:12px 0;font-size:0.84rem;color:var(--text-muted);text-align:center;">
           ${allArchived.length === 0 ? 'No hi ha cap visual arxivada o descartada fora d’incidents.' : 'Cap visual coincideix amb el filtre aplicat.'}
         </p>`;

    modal.innerHTML = `
      <div class="card modal-card" style="max-width:700px;max-height:86dvh;overflow-y:auto;">
        <div class="card-title">
          <span>Arxiu de visuals descartades (${allArchived.length})</span>
          <button id="da-close" type="button" class="btn btn-secondary btn-sm">✕</button>
        </div>
        <p style="margin:0 0 10px 0;font-size:0.8rem;color:var(--text-muted);line-height:1.4;">
          Visuals descartades des de la safata o procedents d'incidents eliminats. Es conserven per auditoria i es poden recuperar en 1 clic.
        </p>

        <div class="form-grid" style="margin-bottom:10px;">
          <input id="da-search" type="text" value="${escapeAttr(searchQuery)}" placeholder="Cercar per indicatiu, nota o UTM..." />
          <select id="da-role" aria-label="Filtrar per rol">
            <option value="ALL" ${roleFilter === 'ALL' ? 'selected' : ''}>Tots els rols</option>
            <option value="tower" ${roleFilter === 'tower' ? 'selected' : ''}>Torre / Guaita fixa</option>
            <option value="pvi" ${roleFilter === 'pvi' ? 'selected' : ''}>Vigilant / Agent</option>
            <option value="park_ranger" ${roleFilter === 'park_ranger' ? 'selected' : ''}>Guarda de Parc</option>
            <option value="adf" ${roleFilter === 'adf' ? 'selected' : ''}>ADF</option>
            <option value="citizen" ${roleFilter === 'citizen' ? 'selected' : ''}>Ciutadà</option>
          </select>
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;">
          ${rowsHtml}
        </div>
      </div>
    `;

    modal.classList.remove('hidden');
    document.getElementById('da-close').onclick = () => modal.classList.add('hidden');

    const inpSearch = document.getElementById('da-search');
    if (inpSearch) {
      inpSearch.oninput = (e) => {
        searchQuery = e.target.value;
        const pos = e.target.selectionStart;
        renderArchive();
        const fresh = document.getElementById('da-search');
        if (fresh) {
          fresh.focus();
          if (typeof pos === 'number') fresh.setSelectionRange(pos, pos);
        }
      };
    }

    const selRole = document.getElementById('da-role');
    if (selRole) {
      selRole.onchange = (e) => {
        roleFilter = e.target.value;
        renderArchive();
      };
    }

    const restoreStatusFor = (s) => (s.observer_role === 'citizen' ? 'pendent' : 'validada');

    modal.querySelectorAll('[data-arch-inbox]').forEach((btn) => {
      btn.onclick = async () => {
        const s = state.sightings.find((x) => x.id === btn.dataset.archInbox);
        if (!s) return;
        btn.disabled = true;
        try {
          await syncService.applySightingLocal({
            ...s,
            incident_id: null,
            validation_status: restoreStatusFor(s)
          });
          showToast(`Visual ${s.observer_callsign} recuperada a la safata pendent.`);
          renderArchive();
        } catch (err) {
          btn.disabled = false;
          showToast(`Error recuperant visual: ${err.message}`);
        }
      };
    });

    modal.querySelectorAll('[data-arch-assign]').forEach((btn) => {
      btn.onclick = async () => {
        const s = state.sightings.find((x) => x.id === btn.dataset.archAssign);
        if (!s || !activeSelectedInc) return;
        btn.disabled = true;
        try {
          await syncService.applySightingLocal({
            ...s,
            incident_id: activeSelectedInc.id,
            validation_status: restoreStatusFor(s)
          });
          showToast(`Visual ${s.observer_callsign} recuperada i assignada a ${activeSelectedInc.code}.`);
          renderArchive();
        } catch (err) {
          btn.disabled = false;
          showToast(`Error assignant visual: ${err.message}`);
        }
      };
    });

    modal.querySelectorAll('[data-arch-newinc]').forEach((btn) => {
      btn.onclick = async () => {
        const s = state.sightings.find((x) => x.id === btn.dataset.archNewinc);
        if (!s) return;
        const defaultTitle = `Columna recuperada · ${s.observer_callsign} (${Number.isFinite(s.azimuth_grid_deg) ? s.azimuth_grid_deg.toFixed(0) : '—'}°)`;
        const title = prompt('Nom del nou incident per a aquesta visual recuperada:', defaultTitle);
        if (!title) return;
        btn.disabled = true;
        try {
          const inc = await syncService.pushIncident({
            title,
            sectorId: state.activeSectorFilter === 'ALL' ? 'METRO_NORD' : state.activeSectorFilter,
            comarca: state.activeComarcaFilter === 'ALL' ? 'Vallès Occidental' : state.activeComarcaFilter
          });
          await syncService.applySightingLocal({
            ...s,
            incident_id: inc.id,
            validation_status: restoreStatusFor(s)
          });
          state.activeStatusScope = 'ACTIVE';
          state.selectedIncidentId = inc.id;
          notifyState('incident_recovered_from_archive');
          modal.classList.add('hidden');
          showToast(`Incident ${inc.code} creat amb la visual recuperada de ${s.observer_callsign}.`);
        } catch (err) {
          btn.disabled = false;
          showToast(`Error creant incident des de l'arxiu: ${err.message}`);
        }
      };
    });
  };

  renderArchive();
}

/* ============================================================================
 * 7. SIMULADOR MANUAL DE VISUALS EN MODE DEMO (CIUTADÀ / AGENT / TORRE / GUARDA)
 * ========================================================================== */
function defaultDemoCallsign(role) {
  const rnd = Math.floor(100 + Math.random() * 899);
  if (role === 'citizen') return `CIUTADA-${rnd}`;
  if (role === 'pvi') return `AG-MN-${String(Math.floor(10 + Math.random() * 89))}`;
  if (role === 'park_ranger') return `GP-${String(Math.floor(10 + Math.random() * 89))}`;
  if (role === 'adf') return `ADF-${String(Math.floor(100 + Math.random() * 299))}`;
  return 'T-OBAC';
}

export function openDemoSightingModal(prefill = null) {
  if (!state.demoMode && syncService.mode !== 'simulator') {
    showToast('Activa el Mode Demo per simular visuals de prova.');
    return;
  }

  const modal = getOrCreateModal('demo-sighting-modal');
  const towers = getActiveTowers();
  const activeIncidents = state.incidents.filter((i) => !isClosedStatus(i.status));
  const selectedInc = activeIncidents.find((i) => i.id === state.selectedIncidentId) || activeIncidents[0] || null;

  const initRole = prefill?.role || 'citizen';
  const draft = {
    role: initRole,
    callsign: prefill?.callsign || defaultDemoCallsign(initRole),
    towerId: prefill?.towerId || '',
    utmX: prefill?.utmX ?? 426800,
    utmY: prefill?.utmY ?? 4595200,
    azimuth: prefill?.azimuth ?? '',
    errorDeg: prefill?.errorDeg ?? 0,
    incidentId: prefill?.incidentId ?? '',
    notes: prefill?.notes || ''
  };

  const roleCards = [
    { id: 'citizen', label: 'Ciutadà', meta: '±6° · Pendent' },
    { id: 'pvi', label: 'Vigilant / Agent', meta: '±3° · Validada' },
    { id: 'tower', label: 'Torre fixa', meta: '±1,5° · Validada' },
    { id: 'park_ranger', label: 'Guarda de Parc', meta: '±3° · Validada' },
    { id: 'adf', label: 'ADF', meta: '±3° · Validada' }
  ];

  modal.innerHTML = `
    <div class="card modal-card" style="max-width:560px;max-height:90dvh;overflow-y:auto;">
      <div class="card-title">
        <span>+ Simular Visual Manual (Mode Demo)</span>
        <button id="ds-close" type="button" class="btn btn-secondary btn-sm">✕</button>
      </div>
      <p style="margin:0 0 10px 0;font-size:0.8rem;color:var(--text-muted);line-height:1.4;">
        Injecta una visual de <strong>Ciutadà</strong> (entra com a <em>Pendent</em> per provar el blindatge Oficial/Preliminar) o d'<strong>Agent / Torre</strong> al sandbox en memòria.
      </p>

      <form id="ds-form" style="display:flex;flex-direction:column;gap:10px;">
        <div>
          <span class="field-lbl" style="display:block;margin-bottom:5px;">1. Perfil d'observador simulat</span>
          <div class="demo-role-grid">
            ${roleCards
              .map(
                (rc) => `
                <button type="button" class="demo-role-btn ${draft.role === rc.id ? 'selected' : ''}" data-ds-role="${escapeAttr(rc.id)}">
                  <strong>${escapeHtml(rc.label)}</strong>
                  <span>${escapeHtml(rc.meta)}</span>
                </button>`
              )
              .join('')}
          </div>
        </div>

        <div class="form-grid">
          <label class="field-lbl">Indicatiu
            <input id="ds-callsign" type="text" required value="${escapeAttr(draft.callsign)}" placeholder="Ex. CIUTADA-412 o AG-MN-07" />
          </label>
          <label class="field-lbl">Destí de la visual
            <select id="ds-incident">
              <option value="" ${draft.incidentId === '' ? 'selected' : ''}>— Safata pendent d'agrupar (recomanat) —</option>
              ${activeIncidents
                .map(
                  (i) => `<option value="${escapeAttr(i.id)}" ${draft.incidentId === i.id ? 'selected' : ''}>${escapeHtml(i.code)} · ${escapeHtml((i.title || '').slice(0, 26))}</option>`
                )
                .join('')}
            </select>
          </label>
        </div>

        <div class="sub-card" style="display:flex;flex-direction:column;gap:8px;">
          <div style="font-size:0.78rem;font-weight:800;color:var(--forest-green);">2. Posició de l'observador (ETRS89 UTM 31T)</div>
          <label class="field-lbl">Carregar posició d'una torre (opcional)
            <select id="ds-tower">
              <option value="">— Punt personalitzat / Clic al mapa —</option>
              ${towers.map((t) => `<option value="${escapeAttr(t.id)}" ${draft.towerId === t.id ? 'selected' : ''}>${escapeHtml(t.code)} · ${escapeHtml(t.name)}</option>`).join('')}
            </select>
          </label>
          <div class="form-grid">
            <label class="field-lbl">UTM Est (X)
              <input id="ds-utmx" type="number" step="1" required value="${Math.round(draft.utmX)}" />
            </label>
            <label class="field-lbl">UTM Nord (Y)
              <input id="ds-utmy" type="number" step="1" required value="${Math.round(draft.utmY)}" />
            </label>
          </div>
          <button id="ds-pick-origin" type="button" class="btn btn-secondary btn-sm">Situar observador al mapa (1 clic)</button>
        </div>

        <div class="sub-card" style="display:flex;flex-direction:column;gap:8px;">
          <div style="font-size:0.78rem;font-weight:800;color:var(--brand-red);">3. Direcció cap a la columna (Azimut UTM)</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button id="ds-pick-target" type="button" class="btn btn-forest btn-sm" style="flex:1;">Apuntar fum al mapa (auto-rumb)</button>
            ${
              selectedInc?.triangulation?.converged
                ? `<button id="ds-aim-active" type="button" class="btn btn-amber btn-sm" style="flex:1;">Apuntar a ${escapeHtml(selectedInc.code)}</button>`
                : ''
            }
          </div>
          <div class="form-grid">
            <label class="field-lbl">Azimut UTM (0–359.9°)
              <input id="ds-azimuth" type="number" min="0" max="359.9" step="0.1" required value="${escapeAttr(draft.azimuth)}" placeholder="Ex. 248.5" />
            </label>
            <label class="field-lbl">Desviació / Error simulat (±°)
              <input id="ds-err-deg" type="number" min="-90" max="90" step="0.5" value="${escapeAttr(draft.errorDeg)}" title="Posa 0 per rumb exacte o 18–25° per provar el filtre d'Outliers LOO" />
            </label>
          </div>
          <span style="font-size:0.72rem;color:var(--text-muted);">
            Truc: posa una desviació de <strong>+20°</strong> en una 3a o 4a visual per veure actuar el detector automàtic d'<strong>OUTLIERS (LOO)</strong>.
          </span>
        </div>

        <label class="field-lbl">Notes / Observacions (opcional)
          <input id="ds-notes" type="text" value="${escapeAttr(draft.notes)}" placeholder="Ex. Columna de fum gris visible des de la carretera" />
        </label>

        <div style="display:flex;gap:8px;margin-top:2px;">
          <button type="submit" class="btn btn-primary" style="flex:1;">Injectar Visual Simulada</button>
          <button id="ds-cancel" type="button" class="btn btn-secondary">Cancel·lar</button>
        </div>
      </form>
    </div>
  `;

  modal.classList.remove('hidden');
  const close = () => modal.classList.add('hidden');
  document.getElementById('ds-close').onclick = close;
  document.getElementById('ds-cancel').onclick = close;

  let currentRole = draft.role;
  const inpCall = document.getElementById('ds-callsign');
  const selTower = document.getElementById('ds-tower');
  const inpX = document.getElementById('ds-utmx');
  const inpY = document.getElementById('ds-utmy');
  const inpAz = document.getElementById('ds-azimuth');
  const inpErr = document.getElementById('ds-err-deg');
  const selInc = document.getElementById('ds-incident');
  const inpNotes = document.getElementById('ds-notes');

  const snapshotForm = () => ({
    role: currentRole,
    callsign: inpCall.value.trim(),
    towerId: selTower.value,
    utmX: Number(inpX.value) || 426800,
    utmY: Number(inpY.value) || 4595200,
    azimuth: inpAz.value,
    errorDeg: Number(inpErr.value) || 0,
    incidentId: selInc.value,
    notes: inpNotes.value
  });

  modal.querySelectorAll('[data-ds-role]').forEach((btn) => {
    btn.onclick = () => {
      currentRole = btn.dataset.dsRole;
      modal.querySelectorAll('[data-ds-role]').forEach((b) => {
        b.classList.toggle('selected', b.dataset.dsRole === currentRole);
      });
      if (currentRole === 'tower' && towers[0]) {
        selTower.value = towers[0].id;
        inpCall.value = towers[0].code;
        inpX.value = Math.round(towers[0].utm_x);
        inpY.value = Math.round(towers[0].utm_y);
      } else {
        selTower.value = '';
        inpCall.value = defaultDemoCallsign(currentRole);
      }
    };
  });

  selTower.onchange = () => {
    const t = getTowerByIdFromState(selTower.value);
    if (!t) return;
    inpX.value = Math.round(t.utm_x);
    inpY.value = Math.round(t.utm_y);
    if (currentRole === 'tower') inpCall.value = t.code;
  };

  document.getElementById('ds-pick-origin').onclick = () => {
    const snap = snapshotForm();
    close();
    showPickBanner("Mode Demo: fes clic al mapa per situar l'observador (ciutadà o agent).", () => {
      openDemoSightingModal(snap);
    });
    mapEngine.startPointPick((pt) => {
      hidePickBanner();
      openDemoSightingModal({ ...snap, towerId: '', utmX: pt.utmX, utmY: pt.utmY });
      showToast(`Observador situat a ${formatUtm31T(pt.utmX, pt.utmY)}.`);
    });
  };

  document.getElementById('ds-pick-target').onclick = () => {
    const snap = snapshotForm();
    const ox = snap.utmX;
    const oy = snap.utmY;
    if (validateUtm31TInput(ox, oy)) {
      showToast('Primer defineix una posició UTM 31T vàlida per a l’observador.');
      return;
    }
    close();
    showPickBanner('Mode Demo: fes clic on hi ha la columna de fum per calcular el rumb automàticament.', () => {
      openDemoSightingModal(snap);
    });
    mapEngine.startPointPick((pt) => {
      hidePickBanner();
      const { bearingDeg, bearingValid, distanceM } = utmDistanceAndBearing(ox, oy, pt.utmX, pt.utmY);
      if (!bearingValid || !Number.isFinite(bearingDeg)) {
        showToast('El punt de fum és massa a prop de l’observador.');
        openDemoSightingModal(snap);
        return;
      }
      openDemoSightingModal({ ...snap, azimuth: bearingDeg.toFixed(1) });
      showToast(`Rumb calculat: ${bearingDeg.toFixed(1)}° UTM (${(distanceM / 1000).toFixed(2)} km).`);
    });
  };

  const aimActiveBtn = document.getElementById('ds-aim-active');
  if (aimActiveBtn && selectedInc?.triangulation?.converged) {
    aimActiveBtn.onclick = () => {
      const ox = Number(inpX.value);
      const oy = Number(inpY.value);
      const utmErr = validateUtm31TInput(ox, oy);
      if (utmErr) {
        showToast(utmErr);
        return;
      }
      const { bearingDeg, bearingValid, distanceM } = utmDistanceAndBearing(
        ox,
        oy,
        selectedInc.calc_utm_x,
        selectedInc.calc_utm_y
      );
      if (!bearingValid || !Number.isFinite(bearingDeg)) {
        showToast("L'observador és massa a prop del focus seleccionat.");
        return;
      }
      inpAz.value = bearingDeg.toFixed(1);
      showToast(`Apuntat a ${selectedInc.code}: ${bearingDeg.toFixed(1)}° UTM (${(distanceM / 1000).toFixed(2)} km).`);
    };
  }

  document.getElementById('ds-form').onsubmit = async (e) => {
    e.preventDefault();
    const utmX = Number(inpX.value);
    const utmY = Number(inpY.value);
    const baseAz = Number(inpAz.value);
    const errDeg = Number(inpErr.value) || 0;

    const utmErr = validateUtm31TInput(utmX, utmY);
    if (utmErr) {
      showToast(utmErr);
      return;
    }
    if (!Number.isFinite(baseAz) || baseAz < 0 || baseAz >= 360) {
      showToast('Indica un azimut UTM entre 0 i 359.9° (o fes servir "Apuntar fum al mapa").');
      return;
    }

    const ll = utm31TToLatLon(utmX, utmY);
    const gridDeg = (((baseAz + errDeg) % 360) + 360) % 360;
    const { convergenceDeg } = magneticToGridAzimuth(0, ll.lat, ll.lon, state.declinationDeg);
    const magDeg = (((gridDeg - state.declinationDeg + convergenceDeg) % 360) + 360) % 360;
    const profile = ROLE_PROFILE[currentRole] || ROLE_PROFILE.pvi;
    const callsign = inpCall.value.trim().toUpperCase() || defaultDemoCallsign(currentRole);
    const targetIncId = selInc.value || null;
    const noteTxt = inpNotes.value.trim();

    try {
      await syncService.pushSighting({
        incident_id: targetIncId,
        observer_callsign: callsign,
        observer_role: currentRole,
        origin_lat: Number(ll.lat.toFixed(6)),
        origin_lon: Number(ll.lon.toFixed(6)),
        origin_utm_x: Number(utmX.toFixed(1)),
        origin_utm_y: Number(utmY.toFixed(1)),
        gps_accuracy_m: currentRole === 'tower' ? 1 : currentRole === 'citizen' ? 22 : 10,
        azimuth_magnetic_deg: Number(magDeg.toFixed(1)),
        declination_deg: state.declinationDeg,
        convergence_deg: Number(convergenceDeg.toFixed(2)),
        azimuth_grid_deg: Number(gridDeg.toFixed(1)),
        angular_sigma_deg: profile.angularSigmaDeg,
        validation_status: currentRole === 'citizen' ? 'pendent' : 'validada',
        smoke_cant: {
          alineacions:
            noteTxt ||
            (currentRole === 'citizen'
              ? 'Avís ciutadà simulat en Mode Demo'
              : `Visual simulada (${profile.label}) en Mode Demo`)
        }
      });

      if (targetIncId) state.selectedIncidentId = targetIncId;
      notifyState('demo_sighting_injected');
      close();
      showToast(
        `${callsign} (${gridDeg.toFixed(1)}° UTM${errDeg ? `, desv. ${errDeg > 0 ? '+' : ''}${errDeg}°` : ''}) injectada ${targetIncId ? "a l'incident" : 'a la safata'}.`
      );
    } catch (err) {
      showToast(`Error simulant visual: ${err.message}`);
    }
  };
}

/* ============================================================================
 * 8. CONTROL DEL PORTAL CIUTADÀ (COORDINACIÓ ESPECIAL · AVÍS DE SEGURETAT)
 * ========================================================================== */
export const CITIZEN_PORTAL_CONFIRM_PHRASE = 'ACTIVAR PORTAL CIUTADA';

export function matchesCitizenPortalConfirmPhrase(input) {
  const normalized = String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  return normalized === CITIZEN_PORTAL_CONFIRM_PHRASE;
}

export async function openCitizenPortalModal() {
  const modal = getOrCreateModal('citizen-portal-modal');
  const isSpecial = authService.isSpecialCoordinator(syncService.mode);
  const edgeProtected = Boolean(String(FEATURE_FLAGS.citizenEdgeFunctionName || '').trim());

  let auditRows = [];
  try {
    await syncService.loadAppSettings?.();
    auditRows = (await syncService.getSystemAuditLog?.(5)) || [];
  } catch {}

  const renderPortalModal = () => {
    const isOpen = isCitizenPortalActive();
    const cfg = state.appSettings || {};
    const updatedWhen = cfg.updatedAt
      ? new Date(cfg.updatedAt).toLocaleString('ca-ES', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        })
      : 'Configuració inicial';

    const auditHtml = auditRows.length
      ? auditRows
          .map((e) => {
            const d = e.payload_diff || {};
            const dt = e.created_at
              ? new Date(e.created_at).toLocaleString('ca-ES', {
                  day: '2-digit',
                  month: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit'
                })
              : '—';
            const stateLbl = d.to ? 'ACTIVAT (Públic)' : 'TANCAT (Intern)';
            return `<div class="audit-row">
              <div class="audit-row-head">
                <strong>${escapeHtml(e.actor_callsign || d.actor_callsign || 'Coordinació Especial')}</strong>
                <span>${escapeHtml(dt)}</span>
              </div>
              <div class="audit-row-desc">Portal Ciutadà → <strong>${stateLbl}</strong>${d.reason ? ` · Motiu: ${escapeHtml(d.reason)}` : ''}</div>
            </div>`;
          })
          .join('')
      : '<span style="font-size:0.78rem;color:var(--text-muted);">Encara no hi ha canvis registrats a l’auditoria del sistema.</span>';

    let actionSectionHtml = '';

    if (!isSpecial) {
      actionSectionHtml = `
        <div class="sub-card" style="border-left:4px solid var(--amber);">
          <div style="font-size:0.84rem;font-weight:800;margin-bottom:4px;">Accés reservat a Coordinació Especial</div>
          <p style="margin:0;font-size:0.8rem;color:var(--text-muted);line-height:1.45;">
            El teu compte té permisos de Sala de Control ordinari. Només els comptes marcats com a <strong>Coordinació Especial (Direcció / Cap de Servei)</strong> poden obrir o tancar el canal públic ciutadà.
          </p>
        </div>`;
    } else if (isOpen) {
      // BOTÓ DE PÀNIC: Tancament immediat en 1 clic
      actionSectionHtml = `
        <div class="portal-shutdown-box">
          <div style="font-size:0.88rem;font-weight:900;color:var(--forest-green);margin-bottom:4px;">
            Tancament immediat del Portal Ciutadà (Mode 100% Intern)
          </div>
          <p style="margin:0 0 10px 0;font-size:0.8rem;color:var(--text);line-height:1.45;">
            En tancar-lo, l'URL pública mostrarà instantàniament la pantalla d'accés restringit amb el botó directe al <strong>112</strong>, i les polítiques RLS de Supabase bloquejaran al segon qualsevol nou enviament anònim.
          </p>
          <label class="field-lbl" style="margin-bottom:10px;">Motiu del tancament (opcional, queda a l'auditoria)
            <input id="cp-close-reason" type="text" placeholder="Ex. Fi d'episodi / Tancament operatiu des de Sala" />
          </label>
          <button id="cp-deactivate-btn" type="button" class="btn btn-forest btn-lg">
            Tancar Portal Ciutadà ara (Tornar a Mode Intern)
          </button>
        </div>`;
    } else {
      // ALTA FRICCIÓ: Avís seriós de seguretat i responsabilitat
      actionSectionHtml = `
        <form id="cp-activate-form" class="portal-warning-box">
          <div class="portal-warning-head">
            <span class="portal-warning-badge">AVÍS CRÍTIC DE SEGURETAT I RESPONSABILITAT</span>
            <strong>Estàs a punt d'obrir un canal públic sense autenticació</strong>
          </div>

          <p style="margin:0 0 8px 0;font-size:0.81rem;line-height:1.45;">
            Aquest interruptor <strong>no és una opció cosmètica</strong>: obrirà el formulari públic a qualsevol persona amb l'enllaç i habilitarà les insercions anònimes a la base de dades (RLS). Abans de continuar, valora aquestes implicacions:
          </p>

          <ul class="portal-risk-list">
            <li><strong>Canal paral·lel al 112:</strong> No substitueix mai el telèfon d'emergències <strong>112</strong> ni les competències de Protecció Civil; un ciutadà en perill real ha de trucar sempre al 112.</li>
            <li><strong>Risc de saturació i falses alarmes:</strong> En episodis mediàtics o per ús malintencionat poden entrar avisos erronis, duplicats o spam que requereixen moderació activa a Sala.</li>
            <li><strong>Aïllament tècnic mantingut:</strong> Tots els avisos ciutadans entren com a <em>Pendents</em> (mai no contaminen una Triangulació Oficial), però generen càrrega a la safata i possibles triangulacions <em>Preliminars</em>.</li>
            <li><strong>Protecció anti-abús activa:</strong> ${
              edgeProtected
                ? `Edge Function <code>${escapeHtml(FEATURE_FLAGS.citizenEdgeFunctionName)}</code> configurada (rate limit per IP i dispositiu 60 s).`
                : '<strong>Atenció:</strong> Edge Function per IP no configurada a <code>env.js</code>; operarà el límit de 60 s per dispositiu (<code>device_hash</code>) en servidor.'
            }</li>
          </ul>

          <div class="portal-check-list">
            <label class="citizen-legal-check">
              <input id="cp-chk-112" type="checkbox" />
              <span>Entenc que aquest mòdul és de suport preventiu i NO substitueix el telèfon d'emergències 112.</span>
            </label>
            <label class="citizen-legal-check">
              <input id="cp-chk-ops" type="checkbox" />
              <span>Assumeixo el risc de falses alarmes o saturació i confirmo capacitat de moderació activa a Sala.</span>
            </label>
            <label class="citizen-legal-check">
              <input id="cp-chk-audit" type="checkbox" />
              <span>Confirmo que aquesta obertura quedarà registrada amb el meu indicatiu, motiu i hora a l'auditoria forense.</span>
            </label>
          </div>

          <div class="form-grid" style="margin-top:8px;">
            <label class="field-lbl">Motiu operatiu obligatori (mín. 6 caràcters)
              <input id="cp-open-reason" type="text" minlength="6" required placeholder="Ex. Prova pilot comarca Vallès / Episodi risc extrem" />
            </label>
            <label class="field-lbl">Escriu <code>${CITIZEN_PORTAL_CONFIRM_PHRASE}</code> per confirmar
              <input id="cp-confirm-phrase" type="text" autocomplete="off" required placeholder="${CITIZEN_PORTAL_CONFIRM_PHRASE}" />
            </label>
          </div>

          <div id="cp-gate-status" style="font-size:0.75rem;color:var(--text-muted);margin-top:6px;">
            Completa les 3 caselles, el motiu i la frase exacta per desbloquejar l'activació.
          </div>

          <button id="cp-activate-btn" type="submit" class="btn btn-primary btn-lg" style="margin-top:8px;" disabled>
            Confirmar i Obrir el Portal Ciutadà
          </button>
        </form>`;
    }

    modal.innerHTML = `
      <div class="card modal-card" style="max-width:660px;max-height:90dvh;overflow-y:auto;">
        <div class="card-title">
          <span>Control del Portal Ciutadà · Coordinació Especial</span>
          <button id="cp-close" type="button" class="btn btn-secondary btn-sm">✕</button>
        </div>

        <div class="sub-card" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
          <div>
            <div style="font-size:0.74rem;color:var(--text-muted);font-weight:700;text-transform:uppercase;">Estat actual del canal públic</div>
            <div style="font-size:0.96rem;font-weight:900;margin-top:2px;color:${isOpen ? 'var(--brand-red)' : 'var(--forest-green)'};">
              ${isOpen ? 'OBERT · Rebuda pública d’avisos activa' : 'TANCAT · Mode 100% Intern (PVI / Administració)'}
            </div>
            <div style="font-size:0.75rem;color:var(--text-muted);margin-top:3px;">
              Últim canvi: ${escapeHtml(updatedWhen)}${cfg.updatedByCallsign ? ` · per <strong>${escapeHtml(cfg.updatedByCallsign)}</strong>` : ''}${cfg.updatedReason ? ` — «${escapeHtml(cfg.updatedReason)}»` : ''}
            </div>
          </div>
          <span class="pill ${isOpen ? 'pill-danger' : 'pill-official'}">${isOpen ? 'PÚBLIC ON' : 'INTERN OFF'}</span>
        </div>

        ${actionSectionHtml}

        <details style="margin-top:12px;" class="audit-details">
          <summary>Registre d'auditoria del Portal Ciutadà (${auditRows.length})</summary>
          <div class="audit-list">${auditHtml}</div>
        </details>
      </div>
    `;

    modal.classList.remove('hidden');
    const close = () => modal.classList.add('hidden');
    document.getElementById('cp-close').onclick = close;

    if (isSpecial && isOpen) {
      const deactBtn = document.getElementById('cp-deactivate-btn');
      deactBtn.onclick = async () => {
        const reason =
          document.getElementById('cp-close-reason')?.value.trim() || 'Tancament operatiu des de Sala de Control';
        deactBtn.disabled = true;
        deactBtn.textContent = 'Tancant portal...';
        try {
          await syncService.setCitizenPortalEnabled({ enabled: false, reason });
          auditRows = (await syncService.getSystemAuditLog?.(5)) || auditRows;
          showToast('Portal Ciutadà TANCAT: mode 100% intern actiu a l’app i a Supabase.');
          renderPortalModal();
        } catch (err) {
          deactBtn.disabled = false;
          deactBtn.textContent = 'Tancar Portal Ciutadà ara (Tornar a Mode Intern)';
          showToast(`Error tancant el portal: ${err.message}`);
        }
      };
    }

    if (isSpecial && !isOpen) {
      const chk1 = document.getElementById('cp-chk-112');
      const chk2 = document.getElementById('cp-chk-ops');
      const chk3 = document.getElementById('cp-chk-audit');
      const inpReason = document.getElementById('cp-open-reason');
      const inpPhrase = document.getElementById('cp-confirm-phrase');
      const gateStatus = document.getElementById('cp-gate-status');
      const submitBtn = document.getElementById('cp-activate-btn');

      const evaluateGate = () => {
        const allChecked = chk1.checked && chk2.checked && chk3.checked;
        const reasonOk = inpReason.value.trim().length >= 6;
        const phraseOk = matchesCitizenPortalConfirmPhrase(inpPhrase.value);
        const ready = allChecked && reasonOk && phraseOk;
        submitBtn.disabled = !ready;
        if (ready) {
          gateStatus.innerHTML = '<strong style="color:var(--brand-red);">Validació completada. Pots confirmar l’obertura del Portal Ciutadà.</strong>';
        } else {
          const pending = [];
          if (!allChecked) pending.push('les 3 caselles');
          if (!reasonOk) pending.push('el motiu (mín. 6 caràcters)');
          if (!phraseOk) pending.push(`la frase exacta "${CITIZEN_PORTAL_CONFIRM_PHRASE}"`);
          gateStatus.textContent = `Falta completar: ${pending.join(', ')}.`;
        }
      };

      [chk1, chk2, chk3].forEach((el) => { el.onchange = evaluateGate; });
      inpReason.oninput = evaluateGate;
      inpPhrase.oninput = evaluateGate;

      document.getElementById('cp-activate-form').onsubmit = async (e) => {
        e.preventDefault();
        evaluateGate();
        if (submitBtn.disabled) return;
        const reason = inpReason.value.trim();
        submitBtn.disabled = true;
        submitBtn.textContent = 'Activant Portal Ciutadà...';
        try {
          await syncService.setCitizenPortalEnabled({ enabled: true, reason });
          auditRows = (await syncService.getSystemAuditLog?.(5)) || auditRows;
          showToast('Portal Ciutadà ACTIVAT (registrat a l’auditoria). Pots tancar-lo en 1 clic quan calgui.');
          renderPortalModal();
        } catch (err) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Confirmar i Obrir el Portal Ciutadà';
          showToast(`Error activant el portal: ${err.message}`);
        }
      };
    }
  };

  renderPortalModal();
}

