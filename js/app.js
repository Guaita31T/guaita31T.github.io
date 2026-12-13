/**
 * @fileoverview Orquestrador principal de la PWA Guaita31T: registre Service Worker,
 * accés diferenciat Coordinació vs Vigilant / Agent, Mode Dia/Nit, avís acústic i offline.
 * @project Guaita31T
 * @module app
 * @version 3.0.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { initI18n } from './core/i18n.js';
import { state, subscribeState } from './core/state.js';
import { offlineStorage } from './services/storage-offline.js';
import { syncService } from './services/sync-service.js';
import { authService } from './services/auth-service.js';
import { audioAlert } from './services/audio-alert.js';
import { pwaInstall, openAboutModal } from './services/pwa-install.js';
import { loadDibaDemoScenarios } from './services/simulator.js';
import { openAuthModal } from './ui/auth-modal.js';
import { renderCoordView } from './ui/coord-view.js';
import { renderFieldView } from './ui/field-view.js';
import { renderCitizenView } from './ui/citizen-view.js';
import { parseFocusFromUrl, renderFocusView } from './ui/focus-view.js';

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

function refreshSoundButton() {
  const btn = document.getElementById('sound-toggle');
  if (!btn) return;
  const showForCoord = state.role === 'coord';
  btn.classList.toggle('hidden', !showForCoord);
  btn.textContent = state.soundAlertsEnabled ? 'So ON' : 'Silenci';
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

function refreshAuthButtons() {
  const btnAgent = document.getElementById('btn-login-agent');
  const btnCoord = document.getElementById('btn-login-coord');
  const btnUser = document.getElementById('auth-user-btn');
  if (!btnAgent || !btnCoord || !btnUser) return;

  if (syncService.mode === 'simulator') {
    btnAgent.classList.add('hidden');
    btnCoord.classList.add('hidden');
    btnUser.classList.remove('hidden');
    btnUser.textContent = 'Simulador DIBA';
    btnUser.onclick = () =>
      showToast('Mode Simulador actiu. Omple js/config/supabase-config.js per activar Supabase Live.');
    return;
  }

  if (authService.isAuthenticatedStaff()) {
    btnAgent.classList.add('hidden');
    btnCoord.classList.add('hidden');
    btnUser.classList.remove('hidden');
    btnUser.textContent = `${authService.profile.callsign} · ${authService.getRoleDisplayName()}`;
    btnUser.onclick = () => openAuthModal();
  } else {
    btnUser.classList.add('hidden');
    btnAgent.classList.remove('hidden');
    btnCoord.classList.remove('hidden');
    btnAgent.onclick = () => openAuthModal('agent');
    btnCoord.onclick = () => openAuthModal('coord');
  }
}

function syncRoleNavigation() {
  const allowed = authService.getAllowedViews(syncService.mode);
  const nav = document.getElementById('role-tabs');
  if (nav) {
    nav.classList.toggle('hidden', allowed.length <= 1);
  }

  document.querySelectorAll('.role-tab').forEach((btn) => {
    const r = btn.dataset.role;
    const isAllowed = allowed.includes(r);
    btn.classList.toggle('hidden', !isAllowed);
    btn.classList.toggle('active', isAllowed && state.role === r);
  });

  if (!allowed.includes(state.role)) {
    state.role = authService.getDefaultView(syncService.mode);
  }

  document.querySelectorAll('.view-panel').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${state.role}`);
  });
}

function switchRole(role) {
  const allowed = authService.getAllowedViews(syncService.mode);
  if (!allowed.includes(role)) {
    showToast('No tens permisos per accedir a aquesta vista.');
    if (syncService.mode === 'supabase' && !authService.isAuthenticatedStaff()) {
      openAuthModal(role === 'coord' ? 'coord' : 'agent');
    }
    return;
  }
  state.role = role;
  renderActiveView();
}

function renderActiveView() {
  updateNetworkIndicators();
  refreshAuthButtons();
  syncRoleNavigation();
  refreshSoundButton();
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

  pwaInstall.init();

  const brandBtn = document.getElementById('brand-about-btn');
  if (brandBtn) {
    brandBtn.onclick = () => openAboutModal();
    brandBtn.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openAboutModal();
      }
    };
  }

  document.querySelectorAll('.role-tab').forEach((btn) => {
    btn.onclick = () => switchRole(btn.dataset.role);
  });

  document.getElementById('theme-toggle').onclick = () => {
    applyTheme(state.theme === 'day' ? 'night' : 'day');
  };

  document.getElementById('sound-toggle').onclick = async () => {
    await audioAlert.setEnabled(!state.soundAlertsEnabled);
    refreshSoundButton();
    showToast(state.soundAlertsEnabled ? 'Avís acústic activat.' : 'Avís acústic silenciat.');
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

  subscribeState((_st, reason) => {
    if (reason === 'auth_signed_in' || reason === 'auth_signed_out') {
      state.role = authService.getDefaultView(syncService.mode);
    }
    renderActiveView();
  });

  // Mode Visor directe de Focus ICGC (?focus=lat,lon) sense requerir autenticació
  const focusPayload = parseFocusFromUrl();
  if (focusPayload) {
    const savedTheme = await offlineStorage.getMeta('theme');
    if (savedTheme) applyTheme(savedTheme);
    updateNetworkIndicators();
    document.getElementById('role-tabs')?.classList.add('hidden');
    document.getElementById('btn-login-agent')?.classList.add('hidden');
    document.getElementById('btn-login-coord')?.classList.add('hidden');
    const userBtn = document.getElementById('auth-user-btn');
    if (userBtn) {
      userBtn.classList.remove('hidden');
      userBtn.textContent = 'Obrir App';
      userBtn.onclick = () => {
        window.location.href = `${window.location.origin}${window.location.pathname}`;
      };
    }
    document.querySelectorAll('.view-panel').forEach((sec) => {
      sec.classList.toggle('active', sec.id === 'view-focus');
    });
    renderFocusView(focusPayload);
    return;
  }

  await syncService.bootstrap();
  await audioAlert.loadPreference();
  applyTheme(state.theme);

  if (syncService.mode === 'simulator' && state.incidents.length === 0) {
    await loadDibaDemoScenarios();
  }

  state.role = authService.getDefaultView(syncService.mode);
  renderActiveView();

  const params = new URLSearchParams(window.location.search);
  const acc = params.get('acc');
  if (syncService.mode === 'supabase' && !authService.isAuthenticatedStaff()) {
    if (acc === 'coord') openAuthModal('coord');
    else if (acc === 'agent' || params.get('staff') === '1') openAuthModal('agent');
  }
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  bootstrap();
}
