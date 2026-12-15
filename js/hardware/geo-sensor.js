/**
 * @fileoverview Gestor de geolocalització GPS amb conversió instantània a ETRS89 UTM 31T
 * i control de qualitat/precisió del senyal.
 * @project Guaita31T
 * @module hardware/geo-sensor
 * @version 3.3.1
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
 */

import { latLonToUtm31T } from '../core/geo-math.js';

let watchId = null;
let lastFix = null;
const subscribers = new Set();

export function getLastGpsFix() {
  return lastFix;
}

export function subscribeGps(fn) {
  subscribers.add(fn);
  if (lastFix) fn(lastFix);
  return () => subscribers.delete(fn);
}

function emitFix(fix) {
  lastFix = fix;
  for (const fn of subscribers) fn(fix);
}

export function startGpsWatch() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('El dispositiu no suporta geolocalització GPS.'));
      return;
    }

    let settled = false;
    const onSuccess = (pos) => {
      const { latitude, longitude, accuracy, altitude } = pos.coords;
      const utm = latLonToUtm31T(latitude, longitude);
      const fix = {
        lat: latitude,
        lon: longitude,
        utmX: utm.utmX,
        utmY: utm.utmY,
        accuracyM: Math.round(accuracy || 15),
        altitudeM: altitude != null ? Math.round(altitude) : null,
        timestamp: pos.timestamp
      };
      emitFix(fix);
      if (!settled) {
        settled = true;
        resolve(fix);
      }
    };

    const onError = (err) => {
      if (!settled) {
        settled = true;
        reject(new Error(err.message || 'Permís GPS denegat o sense senyal.'));
      }
    };

    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = navigator.geolocation.watchPosition(onSuccess, onError, {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 2000
    });
  });
}

export function stopGpsWatch() {
  if (watchId !== null && 'geolocation' in navigator) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
}
