/**
 * @fileoverview Orquestrador principal de la PWA Guaita31T: registre Service Worker,
 * gestió de rols, Mode Dia/Nit, autenticació Supabase i sincronització automàtica offline.
 * @project Guaita31T
 * @module app
 * @version 2.0.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { initI18n } from './core/i18n.js';
import { state, subscribeState, notifyState } from './core/state.js';
import { offlineStorage } from './services/storage-offline.js';
import { syncService } from './services/sync-service.js';
import { authService } from './services/auth-service.js';
import { loadDibaDemoScenarios } from './services/simulator.js';
import { openAuthModal } from './ui/auth-modal.js';
import { renderCoordView } from './ui/coord-view.js';
import { renderFieldView } from './ui/field-view.js';
import { renderCitizenView } from './ui/citizen-view.js';

export function showToast(message) {
  const host = document.getElementById('toast-container');
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  const btn = document.getElementById('theme-toggle');
  if (btn) btn.textContent = theme === 'day' ? 'Mode Nit' : 'Mode Dia';
  offlineStorage.saveMeta('theme', theme);
}

function updateNetworkIndicators() {
  const net = document.getElementById('net-status');
  const outbox = document.getElementById('outbox-badge');
  if (net) {
    net.textContent = state.online ? 'En línia' : 'Offline (Local)';
    net.className = `pill ${state.online ? 'pill-online' : 'pill-offline'}`;
  }
  if (outbox) {
    outbox.textContent = `${state.offlineQueueCount} cua`;
    outbox.classList.toggle('hidden', state.offlineQueueCount === 0);
  }
}

function refreshAuthButton() {
  const authBtn = document.getElementById('auth-btn');
  if (!authBtn) return;
  if (syncService.mode === 'simulator') {
    authBtn.textContent = 'Simulador DIBA';
    authBtn.onclick = () =>
      showToast('Mode Simulador actiu. Omple js/config/supabase-config.js per activar Supabase Live.');
  } else {
    authBtn.textContent = authService.profile ? authService.profile.callsign : 'Accés Staff';
    authBtn.onclick = () => openAuthModal();
  }
}

function switchRole(role) {
  state.role = role;
  document.querySelectorAll('.role-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.role === role);
  });
  document.querySelectorAll('.view-panel').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${role}`);
  });
  renderActiveView();
}

function renderActiveView() {
  updateNetworkIndicators();
  refreshAuthButton();
  if (state.role === 'coord') renderCoordView();
  if (state.role === 'field') renderFieldView();
  if (state.role === 'citizen') renderCitizenView();
}

async function bootstrap() {
  await initI18n('ca');

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('[SW] Registre omès:', err.message);
    });
  }

  document.querySelectorAll('.role-tab').forEach((btn) => {
    btn.onclick = () => switchRole(btn.dataset.role);
  });

  document.getElementById('theme-toggle').onclick = () => {
    applyTheme(state.theme === 'day' ? 'night' : 'day');
  };

  const declInput = document.getElementById('declination-input');
  declInput.onchange = (e) => {
    const val = Number(e.target.value);
    if (!Number.isNaN(val)) {
      state.declinationDeg = val;
      offlineStorage.saveMeta('declinationDeg', val);
      notifyState('declination_changed');
      showToast(`Declinació magnètica actualitzada a ${val.toFixed(1)}°.`);
    }
  };

  window.addEventListener('online', async () => {
    state.online = true;
    const synced = await syncService.flushOutbox();
    updateNetworkIndicators();
    if (synced > 0) showToast(`Cobertura recuperada: ${synced} registres sincronitzats.`);
  });

  window.addEventListener('offline', () => {
    state.online = false;
    updateNetworkIndicators();
    showToast('Sense cobertura: mode 100% local i cua offline activats.');
  });

  subscribeState(() => renderActiveView());

  await syncService.bootstrap();
  applyTheme(state.theme);
  declInput.value = String(state.declinationDeg);
  refreshAuthButton();

  if (syncService.mode === 'simulator' && state.incidents.length === 0) {
    await loadDibaDemoScenarios();
  }

  switchRole('coord');
}

bootstrap();
