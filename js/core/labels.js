/**
 * @fileoverview Diccionari centralitzat d'etiquetes llegibles en català (sense barres baixes)
 * per a estats d'incident, validacions i protocol "Cant de columna" PVI.
 * @project Guaita31T
 * @module core/labels
 * @version 2.6.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

export const INCIDENT_STATUS_OPTIONS = [
  { value: 'detectat', label: 'Detectat' },
  { value: 'en_verificacio', label: 'En verificació' },
  { value: 'confirmat', label: 'Confirmat' },
  { value: 'falsa_alarma', label: 'Falsa alarma' },
  { value: 'tancat', label: 'Tancat' }
];

const INCIDENT_STATUS_MAP = Object.fromEntries(
  INCIDENT_STATUS_OPTIONS.map((o) => [o.value, o.label])
);

const VALIDATION_STATUS_MAP = {
  pendent: 'Pendent',
  validada: 'Validada',
  descartada: 'Descartada'
};

const CANT_LABEL_MAP = {
  // Color
  blanc: 'Blanc',
  gris_clar: 'Gris clar',
  gris_fosc: 'Gris fosc',
  negre: 'Negre',
  ocre: 'Ocre-marronós',
  // Evolució
  augment: 'En augment',
  estable: 'Estable',
  disminucio: 'En disminució',
  intermitent: 'Intermitent',
  // Forma
  vertical: 'Vertical',
  inclinada: 'Inclinada',
  bolet: 'Bolet (convectiva)',
  dispersa: 'Dispersa-tombada',
  // Densitat
  lleugera: 'Lleugera',
  mitjana: 'Mitjana',
  densa: 'Densa-compacta',
  // Base / Focus
  unic: 'Focus únic',
  multiple: 'Focus múltiple',
  no_visible: 'Base no visible',
  // Tipus aparent
  forestal: 'Forestal',
  agricola: 'Agrícola',
  urba_industrial: 'Urbà-Industrial',
  desconegut: 'Desconegut'
};

export function formatIncidentStatus(status) {
  return INCIDENT_STATUS_MAP[status] || status || '—';
}

export function formatValidationStatus(status) {
  return VALIDATION_STATUS_MAP[status] || status || '—';
}

export function formatCantValue(val) {
  if (!val) return '';
  return CANT_LABEL_MAP[val] || val;
}

export function formatSmokeCantSummary(cant = {}) {
  if (!cant) return '';
  return [
    formatCantValue(cant.color),
    formatCantValue(cant.evolucio),
    formatCantValue(cant.forma),
    cant.ventDir ? `Vent → ${cant.ventDir}` : '',
    formatCantValue(cant.densitat),
    formatCantValue(cant.tipusAparent)
  ]
    .filter(Boolean)
    .join(' · ');
}
