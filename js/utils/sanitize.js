/**
 * @fileoverview Utilitats lleugeres de sanejament HTML i validació d'origen d'imatges
 * per a protecció XSS en plantilles Vanilla JS sense dependències externes.
 * @project Guaita31T
 * @module utils/sanitize
 * @version 3.2.7
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

const SAFE_IMAGE_PREFIXES = [
  'https://',
  'http://',
  'data:image/jpeg;base64,',
  'data:image/png;base64,',
  'data:image/webp;base64,'
];

export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
}

export function safeImageSrc(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  for (const prefix of SAFE_IMAGE_PREFIXES) {
    if (lower.startsWith(prefix)) {
      return trimmed;
    }
  }
  return '';
}
