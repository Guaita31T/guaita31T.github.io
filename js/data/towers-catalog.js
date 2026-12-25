/**
 * @fileoverview Catàleg oficial de sectors, comarques, les 21 torres reals de vigilància
 * (12 xarxa Collserola/AMB + 9 xarxa DIBA en ETRS89 UTM 31T) i opcions de descripció de columna de fum.
 * @project Guaita31T
 * @module data/towers-catalog
 * @version 3.5.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { latLonToUtm31T, utm31TToLatLon } from '../core/geo-math.js';

export const SECTORS_CATALOG = [
  {
    id: 'METRO_NORD',
    name: 'Metropolità Nord',
    comarques: ['Vallès Occidental', 'Vallès Oriental', 'Maresme', 'Barcelonès']
  },
  {
    id: 'METRO_SUD',
    name: 'Metropolità Sud',
    comarques: ['Baix Llobregat', 'Alt Penedès', 'Garraf']
  },
  {
    id: 'CAT_CENTRAL',
    name: 'Catalunya Central',
    comarques: ['Bages', 'Berguedà', 'Osona', 'Moianès', 'Anoia']
  }
];

export function getSectorNameById(sectorId) {
  return SECTORS_CATALOG.find((s) => s.id === sectorId)?.name || sectorId || 'Metropolità Nord';
}

export function toFiniteOrNull(val) {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'string' && val.trim() === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function normalizeTowerRecord(raw = {}) {
  const sectorId = raw.sector_id || raw.sectorId || 'METRO_NORD';
  const sectorName = raw.sector_name || raw.sectorName || getSectorNameById(sectorId);

  let lat = toFiniteOrNull(raw.lat);
  let lon = toFiniteOrNull(raw.lon);
  let utmX = toFiniteOrNull(raw.utm_x);
  let utmY = toFiniteOrNull(raw.utm_y);

  if ((utmX === null || utmY === null) && lat !== null && lon !== null) {
    const conv = latLonToUtm31T(lat, lon);
    if (Number.isFinite(conv.utmX) && Number.isFinite(conv.utmY)) {
      utmX = Number(conv.utmX.toFixed(1));
      utmY = Number(conv.utmY.toFixed(1));
    }
  } else if ((lat === null || lon === null) && utmX !== null && utmY !== null) {
    const conv = utm31TToLatLon(utmX, utmY);
    if (Number.isFinite(conv.lat) && Number.isFinite(conv.lon)) {
      lat = Number(conv.lat.toFixed(6));
      lon = Number(conv.lon.toFixed(6));
    }
  }

  const elev = toFiniteOrNull(raw.elevation_m);

  return {
    id: raw.id,
    code: String(raw.code || '').trim().toUpperCase(),
    name: String(raw.name || '').trim(),
    sectorId,
    sector_id: sectorId,
    sectorName,
    sector_name: sectorName,
    comarca: String(raw.comarca || 'Vallès Occidental').trim(),
    lat: lat !== null ? lat : null,
    lon: lon !== null ? lon : null,
    utm_x: utmX !== null ? Number(utmX.toFixed(1)) : null,
    utm_y: utmY !== null ? Number(utmY.toFixed(1)) : null,
    elevation_m: elev !== null ? elev : 0,
    is_active: raw.is_active !== false
  };
}

export function parseTowersCsv(csvText) {
  const lines = String(csvText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const sep = lines[0].includes(';') ? ';' : ',';
  const headers = lines[0].split(sep).map((h) => h.trim().toLowerCase().replace(/^"|"$/g, ''));
  const idx = (name) => headers.indexOf(name);
  const readCol = (cols, name) => {
    const i = idx(name);
    return i >= 0 && i < cols.length ? cols[i] : '';
  };

  const parsed = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
    const code = readCol(cols, 'code');
    const name = readCol(cols, 'name');
    if (!code || !name) continue;

    const sector_id = readCol(cols, 'sector_id') || 'METRO_NORD';
    const comarca = readCol(cols, 'comarca') || 'Vallès Occidental';
    const elev = toFiniteOrNull(readCol(cols, 'elevation_m'));
    const elevation_m = elev !== null ? elev : 0;
    const utm_x = toFiniteOrNull(readCol(cols, 'utm_x'));
    const utm_y = toFiniteOrNull(readCol(cols, 'utm_y'));
    const lat = toFiniteOrNull(readCol(cols, 'lat'));
    const lon = toFiniteOrNull(readCol(cols, 'lon'));

    const hasUtm = Number.isFinite(utm_x) && Number.isFinite(utm_y);
    const hasLatLon = Number.isFinite(lat) && Number.isFinite(lon);

    if (hasUtm || hasLatLon) {
      parsed.push({ code, name, sector_id, comarca, elevation_m, utm_x, utm_y, lat, lon, is_active: true });
    }
  }
  return parsed;
}

const RAW_TOWERS = [
  {
    id: "t-a",
    code: "T-A",
    name: "Torre A - Turó de Galzeran",
    sectorId: "METRO_NORD",
    sectorName: "Metropolità Nord",
    comarca: "Maresme / Vallès Oriental",
    lat: 41.504217,
    lon: 2.266139,
    elevation_m: 484
  },
  {
    id: "t-b",
    code: "T-B",
    name: "Torre B - Can Ruti (Badalona)",
    sectorId: "METRO_NORD",
    sectorName: "Metropolità Nord",
    comarca: "Barcelonès",
    lat: 41.492147,
    lon: 2.229276,
    elevation_m: 305
  },
  {
    id: "t-c",
    code: "T-C",
    name: "Torre C - Turó de la Guinarda",
    sectorId: "METRO_NORD",
    sectorName: "Metropolità Nord",
    comarca: "Barcelonès",
    lat: 41.466109,
    lon: 2.202763,
    elevation_m: 354
  },
  {
    id: "t-e",
    code: "T-E",
    name: "Torre E - Turó de Valldaura",
    sectorId: "METRO_NORD",
    sectorName: "Metropolità Nord",
    comarca: "Barcelonès",
    lat: 41.444633,
    lon: 2.132847,
    elevation_m: 421
  },
  {
    id: "t-g",
    code: "T-G",
    name: "Torre G - Sant Pere Màrtir",
    sectorId: "METRO_NORD",
    sectorName: "Metropolità Nord",
    comarca: "Barcelonès",
    lat: 41.393955,
    lon: 2.097662,
    elevation_m: 399
  },
  {
    id: "t-i",
    code: "T-I",
    name: "Torre I - Turó del Fumet (Les Planes)",
    sectorId: "METRO_NORD",
    sectorName: "Metropolità Nord",
    comarca: "Vallès Occidental",
    lat: 41.438206,
    lon: 2.087101,
    elevation_m: 377
  },
  {
    id: "t-j",
    code: "T-J",
    name: "Torre J - Creu d'Aregall (Corbera)",
    sectorId: "METRO_SUD",
    sectorName: "Metropolità Sud",
    comarca: "Baix Llobregat",
    lat: 41.432491,
    lon: 1.915245,
    elevation_m: 550
  },
  {
    id: "t-k",
    code: "T-K",
    name: "Torre K - Puig d'Olorda",
    sectorId: "METRO_SUD",
    sectorName: "Metropolità Sud",
    comarca: "Baix Llobregat",
    lat: 41.412181,
    lon: 2.055016,
    elevation_m: 436
  },
  {
    id: "t-l",
    code: "T-L",
    name: "Torre L - Puig de la Guàrdia",
    sectorId: "METRO_NORD",
    sectorName: "Metropolità Nord",
    comarca: "Vallès Occidental",
    lat: 41.476679,
    lon: 2.136205,
    elevation_m: 196
  },
  {
    id: "t-m",
    code: "T-M",
    name: "Torre M - Puig Madrona",
    sectorId: "METRO_NORD",
    sectorName: "Metropolità Nord",
    comarca: "Vallès Occidental",
    lat: 41.451287,
    lon: 2.024075,
    elevation_m: 341
  },
  {
    id: "t-r",
    code: "T-R",
    name: "Torre R - Romeo (Sant Boi)",
    sectorId: "METRO_SUD",
    sectorName: "Metropolità Sud",
    comarca: "Baix Llobregat",
    lat: 41.344903,
    lon: 1.987576,
    elevation_m: 293
  },
  {
    id: "t-s",
    code: "T-S",
    name: "Torre S - Gavà",
    sectorId: "METRO_SUD",
    sectorName: "Metropolità Sud",
    comarca: "Baix Llobregat",
    lat: 41.316267,
    lon: 1.947134,
    elevation_m: 315
  },
  {
    id: "t-talaia",
    code: "T-TALAIA",
    name: "La Talaia",
    sectorId: "METRO_SUD",
    sectorName: "Metropolità Sud",
    comarca: "Garraf / Alt Penedès",
    lat: 41.246739,
    lon: 1.669797,
    elevation_m: 268
  },
  {
    id: "t-carbonell",
    code: "T-CARBONELL",
    name: "Puig d'en Carbonell",
    sectorId: "METRO_SUD",
    sectorName: "Metropolità Sud",
    comarca: "Garraf",
    lat: 41.272685,
    lon: 1.817671,
    elevation_m: 326
  },
  {
    id: "t-aliga",
    code: "T-ALIGA",
    name: "Puig de l'Àliga",
    sectorId: "METRO_SUD",
    sectorName: "Metropolità Sud",
    comarca: "Alt Penedès / Garraf",
    lat: 41.284488,
    lon: 1.697911,
    elevation_m: 464
  },
  {
    id: "t-puigmola",
    code: "T-PUIGMOLA",
    name: "Puig de la Mola (Garraf)",
    sectorId: "METRO_SUD",
    sectorName: "Metropolità Sud",
    comarca: "Baix Llobregat / Garraf",
    lat: 41.319265,
    lon: 1.847781,
    elevation_m: 534
  },
  {
    id: "t-baldiri",
    code: "T-BALDIRI",
    name: "Sant Baldiri / Turó d'en Baldiri",
    sectorId: "METRO_NORD",
    sectorName: "Metropolità Nord",
    comarca: "Maresme",
    lat: 41.508240,
    lon: 2.329220,
    elevation_m: 427
  },
  {
    id: "t-raiguer",
    code: "T-RAIGUER",
    name: "Torre del Raiguer",
    sectorId: "METRO_NORD",
    sectorName: "Metropolità Nord",
    comarca: "Vallès Oriental",
    lat: 41.552541,
    lon: 2.259463,
    elevation_m: 443
  },
  {
    id: "t-cellecs",
    code: "T-CELLECS",
    name: "Turó de Céllecs",
    sectorId: "METRO_NORD",
    sectorName: "Metropolità Nord",
    comarca: "Vallès Oriental / Maresme",
    lat: 41.559296,
    lon: 2.337922,
    elevation_m: 536
  },
  {
    id: "t-obac",
    code: "T-OBAC",
    name: "Torre de l'Obac",
    sectorId: "METRO_NORD",
    sectorName: "Metropolità Nord",
    comarca: "Vallès Occidental",
    lat: 41.629396,
    lon: 1.963826,
    elevation_m: 924
  },
  {
    id: "t-santelies",
    code: "T-SANTELIES",
    name: "Turó de Sant Elies (Montseny)",
    sectorId: "METRO_NORD",
    sectorName: "Metropolità Nord",
    comarca: "Vallès Oriental",
    lat: 41.729963,
    lon: 2.379689,
    elevation_m: 999
  }
];

export const TOWERS_CATALOG = RAW_TOWERS.map(normalizeTowerRecord);

export function getTowerById(id) {
  return TOWERS_CATALOG.find((t) => t.id === id) || null;
}

export function getAllComarques() {
  return SECTORS_CATALOG.flatMap((s) => s.comarques);
}

export const SMOKE_CANT_OPTIONS = {
  color: [
    { value: 'blanc', label: 'Blanc' },
    { value: 'gris_clar', label: 'Gris clar' },
    { value: 'gris_fosc', label: 'Gris fosc' },
    { value: 'negre', label: 'Negre (hidrocarburs/interfície)' },
    { value: 'ocre', label: 'Ocre-marronós (pols/terra)' }
  ],
  evolucio: [
    { value: 'augment', label: 'En augment (creixent)' },
    { value: 'estable', label: 'Estable' },
    { value: 'disminucio', label: 'En disminució' },
    { value: 'intermitent', label: 'Intermitent' }
  ],
  forma: [
    { value: 'vertical', label: 'Vertical (recta)' },
    { value: 'inclinada', label: 'Inclinada (vent)' },
    { value: 'bolet', label: 'Bolet (convectiva)' },
    { value: 'dispersa', label: 'Dispersa-tombada' }
  ],
  densitat: [
    { value: 'lleugera', label: 'Lleugera (tènue)' },
    { value: 'mitjana', label: 'Mitjana' },
    { value: 'densa', label: 'Densa-compacta' }
  ],
  baseFocus: [
    { value: 'unic', label: 'Únic visible' },
    { value: 'multiple', label: 'Múltiple' },
    { value: 'no_visible', label: 'No visible (rere carena/horitzó)' }
  ],
  tipusAparent: [
    { value: 'forestal', label: 'Forestal' },
    { value: 'agricola', label: 'Agrícola' },
    { value: 'urba_industrial', label: 'Urbà-Industrial' },
    { value: 'desconegut', label: 'Desconegut' }
  ]
};

const VALID_STAFF_CSV_ROLES = new Set(['coord', 'pvi', 'tower', 'park_ranger', 'adf']);
const STAFF_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function normalizeStaffRoleCell(raw) {
  const s = stripAccents(raw);
  if (!s) return 'pvi';
  if (VALID_STAFF_CSV_ROLES.has(s)) return s;
  if (s.includes('coord') || s.includes('sala')) return 'coord';
  if (s.includes('torre') || s.includes('guaita')) return 'tower';
  if (s.includes('guarda') || s.includes('parc') || s.includes('ranger')) return 'park_ranger';
  if (s === 'adf' || s.includes('adf') || s.includes('defensa forestal')) return 'adf';
  if (s.includes('vigilant') || s.includes('agent') || s === 'pvi') return 'pvi';
  return s;
}

function normalizeStaffSectorCell(raw) {
  const s = stripAccents(raw);
  if (!s) return 'METRO_NORD';
  const upper = String(raw).trim().toUpperCase();
  if (SECTORS_CATALOG.some((sec) => sec.id === upper)) return upper;
  for (const sec of SECTORS_CATALOG) {
    if (stripAccents(sec.name) === s) return sec.id;
  }
  if (s.includes('nord')) return 'METRO_NORD';
  if (s.includes('sud')) return 'METRO_SUD';
  if (s.includes('central') || s.includes('catalunya')) return 'CAT_CENTRAL';
  return upper;
}

function parseBooleanCell(raw, defaultValue = true) {
  if (raw === null || raw === undefined) return defaultValue;
  const s = stripAccents(raw);
  if (!s) return defaultValue;
  if (['false', '0', 'no', 'n', 'baixa', 'inactiu', 'inactiva', 'bloquejat', 'bloquejada', 'desactivat'].includes(s)) {
    return false;
  }
  if (['true', '1', 'si', 's', 'alta', 'actiu', 'activa'].includes(s)) {
    return true;
  }
  return defaultValue;
}

/**
 * Genera una plantilla CSV neta per a Excel/LibreOffice (separador `;`, UTF-8 amb BOM,
 * capçaleres i valors en català llegible).
 */
export function buildStaffCsvTemplate() {
  const rows = [
    ['Correu', 'Contrasenya', 'Indicatiu', 'Rol', 'Sector', 'Estat'],
    ['agent01@diba.cat', '', 'AG-MN-01', 'Vigilant', 'Metropolità Nord', 'Actiu'],
    ['torre.obac@diba.cat', '', 'T-OBAC', 'Torre', 'Metropolità Nord', 'Actiu'],
    ['guarda01@diba.cat', 'ParcNatural26!', 'GP-01', 'Guarda de Parc', 'Catalunya Central', 'Actiu'],
    ['adf247@diba.cat', '', 'ADF-247', 'ADF', 'Metropolità Nord', 'Actiu'],
    ['agent.baixa@diba.cat', '', 'AG-MS-04', 'Vigilant', 'Metropolità Sud', 'Bloquejat']
  ];
  return '\uFEFF' + rows.map((r) => r.join(';')).join('\r\n') + '\r\n';
}

/**
 * Parseja un CSV d'altes, actualitzacions de torn o baixes massives de personal PVI.
 * Admet tant la plantilla en català (`Correu;Contrasenya;Indicatiu;Rol;Sector;Estat`)
 * com el format tècnic (`email,password,callsign,role,sector_id,is_active`), amb `;`, `,` o tabuladors.
 */
const STAFF_HEADER_ALIASES = {
  email: ['correu', 'email', 'correu electronic', 'mail', 'e-mail', 'usuari'],
  callsign: ['indicatiu', 'callsign', 'codi', 'indicatiu oficial'],
  role: ['rol', 'role', 'perfil', 'rol operatiu'],
  sector: ['sector', 'sector_id', 'sector territorial'],
  password: ['contrasenya', 'contrasenya (opcional)', 'contrasenya inicial', 'password', 'clau'],
  status: ['estat', 'actiu', 'is_active', 'status']
};

export function parseStaffMatrix(matrixRows = []) {
  const nonEmpty = (matrixRows || []).filter(
    (r) => Array.isArray(r?.cells) && r.cells.some((c) => String(c ?? '').trim() !== '')
  );
  if (nonEmpty.length < 2) return { rows: [], errors: [], headerRowNumber: 1 };

  let headerIdx = 0;
  for (let idx = 0; idx < Math.min(10, nonEmpty.length); idx++) {
    const normCells = nonEmpty[idx].cells.map((c) => stripAccents(String(c ?? '').replace(/^"|"$/g, '')));
    if (normCells.some((h) => STAFF_HEADER_ALIASES.email.includes(h))) {
      headerIdx = idx;
      break;
    }
  }

  const headers = nonEmpty[headerIdx].cells.map((h) => stripAccents(String(h ?? '').replace(/^"|"$/g, '')));
  const findCol = (cols, aliases) => {
    for (const alias of aliases) {
      const i = headers.indexOf(alias);
      if (i >= 0 && i < cols.length) return String(cols[i] ?? '').trim();
    }
    return '';
  };

  const rows = [];
  const errors = [];
  const seenEmails = new Map();

  for (let i = headerIdx + 1; i < nonEmpty.length; i++) {
    const entry = nonEmpty[i];
    const lineNum = Number(entry.rowNumber) || i + 1;
    const cols = entry.cells.map((c) => String(c ?? '').trim().replace(/^"|"$/g, ''));
    if (!cols.some((c) => c !== '')) continue;

    const email = findCol(cols, STAFF_HEADER_ALIASES.email).toLowerCase();
    const callsign = findCol(cols, STAFF_HEADER_ALIASES.callsign).toUpperCase();
    const roleRaw = normalizeStaffRoleCell(findCol(cols, STAFF_HEADER_ALIASES.role));
    const sector_id = normalizeStaffSectorCell(findCol(cols, STAFF_HEADER_ALIASES.sector));
    const password = findCol(cols, STAFF_HEADER_ALIASES.password);
    const is_active = parseBooleanCell(findCol(cols, STAFF_HEADER_ALIASES.status), true);

    if (!STAFF_EMAIL_RE.test(email)) {
      errors.push({ line: lineNum, email, callsign, reason: 'Correu electrònic invàlid' });
      continue;
    }
    if (seenEmails.has(email)) {
      errors.push({
        line: lineNum,
        email,
        callsign,
        reason: `Correu duplicat al fitxer (ja apareix a la fila ${seenEmails.get(email)})`
      });
      continue;
    }
    if (!callsign) {
      errors.push({ line: lineNum, email, callsign, reason: 'Indicatiu oficial buit' });
      continue;
    }
    if (!VALID_STAFF_CSV_ROLES.has(roleRaw)) {
      errors.push({ line: lineNum, email, callsign, reason: `Rol no vàlid (${roleRaw})` });
      continue;
    }
    if (password && password.length < 8) {
      errors.push({ line: lineNum, email, callsign, reason: 'Contrasenya inferior a 8 caràcters' });
      continue;
    }

    seenEmails.set(email, lineNum);
    rows.push({
      line: lineNum,
      email,
      password,
      callsign,
      role: roleRaw,
      sector_id,
      is_active
    });
  }

  return { rows, errors, headerRowNumber: Number(nonEmpty[headerIdx].rowNumber) || headerIdx + 1 };
}

export function parseStaffCsv(csvText) {
  const cleaned = String(csvText || '').replace(/^\uFEFF/, '');
  const rawLines = cleaned.split(/\r?\n/);
  const matrix = [];
  let sep = null;

  for (let idx = 0; idx < rawLines.length; idx++) {
    const trimmed = rawLines[idx].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (!sep) {
      sep = trimmed.includes(';') ? ';' : trimmed.includes('\t') ? '\t' : ',';
    }
    matrix.push({
      rowNumber: idx + 1,
      cells: trimmed.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''))
    });
  }

  const parsed = parseStaffMatrix(matrix);
  return { rows: parsed.rows, errors: parsed.errors };
}
