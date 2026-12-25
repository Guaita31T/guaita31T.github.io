/**
 * @fileoverview Orquestrador principal de la PWA Guaita31T: registre Service Worker,
 * accés diferenciat Coordinació vs Vigilant / Agent, Mode Dia/Nit, avís acústic i offline.
 * @project Guaita31T
 * @module app
 * @version 3.5.0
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
import { openAuthModal, openSetPasswordModal } from './ui/auth-modal.js';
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
  setTimeout(() => {
    el.classList.add('toast-leaving');
    setTimeout(() => el.remove(), 240);
  }, 3600);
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

const RESTRICTED_PHONE_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`;

function ensureRestrictedPanel() {
  let panel = document.getElementById('view-restricted');
  if (!panel) {
    const main = document.getElementById('app-main');
    if (!main) return null;
    panel = document.createElement('section');
    panel.id = 'view-restricted';
    panel.className = 'view-panel';
    panel.setAttribute('aria-label', 'Accés restringit a personal autoritzat');
    main.appendChild(panel);
  }
  return panel;
}

function renderRestrictedView() {
  const container = ensureRestrictedPanel();
  if (!container) return;

  container.innerHTML = `
    <div class="citizen-shell">
      <div class="emergency-card" role="alert">
        <div class="emergency-card-text">
          <strong>Perill imminent o columna de fum?</strong>
          <span>En cas d'emergència real, truca sempre directament al 112.</span>
        </div>
        <a href="tel:112" class="btn btn-emergency">${RESTRICTED_PHONE_ICON} 112</a>
      </div>

      <article class="card" style="text-align:center;padding:24px 20px;">
        <h2 style="margin:0 0 8px 0;font-size:1.15rem;">Accés restringit a personal operatiu</h2>
        <p style="margin:0 0 18px 0;font-size:0.88rem;color:var(--text-muted);line-height:1.5;">
          Aquesta instància de <strong>Guaita31T</strong> està configurada en mode operatiu intern per a equips de prevenció d'incendis forestals (Vigilants / Agents, Torres de guaita, Guardes de Parc, ADF i Sala de Control / Coordinació PVI).
        </p>
        <div style="display:flex;flex-direction:column;gap:10px;max-width:340px;margin:0 auto;">
          <button id="restricted-login-agent" type="button" class="btn btn-forest btn-lg">Accés Vigilant / Agent</button>
          <button id="restricted-login-coord" type="button" class="btn btn-primary btn-lg">Accés Coordinació</button>
        </div>
      </article>
    </div>
  `;

  const btnAgent = document.getElementById('restricted-login-agent');
  if (btnAgent) btnAgent.onclick = () => openAuthModal('agent');
  const btnCoord = document.getElementById('restricted-login-coord');
  if (btnCoord) btnCoord.onclick = () => openAuthModal('coord');
}

function syncRoleNavigation() {
  const allowed = authService.getAllowedViews(syncService.mode);
  if (allowed.includes('restricted')) ensureRestrictedPanel();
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
  if (state.role === 'restricted') renderRestrictedView();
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
    if (authService.isAuthenticatedStaff() && !state.demoMode) {
      syncService.ensureRealtimeHealthy?.();
      await syncService.syncIncomingSightings?.({ force: true });
    }
    updateNetworkIndicators();
    if (synced > 0) showToast(`Cobertura recuperada: ${synced} registres sincronitzats.`);
  });

  window.addEventListener('offline', () => {
    state.online = false;
    updateNetworkIndicators();
    showToast('Sense cobertura: mode 100% local i cua offline activats.');
  });

  subscribeState((_st, reason) => {
    if (reason === 'auth_signed_out') {
      document
        .querySelectorAll('.modal-backdrop, #auth-modal, #dispatch-modal, #hud-modal')
        .forEach((el) => el.classList.add('hidden'));
    }
    if (
      reason === 'auth_signed_in' ||
      reason === 'auth_signed_out' ||
      reason === 'password_setup_required' ||
      (reason === 'app_settings_updated' && !authService.isAuthenticatedStaff())
    ) {
      state.role = authService.getDefaultView(syncService.mode);
    }
    renderActiveView();
    if (reason === 'auth_signed_out' && authService.sessionRevokedNotice) {
      const notice = authService.sessionRevokedNotice;
      authService.sessionRevokedNotice = null;
      showToast(notice);
    }
    if (reason === 'password_setup_required' && authService.needsPasswordSetup()) {
      openSetPasswordModal();
    }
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

  if (authService.authCallbackError) {
    showToast(authService.authCallbackError);
    authService.authCallbackError = null;
  }
  if (authService.needsPasswordSetup()) {
    openSetPasswordModal();
    return;
  }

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
