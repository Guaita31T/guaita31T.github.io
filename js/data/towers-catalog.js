/**
 * @fileoverview Catàleg oficial de sectors, comarques, 8 punts de guaita reals de la
 * província de Barcelona (ETRS89 UTM 31T) i estructura del "Cant de columna" PVI.
 * @project Guaita31T
 * @module data/towers-catalog
 * @version 2.0.0
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

import { latLonToUtm31T } from '../core/geo-math.js';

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

const RAW_TOWERS = [
  {
    id: 't-collserola',
    code: 'T-FOXTROT',
    name: 'Torre de Collserola (Foxtrot)',
    sectorId: 'METRO_NORD',
    sectorName: 'Metropolità Nord',
    comarca: 'Barcelonès',
    comarques: ['Barcelonès'],
    lat: 41.417222,
    lon: 2.114167,
    elevation_m: 445
  },
  {
    id: 't-cellecs',
    code: 'T-CELLECS',
    name: 'Turó de Céllecs',
    sectorId: 'METRO_NORD',
    sectorName: 'Metropolità Nord',
    comarca: 'Vallès Oriental / Maresme',
    comarques: ['Vallès Oriental', 'Maresme'],
    lat: 41.556944,
    lon: 2.338333,
    elevation_m: 536
  },
  {
    id: 't-puigcreu',
    code: 'T-PUIGCREU',
    name: 'Puig de la Creu',
    sectorId: 'METRO_NORD',
    sectorName: 'Metropolità Nord',
    comarca: 'Vallès Occidental',
    comarques: ['Vallès Occidental'],
    lat: 41.629167,
    lon: 2.101111,
    elevation_m: 668
  },
  {
    id: 't-turogros',
    code: 'T-MONTNEGRE',
    name: 'Turó Gros (Montnegre)',
    sectorId: 'METRO_NORD',
    sectorName: 'Metropolità Nord',
    comarca: 'Vallès Oriental / Maresme',
    comarques: ['Vallès Oriental', 'Maresme'],
    lat: 41.660556,
    lon: 2.577222,
    elevation_m: 766
  },
  {
    id: 't-ordal',
    code: 'T-AGULLES',
    name: "Puig d'Agulles (Ordal)",
    sectorId: 'METRO_SUD',
    sectorName: 'Metropolità Sud',
    comarca: 'Baix Llobregat / Alt Penedès',
    comarques: ['Baix Llobregat', 'Alt Penedès'],
    lat: 41.408056,
    lon: 1.885000,
    elevation_m: 653
  },
  {
    id: 't-puigvicenc',
    code: 'T-PVICENC',
    name: 'Puig Vicenç',
    sectorId: 'METRO_SUD',
    sectorName: 'Metropolità Sud',
    comarca: 'Baix Llobregat / Garraf',
    comarques: ['Baix Llobregat', 'Garraf'],
    lat: 41.402432,
    lon: 1.946667,
    elevation_m: 468
  },
  {
    id: 't-castelltallat',
    code: 'T-CASTELLT',
    name: 'Castelltallat',
    sectorId: 'CAT_CENTRAL',
    sectorName: 'Catalunya Central',
    comarca: 'Bages',
    comarques: ['Bages'],
    lat: 41.793889,
    lon: 1.632500,
    elevation_m: 889
  },
  {
    id: 't-santjeroni',
    code: 'T-MONTSERRAT',
    name: 'Montserrat (Sant Jeroni)',
    sectorId: 'CAT_CENTRAL',
    sectorName: 'Catalunya Central',
    comarca: 'Bages / Anoia',
    comarques: ['Bages', 'Anoia'],
    lat: 41.605278,
    lon: 1.811389,
    elevation_m: 1236
  }
];

export const TOWERS_CATALOG = RAW_TOWERS.map((tower) => {
  const { utmX, utmY } = latLonToUtm31T(tower.lat, tower.lon);
  return {
    ...tower,
    utm_x: Number(utmX.toFixed(1)),
    utm_y: Number(utmY.toFixed(1))
  };
});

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
