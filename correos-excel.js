/* Lector mínimo de hojas .xlsx y .csv, sin dependencias externas.
   Todo se procesa en el navegador: el archivo no se sube a ningún sitio. */
(function () {
  'use strict';

  const decoder = new TextDecoder('utf-8');

  /* ---------- ZIP (solo lectura, métodos "store" y "deflate") ---------- */
  function readZip(buffer) {
    const view = new DataView(buffer);
    let eocd = -1;
    for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('El archivo no es un Excel (.xlsx) válido.');
    const count = view.getUint16(eocd + 10, true);
    let offset = view.getUint32(eocd + 16, true);
    const entries = {};
    for (let n = 0; n < count; n++) {
      if (view.getUint32(offset, true) !== 0x02014b50) throw new Error('Excel dañado.');
      const method = view.getUint16(offset + 10, true);
      const compressed = view.getUint32(offset + 20, true);
      const nameLength = view.getUint16(offset + 28, true);
      const extraLength = view.getUint16(offset + 30, true);
      const commentLength = view.getUint16(offset + 32, true);
      const local = view.getUint32(offset + 42, true);
      const name = decoder.decode(new Uint8Array(buffer, offset + 46, nameLength));
      entries[name] = { method: method, compressed: compressed, local: local };
      offset += 46 + nameLength + extraLength + commentLength;
    }
    return {
      has: function (name) { return Object.prototype.hasOwnProperty.call(entries, name); },
      text: async function (name) {
        const e = entries[name];
        if (!e) return null;
        const start = e.local + 30 + view.getUint16(e.local + 26, true) + view.getUint16(e.local + 28, true);
        const data = new Uint8Array(buffer, start, e.compressed);
        if (e.method === 0) return decoder.decode(data);
        if (e.method !== 8) throw new Error('Compresión de Excel no admitida.');
        if (typeof DecompressionStream !== 'function') throw new Error('Tu navegador no puede leer Excel. Actualízalo o guarda la hoja como CSV.');
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return decoder.decode(await new Response(stream).arrayBuffer());
      }
    };
  }

  function xml(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('Excel dañado.');
    return doc;
  }
  function byTag(node, tag) { return Array.from(node.getElementsByTagNameNS('*', tag)); }
  function textOf(node) { return byTag(node, 't').map(function (t) { return t.textContent; }).join(''); }

  function columnIndex(ref) {
    const letters = /^[A-Z]+/.exec(ref || '');
    if (!letters) return -1;
    let n = 0;
    for (const ch of letters[0]) n = n * 26 + ch.charCodeAt(0) - 64;
    return n - 1;
  }

  async function readXlsx(buffer) {
    const zip = readZip(buffer);
    const workbook = xml(await zip.text('xl/workbook.xml') || '');
    const rels = xml(await zip.text('xl/_rels/workbook.xml.rels') || '<Relationships/>');
    const targets = {};
    byTag(rels, 'Relationship').forEach(function (r) { targets[r.getAttribute('Id')] = r.getAttribute('Target'); });
    const shared = zip.has('xl/sharedStrings.xml')
      ? byTag(xml(await zip.text('xl/sharedStrings.xml')), 'si').map(textOf) : [];
    const sheets = byTag(workbook, 'sheet').map(function (s) {
      const rid = s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || s.getAttribute('r:id');
      let target = targets[rid] || '';
      target = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
      return { name: s.getAttribute('name'), path: target };
    }).filter(function (s) { return zip.has(s.path); });
    if (!sheets.length) throw new Error('El Excel no contiene hojas legibles.');
    return {
      sheetNames: sheets.map(function (s) { return s.name; }),
      readSheet: async function (index) {
        const doc = xml(await zip.text(sheets[index].path));
        return byTag(doc, 'row').map(function (row) {
          const out = [];
          byTag(row, 'c').forEach(function (c, pos) {
            const col = columnIndex(c.getAttribute('r'));
            const type = c.getAttribute('t');
            const v = byTag(c, 'v')[0];
            let value = '';
            if (type === 's') value = v ? shared[Number(v.textContent)] || '' : '';
            else if (type === 'inlineStr') value = textOf(c);
            else value = v ? v.textContent : '';
            out[col >= 0 ? col : pos] = value;
          });
          return Array.from(out, function (x) { return x == null ? '' : String(x); });
        });
      }
    };
  }

  /* ---------- CSV (separador , ; o tabulador, comillas dobles) ---------- */
  function parseCsv(text) {
    text = text.replace(/^\uFEFF/, '');
    const firstLine = text.split(/\r?\n/, 1)[0];
    const sep = [';', ',', '\t'].sort(function (a, b) { return firstLine.split(b).length - firstLine.split(a).length; })[0];
    const rows = [];
    let row = [], field = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (ch === '"') quoted = false;
        else field += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === sep) { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field); rows.push(row); row = []; field = '';
      } else field += ch;
    }
    if (field || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  async function open(file) {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
    if (isZip) return readXlsx(buffer);
    if (/\.xls$/i.test(file.name)) throw new Error('El formato .xls antiguo no está admitido. Guarda el archivo como .xlsx o .csv.');
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
    catch (e) { text = new TextDecoder('windows-1252').decode(buffer); }
    const rows = parseCsv(text);
    return { sheetNames: ['CSV'], readSheet: async function () { return rows; } };
  }

  /** Convierte filas en { headers, records }, usando la primera fila no vacía como cabecera. */
  function table(rows) {
    const nonEmpty = function (r) { return r.some(function (v) { return String(v).trim(); }); };
    const start = rows.findIndex(nonEmpty);
    if (start < 0) return { headers: [], records: [] };
    const width = rows.reduce(function (n, r) { return Math.max(n, r.length); }, 0);
    const used = {};
    const headers = [];
    for (let i = 0; i < width; i++) {
      let h = String(rows[start][i] || '').trim() || 'Columna ' + (i + 1);
      let name = h, k = 2;
      while (used[name]) name = h + ' (' + k++ + ')';
      used[name] = true;
      headers.push(name);
    }
    const records = rows.slice(start + 1).filter(nonEmpty).map(function (r) {
      const o = {};
      headers.forEach(function (h, i) { o[h] = String(r[i] == null ? '' : r[i]).trim(); });
      return o;
    });
    return { headers: headers, records: records };
  }

  const api = { open: open, table: table, parseCsv: parseCsv, columnIndex: columnIndex };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.SSGExcel = api;
}());
