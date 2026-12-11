/**
 * @fileoverview Capa de sincronització desacoblada (Adapter Pattern):
 * SimulatorAdapter (BroadcastChannel + IndexedDB per demos en directe i offline)
 * preparat per connectar SupabaseAdapter a la Fase 3 sense modificar la UI.
 * @project Guaita31T
 * @module services/sync-service
 * @version 1.0.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { state, recomputeAllTriangulations, notifyState, generateUuid } from '../core/state.js';
import { offlineStorage } from './storage-offline.js';

const CHANNEL_NAME = 'guaita31t_realtime_bus';

class SimulatorAdapter {
  constructor() {
    this.channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;
    if (this.channel) {
      this.channel.onmessage = (ev) => this.handleRemoteEvent(ev.data);
    }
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

  broadcast(type, payload) {
    if (this.channel && navigator.onLine) {
      this.channel.postMessage({ type, payload, sentAt: Date.now() });
    }
  }

  async handleRemoteEvent(msg) {
    if (!msg || !msg.type) return;
    if (msg.type === 'UPSERT_INCIDENT') {
      await this.applyIncidentLocal(msg.payload, false);
    } else if (msg.type === 'UPSERT_SIGHTING') {
      await this.applySightingLocal(msg.payload, false);
    } else if (msg.type === 'RESET_DEMO') {
      await this.bootstrap();
    }
  }

  async applyIncidentLocal(incident, shouldBroadcast = true) {
    const idx = state.incidents.findIndex((i) => i.id === incident.id);
    if (idx >= 0) {
      state.incidents[idx] = { ...state.incidents[idx], ...incident, updated_at: new Date().toISOString() };
    } else {
      state.incidents.unshift(incident);
    }
    await offlineStorage.saveIncident(state.incidents[idx >= 0 ? idx : 0]);
    recomputeAllTriangulations();
    notifyState('incident_updated');
    if (shouldBroadcast) this.broadcast('UPSERT_INCIDENT', incident);
  }

  async applySightingLocal(sighting, shouldBroadcast = true) {
    const idx = state.sightings.findIndex((s) => s.id === sighting.id);
    if (idx >= 0) {
      state.sightings[idx] = { ...state.sightings[idx], ...sighting };
    } else {
      state.sightings.unshift(sighting);
    }
    await offlineStorage.saveSighting(state.sightings[idx >= 0 ? idx : 0]);
    recomputeAllTriangulations();
    notifyState('sighting_updated');
    if (shouldBroadcast) this.broadcast('UPSERT_SIGHTING', sighting);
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
      observer_callsign: sighting.observer_callsign || (isCitizen ? 'CIUTADA' : 'UNITAT'),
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
        const updated = { ...item.payload, synced_at: new Date().toISOString() };
        await this.applySightingLocal(updated, true);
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

export const syncService = new SimulatorAdapter();
