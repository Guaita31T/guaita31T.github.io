/**
 * @fileoverview Supabase Edge Function (Deno) per a la gestió completa d'altes, baixes,
 * restabliment de contrasenyes i importació massiva CSV d'usuaris operatius sense entrar
 * a la consola de Supabase.
 *
 * Seguretat (RBAC estricte):
 * - Exigeix JWT vàlid (`Authorization: Bearer <access_token>`).
 * - Comprova a `public.profiles` que el sol·licitant té `role = 'coord'` i `is_active = true`.
 * - Mai permet que un coordinador es desactivi a si mateix en una baixa massiva.
 *
 * Integració corporativa (Diputació / Entorns SSO):
 * - Per a integració amb Microsoft Entra ID (Azure AD), Active Directory o Keycloak,
 *   Supabase Auth admet proveïdors SAML 2.0 / OIDC natius; els comptes SSO es vinculen
 *   directament a `public.profiles` mantenint la mateixa matriu RLS.
 *
 * Desplegament (CLI o des de Supabase Dashboard -> Edge Functions -> Via Editor):
 *   supabase functions deploy manage-staff-users --no-verify-jwt
 *   (La funció verifica internament el JWT amb sbAdmin.auth.getUser(jwt) i exigeix role='coord'.)
 *
 * @project Guaita31T
 * @version 3.5.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const VALID_STAFF_ROLES = new Set(['coord', 'pvi', 'tower', 'park_ranger', 'adf']);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_BULK_ROWS = 100;

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8'
    }
  });
}

function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function normalizeCallsign(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toUpperCase().slice(0, 32) : '';
}

function normalizeRole(raw: unknown): string {
  const r = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return VALID_STAFF_ROLES.has(r) ? r : '';
}

function normalizeSector(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim().toUpperCase().slice(0, 40) : '';
  return s || 'METRO_NORD';
}

function getRoleDisplayLabel(role: string): string {
  const labels: Record<string, string> = {
    coord: 'Coordinació / Sala de Control',
    pvi: 'Vigilant / Agent PVI',
    tower: 'Torre / Punt de Guaita',
    park_ranger: 'Guarda de Parc Natural',
    adf: 'ADF (Agrupació de Defensa Forestal)'
  };
  return labels[role] || role;
}

function getSectorDisplayLabel(sectorId: string): string {
  const sectors: Record<string, string> = {
    METRO_NORD: 'Metropolità Nord',
    METRO_SUD: 'Metropolità Sud',
    CAT_CENTRAL: 'Catalunya Central'
  };
  return sectors[sectorId] || sectorId;
}

function sanitizeRedirectUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return undefined;
  }
}

function generateTempPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*';
  const alphabet = upper + lower + digits + symbols;
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const chars = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length]
  ];
  for (let i = 4; i < 14; i++) {
    chars.push(alphabet[bytes[i] % alphabet.length]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = bytes[(i + 2) % bytes.length] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function translateAuthError(rawMsg?: string): string {
  const msg = String(rawMsg || '').trim();
  if (!msg) return 'Error a Supabase Auth.';
  if (/password should contain at least one character of each|weak.?password/i.test(msg)) {
    return 'Contrasenya massa feble: cal mínim 8 caràcters amb majúscules (A-Z), minúscules (a-z), números (0-9) i signes (!@#$%…).';
  }
  return msg;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'METHOD_NOT_ALLOWED', message: 'Només s’accepten peticions POST.' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'SERVER_MISCONFIGURED', message: 'Configuració del servidor incompleta.' }, 500);
  }

  const authHeader = req.headers.get('Authorization') || '';
  const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) {
    return jsonResponse({ error: 'UNAUTHORIZED', message: 'Cal sessió autenticada de Coordinació.' }, 401);
  }

  const sbAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  // 1. Verificar identitat i rol 'coord' actiu del sol·licitant
  const { data: userData, error: userErr } = await sbAdmin.auth.getUser(jwt);
  if (userErr || !userData?.user) {
    return jsonResponse({ error: 'UNAUTHORIZED', message: 'Sessió invàlida o caducada.' }, 401);
  }
  const callerId = userData.user.id;

  let callerProfile: { id: string; role: string; is_active: boolean; callsign: string; is_admin?: boolean } | null = null;
  let profErr: { message?: string } | null = null;
  const profRes = await sbAdmin
    .from('profiles')
    .select('id, role, is_active, callsign, is_admin')
    .eq('id', callerId)
    .single();

  if (profRes.error && /is_admin/i.test(profRes.error.message || '')) {
    const fallbackRes = await sbAdmin
      .from('profiles')
      .select('id, role, is_active, callsign')
      .eq('id', callerId)
      .single();
    callerProfile = fallbackRes.data ? { ...fallbackRes.data, is_admin: false } : null;
    profErr = fallbackRes.error;
  } else {
    callerProfile = profRes.data;
    profErr = profRes.error;
  }

  if (profErr || !callerProfile || !callerProfile.is_active || callerProfile.role !== 'coord') {
    return jsonResponse(
      { error: 'FORBIDDEN', message: 'Només els comptes actius de Coordinació poden gestionar usuaris.' },
      403
    );
  }
  const callerIsSpecial = Boolean(callerProfile.is_admin);

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse({ error: 'INVALID_JSON', message: 'Cos JSON invàlid.' }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'INVALID_JSON', message: 'No s’ha pogut llegir el cos JSON.' }, 400);
  }

  const action = String(body.action || '').trim();

  // Helper per cercar usuari existent per correu dins auth.users
  const listAllAuthUsersByEmail = async (): Promise<Map<string, string>> => {
    const emailMap = new Map<string, string>();
    let page = 1;
    while (page <= 10) {
      const { data, error } = await sbAdmin.auth.admin.listUsers({ page, perPage: 200 });
      if (error || !data?.users?.length) break;
      for (const u of data.users) {
        if (u.email) emailMap.set(u.email.toLowerCase(), u.id);
      }
      if (data.users.length < 200) break;
      page++;
    }
    return emailMap;
  };

  // =========================================================================
  // ACCIÓ 1: Alta individual d'usuari (auth.users + public.profiles)
  // Suporta tant invitació per correu amb enllaç d'un sol ús (Via 1 · Opció A)
  // com alta directa amb contrasenya manual.
  // =========================================================================
  if (action === 'create_user') {
    const email = normalizeEmail(body.email);
    const callsign = normalizeCallsign(body.callsign);
    const role = normalizeRole(body.role);
    const sectorId = normalizeSector(body.sector_id);
    const isActive = body.is_active !== false;
    const sendInvite = body.send_invite === true;
    const redirectTo = sanitizeRedirectUrl(body.redirect_to);
    const rawPassword = typeof body.password === 'string' ? body.password.trim() : '';

    if (!EMAIL_REGEX.test(email)) {
      return jsonResponse({ error: 'INVALID_EMAIL', message: 'Adreça de correu electrònic invàlida.' }, 400);
    }
    if (!callsign) {
      return jsonResponse({ error: 'INVALID_CALLSIGN', message: 'Cal especificar un indicatiu (ex. AG-MN-05).' }, 400);
    }
    if (!role) {
      return jsonResponse({ error: 'INVALID_ROLE', message: 'Rol no vàlid (coord, pvi, tower, park_ranger o adf).' }, 400);
    }

    let createdUserId = '';
    let generatedPassword: string | null = null;
    let inviteSent = false;

    if (sendInvite) {
      const inviteMetadata = {
        callsign,
        role,
        role_label: getRoleDisplayLabel(role),
        sector_id: sectorId,
        sector_name: getSectorDisplayLabel(sectorId)
      };
      const { data: invitedAuth, error: inviteErr } = await sbAdmin.auth.admin.inviteUserByEmail(email, {
        ...(redirectTo ? { redirectTo } : {}),
        data: inviteMetadata
      });

      if (inviteErr || !invitedAuth?.user) {
        const rawMsg = inviteErr?.message || 'No s’ha pogut enviar la invitació per correu.';
        if (/already been registered|already exists/i.test(rawMsg)) {
          return jsonResponse(
            {
              error: 'EMAIL_ALREADY_EXISTS',
              message: 'Aquest correu ja està registrat. Fes servir el botó «Enllaç clau» de la seva fila per enviar-li un accés.'
            },
            400
          );
        }
        return jsonResponse(
          {
            error: 'INVITE_EMAIL_FAILED',
            message: `Error enviant el correu de benvinguda (${rawMsg}). Revisa la configuració SMTP a Supabase Authentication → SMTP Settings.`
          },
          400
        );
      }
      createdUserId = invitedAuth.user.id;
      inviteSent = true;
    } else {
      const password = rawPassword || generateTempPassword();
      if (password.length < 8) {
        return jsonResponse({ error: 'WEAK_PASSWORD', message: 'La contrasenya ha de tenir com a mínim 8 caràcters.' }, 400);
      }

      const { data: createdAuth, error: createErr } = await sbAdmin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { callsign, role, sector_id: sectorId }
      });

      if (createErr || !createdAuth?.user) {
        const msg = translateAuthError(createErr?.message || 'No s’ha pogut crear l’usuari a Supabase Auth.');
        return jsonResponse({ error: 'AUTH_CREATE_FAILED', message: msg }, 400);
      }
      createdUserId = createdAuth.user.id;
      generatedPassword = rawPassword ? null : password;
    }

    const profileRow = {
      id: createdUserId,
      callsign,
      role,
      sector_id: sectorId,
      default_tower_id: typeof body.default_tower_id === 'string' && body.default_tower_id.trim()
        ? body.default_tower_id.trim()
        : null,
      is_active: isActive
    };

    const { data: savedProfile, error: upsertErr } = await sbAdmin
      .from('profiles')
      .upsert(profileRow, { onConflict: 'id' })
      .select('id, callsign, role, sector_id, default_tower_id, is_active')
      .single();

    if (upsertErr) {
      await sbAdmin.auth.admin.deleteUser(createdUserId).catch(() => {});
      return jsonResponse({ error: 'PROFILE_UPSERT_FAILED', message: upsertErr.message }, 500);
    }

    return jsonResponse(
      {
        ok: true,
        profile: { ...savedProfile, email },
        generatedPassword,
        inviteSent
      },
      201
    );
  }

  // =========================================================================
  // ACCIÓ 2: Importació massiva CSV (altes i actualitzacions/baixes de torn)
  // =========================================================================
  if (action === 'bulk_import') {
    const users = Array.isArray(body.users) ? body.users : [];
    if (!users.length) {
      return jsonResponse({ error: 'EMPTY_BATCH', message: 'No s’han rebut files d’usuaris.' }, 400);
    }
    if (users.length > MAX_BULK_ROWS) {
      return jsonResponse(
        { error: 'BATCH_TOO_LARGE', message: `Màxim ${MAX_BULK_ROWS} usuaris per càrrega CSV.` },
        400
      );
    }

    const existingByEmail = await listAllAuthUsersByEmail();
    const sendInvites = body.send_invites === true;
    const redirectTo = sanitizeRedirectUrl(body.redirect_to);
    let created = 0;
    let updated = 0;
    let invitesSent = 0;
    const errors: Array<{ row: number; email: string; callsign?: string; error: string }> = [];
    const results: Array<{ row: number; email: string; callsign: string; status: string; detail: string }> = [];
    const processedProfiles: Record<string, unknown>[] = [];

    for (let i = 0; i < users.length; i++) {
      const item = users[i] as Record<string, unknown>;
      const rowNum = Number(item.line) || i + 1;
      const email = normalizeEmail(item.email);
      const callsign = normalizeCallsign(item.callsign);
      const role = normalizeRole(item.role);
      const sectorId = normalizeSector(item.sector_id);
      const isActive = item.is_active !== false;
      const rawPassword = typeof item.password === 'string' ? item.password.trim() : '';

      if (!EMAIL_REGEX.test(email)) {
        errors.push({ row: rowNum, email, callsign, error: 'Correu invàlid' });
        results.push({ row: rowNum, email, callsign, status: 'error', detail: 'Correu invàlid' });
        continue;
      }
      if (!callsign) {
        errors.push({ row: rowNum, email, callsign, error: 'Indicatiu buit' });
        results.push({ row: rowNum, email, callsign, status: 'error', detail: 'Indicatiu buit' });
        continue;
      }
      if (!role) {
        errors.push({ row: rowNum, email, callsign, error: 'Rol invàlid' });
        results.push({ row: rowNum, email, callsign, status: 'error', detail: 'Rol invàlid' });
        continue;
      }

      const existingId = existingByEmail.get(email);
      if (existingId) {
        const safeActive = existingId === callerId ? true : isActive;
        const { data: updProf, error: updErr } = await sbAdmin
          .from('profiles')
          .upsert(
            {
              id: existingId,
              callsign,
              role,
              sector_id: sectorId,
              is_active: safeActive
            },
            { onConflict: 'id' }
          )
          .select('id, callsign, role, sector_id, default_tower_id, is_active')
          .single();

        if (updErr) {
          errors.push({ row: rowNum, email, callsign, error: updErr.message });
          results.push({ row: rowNum, email, callsign, status: 'error', detail: updErr.message });
          continue;
        }
        if (rawPassword.length >= 8) {
          await sbAdmin.auth.admin.updateUserById(existingId, { password: rawPassword }).catch(() => {});
        }
        updated++;
        processedProfiles.push({ ...updProf, email });
        results.push({
          row: rowNum,
          email,
          callsign,
          status: safeActive ? 'updated' : 'deactivated',
          detail: safeActive ? 'Perfil existent actualitzat' : 'Compte existent bloquejat'
        });
      } else {
        let newUserId = '';
        let sentInviteForRow = false;

        if (!rawPassword && sendInvites && isActive) {
          if (invitesSent > 0) {
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
          const { data: invAuth, error: invErr } = await sbAdmin.auth.admin.inviteUserByEmail(email, {
            ...(redirectTo ? { redirectTo } : {}),
            data: {
              callsign,
              role,
              role_label: getRoleDisplayLabel(role),
              sector_id: sectorId,
              sector_name: getSectorDisplayLabel(sectorId)
            }
          });
          if (invErr || !invAuth?.user) {
            const msg = invErr?.message || 'Error enviant invitació SMTP';
            errors.push({ row: rowNum, email, callsign, error: msg });
            results.push({ row: rowNum, email, callsign, status: 'error', detail: msg });
            continue;
          }
          newUserId = invAuth.user.id;
          sentInviteForRow = true;
        } else {
          const password = rawPassword || generateTempPassword();
          if (password.length < 8) {
            errors.push({ row: rowNum, email, callsign, error: 'Contrasenya < 8 caràcters' });
            results.push({ row: rowNum, email, callsign, status: 'error', detail: 'Contrasenya < 8 caràcters' });
            continue;
          }
          const { data: createdAuth, error: cErr } = await sbAdmin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: { callsign, role, sector_id: sectorId }
          });
          if (cErr || !createdAuth?.user) {
            const msg = translateAuthError(cErr?.message || 'Error Auth');
            errors.push({ row: rowNum, email, callsign, error: msg });
            results.push({ row: rowNum, email, callsign, status: 'error', detail: msg });
            continue;
          }
          newUserId = createdAuth.user.id;
        }

        const { data: newProf, error: pErr } = await sbAdmin
          .from('profiles')
          .upsert(
            {
              id: newUserId,
              callsign,
              role,
              sector_id: sectorId,
              is_active: isActive
            },
            { onConflict: 'id' }
          )
          .select('id, callsign, role, sector_id, default_tower_id, is_active')
          .single();

        if (pErr) {
          await sbAdmin.auth.admin.deleteUser(newUserId).catch(() => {});
          errors.push({ row: rowNum, email, callsign, error: pErr.message });
          results.push({ row: rowNum, email, callsign, status: 'error', detail: pErr.message });
          continue;
        }
        existingByEmail.set(email, newUserId);
        created++;
        if (sentInviteForRow) invitesSent++;
        processedProfiles.push({ ...newProf, email });
        results.push({
          row: rowNum,
          email,
          callsign,
          status: sentInviteForRow ? 'invited' : 'created',
          detail: sentInviteForRow
            ? 'Alta creada i correu de benvinguda enviat'
            : isActive
              ? 'Alta creada amb contrasenya manual'
              : 'Alta creada en estat bloquejat (sense correu)'
        });
      }
    }

    return jsonResponse({
      ok: true,
      created,
      updated,
      invitesSent,
      errors,
      results,
      profiles: processedProfiles
    });
  }

  // =========================================================================
  // ACCIÓ 3: Baixa massiva per sector o canvi de torn (mai desactiva 'coord')
  // =========================================================================
  if (action === 'bulk_deactivate') {
    const sectorFilter = typeof body.sector_id === 'string' ? body.sector_id.trim().toUpperCase() : 'ALL';
    const targetRoles = Array.isArray(body.roles)
      ? body.roles.map((r) => String(r).toLowerCase()).filter((r) => VALID_STAFF_ROLES.has(r) && r !== 'coord')
      : ['pvi', 'tower', 'park_ranger', 'adf'];

    if (!targetRoles.length) {
      return jsonResponse({ error: 'NO_TARGET_ROLES', message: 'Cap rol operatiu seleccionat per desactivar.' }, 400);
    }

    let query = sbAdmin
      .from('profiles')
      .update({ is_active: false })
      .in('role', targetRoles)
      .neq('id', callerId)
      .eq('is_active', true);

    if (sectorFilter && sectorFilter !== 'ALL') {
      query = query.eq('sector_id', sectorFilter);
    }

    const { data: deactivated, error: deactErr } = await query.select('id, callsign');
    if (deactErr) {
      return jsonResponse({ error: 'DEACTIVATE_FAILED', message: deactErr.message }, 500);
    }

    return jsonResponse({
      ok: true,
      deactivatedCount: deactivated?.length || 0,
      deactivatedIds: (deactivated || []).map((r) => r.id)
    });
  }

  // =========================================================================
  // ACCIÓ 4: Restabliment de contrasenya d'un agent des de Coordinació
  // =========================================================================
  if (action === 'reset_password') {
    const targetUserId = typeof body.user_id === 'string' ? body.user_id.trim() : '';
    const newPassword = typeof body.password === 'string' ? body.password.trim() : '';
    if (!targetUserId || newPassword.length < 8) {
      return jsonResponse(
        { error: 'INVALID_PARAMS', message: 'Cal un identificador d’usuari i una contrasenya de mínim 8 caràcters.' },
        400
      );
    }
    const { error: resetErr } = await sbAdmin.auth.admin.updateUserById(targetUserId, {
      password: newPassword
    });
    if (resetErr) {
      return jsonResponse({ error: 'RESET_FAILED', message: translateAuthError(resetErr.message) }, 400);
    }
    return jsonResponse({ ok: true, user_id: targetUserId });
  }

  // =========================================================================
  // ACCIÓ 5: Eliminació individual definitiva d'un usuari (auth.users + profiles)
  // Les visuals (sightings) i l'auditoria (incident_audit_log) es conserven via ON DELETE SET NULL.
  // =========================================================================
  if (action === 'delete_user') {
    const targetUserId = typeof body.user_id === 'string' ? body.user_id.trim() : '';
    if (!targetUserId) {
      return jsonResponse({ error: 'INVALID_PARAMS', message: 'Falta l’identificador de l’usuari a eliminar.' }, 400);
    }
    if (targetUserId === callerId) {
      return jsonResponse(
        { error: 'CANNOT_DELETE_SELF', message: 'No pots eliminar el teu propi compte de Coordinació.' },
        400
      );
    }

    if (!callerIsSpecial) {
      const { data: targetProf } = await sbAdmin
        .from('profiles')
        .select('is_admin')
        .eq('id', targetUserId)
        .maybeSingle();
      if (targetProf?.is_admin) {
        return jsonResponse(
          { error: 'FORBIDDEN_TARGET_ADMIN', message: 'Només Coordinació Especial pot eliminar un compte de Coordinació Especial.' },
          403
        );
      }
    }

    const { error: delAuthErr } = await sbAdmin.auth.admin.deleteUser(targetUserId);
    if (delAuthErr && !/not found/i.test(delAuthErr.message || '')) {
      return jsonResponse({ error: 'DELETE_AUTH_FAILED', message: delAuthErr.message }, 400);
    }

    // Assegura també la neteja a public.profiles per si no hi hagués cascada
    await sbAdmin.from('profiles').delete().eq('id', targetUserId);

    return jsonResponse({ ok: true, deletedUserId: targetUserId });
  }

  // =========================================================================
  // ACCIÓ 6: Enviar o reenviar correu d'activació / restabliment de contrasenya
  // =========================================================================
  if (action === 'send_password_link') {
    const targetUserId = typeof body.user_id === 'string' ? body.user_id.trim() : '';
    const redirectTo = sanitizeRedirectUrl(body.redirect_to);
    if (!targetUserId) {
      return jsonResponse({ error: 'INVALID_PARAMS', message: 'Falta l’identificador de l’usuari.' }, 400);
    }

    const { data: targetUserRes, error: getUErr } = await sbAdmin.auth.admin.getUserById(targetUserId);
    const targetUser = targetUserRes?.user;
    const targetEmail = targetUser?.email ? targetUser.email.trim().toLowerCase() : '';
    if (getUErr || !targetEmail) {
      return jsonResponse(
        { error: 'USER_NOT_FOUND', message: 'No s’ha trobat l’adreça de correu d’aquest usuari a Supabase Auth.' },
        404
      );
    }

    const { data: targetProf } = await sbAdmin
      .from('profiles')
      .select('callsign, role, sector_id, is_active')
      .eq('id', targetUserId)
      .maybeSingle();

    if (targetProf && targetProf.is_active === false) {
      return jsonResponse(
        { error: 'USER_INACTIVE', message: 'Aquest compte està bloquejat. Activa’l abans d’enviar-li l’enllaç.' },
        400
      );
    }

    // Si l'usuari encara no ha confirmat/iniciat sessió mai, reenviem la invitació completa de benvinguda
    const isPendingInvite = !targetUser.email_confirmed_at && !targetUser.last_sign_in_at;
    if (isPendingInvite) {
      const { error: reinviteErr } = await sbAdmin.auth.admin.inviteUserByEmail(targetEmail, {
        ...(redirectTo ? { redirectTo } : {}),
        data: {
          callsign: targetProf?.callsign || 'AGENT',
          role: targetProf?.role || 'pvi',
          role_label: getRoleDisplayLabel(targetProf?.role || 'pvi'),
          sector_id: targetProf?.sector_id || 'METRO_NORD',
          sector_name: getSectorDisplayLabel(targetProf?.sector_id || 'METRO_NORD')
        }
      });
      if (reinviteErr) {
        return jsonResponse({ error: 'REINVITE_FAILED', message: reinviteErr.message }, 400);
      }
      return jsonResponse({ ok: true, mode: 'invite', email: targetEmail });
    }

    // Si l'usuari ja existia, enviem correu de restabliment de contrasenya d'un sol ús
    const { error: recErr } = await sbAdmin.auth.resetPasswordForEmail(
      targetEmail,
      redirectTo ? { redirectTo } : undefined
    );
    if (recErr) {
      return jsonResponse({ error: 'RECOVERY_EMAIL_FAILED', message: recErr.message }, 400);
    }
    return jsonResponse({ ok: true, mode: 'recovery', email: targetEmail });
  }

  // =========================================================================
  // ACCIÓ 7: Llistat d'adreces de correu per ID (per a previsualització d'Excel)
  // =========================================================================
  if (action === 'list_staff_emails') {
    const emailMap = await listAllAuthUsersByEmail();
    const emailsById: Record<string, string> = {};
    for (const [em, uid] of emailMap.entries()) {
      emailsById[uid] = em;
    }
    return jsonResponse({ ok: true, emailsById });
  }

  return jsonResponse({ error: 'UNKNOWN_ACTION', message: `Acció no suportada: ${action}` }, 400);
});
