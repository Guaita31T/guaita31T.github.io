/**
 * @fileoverview Capa de persistència IndexedDB per a mode 100% offline: cua de sincronització,
 * emmagatzematge d'incidents, visuals i configuració d'usuari.
 * @project Guaita31T
 * @module services/storage-offline
 * @version 2.4.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

const DB_NAME = 'guaita31t_db';
const DB_VERSION = 1;

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains('incidents')) {
        db.createObjectStore('incidents', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('sightings')) {
        db.createObjectStore('sightings', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('outbox')) {
        db.createObjectStore('outbox', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function runTx(storeName, mode, operation) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = operation(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const offlineStorage = {
  async saveIncident(incident) {
    return runTx('incidents', 'readwrite', (s) => s.put(incident));
  },
  async deleteIncident(id) {
    return runTx('incidents', 'readwrite', (s) => s.delete(id));
  },
  async getAllIncidents() {
    return runTx('incidents', 'readonly', (s) => s.getAll());
  },
  async saveSighting(sighting) {
    return runTx('sightings', 'readwrite', (s) => s.put(sighting));
  },
  async getAllSightings() {
    return runTx('sightings', 'readonly', (s) => s.getAll());
  },
  async enqueueOutbox(action) {
    return runTx('outbox', 'readwrite', (s) => s.put(action));
  },
  async getOutbox() {
    return runTx('outbox', 'readonly', (s) => s.getAll());
  },
  async removeFromOutbox(id) {
    return runTx('outbox', 'readwrite', (s) => s.delete(id));
  },
  async saveMeta(key, value) {
    return runTx('meta', 'readwrite', (s) => s.put({ key, value }));
  },
  async getMeta(key) {
    const row = await runTx('meta', 'readonly', (s) => s.get(key));
    return row ? row.value : null;
  },
  async clearOperationalData() {
    const db = await openDb();
    await Promise.all(
      ['incidents', 'sightings', 'outbox'].map(
        (name) =>
          new Promise((res, rej) => {
            const tx = db.transaction(name, 'readwrite');
            const req = tx.objectStore(name).clear();
            req.onsuccess = () => res();
            req.onerror = () => rej(req.error);
          })
      )
    );
  }
};
