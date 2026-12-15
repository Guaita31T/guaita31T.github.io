/**
 * @fileoverview Generador natiu de Codis QR (ISO/IEC 18004, versions 1–10, correcció d'errors M)
 * en format SVG vectorial 100% offline i sense dependències externes, + modal QR reutilitzable.
 * @project Guaita31T
 * @module utils/qr-svg
 * @version 3.3.1
 * @author Lluís Calsina Pipó - Guaita31T
 * @copyright (c) 2026 Lluís Calsina Pipó. Tots els drets reservats.
 * @license Propietària — Obra original protegida per la LPI (preparada per a inscripció al RPI).
 */

const QR_M_SPECS = {
  1:  [26,  10, 1, 16, 0, 0],
  2:  [44,  16, 1, 28, 0, 0],
  3:  [70,  26, 1, 44, 0, 0],
  4:  [100, 18, 2, 32, 0, 0],
  5:  [134, 24, 2, 43, 0, 0],
  6:  [172, 16, 4, 27, 0, 0],
  7:  [196, 18, 4, 31, 0, 0],
  8:  [242, 22, 2, 38, 2, 39],
  9:  [292, 22, 3, 36, 2, 37],
  10: [346, 26, 4, 43, 1, 44]
};

const ALIGN_POS = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50]
};

import { escapeHtml } from './sanitize.js';

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGenPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGenPoly(ecLen);
  const rem = new Array(ecLen).fill(0);
  for (const b of data) {
    const factor = b ^ rem[0];
    rem.shift();
    rem.push(0);
    for (let j = 0; j < ecLen; j++) {
      rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

function bchFormatBits(mask) {
  const data = (0b00 << 3) | mask; // ECC Level M = 00
  let d = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((d >> i) & 1) d ^= 0x537 << (i - 10);
  }
  return ((data << 10) | d) ^ 0x5412;
}

function bchVersionBits(ver) {
  let d = ver << 12;
  for (let i = 17; i >= 12; i--) {
    if ((d >> i) & 1) d ^= 0x1f25 << (i - 12);
  }
  return (ver << 12) | d;
}

export function generateQrMatrix(text) {
  const utf8 = Array.from(new TextEncoder().encode(String(text)));
  let ver = null;
  for (let v = 1; v <= 10; v++) {
    const [, , b1, d1, b2, d2] = QR_M_SPECS[v];
    const dataCap = b1 * d1 + b2 * d2;
    const ccBits = v <= 9 ? 8 : 16;
    const neededBytes = Math.ceil((4 + ccBits + utf8.length * 8) / 8);
    if (neededBytes <= dataCap) {
      ver = v;
      break;
    }
  }
  if (!ver) throw new Error('Text massa llarg per al codi QR (màx. 213 bytes).');

  const [, ec, b1, d1, b2, d2] = QR_M_SPECS[ver];
  const dataCap = b1 * d1 + b2 * d2;
  const ccBits = ver <= 9 ? 8 : 16;

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };

  pushBits(0b0100, 4);
  pushBits(utf8.length, ccBits);
  for (const b of utf8) pushBits(b, 8);

  const maxBits = dataCap * 8;
  pushBits(0, Math.min(4, maxBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCw = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    dataCw.push(v);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (dataCw.length < dataCap) {
    dataCw.push(padBytes[padIdx % 2]);
    padIdx++;
  }

  const blocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < b1; i++) {
    const blk = dataCw.slice(offset, offset + d1);
    offset += d1;
    blocks.push(blk);
    ecBlocks.push(rsRemainder(blk, ec));
  }
  for (let i = 0; i < b2; i++) {
    const blk = dataCw.slice(offset, offset + d2);
    offset += d2;
    blocks.push(blk);
    ecBlocks.push(rsRemainder(blk, ec));
  }

  const finalCw = [];
  const maxD = Math.max(d1, d2);
  for (let i = 0; i < maxD; i++) {
    for (const blk of blocks) if (i < blk.length) finalCw.push(blk[i]);
  }
  for (let i = 0; i < ec; i++) {
    for (const eblk of ecBlocks) finalCw.push(eblk[i]);
  }

  const size = ver * 4 + 17;
  const mat = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, val) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      mat[r][c] = val ? 1 : 0;
      isFunc[r][c] = 1;
    }
  };

  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(r0 + dr, c0 + dc, inOuter && (onBorder || inCenter));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (const r0 of ALIGN_POS[ver]) {
    for (const c0 of ALIGN_POS[ver]) {
      if ((r0 === 6 && c0 === 6) || (r0 === 6 && c0 === size - 7) || (r0 === size - 7 && c0 === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFunc(r0 + dr, c0 + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  for (let i = 8; i < size - 8; i++) {
    if (!isFunc[6][i]) setFunc(6, i, i % 2 === 0);
    if (!isFunc[i][6]) setFunc(i, 6, i % 2 === 0);
  }
  setFunc(size - 8, 8, true);

  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) setFunc(8, size - 1 - i, false);
  for (let i = 0; i < 7; i++) setFunc(size - 1 - i, 8, false);

  if (ver >= 7) {
    const vbits = bchVersionBits(ver);
    for (let i = 0; i < 18; i++) {
      const bit = (vbits >> i) & 1;
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      setFunc(r, c, bit);
      setFunc(c, r, bit);
    }
  }

  const allBits = [];
  for (const cw of finalCw) {
    for (let i = 7; i >= 0; i--) allBits.push((cw >> i) & 1);
  }

  let bitIdx = 0;
  let up = true;
  for (let c = size - 1; c > 0; c -= 2) {
    if (c === 6) c--;
    for (let step = 0; step < size; step++) {
      const r = up ? size - 1 - step : step;
      for (const dc of [0, -1]) {
        const cc = c + dc;
        if (!isFunc[r][cc]) {
          mat[r][cc] = bitIdx < allBits.length ? allBits[bitIdx] : 0;
          bitIdx++;
        }
      }
    }
    up = !up;
  }

  const maskFns = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => ((((r * c) % 2) + ((r * c) % 3)) % 2) === 0,
    (r, c) => ((((r + c) % 2) + ((r * c) % 3)) % 2) === 0
  ];

  const coords1 = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
  ];
  const coords2 = [
    [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
    [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1]
  ];

  let bestMat = null;
  let bestPen = Infinity;

  for (let m = 0; m < 8; m++) {
    const cand = mat.map((row) => Uint8Array.from(row));
    const mfn = maskFns[m];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && mfn(r, c)) cand[r][c] ^= 1;
      }
    }
    const fbits = bchFormatBits(m);
    for (let i = 0; i < 15; i++) {
      const bit = (fbits >> (14 - i)) & 1;
      cand[coords1[i][0]][coords1[i][1]] = bit;
      cand[coords2[i][0]][coords2[i][1]] = bit;
    }

    let pen = 0;
    let dark = 0;
    for (let r = 0; r < size; r++) {
      let run = 1;
      for (let c = 0; c < size; c++) {
        dark += cand[r][c];
        if (c > 0) {
          if (cand[r][c] === cand[r][c - 1]) run++;
          else { if (run >= 5) pen += 3 + (run - 5); run = 1; }
        }
      }
      if (run >= 5) pen += 3 + (run - 5);
    }
    for (let c = 0; c < size; c++) {
      let run = 1;
      for (let r = 1; r < size; r++) {
        if (cand[r][c] === cand[r - 1][c]) run++;
        else { if (run >= 5) pen += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) pen += 3 + (run - 5);
    }
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const s = cand[r][c] + cand[r][c + 1] + cand[r + 1][c] + cand[r + 1][c + 1];
        if (s === 0 || s === 4) pen += 3;
      }
    }
    const pct = Math.floor(Math.abs(Math.floor((dark * 100) / (size * size)) - 50) / 5);
    pen += pct * 10;

    if (pen < bestPen) {
      bestPen = pen;
      bestMat = cand;
    }
  }

  return bestMat;
}

export function renderQrSvg(text, pxSize = 240) {
  const mat = generateQrMatrix(text);
  const n = mat.length;
  const quiet = 4;
  const total = n + quiet * 2;
  const rects = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (mat[r][c]) {
        rects.push(`<rect x="${c + quiet}" y="${r + quiet}" width="1" height="1"/>`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${pxSize}" height="${pxSize}" shape-rendering="crispEdges" role="img" aria-label="Codi QR de l'enllaç del focus">
    <rect width="${total}" height="${total}" fill="#FFFFFF"/>
    <g fill="#0F172A">${rects.join('')}</g>
  </svg>`;
}

export function openQrModal({ url, title = 'Escaneja amb el mòbil', subtitle = '' }) {
  let modal = document.getElementById('qr-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'qr-modal';
    modal.className = 'modal-backdrop';
    document.body.appendChild(modal);
  }

  let svgHtml = '';
  try {
    svgHtml = renderQrSvg(url, 236);
  } catch (err) {
    svgHtml = `<p style="color:var(--danger);font-size:0.84rem;">${escapeHtml(err.message)}</p>`;
  }

  modal.innerHTML = `
    <div class="card modal-card" style="max-width:380px;text-align:center;">
      <div class="card-title">
        <span>${escapeHtml(title)}</span>
        <button id="qr-close" type="button" class="btn btn-secondary btn-sm">✕</button>
      </div>
      ${subtitle ? `<p style="margin:0 0 10px 0;font-size:0.82rem;color:var(--text-muted);">${escapeHtml(subtitle)}</p>` : ''}
      <div class="qr-box">${svgHtml}</div>
      <p style="margin:10px 0 10px 0;font-size:0.76rem;color:var(--text-muted);">
        Obre la càmera del mòbil i enfoca el codi QR per carregar el punt exacte sobre el topogràfic ICGC i obrir-lo a OsmAnd o Google Maps.
      </p>
      <div style="display:flex;gap:8px;">
        <button id="qr-copy-url" type="button" class="btn btn-forest btn-sm" style="flex:1;">Copiar enllaç</button>
        <button id="qr-done" type="button" class="btn btn-secondary btn-sm">Tancar</button>
      </div>
    </div>
  `;

  modal.classList.remove('hidden');
  const close = () => modal.classList.add('hidden');
  document.getElementById('qr-close').onclick = close;
  document.getElementById('qr-done').onclick = close;
  document.getElementById('qr-copy-url').onclick = async () => {
    await navigator.clipboard?.writeText(url).catch(() => {});
    const btn = document.getElementById('qr-copy-url');
    if (btn) btn.textContent = 'Enllaç copiat';
  };
}
