/**
 * @fileoverview Diàleg d'accés diferenciat entre Coordinació (Sala de Control / PVI) i Vigilant / Agent,
 * amb validació estricta del perfil assignat a cada usuari individual.
 * @project Guaita31T
 * @module ui/auth-modal
 * @version 3.3.1
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
 */

import { authService } from '../services/auth-service.js';
import { FEATURE_FLAGS } from '../config/supabase-config.js';
import { syncService } from '../services/sync-service.js';
import { showToast } from '../app.js';
import { escapeHtml } from '../utils/sanitize.js';

export function openAuthModal(portal = 'agent') {
  let modal = document.getElementById('auth-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'auth-modal';
    modal.style.cssText =
      'position:fixed;inset:0;z-index:2500;background:rgba(15,23,42,0.75);display:grid;place-items:center;padding:16px;';
    document.body.appendChild(modal);
  }

  let activePortal = portal === 'coord' ? 'coord' : 'agent';

  const renderModal = () => {
    const profile = authService.profile;
    const isCoordTab = activePortal === 'coord';

    modal.innerHTML = `
      <div class="card" style="width:100%;max-width:420px;">
        <div class="card-title">
          <span>${profile ? 'Sessió Operativa · Guaita31T' : isCoordTab ? 'Accés Coordinació / Sala de Control' : 'Accés Vigilant / Agent'}</span>
          <button id="auth-close" class="btn btn-secondary btn-sm">✕</button>
        </div>
        ${
          profile
            ? `<div style="background:var(--surface-alt);border:1px solid var(--border);border-radius:8px;padding:10px;margin-bottom:12px;font-size:0.88rem;">
                 <div><strong>Indicatiu:</strong> ${escapeHtml(profile.callsign)}</div>
                 <div><strong>Perfil:</strong> ${escapeHtml(authService.getRoleDisplayName())}</div>
                 <div><strong>Sector:</strong> ${escapeHtml(profile.sector_id)}</div>
                 <div style="font-size:0.76rem;color:var(--text-muted);margin-top:4px;">Usuari: ${escapeHtml(authService.user?.email || '—')}</div>
               </div>
               <button id="auth-logout" class="btn btn-primary btn-lg">Tancar sessió i sortir</button>`
            : `<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:12px;">
                 <button type="button" id="tab-portal-agent" class="btn ${!isCoordTab ? 'btn-forest' : 'btn-secondary'}">Vigilant / Agent</button>
                 <button type="button" id="tab-portal-coord" class="btn ${isCoordTab ? 'btn-primary' : 'btn-secondary'}">Coordinació</button>
               </div>
               <p style="font-size:0.8rem;color:var(--text-muted);margin:0 0 12px 0;">
                 ${
                   isCoordTab
                     ? 'Accés exclusiu per a Tècnics de Sector i Sala de Control (Coordinació PVI) amb rol <strong>coord</strong>.'
                     : 'Accés individual per a cada Vigilant / Agent, Torre de guaita o Guarda de Parc amb el seu compte personal.'
                 }
               </p>
               <form id="auth-form" style="display:flex;flex-direction:column;gap:10px;">
                 <label class="field-lbl">Usuari (correu assignat)
                   <input id="auth-email" type="email" required autocomplete="username" placeholder="${isCoordTab ? 'coord@guaita31t.cat' : 'agent01@guaita31t.cat'}" />
                 </label>
                 <label class="field-lbl">Contrasenya
                   <input id="auth-pass" type="password" required autocomplete="current-password" />
                 </label>
                 <button type="submit" class="btn ${isCoordTab ? 'btn-primary' : 'btn-forest'} btn-lg">
                   ${isCoordTab ? 'Entrar a Coordinació' : 'Entrar com a Vigilant / Agent'}
                 </button>
               </form>`
        }
      </div>
    `;

    document.getElementById('auth-close').onclick = () => modal.classList.add('hidden');

    const tabAgent = document.getElementById('tab-portal-agent');
    const tabCoord = document.getElementById('tab-portal-coord');
    if (tabAgent) tabAgent.onclick = () => { activePortal = 'agent'; renderModal(); };
    if (tabCoord) tabCoord.onclick = () => { activePortal = 'coord'; renderModal(); };

    const logoutBtn = document.getElementById('auth-logout');
    if (logoutBtn) {
      logoutBtn.onclick = async () => {
        syncService.disconnectRealtime?.();
        await authService.signOut();
        modal.classList.add('hidden');
        showToast(FEATURE_FLAGS.citizenPortalEnabled ? 'Sessió tancada. Mode ciutadà actiu.' : 'Sessió tancada.');
      };
    }

    const form = document.getElementById('auth-form');
    if (form) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        try {
          const email = document.getElementById('auth-email').value.trim();
          const pass = document.getElementById('auth-pass').value;
          const p = await authService.signIn(email, pass, activePortal);
          if (syncService.pullRemoteSnapshot) {
            await syncService.pullRemoteSnapshot();
            syncService.subscribeRealtime();
          }
          modal.classList.add('hidden');
          showToast(`Connectat: ${p.callsign} (${authService.getRoleDisplayName()}).`);
        } catch (err) {
          showToast(err.message || "Error d'accés.");
        }
      };
    }
  };

  renderModal();
  modal.classList.remove('hidden');
}
