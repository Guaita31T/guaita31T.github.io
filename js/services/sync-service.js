/**
 * @fileoverview Capa de sincronització desacoblada v2.9.0:
 * - SimulatorAdapter: BroadcastChannel + IndexedDB + auditoria local + torres/personal demo.
 * - SupabaseAdapter: PostgreSQL + Supabase Realtime + Storage privat + auditoria forense SQL.
 * - Suporta catàleg dinàmic de torres (`fixed_points`), fusió d'incidents i gestió de personal (`profiles`).
 * @project Guaita31T
 * @module services/sync-service
 * @version 3.5.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import {
  state,
  recomputeAllTriangulations,
  notifyState,
  generateUuid,
  generateNextIncidentCode,
  getUnassignedSightings,
  resolveDateRangeWindow
} from '../core/state.js';
import { TOWERS_CATALOG, normalizeTowerRecord } from '../data/towers-catalog.js';
import { offlineStorage } from './storage-offline.js';
import { SUPABASE_CONFIG, FEATURE_FLAGS, hasSupabaseCredentials } from '../config/supabase-config.js';
import { getSupabaseClient, authService, getOrCreateCitizenDeviceHash, getAppRedirectUrl } from './auth-service.js';
import { audioAlert } from './audio-alert.js';

const CHANNEL_NAME = 'guaita31t_realtime_bus';

const DEMO_PROFILES = [
  { id: 'sim-coord-1', callsign: 'COORD-DIBA', role: 'coord', sector_id: 'METRO_NORD', default_tower_id: null, is_active: true, is_admin: true },
  { id: 'sim-pvi-1', callsign: 'AG-MN-01', role: 'pvi', sector_id: 'METRO_NORD', default_tower_id: null, is_active: true },
  { id: 'sim-pvi-2', callsign: 'AG-MS-02', role: 'pvi', sector_id: 'METRO_SUD', default_tower_id: null, is_active: true },
  { id: 'sim-tower-1', callsign: 'T-OBAC', role: 'tower', sector_id: 'METRO_NORD', default_tower_id: 't-obac', is_active: true },
  { id: 'sim-ranger-1', callsign: 'GP-SANTLL', role: 'park_ranger', sector_id: 'METRO_NORD', default_tower_id: null, is_active: true },
  { id: 'sim-adf-1', callsign: 'ADF-247', role: 'adf', sector_id: 'METRO_NORD', default_tower_id: null, is_active: true }
];

function dataUrlToBlob(dataUrl) {
  const [meta, b64] = dataUrl.split(',');
  const mime = (meta.match(/:(.*?);/) || [])[1] || 'image/jpeg';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function triggerIncomingAlert(isNewSighting) {
  if (!isNewSighting) return;
  state.lastIncomingSightingTs = Date.now();
  audioAlert.playIncomingSightingTone();
}

export const SUPABASE_PAGE_SIZE = 1000;
export const SUPABASE_MAX_PAGES = 50;
export const SUPABASE_IN_CHUNK_SIZE = 100;

/**
 * Divideix una llista gran en blocs de mida controlada per consultes `.in(...)` i Storage batch.
 */
export function chunkArray(items = [], chunkSize = SUPABASE_IN_CHUNK_SIZE) {
  const size = Math.max(1, Math.floor(chunkSize));
  const out = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/**
 * Paginador real per a Supabase PostgREST (que limita les respostes a 1.000 files per defecte).
 * Executa `queryFactory(from, to)` en blocs fins a esgotar resultats o assolir `maxPages`.
 */
export async function fetchAllPages(
  queryFactory,
  { pageSize = SUPABASE_PAGE_SIZE, maxPages = SUPABASE_MAX_PAGES } = {}
) {
  const rows = [];
  let truncated = false;
  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await queryFactory(from, to);
    if (error) throw error;
    const batch = Array.isArray(data) ? data : [];
    rows.push(...batch);
    if (batch.length < pageSize) {
      break;
    }
    if (page === maxPages - 1) {
      truncated = true;
    }
  }
  return { rows, truncated };
}

/* ============================================================================
 * ADAPTADOR 1: SIMULADOR LOCAL (BroadcastChannel + IndexedDB)
 * ========================================================================== */
class SimulatorAdapter {
  constructor() {
    this.mode = 'simulator';
    this.channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;
    if (this.channel) {
      this.channel.onmessage = (ev) => this.handleRemoteEvent(ev.data);
    }
  }

  async logLocalAudit(incidentId, sightingId, action, payloadDiff = {}) {
    await offlineStorage.saveAuditEntry({
      id: generateUuid(),
      incident_id: incidentId || null,
      sighting_id: sightingId || null,
      actor_callsign: 'Sala de Control (Simulador)',
      action,
      payload_diff: payloadDiff,
      created_at: new Date().toISOString()
    });
  }

  async bootstrap() {
    const [incidents, sightings, savedTowers, savedProfiles, outbox, savedTheme, savedDecl] = await Promise.all([
      offlineStorage.getAllIncidents(),
      offlineStorage.getAllSightings(),
      offlineStorage.getAllTowers(),
      offlineStorage.getAllProfiles(),
      offlineStorage.getOutbox(),
      offlineStorage.getMeta('theme'),
      offlineStorage.getMeta('declinationDeg')
    ]);

    state.incidents = incidents.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    state.sightings = sightings.sort((a, b) => new Date(b.captured_at) - new Date(a.captured_at));

    const hasLegacyDemoTowers = savedTowers.some((t) =>
      ['T-FOXTROT', 'T-PUIGCREU', 'T-MONTNEGRE', 'T-AGULLES', 'T-PVICENC', 'T-CASTELLT', 'T-MONTSERRAT'].includes(t.code)
    );
    if (savedTowers.length > 0 && !hasLegacyDemoTowers) {
      state.towers = savedTowers.map(normalizeTowerRecord).sort((a, b) => a.code.localeCompare(b.code));
    } else {
      state.towers = TOWERS_CATALOG.map((t) => ({ ...t }));
      await offlineStorage.replaceAllTowers(state.towers);
    }

    if (savedProfiles.length > 0) {
      state.profiles = savedProfiles;
    } else {
      state.profiles = DEMO_PROFILES.map((p) => ({ ...p }));
      await Promise.all(state.profiles.map((p) => offlineStorage.saveProfile(p)));
    }

    state.offlineQueueCount = outbox.length;
    if (savedTheme) state.theme = savedTheme;
    if (savedDecl != null) state.declinationDeg = Number(savedDecl);
    const savedSettings = await offlineStorage.getMeta('app_settings');
    if (savedSettings && typeof savedSettings === 'object') {
      state.appSettings = { ...state.appSettings, ...savedSettings, source: 'simulator' };
    }
    const simWindow = resolveDateRangeWindow(state.syncRange.preset || 'campaign_year', state.syncRange);
    state.syncRange = { ...state.syncRange, ...simWindow, loading: false, lastSyncedAt: new Date().toISOString(), truncated: false };
    if (!state.selectedIncidentId && state.incidents.length > 0) {
      state.selectedIncidentId = state.incidents[0].id;
    }

    recomputeAllTriangulations();
    notifyState('bootstrap');
  }

  disconnectRealtime() {}

  broadcast(type, payload) {
    if (this.channel && navigator.onLine) {
      this.channel.postMessage({ type, payload, sentAt: Date.now() });
    }
  }

  async handleRemoteEvent(msg) {
    if (!msg || !msg.type) return;
    if (msg.type === 'UPSERT_INCIDENT') await this.applyIncidentLocal(msg.payload, false);
    if (msg.type === 'UPSERT_SIGHTING') {
      const isNew = !state.sightings.some((s) => s.id === msg.payload.id);
      await this.applySightingLocal(msg.payload, false);
      triggerIncomingAlert(isNew);
    }
    if (msg.type === 'DELETE_INCIDENT') await this.deleteIncidentLocal(msg.payload.id, false);
    if (msg.type === 'DISCARD_UNASSIGNED') await this.discardUnassignedLocal(msg.payload.ids || [], false);
    if (msg.type === 'TOWERS_CHANGED') await this.loadTowers();
    if (msg.type === 'RESET_DEMO') await this.bootstrap();
  }

  async loadTowers() {
    const rows = await offlineStorage.getAllTowers();
    state.towers = rows.length
      ? rows.map(normalizeTowerRecord).sort((a, b) => a.code.localeCompare(b.code))
      : TOWERS_CATALOG.map((t) => ({ ...t }));
    notifyState('towers_updated');
    return state.towers;
  }

  async saveTower(rawTower) {
    const tower = normalizeTowerRecord({ ...rawTower, id: rawTower.id || generateUuid() });
    const idx = state.towers.findIndex((t) => t.id === tower.id || t.code === tower.code);
    if (idx >= 0) {
      tower.id = state.towers[idx].id;
      state.towers[idx] = tower;
    } else {
      state.towers.push(tower);
    }
    state.towers.sort((a, b) => a.code.localeCompare(b.code));
    await offlineStorage.saveTower(tower);
    notifyState('towers_updated');
    this.broadcast('TOWERS_CHANGED', { id: tower.id });
    return tower;
  }

  async deleteTower(towerId) {
    state.towers = state.towers.filter((t) => t.id !== towerId);
    await offlineStorage.deleteTower(towerId);
    notifyState('towers_updated');
    this.broadcast('TOWERS_CHANGED', { id: towerId });
  }

  async importTowersBatch(rawList) {
    let count = 0;
    for (const raw of rawList) {
      await this.saveTower(raw);
      count++;
    }
    return count;
  }

  async loadProfiles() {
    const rows = await offlineStorage.getAllProfiles();
    state.profiles = rows.length ? rows : DEMO_PROFILES.map((p) => ({ ...p }));
    return state.profiles;
  }

  async updateProfile(profilePatch) {
    const idx = state.profiles.findIndex((p) => p.id === profilePatch.id);
    if (idx < 0) throw new Error('Perfil no trobat.');
    const updated = { ...state.profiles[idx], ...profilePatch, updated_at: new Date().toISOString() };
    state.profiles[idx] = updated;
    await offlineStorage.saveProfile(updated);
    notifyState('profiles_updated');
    return updated;
  }

  async createStaffUser(payload) {
    const email = String(payload.email || '').trim().toLowerCase();
    const callsign = String(payload.callsign || '').trim().toUpperCase();
    if (!email || !callsign) throw new Error('Cal indicar correu i indicatiu.');
    if (state.profiles.some((p) => p.email && p.email.toLowerCase() === email)) {
      throw new Error(`Ja existeix un compte amb el correu ${email}.`);
    }
    const created = {
      id: generateUuid(),
      email,
      callsign,
      role: payload.role || 'pvi',
      sector_id: payload.sector_id || 'METRO_NORD',
      default_tower_id: payload.default_tower_id || null,
      is_active: payload.is_active !== false,
      created_at: new Date().toISOString()
    };
    state.profiles.push(created);
    state.profiles.sort((a, b) => a.callsign.localeCompare(b.callsign));
    await offlineStorage.saveProfile(created);
    notifyState('profiles_updated');
    return { profile: created, generatedPassword: payload.password ? null : 'Simulador-2026!' };
  }

  async listStaffEmails() {
    const out = {};
    for (const p of state.profiles) {
      if (p.id && p.email) out[p.id] = p.email.toLowerCase();
    }
    return out;
  }

  async bulkImportStaffUsers(rows = [], { sendInvites = true } = {}) {
    let created = 0;
    let updated = 0;
    let invitesSent = 0;
    const errors = [];
    const results = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const rowNum = Number(r.line) || i + 1;
      const email = String(r.email || '').trim().toLowerCase();
      const isActive = r.is_active !== false;
      const idx = state.profiles.findIndex(
        (p) => (p.email && p.email.toLowerCase() === email) || p.callsign === r.callsign
      );
      if (idx >= 0) {
        state.profiles[idx] = {
          ...state.profiles[idx],
          email,
          callsign: r.callsign,
          role: r.role || state.profiles[idx].role,
          sector_id: r.sector_id || state.profiles[idx].sector_id,
          is_active: isActive
        };
        await offlineStorage.saveProfile(state.profiles[idx]);
        updated++;
        results.push({
          row: rowNum,
          email,
          callsign: r.callsign,
          status: isActive ? 'updated' : 'deactivated',
          detail: isActive ? 'Perfil existent actualitzat' : 'Compte existent bloquejat'
        });
      } else {
        const rec = {
          id: generateUuid(),
          email,
          callsign: r.callsign,
          role: r.role || 'pvi',
          sector_id: r.sector_id || 'METRO_NORD',
          default_tower_id: null,
          is_active: isActive
        };
        state.profiles.push(rec);
        await offlineStorage.saveProfile(rec);
        created++;
        const sentInvite = Boolean(sendInvites && !r.password && isActive);
        if (sentInvite) invitesSent++;
        results.push({
          row: rowNum,
          email,
          callsign: r.callsign,
          status: sentInvite ? 'invited' : 'created',
          detail: sentInvite ? 'Alta simulada amb correu de benvinguda' : 'Alta simulada'
        });
      }
    }
    state.profiles.sort((a, b) => a.callsign.localeCompare(b.callsign));
    notifyState('profiles_updated');
    return { ok: true, created, updated, invitesSent, errors, results };
  }

  async bulkDeactivateStaff({ sectorId = 'ALL', roles = ['pvi', 'tower', 'park_ranger', 'adf'] } = {}) {
    const roleSet = new Set(roles.filter((r) => r !== 'coord'));
    let deactivatedCount = 0;
    for (const p of state.profiles) {
      if (!p.is_active || !roleSet.has(p.role)) continue;
      if (sectorId !== 'ALL' && p.sector_id !== sectorId) continue;
      p.is_active = false;
      await offlineStorage.saveProfile(p);
      deactivatedCount++;
    }
    notifyState('profiles_updated');
    return { deactivatedCount };
  }

  async deleteStaffUser(userId) {
    state.profiles = state.profiles.filter((p) => p.id !== userId);
    await offlineStorage.deleteProfile(userId);
    notifyState('profiles_updated');
    return { ok: true, deletedUserId: userId };
  }

  async sendStaffPasswordLink(userId) {
    const prof = state.profiles.find((p) => p.id === userId);
    if (!prof) throw new Error('Usuari no trobat.');
    return { ok: true, mode: 'invite', email: prof.email || `${prof.callsign.toLowerCase()}@diba.cat` };
  }

  async loadAppSettings() {
    const saved = await offlineStorage.getMeta('app_settings');
    if (saved && typeof saved === 'object') {
      state.appSettings = { ...state.appSettings, ...saved, source: 'simulator' };
    }
    return state.appSettings;
  }

  async setCitizenPortalEnabled({ enabled, reason = '' }) {
    const prev = Boolean(state.appSettings?.citizenPortalEnabled);
    const next = Boolean(enabled);
    const nowIso = new Date().toISOString();
    state.appSettings = {
      citizenPortalEnabled: next,
      updatedReason: String(reason || '').trim(),
      updatedByCallsign: 'COORD-DIBA (Simulador)',
      updatedAt: nowIso,
      source: 'simulator'
    };
    await offlineStorage.saveMeta('app_settings', state.appSettings);
    await this.recordAudit(null, null, 'APP_SETTING_CHANGED', {
      setting: 'citizen_portal_enabled',
      from: prev,
      to: next,
      reason: state.appSettings.updatedReason,
      actor_callsign: state.appSettings.updatedByCallsign
    });
    notifyState('app_settings_updated');
    return state.appSettings;
  }

  async getSystemAuditLog(limit = 6) {
    const rows = await offlineStorage.getAuditEntriesByIncident(null);
    return rows.filter((e) => e.action === 'APP_SETTING_CHANGED').slice(0, limit);
  }

  async setSyncRange({ preset = 'campaign_year', customFrom = '', customTo = '' } = {}) {
    const win = resolveDateRangeWindow(preset, { customFrom, customTo });
    state.syncRange = {
      ...state.syncRange,
      ...win,
      loading: false,
      lastSyncedAt: new Date().toISOString(),
      truncated: false
    };
    notifyState('sync_range_changed');
    return state.syncRange;
  }

  async applyIncidentLocal(incident, shouldBroadcast = true) {
    const idx = state.incidents.findIndex((i) => i.id === incident.id);
    const prev = idx >= 0 ? state.incidents[idx] : null;
    if (idx >= 0) {
      state.incidents[idx] = { ...prev, ...incident, updated_at: new Date().toISOString() };
      if (prev.status !== incident.status || prev.assigned_unit !== incident.assigned_unit) {
        await this.logLocalAudit(incident.id, null, 'INCIDENT_UPDATED', {
          status_from: prev.status,
          status_to: incident.status,
          unit_from: prev.assigned_unit,
          unit_to: incident.assigned_unit
        });
      }
    } else {
      state.incidents.unshift(incident);
      await this.logLocalAudit(incident.id, null, 'INCIDENT_CREATED', {
        code: incident.code,
        status: incident.status
      });
    }
    await offlineStorage.saveIncident(state.incidents[idx >= 0 ? idx : 0]);
    recomputeAllTriangulations();
    notifyState('incident_updated');
    if (shouldBroadcast) this.broadcast('UPSERT_INCIDENT', incident);
  }

  async applySightingLocal(sighting, shouldBroadcast = true) {
    const idx = state.sightings.findIndex((s) => s.id === sighting.id);
    const prev = idx >= 0 ? state.sightings[idx] : null;
    if (idx >= 0) {
      state.sightings[idx] = { ...prev, ...sighting };
      if (
        prev.validation_status !== sighting.validation_status ||
        prev.weight_multiplier !== sighting.weight_multiplier ||
        prev.incident_id !== sighting.incident_id ||
        prev.force_include !== sighting.force_include
      ) {
        await this.logLocalAudit(sighting.incident_id || prev.incident_id, sighting.id, 'SIGHTING_MODERATED', {
          callsign: sighting.observer_callsign,
          validation_from: prev.validation_status,
          validation_to: sighting.validation_status,
          weight_to: sighting.weight_multiplier,
          incident_to: sighting.incident_id
        });
      }
    } else {
      state.sightings.unshift(sighting);
      if (sighting.incident_id) {
        await this.logLocalAudit(sighting.incident_id, sighting.id, 'SIGHTING_RECEIVED', {
          callsign: sighting.observer_callsign,
          azimuth_grid_deg: sighting.azimuth_grid_deg
        });
      }
    }
    await offlineStorage.saveSighting(state.sightings[idx >= 0 ? idx : 0]);
    recomputeAllTriangulations();
    notifyState('sighting_updated');
    if (shouldBroadcast) this.broadcast('UPSERT_SIGHTING', sighting);
  }

  async mergeIncidents(sourceId, targetId) {
    if (!sourceId || !targetId || sourceId === targetId) throw new Error('Selecciona dos incidents diferents.');
    const source = state.incidents.find((i) => i.id === sourceId);
    const target = state.incidents.find((i) => i.id === targetId);
    if (!source || !target) throw new Error('Incident no trobat.');

    let movedCount = 0;
    for (const s of state.sightings) {
      if (s.incident_id === sourceId) {
        s.incident_id = targetId;
        await offlineStorage.saveSighting(s);
        movedCount++;
      }
    }

    const mergeNote = `Fusionat amb ${source.code} (${source.title}) el ${new Date().toLocaleString('ca-ES')}.`;
    target.notes = target.notes ? `${target.notes}\n${mergeNote}` : mergeNote;
    await offlineStorage.saveIncident(target);

    state.incidents = state.incidents.filter((i) => i.id !== sourceId);
    await offlineStorage.deleteIncident(sourceId);

    await this.logLocalAudit(targetId, null, 'INCIDENT_MERGED', {
      source_code: source.code,
      moved_sightings: movedCount
    });

    state.selectedIncidentId = targetId;
    recomputeAllTriangulations();
    notifyState('incident_merged');
    this.broadcast('RESET_DEMO', {});
    return { movedCount, targetCode: target.code, sourceCode: source.code };
  }

  async discardSighting(sightingId) {
    const s = state.sightings.find((x) => x.id === sightingId);
    if (!s) return;
    await this.applySightingLocal({ ...s, incident_id: null, validation_status: 'descartada' }, navigator.onLine);
  }

  async discardUnassignedLocal(ids, shouldBroadcast = true) {
    const idSet = new Set(ids);
    for (const s of state.sightings) {
      if (idSet.has(s.id)) {
        s.validation_status = 'descartada';
        s.incident_id = null;
        await offlineStorage.saveSighting(s);
      }
    }
    recomputeAllTriangulations();
    notifyState('unassigned_discarded');
    if (shouldBroadcast) this.broadcast('DISCARD_UNASSIGNED', { ids });
  }

  async discardAllUnassignedSightings() {
    const ids = getUnassignedSightings().map((s) => s.id);
    if (!ids.length) return 0;
    await this.discardUnassignedLocal(ids, navigator.onLine);
    return ids.length;
  }

  async deleteIncidentLocal(incidentId, shouldBroadcast = true) {
    state.incidents = state.incidents.filter((i) => i.id !== incidentId);
    for (const s of state.sightings) {
      if (s.incident_id === incidentId) {
        s.incident_id = null;
        s.validation_status = 'descartada';
        await offlineStorage.saveSighting(s);
      }
    }
    if (state.selectedIncidentId === incidentId) {
      state.selectedIncidentId = state.incidents[0]?.id || null;
    }
    await offlineStorage.deleteIncident(incidentId);
    recomputeAllTriangulations();
    notifyState('incident_deleted');
    if (shouldBroadcast) this.broadcast('DELETE_INCIDENT', { id: incidentId });
  }

  async deleteIncident(incidentId) {
    await this.deleteIncidentLocal(incidentId, navigator.onLine);
  }

  async getIncidentAuditLog(incidentId) {
    if (!incidentId) return [];
    return offlineStorage.getAuditEntriesByIncident(incidentId);
  }

  async pushIncident(incident) {
    const record = {
      id: incident.id || generateUuid(),
      code: incident.code || generateNextIncidentCode(state.incidents, 'G31T'),
      title: incident.title || 'Nova columna de fum',
      sectorId: incident.sectorId || 'METRO_NORD',
      comarca: incident.comarca || 'Vallès Occidental',
      status: incident.status || 'detectat',
      assigned_unit: incident.assigned_unit || '',
      notes: incident.notes || '',
      created_at: incident.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    if (!navigator.onLine) {
      await offlineStorage.enqueueOutbox({ id: generateUuid(), type: 'UPSERT_INCIDENT', payload: record });
      state.offlineQueueCount = (await offlineStorage.getOutbox()).length;
    }
    await this.applyIncidentLocal(record, navigator.onLine);
    return record;
  }

  async pushSighting(sighting) {
    const isCitizen = sighting.observer_role === 'citizen';
    const record = {
      id: sighting.id || generateUuid(),
      incident_id: sighting.incident_id || null,
      observer_callsign: sighting.observer_callsign || (isCitizen ? 'CIUTADA' : 'AGENT'),
      observer_role: sighting.observer_role || 'pvi',
      origin_utm_x: sighting.origin_utm_x,
      origin_utm_y: sighting.origin_utm_y,
      origin_lat: sighting.origin_lat,
      origin_lon: sighting.origin_lon,
      gps_accuracy_m: sighting.gps_accuracy_m ?? 10,
      azimuth_magnetic_deg: sighting.azimuth_magnetic_deg,
      declination_deg: sighting.declination_deg,
      convergence_deg: sighting.convergence_deg,
      azimuth_grid_deg: sighting.azimuth_grid_deg,
      angular_sigma_deg: sighting.angular_sigma_deg,
      validation_status: sighting.validation_status || (isCitizen ? 'pendent' : 'validada'),
      weight_multiplier: sighting.weight_multiplier ?? 1.0,
      force_include: Boolean(sighting.force_include),
      smoke_cant: sighting.smoke_cant || {},
      photo_data: sighting.photo_data || null,
      captured_at: sighting.captured_at || new Date().toISOString(),
      synced_at: navigator.onLine ? new Date().toISOString() : null
    };
    if (!navigator.onLine) {
      await offlineStorage.enqueueOutbox({ id: generateUuid(), type: 'UPSERT_SIGHTING', payload: record });
      state.offlineQueueCount = (await offlineStorage.getOutbox()).length;
    }
    await this.applySightingLocal(record, navigator.onLine);
    return record;
  }

  async flushOutbox() {
    if (!navigator.onLine) return 0;
    const items = await offlineStorage.getOutbox();
    let synced = 0;
    for (const item of items) {
      if (item.type === 'UPSERT_SIGHTING') {
        await this.applySightingLocal({ ...item.payload, synced_at: new Date().toISOString() }, true);
      } else if (item.type === 'UPSERT_INCIDENT') {
        await this.applyIncidentLocal(item.payload, true);
      }
      await offlineStorage.removeFromOutbox(item.id);
      synced++;
    }
    state.offlineQueueCount = 0;
    notifyState('outbox_flushed');
    return synced;
  }
}

/* ============================================================================
 * ADAPTADOR 2: SUPABASE REALTIME + RLS + STORAGE PRIVAT + AUDITORIA SQL
 * ========================================================================== */
class SupabaseAdapter {
  constructor() {
    this.mode = 'supabase';
    this.realtimeChannel = null;
    this.profileCallsignCache = new Map();
    this.signedPhotoCache = new Map(); // path -> { url, expiresAt }
    this.sessionGuardTimer = null;
    this._lastSessionCheckMs = 0;
    this._checkingSession = false;
    this._boundVisGuard = null;
    this._boundFocusGuard = null;
    this.realtimeStatus = 'IDLE';
    this._rtReconnectTimer = null;
    this._syncingIncoming = false;
    this._lastIncomingSyncMs = 0;
  }

  dbToUiIncident(row) {
    return { ...row, sectorId: row.sector_id };
  }

  uiToDbIncident(inc) {
    return {
      id: inc.id,
      code: inc.code,
      title: inc.title,
      sector_id: inc.sectorId || inc.sector_id || 'METRO_NORD',
      comarca: inc.comarca || 'Vallès Occidental',
      status: inc.status || 'detectat',
      assigned_unit: inc.assigned_unit || '',
      calc_utm_x: inc.calc_utm_x ?? null,
      calc_utm_y: inc.calc_utm_y ?? null,
      calc_lat: inc.calc_lat ?? null,
      calc_lon: inc.calc_lon ?? null,
      uncertainty_radius_m: inc.uncertainty_radius_m ?? null,
      error_ellipse: inc.error_ellipse ?? null,
      max_cut_angle_deg: inc.max_cut_angle_deg ?? null,
      gdop_warning: Boolean(inc.gdop_warning),
      notes: inc.notes || ''
    };
  }

  uiToDbTower(tower, includeActive = true) {
    const row = {
      code: tower.code,
      name: tower.name,
      sector_id: tower.sectorId || tower.sector_id || 'METRO_NORD',
      sector_name: tower.sectorName || tower.sector_name || 'Metropolità Nord',
      comarca: tower.comarca || 'Vallès Occidental',
      lat: tower.lat,
      lon: tower.lon,
      utm_x: tower.utm_x,
      utm_y: tower.utm_y,
      elevation_m: Math.round(tower.elevation_m || 0)
    };
    if (tower.id && /^[0-9a-f-]{36}$/i.test(tower.id)) row.id = tower.id;
    if (includeActive) row.is_active = tower.is_active !== false;
    return row;
  }

  async resolveSignedPhoto(photoPath) {
    if (!photoPath) return null;
    if (photoPath.startsWith('data:') || photoPath.startsWith('http')) return photoPath;
    const cached = this.signedPhotoCache.get(photoPath);
    if (cached && cached.expiresAt > Date.now() + 60000) {
      return cached.url;
    }
    const sb = getSupabaseClient();
    let url = null;
    try {
      const { data } = await sb.storage
        .from(SUPABASE_CONFIG.photoBucket)
        .createSignedUrl(photoPath, SUPABASE_CONFIG.signedUrlTtlSeconds);
      url = data?.signedUrl || null;
    } catch (err) {
      console.warn('[Storage] Error signant foto:', err?.message || err);
      return null;
    }
    if (url) {
      this.signedPhotoCache.set(photoPath, {
        url,
        expiresAt: Date.now() + SUPABASE_CONFIG.signedUrlTtlSeconds * 1000
      });
    }
    return url;
  }

  async hydrateSightingsBatch(rows = []) {
    if (!rows.length) return [];
    const sb = getSupabaseClient();
    const now = Date.now();
    const ttlMs = SUPABASE_CONFIG.signedUrlTtlSeconds * 1000;
    const uncachedPaths = new Set();

    for (const r of rows) {
      const p = r.photo_path;
      if (!p || p.startsWith('data:') || p.startsWith('http')) continue;
      const cached = this.signedPhotoCache.get(p);
      if (!cached || cached.expiresAt <= now + 60000) {
        uncachedPaths.add(p);
      }
    }

    if (sb && uncachedPaths.size > 0 && typeof sb.storage.from(SUPABASE_CONFIG.photoBucket).createSignedUrls === 'function') {
      const chunks = chunkArray(Array.from(uncachedPaths), 100);
      await Promise.all(
        chunks.map(async (pathsChunk) => {
          try {
            const { data } = await sb.storage
              .from(SUPABASE_CONFIG.photoBucket)
              .createSignedUrls(pathsChunk, SUPABASE_CONFIG.signedUrlTtlSeconds);
            for (const item of data || []) {
              if (item?.path && item?.signedUrl) {
                this.signedPhotoCache.set(item.path, {
                  url: item.signedUrl,
                  expiresAt: now + ttlMs
                });
              }
            }
          } catch (err) {
            console.warn('[Storage] Batch signed URL fallback:', err?.message || err);
          }
        })
      );
    }

    return rows.map((row) => {
      const p = row.photo_path;
      if (!p) return { ...row, photo_data: null };
      if (p.startsWith('data:') || p.startsWith('http')) return { ...row, photo_data: p };
      const cached = this.signedPhotoCache.get(p);
      return { ...row, photo_data: cached?.url || null };
    });
  }

  async uploadPhotoIfNeeded(sighting) {
    if (!sighting.photo_data || !sighting.photo_data.startsWith('data:image/')) {
      return sighting.photo_path || null;
    }
    const sb = getSupabaseClient();
    const folder = sighting.observer_role === 'citizen' ? 'citizen' : 'staff';
    const path = `${folder}/${sighting.id}.jpg`;
    const blob = dataUrlToBlob(sighting.photo_data);
    const { error } = await sb.storage
      .from(SUPABASE_CONFIG.photoBucket)
      .upload(path, blob, { contentType: 'image/jpeg', upsert: true });
    if (error) {
      console.warn('[Storage] No s’ha pogut pujar la foto:', error.message);
      return null;
    }
    return path;
  }

  async hydrateSighting(row) {
    const signedUrl = await this.resolveSignedPhoto(row.photo_path);
    return { ...row, photo_data: signedUrl };
  }

  async loadTowers() {
    const sb = getSupabaseClient();
    if (navigator.onLine && sb) {
      try {
        const { data, error } = await sb.from('fixed_points').select('*').order('code', { ascending: true });
        if (!error && Array.isArray(data) && data.length > 0) {
          state.towers = data.map(normalizeTowerRecord);
          await offlineStorage.replaceAllTowers(state.towers);
          notifyState('towers_updated');
          return state.towers;
        }
      } catch (err) {
        console.warn('[Towers] Error de xarxa, carregant catàleg local:', err?.message || err);
      }
    }
    const local = await offlineStorage.getAllTowers();
    if (local.length > 0) {
      state.towers = local.map(normalizeTowerRecord).sort((a, b) => a.code.localeCompare(b.code));
    } else {
      state.towers = TOWERS_CATALOG.map((t) => ({ ...t }));
    }
    notifyState('towers_updated');
    return state.towers;
  }

  async saveTower(rawTower) {
    const sb = getSupabaseClient();
    const tower = normalizeTowerRecord(rawTower);

    if (navigator.onLine && sb && authService.isCoordinator()) {
      let res = await sb
        .from('fixed_points')
        .upsert(this.uiToDbTower(tower, true), { onConflict: 'code' })
        .select('*')
        .single();

      // Compatibilitat automàtica si encara no s'ha executat 03_migracio_v290.sql (columna is_active)
      if (res.error && /is_active/i.test(res.error.message || '')) {
        res = await sb
          .from('fixed_points')
          .upsert(this.uiToDbTower(tower, false), { onConflict: 'code' })
          .select('*')
          .single();
      }
      if (res.error) throw res.error;

      const saved = normalizeTowerRecord({ ...res.data, is_active: tower.is_active });
      const idx = state.towers.findIndex((t) => t.id === saved.id || t.code === saved.code);
      if (idx >= 0) state.towers[idx] = saved;
      else state.towers.push(saved);
      state.towers.sort((a, b) => a.code.localeCompare(b.code));
      await offlineStorage.saveTower(saved);
      notifyState('towers_updated');
      return saved;
    }

    tower.id = tower.id || generateUuid();
    const idx = state.towers.findIndex((t) => t.id === tower.id || t.code === tower.code);
    if (idx >= 0) state.towers[idx] = tower;
    else state.towers.push(tower);
    state.towers.sort((a, b) => a.code.localeCompare(b.code));
    await offlineStorage.saveTower(tower);
    notifyState('towers_updated');
    return tower;
  }

  async deleteTower(towerId) {
    const sb = getSupabaseClient();
    if (navigator.onLine && sb && authService.isCoordinator() && /^[0-9a-f-]{36}$/i.test(towerId)) {
      const { error } = await sb.from('fixed_points').delete().eq('id', towerId);
      if (error) throw error;
    }
    state.towers = state.towers.filter((t) => t.id !== towerId);
    await offlineStorage.deleteTower(towerId);
    notifyState('towers_updated');
  }

  async importTowersBatch(rawList) {
    let count = 0;
    for (const raw of rawList) {
      await this.saveTower(raw);
      count++;
    }
    return count;
  }

  async loadProfiles() {
    const sb = getSupabaseClient();
    if (!sb || !navigator.onLine || !authService.isCoordinator()) {
      return state.profiles;
    }
    let { data, error } = await sb
      .from('profiles')
      .select('id, callsign, role, sector_id, default_tower_id, is_active, is_admin, updated_at')
      .order('role', { ascending: true })
      .order('callsign', { ascending: true });
    if (error && /is_admin/i.test(error.message || '')) {
      const fb = await sb
        .from('profiles')
        .select('id, callsign, role, sector_id, default_tower_id, is_active, updated_at')
        .order('role', { ascending: true })
        .order('callsign', { ascending: true });
      data = (fb.data || []).map((r) => ({ ...r, is_admin: false }));
      error = fb.error;
    }
    if (error) throw error;
    state.profiles = (data || []).map((r) => ({ ...r, is_admin: Boolean(r.is_admin) }));
    for (const p of state.profiles) {
      this.profileCallsignCache.set(p.id, p.callsign);
    }
    notifyState('profiles_updated');
    return state.profiles;
  }

  async updateProfile(profilePatch) {
    const sb = getSupabaseClient();
    if (!sb || !navigator.onLine || !authService.isCoordinator()) {
      throw new Error('Cal connexió i rol de Coordinació per gestionar el personal.');
    }
    const updatePayload = {
      callsign: profilePatch.callsign,
      role: profilePatch.role,
      sector_id: profilePatch.sector_id,
      default_tower_id: profilePatch.default_tower_id || null,
      is_active: Boolean(profilePatch.is_active)
    };
    if (authService.isSpecialCoordinator() && typeof profilePatch.is_admin === 'boolean') {
      updatePayload.is_admin = profilePatch.role === 'coord' ? profilePatch.is_admin : false;
    }

    let { data, error } = await sb
      .from('profiles')
      .update(updatePayload)
      .eq('id', profilePatch.id)
      .select('id, callsign, role, sector_id, default_tower_id, is_active, is_admin, updated_at')
      .single();

    if (error && /is_admin/i.test(error.message || '')) {
      delete updatePayload.is_admin;
      const fb = await sb
        .from('profiles')
        .update(updatePayload)
        .eq('id', profilePatch.id)
        .select('id, callsign, role, sector_id, default_tower_id, is_active, updated_at')
        .single();
      data = fb.data ? { ...fb.data, is_admin: false } : null;
      error = fb.error;
    }
    if (error) throw error;
    data = { ...data, is_admin: Boolean(data.is_admin) };

    const idx = state.profiles.findIndex((p) => p.id === data.id);
    const prevProfile = idx >= 0 ? state.profiles[idx] : null;
    if (idx >= 0) state.profiles[idx] = data;
    this.profileCallsignCache.set(data.id, data.callsign);
    notifyState('profiles_updated');

    // Si s'ha desactivat el compte o se li ha canviat el rol (ex. retirat Coordinació),
    // notifiquem el tancament immediat de sessió a totes les pestanyes/dispositius oberts
    const isOtherUser = data.id && data.id !== authService.user?.id;
    const roleChanged = Boolean(prevProfile && prevProfile.role !== data.role);
    if (isOtherUser && (!data.is_active || roleChanged)) {
      const reason = !data.is_active
        ? 'El teu compte ha estat desactivat per Coordinació. Sessió tancada.'
        : prevProfile?.role === 'coord' && data.role !== 'coord'
          ? 'S’han retirat els permisos de Coordinació del teu compte. Sessió tancada.'
          : 'El rol operatiu del teu compte ha estat modificat per Coordinació. Torna a iniciar sessió.';
      this.notifySessionRevoked([data.id], { reason });
    }
    return data;
  }

  async notifySessionRevoked(userIds = [], { allNonCoord = false, reason = '' } = {}) {
    if (!this.realtimeChannel) return;
    try {
      await this.realtimeChannel.send({
        type: 'broadcast',
        event: 'session_revoked',
        payload: {
          user_ids: Array.isArray(userIds) ? userIds.filter(Boolean) : [],
          all_non_coord: Boolean(allNonCoord),
          reason: String(reason || '').trim(),
          sent_at: Date.now()
        }
      });
    } catch {
      // Silenciós: el guard periòdic del client igualment ho detectarà
    }
  }

  async verifyActiveSessionAccess(forcedReason = null, { forceNow = false } = {}) {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
    if (state.demoMode || !authService.user || !authService.profile) return true;
    const now = Date.now();
    if (!forceNow && now - this._lastSessionCheckMs < 4000) return true;
    if (this._checkingSession) return true;

    this._checkingSession = true;
    this._lastSessionCheckMs = now;
    try {
      const sb = getSupabaseClient();
      if (!sb) return true;
      const uid = authService.user.id;
      const prevProfile = authService.profile;

      let { data, error } = await sb
        .from('profiles')
        .select('id, callsign, role, sector_id, default_tower_id, is_active, is_admin')
        .eq('id', uid)
        .maybeSingle();

      if (error && /is_admin/i.test(error.message || '')) {
        const fb = await sb
          .from('profiles')
          .select('id, callsign, role, sector_id, default_tower_id, is_active')
          .eq('id', uid)
          .maybeSingle();
        data = fb.data ? { ...fb.data, is_admin: false } : null;
        error = fb.error;
      }

      if (error) {
        return true;
      }

      const mustLogout =
        !data ||
        data.is_active === false ||
        data.role !== prevProfile.role;

      if (mustLogout) {
        const msg =
          forcedReason ||
          (!data
            ? 'El teu compte operatiu ha estat eliminat per Coordinació. Sessió tancada.'
            : data.is_active === false
              ? 'El teu compte ha estat desactivat per Coordinació. Sessió tancada.'
              : prevProfile.role === 'coord' && data.role !== 'coord'
                ? 'S’han retirat els permisos de Coordinació del teu compte. Sessió tancada.'
                : 'Els permisos del teu compte han canviat. Torna a iniciar sessió.');
        this.disconnectRealtime();
        await authService.forceRevokeSession(msg);
        return false;
      }

      const normalized = { ...data, is_admin: Boolean(data.is_admin) };
      if (
        normalized.callsign !== prevProfile.callsign ||
        normalized.sector_id !== prevProfile.sector_id ||
        normalized.is_admin !== Boolean(prevProfile.is_admin)
      ) {
        authService.applyProfileToState(normalized);
        await offlineStorage.saveMeta('cached_auth_profile', normalized).catch(() => {});
        notifyState('auth_changed');
      }
      return true;
    } catch {
      return true;
    } finally {
      this._checkingSession = false;
    }
  }

  async syncIncomingSightings({ force = false } = {}) {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;
    if (state.demoMode || !authService.isAuthenticatedStaff()) return 0;
    if (!authService.isCoordinator()) return 0;
    const now = Date.now();
    if (!force && now - this._lastIncomingSyncMs < 3000) return 0;
    if (this._syncingIncoming) return 0;

    this._syncingIncoming = true;
    this._lastIncomingSyncMs = now;
    try {
      const sb = getSupabaseClient();
      if (!sb) return 0;

      // Consulta ràpida de la safata pendent (incident_id IS NULL i no descartades)
      // més visuals recents (últims 10 minuts) per capturar qualsevol canvi perdut per WebSocket
      const recentIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      const [inboxRes, recentRes] = await Promise.all([
        sb
          .from('sightings')
          .select('*')
          .is('incident_id', null)
          .neq('validation_status', 'descartada')
          .order('captured_at', { ascending: false })
          .limit(200),
        sb
          .from('sightings')
          .select('*')
          .gte('captured_at', recentIso)
          .order('captured_at', { ascending: false })
          .limit(100)
      ]);

      if (inboxRes.error && recentRes.error) return 0;

      const byId = new Map();
      for (const row of [...(inboxRes.data || []), ...(recentRes.data || [])]) {
        if (row?.id && !byId.has(row.id)) byId.set(row.id, row);
      }

      const freshRows = Array.from(byId.values());
      const toHydrate = [];
      let hasNewSighting = false;
      let hasAnyChange = false;

      for (const row of freshRows) {
        const existing = state.sightings.find((x) => x.id === row.id);
        if (!existing) {
          toHydrate.push(row);
          hasNewSighting = true;
          hasAnyChange = true;
        } else if (
          existing.incident_id !== row.incident_id ||
          existing.validation_status !== row.validation_status ||
          existing.weight_multiplier !== row.weight_multiplier ||
          Boolean(existing.force_include) !== Boolean(row.force_include) ||
          existing.photo_path !== row.photo_path
        ) {
          toHydrate.push(row);
          hasAnyChange = true;
        }
      }

      if (!hasAnyChange) return 0;

      const hydrated = await this.hydrateSightingsBatch(toHydrate);
      for (const s of hydrated) {
        const idx = state.sightings.findIndex((x) => x.id === s.id);
        if (idx >= 0) state.sightings[idx] = { ...state.sightings[idx], ...s };
        else state.sightings.unshift(s);
        await offlineStorage.saveSighting(s).catch(() => {});
      }

      state.sightings.sort(
        (a, b) => new Date(b.captured_at || 0).getTime() - new Date(a.captured_at || 0).getTime()
      );
      recomputeAllTriangulations();
      if (hasNewSighting) triggerIncomingAlert(true);
      notifyState('rt_sighting');
      return hydrated.length;
    } catch (err) {
      console.warn('[Sync] Error en comprovació incremental de safata:', err?.message || err);
      return 0;
    } finally {
      this._syncingIncoming = false;
    }
  }

  ensureRealtimeHealthy() {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (state.demoMode || !authService.isAuthenticatedStaff()) return;
    if (!this.realtimeChannel || this.realtimeStatus !== 'SUBSCRIBED') {
      this.subscribeRealtime();
    }
  }

  startSessionGuard() {
    this.stopSessionGuard();
    if (typeof window === 'undefined') return;
    this.sessionGuardTimer = window.setInterval(async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const ok = await this.verifyActiveSessionAccess();
      if (ok && authService.isCoordinator()) {
        this.ensureRealtimeHealthy();
        await this.syncIncomingSightings();
      }
    }, 15000);
    this._boundVisGuard = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        const ok = await this.verifyActiveSessionAccess();
        if (ok && authService.isCoordinator()) {
          this.ensureRealtimeHealthy();
          await this.syncIncomingSightings({ force: true });
        }
      }
    };
    this._boundFocusGuard = async () => {
      const ok = await this.verifyActiveSessionAccess();
      if (ok && authService.isCoordinator()) {
        this.ensureRealtimeHealthy();
        await this.syncIncomingSightings();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._boundVisGuard);
    }
    window.addEventListener('focus', this._boundFocusGuard);
  }

  stopSessionGuard() {
    if (this.sessionGuardTimer) {
      clearInterval(this.sessionGuardTimer);
      this.sessionGuardTimer = null;
    }
    if (this._boundVisGuard && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._boundVisGuard);
      this._boundVisGuard = null;
    }
    if (this._boundFocusGuard && typeof window !== 'undefined') {
      window.removeEventListener('focus', this._boundFocusGuard);
      this._boundFocusGuard = null;
    }
  }

  async invokeStaffAdmin(body) {
    const sb = getSupabaseClient();
    if (!navigator.onLine) {
      throw new Error('Cal connexió a Internet per gestionar comptes a Supabase.');
    }
    if (!sb || !authService.isCoordinator()) {
      throw new Error('Només Coordinació pot gestionar altes i baixes d’usuaris.');
    }
    const fnName = FEATURE_FLAGS.staffAdminEdgeFunctionName || 'manage-staff-users';
    const { data: sessionData } = await sb.auth.getSession();
    const accessToken = sessionData?.session?.access_token;
    const headers = accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined;
    const { data, error } = await sb.functions.invoke(fnName, { body, headers });

    if (error || data?.error) {
      let detailMsg = data?.message || data?.error || '';
      if (!detailMsg && error?.context && typeof error.context.json === 'function') {
        try {
          const errJson = await error.context.json();
          detailMsg = errJson?.message || errJson?.error || '';
        } catch {}
      }
      const msg = detailMsg || error?.message || 'Error invocant la funció de personal.';
      if (/404|not found|failed to send a request/i.test(msg)) {
        throw new Error(
          `L’Edge Function "${fnName}" encara no està desplegada a Supabase. Desplega supabase/functions/manage-staff-users/index.ts.`
        );
      }
      throw new Error(msg);
    }
    return data;
  }

  async createStaffUser(payload) {
    const res = await this.invokeStaffAdmin({
      action: 'create_user',
      email: payload.email,
      password: payload.password || '',
      callsign: payload.callsign,
      role: payload.role,
      sector_id: payload.sector_id,
      default_tower_id: payload.default_tower_id || null,
      is_active: payload.is_active !== false,
      send_invite: payload.send_invite === true,
      redirect_to: getAppRedirectUrl()
    });
    if (res?.profile) {
      const idx = state.profiles.findIndex((p) => p.id === res.profile.id);
      if (idx >= 0) state.profiles[idx] = res.profile;
      else state.profiles.push(res.profile);
      state.profiles.sort((a, b) => a.callsign.localeCompare(b.callsign));
      await offlineStorage.saveProfile(res.profile);
      this.profileCallsignCache.set(res.profile.id, res.profile.callsign);
      notifyState('profiles_updated');
    }
    return res;
  }

  async listStaffEmails() {
    try {
      const res = await this.invokeStaffAdmin({ action: 'list_staff_emails' });
      const map = res?.emailsById && typeof res.emailsById === 'object' ? res.emailsById : {};
      for (const p of state.profiles) {
        if (map[p.id]) p.email = map[p.id];
      }
      return map;
    } catch {
      return {};
    }
  }

  async bulkImportStaffUsers(rows = [], { sendInvites = true } = {}) {
    const prevById = new Map(state.profiles.map((p) => [p.id, p]));
    const res = await this.invokeStaffAdmin({
      action: 'bulk_import',
      users: rows,
      send_invites: Boolean(sendInvites),
      redirect_to: getAppRedirectUrl()
    });
    await this.loadProfiles();
    const revokedIds = [];
    for (const p of state.profiles) {
      const prev = prevById.get(p.id);
      if (prev && p.id !== authService.user?.id && (!p.is_active || prev.role !== p.role)) {
        revokedIds.push(p.id);
      }
    }
    if (revokedIds.length) {
      this.notifySessionRevoked(revokedIds, {
        reason: 'Els permisos del teu compte han estat actualitzats per Coordinació. Sessió tancada.'
      });
    }
    return res;
  }

  async sendStaffPasswordLink(userId) {
    return this.invokeStaffAdmin({
      action: 'send_password_link',
      user_id: userId,
      redirect_to: getAppRedirectUrl()
    });
  }

  async bulkDeactivateStaff({ sectorId = 'ALL', roles = ['pvi', 'tower', 'park_ranger', 'adf'] } = {}) {
    const roleSet = new Set(roles.filter((r) => r !== 'coord'));
    const targetIds = state.profiles
      .filter((p) => p.is_active && roleSet.has(p.role) && (sectorId === 'ALL' || p.sector_id === sectorId))
      .map((p) => p.id);
    const res = await this.invokeStaffAdmin({
      action: 'bulk_deactivate',
      sector_id: sectorId,
      roles
    });
    await this.loadProfiles();
    this.notifySessionRevoked(targetIds, {
      allNonCoord: sectorId === 'ALL' && roleSet.size >= 4,
      reason: 'El teu compte ha estat desactivat en la baixa massiva de torn. Sessió tancada.'
    });
    return res;
  }

  async deleteStaffUser(userId) {
    const res = await this.invokeStaffAdmin({
      action: 'delete_user',
      user_id: userId
    });
    state.profiles = state.profiles.filter((p) => p.id !== userId);
    await offlineStorage.deleteProfile(userId).catch(() => {});
    this.profileCallsignCache.delete(userId);
    notifyState('profiles_updated');
    this.notifySessionRevoked([userId], {
      reason: 'El teu compte operatiu ha estat eliminat per Coordinació. Sessió tancada.'
    });
    return res;
  }

  async loadAppSettings() {
    const sb = getSupabaseClient();
    if (navigator.onLine && sb) {
      try {
        const { data, error } = await sb
          .from('app_settings')
          .select('citizen_portal_enabled, updated_reason, updated_by_callsign, updated_at')
          .eq('id', 1)
          .maybeSingle();

        if (!error && data) {
          state.appSettings = {
            citizenPortalEnabled: Boolean(data.citizen_portal_enabled),
            updatedReason: data.updated_reason || '',
            updatedByCallsign: data.updated_by_callsign || '',
            updatedAt: data.updated_at || null,
            source: 'supabase'
          };
          await offlineStorage.saveMeta('app_settings', state.appSettings).catch(() => {});
          notifyState('app_settings_updated');
          return state.appSettings;
        }
      } catch (err) {
        console.warn('[AppSettings] No accessible per xarxa, usant cau local:', err?.message || err);
      }
    }

    const cached = await offlineStorage.getMeta('app_settings').catch(() => null);
    if (cached && typeof cached === 'object') {
      state.appSettings = { ...state.appSettings, ...cached, source: 'cache' };
    }
    return state.appSettings;
  }

  async setCitizenPortalEnabled({ enabled, reason = '' }) {
    const sb = getSupabaseClient();
    if (!navigator.onLine) {
      throw new Error('Cal connexió a Internet per modificar l’estat del Portal Ciutadà.');
    }
    if (!sb || !authService.isSpecialCoordinator()) {
      throw new Error('Només Coordinació Especial pot activar o desactivar el Portal Ciutadà.');
    }

    const cleanReason = String(reason || '').trim();
    const { data, error } = await sb
      .from('app_settings')
      .update({
        citizen_portal_enabled: Boolean(enabled),
        updated_reason: cleanReason,
        updated_by: authService.user?.id || null,
        updated_by_callsign: authService.profile?.callsign || 'Coordinació Especial'
      })
      .eq('id', 1)
      .select('citizen_portal_enabled, updated_reason, updated_by_callsign, updated_at')
      .single();

    if (error) {
      if (/relation.*app_settings.*does not exist|could not find the table/i.test(error.message || '')) {
        throw new Error(
          'Executa primer l’script supabase/07_app_settings_portal_control.sql al SQL Editor de Supabase.'
        );
      }
      throw error;
    }

    state.appSettings = {
      citizenPortalEnabled: Boolean(data.citizen_portal_enabled),
      updatedReason: data.updated_reason || cleanReason,
      updatedByCallsign: data.updated_by_callsign || authService.profile?.callsign || '',
      updatedAt: data.updated_at || new Date().toISOString(),
      source: 'supabase'
    };
    await offlineStorage.saveMeta('app_settings', state.appSettings).catch(() => {});
    notifyState('app_settings_updated');
    return state.appSettings;
  }

  async getSystemAuditLog(limit = 6) {
    const sb = getSupabaseClient();
    if (!sb || !navigator.onLine || !authService.isCoordinator()) return [];
    const { data, error } = await sb
      .from('incident_audit_log')
      .select('*')
      .eq('action', 'APP_SETTING_CHANGED')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error || !data) return [];
    return data.map((row) => ({
      ...row,
      actor_callsign:
        row.payload_diff?.actor_callsign ||
        (row.actor_id ? this.profileCallsignCache.get(row.actor_id) : null) ||
        'Coordinació Especial'
    }));
  }

  async bootstrap() {
    const [savedTheme, savedDecl, savedSyncRange, outbox] = await Promise.all([
      offlineStorage.getMeta('theme'),
      offlineStorage.getMeta('declinationDeg'),
      offlineStorage.getMeta('sync_range'),
      offlineStorage.getOutbox()
    ]);
    if (savedTheme) state.theme = savedTheme;
    if (savedDecl != null) state.declinationDeg = Number(savedDecl);
    if (savedSyncRange && typeof savedSyncRange === 'object') {
      const win = resolveDateRangeWindow(savedSyncRange.preset || 'campaign_year', savedSyncRange);
      state.syncRange = { ...state.syncRange, ...win };
    } else {
      const win = resolveDateRangeWindow('campaign_year');
      state.syncRange = { ...state.syncRange, ...win };
    }
    state.offlineQueueCount = outbox.length;

    await authService.init();
    await Promise.all([this.loadAppSettings(), this.loadTowers()]);

    if (!authService.isAuthenticatedStaff()) {
      state.incidents = [];
      state.sightings = [];
      state.selectedIncidentId = null;
      notifyState('bootstrap');
      return;
    }

    const hydrateFromLocalCache = async () => {
      const [localInc, localSights] = await Promise.all([
        offlineStorage.getAllIncidents(),
        offlineStorage.getAllSightings()
      ]);
      state.incidents = localInc;
      state.sightings = localSights;
      if (!state.selectedIncidentId && state.incidents.length > 0) {
        state.selectedIncidentId = state.incidents[0].id;
      }
      recomputeAllTriangulations();
      notifyState('bootstrap');
    };

    if (!navigator.onLine) {
      await hydrateFromLocalCache();
      return;
    }

    try {
      if (outbox.length > 0) {
        await this.flushOutbox();
      }
      await this.pullRemoteSnapshot();
      this.subscribeRealtime();
    } catch (err) {
      console.warn('[Sync] Sense resposta remota, arrencant des de cau local IndexedDB:', err?.message || err);
      await hydrateFromLocalCache();
    }
  }

  async setSyncRange({ preset = 'campaign_year', customFrom = '', customTo = '' } = {}) {
    const win = resolveDateRangeWindow(preset, { customFrom, customTo });
    state.syncRange = { ...state.syncRange, ...win };
    await offlineStorage.saveMeta('sync_range', {
      preset: win.preset,
      customFrom: win.customFrom,
      customTo: win.customTo
    }).catch(() => {});
    if (navigator.onLine && authService.isAuthenticatedStaff()) {
      await this.pullRemoteSnapshot(win);
    } else {
      notifyState('sync_range_changed');
    }
    return state.syncRange;
  }

  async pullRemoteSnapshot(rangeOverride = null) {
    const sb = getSupabaseClient();
    if (!sb || !authService.isAuthenticatedStaff()) return;
    const stillValid = await this.verifyActiveSessionAccess(null, { forceNow: true });
    if (!stillValid) return;

    const win = rangeOverride
      ? resolveDateRangeWindow(rangeOverride.preset, rangeOverride)
      : resolveDateRangeWindow(state.syncRange?.preset || 'campaign_year', state.syncRange);

    state.syncRange = { ...state.syncRange, ...win, loading: true };
    notifyState('sync_range_loading');

    try {
      const hasDateBounds = Boolean(win.fromIso || win.toIso);
      let anyTruncated = false;

      // 1. Incidents del període seleccionat (paginat de 1.000 en 1.000)
      const periodIncRes = await fetchAllPages((from, to) => {
        let q = sb.from('incidents').select('*').order('created_at', { ascending: false });
        if (win.fromIso) q = q.gte('created_at', win.fromIso);
        if (win.toIso) q = q.lte('created_at', win.toIso);
        return q.range(from, to);
      });
      if (periodIncRes.truncated) anyTruncated = true;

      // 2. Garantia operativa: baixar SEMPRE tots els incidents actius encara que fossin anteriors al període
      let activeIncRows = [];
      if (hasDateBounds) {
        const activeRes = await fetchAllPages((from, to) =>
          sb
            .from('incidents')
            .select('*')
            .not('status', 'in', '(tancat,falsa_alarma)')
            .order('created_at', { ascending: false })
            .range(from, to)
        );
        activeIncRows = activeRes.rows;
        if (activeRes.truncated) anyTruncated = true;
      }

      const incMap = new Map();
      for (const row of [...activeIncRows, ...periodIncRes.rows]) {
        if (row?.id && !incMap.has(row.id)) incMap.set(row.id, row);
      }
      const mergedIncRows = Array.from(incMap.values()).sort(
        (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
      );
      const incidentIds = mergedIncRows.map((r) => r.id);

      // 3. Visuals 100% coherents (ZERO incidents orfes):
      //    a) Totes les visuals vinculades als incidents carregats (en blocs de 100 IDs + paginació)
      //    b) Totes les visuals pendents a safata (incident_id IS NULL i no descartades)
      //    c) Visuals descartades sense incident dins del rang temporal seleccionat
      const idChunks = chunkArray(incidentIds, SUPABASE_IN_CHUNK_SIZE);

      const linkedPromises = idChunks.map((idBatch) =>
        fetchAllPages((from, to) =>
          sb
            .from('sightings')
            .select('*')
            .in('incident_id', idBatch)
            .order('captured_at', { ascending: false })
            .range(from, to)
        )
      );

      const inboxPromise = fetchAllPages((from, to) =>
        sb
          .from('sightings')
          .select('*')
          .is('incident_id', null)
          .neq('validation_status', 'descartada')
          .order('captured_at', { ascending: false })
          .range(from, to)
      );

      const discardedArchivePromise = fetchAllPages((from, to) => {
        let q = sb
          .from('sightings')
          .select('*')
          .is('incident_id', null)
          .eq('validation_status', 'descartada')
          .order('captured_at', { ascending: false });
        if (win.fromIso) q = q.gte('captured_at', win.fromIso);
        if (win.toIso) q = q.lte('captured_at', win.toIso);
        return q.range(from, to);
      });

      const [linkedResults, inboxRes, discardedRes] = await Promise.all([
        Promise.all(linkedPromises),
        inboxPromise,
        discardedArchivePromise
      ]);

      const sightMap = new Map();
      const collectSightings = (res) => {
        if (res.truncated) anyTruncated = true;
        for (const r of res.rows) {
          if (r?.id && !sightMap.has(r.id)) sightMap.set(r.id, r);
        }
      };
      linkedResults.forEach(collectSightings);
      collectSightings(inboxRes);
      collectSightings(discardedRes);

      const mergedSightRows = Array.from(sightMap.values()).sort(
        (a, b) => new Date(b.captured_at || 0).getTime() - new Date(a.captured_at || 0).getTime()
      );

      await this.loadTowers();

      state.incidents = mergedIncRows.map((r) => this.dbToUiIncident(r));
      state.sightings = await this.hydrateSightingsBatch(mergedSightRows);

      if (!state.selectedIncidentId || !state.incidents.some((i) => i.id === state.selectedIncidentId)) {
        state.selectedIncidentId = state.incidents[0]?.id || null;
      }

      await offlineStorage.replaceOperationalSnapshot(state.incidents, state.sightings);

      state.syncRange = {
        ...state.syncRange,
        ...win,
        loading: false,
        lastSyncedAt: new Date().toISOString(),
        truncated: anyTruncated
      };

      recomputeAllTriangulations();
      notifyState('supabase_snapshot');
    } catch (err) {
      state.syncRange = { ...state.syncRange, loading: false };
      notifyState('sync_range_error');
      throw err;
    }
  }

  subscribeRealtime() {
    const sb = getSupabaseClient();
    if (!sb || !authService.isAuthenticatedStaff()) return;
    if (this._rtReconnectTimer) {
      clearTimeout(this._rtReconnectTimer);
      this._rtReconnectTimer = null;
    }
    if (this.realtimeChannel) {
      try {
        sb.removeChannel(this.realtimeChannel);
      } catch {}
      this.realtimeChannel = null;
    }

    const wasDisconnected = this.realtimeStatus === 'CHANNEL_ERROR' || this.realtimeStatus === 'TIMED_OUT' || this.realtimeStatus === 'CLOSED';
    this.realtimeStatus = 'SUBSCRIBING';

    // Nota: només subscrivim postgres_changes a taules incloses a la publicació `supabase_realtime`
    // (incidents, sightings, fixed_points, app_settings). La revocació de `profiles` arriba via broadcast + guard.
    this.realtimeChannel = sb
      .channel('guaita31t-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'incidents' }, async (payload) => {
        if (payload.eventType === 'DELETE' && payload.old?.id) {
          const delId = payload.old.id;
          state.incidents = state.incidents.filter((i) => i.id !== delId);
          for (const s of state.sightings) {
            if (s.incident_id === delId) {
              s.incident_id = null;
              s.validation_status = 'descartada';
              await offlineStorage.saveSighting(s);
            }
          }
          if (state.selectedIncidentId === delId) {
            state.selectedIncidentId = state.incidents[0]?.id || null;
          }
          await offlineStorage.deleteIncident(delId);
          recomputeAllTriangulations();
          notifyState('rt_incident_deleted');
          return;
        }
        if (!payload.new) return;
        const inc = this.dbToUiIncident(payload.new);
        const idx = state.incidents.findIndex((i) => i.id === inc.id);
        if (idx >= 0) state.incidents[idx] = { ...state.incidents[idx], ...inc };
        else state.incidents.unshift(inc);
        await offlineStorage.saveIncident(inc);
        recomputeAllTriangulations();
        notifyState('rt_incident');
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sightings' }, async (payload) => {
        if (!payload.new) return;
        let s = { ...payload.new, photo_data: null };
        try {
          s = await this.hydrateSighting(payload.new);
        } catch (err) {
          console.warn('[Realtime] Fallback hidratant visual:', err?.message || err);
        }
        const idx = state.sightings.findIndex((x) => x.id === s.id);
        const isNew = idx < 0;
        if (idx >= 0) state.sightings[idx] = { ...state.sightings[idx], ...s };
        else state.sightings.unshift(s);
        await offlineStorage.saveSighting(s).catch(() => {});
        recomputeAllTriangulations();
        triggerIncomingAlert(isNew && payload.eventType === 'INSERT');
        notifyState('rt_sighting');
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fixed_points' }, async () => {
        await this.loadTowers();
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'app_settings' }, async (payload) => {
        if (!payload.new) return;
        state.appSettings = {
          citizenPortalEnabled: Boolean(payload.new.citizen_portal_enabled),
          updatedReason: payload.new.updated_reason || '',
          updatedByCallsign: payload.new.updated_by_callsign || '',
          updatedAt: payload.new.updated_at || null,
          source: 'supabase'
        };
        await offlineStorage.saveMeta('app_settings', state.appSettings).catch(() => {});
        notifyState('app_settings_updated');
      })
      .on('broadcast', { event: 'sighting_inserted' }, async ({ payload }) => {
        if (!authService.isCoordinator() || state.demoMode) return;
        const incomingId = payload?.id;
        if (incomingId && state.sightings.some((x) => x.id === incomingId)) return;
        await this.syncIncomingSightings({ force: true });
      })
      .on('broadcast', { event: 'session_revoked' }, async ({ payload }) => {
        const myId = authService.user?.id;
        if (!myId || !payload) return;
        const ids = Array.isArray(payload.user_ids) ? payload.user_ids : [];
        const targeted =
          ids.includes(myId) ||
          (Boolean(payload.all_non_coord) && !authService.isCoordinator());
        if (targeted) {
          await this.verifyActiveSessionAccess(payload.reason || null, { forceNow: true });
        }
      })
      .subscribe((status) => {
        this.realtimeStatus = status;
        if (status === 'SUBSCRIBED') {
          if (wasDisconnected && authService.isCoordinator()) {
            this.syncIncomingSightings({ force: true });
          }
          return;
        }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          if (authService.isCoordinator()) {
            this.syncIncomingSightings();
          }
          if (
            !this._rtReconnectTimer &&
            typeof window !== 'undefined' &&
            navigator.onLine &&
            authService.isAuthenticatedStaff() &&
            !state.demoMode
          ) {
            this._rtReconnectTimer = window.setTimeout(() => {
              this._rtReconnectTimer = null;
              this.ensureRealtimeHealthy();
            }, 4000);
          }
        }
      });

    this.startSessionGuard();
  }

  disconnectRealtime() {
    this.stopSessionGuard();
    if (this._rtReconnectTimer) {
      clearTimeout(this._rtReconnectTimer);
      this._rtReconnectTimer = null;
    }
    this.realtimeStatus = 'IDLE';
    const sb = getSupabaseClient();
    if (sb && this.realtimeChannel) {
      sb.removeChannel(this.realtimeChannel);
      this.realtimeChannel = null;
    }
  }

  broadcast() {}

  async mergeIncidents(sourceId, targetId) {
    if (!sourceId || !targetId || sourceId === targetId) throw new Error('Selecciona dos incidents diferents.');
    const source = state.incidents.find((i) => i.id === sourceId);
    const target = state.incidents.find((i) => i.id === targetId);
    if (!source || !target) throw new Error('Incident no trobat.');

    const sb = getSupabaseClient();
    const toMove = state.sightings.filter((s) => s.incident_id === sourceId);

    if (navigator.onLine && sb && authService.isCoordinator()) {
      // 1. Reassignem totes les visuals de l'incident duplicat cap al destí (els triggers auditen cada moviment)
      if (toMove.length > 0) {
        const { error: moveErr } = await sb
          .from('sightings')
          .update({ incident_id: targetId })
          .eq('incident_id', sourceId);
        if (moveErr) throw moveErr;
      }

      // 2. Afegim nota de traçabilitat de fusió a l'incident destí
      const mergeNote = `Fusionat amb ${source.code} (${source.title}) el ${new Date().toLocaleString('ca-ES')}.`;
      const mergedNotes = target.notes ? `${target.notes}\n${mergeNote}` : mergeNote;
      const { error: updErr } = await sb
        .from('incidents')
        .update({ notes: mergedNotes })
        .eq('id', targetId);
      if (updErr) throw updErr;
      target.notes = mergedNotes;

      // 3. Eliminem l'incident duplicat (ja no té visuals associades)
      const { error: delErr } = await sb.from('incidents').delete().eq('id', sourceId);
      if (delErr) throw delErr;
    }

    for (const s of toMove) {
      s.incident_id = targetId;
      await offlineStorage.saveSighting(s);
    }
    state.incidents = state.incidents.filter((i) => i.id !== sourceId);
    await offlineStorage.saveIncident(target);
    await offlineStorage.deleteIncident(sourceId);

    state.selectedIncidentId = targetId;
    recomputeAllTriangulations();
    notifyState('incident_merged');
    return { movedCount: toMove.length, targetCode: target.code, sourceCode: source.code };
  }

  async discardSighting(sightingId) {
    const s = state.sightings.find((x) => x.id === sightingId);
    if (!s) return;
    await this.applySightingLocal({ ...s, incident_id: null, validation_status: 'descartada' });
  }

  async discardAllUnassignedSightings() {
    const targets = getUnassignedSightings();
    if (!targets.length) return 0;
    const ids = targets.map((s) => s.id);

    const sb = getSupabaseClient();
    if (navigator.onLine && sb && authService.isCoordinator()) {
      const { error } = await sb
        .from('sightings')
        .update({ validation_status: 'descartada', incident_id: null })
        .in('id', ids);
      if (error) throw error;
    }

    for (const s of targets) {
      s.validation_status = 'descartada';
      s.incident_id = null;
      await offlineStorage.saveSighting(s);
    }
    recomputeAllTriangulations();
    notifyState('unassigned_discarded');
    return ids.length;
  }

  async deleteIncident(incidentId) {
    const sb = getSupabaseClient();
    if (navigator.onLine && sb && authService.isCoordinator()) {
      const { error: sightErr } = await sb
        .from('sightings')
        .update({ validation_status: 'descartada', incident_id: null })
        .eq('incident_id', incidentId);
      if (sightErr) throw sightErr;

      const { error: incErr } = await sb.from('incidents').delete().eq('id', incidentId);
      if (incErr) throw incErr;
    }

    state.incidents = state.incidents.filter((i) => i.id !== incidentId);
    for (const s of state.sightings) {
      if (s.incident_id === incidentId) {
        s.incident_id = null;
        s.validation_status = 'descartada';
        await offlineStorage.saveSighting(s);
      }
    }
    if (state.selectedIncidentId === incidentId) {
      state.selectedIncidentId = state.incidents[0]?.id || null;
    }
    await offlineStorage.deleteIncident(incidentId);
    recomputeAllTriangulations();
    notifyState('incident_deleted');
  }

  async getIncidentAuditLog(incidentId) {
    const sb = getSupabaseClient();
    if (!sb || !incidentId || !navigator.onLine || !authService.isCoordinator()) return [];

    if (this.profileCallsignCache.size === 0) {
      const { data: profs } = await sb.from('profiles').select('id, callsign');
      for (const p of profs || []) {
        this.profileCallsignCache.set(p.id, p.callsign);
      }
    }

    const { data, error } = await sb
      .from('incident_audit_log')
      .select('id, incident_id, sighting_id, actor_id, action, payload_diff, created_at')
      .eq('incident_id', incidentId)
      .order('created_at', { ascending: false })
      .limit(40);

    if (error) {
      console.warn('[Audit] Error llegint historial:', error.message);
      return [];
    }

    return (data || []).map((row) => ({
      ...row,
      actor_callsign: row.actor_id
        ? this.profileCallsignCache.get(row.actor_id) || 'Personal autenticat'
        : 'Sistema'
    }));
  }

  async applyIncidentLocal(incident) {
    const sb = getSupabaseClient();
    const updated = { ...incident, updated_at: new Date().toISOString() };
    const idx = state.incidents.findIndex((i) => i.id === updated.id);
    if (idx >= 0) state.incidents[idx] = { ...state.incidents[idx], ...updated };
    else state.incidents.unshift(updated);

    await offlineStorage.saveIncident(updated);
    recomputeAllTriangulations();
    notifyState('incident_updated');

    if (navigator.onLine && sb && authService.isCoordinator()) {
      await sb.from('incidents').update(this.uiToDbIncident(updated)).eq('id', updated.id);
    }
  }

  async applySightingLocal(sighting) {
    const sb = getSupabaseClient();
    const idx = state.sightings.findIndex((s) => s.id === sighting.id);
    if (idx >= 0) state.sightings[idx] = { ...state.sightings[idx], ...sighting };
    else state.sightings.unshift(sighting);

    await offlineStorage.saveSighting(sighting);
    recomputeAllTriangulations();
    notifyState('sighting_updated');

    if (navigator.onLine && sb && authService.isCoordinator()) {
      const { error } = await sb
        .from('sightings')
        .update({
          incident_id: sighting.incident_id,
          validation_status: sighting.validation_status,
          weight_multiplier: sighting.weight_multiplier,
          force_include: Boolean(sighting.force_include)
        })
        .eq('id', sighting.id);
      if (error) throw error;
    }
  }

  async pushIncident(incident) {
    const year = new Date().getFullYear();
    const record = {
      id: incident.id || generateUuid(),
      code: incident.code || generateNextIncidentCode(state.incidents, 'G31T', year),
      title: incident.title || 'Nova columna de fum',
      sectorId: incident.sectorId || 'METRO_NORD',
      comarca: incident.comarca || 'Vallès Occidental',
      status: incident.status || 'detectat',
      assigned_unit: incident.assigned_unit || '',
      notes: incident.notes || '',
      created_at: incident.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    if (!navigator.onLine) {
      await offlineStorage.enqueueOutbox({ id: generateUuid(), type: 'INSERT_INCIDENT', payload: record });
      state.offlineQueueCount = (await offlineStorage.getOutbox()).length;
      state.incidents.unshift(record);
      await offlineStorage.saveIncident(record);
      recomputeAllTriangulations();
      notifyState('incident_queued');
      return record;
    }

    const sb = getSupabaseClient();
    const isCodeCollision = (err) => {
      if (!err) return false;
      const msg = `${err.message || ''} ${err.details || ''}`;
      if (msg.includes('incidents_pkey')) return false;
      return msg.includes('incidents_code_key') || err.code === '23505';
    };

    let lastError = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      const dbRow = { ...this.uiToDbIncident(record), created_by: authService.user?.id || null };
      const { error } = await sb.from('incidents').insert(dbRow);
      if (!error) {
        lastError = null;
        break;
      }

      // Si l'incident (mateix UUID) ja s'havia sincronitzat prèviament (ex. reintent outbox), és idempotent
      if (String(error.message || '').includes('incidents_pkey')) {
        lastError = null;
        break;
      }

      if (!isCodeCollision(error)) {
        throw error;
      }

      lastError = error;

      // Col·lisió en incidents_code_key (ex. fusió/eliminació prèvia o creació concurrent):
      // consulta els codis reals de l'any a Supabase i assigna el següent lliure.
      const { data: existingRows } = await sb
        .from('incidents')
        .select('code')
        .like('code', `G31T-${year}-%`);

      const combined = [...state.incidents, ...(existingRows || []), { code: record.code }];
      record.code = generateNextIncidentCode(combined, 'G31T', year);
    }

    if (lastError) throw lastError;

    const existingIdx = state.incidents.findIndex((i) => i.id === record.id);
    if (existingIdx < 0) {
      state.incidents.unshift(record);
    } else {
      state.incidents[existingIdx] = { ...state.incidents[existingIdx], ...record };
    }
    await offlineStorage.saveIncident(record);
    recomputeAllTriangulations();
    notifyState('incident_inserted');
    return record;
  }

  async pushSighting(sighting) {
    const isCitizen = sighting.observer_role === 'citizen';
    const id = sighting.id || generateUuid();
    const record = {
      id,
      incident_id: isCitizen ? null : (sighting.incident_id || null),
      observer_id: isCitizen ? null : (authService.user?.id || null),
      observer_callsign: sighting.observer_callsign || (isCitizen ? 'CIUTADA' : 'AGENT'),
      observer_role: isCitizen ? 'citizen' : sighting.observer_role,
      origin_utm_x: sighting.origin_utm_x,
      origin_utm_y: sighting.origin_utm_y,
      origin_lat: sighting.origin_lat,
      origin_lon: sighting.origin_lon,
      gps_accuracy_m: sighting.gps_accuracy_m ?? 15,
      azimuth_magnetic_deg: sighting.azimuth_magnetic_deg,
      declination_deg: sighting.declination_deg ?? state.declinationDeg,
      convergence_deg: sighting.convergence_deg ?? 0,
      azimuth_grid_deg: sighting.azimuth_grid_deg,
      angular_sigma_deg: sighting.angular_sigma_deg ?? (isCitizen ? 6.0 : 3.0),
      validation_status: isCitizen ? 'pendent' : 'validada',
      weight_multiplier: 1.0,
      force_include: false,
      smoke_cant: sighting.smoke_cant || {},
      photo_data: sighting.photo_data || null,
      device_hash: isCitizen ? getOrCreateCitizenDeviceHash() : null,
      captured_at: sighting.captured_at || new Date().toISOString(),
      synced_at: navigator.onLine ? new Date().toISOString() : null
    };

    if (!navigator.onLine) {
      await offlineStorage.enqueueOutbox({ id: generateUuid(), type: 'INSERT_SIGHTING', payload: record });
      state.offlineQueueCount = (await offlineStorage.getOutbox()).length;
      await offlineStorage.saveSighting(record);
      notifyState('queued_offline');
      return record;
    }

    const sb = getSupabaseClient();
    const photoPath = await this.uploadPhotoIfNeeded(record);
    const { photo_data, ...dbPayload } = record;

    const edgeFnName = String(FEATURE_FLAGS.citizenEdgeFunctionName || '').trim();
    if (isCitizen && edgeFnName) {
      const fnBody = {
        ...dbPayload,
        photo_path: photoPath,
        ...(sighting.turnstile_token ? { turnstile_token: sighting.turnstile_token } : {})
      };
      const { data: fnData, error: fnError } = await sb.functions.invoke(edgeFnName, {
        body: fnBody
      });

      if (fnError || fnData?.error) {
        const status = fnError?.context?.status;
        const errCode = fnData?.error || '';
        const errMsg = fnData?.message || fnError?.message || '';
        if (
          status === 429 ||
          errCode === 'RATE_LIMIT_EXCEEDED' ||
          errMsg.includes('RATE_LIMIT_EXCEEDED')
        ) {
          throw new Error('Control anti-spam del servidor: espera 60 segons abans d’enviar un altre avís.');
        }
        throw new Error(errMsg || errCode || 'Error enviant l’avís ciutadà al servidor.');
      }
    } else {
      const { error } = await sb.from('sightings').insert({ ...dbPayload, photo_path: photoPath });
      if (error) {
        if (error.message?.includes('RATE_LIMIT_EXCEEDED')) {
          throw new Error('Control anti-spam del servidor: espera 60 segons abans d’enviar un altre avís.');
        }
        throw error;
      }
    }

    if (!isCitizen) {
      if (!state.sightings.some((s) => s.id === record.id)) {
        state.sightings.unshift(record);
        await offlineStorage.saveSighting(record);
        recomputeAllTriangulations();
        notifyState('sighting_inserted');
      }
      // Doble via instantània: avisem Coordinació per broadcast a més de postgres_changes
      if (this.realtimeChannel) {
        this.realtimeChannel
          .send({
            type: 'broadcast',
            event: 'sighting_inserted',
            payload: { id: record.id, sent_at: Date.now() }
          })
          .catch(() => {});
      }
    }
    return record;
  }

  async flushOutbox() {
    if (!navigator.onLine) return 0;
    const items = await offlineStorage.getOutbox();
    let synced = 0;

    for (const item of items) {
      try {
        if (item.type === 'INSERT_INCIDENT') await this.pushIncident(item.payload);
        if (item.type === 'INSERT_SIGHTING') await this.pushSighting(item.payload);
        await offlineStorage.removeFromOutbox(item.id);
        synced++;
      } catch (err) {
        console.warn('[Outbox] Reintent pendent:', err.message);
      }
    }

    state.offlineQueueCount = (await offlineStorage.getOutbox()).length;
    notifyState('outbox_flushed');
    return synced;
  }
}


/* ============================================================================
 * ADAPTADOR 3: SANDBOX EN MEMÒRIA PER AL MODE DEMO (ZERO ESCRIPTURES A SUPABASE)
 * ========================================================================== */
class DemoSandboxAdapter {
  constructor() {
    this.mode = 'demo';
    this.auditLog = [];
    this.snapshot = null;
  }

  enter(realAdapter, payload) {
    if (!this.snapshot) {
      this.snapshot = {
        incidents: structuredClone(state.incidents),
        sightings: structuredClone(state.sightings),
        towers: structuredClone(state.towers),
        profiles: structuredClone(state.profiles),
        appSettings: structuredClone(state.appSettings),
        syncRange: structuredClone(state.syncRange),
        selectedIncidentId: state.selectedIncidentId,
        activeSectorFilter: state.activeSectorFilter,
        activeComarcaFilter: state.activeComarcaFilter,
        activeStatusScope: state.activeStatusScope,
        activeSightingsTab: state.activeSightingsTab
      };
    }

    if (realAdapter && typeof realAdapter.disconnectRealtime === 'function') {
      realAdapter.disconnectRealtime();
    }

    state.demoMode = true;
    this.loadPayload(payload);
  }

  loadPayload(payload) {
    state.incidents = structuredClone(payload.incidents || []);
    state.sightings = structuredClone(payload.sightings || []);
    state.profiles = structuredClone(payload.profiles || DEMO_PROFILES);
    this.auditLog = structuredClone(payload.auditLog || []);
    state.activeSectorFilter = 'ALL';
    state.activeComarcaFilter = 'ALL';
    state.activeStatusScope = 'ACTIVE';
    state.activeSightingsTab = 'validada';
    state.selectedIncidentId = payload.selectedIncidentId || state.incidents[0]?.id || null;
    state.syncRange = {
      ...state.syncRange,
      ...resolveDateRangeWindow('all'),
      label: 'Escenaris Mode Demo',
      loading: false,
      lastSyncedAt: new Date().toISOString(),
      truncated: false
    };

    recomputeAllTriangulations();
    notifyState('demo_loaded');
  }

  async exit(realAdapter) {
    state.demoMode = false;
    this.auditLog = [];

    if (this.snapshot) {
      state.incidents = this.snapshot.incidents;
      state.sightings = this.snapshot.sightings;
      state.towers = this.snapshot.towers;
      state.profiles = this.snapshot.profiles;
      if (this.snapshot.appSettings) state.appSettings = this.snapshot.appSettings;
      if (this.snapshot.syncRange) state.syncRange = this.snapshot.syncRange;
      state.selectedIncidentId = this.snapshot.selectedIncidentId;
      state.activeSectorFilter = this.snapshot.activeSectorFilter;
      state.activeComarcaFilter = this.snapshot.activeComarcaFilter;
      state.activeStatusScope = this.snapshot.activeStatusScope;
      state.activeSightingsTab = this.snapshot.activeSightingsTab;
      this.snapshot = null;
    }

    recomputeAllTriangulations();
    notifyState('demo_exited');

    if (realAdapter && realAdapter.mode === 'supabase' && navigator.onLine && authService.isAuthenticatedStaff()) {
      try {
        await realAdapter.pullRemoteSnapshot();
        realAdapter.subscribeRealtime();
      } catch (err) {
        console.warn('[Demo] Error reconnectant Supabase Realtime:', err.message);
      }
    }
  }

  logDemoAudit(incidentId, sightingId, action, payloadDiff = {}) {
    this.auditLog.unshift({
      id: generateUuid(),
      incident_id: incidentId || null,
      sighting_id: sightingId || null,
      actor_callsign: 'Sala de Control (Mode Demo)',
      action,
      payload_diff: payloadDiff,
      created_at: new Date().toISOString()
    });
  }

  disconnectRealtime() {}
  broadcast() {}

  async loadTowers() {
    return state.towers;
  }

  async saveTower(rawTower) {
    const tower = normalizeTowerRecord({ ...rawTower, id: rawTower.id || generateUuid() });
    const idx = state.towers.findIndex((t) => t.id === tower.id || t.code === tower.code);
    if (idx >= 0) {
      tower.id = state.towers[idx].id;
      state.towers[idx] = tower;
    } else {
      state.towers.push(tower);
    }
    state.towers.sort((a, b) => a.code.localeCompare(b.code));
    notifyState('towers_updated');
    return tower;
  }

  async deleteTower(towerId) {
    state.towers = state.towers.filter((t) => t.id !== towerId);
    notifyState('towers_updated');
  }

  async importTowersBatch(rawList) {
    let count = 0;
    for (const raw of rawList) {
      await this.saveTower(raw);
      count++;
    }
    return count;
  }

  async loadProfiles() {
    return state.profiles;
  }

  async updateProfile(profilePatch) {
    const idx = state.profiles.findIndex((p) => p.id === profilePatch.id);
    if (idx < 0) throw new Error('Perfil demo no trobat.');
    const updated = { ...state.profiles[idx], ...profilePatch, updated_at: new Date().toISOString() };
    state.profiles[idx] = updated;
    notifyState('profiles_updated');
    return updated;
  }

  async createStaffUser(payload) {
    const email = String(payload.email || '').trim().toLowerCase();
    const callsign = String(payload.callsign || '').trim().toUpperCase();
    if (!email || !callsign) throw new Error('Cal indicar correu i indicatiu.');
    const created = {
      id: `demo-user-${generateUuid().slice(0, 8)}`,
      email,
      callsign,
      role: payload.role || 'pvi',
      sector_id: payload.sector_id || 'METRO_NORD',
      default_tower_id: null,
      is_active: payload.is_active !== false
    };
    state.profiles.push(created);
    state.profiles.sort((a, b) => a.callsign.localeCompare(b.callsign));
    notifyState('profiles_updated');
    return { profile: created, generatedPassword: payload.send_invite || payload.password ? null : 'DemoPVI-2027!', inviteSent: Boolean(payload.send_invite) };
  }

  async listStaffEmails() {
    const out = {};
    for (const p of state.profiles) {
      if (p.id && p.email) out[p.id] = p.email.toLowerCase();
    }
    return out;
  }

  async bulkImportStaffUsers(rows = [], { sendInvites = true } = {}) {
    let created = 0;
    let updated = 0;
    let invitesSent = 0;
    const results = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const rowNum = Number(r.line) || i + 1;
      const email = String(r.email || '').trim().toLowerCase();
      const isActive = r.is_active !== false;
      const idx = state.profiles.findIndex(
        (p) => (p.email && p.email.toLowerCase() === email) || p.callsign === r.callsign
      );
      if (idx >= 0) {
        state.profiles[idx] = { ...state.profiles[idx], ...r, email, is_active: isActive };
        updated++;
        results.push({
          row: rowNum,
          email,
          callsign: r.callsign,
          status: isActive ? 'updated' : 'deactivated',
          detail: isActive ? 'Perfil demo actualitzat' : 'Perfil demo bloquejat'
        });
      } else {
        state.profiles.push({
          id: `demo-user-${generateUuid().slice(0, 8)}`,
          email,
          callsign: r.callsign,
          role: r.role || 'pvi',
          sector_id: r.sector_id || 'METRO_NORD',
          default_tower_id: null,
          is_active: isActive
        });
        created++;
        const sentInvite = Boolean(sendInvites && !r.password && isActive);
        if (sentInvite) invitesSent++;
        results.push({
          row: rowNum,
          email,
          callsign: r.callsign,
          status: sentInvite ? 'invited' : 'created',
          detail: sentInvite ? 'Alta demo + correu simulat' : 'Alta demo creada'
        });
      }
    }
    state.profiles.sort((a, b) => a.callsign.localeCompare(b.callsign));
    notifyState('profiles_updated');
    return { ok: true, created, updated, invitesSent, errors: [], results };
  }

  async bulkDeactivateStaff({ sectorId = 'ALL', roles = ['pvi', 'tower', 'park_ranger', 'adf'] } = {}) {
    const roleSet = new Set(roles.filter((r) => r !== 'coord'));
    let deactivatedCount = 0;
    for (const p of state.profiles) {
      if (!p.is_active || !roleSet.has(p.role)) continue;
      if (sectorId !== 'ALL' && p.sector_id !== sectorId) continue;
      p.is_active = false;
      deactivatedCount++;
    }
    notifyState('profiles_updated');
    return { deactivatedCount };
  }

  async deleteStaffUser(userId) {
    state.profiles = state.profiles.filter((p) => p.id !== userId);
    notifyState('profiles_updated');
    return { ok: true, deletedUserId: userId };
  }

  async sendStaffPasswordLink(userId) {
    const prof = state.profiles.find((p) => p.id === userId);
    if (!prof) throw new Error('Perfil demo no trobat.');
    return { ok: true, mode: 'invite', email: prof.email || `${prof.callsign.toLowerCase()}@diba.cat` };
  }

  async loadAppSettings() {
    return state.appSettings;
  }

  async setCitizenPortalEnabled({ enabled, reason = '' }) {
    const prev = Boolean(state.appSettings?.citizenPortalEnabled);
    const next = Boolean(enabled);
    const nowIso = new Date().toISOString();
    state.appSettings = {
      citizenPortalEnabled: next,
      updatedReason: String(reason || '').trim(),
      updatedByCallsign: 'COORD-DIBA (Mode Demo)',
      updatedAt: nowIso,
      source: 'demo'
    };
    this.auditLog.unshift({
      id: `demo-audit-${Date.now()}`,
      incident_id: null,
      sighting_id: null,
      actor_callsign: 'COORD-DIBA (Mode Demo)',
      action: 'APP_SETTING_CHANGED',
      payload_diff: {
        setting: 'citizen_portal_enabled',
        from: prev,
        to: next,
        reason: state.appSettings.updatedReason,
        actor_callsign: 'COORD-DIBA (Mode Demo)'
      },
      created_at: nowIso
    });
    notifyState('app_settings_updated');
    return state.appSettings;
  }

  async getSystemAuditLog(limit = 6) {
    return this.auditLog.filter((e) => e.action === 'APP_SETTING_CHANGED').slice(0, limit);
  }

  async setSyncRange({ preset = 'all', customFrom = '', customTo = '' } = {}) {
    const win = resolveDateRangeWindow(preset, { customFrom, customTo });
    state.syncRange = {
      ...state.syncRange,
      ...win,
      loading: false,
      lastSyncedAt: new Date().toISOString(),
      truncated: false
    };
    notifyState('sync_range_changed');
    return state.syncRange;
  }

  async applyIncidentLocal(incident) {
    const idx = state.incidents.findIndex((i) => i.id === incident.id);
    const prev = idx >= 0 ? state.incidents[idx] : null;
    if (idx >= 0) {
      state.incidents[idx] = { ...prev, ...incident, updated_at: new Date().toISOString() };
      if (prev.status !== incident.status || prev.assigned_unit !== incident.assigned_unit) {
        this.logDemoAudit(incident.id, null, 'INCIDENT_UPDATED', {
          status_from: prev.status,
          status_to: incident.status,
          unit_from: prev.assigned_unit,
          unit_to: incident.assigned_unit
        });
      }
    } else {
      state.incidents.unshift(incident);
      this.logDemoAudit(incident.id, null, 'INCIDENT_CREATED', { code: incident.code, status: incident.status });
    }
    recomputeAllTriangulations();
    notifyState('incident_updated');
  }

  async applySightingLocal(sighting) {
    const idx = state.sightings.findIndex((s) => s.id === sighting.id);
    const prev = idx >= 0 ? state.sightings[idx] : null;
    if (idx >= 0) {
      state.sightings[idx] = { ...prev, ...sighting };
      this.logDemoAudit(sighting.incident_id || prev.incident_id, sighting.id, 'SIGHTING_MODERATED', {
        callsign: sighting.observer_callsign,
        validation_from: prev.validation_status,
        validation_to: sighting.validation_status,
        weight_to: sighting.weight_multiplier,
        incident_to: sighting.incident_id
      });
    } else {
      state.sightings.unshift(sighting);
      if (sighting.incident_id) {
        this.logDemoAudit(sighting.incident_id, sighting.id, 'SIGHTING_RECEIVED', {
          callsign: sighting.observer_callsign,
          azimuth_grid_deg: sighting.azimuth_grid_deg
        });
      }
    }
    recomputeAllTriangulations();
    notifyState('sighting_updated');
  }

  async mergeIncidents(sourceId, targetId) {
    if (!sourceId || !targetId || sourceId === targetId) throw new Error('Selecciona dos incidents diferents.');
    const source = state.incidents.find((i) => i.id === sourceId);
    const target = state.incidents.find((i) => i.id === targetId);
    if (!source || !target) throw new Error('Incident no trobat.');
    let movedCount = 0;
    for (const s of state.sightings) {
      if (s.incident_id === sourceId) {
        s.incident_id = targetId;
        movedCount++;
      }
    }
    const mergeNote = `[Demo] Fusionat amb ${source.code} (${source.title}).`;
    target.notes = target.notes ? `${target.notes}\n${mergeNote}` : mergeNote;
    state.incidents = state.incidents.filter((i) => i.id !== sourceId);
    this.logDemoAudit(targetId, null, 'INCIDENT_MERGED', {
      source_code: source.code,
      moved_sightings: movedCount
    });
    state.selectedIncidentId = targetId;
    recomputeAllTriangulations();
    notifyState('incident_merged');
    return { movedCount, targetCode: target.code, sourceCode: source.code };
  }

  async discardSighting(sightingId) {
    const s = state.sightings.find((x) => x.id === sightingId);
    if (!s) return;
    await this.applySightingLocal({ ...s, incident_id: null, validation_status: 'descartada' });
  }

  async discardAllUnassignedSightings() {
    const targets = getUnassignedSightings();
    for (const s of targets) {
      s.validation_status = 'descartada';
      s.incident_id = null;
    }
    recomputeAllTriangulations();
    notifyState('unassigned_discarded');
    return targets.length;
  }

  async deleteIncident(incidentId) {
    state.incidents = state.incidents.filter((i) => i.id !== incidentId);
    for (const s of state.sightings) {
      if (s.incident_id === incidentId) {
        s.incident_id = null;
        s.validation_status = 'descartada';
      }
    }
    if (state.selectedIncidentId === incidentId) {
      state.selectedIncidentId = state.incidents[0]?.id || null;
    }
    recomputeAllTriangulations();
    notifyState('incident_deleted');
  }

  async getIncidentAuditLog(incidentId) {
    if (!incidentId) return [];
    return this.auditLog
      .filter((e) => e.incident_id === incidentId)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  }

  async pushIncident(incident) {
    const record = {
      id: incident.id || generateUuid(),
      code: incident.code || generateNextIncidentCode(state.incidents, 'DEMO'),
      title: incident.title || 'Nova columna demo',
      sectorId: incident.sectorId || 'METRO_NORD',
      comarca: incident.comarca || 'Vallès Occidental',
      status: incident.status || 'detectat',
      assigned_unit: incident.assigned_unit || '',
      notes: incident.notes || '',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    await this.applyIncidentLocal(record);
    return record;
  }

  async pushSighting(sighting) {
    const isCitizen = sighting.observer_role === 'citizen';
    const record = {
      id: sighting.id || generateUuid(),
      incident_id: sighting.incident_id || null,
      observer_callsign: sighting.observer_callsign || (isCitizen ? 'CIUTADA' : 'AGENT'),
      observer_role: sighting.observer_role || 'pvi',
      origin_utm_x: sighting.origin_utm_x,
      origin_utm_y: sighting.origin_utm_y,
      origin_lat: sighting.origin_lat,
      origin_lon: sighting.origin_lon,
      gps_accuracy_m: sighting.gps_accuracy_m ?? 10,
      azimuth_magnetic_deg: sighting.azimuth_magnetic_deg,
      declination_deg: sighting.declination_deg ?? state.declinationDeg,
      convergence_deg: sighting.convergence_deg ?? 0,
      azimuth_grid_deg: sighting.azimuth_grid_deg,
      angular_sigma_deg: sighting.angular_sigma_deg ?? (isCitizen ? 6.0 : 3.0),
      validation_status: sighting.validation_status || (isCitizen ? 'pendent' : 'validada'),
      weight_multiplier: sighting.weight_multiplier ?? 1.0,
      force_include: Boolean(sighting.force_include),
      smoke_cant: sighting.smoke_cant || {},
      photo_data: sighting.photo_data || null,
      captured_at: sighting.captured_at || new Date().toISOString(),
      synced_at: new Date().toISOString()
    };
    if (!record.incident_id) {
      state.lastIncomingSightingTs = Date.now();
      try {
        audioAlert.playIncomingSightingTone();
      } catch {}
    }
    await this.applySightingLocal(record);
    return record;
  }

  async flushOutbox() {
    return 0;
  }
}

const realAdapter = hasSupabaseCredentials() ? new SupabaseAdapter() : new SimulatorAdapter();
const demoSandbox = new DemoSandboxAdapter();

export const syncService = new Proxy(realAdapter, {
  get(target, prop) {
    if (prop === 'enterDemoSandbox') {
      return (payload) => demoSandbox.enter(target, payload);
    }
    if (prop === 'reloadDemoSandbox') {
      return (payload) => demoSandbox.loadPayload(payload);
    }
    if (prop === 'exitDemoSandbox') {
      return () => demoSandbox.exit(target);
    }
    if (prop === 'mode') {
      return target.mode;
    }
    const active = state.demoMode && prop in demoSandbox ? demoSandbox : target;
    const value = active[prop];
    return typeof value === 'function' ? value.bind(active) : value;
  }
});

