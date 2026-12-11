/**
 * @fileoverview Gestor de brúixola tàctica (Android i iOS amb permís explícit), filtre circular
 * d'azimut, detecció d'interferències magnètiques i visor de càmera HUD amb segell sobre Canvas.
 * @project Guaita31T
 * @module hardware/compass-hud
 * @version 1.0.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { normalizeDeg, magneticToGridAzimuth, formatUtm31T } from '../core/geo-math.js';
import { state } from '../core/state.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const BUFFER_SIZE = 8;

class CompassHudController {
  constructor() {
    this.samples = [];
    this.currentMagDeg = null;
    this.interferenceWarning = false;
    this.listening = false;
    this.listeners = new Set();
    this.stream = null;
    this.onOrientationBound = this.handleOrientation.bind(this);
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    const payload = {
      magDeg: this.currentMagDeg,
      interferenceWarning: this.interferenceWarning
    };
    for (const fn of this.listeners) fn(payload);
  }

  async requestAndStartCompass() {
    if (this.listening) return true;

    if (
      typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function'
    ) {
      const permission = await DeviceOrientationEvent.requestPermission();
      if (permission !== 'granted') {
        throw new Error('Permís de brúixola (DeviceOrientation) denegat.');
      }
    }

    if ('ondeviceorientationabsolute' in window) {
      window.addEventListener('deviceorientationabsolute', this.onOrientationBound, true);
    } else if ('ondeviceorientation' in window) {
      window.addEventListener('deviceorientation', this.onOrientationBound, true);
    } else {
      throw new Error('Aquest navegador no disposa de sensors d’orientació.');
    }

    this.listening = true;
    return true;
  }

  handleOrientation(event) {
    let rawHeading = null;
    if (typeof event.webkitCompassHeading === 'number' && !Number.isNaN(event.webkitCompassHeading)) {
      rawHeading = event.webkitCompassHeading;
    } else if (typeof event.alpha === 'number' && !Number.isNaN(event.alpha)) {
      const screenAngle = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
      rawHeading = normalizeDeg(360 - event.alpha + screenAngle);
    }

    if (rawHeading === null) return;

    this.samples.push(rawHeading);
    if (this.samples.length > BUFFER_SIZE) this.samples.shift();

    let sinSum = 0;
    let cosSum = 0;
    for (const deg of this.samples) {
      sinSum += Math.sin(deg * DEG2RAD);
      cosSum += Math.cos(deg * DEG2RAD);
    }
    const meanRad = Math.atan2(sinSum, cosSum);
    this.currentMagDeg = Number(normalizeDeg(meanRad * RAD2DEG).toFixed(1));

    const R = Math.hypot(sinSum, cosSum) / this.samples.length;
    this.interferenceWarning = this.samples.length >= 5 && R < 0.96;
    this.emit();
  }

  async openCameraHud({ originLat, originLon, originUtmX, originUtmY, callsign = 'UNITAT', fallbackMagDeg = 0 }) {
    const modal = document.getElementById('hud-modal');
    const video = document.getElementById('hud-video');
    const canvas = document.getElementById('hud-canvas');
    const elMag = document.getElementById('hud-mag');
    const elGrid = document.getElementById('hud-grid');
    const elUtm = document.getElementById('hud-utm');
    const elWarn = document.getElementById('hud-mag-warn');
    const btnClose = document.getElementById('hud-close');
    const btnCapture = document.getElementById('hud-capture');

    try {
      await this.requestAndStartCompass();
    } catch {
      // Fallback sense magnetòmetre
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      video.srcObject = this.stream;
    } catch {
      this.stream = null;
    }

    modal.classList.remove('hidden');
    elUtm.textContent = `${callsign} · ${formatUtm31T(originUtmX, originUtmY)}`;

    const updateHudReadout = () => {
      const mag = this.currentMagDeg ?? fallbackMagDeg;
      const { gridDeg } = magneticToGridAzimuth(mag, originLat, originLon, state.declinationDeg);
      elMag.textContent = mag.toFixed(1);
      elGrid.textContent = gridDeg.toFixed(1);
      elWarn.classList.toggle('hidden', !this.interferenceWarning);
    };

    updateHudReadout();
    const unsub = this.subscribe(updateHudReadout);

    return new Promise((resolve) => {
      const cleanup = () => {
        unsub();
        modal.classList.add('hidden');
        if (this.stream) {
          this.stream.getTracks().forEach((t) => t.stop());
          this.stream = null;
        }
        video.srcObject = null;
        btnClose.onclick = null;
        btnCapture.onclick = null;
      };

      btnClose.onclick = () => {
        cleanup();
        resolve(null);
      };

      btnCapture.onclick = () => {
        const mag = this.currentMagDeg ?? fallbackMagDeg;
        const { gridDeg, convergenceDeg } = magneticToGridAzimuth(mag, originLat, originLon, state.declinationDeg);
        let photoData = null;

        if (this.stream && video.videoWidth > 0) {
          const w = Math.min(960, video.videoWidth);
          const h = Math.round((video.videoHeight / video.videoWidth) * w);
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(video, 0, 0, w, h);

          ctx.strokeStyle = '#F59E0B';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(w / 2 - 28, h / 2); ctx.lineTo(w / 2 + 28, h / 2);
          ctx.moveTo(w / 2, h / 2 - 28); ctx.lineTo(w / 2, h / 2 + 28);
          ctx.stroke();

          ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
          ctx.fillRect(0, h - 64, w, 64);
          ctx.fillStyle = '#FFFFFF';
          ctx.font = 'bold 16px monospace';
          const stamp1 = `GUAITA31T · ${callsign} · ${new Date().toLocaleString('ca-ES')}`;
          const stamp2 = `${formatUtm31T(originUtmX, originUtmY)} | RUMB: ${gridDeg.toFixed(1)}° UTM (${mag.toFixed(1)}° MAG)`;
          ctx.fillText(stamp1, 12, h - 38);
          ctx.fillStyle = '#F59E0B';
          ctx.fillText(stamp2, 12, h - 14);
          photoData = canvas.toDataURL('image/jpeg', 0.78);
        }

        cleanup();
        resolve({ magDeg: mag, gridDeg, convergenceDeg, photoData });
      };
    });
  }
}

export const compassHud = new CompassHudController();
