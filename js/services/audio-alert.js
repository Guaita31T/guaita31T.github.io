/**
 * @fileoverview Avís acústic discret per a Sala de Control generat nativament amb Web Audio API
 * (sense fitxers externs, 100% offline i amb control de silenci persistent).
 * @project Guaita31T
 * @module services/audio-alert
 * @version 3.3.1
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
 */

import { state } from '../core/state.js';
import { offlineStorage } from './storage-offline.js';

let audioCtx = null;

function getContext() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export const audioAlert = {
  async loadPreference() {
    const saved = await offlineStorage.getMeta('soundAlertsEnabled');
    if (typeof saved === 'boolean') {
      state.soundAlertsEnabled = saved;
    }
  },

  async setEnabled(enabled) {
    state.soundAlertsEnabled = Boolean(enabled);
    await offlineStorage.saveMeta('soundAlertsEnabled', state.soundAlertsEnabled);
    if (state.soundAlertsEnabled) {
      // Desbloqueja el context d'àudio dins del gest de l'usuari i confirma amb un to suau
      this.playIncomingSightingTone(true);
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
    } catch {
      // Ignora silenciosament si el navegador bloqueja l'àudio abans d'interacció
    }
  }
};
