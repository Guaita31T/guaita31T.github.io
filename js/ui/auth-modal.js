/**
 * @fileoverview Diàleg d'accés diferenciat entre Coordinació (Sala de Control / PVI) i Vigilant / Agent,
 * amb validació estricta del perfil assignat a cada usuari individual.
 * @project Guaita31T
 * @module ui/auth-modal
 * @version 3.4.2
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { authService, validatePasswordStrength, formatAuthErrorMessage } from '../services/auth-service.js';
import { isCitizenPortalActive } from '../core/state.js';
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
                 <button type="button" id="auth-forgot-pass" class="btn btn-secondary btn-sm" style="margin-top:2px;">
                   Has oblidat la contrasenya? Envia enllaç al correu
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
        showToast(isCitizenPortalActive() ? 'Sessió tancada. Mode ciutadà actiu.' : 'Sessió tancada.');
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
          showToast(formatAuthErrorMessage(err));
        }
      };

      const forgotBtn = document.getElementById('auth-forgot-pass');
      if (forgotBtn) {
        forgotBtn.onclick = async () => {
          const emailInput = document.getElementById('auth-email');
          const emailVal = emailInput?.value.trim() || '';
          if (!emailVal) {
            showToast('Escriu primer el teu correu electrònic al camp Usuari i torna a clicar.');
            emailInput?.focus();
            return;
          }
          forgotBtn.disabled = true;
          forgotBtn.textContent = 'Enviant enllaç...';
          try {
            await authService.requestPasswordReset(emailVal);
            showToast(`Enllaç de restabliment enviat a ${emailVal}. Revisa la safata d'entrada.`);
          } catch (err) {
            showToast(`No s'ha pogut enviar el correu: ${err.message}`);
          } finally {
            forgotBtn.disabled = false;
            forgotBtn.textContent = 'Has oblidat la contrasenya? Envia enllaç al correu';
          }
        };
      }
    }
  };

  renderModal();
  modal.classList.remove('hidden');
}

/**
 * Modal d'activació de compte / definició de contrasenya personal quan l'usuari
 * obre l'enllaç segur d'un sol ús rebut al seu correu electrònic (Via 1 · Opció A).
 */
export function openSetPasswordModal() {
  if (!authService.needsPasswordSetup()) return;

  let modal = document.getElementById('set-password-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'set-password-modal';
    modal.className = 'modal-backdrop';
    document.body.appendChild(modal);
  }

  const profile = authService.profile;
  const isInvite = authService.pendingPasswordSetupType === 'invite';
  const email = authService.user?.email || '';

  modal.innerHTML = `
    <div class="card modal-card" style="width:100%;max-width:440px;">
      <div class="card-title">
        <span>${isInvite ? 'Activació de Compte · Guaita31T' : 'Nova Contrasenya · Guaita31T'}</span>
      </div>
      <p style="margin:0 0 10px 0;font-size:0.84rem;color:var(--text-muted);line-height:1.45;">
        ${
          isInvite
            ? 'Benvingut/da! Tria la teva contrasenya personal per completar l’alta operativa i accedir directament al teu tauler.'
            : 'Introdueix una nova contrasenya segura per restablir l’accés al teu compte.'
        }
      </p>
      ${
        profile
          ? `<div class="sub-card" style="margin-bottom:12px;font-size:0.82rem;line-height:1.5;">
               <div><strong>Indicatiu oficial:</strong> ${escapeHtml(profile.callsign)}</div>
               <div><strong>Perfil:</strong> ${escapeHtml(authService.getRoleDisplayName())} · <strong>Sector:</strong> ${escapeHtml(profile.sector_id)}</div>
               ${email ? `<div style="color:var(--text-muted);font-size:0.76rem;">Usuari: ${escapeHtml(email)}</div>` : ''}
             </div>`
          : ''
      }
      <form id="set-pass-form" style="display:flex;flex-direction:column;gap:10px;">
        <label class="field-lbl">Nova contrasenya
          <input id="sp-pass-1" type="password" minlength="8" required autocomplete="new-password" placeholder="Ex. Guaita26!" autofocus />
        </label>
        <div id="sp-pwd-rules" class="sub-card" style="padding:8px 10px;font-size:0.76rem;line-height:1.5;border-left:3px solid var(--forest-green);">
          <div style="font-weight:800;margin-bottom:3px;color:var(--text);">Requisits obligatoris de la contrasenya:</div>
          <div id="sp-rule-len" style="color:var(--text-muted);">○ Mínim 8 caràcters</div>
          <div id="sp-rule-upper" style="color:var(--text-muted);">○ Lletres majúscules (A–Z)</div>
          <div id="sp-rule-lower" style="color:var(--text-muted);">○ Lletres minúscules (a–z)</div>
          <div id="sp-rule-digit" style="color:var(--text-muted);">○ Números (0–9)</div>
          <div id="sp-rule-symbol" style="color:var(--text-muted);">○ Signes / símbols (!@#$%…)</div>
        </div>
        <label class="field-lbl">Confirma la contrasenya
          <input id="sp-pass-2" type="password" minlength="8" required autocomplete="new-password" placeholder="Torna a escriure la contrasenya" />
        </label>
        <label class="overlay-chip" style="justify-content:flex-start;">
          <input id="sp-show-pass" type="checkbox" />
          Mostrar contrasenya
        </label>
        <button id="sp-submit" type="submit" class="btn btn-forest btn-lg">
          Desar contrasenya i entrar
        </button>
      </form>
    </div>
  `;

  modal.classList.remove('hidden');

  const p1 = document.getElementById('sp-pass-1');
  const p2 = document.getElementById('sp-pass-2');
  const showChk = document.getElementById('sp-show-pass');
  const ruleEls = {
    minLength: { el: document.getElementById('sp-rule-len'), label: 'Mínim 8 caràcters' },
    upper: { el: document.getElementById('sp-rule-upper'), label: 'Lletres majúscules (A–Z)' },
    lower: { el: document.getElementById('sp-rule-lower'), label: 'Lletres minúscules (a–z)' },
    digit: { el: document.getElementById('sp-rule-digit'), label: 'Números (0–9)' },
    symbol: { el: document.getElementById('sp-rule-symbol'), label: 'Signes / símbols (!@#$%…)' }
  };

  const refreshRulesUi = () => {
    const { checks } = validatePasswordStrength(p1.value);
    for (const [key, item] of Object.entries(ruleEls)) {
      if (!item.el) continue;
      const ok = Boolean(checks[key]);
      item.el.textContent = `${ok ? '✓' : '○'} ${item.label}`;
      item.el.style.color = ok ? 'var(--forest-green)' : 'var(--text-muted)';
      item.el.style.fontWeight = ok ? '700' : '400';
    }
  };
  p1.addEventListener('input', refreshRulesUi);
  refreshRulesUi();

  if (showChk) {
    showChk.onchange = () => {
      const t = showChk.checked ? 'text' : 'password';
      p1.type = t;
      p2.type = t;
    };
  }

  document.getElementById('set-pass-form').onsubmit = async (e) => {
    e.preventDefault();
    const pass1 = p1.value.trim();
    const pass2 = p2.value.trim();
    const strength = validatePasswordStrength(pass1);
    if (!strength.valid) {
      showToast(strength.message);
      p1.focus();
      return;
    }
    if (pass1 !== pass2) {
      showToast('Les dues contrasenyes no coincideixen.');
      p2.focus();
      return;
    }
    const btn = document.getElementById('sp-submit');
    btn.disabled = true;
    btn.textContent = 'Desant contrasenya...';
    try {
      const activeProf = await authService.completePasswordSetup(pass1);
      if (syncService.pullRemoteSnapshot) {
        await syncService.pullRemoteSnapshot();
        syncService.subscribeRealtime();
      }
      modal.classList.add('hidden');
      showToast(`Compte activat! Connectat com a ${activeProf.callsign} (${authService.getRoleDisplayName()}).`);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Desar contrasenya i entrar';
      showToast(formatAuthErrorMessage(err));
    }
  };
}
