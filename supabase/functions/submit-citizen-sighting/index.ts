/**
 * @fileoverview Supabase Edge Function (Deno) per a la recepció blindada d'avisos ciutadans:
 * - Validació geomètrica i de domini ETRS89 UTM 31T / WGS84 / azimut [0, 360).
 * - Rate limit real en servidor (1 avís / 60 s) per ip_hash (SHA-256 amb sal) i device_hash.
 * - Verificació opcional de Cloudflare Turnstile si TURNSTILE_SECRET_KEY està definida.
 * - Inserció via service_role forçant observer_role = 'citizen' i validation_status = 'pendent'.
 *
 * Variables d'entorn (Supabase Secrets):
 *   SUPABASE_URL              (automàtica a Supabase Edge Functions)
 *   SUPABASE_SERVICE_ROLE_KEY (automàtica a Supabase Edge Functions)
 *   IP_HASH_SALT              (recomanada: cadena secreta aleatòria per anonimitzar IPs)
 *   TURNSTILE_SECRET_KEY      (opcional: activa validació Cloudflare Turnstile)
 *
 * Desplegament:
 *   supabase functions deploy submit-citizen-sighting --no-verify-jwt
 *
 * @project Guaita31T
 * @version 3.4.2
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

const RATE_LIMIT_SECONDS = 60;

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8'
    }
  });
}

function toFinite(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}

function isValidUtm31T(utmX: number, utmY: number): boolean {
  return (
    Number.isFinite(utmX) &&
    Number.isFinite(utmY) &&
    utmX >= 100000 &&
    utmX <= 900000 &&
    utmY >= 3500000 &&
    utmY <= 5500000
  );
}

function isValidZone31TLatLon(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= 40 &&
    lat <= 48 &&
    lon >= 0 &&
    lon <= 6
  );
}

function extractClientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  return (
    req.headers.get('cf-connecting-ip')?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    ''
  );
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function verifyTurnstile(secretKey: string, token: string, remoteIp: string): Promise<boolean> {
  if (!token) return false;
  try {
    const form = new URLSearchParams();
    form.set('secret', secretKey);
    form.set('response', token);
    if (remoteIp) form.set('remoteip', remoteIp);

    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString()
    });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data?.success);
  } catch {
    return false;
  }
}

function sanitizeSmokeCant(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: Record<string, string> = {};
  if (typeof obj.alineacions === 'string') {
    const trimmed = obj.alineacions.trim().slice(0, 500);
    if (trimmed) out.alineacions = trimmed;
  }
  return out;
}

function sanitizePhotoPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('..') || !trimmed.startsWith('citizen/')) {
    return null;
  }
  return trimmed.slice(0, 260);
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

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse({ error: 'INVALID_JSON', message: 'Cos JSON invàlid.' }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'INVALID_JSON', message: 'No s’ha pogut interpretar el cos JSON.' }, 400);
  }

  const sbAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  // 0. Comprovació real en servidor: el Portal Ciutadà està activat per Coordinació Especial?
  const { data: settingsRow, error: settingsErr } = await sbAdmin
    .from('app_settings')
    .select('citizen_portal_enabled')
    .eq('id', 1)
    .maybeSingle();

  if (!settingsErr && settingsRow && settingsRow.citizen_portal_enabled === false) {
    return jsonResponse(
      {
        error: 'PORTAL_DISABLED',
        message: 'El portal ciutadà està desactivat actualment per Coordinació.'
      },
      403
    );
  }

  const clientIp = extractClientIp(req);

  // 1. Verificació opcional Cloudflare Turnstile
  const turnstileSecret = (Deno.env.get('TURNSTILE_SECRET_KEY') || '').trim();
  if (turnstileSecret) {
    const token = String(body.turnstile_token || body.turnstileToken || '').trim();
    const ok = await verifyTurnstile(turnstileSecret, token, clientIp);
    if (!ok) {
      return jsonResponse(
        { error: 'TURNSTILE_FAILED', message: 'Verificació de seguretat anti-bot no superada.' },
        403
      );
    }
  }

  // 2. Validació estricta de geometria, rangs d'azimut i domini UTM 31T
  const originLat = toFinite(body.origin_lat);
  const originLon = toFinite(body.origin_lon);
  const originUtmX = toFinite(body.origin_utm_x);
  const originUtmY = toFinite(body.origin_utm_y);
  const azimuthGrid = toFinite(body.azimuth_grid_deg);
  const azimuthMagRaw = toFinite(body.azimuth_magnetic_deg);
  const azimuthMag = Number.isFinite(azimuthMagRaw) ? azimuthMagRaw : azimuthGrid;
  const gpsAccRaw = toFinite(body.gps_accuracy_m);
  const gpsAcc = Number.isFinite(gpsAccRaw) && gpsAccRaw > 0 ? Math.min(5000, gpsAccRaw) : 25;
  const declinationRaw = toFinite(body.declination_deg);
  const declinationDeg = Number.isFinite(declinationRaw) && Math.abs(declinationRaw) <= 30 ? declinationRaw : 1.9;
  const convergenceRaw = toFinite(body.convergence_deg);
  const convergenceDeg = Number.isFinite(convergenceRaw) && Math.abs(convergenceRaw) <= 10 ? convergenceRaw : 0;

  if (!isValidZone31TLatLon(originLat, originLon)) {
    return jsonResponse(
      { error: 'INVALID_COORDINATES', message: 'Les coordenades WGS84 estan fora de la zona operativa (40–48° N, 0–6° E).' },
      400
    );
  }
  if (!isValidUtm31T(originUtmX, originUtmY)) {
    return jsonResponse(
      { error: 'INVALID_UTM31T', message: 'Les coordenades ETRS89 UTM 31T estan fora de domini vàlid.' },
      400
    );
  }
  if (!Number.isFinite(azimuthGrid) || azimuthGrid < 0 || azimuthGrid > 359.9) {
    return jsonResponse(
      { error: 'INVALID_AZIMUTH', message: 'L’azimut UTM ha d’estar comprès entre 0 i 359.9 graus.' },
      400
    );
  }
  if (!Number.isFinite(azimuthMag) || azimuthMag < 0 || azimuthMag >= 360) {
    return jsonResponse(
      { error: 'INVALID_AZIMUTH', message: 'L’azimut magnètic ha d’estar comprès entre 0 i 359.9 graus.' },
      400
    );
  }

  const deviceHash = typeof body.device_hash === 'string' ? body.device_hash.trim() : '';
  if (deviceHash.length < 8 || deviceHash.length > 128) {
    return jsonResponse(
      { error: 'DEVICE_HASH_REQUIRED', message: 'Identificador de dispositiu invàlid.' },
      400
    );
  }

  // 3. Càlcul de ip_hash (SHA-256 amb sal) i comprovació de rate limit real en servidor (60 s)
  const ipSalt = Deno.env.get('IP_HASH_SALT') || '';
  const ipHash = clientIp ? await sha256Hex(`${clientIp}|${ipSalt}`) : null;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const cutoffIso = new Date(nowMs - RATE_LIMIT_SECONDS * 1000).toISOString();

  const rateChecks = [
    sbAdmin
      .from('sightings')
      .select('id')
      .eq('observer_role', 'citizen')
      .eq('device_hash', deviceHash)
      .or(`captured_at.gte.${cutoffIso},synced_at.gte.${cutoffIso}`)
      .limit(1)
  ];

  if (ipHash) {
    rateChecks.push(
      sbAdmin
        .from('sightings')
        .select('id')
        .eq('observer_role', 'citizen')
        .eq('ip_hash', ipHash)
        .or(`captured_at.gte.${cutoffIso},synced_at.gte.${cutoffIso}`)
        .limit(1)
    );
  }

  const rateResults = await Promise.all(rateChecks);
  for (const r of rateResults) {
    if (r.error) {
      console.error('[submit-citizen-sighting] Error consultant rate limit:', r.error.message);
      return jsonResponse({ error: 'RATE_CHECK_FAILED', message: 'Error intern de verificació.' }, 500);
    }
    if (Array.isArray(r.data) && r.data.length > 0) {
      return jsonResponse(
        {
          error: 'RATE_LIMIT_EXCEEDED',
          message: 'Control anti-spam del servidor: espera 60 segons abans d’enviar un altre avís.'
        },
        429
      );
    }
  }

  // 4. Sanejament de metadades i inserció forçada com a ciutadà pendent
  const callsignRaw = typeof body.observer_callsign === 'string' ? body.observer_callsign.trim() : '';
  const observerCallsign = (callsignRaw || 'CIUTADA').slice(0, 40);

  let capturedAt = nowIso;
  if (typeof body.captured_at === 'string') {
    const parsedTs = new Date(body.captured_at).getTime();
    // Accepta marques temporals offline recents (fins a 24 h enrere, mai en el futur)
    if (Number.isFinite(parsedTs) && parsedTs <= nowMs + 60_000 && parsedTs >= nowMs - 86_400_000) {
      capturedAt = new Date(Math.min(parsedTs, nowMs)).toISOString();
    }
  }

  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const candidateId = typeof body.id === 'string' && uuidRegex.test(body.id.trim()) ? body.id.trim() : undefined;

  const insertRow: Record<string, unknown> = {
    ...(candidateId ? { id: candidateId } : {}),
    incident_id: null,
    observer_id: null,
    observer_callsign: observerCallsign,
    observer_role: 'citizen',
    origin_utm_x: Number(originUtmX.toFixed(1)),
    origin_utm_y: Number(originUtmY.toFixed(1)),
    origin_lat: Number(originLat.toFixed(6)),
    origin_lon: Number(originLon.toFixed(6)),
    gps_accuracy_m: Number(gpsAcc.toFixed(1)),
    azimuth_magnetic_deg: Number(azimuthMag.toFixed(1)),
    declination_deg: Number(declinationDeg.toFixed(2)),
    convergence_deg: Number(convergenceDeg.toFixed(2)),
    azimuth_grid_deg: Number(azimuthGrid.toFixed(1)),
    angular_sigma_deg: 6.0,
    validation_status: 'pendent',
    weight_multiplier: 1.0,
    force_include: false,
    is_outlier: false,
    smoke_cant: sanitizeSmokeCant(body.smoke_cant),
    photo_path: sanitizePhotoPath(body.photo_path),
    device_hash: deviceHash,
    ip_hash: ipHash,
    captured_at: capturedAt,
    synced_at: nowIso
  };

  const { data: inserted, error: insertErr } = await sbAdmin
    .from('sightings')
    .insert(insertRow)
    .select('id')
    .single();

  if (insertErr) {
    if (String(insertErr.message || '').includes('RATE_LIMIT_EXCEEDED')) {
      return jsonResponse(
        {
          error: 'RATE_LIMIT_EXCEEDED',
          message: 'Control anti-spam del servidor: espera 60 segons abans d’enviar un altre avís.'
        },
        429
      );
    }
    console.error('[submit-citizen-sighting] Error inserint avís:', insertErr.message);
    return jsonResponse({ error: 'INSERT_FAILED', message: 'No s’ha pogut registrar l’avís ciutadà.' }, 500);
  }

  return jsonResponse({ ok: true, id: inserted?.id || candidateId || null }, 201);
});
