/**
 * @fileoverview Motor lleuger d'internacionalització (i18n) amb càrrega de diccionaris JSON.
 * @project Guaita31T
 * @module core/i18n
 * @version 3.3.1
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
 */

let activeLocale = 'ca';
let dictionary = {};

export async function initI18n(locale = 'ca') {
  activeLocale = locale;
  try {
    const res = await fetch(`./js/locales/${locale}.json`);
    if (!res.ok) throw new Error(`No s'ha pogut carregar el diccionari ${locale}`);
    dictionary = await res.json();
  } catch (err) {
    console.warn('[i18n] Error carregant idioma, fent fallback intern:', err);
    dictionary = {};
  }
  return dictionary;
}

export function getLocale() {
  return activeLocale;
}

export function t(path, fallback = '') {
  const parts = path.split('.');
  let current = dictionary;
  for (const part of parts) {
    if (current && Object.prototype.hasOwnProperty.call(current, part)) {
      current = current[part];
    } else {
      return fallback || path;
    }
  }
  return typeof current === 'string' ? current : fallback || path;
}
