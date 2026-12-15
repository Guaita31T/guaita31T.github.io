/**
 * @fileoverview Gestió de sessió Supabase i control d'accés diferenciat per portal (Coordinació vs
 * Vigilant / Agent), amb compte individual per agent i neteja segura en tancar sessió.
 * @project Guaita31T
 * @module services/auth-service
 * @version 3.3.7
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { SUPABASE_CONFIG, FEATURE_FLAGS, hasSupabaseCredentials } from '../config/supabase-config.js';
import { state, notifyState, isCitizenPortalActive } from '../core/state.js';
import { offlineStorage } from './storage-offline.js';

let client = null;

export function getSupabaseClient() {
  if (client) return client;
  if (!hasSupabaseCredentials()) return null;
  client = window.supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true
    }
  });
  return client;
}

export function getOrCreateCitizenDeviceHash() {
  const key = 'guaita31t_device_hash';
  let hash = localStorage.getItem(key);
  if (!hash) {
    const raw = `${Date.now()}-${Math.random().toString(36).slice(2)}-${navigator.userAgent.length}`;
    hash = btoa(raw).replace(/[^a-zA-Z0-9]/g, '').slice(0, 24);
    localStorage.setItem(key, hash);
  }
  return hash;
}

export const authService = {
  user: null,
  profile: null,

  applyProfileToState(data) {
    if (!data) return null;
    this.profile = data;
    state.fieldProfile.callsign = data.callsign;
    state.fieldProfile.observerRole = data.role === 'coord' ? 'pvi' : data.role;
    state.fieldProfile.sectorId = data.sector_id;
    state.fieldProfile.towerId = data.default_tower_id || null;
    return this.profile;
  },

  async init() {
    const sb = getSupabaseClient();
    if (!sb) return null;

    try {
      const { data } = await sb.auth.getSession();
      if (data?.session?.user) {
        this.user = data.session.user;
        await this.loadProfile();
      }
    } catch (err) {
      console.warn('[Auth] Error recuperant sessió local:', err?.message || err);
    }

    sb.auth.onAuthStateChange(async (event, session) => {
      this.user = session?.user || null;
      this.profile = null;
      if (this.user) {
        await this.loadProfile();
        notifyState(event === 'SIGNED_IN' ? 'auth_signed_in' : 'auth_changed');
      } else {
        state.demoMode = false;
        state.incidents = [];
        state.sightings = [];
        state.selectedIncidentId = null;
        await offlineStorage.saveMeta('cached_auth_profile', null).catch(() => {});
        notifyState('auth_signed_out');
      }
    });

    return this.profile;
  },

  async loadProfile() {
    const sb = getSupabaseClient();
    if (!sb || !this.user) return null;

    const restoreCachedProfile = async () => {
      try {
        const cached = await offlineStorage.getMeta('cached_auth_profile');
        if (cached && cached.id === this.user.id) {
          return this.applyProfileToState(cached);
        }
      } catch {}
      return null;
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return restoreCachedProfile();
    }

    try {
      let { data, error } = await sb
        .from('profiles')
        .select('id, callsign, role, sector_id, default_tower_id, is_active, is_admin')
        .eq('id', this.user.id)
        .single();

      // Compatibilitat automàtica si encara no s'ha executat 07_app_settings_portal_control.sql
      if (error && /is_admin/i.test(error.message || '')) {
        const fb = await sb
          .from('profiles')
          .select('id, callsign, role, sector_id, default_tower_id, is_active')
          .eq('id', this.user.id)
          .single();
        data = fb.data ? { ...fb.data, is_admin: false } : null;
        error = fb.error;
      }

      if (!error && data) {
        const normalized = { ...data, is_admin: Boolean(data.is_admin) };
        await offlineStorage.saveMeta('cached_auth_profile', normalized).catch(() => {});
        return this.applyProfileToState(normalized);
      }
    } catch (err) {
      console.warn('[Auth] Perfil no accessible per xarxa, usant cau local:', err?.message || err);
    }

    return restoreCachedProfile();
  },

  /**
   * Inicia sessió validant el portal seleccionat ('coord' o 'agent').
   * - Portal 'coord': exigeix estrictament role === 'coord'.
   * - Portal 'agent': accepta agents individuals ('pvi', 'tower', 'park_ranger') i bloqueja 'coord'
   *   o redirigeix segons el seu perfil oficial.
   */
  async signIn(email, password, expectedPortal = 'any') {
    const sb = getSupabaseClient();
    if (!sb) throw new Error('Supabase no està configurat.');

    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    this.user = data.user;

    const profile = await this.loadProfile();
    if (!profile || !profile.is_active) {
      await sb.auth.signOut();
      this.user = null;
      this.profile = null;
      throw new Error('Aquest usuari no té un perfil operatiu actiu assignat a public.profiles.');
    }

    if (expectedPortal === 'coord' && profile.role !== 'coord') {
      await sb.auth.signOut();
      this.user = null;
      this.profile = null;
      throw new Error('Aquest compte és de Vigilant / Agent. Entra pel botó "Accés Agent".');
    }

    if (expectedPortal === 'agent' && profile.role === 'coord') {
      await sb.auth.signOut();
      this.user = null;
      this.profile = null;
      throw new Error('Aquest compte és de Coordinació. Entra pel botó "Accés Coordinació".');
    }

    notifyState('auth_signed_in');
    return this.profile;
  },

  async signOut() {
    const sb = getSupabaseClient();
    if (sb) {
      try {
        await sb.auth.signOut();
      } catch {}
    }
    this.user = null;
    this.profile = null;
    state.demoMode = false;
    state.incidents = [];
    state.sightings = [];
    state.selectedIncidentId = null;
    await offlineStorage.saveMeta('cached_auth_profile', null).catch(() => {});
    await offlineStorage.clearOperationalData();
    state.offlineQueueCount = 0;
    notifyState('auth_signed_out');
  },

  isAuthenticatedStaff() {
    return Boolean(this.profile && this.profile.is_active && this.profile.role !== 'citizen');
  },

  isCoordinator() {
    return Boolean(this.profile && this.profile.is_active && this.profile.role === 'coord');
  },

  isSpecialCoordinator(syncMode = 'supabase') {
    if (state.demoMode || syncMode === 'simulator') return true;
    return Boolean(this.isCoordinator() && this.profile?.is_admin === true);
  },

  getRoleDisplayName() {
    if (!this.profile) return isCitizenPortalActive() ? 'Ciutadà' : 'No autenticat';
    if (this.profile.role === 'coord' && this.profile.is_admin) {
      return 'Coordinació Especial';
    }
    const map = {
      coord: 'Coordinació',
      pvi: 'Vigilant / Agent',
      tower: 'Torre / Guaita',
      park_ranger: 'Guarda de Parc'
    };
    return map[this.profile.role] || this.profile.role;
  },

  getAllowedViews(syncMode) {
    const portalOpen = isCitizenPortalActive();
    if (state.demoMode) return ['coord', 'field', 'citizen'];
    if (syncMode === 'simulator') return portalOpen ? ['coord', 'field', 'citizen'] : ['coord', 'field'];
    if (!this.isAuthenticatedStaff()) {
      return portalOpen ? ['citizen'] : ['restricted'];
    }
    if (this.isCoordinator()) return ['coord'];
    return ['field'];
  },

  getDefaultView(syncMode) {
    const portalOpen = isCitizenPortalActive();
    if (syncMode === 'simulator') return 'coord';
    if (!this.isAuthenticatedStaff()) {
      return portalOpen ? 'citizen' : 'restricted';
    }
    if (this.isCoordinator()) return 'coord';
    return 'field';
  }
};
