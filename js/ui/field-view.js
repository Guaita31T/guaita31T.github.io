/**
 * @fileoverview Interfície de camp per a Vigilants, Torres Fixes, Unitats PVI i Guardes:
 * captura GPS/Torre, brúixola tàctica + visor HUD i protocol "Cant de columna" amb píndoles.
 * @project Guaita31T
 * @module ui/field-view
 * @version 2.2.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { state, notifyState } from '../core/state.js';
import {
  magneticToGridAzimuth,
  formatUtm31T,
  latLonToUtm31T,
  ROLE_PROFILE
} from '../core/geo-math.js';
import { TOWERS_CATALOG, getTowerById, SMOKE_CANT_OPTIONS } from '../data/towers-catalog.js';
import { startGpsWatch, getLastGpsFix, subscribeGps } from '../hardware/geo-sensor.js';
import { compassHud } from '../hardware/compass-hud.js';
import { syncService } from '../services/sync-service.js';
import { authService } from '../services/auth-service.js';
import { openAuthModal } from './auth-modal.js';
import { showToast } from '../app.js';

let initialized = false;
const draft = {
  originLat: 41.548,
  originLon: 2.107,
  originUtmX: 425530,
  originUtmY: 4600000,
  gpsAcc: 12,
  azimuthMag: 225.0,
  photoData: null,
  cant: {
    color: 'gris_fosc',
    evolucio: 'augment',
    forma: 'inclinada',
    ventDir: 'NE',
    densitat: 'mitjana',
    baseFocus: 'unic',
    distanciaEst: '5-10km',
    tipusAparent: 'forestal',
    alineacions: ''
  }
};

function renderPills(key, options, selectedValue) {
  return options
    .map((opt) => {
      const val = typeof opt === 'string' ? opt : opt.value;
      const lbl = typeof opt === 'string' ? opt : opt.label;
      return `<button type="button" class="choice-pill ${selectedValue === val ? 'selected' : ''}" data-cant-key="${key}" data-cant-val="${val}">${lbl}</button>`;
    })
    .join('');
}

function updateLiveReadouts() {
  const { gridDeg, convergenceDeg } = magneticToGridAzimuth(
    draft.azimuthMag,
    draft.originLat,
    draft.originLon,
    state.declinationDeg
  );
  const elDeg = document.getElementById('field-compass-deg');
  const elGrid = document.getElementById('field-compass-grid');
  const elRing = document.getElementById('field-compass-ring');
  const elUtm = document.getElementById('field-utm-readout');

  if (elDeg) elDeg.textContent = `${draft.azimuthMag.toFixed(1)}°`;
  if (elGrid) elGrid.textContent = `UTM: ${gridDeg.toFixed(1)}° (γ ${convergenceDeg.toFixed(2)}°)`;
  if (elRing) elRing.style.transform = `rotate(${-draft.azimuthMag}deg)`;
  if (elUtm) elUtm.textContent = `${formatUtm31T(draft.originUtmX, draft.originUtmY)} · ±${draft.gpsAcc} m`;
}

export function renderFieldView() {
  const container = document.getElementById('view-field');
  if (!container) return;

  if (syncService.mode === 'supabase' && !authService.isAuthenticatedStaff()) {
    container.innerHTML = `
      <div class="mobile-shell">
        <div class="card" style="text-align:center;padding:24px;">
          <h2 style="margin:0 0 8px 0;">Accés exclusiu per a Personal Operatiu</h2>
          <p style="font-size:0.88rem;color:var(--text-muted);margin:0 0 14px 0;">
            Inicia sessió amb el teu compte de Torre, Unitat PVI o Guarda de Parc per enviar visuals oficials.
          </p>
          <button id="field-login-gate" class="btn btn-forest">Iniciar sessió professional</button>
        </div>
      </div>`;
    const btn = document.getElementById('field-login-gate');
    if (btn) btn.onclick = () => openAuthModal();
    return;
  }

  const lockProfileFields = syncService.mode === 'supabase' && !authService.isCoordinator();

  const incidentOptions = state.incidents
    .map((inc) => `<option value="${inc.id}" ${inc.id === state.selectedIncidentId ? 'selected' : ''}>${inc.code} — ${inc.title}</option>`)
    .join('');

  container.innerHTML = `
    <div class="mobile-shell">
      <div class="card">
        <div class="card-title">1. Identificació i Posició (ETRS89 UTM 31T)</div>
        <div class="form-grid">
          <label class="field-lbl">Indicatiu / Unitat
            <input id="f-callsign" type="text" value="${state.fieldProfile.callsign}" ${lockProfileFields ? 'readonly title="Assignat pel perfil oficial"' : ''} />
          </label>
          <label class="field-lbl">Perfil observador
            <select id="f-role" ${lockProfileFields ? 'disabled title="Assignat pel perfil oficial"' : ''}>
              <option value="pvi" ${state.fieldProfile.observerRole === 'pvi' ? 'selected' : ''}>Unitat mòbil PVI</option>
              <option value="tower" ${state.fieldProfile.observerRole === 'tower' ? 'selected' : ''}>Torre / Guaita fixa</option>
              <option value="park_ranger" ${state.fieldProfile.observerRole === 'park_ranger' ? 'selected' : ''}>Guarda de Parc</option>
            </select>
          </label>
          <label class="field-lbl">Torre / Punt fix (opcional)
            <select id="f-tower">
              <option value="">— Posició GPS del dispositiu —</option>
              ${TOWERS_CATALOG.map((t) => `<option value="${t.id}" ${state.fieldProfile.towerId === t.id ? 'selected' : ''}>${t.name} (${t.elevation_m} m)</option>`).join('')}
            </select>
          </label>
        </div>

        <div style="display:flex;gap:8px;align-items:center;margin-top:10px;flex-wrap:wrap;">
          <div id="field-utm-readout" class="utm-box" style="flex:1;"></div>
          <button id="btn-gps-now" type="button" class="btn btn-forest">Actualitzar GPS</button>
        </div>
      </div>

      <div class="card">
        <div class="card-title">
          <span>2. Brúixola Tàctica i Visor HUD</span>
          <button id="btn-enable-compass" type="button" class="btn btn-secondary btn-sm">Activar Brúixola</button>
        </div>

        <div class="compass-dial">
          <div class="compass-needle"></div>
          <div id="field-compass-ring" class="compass-ring"><span class="compass-n">N</span></div>
          <div class="compass-readout">
            <div id="field-compass-deg" class="compass-deg">---</div>
            <div id="field-compass-grid" class="compass-sub">UTM: ---</div>
          </div>
        </div>
        <div id="field-compass-meta" class="compass-meta">Mode: manual · Activa la brúixola 3D per a lectura sense gimbal lock</div>

        <label class="field-lbl" style="margin-top:8px;">Ajust manual d'azimut magnètic (0–359.9°)
          <input id="f-az-input" type="number" min="0" max="359.9" step="0.5" value="${draft.azimuthMag}" />
        </label>

        <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
          <button id="btn-open-hud" type="button" class="btn btn-primary" style="flex:1;">📷 Obrir Visor Càmera HUD + Foto</button>
        </div>
        ${draft.photoData ? `<img class="photo-thumb" style="margin-top:10px;" src="${draft.photoData}" alt="Captura HUD" />` : ''}
      </div>

      <div class="card">
        <div class="card-title">3. Cant de Columna (Protocol PVI)</div>
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div><label class="field-lbl">Color</label><div class="pill-group">${renderPills('color', SMOKE_CANT_OPTIONS.color, draft.cant.color)}</div></div>
          <div><label class="field-lbl">Evolució (Tendència)</label><div class="pill-group">${renderPills('evolucio', SMOKE_CANT_OPTIONS.evolucio, draft.cant.evolucio)}</div></div>
          <div><label class="field-lbl">Forma</label><div class="pill-group">${renderPills('forma', SMOKE_CANT_OPTIONS.forma, draft.cant.forma)}</div></div>
          <div id="wind-dir-wrap" class="${draft.cant.forma === 'inclinada' ? '' : 'hidden'}">
            <label class="field-lbl">Direcció cap on tomba el vent</label>
            <div class="pill-group">${renderPills('ventDir', SMOKE_CANT_OPTIONS.ventDir, draft.cant.ventDir)}</div>
          </div>
          <div><label class="field-lbl">Densitat</label><div class="pill-group">${renderPills('densitat', SMOKE_CANT_OPTIONS.densitat, draft.cant.densitat)}</div></div>
          <div><label class="field-lbl">Base / Focus</label><div class="pill-group">${renderPills('baseFocus', SMOKE_CANT_OPTIONS.baseFocus, draft.cant.baseFocus)}</div></div>
          <div><label class="field-lbl">Distància estimada</label><div class="pill-group">${renderPills('distanciaEst', SMOKE_CANT_OPTIONS.distanciaEst, draft.cant.distanciaEst)}</div></div>
          <div><label class="field-lbl">Tipus aparent</label><div class="pill-group">${renderPills('tipusAparent', SMOKE_CANT_OPTIONS.tipusAparent, draft.cant.tipusAparent)}</div></div>
          <label class="field-lbl">Alineacions / Referències
            <input id="f-alineacions" type="text" value="${draft.cant.alineacions}" placeholder="Ex. darrere carena X, a l'esquerra de torre elèctrica" />
          </label>
        </div>
      </div>

      <div class="card">
        <div class="card-title">4. Enviament a Sala de Control</div>
        <label class="field-lbl" style="margin-bottom:10px;">Incident destí
          <select id="f-incident">
            <option value="">— Enviar sense agrupar (Coordinació l'assignarà) —</option>
            ${incidentOptions}
          </select>
        </label>
        <button id="btn-submit-field" type="button" class="btn btn-primary btn-lg">
          ${state.online ? 'Enviar Visual en Temps Real' : 'Desar a la Cua Offline (Sincronització automàtica)'}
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
    compassHud.subscribe(({ magDeg, pitchDeg, aimMode, sensorSource, interferenceWarning }) => {
      if (magDeg != null && state.role === 'field') {
        draft.azimuthMag = magDeg;
        const inp = document.getElementById('f-az-input');
        if (inp && document.activeElement !== inp) inp.value = magDeg;
        updateLiveReadouts();
        const metaEl = document.getElementById('field-compass-meta');
        if (metaEl) {
          const modeTxt = aimMode === 'camera' ? 'Càmera 3D (vertical)' : 'Pla (horitzontal)';
          const warnTxt = interferenceWarning ? ' · ⚠️ Interferència magnètica' : '';
          metaEl.textContent = `Mode: ${modeTxt} · Incl: ${pitchDeg}° · ${sensorSource}${warnTxt}`;
        }
      }
    });
  }
}

function bindFieldEvents(container) {
  document.getElementById('f-callsign').onchange = (e) => {
    state.fieldProfile.callsign = e.target.value.trim() || 'UNITAT';
  };
  document.getElementById('f-role').onchange = (e) => {
    state.fieldProfile.observerRole = e.target.value;
  };
  document.getElementById('f-tower').onchange = (e) => {
    const tId = e.target.value || null;
    state.fieldProfile.towerId = tId;
    if (tId) {
      const tower = getTowerById(tId);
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

  document.getElementById('btn-enable-compass').onclick = async () => {
    try {
      await compassHud.requestAndStartCompass();
      showToast('Brúixola tàctica activada.');
    } catch (err) {
      showToast(err.message);
    }
  };

  document.getElementById('f-az-input').oninput = (e) => {
    const val = Number(e.target.value);
    if (!Number.isNaN(val)) {
      draft.azimuthMag = ((val % 360) + 360) % 360;
      updateLiveReadouts();
    }
  };

  document.getElementById('btn-open-hud').onclick = async () => {
    const result = await compassHud.openCameraHud({
      originLat: draft.originLat,
      originLon: draft.originLon,
      originUtmX: draft.originUtmX,
      originUtmY: draft.originUtmY,
      callsign: state.fieldProfile.callsign,
      fallbackMagDeg: draft.azimuthMag
    });
    if (result) {
      draft.azimuthMag = result.magDeg;
      draft.photoData = result.photoData;
      renderFieldView();
      showToast(`Visual HUD capturada: ${result.gridDeg.toFixed(1)}° UTM.`);
    }
  };

  container.querySelectorAll('[data-cant-key]').forEach((btn) => {
    btn.onclick = () => {
      draft.cant[btn.dataset.cantKey] = btn.dataset.cantVal;
      renderFieldView();
    };
  });

  document.getElementById('f-alineacions').oninput = (e) => {
    draft.cant.alineacions = e.target.value;
  };

  document.getElementById('btn-submit-field').onclick = async () => {
    if (syncService.mode === 'supabase' && state.online && !authService.isAuthenticatedStaff()) {
      openAuthModal();
      showToast('Inicia sessió professional per enviar visuals oficials.');
      return;
    }

    const { gridDeg, convergenceDeg } = magneticToGridAzimuth(
      draft.azimuthMag,
      draft.originLat,
      draft.originLon,
      state.declinationDeg
    );
    const profile = ROLE_PROFILE[state.fieldProfile.observerRole] || ROLE_PROFILE.pvi;
    const targetIncId = document.getElementById('f-incident').value || null;
    const utmCheck = latLonToUtm31T(draft.originLat, draft.originLon);

    try {
      await syncService.pushSighting({
        incident_id: targetIncId,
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
        smoke_cant: { ...draft.cant },
        photo_data: draft.photoData
      });

      draft.photoData = null;
      draft.cant.alineacions = '';
      notifyState('field_sighting_sent');
      showToast(state.online ? 'Visual professional enviada a Coordinació.' : 'Visual desada a la cua offline.');
    } catch (err) {
      showToast(`Error enviant visual: ${err.message}`);
    }
  };
}
