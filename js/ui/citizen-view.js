/**
 * @fileoverview Interfície ciutadana institucional en 3 passos: disseny net sense emojis,
 * avís prioritari del 112, ubicació GPS, captura amb càmera HUD i control anti-spam.
 * @project Guaita31T
 * @module ui/citizen-view
 * @version 2.4.0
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

const ICON_PHONE = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`;
const ICON_PIN = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`;
const ICON_CAMERA = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`;
const ICON_SEND = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`;

const cDraft = {
  gpsReady: false,
  bearingCaptured: false,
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
    <div class="citizen-shell">
      <div class="citizen-hero">
        <div class="citizen-hero-kicker">COL·LABORACIÓ CIUTADANA · DETECCIÓ PRIMERENCA</div>
        <h2 class="citizen-hero-title">Has vist una columna de fum?</h2>
        <p class="citizen-hero-desc">
          Envia la direcció exacta en 3 passos. El teu avís ajudarà els serveis de prevenció a ubicar el focus abans que creixi.
        </p>
      </div>

      <div class="emergency-card" role="alert">
        <div class="emergency-card-text">
          <strong>Perill imminent o foc proper a persones o cases?</strong>
          <span>Aquesta eina és només per a detecció preventiva. En emergències, truca sempre primer al 112.</span>
        </div>
        <a href="tel:112" class="btn btn-emergency">${ICON_PHONE} Trucar al 112</a>
      </div>

      <article class="step-card ${cDraft.gpsReady ? 'step-done' : ''}">
        <div class="step-header">
          <span class="step-num">1</span>
          <div class="step-titles">
            <h3>Comparteix la teva posició</h3>
            <p>Necessària per calcular la línia cap al fum. Enviament 100% anònim.</p>
          </div>
          <span class="pill ${cDraft.gpsReady ? 'pill-official' : 'pill-warn'}">
            ${cDraft.gpsReady ? 'Fet' : 'Pendent'}
          </span>
        </div>
        <button id="c-btn-gps" type="button" class="btn btn-forest btn-lg">
          ${ICON_PIN} ${cDraft.gpsReady ? 'Actualitzar ubicació GPS' : 'Autoritzar ubicació GPS'}
        </button>
        <div class="citizen-status-line">
          ${
            cDraft.gpsReady
              ? `Posició fixada: <strong>${formatUtm31T(cDraft.utmX, cDraft.utmY)}</strong> (precisió ±${cDraft.acc} m)`
              : 'Encara no has activat el GPS.'
          }
        </div>
      </article>

      <article class="step-card ${cDraft.bearingCaptured ? 'step-done' : ''}">
        <div class="step-header">
          <span class="step-num">2</span>
          <div class="step-titles">
            <h3>Apunta cap a la base del fum</h3>
            <p>Obre la càmera, centra la columna a la retícula i fes la captura.</p>
          </div>
          <span class="pill ${cDraft.bearingCaptured ? 'pill-official' : 'pill-warn'}">
            ${cDraft.bearingCaptured ? `${gridDeg.toFixed(0)}°` : 'Pendent'}
          </span>
        </div>
        <button id="c-btn-hud" type="button" class="btn btn-primary btn-lg">
          ${ICON_CAMERA} ${cDraft.bearingCaptured ? 'Repetir captura amb càmera' : 'Obrir càmera i apuntar al fum'}
        </button>
        ${cDraft.photoData ? `<img class="photo-thumb" style="margin-top:10px;" src="${cDraft.photoData}" alt="Captura de la columna de fum" />` : ''}
        <details class="manual-details">
          <summary>Ajust manual de direcció (si ets en un ordinador o sense càmera)</summary>
          <label class="field-lbl" style="margin-top:8px;">Direcció estimada: <strong>${gridDeg.toFixed(0)}° UTM</strong>
            <input id="c-az-range" type="range" min="0" max="359" value="${Math.round(cDraft.magDeg)}" />
          </label>
        </details>
      </article>

      <article class="step-card">
        <div class="step-header">
          <span class="step-num">3</span>
          <div class="step-titles">
            <h3>Envia l'avís a Sala de Control</h3>
            <p>Els tècnics verificaran la teva visual i la creuaran amb les torres de guaita.</p>
          </div>
        </div>
        <label class="field-lbl" style="margin-bottom:12px;">Referència breu (opcional)
          <input id="c-notes" type="text" value="${cDraft.notes}" placeholder="Ex. fum gris fosc darrere la carena" />
        </label>
        <button id="c-btn-send" type="button" class="btn btn-forest btn-lg">
          ${ICON_SEND} Enviar avís a Prevenció
        </button>
        <p class="citizen-footnote">
          L'avís entra com a pendent de validació tècnica. No es recull cap dada personal.
        </p>
      </article>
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
      showToast('Ubicació obtinguda correctament.');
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
      cDraft.bearingCaptured = true;
      renderCitizenView();
    }
  };

  document.getElementById('c-az-range').oninput = (e) => {
    cDraft.magDeg = Number(e.target.value);
    cDraft.bearingCaptured = true;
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
      cDraft.bearingCaptured = false;
      renderCitizenView();
      showToast('Avís enviat a Sala de Control. Gràcies per la teva col·laboració.');
    } catch (err) {
      showToast(err.message || "Error en enviar l'avís ciutadà.");
    }
  };
}
