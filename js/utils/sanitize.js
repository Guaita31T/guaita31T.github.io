/**
 * @fileoverview Mòdul centralitzat de sanejament HTML, atributs i URLs
 * per a protecció contra Stored XSS i Reflected XSS en Vanilla JS (zero dependències).
 * @project Guaita31T
 * @module utils/sanitize
 * @version 3.3.1
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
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

export function escapeAttr(value) {
  return escapeHtml(value);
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

export function safeHttpUrl(url, { allowGeo = false } = {}) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('https://') || lower.startsWith('http://')) {
    return trimmed;
  }
  if (allowGeo && lower.startsWith('geo:')) {
    return trimmed;
  }
  return '';
}
