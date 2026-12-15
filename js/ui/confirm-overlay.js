/**
 * @fileoverview Pantalla de confirmació a pantalla completa després d'enviar un avís o visual,
 * pensada per a màxima llegibilitat a exteriors i sense marge de dubte per a l'usuari.
 * @project Guaita31T
 * @module ui/confirm-overlay
 * @version 3.3.1
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
 */

import { escapeHtml, escapeAttr } from '../utils/sanitize.js';

const ICON_CHECK_CIRCLE = `<svg class="confirm-check-svg" width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="confirm-check-circle" d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline class="confirm-check-tick" points="22 4 12 14.01 9 11.01"/></svg>`;
const ICON_PHONE = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`;

export function showSubmissionConfirmation({
  title = 'Avís enviat correctament',
  subtitle = 'La Sala de Control ja ha rebut la teva visual.',
  isOffline = false,
  details = [],
  questionText = '',
  closeHint = '',
  primaryLabel = 'Tancar',
  primaryVariant = 'btn-forest',
  showEmergency112 = false,
  onPrimary = null
}) {
  let overlay = document.getElementById('confirm-fullscreen-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'confirm-fullscreen-overlay';
    overlay.className = 'confirm-screen';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    document.body.appendChild(overlay);
  }

  const detailsHtml = details.length
    ? `<div class="confirm-summary">
         ${details
           .map(
             ([k, v]) => `
             <div class="confirm-summary-row">
               <span>${escapeHtml(k)}</span>
               <strong>${escapeHtml(v)}</strong>
             </div>`
           )
           .join('')}
       </div>`
    : '';

  overlay.innerHTML = `
    <div class="confirm-screen-inner">
      <div class="confirm-icon ${isOffline ? 'is-offline' : ''}">${ICON_CHECK_CIRCLE}</div>
      <h2 class="confirm-title">${escapeHtml(title)}</h2>
      <p class="confirm-subtitle">${escapeHtml(subtitle)}</p>
      ${detailsHtml}

      ${questionText ? `<div class="confirm-question">${escapeHtml(questionText)}</div>` : ''}
      ${closeHint ? `<p class="confirm-close-hint">${escapeHtml(closeHint)}</p>` : ''}
      <div class="confirm-actions">
        <button id="confirm-primary-btn" type="button" class="btn ${escapeAttr(primaryVariant)} btn-lg">
          ${escapeHtml(primaryLabel)}
        </button>
        ${
          showEmergency112
            ? `<a href="tel:112" class="btn btn-emergency btn-lg">${ICON_PHONE} Si hi ha perill imminent, truca al 112</a>`
            : ''
        }
      </div>
    </div>
  `;

  overlay.classList.remove('hidden');

  const btnPrimary = document.getElementById('confirm-primary-btn');
  if (btnPrimary) {
    btnPrimary.onclick = () => {
      overlay.classList.add('hidden');
      if (typeof onPrimary === 'function') onPrimary();
    };
  }
}
