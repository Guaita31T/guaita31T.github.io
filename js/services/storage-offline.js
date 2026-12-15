/**
 * @fileoverview Capa de persistència IndexedDB v3 per a mode 100% offline: cua de sincronització,
 * emmagatzematge d'incidents, visuals, torres dinàmiques, perfils, auditoria local i preferències.
 * @project Guaita31T
 * @module services/storage-offline
 * @version 3.4.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

const DB_NAME = 'guaita31t_db';
const DB_VERSION = 3;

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
      if (!db.objectStoreNames.contains('towers')) {
        db.createObjectStore('towers', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('profiles')) {
        db.createObjectStore('profiles', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('outbox')) {
        db.createObjectStore('outbox', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('audit_log')) {
        const auditStore = db.createObjectStore('audit_log', { keyPath: 'id' });
        auditStore.createIndex('by_incident', 'incident_id', { unique: false });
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
  async saveTower(tower) {
    return runTx('towers', 'readwrite', (s) => s.put(tower));
  },
  async deleteTower(id) {
    return runTx('towers', 'readwrite', (s) => s.delete(id));
  },
  async getAllTowers() {
    return runTx('towers', 'readonly', (s) => s.getAll());
  },
  async replaceAllTowers(towers = []) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('towers', 'readwrite');
      const store = tx.objectStore('towers');
      store.clear();
      for (const t of towers) store.put(t);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
  async saveProfile(profile) {
    return runTx('profiles', 'readwrite', (s) => s.put(profile));
  },
  async deleteProfile(id) {
    return runTx('profiles', 'readwrite', (s) => s.delete(id));
  },
  async getAllProfiles() {
    return runTx('profiles', 'readonly', (s) => s.getAll());
  },
  async saveAuditEntry(entry) {
    return runTx('audit_log', 'readwrite', (s) => s.put(entry));
  },
  async getAuditEntriesByIncident(incidentId) {
    const all = await runTx('audit_log', 'readonly', (s) => s.getAll());
    return all
      .filter((e) => e.incident_id === incidentId)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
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
  async replaceOperationalSnapshot(incidents = [], sightings = []) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['incidents', 'sightings'], 'readwrite');
      const incStore = tx.objectStore('incidents');
      const sightStore = tx.objectStore('sightings');
      incStore.clear();
      sightStore.clear();
      for (const inc of incidents) incStore.put(inc);
      for (const s of sightings) sightStore.put(s);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
  async clearOperationalData() {
    const db = await openDb();
    await Promise.all(
      ['incidents', 'sightings', 'profiles', 'outbox', 'audit_log'].map(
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
