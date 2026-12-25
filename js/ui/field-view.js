/**
 * @fileoverview Interfície de camp per a Vigilants / Agents, Torres Fixes i Guardes:
 * captura GPS/Torre, visor de càmera HUD 3D (sense brúixola duplicada), descripció opcional de la columna
 * i enviament directe a la safata d'entrada de Sala de Control (l'agrupació la fa Coordinació).
 * @project Guaita31T
 * @module ui/field-view
 * @version 3.5.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { state, notifyState, getActiveTowers, getTowerByIdFromState } from '../core/state.js';
import {
  magneticToGridAzimuth,
  formatUtm31T,
  latLonToUtm31T,
  ROLE_PROFILE
} from '../core/geo-math.js';
import { SMOKE_CANT_OPTIONS } from '../data/towers-catalog.js';
import { startGpsWatch, getLastGpsFix, subscribeGps } from '../hardware/geo-sensor.js';
import { compassHud } from '../hardware/compass-hud.js';
import { syncService } from '../services/sync-service.js';
import { authService } from '../services/auth-service.js';
import { openAuthModal } from './auth-modal.js';
import { showSubmissionConfirmation } from './confirm-overlay.js';
import { showToast } from '../app.js';
import { escapeHtml, escapeAttr, safeImageSrc } from '../utils/sanitize.js';

let initialized = false;
function createEmptySmokeDescription() {
  return {
    color: '',
    evolucio: '',
    forma: '',
    densitat: '',
    baseFocus: '',
    tipusAparent: '',
    alineacions: ''
  };
}

function buildCleanSmokePayload(cant) {
  const out = {};
  for (const [k, v] of Object.entries(cant || {})) {
    const trimmed = typeof v === 'string' ? v.trim() : v;
    if (trimmed) out[k] = trimmed;
  }
  return out;
}

const draft = {
  originLat: 41.548,
  originLon: 2.107,
  originUtmX: 425530,
  originUtmY: 4600000,
  gpsAcc: 12,
  azimuthMag: null,
  pitchDeg: null,
  photoData: null,
  cant: createEmptySmokeDescription()
};

function renderPills(key, options, selectedValue) {
  return options
    .map((opt) => {
      const val = typeof opt === 'string' ? opt : opt.value;
      const lbl = typeof opt === 'string' ? opt : opt.label;
      const isSelected = selectedValue === val;
      return `<button type="button" class="choice-pill ${isSelected ? 'selected' : ''}" aria-pressed="${isSelected ? 'true' : 'false'}" data-cant-key="${escapeAttr(key)}" data-cant-val="${escapeAttr(val)}">${escapeHtml(lbl)}</button>`;
    })
    .join('');
}

function updateLiveReadouts() {
  const elUtm = document.getElementById('field-utm-readout');
  if (elUtm) {
    elUtm.textContent = `${formatUtm31T(draft.originUtmX, draft.originUtmY)} · ±${draft.gpsAcc} m`;
  }

  const elMain = document.getElementById('field-bearing-main');
  const elSub = document.getElementById('field-bearing-sub');
  if (!elMain || !elSub) return;

  if (draft.azimuthMag === null) {
    elMain.textContent = 'Pendent de captura';
    elSub.textContent = 'Prem el botó de càmera HUD i apunta a la base de la columna de fum';
  } else {
    const { gridDeg, convergenceDeg } = magneticToGridAzimuth(
      draft.azimuthMag,
      draft.originLat,
      draft.originLon,
      state.declinationDeg
    );
    elMain.textContent = `${gridDeg.toFixed(1)}° UTM`;
    const pitchInfo = draft.pitchDeg != null ? ` · Incl: ${draft.pitchDeg.toFixed(0)}°` : '';
    elSub.textContent = `Magnètic: ${draft.azimuthMag.toFixed(1)}° (γ ${convergenceDeg.toFixed(2)}°)${pitchInfo}`;
  }
}

export function renderFieldView() {
  const container = document.getElementById('view-field');
  if (!container) return;

  if (syncService.mode === 'supabase' && !authService.isAuthenticatedStaff()) {
    container.innerHTML = `
      <div class="mobile-shell">
        <div class="card" style="text-align:center;padding:24px;">
          <h2 style="margin:0 0 8px 0;">Accés exclusiu per a Vigilants / Agents</h2>
          <p style="font-size:0.88rem;color:var(--text-muted);margin:0 0 14px 0;">
            Inicia sessió amb el teu usuari d'Agent, Torre de guaita, Guarda de Parc o ADF per enviar visuals a Sala de Control.
          </p>
          <button id="field-login-gate" class="btn btn-forest">Accés Agent</button>
        </div>
      </div>`;
    const btn = document.getElementById('field-login-gate');
    if (btn) btn.onclick = () => openAuthModal('agent');
    return;
  }

  const lockProfileFields = !state.demoMode && syncService.mode === 'supabase' && !authService.isCoordinator();
  const safePhotoSrc = safeImageSrc(draft.photoData);

  const demoNoticeHtml = state.demoMode
    ? `<div class="demo-inline-banner" role="status">
         <span><strong>MODE DEMO:</strong> Les visuals enviades des d'aquí entren a la safata simulada (sense tocar Supabase).</span>
         <button id="field-back-coord" type="button" class="btn btn-primary btn-sm">Tornar a Coordinació</button>
       </div>`
    : '';

  container.innerHTML = `
    <div class="mobile-shell">
      ${demoNoticeHtml}
      <div class="card">
        <div class="card-title">1. Identificació i Posició (ETRS89 UTM 31T)</div>
        <div class="form-grid">
          <label class="field-lbl">Indicatiu / Agent
            <input id="f-callsign" type="text" value="${escapeAttr(state.fieldProfile.callsign)}" ${lockProfileFields ? 'readonly title="Assignat pel teu usuari oficial"' : ''} />
          </label>
          <label class="field-lbl">Perfil observador
            <select id="f-role" ${lockProfileFields ? 'disabled title="Assignat pel teu usuari oficial"' : ''}>
              <option value="pvi" ${state.fieldProfile.observerRole === 'pvi' ? 'selected' : ''}>Vigilant / Agent</option>
              <option value="tower" ${state.fieldProfile.observerRole === 'tower' ? 'selected' : ''}>Torre / Guaita fixa</option>
              <option value="park_ranger" ${state.fieldProfile.observerRole === 'park_ranger' ? 'selected' : ''}>Guarda de Parc</option>
              <option value="adf" ${state.fieldProfile.observerRole === 'adf' ? 'selected' : ''}>ADF</option>
            </select>
          </label>
          <label class="field-lbl">Torre / Punt fix (opcional)
            <select id="f-tower">
              <option value="">— Posició GPS del dispositiu —</option>
              ${getActiveTowers().map((t) => `<option value="${escapeAttr(t.id)}" ${state.fieldProfile.towerId === t.id ? 'selected' : ''}>${escapeHtml(t.name)} (${escapeHtml(t.elevation_m)} m)</option>`).join('')}
            </select>
          </label>
        </div>

        <div style="display:flex;gap:8px;align-items:center;margin-top:10px;flex-wrap:wrap;">
          <div id="field-utm-readout" class="utm-box" style="flex:1;"></div>
          <button id="btn-gps-now" type="button" class="btn btn-forest">Actualitzar GPS</button>
        </div>
      </div>

      <div class="card">
        <div class="card-title">2. Captura de Rumb i Foto (Càmera HUD 3D)</div>

        <button id="btn-open-hud" type="button" class="btn btn-primary btn-lg" style="margin-bottom:10px;">
          📷 Apuntar amb Càmera HUD i Capturar
        </button>

        <div class="bearing-summary">
          <div>
            <div id="field-bearing-main" class="bearing-summary-main">Pendent de captura</div>
            <div id="field-bearing-sub" class="bearing-summary-sub"></div>
          </div>
          ${draft.azimuthMag !== null ? '<span class="pill pill-official">Rumb llest</span>' : '<span class="pill pill-warn">Sense rumb</span>'}
        </div>

        ${safePhotoSrc ? `<img class="photo-thumb" style="margin-top:10px;" src="${escapeAttr(safePhotoSrc)}" alt="Captura HUD" />` : ''}

        <details class="manual-details">
          <summary>Tens brúixola física o alidada? Introdueix els graus manualment</summary>
          <label class="field-lbl" style="margin-top:8px;">Azimut magnètic (0–359.9°)
            <input id="f-az-input" type="number" min="0" max="359.9" step="0.5" value="${escapeAttr(draft.azimuthMag ?? '')}" placeholder="Ex. 225.0" />
          </label>
        </details>
      </div>

      <div class="card">
        <div class="card-title">3. Descripció de la columna (opcional)</div>
        <p style="font-size:0.76rem;color:var(--text-muted);margin:0 0 10px 0;">
          Marca només el que vegis clarament (pots tornar a prémer un botó per desmarcar-lo).
        </p>
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div><label class="field-lbl">Color</label><div class="pill-group">${renderPills('color', SMOKE_CANT_OPTIONS.color, draft.cant.color)}</div></div>
          <div><label class="field-lbl">Evolució (Tendència)</label><div class="pill-group">${renderPills('evolucio', SMOKE_CANT_OPTIONS.evolucio, draft.cant.evolucio)}</div></div>
          <div><label class="field-lbl">Forma</label><div class="pill-group">${renderPills('forma', SMOKE_CANT_OPTIONS.forma, draft.cant.forma)}</div></div>
          <div><label class="field-lbl">Densitat</label><div class="pill-group">${renderPills('densitat', SMOKE_CANT_OPTIONS.densitat, draft.cant.densitat)}</div></div>
          <div><label class="field-lbl">Base visible</label><div class="pill-group">${renderPills('baseFocus', SMOKE_CANT_OPTIONS.baseFocus, draft.cant.baseFocus)}</div></div>
          <div><label class="field-lbl">Tipus aparent</label><div class="pill-group">${renderPills('tipusAparent', SMOKE_CANT_OPTIONS.tipusAparent, draft.cant.tipusAparent)}</div></div>
          <label class="field-lbl">Alineacions / Referències
            <input id="f-alineacions" type="text" value="${escapeAttr(draft.cant.alineacions)}" placeholder="Ex. darrere carena X, a l'esquerra de torre elèctrica" />
          </label>
        </div>
      </div>

      <div class="card">
        <div class="card-title">4. Enviament a Sala de Control</div>
        <p style="font-size:0.8rem;color:var(--text-muted);margin:0 0 10px 0;">
          La visual s'enviarà directament a la safata d'entrada de Coordinació, que l'agruparà a l'incident corresponent.
        </p>
        <button id="btn-submit-field" type="button" class="btn btn-primary btn-lg">
          ${state.online ? 'Enviar Visual a Sala de Control' : 'Desar a la Cua Offline (Sincronització automàtica)'}
        </button>
      </div>
    </div>
  `;

  bindFieldEvents(container);
  updateLiveReadouts();

  if (!initialized) {
    initialized = true;
    subscribeGps((fix) => {
      if (!state.fieldProfile.towerId) {
        draft.originLat = fix.lat;
        draft.originLon = fix.lon;
        draft.originUtmX = fix.utmX;
        draft.originUtmY = fix.utmY;
        draft.gpsAcc = fix.accuracyM;
        updateLiveReadouts();
      }
    });
  }
}

function bindFieldEvents(container) {
  const backCoordBtn = document.getElementById('field-back-coord');
  if (backCoordBtn) {
    backCoordBtn.onclick = () => {
      state.role = 'coord';
      notifyState('role_changed');
    };
  }
  document.getElementById('f-callsign').onchange = (e) => {
    state.fieldProfile.callsign = e.target.value.trim() || 'AGENT';
  };
  document.getElementById('f-role').onchange = (e) => {
    state.fieldProfile.observerRole = e.target.value;
  };
  document.getElementById('f-tower').onchange = (e) => {
    const tId = e.target.value || null;
    state.fieldProfile.towerId = tId;
    if (tId) {
      const tower = getTowerByIdFromState(tId);
      if (tower) {
        if (!(syncService.mode === 'supabase' && !authService.isCoordinator())) {
          state.fieldProfile.observerRole = 'tower';
          state.fieldProfile.callsign = tower.code;
        }
        draft.originLat = tower.lat;
        draft.originLon = tower.lon;
        draft.originUtmX = tower.utm_x;
        draft.originUtmY = tower.utm_y;
        draft.gpsAcc = 1;
        renderFieldView();
      }
    } else {
      const fix = getLastGpsFix();
      if (fix) {
        draft.originLat = fix.lat;
        draft.originLon = fix.lon;
        draft.originUtmX = fix.utmX;
        draft.originUtmY = fix.utmY;
        draft.gpsAcc = fix.accuracyM;
      }
      updateLiveReadouts();
    }
  };

  document.getElementById('btn-gps-now').onclick = async () => {
    try {
      const fix = await startGpsWatch();
      state.fieldProfile.towerId = null;
      draft.originLat = fix.lat;
      draft.originLon = fix.lon;
      draft.originUtmX = fix.utmX;
      draft.originUtmY = fix.utmY;
      draft.gpsAcc = fix.accuracyM;
      updateLiveReadouts();
      showToast(`GPS fixat: ±${fix.accuracyM} m.`);
    } catch (err) {
      showToast(err.message);
    }
  };

  document.getElementById('f-az-input').oninput = (e) => {
    if (e.target.value === '') {
      draft.azimuthMag = null;
    } else {
      const val = Number(e.target.value);
      if (!Number.isNaN(val)) {
        draft.azimuthMag = ((val % 360) + 360) % 360;
      }
    }
    updateLiveReadouts();
  };

  document.getElementById('btn-open-hud').onclick = async () => {
    const result = await compassHud.openCameraHud({
      originLat: draft.originLat,
      originLon: draft.originLon,
      originUtmX: draft.originUtmX,
      originUtmY: draft.originUtmY,
      callsign: state.fieldProfile.callsign,
      fallbackMagDeg: draft.azimuthMag ?? 0
    });
    if (result) {
      draft.azimuthMag = result.magDeg;
      draft.pitchDeg = result.pitchDeg;
      draft.photoData = result.photoData;
      renderFieldView();
      showToast(`Visual HUD capturada: ${result.gridDeg.toFixed(1)}° UTM.`);
    }
  };

  container.querySelectorAll('[data-cant-key]').forEach((btn) => {
    btn.onclick = () => {
      const key = btn.dataset.cantKey;
      const val = btn.dataset.cantVal;
      draft.cant[key] = draft.cant[key] === val ? '' : val;
      container.querySelectorAll(`[data-cant-key="${key}"]`).forEach((el) => {
        const active = el.dataset.cantVal === draft.cant[key];
        el.classList.toggle('selected', active);
        el.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    };
  });

  document.getElementById('f-alineacions').oninput = (e) => {
    draft.cant.alineacions = e.target.value;
  };

  document.getElementById('btn-submit-field').onclick = async () => {
    if (syncService.mode === 'supabase' && state.online && !authService.isAuthenticatedStaff()) {
      openAuthModal('agent');
      showToast('Inicia sessió amb el teu usuari d’Agent per enviar visuals.');
      return;
    }

    if (draft.azimuthMag === null) {
      showToast('Primer captura el rumb amb la càmera HUD (o introdueix-lo manualment).');
      return;
    }

    const { gridDeg, convergenceDeg } = magneticToGridAzimuth(
      draft.azimuthMag,
      draft.originLat,
      draft.originLon,
      state.declinationDeg
    );
    const profile = ROLE_PROFILE[state.fieldProfile.observerRole] || ROLE_PROFILE.pvi;
    const utmCheck = latLonToUtm31T(draft.originLat, draft.originLon);

    try {
      await syncService.pushSighting({
        // L'agrupació a un incident és competència exclusiva de Sala de Control / Coordinació
        incident_id: null,
        observer_callsign: state.fieldProfile.callsign,
        observer_role: state.fieldProfile.observerRole,
        origin_lat: draft.originLat,
        origin_lon: draft.originLon,
        origin_utm_x: state.fieldProfile.towerId ? draft.originUtmX : utmCheck.utmX,
        origin_utm_y: state.fieldProfile.towerId ? draft.originUtmY : utmCheck.utmY,
        gps_accuracy_m: draft.gpsAcc,
        azimuth_magnetic_deg: Number(draft.azimuthMag.toFixed(1)),
        declination_deg: state.declinationDeg,
        convergence_deg: Number(convergenceDeg.toFixed(2)),
        azimuth_grid_deg: Number(gridDeg.toFixed(1)),
        angular_sigma_deg: profile.angularSigmaDeg,
        validation_status: 'validada',
        smoke_cant: buildCleanSmokePayload(draft.cant),
        photo_data: draft.photoData
      });

      const sentCallsign = state.fieldProfile.callsign;
      const sentUtm = formatUtm31T(
        state.fieldProfile.towerId ? draft.originUtmX : utmCheck.utmX,
        state.fieldProfile.towerId ? draft.originUtmY : utmCheck.utmY
      );
      const sentBearing = `${gridDeg.toFixed(1)}° UTM (${draft.azimuthMag.toFixed(1)}° MAG)`;
      const sentTime = new Date().toLocaleTimeString('ca-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const isOffline = !state.online;

      draft.azimuthMag = null;
      draft.pitchDeg = null;
      draft.photoData = null;
      draft.cant = createEmptySmokeDescription();
      notifyState('field_sighting_sent');

      showSubmissionConfirmation({
        title: isOffline ? 'Visual desada a la cua offline' : 'Visual enviada correctament',
        subtitle: isOffline
          ? 'Sense cobertura mòbil. Es sincronitzarà automàticament amb Sala de Control en recuperar senyal.'
          : 'La visual ja ha entrat a la safata de Sala de Control per a la seva triangulació.',
        isOffline,
        details: [
          ['Indicatiu', sentCallsign],
          ['Hora', sentTime],
          ['Posició', sentUtm],
          ['Rumb enviat', sentBearing]
        ],
        questionText: 'Necessites alguna cosa més?',
        primaryLabel: 'Capturar una altra visual',
        showEmergency112: false,
        onPrimary: () => renderFieldView()
      });
    } catch (err) {
      showToast(`Error enviant visual: ${err.message}`);
    }
  };
}
