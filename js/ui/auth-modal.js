/**
 * @fileoverview Diàleg d'inici de sessió institucional per a Coordinació, Torres, PVI i Guardes.
 * @project Guaita31T
 * @module ui/auth-modal
 * @version 2.0.0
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
          ? `<p style="font-size:0.88rem;">Sessió activa: <strong>${profile.callsign}</strong> (${profile.role.toUpperCase()} · ${profile.sector_id})</p>
             <button id="auth-logout" class="btn btn-primary btn-lg">Tancar sessió</button>`
          : `<form id="auth-form" style="display:flex;flex-direction:column;gap:10px;">
               <label class="field-lbl">Correu operatiu
                 <input id="auth-email" type="email" required placeholder="unitat@guaita31t.cat" />
               </label>
               <label class="field-lbl">Contrasenya
                 <input id="auth-pass" type="password" required />
               </label>
               <button type="submit" class="btn btn-forest btn-lg">Entrar a la Sala / Camp</button>
             </form>`
      }
    </div>
  `;

  modal.classList.remove('hidden');
  document.getElementById('auth-close').onclick = () => modal.classList.add('hidden');

  const logoutBtn = document.getElementById('auth-logout');
  if (logoutBtn) {
    logoutBtn.onclick = async () => {
      await authService.signOut();
      modal.classList.add('hidden');
      showToast('Sessió tancada.');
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
        showToast(`Connectat com a ${p?.callsign || email}.`);
      } catch (err) {
        showToast(`Error d'accés: ${err.message}`);
      }
    };
  }
}
