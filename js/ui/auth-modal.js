/**
 * @fileoverview Diàleg d'inici de sessió institucional per a Coordinació, Torres, PVI i Guardes.
 * @project Guaita31T
 * @module ui/auth-modal
 * @version 2.2.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { authService } from '../services/auth-service.js';
import { syncService } from '../services/sync-service.js';
import { showToast } from '../app.js';

export function openAuthModal() {
  let modal = document.getElementById('auth-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'auth-modal';
    modal.style.cssText =
      'position:fixed;inset:0;z-index:2500;background:rgba(15,23,42,0.72);display:grid;place-items:center;padding:16px;';
    document.body.appendChild(modal);
  }

  const profile = authService.profile;
  modal.innerHTML = `
    <div class="card" style="width:100%;max-width:400px;">
      <div class="card-title">
        <span>Accés Professional · Guaita31T</span>
        <button id="auth-close" class="btn btn-secondary btn-sm">✕</button>
      </div>
      ${
        profile
          ? `<p style="font-size:0.88rem;margin:0 0 12px 0;">
               Sessió activa: <strong>${profile.callsign}</strong><br>
               Rol: <strong>${profile.role.toUpperCase()}</strong> · Sector: <strong>${profile.sector_id}</strong>
             </p>
             <button id="auth-logout" class="btn btn-primary btn-lg">Tancar sessió i sortir</button>`
          : `<p style="font-size:0.8rem;color:var(--text-muted);margin:0 0 10px 0;">
               Accés exclusiu per a Coordinació (CeCor), Torres de guaita, Unitats PVI i Guardes de Parc. Els ciutadans no necessiten compte.
             </p>
             <form id="auth-form" style="display:flex;flex-direction:column;gap:10px;">
               <label class="field-lbl">Correu operatiu
                 <input id="auth-email" type="email" required autocomplete="username" placeholder="unitat@guaita31t.cat" />
               </label>
               <label class="field-lbl">Contrasenya
                 <input id="auth-pass" type="password" required autocomplete="current-password" />
               </label>
               <button type="submit" class="btn btn-forest btn-lg">Entrar</button>
             </form>`
      }
    </div>
  `;

  modal.classList.remove('hidden');
  document.getElementById('auth-close').onclick = () => modal.classList.add('hidden');

  const logoutBtn = document.getElementById('auth-logout');
  if (logoutBtn) {
    logoutBtn.onclick = async () => {
      syncService.disconnectRealtime?.();
      await authService.signOut();
      modal.classList.add('hidden');
      showToast('Sessió tancada. Mode ciutadà actiu.');
    };
  }

  const form = document.getElementById('auth-form');
  if (form) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const email = document.getElementById('auth-email').value.trim();
        const pass = document.getElementById('auth-pass').value;
        const p = await authService.signIn(email, pass);
        if (syncService.pullRemoteSnapshot) {
          await syncService.pullRemoteSnapshot();
          syncService.subscribeRealtime();
        }
        modal.classList.add('hidden');
        showToast(`Sessió iniciada: ${p.callsign} (${p.role.toUpperCase()}).`);
      } catch (err) {
        showToast(`Error d'accés: ${err.message}`);
      }
    };
  }
}
