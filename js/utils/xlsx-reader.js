/**
 * @fileoverview Lector natiu d'arxius Excel (.xlsx / OOXML) 100% client i sense dependències externes.
 * Descomprimeix l'arxiu ZIP mitjançant l'API nativa `DecompressionStream('deflate-raw')`, llegeix
 * `xl/workbook.xml`, `xl/_rels/workbook.xml.rels`, `xl/sharedStrings.xml` i els fulls de càlcul
 * (suportant tant `sharedStrings` d'Excel/Sheets/LibreOffice com `inlineStr` d'openpyxl).
 * @project Guaita31T
 * @module utils/xlsx-reader
 * @version 3.4.2
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra registrada al Registre de la Propietat Intel·lectual (RPI).
 */

const utf8Decoder = new TextDecoder('utf-8');

function decodeXmlEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function readUint16LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint32LE(bytes, offset) {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

async function inflateRaw(compressedBytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(
      'El teu navegador no admet la lectura nativa de .xlsx (DecompressionStream). Desa el fitxer com a CSV UTF-8 o actualitza el navegador.'
    );
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(compressedBytes).then(() => writer.close());
  const chunks = [];
  const reader = ds.readable.getReader();
  let totalLen = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    totalLen += value.byteLength;
  }
  await writePromise;
  const merged = new Uint8Array(totalLen);
  let pos = 0;
  for (const ch of chunks) {
    merged.set(ch, pos);
    pos += ch.byteLength;
  }
  return merged;
}

function parseZipIndex(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 22) {
    throw new Error("L'arxiu .xlsx és buit o està malmès.");
  }

  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("L'arxiu no té una estructura Excel (.xlsx) vàlida.");
  }

  const totalEntries = readUint16LE(bytes, eocdOffset + 10);
  const cdOffset = readUint32LE(bytes, eocdOffset + 16);

  const entries = new Map();
  let ptr = cdOffset;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (ptr + 46 > bytes.length || readUint32LE(bytes, ptr) !== 0x02014b50) {
      break;
    }
    const compressionMethod = readUint16LE(bytes, ptr + 10);
    const compressedSize = readUint32LE(bytes, ptr + 20);
    const nameLen = readUint16LE(bytes, ptr + 28);
    const extraLen = readUint16LE(bytes, ptr + 30);
    const commentLen = readUint16LE(bytes, ptr + 32);
    const localHeaderOffset = readUint32LE(bytes, ptr + 42);

    const name = utf8Decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    entries.set(name, async () => {
      if (localHeaderOffset + 30 > bytes.length || readUint32LE(bytes, localHeaderOffset) !== 0x04034b50) {
        throw new Error(`Entrada ZIP malmesa: ${name}`);
      }
      const lNameLen = readUint16LE(bytes, localHeaderOffset + 26);
      const lExtraLen = readUint16LE(bytes, localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
      const slice = bytes.subarray(dataStart, dataStart + compressedSize);
      if (compressionMethod === 0) return slice;
      if (compressionMethod === 8) return inflateRaw(slice);
      throw new Error(`Mètode de compressió ZIP no suportat (${compressionMethod}) a ${name}`);
    });
  }

  return entries;
}

function parseAttributes(attrText) {
  const attrs = {};
  const re = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(attrText)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2]);
  }
  return attrs;
}

function columnLettersToIndex(letters) {
  let idx = 0;
  const up = String(letters || '').toUpperCase();
  for (let i = 0; i < up.length; i++) {
    const code = up.charCodeAt(i);
    if (code < 65 || code > 90) break;
    idx = idx * 26 + (code - 64);
  }
  return idx - 1;
}

function extractTextRuns(xmlFragment) {
  const parts = [];
  const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  let m;
  while ((m = tRe.exec(xmlFragment)) !== null) {
    parts.push(decodeXmlEntities(m[1]));
  }
  return parts.join('');
}

function parseSharedStringsXml(xml) {
  const strings = [];
  const siRe = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = siRe.exec(xml)) !== null) {
    strings.push(extractTextRuns(m[1]));
  }
  return strings;
}

function parseWorkbookSheets(workbookXml, relsXml) {
  const relMap = new Map();
  const relRe = /<Relationship\s+([^>]+?)\/?>/g;
  let m;
  while ((m = relRe.exec(relsXml)) !== null) {
    const attrs = parseAttributes(m[1]);
    if (attrs.Id && attrs.Target) {
      const cleanTarget = attrs.Target.replace(/^\/+/, '').replace(/^\.\.\//, '');
      const fullPath = cleanTarget.startsWith('xl/') ? cleanTarget : `xl/${cleanTarget}`;
      relMap.set(attrs.Id, fullPath);
    }
  }

  const sheets = [];
  const sheetRe = /<sheet\s+([^>]+?)\/?>/g;
  while ((m = sheetRe.exec(workbookXml)) !== null) {
    const attrs = parseAttributes(m[1]);
    const rId = attrs['r:id'] || attrs.id;
    const path = rId ? relMap.get(rId) : null;
    if (attrs.name && path) {
      sheets.push({ name: attrs.name, path });
    }
  }
  return sheets;
}

function parseWorksheetXml(sheetXml, sharedStrings = []) {
  const rows = [];
  const rowRe = /<row\s+([^>]*?)>([\s\S]*?)<\/row>/g;
  let rm;

  while ((rm = rowRe.exec(sheetXml)) !== null) {
    const rowAttrs = parseAttributes(rm[1]);
    const rowNumber = Number(rowAttrs.r) || rows.length + 1;
    const rowBody = rm[2];
    const cells = [];

    const cellRe = /<c\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    let fallbackCol = 0;

    while ((cm = cellRe.exec(rowBody)) !== null) {
      const cAttrs = parseAttributes(cm[1]);
      const cBody = cm[2] || '';
      const refMatch = String(cAttrs.r || '').match(/^([A-Za-z]+)/);
      const colIdx = refMatch ? columnLettersToIndex(refMatch[1]) : fallbackCol;
      fallbackCol = colIdx + 1;
      if (colIdx < 0) continue;

      let value = '';
      const cellType = cAttrs.t || '';
      if (cellType === 'inlineStr') {
        value = extractTextRuns(cBody);
      } else {
        const vMatch = cBody.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/);
        const rawVal = vMatch ? decodeXmlEntities(vMatch[1]) : '';
        if (cellType === 's') {
          const sIdx = Number(rawVal);
          value = Number.isInteger(sIdx) && sIdx >= 0 && sIdx < sharedStrings.length ? sharedStrings[sIdx] : '';
        } else if (cellType === 'b') {
          value = rawVal === '1' ? 'true' : 'false';
        } else {
          value = rawVal;
        }
      }

      while (cells.length <= colIdx) cells.push('');
      cells[colIdx] = String(value ?? '').trim();
    }

    if (cells.some((c) => c !== '')) {
      rows.push({ rowNumber, cells });
    }
  }

  return rows;
}

export async function readXlsxWorkbook(buffer) {
  const zipEntries = parseZipIndex(buffer);

  const readEntryText = async (entryPath) => {
    const loader = zipEntries.get(entryPath);
    if (!loader) return null;
    const rawBytes = await loader();
    return utf8Decoder.decode(rawBytes);
  };

  const workbookXml = await readEntryText('xl/workbook.xml');
  const relsXml = await readEntryText('xl/_rels/workbook.xml.rels');
  if (!workbookXml || !relsXml) {
    throw new Error("L'arxiu .xlsx no conté un llibre d'Excel vàlid (falta xl/workbook.xml).");
  }

  const sharedStringsXml = await readEntryText('xl/sharedStrings.xml');
  const sharedStrings = sharedStringsXml ? parseSharedStringsXml(sharedStringsXml) : [];
  const sheetDefs = parseWorkbookSheets(workbookXml, relsXml);

  if (!sheetDefs.length) {
    throw new Error("No s'ha trobat cap pestanya de dades dins l'arxiu Excel.");
  }

  const sheets = [];
  for (const def of sheetDefs) {
    const xml = await readEntryText(def.path);
    if (!xml) continue;
    sheets.push({
      name: def.name,
      rows: parseWorksheetXml(xml, sharedStrings)
    });
  }

  return { sheets };
}

export function pickStaffWorksheet(workbook) {
  const sheets = workbook?.sheets || [];
  if (!sheets.length) return null;

  const normalize = (s) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();

  const preferred = sheets.find((sh) => ['personal', 'usuaris', 'agents', 'staff'].includes(normalize(sh.name)));
  if (preferred && preferred.rows.length > 0) return preferred;

  const withEmailHeader = sheets.find((sh) =>
    sh.rows.slice(0, 6).some((r) =>
      r.cells.some((c) => ['correu', 'email', 'correu electronic', 'mail', 'e-mail'].includes(normalize(c)))
    )
  );
  if (withEmailHeader) return withEmailHeader;

  return sheets.find((sh) => sh.rows.length > 0) || sheets[0];
}
