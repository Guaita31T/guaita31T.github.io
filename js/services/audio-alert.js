/**
 * @fileoverview Avís acústic discret per a Sala de Control generat nativament amb Web Audio API
 * (sense fitxers externs, 100% offline, desbloqueig automàtic en el primer gest i control de silenci persistent).
 * @project Guaita31T
 * @module services/audio-alert
 * @version 3.4.2
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { state } from '../core/state.js';
import { offlineStorage } from './storage-offline.js';

let audioCtx = null;
let unlockListenersAttached = false;
let pendingAlertTs = 0;

const UNLOCK_EVENTS = ['pointerdown', 'mousedown', 'touchstart', 'keydown', 'click'];

function getContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  return audioCtx;
}

function scheduleTone(ctx) {
  const now = ctx.currentTime;
  const playNote = (freq, startOffset, duration) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + startOffset);

    gain.gain.setValueAtTime(0.0001, now + startOffset);
    gain.gain.exponentialRampToValueAtTime(0.08, now + startOffset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + startOffset);
    osc.stop(now + startOffset + duration + 0.02);
  };

  playNote(660, 0, 0.12);
  playNote(880, 0.11, 0.16);
}

function playSilentWarmup(ctx) {
  try {
    const buffer = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    src.start(0);
  } catch {
    // Opcional en navegadors que no requereixen warmup
  }
}

function flushPendingToneIfFresh(ctx) {
  if (!pendingAlertTs) return;
  const ageMs = Date.now() - pendingAlertTs;
  pendingAlertTs = 0;
  if (ageMs <= 60000 && state.soundAlertsEnabled && state.role === 'coord') {
    scheduleTone(ctx);
  }
}

function detachUnlockListeners() {
  if (!unlockListenersAttached || typeof window === 'undefined') return;
  unlockListenersAttached = false;
  for (const ev of UNLOCK_EVENTS) {
    window.removeEventListener(ev, handleFirstUserGesture, true);
  }
}

function handleFirstUserGesture() {
  try {
    const ctx = getContext();
    if (!ctx) return;

    if (ctx.state === 'running') {
      detachUnlockListeners();
      flushPendingToneIfFresh(ctx);
      return;
    }

    playSilentWarmup(ctx);
    ctx
      .resume()
      .then(() => {
        if (ctx.state === 'running') {
          detachUnlockListeners();
          flushPendingToneIfFresh(ctx);
        }
      })
      .catch(() => {});
  } catch {
    // Reintentarà en el següent gest si el navegador encara el bloqueja
  }
}

function installAutoUnlock() {
  if (unlockListenersAttached || typeof window === 'undefined') return;
  unlockListenersAttached = true;
  for (const ev of UNLOCK_EVENTS) {
    window.addEventListener(ev, handleFirstUserGesture, { capture: true, passive: true });
  }
}

// Instal·lem el desbloqueig des del primer instant (abans fins i tot de clicar login o qualsevol botó)
installAutoUnlock();

export const audioAlert = {
  async loadPreference() {
    installAutoUnlock();
    const saved = await offlineStorage.getMeta('soundAlertsEnabled');
    if (typeof saved === 'boolean') {
      state.soundAlertsEnabled = saved;
    }
    // Si el navegador ja permet àudio automàtic (PWA instal·lada o permís de so del lloc),
    // activem el context directament sense esperar cap clic
    if (state.soundAlertsEnabled) {
      this.tryDirectUnlock();
    }
  },

  tryDirectUnlock() {
    try {
      const ctx = getContext();
      if (!ctx) return;
      if (ctx.state === 'running') {
        detachUnlockListeners();
        return;
      }
      ctx
        .resume()
        .then(() => {
          if (ctx.state === 'running') {
            detachUnlockListeners();
          }
        })
        .catch(() => {});
    } catch {
      // Si el navegador exigeix gest d'usuari, el primer clic/tecla a qualsevol punt el desbloquejarà
    }
  },

  async setEnabled(enabled) {
    state.soundAlertsEnabled = Boolean(enabled);
    await offlineStorage.saveMeta('soundAlertsEnabled', state.soundAlertsEnabled);
    if (state.soundAlertsEnabled) {
      // Desbloqueja el context d'àudio dins del gest de l'usuari i confirma amb un to suau
      this.playIncomingSightingTone(true);
    } else {
      pendingAlertTs = 0;
    }
  },

  /**
   * Emet un to curt bitonal discret (660 Hz -> 880 Hz) quan arriba una visual nova a Sala de Control.
   */
  playIncomingSightingTone(forceTest = false) {
    if (!forceTest && (!state.soundAlertsEnabled || state.role !== 'coord')) return;
    try {
      const ctx = getContext();
      if (!ctx) return;

      if (ctx.state === 'running') {
        pendingAlertTs = 0;
        detachUnlockListeners();
        scheduleTone(ctx);
        return;
      }

      if (forceTest) {
        pendingAlertTs = 0;
        playSilentWarmup(ctx);
        ctx
          .resume()
          .then(() => {
            if (ctx.state === 'running') {
              detachUnlockListeners();
              scheduleTone(ctx);
            }
          })
          .catch(() => {});
        return;
      }

      // Context suspès per política d'autoplay: provem resume() ara mateix i, si el navegador
      // el manté blocat fins al primer gest, en deixem constància per sonar en tocar la pantalla
      pendingAlertTs = Date.now();
      installAutoUnlock();
      ctx
        .resume()
        .then(() => {
          if (ctx.state === 'running') {
            detachUnlockListeners();
            flushPendingToneIfFresh(ctx);
          }
        })
        .catch(() => {});
    } catch {
      // Ignora silenciosament si el navegador bloqueja l'àudio abans d'interacció
    }
  }
};
