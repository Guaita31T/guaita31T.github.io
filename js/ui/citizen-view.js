/**
 * @fileoverview Interfície ciutadana guiada pantalla per pantalla (Pas 1: Ubicació GPS amb
 * confirmació ràpida, Pas 2: Càmera HUD o graus de brúixola física, Pas 3: Avís legal
 * d'ús responsable i enviament) amb pantalla completa de confirmació i accés prioritari al 112.
 * @project Guaita31T
 * @module ui/citizen-view
 * @version 3.3.1
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
 */

import { state, isClosedStatus, notifyState } from '../core/state.js';
import { magneticToGridAzimuth, formatUtm31T, latLonToUtm31T } from '../core/geo-math.js';
import { startGpsWatch } from '../hardware/geo-sensor.js';
import { compassHud } from '../hardware/compass-hud.js';
import { syncService } from '../services/sync-service.js';
import { showSubmissionConfirmation } from './confirm-overlay.js';
import { showToast } from '../app.js';
import { escapeHtml, escapeAttr, safeImageSrc } from '../utils/sanitize.js';

const RATE_LIMIT_MS = 60000;
const LAST_SEND_KEY = 'guaita31t_citizen_last_send';

const ICON_PHONE = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`;
const ICON_PIN = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`;
const ICON_CHECK = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`;
const ICON_CAMERA = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`;
const ICON_SEND = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`;

let gpsAdvanceTimer = null;

const cDraft = {
  step: 1, // 1: Ubicació, 2: Direcció/Graus, 3: Confirmar i enviar
  gpsReady: false,
  gpsJustCaptured: false,
  bearingCaptured: false,
  bearingSource: 'camera', // 'camera' | 'compass'
  legalConfirmed: false,
  lat: 41.395,
  lon: 1.945,
  utmX: 411800,
  utmY: 4583100,
  acc: 20,
  magDeg: null,
  photoData: null,
  notes: ''
};

function clearGpsAdvanceTimer() {
  if (gpsAdvanceTimer) {
    clearTimeout(gpsAdvanceTimer);
    gpsAdvanceTimer = null;
  }
}

function resetCitizenWizard() {
  clearGpsAdvanceTimer();
  cDraft.step = 1;
  cDraft.gpsJustCaptured = false;
  cDraft.bearingCaptured = false;
  cDraft.bearingSource = 'camera';
  cDraft.legalConfirmed = false;
  cDraft.magDeg = null;
  cDraft.photoData = null;
  cDraft.notes = '';
}

function renderStepper(currentStep) {
  const steps = [
    { num: 1, label: 'Ubicació' },
    { num: 2, label: 'Direcció' },
    { num: 3, label: 'Enviar' }
  ];
  return `
    <ol class="wizard-stepper" aria-label="Progrés de l'avís">
      ${steps
        .map((s) => {
          const cls = s.num < currentStep ? 'done' : s.num === currentStep ? 'active' : '';
          return `
            <li class="wizard-step ${cls}">
              <span class="wizard-dot">${s.num}</span>
              <span class="wizard-lbl">${s.label}</span>
            </li>`;
        })
        .join('')}
    </ol>`;
}

export function renderCitizenView() {
  const container = document.getElementById('view-citizen');
  if (!container) return;

  const hasValidMag = typeof cDraft.magDeg === 'number' && !Number.isNaN(cDraft.magDeg);
  const { gridDeg } = hasValidMag
    ? magneticToGridAzimuth(cDraft.magDeg, cDraft.lat, cDraft.lon, state.declinationDeg)
    : { gridDeg: 0 };

  let stepBodyHtml = '';

  if (cDraft.step === 1) {
    stepBodyHtml = `
      <article class="wizard-card">
        <div class="wizard-kicker">PAS 1 DE 3</div>
        <h2 class="wizard-title">Comparteix la teva ubicació</h2>
        <p class="wizard-desc">
          Necessitem la teva posició GPS per traçar la direcció cap a la columna de fum. L'enviament és anònim.
        </p>

        ${
          cDraft.gpsJustCaptured
            ? `<div class="gps-ok-banner" role="status" aria-live="polite">
                 <span class="gps-ok-icon">${ICON_CHECK}</span>
                 <div>
                   <strong>Ubicació obtinguda correctament</strong>
                   <div>${escapeHtml(formatUtm31T(cDraft.utmX, cDraft.utmY))} (precisió ±${escapeHtml(cDraft.acc)} m) · Passant al pas 2...</div>
                 </div>
               </div>`
            : `<button id="c-btn-gps" type="button" class="btn btn-forest btn-xl">
                 ${ICON_PIN} ${cDraft.gpsReady ? 'Actualitzar ubicació GPS' : 'Activar ubicació GPS'}
               </button>`
        }

        ${
          cDraft.gpsReady && !cDraft.gpsJustCaptured
            ? `<div class="citizen-status-line">
                 Ubicació fixada: <strong>${escapeHtml(formatUtm31T(cDraft.utmX, cDraft.utmY))}</strong> (±${escapeHtml(cDraft.acc)} m)
               </div>
               <button id="c-step1-next" type="button" class="btn btn-primary btn-lg">Continuar al pas 2 →</button>`
            : !cDraft.gpsJustCaptured
              ? '<div class="citizen-status-line">Prem el botó superior i accepta el permís d’ubicació al mòbil.</div>'
              : ''
        }
      </article>`;
  } else if (cDraft.step === 2) {
    stepBodyHtml = `
      <article class="wizard-card">
        <div class="wizard-kicker">PAS 2 DE 3</div>
        <h2 class="wizard-title">Cap on veus el fum?</h2>
        <p class="wizard-desc">
          Obre la càmera del mòbil, apunta amb la creu central cap a la base de la columna de fum i prem capturar.
        </p>

        <button id="c-btn-hud" type="button" class="btn btn-primary btn-xl">
          ${ICON_CAMERA} Obrir càmera i apuntar al fum
        </button>

        <div class="wizard-divider"><span>o si fas servir una brúixola física</span></div>

        <div class="compass-manual-box">
          <label class="field-lbl" for="c-manual-deg">Introdueix els graus de la brúixola (0–359°)</label>
          <div class="compass-manual-row">
            <input id="c-manual-deg" type="number" inputmode="decimal" min="0" max="359" step="1" value="${hasValidMag ? Math.round(cDraft.magDeg) : ''}" placeholder="Ex. 245" />
            <button id="c-btn-manual-next" type="button" class="btn btn-forest">Continuar →</button>
          </div>
        </div>

        <button id="c-step2-back" type="button" class="btn btn-secondary" style="align-self:flex-start;">← Canviar ubicació</button>
      </article>`;
  } else {
    stepBodyHtml = `
      <article class="wizard-card">
        <div class="wizard-kicker">PAS 3 DE 3</div>
        <h2 class="wizard-title">Confirma i envia l'avís</h2>
        <p class="wizard-desc">
          Revisa les dades capturades i prem enviar perquè la Sala de Control les verifiqui.
        </p>

        <div class="confirm-summary" style="margin:0;">
          <div class="confirm-summary-row">
            <span>Ubicació (ETRS89 UTM 31T)</span>
            <strong>${escapeHtml(formatUtm31T(cDraft.utmX, cDraft.utmY))}</strong>
          </div>
          <div class="confirm-summary-row">
            <span>Direcció cap al fum</span>
            <strong>${gridDeg.toFixed(0)}° UTM (${cDraft.magDeg.toFixed(0)}° brúixola)</strong>
          </div>
          <div class="confirm-summary-row">
            <span>Mètode de captura</span>
            <strong>${cDraft.bearingSource === 'camera' ? 'Càmera HUD' : 'Brúixola física'}</strong>
          </div>
        </div>

        ${safeImageSrc(cDraft.photoData) ? `<img class="photo-thumb" src="${escapeAttr(safeImageSrc(cDraft.photoData))}" alt="Captura de la columna de fum" />` : ''}

        <label class="field-lbl">Referència breu (opcional)
          <input id="c-notes" type="text" value="${escapeAttr(cDraft.notes)}" placeholder="Ex. fum gris darrere la carena" />
        </label>

        <div class="citizen-legal-box" role="note">
          <p class="citizen-legal-text">
            <strong>Ús responsable:</strong> Aquest canal és exclusivament per a observacions reals de fum o foc. Enviar avisos falsos de manera intencionada que mobilitzin serveis d'emergència pot comportar responsabilitats penals (art. 561 del Codi Penal) i sancions administratives. Si informes d'una columna real de bona fe que finalment no suposa cap perill (com una crema autoritzada o fum de xemeneia), no hi ha cap conseqüència legal.
          </p>
          <label class="citizen-legal-check">
            <input id="c-legal-check" type="checkbox" ${cDraft.legalConfirmed ? 'checked' : ''} />
            <span>Confirmo que es tracta d'una observació real de fum o foc.</span>
          </label>
        </div>

        <button id="c-btn-send" type="button" class="btn btn-forest btn-xl" ${cDraft.legalConfirmed ? '' : 'disabled'}>
          ${ICON_SEND} Enviar avís
        </button>

        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <button id="c-step3-back" type="button" class="btn btn-secondary btn-sm">← Repetir direcció</button>
          <span class="citizen-footnote">Enviament anònim · Pendent de validació tècnica</span>
        </div>
      </article>`;
  }

  const demoNoticeHtml = state.demoMode
    ? `<div class="demo-inline-banner" role="status">
         <span><strong>MODE DEMO (Vista Ciutadà):</strong> Sense límit de 60 s · Els avisos entren a la safata simulada com a <em>Pendents</em>.</span>
         <button id="citizen-back-coord" type="button" class="btn btn-primary btn-sm">Tornar a Coordinació</button>
       </div>`
    : '';

  container.innerHTML = `
    <div class="citizen-shell">
      ${demoNoticeHtml}
      <div class="emergency-card" role="alert">
        <div class="emergency-card-text">
          <strong>Perill imminent o foc proper a persones?</strong>
          <span>En cas d'emergència real, truca sempre primer al 112.</span>
        </div>
        <a href="tel:112" class="btn btn-emergency">${ICON_PHONE} 112</a>
      </div>

      ${renderStepper(cDraft.step)}
      ${stepBodyHtml}
    </div>
  `;

  bindCitizenStepEvents();
}

function bindCitizenStepEvents() {
  const backCoordBtn = document.getElementById('citizen-back-coord');
  if (backCoordBtn) {
    backCoordBtn.onclick = () => {
      state.role = 'coord';
      notifyState('role_changed');
    };
  }
  if (cDraft.step === 1) {
    const gpsBtn = document.getElementById('c-btn-gps');
    if (gpsBtn) {
      gpsBtn.onclick = async () => {
        clearGpsAdvanceTimer();
        gpsBtn.disabled = true;
        gpsBtn.textContent = 'Obtenint posició GPS...';
        try {
          const fix = await startGpsWatch();
          cDraft.gpsReady = true;
          cDraft.gpsJustCaptured = true;
          cDraft.lat = fix.lat;
          cDraft.lon = fix.lon;
          cDraft.utmX = fix.utmX;
          cDraft.utmY = fix.utmY;
          cDraft.acc = fix.accuracyM;
          renderCitizenView();

          gpsAdvanceTimer = setTimeout(() => {
            gpsAdvanceTimer = null;
            if (cDraft.step === 1) {
              cDraft.gpsJustCaptured = false;
              cDraft.step = 2;
              renderCitizenView();
            }
          }, 1150);
        } catch (err) {
          cDraft.gpsJustCaptured = false;
          renderCitizenView();
          showToast(err.message);
        }
      };
    }

    const nextBtn = document.getElementById('c-step1-next');
    if (nextBtn) {
      nextBtn.onclick = () => {
        clearGpsAdvanceTimer();
        cDraft.gpsJustCaptured = false;
        cDraft.step = 2;
        renderCitizenView();
      };
    }
    return;
  }

  if (cDraft.step === 2) {
    document.getElementById('c-btn-hud').onclick = async () => {
      const res = await compassHud.openCameraHud({
        originLat: cDraft.lat,
        originLon: cDraft.lon,
        originUtmX: cDraft.utmX,
        originUtmY: cDraft.utmY,
        callsign: 'CIUTADA',
        fallbackMagDeg: cDraft.magDeg ?? 0
      });
      if (res) {
        cDraft.magDeg = res.magDeg;
        cDraft.photoData = res.photoData;
        cDraft.bearingCaptured = true;
        cDraft.bearingSource = 'camera';
        cDraft.step = 3;
        renderCitizenView();
      }
    };

    document.getElementById('c-btn-manual-next').onclick = () => {
      const rawVal = document.getElementById('c-manual-deg').value.trim();
      const parsed = Number(rawVal);
      if (rawVal === '' || Number.isNaN(parsed) || parsed < 0 || parsed >= 360) {
        showToast('Introdueix un valor vàlid entre 0 i 359 graus.');
        return;
      }
      cDraft.magDeg = parsed;
      cDraft.photoData = null;
      cDraft.bearingCaptured = true;
      cDraft.bearingSource = 'compass';
      cDraft.step = 3;
      renderCitizenView();
    };

    document.getElementById('c-step2-back').onclick = () => {
      cDraft.gpsJustCaptured = false;
      cDraft.step = 1;
      renderCitizenView();
    };
    return;
  }

  // Pas 3: Revisió, confirmació legal i enviament
  document.getElementById('c-notes').oninput = (e) => {
    cDraft.notes = e.target.value;
  };

  const sendBtn = document.getElementById('c-btn-send');
  const legalChk = document.getElementById('c-legal-check');
  if (legalChk) {
    legalChk.onchange = (e) => {
      cDraft.legalConfirmed = e.target.checked;
      if (sendBtn) sendBtn.disabled = !cDraft.legalConfirmed;
    };
  }

  document.getElementById('c-step3-back').onclick = () => {
    cDraft.step = 2;
    renderCitizenView();
  };

  sendBtn.onclick = async () => {
    if (!cDraft.legalConfirmed) {
      showToast("Marca la casella d'observació real abans d'enviar l'avís.");
      return;
    }

    if (!state.demoMode) {
      const last = Number(localStorage.getItem(LAST_SEND_KEY) || 0);
      const remaining = Math.ceil((RATE_LIMIT_MS - (Date.now() - last)) / 1000);
      if (remaining > 0) {
        showToast(`Control anti-spam: espera ${remaining} s abans d'enviar un altre avís.`);
        return;
      }
    }

    sendBtn.disabled = true;
    sendBtn.textContent = 'Enviant avís...';

    const utm = latLonToUtm31T(cDraft.lat, cDraft.lon);
    const { gridDeg, convergenceDeg } = magneticToGridAzimuth(
      cDraft.magDeg,
      cDraft.lat,
      cDraft.lon,
      state.declinationDeg
    );
    const tag = `CIUTADA-${String(Math.floor(100 + Math.random() * 900))}`;
    const activeInc = state.incidents.find(
      (i) => i.id === state.selectedIncidentId && !isClosedStatus(i.status)
    );
    const targetIncId = !state.demoMode && syncService.mode === 'simulator' && activeInc ? activeInc.id : null;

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

      if (!state.demoMode) localStorage.setItem(LAST_SEND_KEY, String(Date.now()));
      const sentTime = new Date().toLocaleTimeString('ca-ES', { hour: '2-digit', minute: '2-digit' });
      const sentUtm = formatUtm31T(utm.utmX, utm.utmY);
      const sentBearing = `${gridDeg.toFixed(0)}° UTM`;
      const isOffline = !state.online;

      resetCitizenWizard();
      renderCitizenView();

      showSubmissionConfirmation({
        title: isOffline ? 'Avís desat localment' : 'Avís enviat correctament',
        subtitle: isOffline
          ? 'No hi ha cobertura ara mateix. S’enviarà automàticament a Sala de Control en recuperar senyal.'
          : 'Gràcies per la teva col·laboració. La Sala de Control de Prevenció ja ha rebut el rumb per verificar la columna de fum.',
        isOffline,
        details: [
          ['Identificador', tag],
          ['Hora d’enviament', sentTime],
          ['Ubicació', sentUtm],
          ['Direcció enviada', sentBearing]
        ],
        closeHint: 'Ja pots tancar aquesta pantalla o sortir de l’aplicació.',
        primaryLabel: 'Tancar',
        primaryVariant: 'btn-forest',
        showEmergency112: true,
        onPrimary: () => {
          try { window.close(); } catch {}
          renderCitizenView();
        }
      });
    } catch (err) {
      sendBtn.disabled = false;
      renderCitizenView();
      showToast(err.message || "Error en enviar l'avís ciutadà.");
    }
  };
}
