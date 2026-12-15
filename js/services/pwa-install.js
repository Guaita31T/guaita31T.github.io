/**
 * @fileoverview Gestor d'instal·lació PWA (Android, escriptori Chromium i guia iOS Safari)
 * i diàleg institucional "Quant a Guaita31T" amb avís d'autoria, versió i estat del sistema.
 * @project Guaita31T
 * @module services/pwa-install
 * @version 3.3.1
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
 */

import { showToast } from '../app.js';
import { syncService } from './sync-service.js';
import { state } from '../core/state.js';

import { APP_VERSION } from '../config/supabase-config.js';
export { APP_VERSION };

let deferredPrompt = null;
let initialized = false;

export function isRunningStandalone() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function isIosDevice() {
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function isAndroidDevice() {
  return /Android/i.test(navigator.userAgent || '');
}

function refreshInstallButton() {
  const btn = document.getElementById('btn-install-app');
  if (!btn) return;
  if (isRunningStandalone()) {
    btn.classList.add('hidden');
    return;
  }
  btn.classList.remove('hidden');
  btn.textContent = deferredPrompt ? 'Instal·lar App' : 'Instal·lar App';
}

export function openInstallGuideModal() {
  let modal = document.getElementById('pwa-install-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'pwa-install-modal';
    modal.className = 'modal-backdrop';
    document.body.appendChild(modal);
  }

  const ios = isIosDevice();
  const android = isAndroidDevice();

  let stepsHtml = '';
  if (ios) {
    stepsHtml = `
      <ol class="install-steps">
        <li>Prem la icona <strong>Compartir</strong> a la barra inferior de Safari (quadrat amb fletxa cap amunt).</li>
        <li>Desplaça cap avall i selecciona <strong>Afegir a la pantalla d'inici</strong>.</li>
        <li>Confirma prement <strong>Afegir</strong> a la cantonada superior dreta.</li>
      </ol>`;
  } else if (android) {
    stepsHtml = `
      <ol class="install-steps">
        <li>Obre el menú del navegador (icona <strong>⋮</strong> a la cantonada superior dreta).</li>
        <li>Selecciona <strong>Instal·lar aplicació</strong> o <strong>Afegir a la pantalla d'inici</strong>.</li>
        <li>Confirma <strong>Instal·lar</strong>: apareixerà la icona de Guaita31T amb accés directe.</li>
      </ol>`;
  } else {
    stepsHtml = `
      <ol class="install-steps">
        <li>A la barra d'adreces del navegador (Chrome, Edge o Brave), fes clic a la icona d'<strong>Instal·lar Guaita31T</strong> a la dreta de la URL.</li>
        <li>També la trobaràs al menú del navegador: <strong>Guardar i compartir → Instal·lar Guaita31T</strong>.</li>
        <li>S'obrirà en una finestra pròpia d'escriptori amb accés directe per a Sala de Control.</li>
      </ol>`;
  }

  modal.innerHTML = `
    <div class="card modal-card" style="max-width:440px;">
      <div class="card-title">
        <span>Instal·lar Guaita31T (${ios ? 'iOS / iPadOS' : android ? 'Android' : 'Escriptori'})</span>
        <button id="pwa-inst-close" type="button" class="btn btn-secondary btn-sm">✕</button>
      </div>
      <p style="margin:0 0 10px 0;font-size:0.84rem;color:var(--text-muted);line-height:1.45;">
        Instal·la Guaita31T com a aplicació nativa (PWA) sense passar per botigues d'apps: ocupa menys d'1 MB, s'obre a pantalla completa i funciona 100% offline sobre el terreny.
      </p>
      ${
        deferredPrompt
          ? `<button id="pwa-inst-trigger" type="button" class="btn btn-forest btn-lg" style="margin-bottom:10px;">
               Instal·lar ara en 1 clic
             </button>`
          : ''
      }
      <div class="sub-card">
        <div style="font-size:0.78rem;font-weight:800;margin-bottom:6px;color:var(--forest-green);">
          ${deferredPrompt ? 'O manualment des del navegador:' : 'Passos per instal·lar-la en aquest dispositiu:'}
        </div>
        ${stepsHtml}
      </div>
      <button id="pwa-inst-ok" type="button" class="btn btn-secondary" style="width:100%;margin-top:10px;">Entesos</button>
    </div>
  `;

  modal.classList.remove('hidden');
  const close = () => modal.classList.add('hidden');
  document.getElementById('pwa-inst-close').onclick = close;
  document.getElementById('pwa-inst-ok').onclick = close;

  const triggerBtn = document.getElementById('pwa-inst-trigger');
  if (triggerBtn) {
    triggerBtn.onclick = async () => {
      close();
      await pwaInstall.promptInstall();
    };
  }
}

export function openAboutModal() {
  let modal = document.getElementById('about-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'about-modal';
    modal.className = 'modal-backdrop';
    document.body.appendChild(modal);
  }

  const standalone = isRunningStandalone();

  modal.innerHTML = `
    <div class="card modal-card" style="max-width:440px;">
      <div class="card-title">
        <span>Quant a Guaita31T · v${APP_VERSION}</span>
        <button id="about-close" type="button" class="btn btn-secondary btn-sm">✕</button>
      </div>

      <p style="margin:0 0 10px 0;font-size:0.84rem;color:var(--text-muted);line-height:1.45;">
        Sistema web progressiu (PWA) per a la triangulació col·laborativa en temps real de columnes de fum i detecció primerenca d'incendis forestals en coordenades oficials <strong>ETRS89 UTM Fus 31T (EPSG:25831)</strong>.
      </p>

      <div class="confirm-summary" style="margin-bottom:12px;">
        <div class="confirm-summary-row"><span>Versió</span><strong>v${APP_VERSION}</strong></div>
        <div class="confirm-summary-row"><span>Autor i titular</span><strong>Lluís Calsina Pipó</strong></div>
        <div class="confirm-summary-row"><span>Mode backend</span><strong>${syncService.mode === 'supabase' ? 'Supabase Realtime + RLS' : 'Simulador Local'}</strong></div>
        <div class="confirm-summary-row"><span>Format execució</span><strong>${standalone ? 'App instal·lada (PWA)' : 'Navegador web'}</strong></div>
        <div class="confirm-summary-row"><span>Estat xarxa</span><strong>${state.online ? 'En línia' : 'Offline (Cua local)'}</strong></div>
      </div>

      <p style="margin:0 0 12px 0;font-size:0.75rem;color:var(--text-muted);line-height:1.4;">
        © 2026 Lluís Calsina Pipó — Guaita31T. Tots els drets reservats. Programari propietari — Obra original protegida per la LPI (preparada per a inscripció al RPI).
      </p>

      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${!standalone ? '<button id="about-install" type="button" class="btn btn-forest btn-sm" style="flex:1;">Instal·lar App</button>' : ''}
        <button id="about-refresh" type="button" class="btn btn-secondary btn-sm" style="flex:1;">Comprovar actualització</button>
      </div>
    </div>
  `;

  modal.classList.remove('hidden');
  document.getElementById('about-close').onclick = () => modal.classList.add('hidden');

  const instBtn = document.getElementById('about-install');
  if (instBtn) {
    instBtn.onclick = () => {
      modal.classList.add('hidden');
      pwaInstall.promptInstall();
    };
  }

  document.getElementById('about-refresh').onclick = async () => {
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg) await reg.update();
      showToast('Actualització comprovada. Recarregant...');
      setTimeout(() => window.location.reload(), 600);
    } catch {
      window.location.reload();
    }
  };
}

export const pwaInstall = {
  init() {
    if (initialized) return;
    initialized = true;

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      refreshInstallButton();
    });

    window.addEventListener('appinstalled', () => {
      deferredPrompt = null;
      refreshInstallButton();
      showToast('Guaita31T instal·lada correctament al dispositiu.');
    });

    const btn = document.getElementById('btn-install-app');
    if (btn) {
      btn.onclick = () => this.promptInstall();
    }

    refreshInstallButton();
  },

  async promptInstall() {
    if (isRunningStandalone()) {
      showToast('Guaita31T ja està instal·lada i oberta com a aplicació.');
      return;
    }

    if (deferredPrompt) {
      try {
        deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice?.outcome === 'accepted') {
          deferredPrompt = null;
          refreshInstallButton();
          return;
        }
      } catch {
        // Fallback a la guia manual
      }
    }

    openInstallGuideModal();
  }
};
