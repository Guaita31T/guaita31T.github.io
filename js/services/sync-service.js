/**
 * @fileoverview Capa de sincronització desacoblada v2.5.0:
 * - SimulatorAdapter: BroadcastChannel + IndexedDB + auditoria local.
 * - SupabaseAdapter: PostgreSQL + Supabase Realtime + Storage privat + auditoria forense SQL.
 * - Gestió neta de descarts individuals/massius, eliminació sense retorn de visuals i avís acústic.
 * @project Guaita31T
 * @module services/sync-service
 * @version 2.5.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import {
  state,
  recomputeAllTriangulations,
  notifyState,
  generateUuid,
  getUnassignedSightings
} from '../core/state.js';
import { offlineStorage } from './storage-offline.js';
import { SUPABASE_CONFIG, hasSupabaseCredentials } from '../config/supabase-config.js';
import { getSupabaseClient, authService, getOrCreateCitizenDeviceHash } from './auth-service.js';
import { audioAlert } from './audio-alert.js';

const CHANNEL_NAME = 'guaita31t_realtime_bus';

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
      actor_callsign: 'CECAT (Simulador)',
      action,
      payload_diff: payloadDiff,
      created_at: new Date().toISOString()
    });
  }

  async bootstrap() {
    const [incidents, sightings, outbox, savedTheme, savedDecl] = await Promise.all([
      offlineStorage.getAllIncidents(),
      offlineStorage.getAllSightings(),
      offlineStorage.getOutbox(),
      offlineStorage.getMeta('theme'),
      offlineStorage.getMeta('declinationDeg')
    ]);

    state.incidents = incidents.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    state.sightings = sightings.sort((a, b) => new Date(b.captured_at) - new Date(a.captured_at));
    state.offlineQueueCount = outbox.length;
    if (savedTheme) state.theme = savedTheme;
    if (savedDecl != null) state.declinationDeg = Number(savedDecl);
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
    if (msg.type === 'RESET_DEMO') await this.bootstrap();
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
    // Marquem les visuals associades com a descartades perquè no tornin a la safata pendent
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
      code: incident.code || `G31T-${new Date().getFullYear()}-${String(state.incidents.length + 1).padStart(4, '0')}`,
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

  async resolveSignedPhoto(photoPath) {
    if (!photoPath) return null;
    if (photoPath.startsWith('data:') || photoPath.startsWith('http')) return photoPath;
    const sb = getSupabaseClient();
    const { data } = await sb.storage
      .from(SUPABASE_CONFIG.photoBucket)
      .createSignedUrl(photoPath, SUPABASE_CONFIG.signedUrlTtlSeconds);
    return data?.signedUrl || null;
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

  async bootstrap() {
    const [savedTheme, savedDecl, outbox] = await Promise.all([
      offlineStorage.getMeta('theme'),
      offlineStorage.getMeta('declinationDeg'),
      offlineStorage.getOutbox()
    ]);
    if (savedTheme) state.theme = savedTheme;
    if (savedDecl != null) state.declinationDeg = Number(savedDecl);
    state.offlineQueueCount = outbox.length;

    await authService.init();

    if (!authService.isAuthenticatedStaff()) {
      state.incidents = [];
      state.sightings = [];
      state.selectedIncidentId = null;
      notifyState('bootstrap');
      return;
    }

    if (!navigator.onLine) {
      const [localInc, localSights] = await Promise.all([
        offlineStorage.getAllIncidents(),
        offlineStorage.getAllSightings()
      ]);
      state.incidents = localInc;
      state.sightings = localSights;
      recomputeAllTriangulations();
      notifyState('bootstrap');
      return;
    }

    await this.pullRemoteSnapshot();
    this.subscribeRealtime();
  }

  async pullRemoteSnapshot() {
    const sb = getSupabaseClient();
    if (!sb || !authService.isAuthenticatedStaff()) return;

    const [{ data: incRows }, { data: sightRows }] = await Promise.all([
      sb.from('incidents').select('*').order('created_at', { ascending: false }).limit(100),
      sb.from('sightings').select('*').order('captured_at', { ascending: false }).limit(400)
    ]);

    state.incidents = (incRows || []).map((r) => this.dbToUiIncident(r));
    state.sightings = await Promise.all((sightRows || []).map((r) => this.hydrateSighting(r)));

    if (!state.selectedIncidentId && state.incidents.length > 0) {
      state.selectedIncidentId = state.incidents[0].id;
    }

    await Promise.all([
      ...state.incidents.map((i) => offlineStorage.saveIncident(i)),
      ...state.sightings.map((s) => offlineStorage.saveSighting(s))
    ]);

    recomputeAllTriangulations();
    notifyState('supabase_snapshot');
  }

  subscribeRealtime() {
    const sb = getSupabaseClient();
    if (!sb || !authService.isAuthenticatedStaff()) return;
    if (this.realtimeChannel) sb.removeChannel(this.realtimeChannel);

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
        const s = await this.hydrateSighting(payload.new);
        const idx = state.sightings.findIndex((x) => x.id === s.id);
        const isNew = idx < 0;
        if (idx >= 0) state.sightings[idx] = { ...state.sightings[idx], ...s };
        else state.sightings.unshift(s);
        await offlineStorage.saveSighting(s);
        recomputeAllTriangulations();
        triggerIncomingAlert(isNew && payload.eventType === 'INSERT');
        notifyState('rt_sighting');
      })
      .subscribe();
  }

  disconnectRealtime() {
    const sb = getSupabaseClient();
    if (sb && this.realtimeChannel) {
      sb.removeChannel(this.realtimeChannel);
      this.realtimeChannel = null;
    }
  }

  broadcast() {}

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
      // 1. Primer arxivem/descartem les visuals associades perquè no tornin a la safata pendent
      const { error: sightErr } = await sb
        .from('sightings')
        .update({ validation_status: 'descartada', incident_id: null })
        .eq('incident_id', incidentId);
      if (sightErr) throw sightErr;

      // 2. Eliminem l'incident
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

    // Carreguem un cop el mapa d'indicatius per mostrar noms llegibles en lloc d'UUIDs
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
      await sb
        .from('sightings')
        .update({
          incident_id: sighting.incident_id,
          validation_status: sighting.validation_status,
          weight_multiplier: sighting.weight_multiplier,
          force_include: Boolean(sighting.force_include)
        })
        .eq('id', sighting.id);
    }
  }

  async pushIncident(incident) {
    const record = {
      id: incident.id || generateUuid(),
      code: incident.code || `G31T-${new Date().getFullYear()}-${String(state.incidents.length + 1).padStart(4, '0')}`,
      title: incident.title || 'Nova columna de fum',
      sectorId: incident.sectorId || 'METRO_NORD',
      comarca: incident.comarca || 'Vallès Occidental',
      status: incident.status || 'detectat',
      assigned_unit: incident.assigned_unit || '',
      notes: incident.notes || '',
      created_at: new Date().toISOString(),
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
    const dbRow = { ...this.uiToDbIncident(record), created_by: authService.user?.id || null };
    const { error } = await sb.from('incidents').insert(dbRow);
    if (error) throw error;

    if (!state.incidents.some((i) => i.id === record.id)) {
      state.incidents.unshift(record);
      await offlineStorage.saveIncident(record);
      recomputeAllTriangulations();
      notifyState('incident_inserted');
    }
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

    const { error } = await sb.from('sightings').insert({ ...dbPayload, photo_path: photoPath });
    if (error) {
      if (error.message?.includes('RATE_LIMIT_EXCEEDED')) {
        throw new Error('Control anti-spam del servidor: espera 60 segons abans d’enviar un altre avís.');
      }
      throw error;
    }

    if (!isCitizen && !state.sightings.some((s) => s.id === record.id)) {
      state.sightings.unshift(record);
      await offlineStorage.saveSighting(record);
      recomputeAllTriangulations();
      notifyState('sighting_inserted');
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

export const syncService = hasSupabaseCredentials() ? new SupabaseAdapter() : new SimulatorAdapter();
