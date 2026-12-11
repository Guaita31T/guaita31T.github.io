/**
 * @fileoverview Gestió de sessió Supabase per a perfils professionals (Coordinació, Torres,
 * PVI, Guardes) i generació de device_hash anònim per al control anti-spam ciutadà.
 * @project Guaita31T
 * @module services/auth-service
 * @version 2.0.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { SUPABASE_CONFIG, hasSupabaseCredentials } from '../config/supabase-config.js';
import { state, notifyState } from '../core/state.js';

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

  async init() {
    const sb = getSupabaseClient();
    if (!sb) return null;

    const { data } = await sb.auth.getSession();
    if (data?.session?.user) {
      this.user = data.session.user;
      await this.loadProfile();
    }

    sb.auth.onAuthStateChange(async (_event, session) => {
      this.user = session?.user || null;
      this.profile = null;
      if (this.user) await this.loadProfile();
      notifyState('auth_changed');
    });

    return this.profile;
  },

  async loadProfile() {
    const sb = getSupabaseClient();
    if (!sb || !this.user) return null;

    const { data, error } = await sb
      .from('profiles')
      .select('id, callsign, role, sector_id, default_tower_id, is_active')
      .eq('id', this.user.id)
      .single();

    if (!error && data) {
      this.profile = data;
      state.fieldProfile.callsign = data.callsign;
      state.fieldProfile.observerRole = data.role === 'coord' ? 'pvi' : data.role;
      state.fieldProfile.sectorId = data.sector_id;
    }
    return this.profile;
  },

  async signIn(email, password) {
    const sb = getSupabaseClient();
    if (!sb) throw new Error('Supabase no està configurat.');
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    this.user = data.user;
    await this.loadProfile();
    notifyState('auth_signed_in');
    return this.profile;
  },

  async signOut() {
    const sb = getSupabaseClient();
    if (!sb) return;
    await sb.auth.signOut();
    this.user = null;
    this.profile = null;
    notifyState('auth_signed_out');
  },

  isAuthenticatedStaff() {
    return Boolean(this.profile && this.profile.is_active && this.profile.role !== 'citizen');
  },

  isCoordinator() {
    return Boolean(this.profile && this.profile.is_active && this.profile.role === 'coord');
  }
};
