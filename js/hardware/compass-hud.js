/**
 * @fileoverview Brúixola tàctica 3D sense gimbal lock:
 * - Prioritat 1: AbsoluteOrientationSensor (quaternions validats de fusió de maquinari).
 * - Prioritat 2: Matriu de rotació Z-X'-Y'' sobre vector òptic de càmera posterior (0, 0, -1).
 * - Correcció explícita de Nord Geogràfic a iOS (webkitCompassHeading sense doble declinació),
 *   avís de calibratge vertical i detecció d'orientació relativa no calibrada.
 * - Filtre de pas baix circular adaptatiu (EMA temporal) blindat contra NaN i divisió per zero.
 * @project Guaita31T
 * @module hardware/compass-hud
 * @version 3.3.1
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
 */

import {
  normalizeDeg,
  wrapSignedDeg,
  computeMeridianConvergence,
  magneticToGridAzimuth,
  formatUtm31T
} from '../core/geo-math.js';
import { state } from '../core/state.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function getNowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Converteix una lectura de brúixola a Nord de Quadrícula UTM 31T i equivalent magnètic.
 * Quan isTrueNorth = true (ex. webkitCompassHeading a iOS amb ubicació activa), aplica NOMÉS
 * `- convergenceDeg` sense tornar a sumar `declinationDeg`.
 */
export function resolveCompassHeadingToGrid(headingDeg, latDeg, lonDeg, declinationDeg = state.declinationDeg, isTrueNorth = false) {
  if (!Number.isFinite(headingDeg)) {
    return { magDeg: NaN, gridDeg: NaN, convergenceDeg: NaN, declinationDeg };
  }
  if (isTrueNorth) {
    const convergenceDeg = computeMeridianConvergence(latDeg, lonDeg);
    if (!Number.isFinite(convergenceDeg)) {
      return { magDeg: NaN, gridDeg: NaN, convergenceDeg: NaN, declinationDeg };
    }
    const gridDeg = normalizeDeg(headingDeg - convergenceDeg);
    const magDeg = normalizeDeg(headingDeg - declinationDeg);
    return { magDeg, gridDeg, convergenceDeg, declinationDeg };
  }
  const { gridDeg, convergenceDeg } = magneticToGridAzimuth(headingDeg, latDeg, lonDeg, declinationDeg);
  return { magDeg: normalizeDeg(headingDeg), gridDeg, convergenceDeg, declinationDeg };
}

/**
 * Filtre de pas baix circular adaptatiu (1r ordre IIR sobre vector unitari).
 * - Moviment lent / quiet apuntant al fum: tau alt (màxima estabilitat).
 * - Gir ràpid del mòbil: tau baix (resposta immediata sense retard).
 * - Blindat contra lectures no finites (NaN/Infinity) i fastDeg <= deadbandDeg.
 */
export class AdaptiveCircularLowPass {
  constructor({ tauSlowSec = 0.45, tauFastSec = 0.08, deadbandDeg = 1.5, fastDeg = 14.0 } = {}) {
    this.tauSlow = Number.isFinite(tauSlowSec) && tauSlowSec > 0 ? tauSlowSec : 0.45;
    this.tauFast = Number.isFinite(tauFastSec) && tauFastSec > 0 ? tauFastSec : 0.08;
    this.deadbandDeg = Number.isFinite(deadbandDeg) ? Math.max(0, deadbandDeg) : 1.5;
    this.fastDeg = Number.isFinite(fastDeg) ? fastDeg : 14.0;
    this.sinState = null;
    this.cosState = null;
    this.lastTimeMs = null;
    this.recentDeltas = [];
  }

  reset() {
    this.sinState = null;
    this.cosState = null;
    this.lastTimeMs = null;
    this.recentDeltas = [];
  }

  getCurrentJitter() {
    if (!this.recentDeltas.length) return 0;
    return this.recentDeltas.reduce((a, b) => a + b, 0) / this.recentDeltas.length;
  }

  update(rawDeg, nowMs = getNowMs()) {
    if (!Number.isFinite(rawDeg)) {
      if (this.sinState !== null && this.cosState !== null) {
        const currentDeg = normalizeDeg(Math.atan2(this.sinState, this.cosState) * RAD2DEG);
        return { filteredDeg: currentDeg, jitterDeg: this.getCurrentJitter(), ignored: true };
      }
      return { filteredDeg: null, jitterDeg: 0, ignored: true };
    }

    const safeNowMs = Number.isFinite(nowMs) ? nowMs : getNowMs();
    const rad = rawDeg * DEG2RAD;
    const sIn = Math.sin(rad);
    const cIn = Math.cos(rad);

    if (this.sinState === null || this.cosState === null || this.lastTimeMs === null) {
      this.sinState = sIn;
      this.cosState = cIn;
      this.lastTimeMs = safeNowMs;
      return { filteredDeg: normalizeDeg(rawDeg), jitterDeg: 0, ignored: false };
    }

    const dtSec = Math.max(0.005, Math.min(0.5, (safeNowMs - this.lastTimeMs) / 1000));
    this.lastTimeMs = safeNowMs;

    const currentDeg = normalizeDeg(Math.atan2(this.sinState, this.cosState) * RAD2DEG);
    const deltaAbs = Math.abs(wrapSignedDeg(rawDeg - currentDeg));

    this.recentDeltas.push(deltaAbs);
    if (this.recentDeltas.length > 15) this.recentDeltas.shift();
    const jitterDeg = this.getCurrentJitter();

    const span = this.fastDeg - this.deadbandDeg;
    const ratio =
      span <= 0
        ? deltaAbs >= this.deadbandDeg ? 1 : 0
        : Math.max(0, Math.min(1, (deltaAbs - this.deadbandDeg) / span));
    const tau = Math.max(0.001, this.tauSlow + (this.tauFast - this.tauSlow) * ratio);
    const alpha = 1 - Math.exp(-dtSec / tau);

    this.sinState += alpha * (sIn - this.sinState);
    this.cosState += alpha * (cIn - this.cosState);

    const norm = Math.hypot(this.sinState, this.cosState);
    if (!Number.isFinite(norm) || norm < 1e-9) {
      this.sinState = sIn;
      this.cosState = cIn;
    } else {
      this.sinState /= norm;
      this.cosState /= norm;
    }

    const filteredDeg = normalizeDeg(Math.atan2(this.sinState, this.cosState) * RAD2DEG);
    return { filteredDeg, jitterDeg, ignored: false };
  }
}

class CompassHudController {
  constructor() {
    this.filter = new AdaptiveCircularLowPass();
    this.currentMagDeg = null;
    this.currentPitchDeg = 0;
    this.aimMode = 'flat'; // 'camera' | 'flat'
    this.forceCameraAxis = false;
    this.sensorSource = 'none'; // 'quaternion' | 'euler-matrix' | 'ios-hybrid' | 'relative-uncalibrated'
    this.isTrueNorth = false;
    this.locationActive = true;
    this.iosNeedsCalibration = false;
    this.interferenceWarning = false;
    this.listening = false;
    this.listeners = new Set();
    this.stream = null;

    this.iosYawOffsetSin = null;
    this.iosYawOffsetCos = null;

    this.orientationSensor = null;
    this.onOrientationBound = this.handleDeviceOrientation.bind(this);
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    const payload = {
      magDeg: this.currentMagDeg,
      pitchDeg: this.currentPitchDeg,
      aimMode: this.aimMode,
      sensorSource: this.sensorSource,
      isTrueNorth: this.isTrueNorth,
      iosNeedsCalibration: this.iosNeedsCalibration,
      interferenceWarning: this.interferenceWarning
    };
    for (const fn of this.listeners) fn(payload);
  }

  /**
   * Resol l'azimut a partir dels 3 vectors de base del dispositiu expressats
   * en coordenades Terra ENU (Est, Nord, Amunt), aplicant histèresi entre mode pla i càmera.
   */
  extractHeadingFromBasis({ camE, camN, camU, topE, topN, rightE, rightN }) {
    if (!Number.isFinite(camU)) return null;
    const pitchDeg = Math.asin(Math.max(-1, Math.min(1, camU))) * RAD2DEG;
    this.currentPitchDeg = Number(pitchDeg.toFixed(1));

    if (this.forceCameraAxis) {
      this.aimMode = 'camera';
    } else if (this.aimMode === 'flat' && pitchDeg > -55) {
      this.aimMode = 'camera';
    } else if (this.aimMode === 'camera' && pitchDeg < -68) {
      this.aimMode = 'flat';
    }

    let e, n;
    if (this.aimMode === 'camera') {
      const horizNorm = Math.hypot(camE, camN);
      if (!Number.isFinite(horizNorm) || horizNorm < 0.12) return null;
      e = camE;
      n = camN;
    } else {
      const screenAngle =
        ((typeof screen !== 'undefined' && screen.orientation && screen.orientation.angle) ||
          (typeof window !== 'undefined' && window.orientation) ||
          0) % 360;
      if (screenAngle === 90) {
        e = -rightE;
        n = -rightN;
      } else if (screenAngle === 270 || screenAngle === -90) {
        e = rightE;
        n = rightN;
      } else if (screenAngle === 180) {
        e = -topE;
        n = -topN;
      } else {
        e = topE;
        n = topN;
      }
      const flatNorm = Math.hypot(e, n);
      if (!Number.isFinite(flatNorm) || flatNorm < 0.12) return null;
    }

    const heading = normalizeDeg(Math.atan2(e, n) * RAD2DEG);
    return Number.isFinite(heading) ? heading : null;
  }

  /**
   * Processa un quaternió [x, y, z, w] de Device -> Earth (ENU) amb validació estricta i normalització.
   */
  handleQuaternionReading() {
    const q = this.orientationSensor?.quaternion;
    if (!q || q.length !== 4) return;
    const [qx, qy, qz, qw] = q;
    if (!Number.isFinite(qx) || !Number.isFinite(qy) || !Number.isFinite(qz) || !Number.isFinite(qw)) {
      return;
    }
    const qNorm = Math.hypot(qx, qy, qz, qw);
    if (!Number.isFinite(qNorm) || qNorm <= 1e-6) return;

    const x = qx / qNorm;
    const y = qy / qNorm;
    const z = qz / qNorm;
    const w = qw / qNorm;

    const basis = {
      camE: -2 * (x * z + y * w),
      camN: -2 * (y * z - x * w),
      camU: -(1 - 2 * (x * x + y * y)),
      topE: 2 * (x * y - z * w),
      topN: 1 - 2 * (x * x + z * z),
      rightE: 1 - 2 * (y * y + z * z),
      rightN: 2 * (x * y + z * w)
    };

    const rawDeg = this.extractHeadingFromBasis(basis);
    if (rawDeg === null) return;

    this.sensorSource = 'quaternion';
    this.isTrueNorth = false;
    this.iosNeedsCalibration = false;
    this.pushFilteredHeading(rawDeg);
  }

  /**
   * Processa DeviceOrientationEvent mitjançant la matriu de rotació completa Rz(α)·Rx(β)·Ry(γ).
   */
  handleDeviceOrientation(event) {
    if (!event || this.sensorSource === 'quaternion') return;

    const hasValidWebkitHeading =
      typeof event.webkitCompassHeading === 'number' &&
      Number.isFinite(event.webkitCompassHeading) &&
      !(event.webkitCompassAccuracy != null && event.webkitCompassAccuracy < 0);

    const hasEuler =
      typeof event.alpha === 'number' &&
      typeof event.beta === 'number' &&
      typeof event.gamma === 'number' &&
      Number.isFinite(event.alpha) &&
      Number.isFinite(event.beta) &&
      Number.isFinite(event.gamma);

    if (!hasEuler) {
      if (hasValidWebkitHeading) {
        this.sensorSource = 'ios-hybrid';
        this.isTrueNorth = Boolean(this.locationActive);
        this.iosNeedsCalibration = false;
        this.pushFilteredHeading(normalizeDeg(event.webkitCompassHeading));
      }
      return;
    }

    const a = event.alpha * DEG2RAD;
    const b = event.beta * DEG2RAD;
    const g = event.gamma * DEG2RAD;

    const cA = Math.cos(a), sA = Math.sin(a);
    const cB = Math.cos(b), sB = Math.sin(b);
    const cG = Math.cos(g), sG = Math.sin(g);

    const basis = {
      camE: -cA * sG - sA * sB * cG,
      camN: -sA * sG + cA * sB * cG,
      camU: -cB * cG,
      topE: -sA * cB,
      topN: cA * cB,
      rightE: cA * cG - sA * sB * sG,
      rightN: sA * cG + cA * sB * sG
    };

    const matrixHeading = this.extractHeadingFromBasis(basis);
    if (matrixHeading === null) return;

    if (event.absolute === true || event.type === 'deviceorientationabsolute') {
      this.sensorSource = 'euler-matrix';
      this.isTrueNorth = false;
      this.iosNeedsCalibration = false;
      this.pushFilteredHeading(matrixHeading);
      return;
    }

    if (hasValidWebkitHeading) {
      this.sensorSource = 'ios-hybrid';
      this.isTrueNorth = Boolean(this.locationActive);
      const iosHeading = normalizeDeg(event.webkitCompassHeading);

      const inSafeCalibZone = Math.abs(event.beta) < 72;
      if (inSafeCalibZone) {
        const offsetRad = wrapSignedDeg(iosHeading - matrixHeading) * DEG2RAD;
        if (this.iosYawOffsetSin === null || this.iosYawOffsetCos === null) {
          this.iosYawOffsetSin = Math.sin(offsetRad);
          this.iosYawOffsetCos = Math.cos(offsetRad);
        } else {
          this.iosYawOffsetSin += 0.08 * (Math.sin(offsetRad) - this.iosYawOffsetSin);
          this.iosYawOffsetCos += 0.08 * (Math.cos(offsetRad) - this.iosYawOffsetCos);
        }
        this.iosNeedsCalibration = false;
      } else if (this.iosYawOffsetSin === null || this.iosYawOffsetCos === null) {
        // Obert ja en vertical sense offset calibrat: no congelem un offset inestable i avisem a la UI
        this.iosNeedsCalibration = true;
        this.pushFilteredHeading(iosHeading);
        return;
      }

      const yawOffsetDeg = Math.atan2(this.iosYawOffsetSin, this.iosYawOffsetCos) * RAD2DEG;
      this.pushFilteredHeading(normalizeDeg(matrixHeading + yawOffsetDeg));
      return;
    }

    // No sobreescriure una brúixola absoluta activa amb un esdeveniment relatiu secundari
    if (this.sensorSource === 'euler-matrix' || this.sensorSource === 'ios-hybrid') {
      return;
    }

    // Orientació relativa sense referència de Nord real: marquem explícitament l'estat no calibrat
    this.sensorSource = 'relative-uncalibrated';
    this.isTrueNorth = false;
    this.iosNeedsCalibration = false;
    this.pushFilteredHeading(matrixHeading);
  }

  pushFilteredHeading(rawDeg) {
    const { filteredDeg, jitterDeg, ignored } = this.filter.update(rawDeg);
    if (ignored || filteredDeg === null || !Number.isFinite(filteredDeg)) {
      this.emit();
      return;
    }
    this.currentMagDeg = Number(filteredDeg.toFixed(1));
    this.interferenceWarning = jitterDeg > 12.0;
    this.emit();
  }

  async tryStartQuaternionSensor() {
    if (typeof window === 'undefined' || typeof window.AbsoluteOrientationSensor === 'undefined') return false;
    try {
      const sensor = new window.AbsoluteOrientationSensor({
        frequency: 30,
        referenceFrame: 'device'
      });
      sensor.addEventListener('reading', () => this.handleQuaternionReading());
      sensor.addEventListener('error', () => {
        this.orientationSensor = null;
        if (this.sensorSource === 'quaternion') this.sensorSource = 'none';
      });
      sensor.start();
      this.orientationSensor = sensor;
      return true;
    } catch {
      return false;
    }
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

    await this.tryStartQuaternionSensor();

    if (typeof window !== 'undefined' && 'ondeviceorientationabsolute' in window) {
      window.addEventListener('deviceorientationabsolute', this.onOrientationBound, true);
    }
    if (typeof window !== 'undefined' && 'ondeviceorientation' in window) {
      window.addEventListener('deviceorientation', this.onOrientationBound, true);
    }

    if (
      !this.orientationSensor &&
      (typeof window === 'undefined' ||
        (!('ondeviceorientationabsolute' in window) && !('ondeviceorientation' in window)))
    ) {
      throw new Error('Aquest navegador no disposa de sensors d’orientació.');
    }

    this.listening = true;
    return true;
  }

  getSensorLabel() {
    if (this.sensorSource === 'quaternion') return '3D QUATERNIÓ';
    if (this.sensorSource === 'ios-hybrid') {
      return this.isTrueNorth ? '3D MATRIU iOS (NORD VERT.)' : '3D MATRIU iOS';
    }
    if (this.sensorSource === 'euler-matrix') return '3D MATRIU';
    if (this.sensorSource === 'relative-uncalibrated') return 'RELATIU (SENSE NORD)';
    return 'MANUAL / SIMULAT';
  }

  getWarningMessage() {
    if (this.sensorSource === 'relative-uncalibrated') {
      return '⚠️ Orientació relativa sense Nord magnètic: el navegador no proporciona rumb absolut. Usa una brúixola física o un altre navegador.';
    }
    if (this.iosNeedsCalibration) {
      return '⚠️ Calibratge iOS pendent: inclina breument el mòbil cap endavant (< 70°) per fixar el Nord amb precisió.';
    }
    if (this.interferenceWarning) {
      return "⚠️ Interferència magnètica detectada — allunya't del vehicle o calibra en 8";
    }
    return '';
  }

  async openCameraHud({ originLat, originLon, originUtmX, originUtmY, callsign = 'UNITAT', fallbackMagDeg = 0 }) {
    const modal = document.getElementById('hud-modal');
    const video = document.getElementById('hud-video');
    const canvas = document.getElementById('hud-canvas');
    const elMag = document.getElementById('hud-mag');
    const elGrid = document.getElementById('hud-grid');
    const elUtm = document.getElementById('hud-utm');
    const elSensorBadge = document.getElementById('hud-sensor-badge');
    const elWarn = document.getElementById('hud-mag-warn');
    const btnClose = document.getElementById('hud-close');
    const btnCapture = document.getElementById('hud-capture');

    this.forceCameraAxis = true;
    this.locationActive = Number.isFinite(Number(originLat)) && Number.isFinite(Number(originLon));
    this.filter.reset();

    try {
      await this.requestAndStartCompass();
    } catch {}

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

    const computeCurrentAngles = () => {
      const hasLiveSensor = this.currentMagDeg !== null && Number.isFinite(this.currentMagDeg);
      const rawHeading = hasLiveSensor ? this.currentMagDeg : fallbackMagDeg;
      const useTrueNorth = hasLiveSensor && this.isTrueNorth;
      return resolveCompassHeadingToGrid(rawHeading, originLat, originLon, state.declinationDeg, useTrueNorth);
    };

    const updateHudReadout = () => {
      const { magDeg, gridDeg } = computeCurrentAngles();
      elMag.textContent = Number.isFinite(magDeg) ? magDeg.toFixed(1) : '---';
      elGrid.textContent = Number.isFinite(gridDeg) ? gridDeg.toFixed(1) : '---';
      const pitchTxt = `${this.currentPitchDeg >= 0 ? '+' : ''}${this.currentPitchDeg.toFixed(0)}°`;
      elUtm.textContent = `${callsign} · ${formatUtm31T(originUtmX, originUtmY)} · Incl: ${pitchTxt}`;
      if (elSensorBadge) elSensorBadge.textContent = `CÀMERA ${this.getSensorLabel()}`;
      if (elWarn) {
        const warnMsg = this.getWarningMessage();
        if (warnMsg) {
          elWarn.textContent = warnMsg;
          elWarn.classList.remove('hidden');
        } else {
          elWarn.classList.add('hidden');
        }
      }
    };

    updateHudReadout();
    const unsub = this.subscribe(updateHudReadout);

    return new Promise((resolve) => {
      const cleanup = () => {
        unsub();
        this.forceCameraAxis = false;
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
        const pitch = this.currentPitchDeg;
        const { magDeg, gridDeg, convergenceDeg } = computeCurrentAngles();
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

          ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
          ctx.fillRect(0, h - 64, w, 64);
          ctx.fillStyle = '#FFFFFF';
          ctx.font = 'bold 15px monospace';
          const stamp1 = `GUAITA31T · ${callsign} · ${new Date().toLocaleString('ca-ES')} · INCL ${pitch.toFixed(0)}°`;
          const gridTxt = Number.isFinite(gridDeg) ? `${gridDeg.toFixed(1)}° UTM` : '---° UTM';
          const magTxt = Number.isFinite(magDeg) ? `${magDeg.toFixed(1)}° MAG` : '---° MAG';
          const stamp2 = `${formatUtm31T(originUtmX, originUtmY)} | RUMB: ${gridTxt} (${magTxt})`;
          ctx.fillText(stamp1, 12, h - 38);
          ctx.fillStyle = '#F59E0B';
          ctx.fillText(stamp2, 12, h - 14);
          photoData = canvas.toDataURL('image/jpeg', 0.78);
        }

        cleanup();
        resolve({
          magDeg,
          gridDeg,
          convergenceDeg,
          pitchDeg: pitch,
          photoData,
          isTrueNorth: this.isTrueNorth,
          sensorSource: this.sensorSource
        });
      };
    });
  }
}

export const compassHud = new CompassHudController();
