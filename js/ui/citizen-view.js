/**
 * @fileoverview Interfície ciutadana simplificada en 3 passos amb avís prioritari del 112,
 * captura HUD i límit anti-spam per dispositiu. Les visuals entren com a 'pendent'.
 * @project Guaita31T
 * @module ui/citizen-view
 * @version 2.0.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { state } from '../core/state.js';
import { magneticToGridAzimuth, formatUtm31T, latLonToUtm31T } from '../core/geo-math.js';
import { startGpsWatch } from '../hardware/geo-sensor.js';
import { compassHud } from '../hardware/compass-hud.js';
import { syncService } from '../services/sync-service.js';
import { showToast } from '../app.js';

const RATE_LIMIT_MS = 60000;
const LAST_SEND_KEY = 'guaita31t_citizen_last_send';

const cDraft = {
  gpsReady: false,
  lat: 41.395,
  lon: 1.945,
  utmX: 411800,
  utmY: 4583100,
  acc: 20,
  magDeg: 245,
  photoData: null,
  notes: ''
};

export function renderCitizenView() {
  const container = document.getElementById('view-citizen');
  if (!container) return;

  const { gridDeg } = magneticToGridAzimuth(cDraft.magDeg, cDraft.lat, cDraft.lon, state.declinationDeg);

  container.innerHTML = `
    <div class="mobile-shell">
      <div class="banner-alert banner-112">
        🚨 EMERGÈNCIA IMMINENT O RISC PER A PERSONES? TRUCA SEMPRE PRIMER AL 112
      </div>

      <div class="card">
        <div class="card-title">Pas 1 · Ubicació GPS</div>
        <p style="font-size:0.84rem;color:var(--text-muted);margin:0 0 10px 0;">
          Necessitem la teva posició aproximada per orientar el rumb cap a la columna de fum. No recollim dades personals.
        </p>
        <button id="c-btn-gps" type="button" class="btn btn-forest btn-lg">
          ${cDraft.gpsReady ? '✅ Ubicació obtinguda — Actualitzar' : 'Autoritzar Ubicació GPS'}
        </button>
        <div class="utm-box" style="margin-top:8px;font-size:0.84rem;">
          ${cDraft.gpsReady ? `${formatUtm31T(cDraft.utmX, cDraft.utmY)} (±${cDraft.acc} m)` : 'Pendent de permís GPS (es pot provar en mode simulat)'}
        </div>
      </div>

      <div class="card">
        <div class="card-title">Pas 2 · Apunta cap al fum</div>
        <button id="c-btn-hud" type="button" class="btn btn-amber btn-lg">📷 Apuntar amb Càmera i Brúixola</button>
        <label class="field-lbl" style="margin-top:10px;">Direcció detectada (o ajust manual si ets a l'ordinador): <strong>${gridDeg.toFixed(0)}° UTM</strong>
          <input id="c-az-range" type="range" min="0" max="359" value="${Math.round(cDraft.magDeg)}" />
        </label>
        ${cDraft.photoData ? `<img class="photo-thumb" style="margin-top:8px;" src="${cDraft.photoData}" alt="Foto avís ciutadà" />` : ''}
      </div>

      <div class="card">
        <div class="card-title">Pas 3 · Enviar Avís a Prevenció</div>
        <label class="field-lbl" style="margin-bottom:10px;">Què veus? (opcional)
          <input id="c-notes" type="text" value="${cDraft.notes}" placeholder="Ex. fum gris darrere la muntanya" />
        </label>
        <button id="c-btn-send" type="button" class="btn btn-primary btn-lg">Enviar Avís Ciutadà</button>
        <p style="font-size:0.75rem;color:var(--text-muted);margin:8px 0 0 0;">
          L'avís entrarà com a <strong>Pendent de validació</strong> per a la Sala de Control.
        </p>
      </div>
    </div>
  `;

  document.getElementById('c-btn-gps').onclick = async () => {
    try {
      const fix = await startGpsWatch();
      cDraft.gpsReady = true;
      cDraft.lat = fix.lat;
      cDraft.lon = fix.lon;
      cDraft.utmX = fix.utmX;
      cDraft.utmY = fix.utmY;
      cDraft.acc = fix.accuracyM;
      renderCitizenView();
    } catch (err) {
      showToast(err.message);
    }
  };

  document.getElementById('c-btn-hud').onclick = async () => {
    const res = await compassHud.openCameraHud({
      originLat: cDraft.lat,
      originLon: cDraft.lon,
      originUtmX: cDraft.utmX,
      originUtmY: cDraft.utmY,
      callsign: 'CIUTADA',
      fallbackMagDeg: cDraft.magDeg
    });
    if (res) {
      cDraft.magDeg = res.magDeg;
      cDraft.photoData = res.photoData;
      renderCitizenView();
    }
  };

  document.getElementById('c-az-range').oninput = (e) => {
    cDraft.magDeg = Number(e.target.value);
    renderCitizenView();
  };

  document.getElementById('c-notes').oninput = (e) => {
    cDraft.notes = e.target.value;
  };

  document.getElementById('c-btn-send').onclick = async () => {
    const last = Number(localStorage.getItem(LAST_SEND_KEY) || 0);
    const remaining = Math.ceil((RATE_LIMIT_MS - (Date.now() - last)) / 1000);
    if (remaining > 0) {
      showToast(`Control anti-spam: espera ${remaining} s abans d'enviar un altre avís.`);
      return;
    }

    const utm = latLonToUtm31T(cDraft.lat, cDraft.lon);
    const { gridDeg, convergenceDeg } = magneticToGridAzimuth(cDraft.magDeg, cDraft.lat, cDraft.lon, state.declinationDeg);
    const tag = `CIUTADA-${String(Math.floor(100 + Math.random() * 900))}`;

    const activeInc = state.incidents.find((i) => i.id === state.selectedIncidentId);
    const targetIncId = syncService.mode === 'simulator' && activeInc ? activeInc.id : null;

    try {
      await syncService.pushSighting({
        incident_id: targetIncId,
        observer_callsign: tag,
        observer_role: 'citizen',
        origin_lat: cDraft.lat,
        origin_lon: cDraft.lon,
        origin_utm_x: utm.utmX,
        origin_utm_y: utm.utmY,
        gps_accuracy_m: cDraft.acc,
        azimuth_magnetic_deg: Number(cDraft.magDeg.toFixed(1)),
        declination_deg: state.declinationDeg,
        convergence_deg: Number(convergenceDeg.toFixed(2)),
        azimuth_grid_deg: Number(gridDeg.toFixed(1)),
        angular_sigma_deg: 6.0,
        validation_status: 'pendent',
        smoke_cant: { alineacions: cDraft.notes || 'Avís ciutadà geolocalitzat' },
        photo_data: cDraft.photoData
      });

      localStorage.setItem(LAST_SEND_KEY, String(Date.now()));
      cDraft.photoData = null;
      cDraft.notes = '';
      renderCitizenView();
      showToast('Gràcies! Avís enviat a Prevenció (Pendent de validació).');
    } catch (err) {
      showToast(err.message || "Error en enviar l'avís ciutadà.");
    }
  };
}
