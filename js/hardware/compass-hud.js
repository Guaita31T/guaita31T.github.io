/**
 * @fileoverview Brúixola tàctica 3D sense gimbal lock:
 * - Prioritat 1: AbsoluteOrientationSensor (quaternions de fusió de maquinari).
 * - Prioritat 2: Matriu de rotació Z-X'-Y'' sobre vector òptic de càmera posterior (0, 0, -1).
 * - Filtre de pas baix circular adaptatiu (EMA temporal) per eliminar el tremolor del pols.
 * - Mode "Congelar rumb (1,5 s)" amb mitjana circular i càlcul de dispersió angular.
 * @project Guaita31T
 * @module hardware/compass-hud
 * @version 2.1.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { normalizeDeg, wrapSignedDeg, magneticToGridAzimuth, formatUtm31T } from '../core/geo-math.js';
import { state } from '../core/state.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const LOCK_DURATION_MS = 1500;

/**
 * Filtre de pas baix circular adaptatiu (1r ordre IIR sobre vector unitari).
 * - Moviment lent / quiet apuntant al fum: tau alt (màxima estabilitat).
 * - Gir ràpid del mòbil: tau baix (resposta immediata sense retard).
 */
class AdaptiveCircularLowPass {
  constructor({ tauSlowSec = 0.45, tauFastSec = 0.08, deadbandDeg = 1.5, fastDeg = 14.0 } = {}) {
    this.tauSlow = tauSlowSec;
    this.tauFast = tauFastSec;
    this.deadbandDeg = deadbandDeg;
    this.fastDeg = fastDeg;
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

  update(rawDeg, nowMs = performance.now()) {
    const rad = rawDeg * DEG2RAD;
    const sIn = Math.sin(rad);
    const cIn = Math.cos(rad);

    if (this.sinState === null || this.lastTimeMs === null) {
      this.sinState = sIn;
      this.cosState = cIn;
      this.lastTimeMs = nowMs;
      return { filteredDeg: normalizeDeg(rawDeg), jitterDeg: 0 };
    }

    const dtSec = Math.max(0.005, Math.min(0.5, (nowMs - this.lastTimeMs) / 1000));
    this.lastTimeMs = nowMs;

    const currentDeg = normalizeDeg(Math.atan2(this.sinState, this.cosState) * RAD2DEG);
    const deltaAbs = Math.abs(wrapSignedDeg(rawDeg - currentDeg));

    this.recentDeltas.push(deltaAbs);
    if (this.recentDeltas.length > 15) this.recentDeltas.shift();
    const jitterDeg = this.recentDeltas.reduce((a, b) => a + b, 0) / this.recentDeltas.length;

    const ratio = Math.max(0, Math.min(1, (deltaAbs - this.deadbandDeg) / (this.fastDeg - this.deadbandDeg)));
    const tau = this.tauSlow + (this.tauFast - this.tauSlow) * ratio;
    const alpha = 1 - Math.exp(-dtSec / tau);

    this.sinState += alpha * (sIn - this.sinState);
    this.cosState += alpha * (cIn - this.cosState);

    const norm = Math.hypot(this.sinState, this.cosState) || 1;
    this.sinState /= norm;
    this.cosState /= norm;

    const filteredDeg = normalizeDeg(Math.atan2(this.sinState, this.cosState) * RAD2DEG);
    return { filteredDeg, jitterDeg };
  }
}

/**
 * Calcula mitjana circular i desviació estàndard circular (en graus) d'un conjunt de rumbs.
 */
function circularStatsDeg(samples) {
  if (!samples || samples.length === 0) return { meanDeg: 0, stdDeg: 0 };
  let sSum = 0;
  let cSum = 0;
  for (const d of samples) {
    sSum += Math.sin(d * DEG2RAD);
    cSum += Math.cos(d * DEG2RAD);
  }
  const n = samples.length;
  const meanDeg = normalizeDeg(Math.atan2(sSum, cSum) * RAD2DEG);
  const R = Math.min(1, Math.max(1e-9, Math.hypot(sSum, cSum) / n));
  const stdRad = Math.sqrt(Math.max(0, -2 * Math.log(R)));
  return {
    meanDeg: Number(meanDeg.toFixed(1)),
    stdDeg: Number((stdRad * RAD2DEG).toFixed(1))
  };
}

class CompassHudController {
  constructor() {
    this.filter = new AdaptiveCircularLowPass();
    this.currentMagDeg = null;
    this.lastRawMagDeg = null;
    this.currentPitchDeg = 0;
    this.aimMode = 'flat'; // 'camera' | 'flat'
    this.forceCameraAxis = false;
    this.sensorSource = 'none'; // 'quaternion' | 'euler-matrix' | 'ios-hybrid'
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
      rawMagDeg: this.lastRawMagDeg,
      pitchDeg: this.currentPitchDeg,
      aimMode: this.aimMode,
      sensorSource: this.sensorSource,
      interferenceWarning: this.interferenceWarning
    };
    for (const fn of this.listeners) fn(payload);
  }

  /**
   * Resol l'azimut magnètic a partir dels 3 vectors de base del dispositiu expressats
   * en coordenades Terra ENU (Est, Nord, Amunt), aplicant histèresi entre mode pla i càmera.
   */
  extractHeadingFromBasis({ camE, camN, camU, topE, topN, rightE, rightN }) {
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
      if (horizNorm < 0.12) return null;
      e = camE;
      n = camN;
    } else {
      const screenAngle = ((screen.orientation && screen.orientation.angle) || window.orientation || 0) % 360;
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
      if (Math.hypot(e, n) < 0.12) return null;
    }

    return normalizeDeg(Math.atan2(e, n) * RAD2DEG);
  }

  /**
   * Processa un quaternió unitari [x, y, z, w] de Device -> Earth (ENU).
   */
  handleQuaternionReading() {
    const q = this.orientationSensor?.quaternion;
    if (!q || q.length !== 4) return;
    const [x, y, z, w] = q;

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
    this.pushFilteredHeading(rawDeg);
  }

  /**
   * Processa DeviceOrientationEvent mitjançant la matriu de rotació completa Rz(α)·Rx(β)·Ry(γ).
   */
  handleDeviceOrientation(event) {
    if (this.sensorSource === 'quaternion') return;

    const hasEuler =
      typeof event.alpha === 'number' &&
      typeof event.beta === 'number' &&
      typeof event.gamma === 'number' &&
      !Number.isNaN(event.alpha) &&
      !Number.isNaN(event.beta) &&
      !Number.isNaN(event.gamma);

    if (!hasEuler) {
      if (typeof event.webkitCompassHeading === 'number' && !Number.isNaN(event.webkitCompassHeading)) {
        this.sensorSource = 'ios-hybrid';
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
      this.pushFilteredHeading(matrixHeading);
      return;
    }

    if (typeof event.webkitCompassHeading === 'number' && !Number.isNaN(event.webkitCompassHeading)) {
      this.sensorSource = 'ios-hybrid';
      const iosHeading = normalizeDeg(event.webkitCompassHeading);

      const inSafeCalibZone = Math.abs(event.beta) < 72;
      if (inSafeCalibZone || this.iosYawOffsetSin === null) {
        const offsetRad = wrapSignedDeg(iosHeading - matrixHeading) * DEG2RAD;
        if (this.iosYawOffsetSin === null) {
          this.iosYawOffsetSin = Math.sin(offsetRad);
          this.iosYawOffsetCos = Math.cos(offsetRad);
        } else {
          this.iosYawOffsetSin += 0.08 * (Math.sin(offsetRad) - this.iosYawOffsetSin);
          this.iosYawOffsetCos += 0.08 * (Math.cos(offsetRad) - this.iosYawOffsetCos);
        }
      }

      const yawOffsetDeg = Math.atan2(this.iosYawOffsetSin, this.iosYawOffsetCos) * RAD2DEG;
      this.pushFilteredHeading(normalizeDeg(matrixHeading + yawOffsetDeg));
      return;
    }

    this.sensorSource = 'euler-matrix';
    this.pushFilteredHeading(matrixHeading);
  }

  pushFilteredHeading(rawDeg) {
    this.lastRawMagDeg = rawDeg;
    const { filteredDeg, jitterDeg } = this.filter.update(rawDeg);
    this.currentMagDeg = Number(filteredDeg.toFixed(1));
    this.interferenceWarning = jitterDeg > 12.0;
    this.emit();
  }

  async tryStartQuaternionSensor() {
    if (typeof window.AbsoluteOrientationSensor === 'undefined') return false;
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

    if ('ondeviceorientationabsolute' in window) {
      window.addEventListener('deviceorientationabsolute', this.onOrientationBound, true);
    }
    if ('ondeviceorientation' in window) {
      window.addEventListener('deviceorientation', this.onOrientationBound, true);
    }

    if (
      !this.orientationSensor &&
      !('ondeviceorientationabsolute' in window) &&
      !('ondeviceorientation' in window)
    ) {
      throw new Error('Aquest navegador no disposa de sensors d’orientació.');
    }

    this.listening = true;
    return true;
  }

  getSensorLabel() {
    if (this.sensorSource === 'quaternion') return '3D QUATERNIÓ';
    if (this.sensorSource === 'ios-hybrid') return '3D MATRIU iOS';
    if (this.sensorSource === 'euler-matrix') return '3D MATRIU';
    return 'MANUAL / SIMULAT';
  }

  async openCameraHud({ originLat, originLon, originUtmX, originUtmY, callsign = 'UNITAT', fallbackMagDeg = 0 }) {
    const modal = document.getElementById('hud-modal');
    const video = document.getElementById('hud-video');
    const canvas = document.getElementById('hud-canvas');
    const reticle = document.getElementById('hud-reticle');
    const elMag = document.getElementById('hud-mag');
    const elGrid = document.getElementById('hud-grid');
    const elUtm = document.getElementById('hud-utm');
    const elSensorBadge = document.getElementById('hud-sensor-badge');
    const elLockBadge = document.getElementById('hud-lock-badge');
    const elWarn = document.getElementById('hud-mag-warn');
    const btnClose = document.getElementById('hud-close');
    const btnLock = document.getElementById('hud-lock');
    const btnCapture = document.getElementById('hud-capture');

    this.forceCameraAxis = true;
    this.filter.reset();

    let lockState = 'live'; // 'live' | 'sampling' | 'locked'
    let lockedMagDeg = null;
    let lockedStdDeg = null;
    let lockedPitchDeg = null;
    let burstSamples = [];
    let lockTimer = null;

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

    const updateLockUi = () => {
      if (reticle) {
        reticle.classList.toggle('sampling', lockState === 'sampling');
        reticle.classList.toggle('locked', lockState === 'locked');
      }
      if (elLockBadge) {
        elLockBadge.classList.toggle('hidden', lockState !== 'locked');
        if (lockState === 'locked') {
          elLockBadge.textContent = `🔒 RUMB CONGELAT (±${lockedStdDeg.toFixed(1)}°)`;
        }
      }
      if (btnLock) {
        if (lockState === 'live') {
          btnLock.textContent = '🔒 Congelar 1,5 s';
          btnLock.disabled = false;
        } else if (lockState === 'sampling') {
          btnLock.textContent = '⏳ Estabilitzant...';
          btnLock.disabled = true;
        } else {
          btnLock.textContent = '🔓 Desbloquejar';
          btnLock.disabled = false;
        }
      }
    };

    const updateHudReadout = () => {
      if (lockState === 'sampling' && this.currentMagDeg != null) {
        burstSamples.push(this.lastRawMagDeg ?? this.currentMagDeg);
      }

      const activeMag = lockState === 'locked' && lockedMagDeg != null
        ? lockedMagDeg
        : (this.currentMagDeg ?? fallbackMagDeg);
      const activePitch = lockState === 'locked' && lockedPitchDeg != null
        ? lockedPitchDeg
        : this.currentPitchDeg;

      const { gridDeg } = magneticToGridAzimuth(activeMag, originLat, originLon, state.declinationDeg);
      elMag.textContent = activeMag.toFixed(1);
      elGrid.textContent = gridDeg.toFixed(1);
      const pitchTxt = `${activePitch >= 0 ? '+' : ''}${activePitch.toFixed(0)}°`;
      elUtm.textContent = `${callsign} · ${formatUtm31T(originUtmX, originUtmY)} · Incl: ${pitchTxt}`;
      if (elSensorBadge) elSensorBadge.textContent = `CÀMERA ${this.getSensorLabel()}`;
      elWarn.classList.toggle('hidden', !this.interferenceWarning || lockState === 'locked');
    };

    updateLockUi();
    updateHudReadout();
    const unsub = this.subscribe(updateHudReadout);

    return new Promise((resolve) => {
      const cleanup = () => {
        if (lockTimer) {
          clearTimeout(lockTimer);
          lockTimer = null;
        }
        unsub();
        this.forceCameraAxis = false;
        if (reticle) reticle.classList.remove('sampling', 'locked');
        modal.classList.add('hidden');
        if (this.stream) {
          this.stream.getTracks().forEach((t) => t.stop());
          this.stream = null;
        }
        video.srcObject = null;
        btnClose.onclick = null;
        if (btnLock) btnLock.onclick = null;
        btnCapture.onclick = null;
      };

      if (btnLock) {
        btnLock.onclick = () => {
          if (lockState === 'locked') {
            lockState = 'live';
            lockedMagDeg = null;
            lockedStdDeg = null;
            lockedPitchDeg = null;
            updateLockUi();
            updateHudReadout();
            return;
          }
          if (lockState === 'sampling') return;

          lockState = 'sampling';
          burstSamples = [this.lastRawMagDeg ?? this.currentMagDeg ?? fallbackMagDeg];
          updateLockUi();

          lockTimer = setTimeout(() => {
            const stats = circularStatsDeg(burstSamples);
            lockedMagDeg = stats.meanDeg;
            lockedStdDeg = stats.stdDeg;
            lockedPitchDeg = this.currentPitchDeg;
            lockState = 'locked';
            lockTimer = null;
            updateLockUi();
            updateHudReadout();
          }, LOCK_DURATION_MS);
        };
      }

      btnClose.onclick = () => {
        cleanup();
        resolve(null);
      };

      btnCapture.onclick = () => {
        const mag = lockState === 'locked' && lockedMagDeg != null
          ? lockedMagDeg
          : (this.currentMagDeg ?? fallbackMagDeg);
        const pitch = lockState === 'locked' && lockedPitchDeg != null
          ? lockedPitchDeg
          : this.currentPitchDeg;
        const { gridDeg, convergenceDeg } = magneticToGridAzimuth(mag, originLat, originLon, state.declinationDeg);
        let photoData = null;

        if (this.stream && video.videoWidth > 0) {
          const w = Math.min(960, video.videoWidth);
          const h = Math.round((video.videoHeight / video.videoWidth) * w);
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(video, 0, 0, w, h);

          ctx.strokeStyle = lockState === 'locked' ? '#22C55E' : '#F59E0B';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(w / 2 - 28, h / 2); ctx.lineTo(w / 2 + 28, h / 2);
          ctx.moveTo(w / 2, h / 2 - 28); ctx.lineTo(w / 2, h / 2 + 28);
          ctx.stroke();

          ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
          ctx.fillRect(0, h - 66, w, 66);
          ctx.fillStyle = '#FFFFFF';
          ctx.font = 'bold 15px monospace';
          const lockTag = lockState === 'locked' ? ` · BLOQ ±${lockedStdDeg.toFixed(1)}°` : '';
          const stamp1 = `GUAITA31T · ${callsign} · ${new Date().toLocaleString('ca-ES')} · INCL ${pitch.toFixed(0)}°${lockTag}`;
          const stamp2 = `${formatUtm31T(originUtmX, originUtmY)} | RUMB: ${gridDeg.toFixed(1)}° UTM (${mag.toFixed(1)}° MAG)`;
          ctx.fillText(stamp1, 12, h - 40);
          ctx.fillStyle = lockState === 'locked' ? '#4ADE80' : '#F59E0B';
          ctx.fillText(stamp2, 12, h - 14);
          photoData = canvas.toDataURL('image/jpeg', 0.78);
        }

        const wasLocked = lockState === 'locked';
        const burstStdDeg = lockedStdDeg;
        cleanup();
        resolve({
          magDeg: mag,
          gridDeg,
          convergenceDeg,
          pitchDeg: pitch,
          wasLocked,
          burstStdDeg,
          photoData
        });
      };
    });
  }
}

export const compassHud = new CompassHudController();
