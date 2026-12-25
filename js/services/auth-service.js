/**
 * @fileoverview Gestió de sessió Supabase i control d'accés diferenciat per portal (Coordinació vs
 * Vigilant / Agent), amb compte individual per agent i neteja segura en tancar sessió.
 * @project Guaita31T
 * @module services/auth-service
 * @version 3.5.0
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

export const PASSWORD_POLICY_HINT =
  'Mínim 8 caràcters: ha d’incloure majúscules (A-Z), minúscules (a-z), números (0-9) i signes (!@#$%…).';

export function validatePasswordStrength(rawPassword) {
  const pwd = String(rawPassword || '').trim();
  const checks = {
    minLength: pwd.length >= 8,
    upper: /[A-Z]/.test(pwd),
    lower: /[a-z]/.test(pwd),
    digit: /[0-9]/.test(pwd),
    symbol: /[^A-Za-z0-9\s]/.test(pwd)
  };
  const valid = checks.minLength && checks.upper && checks.lower && checks.digit && checks.symbol;
  const missing = [];
  if (!checks.minLength) missing.push('mínim 8 caràcters');
  if (!checks.upper) missing.push('majúscules (A-Z)');
  if (!checks.lower) missing.push('minúscules (a-z)');
  if (!checks.digit) missing.push('números (0-9)');
  if (!checks.symbol) missing.push('signes (!@#$%…)');
  return {
    valid,
    checks,
    message: valid
      ? ''
      : `La contrasenya no compleix els requisits: falta ${missing.join(', ')}.`
  };
}

export function formatAuthErrorMessage(err) {
  const raw = String(err?.message || err || '').trim();
  if (!raw) return 'Error d’autenticació.';
  if (/password should contain at least one character of each|weak.?password/i.test(raw)) {
    return 'Contrasenya massa feble. Ha de tenir mínim 8 caràcters i incloure majúscules (A-Z), minúscules (a-z), números (0-9) i signes (!@#$%…).';
  }
  if (/new password should be different from the old password/i.test(raw)) {
    return 'La nova contrasenya ha de ser diferent de l’anterior.';
  }
  if (/invalid login credentials/i.test(raw)) {
    return 'Correu o contrasenya incorrectes.';
  }
  if (/email rate limit exceeded/i.test(raw)) {
    return 'Massa enviaments de correu seguits. Espera uns minuts i torna-ho a provar.';
  }
  return raw;
}

export function getAppRedirectUrl() {
  if (typeof window === 'undefined') return '';
  return `${window.location.origin}${window.location.pathname}`;
}

function cleanAuthCallbackUrl() {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  const url = new URL(window.location.href);
  ['code', 'token_hash', 'type', 'error', 'error_code', 'error_description'].forEach((k) =>
    url.searchParams.delete(k)
  );
  url.hash = '';
  const cleanHref = `${url.origin}${url.pathname}${url.search}`;
  window.history.replaceState({}, document.title, cleanHref);
}

export const authService = {
  user: null,
  profile: null,
  pendingPasswordSetupType: null, // 'invite' | 'recovery' | null
  authCallbackError: null,
  sessionRevokedNotice: null,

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

    // 1. Inspeccionar si venim d'un enllaç d'invitació ('invite') o restabliment ('recovery')
    let tokenHashFromUrl = null;
    let otpTypeFromUrl = null;
    if (typeof window !== 'undefined') {
      const searchParams = new URLSearchParams(window.location.search);
      const hashRaw = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash;
      const hashParams = new URLSearchParams(hashRaw);

      const errCode = hashParams.get('error_code') || searchParams.get('error_code');
      const errDesc = hashParams.get('error_description') || searchParams.get('error_description');
      if (errCode || errDesc) {
        this.authCallbackError =
          errCode === 'otp_expired'
            ? "Aquest enllaç de benvinguda ha caducat o ja s'ha utilitzat. Demana a Coordinació un nou enllaç o fes servir «Has oblidat la contrasenya?»."
            : decodeURIComponent(String(errDesc || errCode || 'Enllaç d’autenticació invàlid.')).replace(/\+/g, ' ');
        cleanAuthCallbackUrl();
      }

      const cbType = (hashParams.get('type') || searchParams.get('type') || '').toLowerCase();
      if (cbType === 'invite' || cbType === 'recovery') {
        this.pendingPasswordSetupType = cbType;
      }
      tokenHashFromUrl = searchParams.get('token_hash');
      otpTypeFromUrl = cbType;
    }

    try {
      if (tokenHashFromUrl && (otpTypeFromUrl === 'invite' || otpTypeFromUrl === 'recovery')) {
        const { data: otpData, error: otpErr } = await sb.auth.verifyOtp({
          token_hash: tokenHashFromUrl,
          type: otpTypeFromUrl
        });
        if (otpErr) {
          this.pendingPasswordSetupType = null;
          this.authCallbackError =
            "Aquest enllaç de benvinguda ha caducat o ja s'ha utilitzat. Demana a Coordinació un nou enllaç.";
        } else if (otpData?.session?.user) {
          this.user = otpData.session.user;
          await this.loadProfile();
        }
        cleanAuthCallbackUrl();
      } else {
        const { data } = await sb.auth.getSession();
        if (data?.session?.user) {
          this.user = data.session.user;
          await this.loadProfile();
          if (this.pendingPasswordSetupType) {
            cleanAuthCallbackUrl();
          }
        }
      }
    } catch (err) {
      console.warn('[Auth] Error recuperant sessió local:', err?.message || err);
    }

    sb.auth.onAuthStateChange(async (event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        this.pendingPasswordSetupType = 'recovery';
      }
      const nextUser = session?.user || null;
      const sameUserLoaded = Boolean(
        nextUser && this.profile && this.profile.id === nextUser.id
      );

      this.user = nextUser;
      if (!sameUserLoaded) {
        this.profile = null;
      }

      if (this.user) {
        // Evitem esborrar this.profile en INITIAL_SESSION o TOKEN_REFRESHED del mateix usuari
        // (causava una condició de cursa que avortava pullRemoteSnapshot() i subscribeRealtime()).
        if (event === 'INITIAL_SESSION' && sameUserLoaded) {
          if (this.pendingPasswordSetupType) {
            cleanAuthCallbackUrl();
            notifyState('password_setup_required');
          }
          return;
        }
        if (event === 'TOKEN_REFRESHED' && sameUserLoaded) {
          return;
        }

        await this.loadProfile();
        if (this.pendingPasswordSetupType) {
          cleanAuthCallbackUrl();
        }
        notifyState(
          this.pendingPasswordSetupType
            ? 'password_setup_required'
            : event === 'SIGNED_IN'
              ? 'auth_signed_in'
              : 'auth_changed'
        );
      } else {
        this.profile = null;
        this.pendingPasswordSetupType = null;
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
   * - Portal 'agent': accepta agents individuals i ADF ('pvi', 'tower', 'park_ranger', 'adf') i bloqueja 'coord'
   *   o redirigeix segons el seu perfil oficial.
   */
  async signIn(email, password, expectedPortal = 'any') {
    const sb = getSupabaseClient();
    if (!sb) throw new Error('Supabase no està configurat.');

    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw new Error(formatAuthErrorMessage(error));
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
    this.pendingPasswordSetupType = null;
    state.demoMode = false;
    state.incidents = [];
    state.sightings = [];
    state.profiles = [];
    state.selectedIncidentId = null;
    await offlineStorage.saveMeta('cached_auth_profile', null).catch(() => {});
    await offlineStorage.clearOperationalData();
    state.offlineQueueCount = 0;
    notifyState('auth_signed_out');
  },

  async forceRevokeSession(reason = 'La teva sessió s’ha tancat perquè Coordinació ha modificat o desactivat els teus permisos.') {
    this.sessionRevokedNotice = reason;
    await this.signOut();
  },

  needsPasswordSetup() {
    return Boolean(this.user && this.pendingPasswordSetupType);
  },

  async completePasswordSetup(newPassword) {
    const sb = getSupabaseClient();
    if (!sb || !this.user) {
      throw new Error('No hi ha cap sessió d’activació oberta. Torna a obrir l’enllaç del correu.');
    }
    const cleanPass = String(newPassword || '').trim();
    const strength = validatePasswordStrength(cleanPass);
    if (!strength.valid) {
      throw new Error(strength.message);
    }
    const { error } = await sb.auth.updateUser({ password: cleanPass });
    if (error) throw new Error(formatAuthErrorMessage(error));

    this.pendingPasswordSetupType = null;
    cleanAuthCallbackUrl();
    const profile = await this.loadProfile();
    if (!profile || !profile.is_active) {
      await sb.auth.signOut();
      this.user = null;
      this.profile = null;
      throw new Error('Contrasenya desada, però aquest compte està desactivat a public.profiles.');
    }
    notifyState('auth_signed_in');
    return profile;
  },

  async requestPasswordReset(email) {
    const sb = getSupabaseClient();
    if (!sb) throw new Error('Supabase no està configurat.');
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Introdueix una adreça de correu electrònic vàlida.');
    }
    const redirectTo = getAppRedirectUrl();
    const { error } = await sb.auth.resetPasswordForEmail(
      cleanEmail,
      redirectTo ? { redirectTo } : undefined
    );
    if (error) throw new Error(formatAuthErrorMessage(error));
    return true;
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
      park_ranger: 'Guarda de Parc',
      adf: 'ADF'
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
