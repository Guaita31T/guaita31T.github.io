/**
 * @fileoverview Catàleg oficial de sectors, comarques, les 21 torres reals de vigilància
 * (12 xarxa Collserola/AMB + 9 xarxa DIBA en ETRS89 UTM 31T) i estructura "Cant de columna" PVI.
 * @project Guaita31T
 * @module data/towers-catalog
 * @version 2.9.1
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

export function normalizeTowerRecord(raw) {
  const sectorId = raw.sector_id || raw.sectorId || 'METRO_NORD';
  const sectorName = raw.sector_name || raw.sectorName || getSectorNameById(sectorId);

  let lat = raw.lat != null ? Number(raw.lat) : null;
  let lon = raw.lon != null ? Number(raw.lon) : null;
  let utmX = raw.utm_x != null ? Number(raw.utm_x) : null;
  let utmY = raw.utm_y != null ? Number(raw.utm_y) : null;

  if ((utmX == null || utmY == null || Number.isNaN(utmX) || Number.isNaN(utmY)) && lat != null && lon != null) {
    const conv = latLonToUtm31T(lat, lon);
    utmX = Number(conv.utmX.toFixed(1));
    utmY = Number(conv.utmY.toFixed(1));
  } else if ((lat == null || lon == null || Number.isNaN(lat) || Number.isNaN(lon)) && utmX != null && utmY != null) {
    const conv = utm31TToLatLon(utmX, utmY);
    lat = Number(conv.lat.toFixed(6));
    lon = Number(conv.lon.toFixed(6));
  }

  return {
    id: raw.id,
    code: String(raw.code || '').trim().toUpperCase(),
    name: String(raw.name || '').trim(),
    sectorId,
    sector_id: sectorId,
    sectorName,
    sector_name: sectorName,
    comarca: String(raw.comarca || 'Vallès Occidental').trim(),
    lat: Number(lat),
    lon: Number(lon),
    utm_x: Number(Number(utmX).toFixed(1)),
    utm_y: Number(Number(utmY).toFixed(1)),
    elevation_m: Number(raw.elevation_m ?? 0) || 0,
    is_active: raw.is_active !== false
  };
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
    { value: 'blanc', label: 'Blanc (vapor/humitat)' },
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
  ventDir: ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'],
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
  distanciaEst: [
    { value: '<2km', label: '< 2 km' },
    { value: '2-5km', label: '2–5 km' },
    { value: '5-10km', label: '5–10 km' },
    { value: '>10km', label: '> 10 km' }
  ],
  tipusAparent: [
    { value: 'forestal', label: 'Forestal' },
    { value: 'agricola', label: 'Agrícola' },
    { value: 'urba_industrial', label: 'Urbà-Industrial' },
    { value: 'desconegut', label: 'Desconegut' }
  ]
};
