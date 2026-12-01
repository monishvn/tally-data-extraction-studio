/* Lightweight local XLSX reader/writer. Files are handled in the browser only. */
(function () {
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function bytesToString(bytes) { return dec.decode(bytes); }
  function xmlDoc(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('The workbook contains an invalid XML part.');
    return doc;
  }
  function colNumber(ref) {
    const letters = (ref || '').replace(/[0-9]/g, '').toUpperCase();
    let n = 0;
    for (const c of letters) n = n * 26 + c.charCodeAt(0) - 64;
    return Math.max(0, n - 1);
  }
  function columnName(index) {
    let n = index + 1, out = '';
    while (n) { const r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = Math.floor((n - 1) / 26); }
    return out;
  }
  async function inflateRaw(bytes, maxOutput = 128 * 1024 * 1024) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot decompress XLSX files. Please use a current version of Chrome or Edge.');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = stream.getReader(); const chunks = []; let total = 0;
    while (true) {
      const part = await reader.read(); if (part.done) break;
      total += part.value.length;
      if (total > maxOutput) { await reader.cancel(); throw new Error('The XLSX archive expands beyond the safe 128 MB import limit.'); }
      chunks.push(part.value);
    }
    const out = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
    return out;
  }
  async function unzip(file) {
    const buf = await file.arrayBuffer();
    const dv = new DataView(buf);
    let eocd = -1;
    for (let i = Math.max(0, buf.byteLength - 65557); i <= buf.byteLength - 22; i++) {
      if (dv.getUint32(i, true) === 0x06054b50) eocd = i;
    }
    if (eocd < 0) throw new Error('This does not appear to be a valid XLSX workbook.');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const files = new Map(); let totalUncompressed = 0;
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const compressedSize = dv.getUint32(p + 20, true);
      const uncompressedSize = dv.getUint32(p + 24, true);
      totalUncompressed += uncompressedSize;
      if (uncompressedSize > 128 * 1024 * 1024 || totalUncompressed > 256 * 1024 * 1024) throw new Error('The XLSX archive is too large after decompression (safe limit: 256 MB).');
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const localOffset = dv.getUint32(p + 42, true);
      const name = bytesToString(new Uint8Array(buf, p + 46, nameLen)).replace(/^\//, '');
      if (dv.getUint32(localOffset, true) !== 0x04034b50) throw new Error('The XLSX archive is damaged.');
      const localNameLen = dv.getUint16(localOffset + 26, true);
      const localExtraLen = dv.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      const compressed = new Uint8Array(buf, dataStart, compressedSize);
      let content;
      if (method === 0) content = new Uint8Array(compressed);
      else if (method === 8) content = await inflateRaw(compressed, Math.min(128 * 1024 * 1024, uncompressedSize + 1024));
      else { p += 46 + nameLen + extraLen + commentLen; continue; }
      files.set(name, content);
      p += 46 + nameLen + extraLen + commentLen;
    }
    return files;
  }
  function firstText(node, selector) {
    const found = node.querySelector(selector);
    return found ? found.textContent : '';
  }
  async function readXlsx(file) {
    const files = await unzip(file);
    const wbBytes = files.get('xl/workbook.xml');
    if (!wbBytes) throw new Error('The workbook is missing its workbook definition.');
    const wb = xmlDoc(bytesToString(wbBytes));
    const relsBytes = files.get('xl/_rels/workbook.xml.rels');
    const rels = relsBytes ? xmlDoc(bytesToString(relsBytes)) : null;
    const relMap = new Map();
    if (rels) for (const r of rels.getElementsByTagName('Relationship')) relMap.set(r.getAttribute('Id'), r.getAttribute('Target'));
    const sharedBytes = files.get('xl/sharedStrings.xml');
    const shared = [];
    if (sharedBytes) {
      const sharedDoc = xmlDoc(bytesToString(sharedBytes));
      for (const si of sharedDoc.getElementsByTagName('si')) shared.push(Array.from(si.getElementsByTagName('t')).map(x => x.textContent).join(''));
    }
    const sheets = Array.from(wb.getElementsByTagName('sheet'));
    const results = [];
    for (let s = 0; s < sheets.length; s++) {
      const sheet = sheets[s];
      const relId = sheet.getAttribute('r:id') || sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      let target = relMap.get(relId) || `worksheets/sheet${s + 1}.xml`;
      target = target.replace(/^\//, '');
      if (!target.startsWith('xl/')) target = `xl/${target.replace(/^\.\//, '')}`;
      const sheetBytes = files.get(target);
      if (!sheetBytes) continue;
      const doc = xmlDoc(bytesToString(sheetBytes));
      const matrix = [];
      for (const row of doc.getElementsByTagName('row')) {
        const values = [];
        for (const cell of row.getElementsByTagName('c')) {
          const index = colNumber(cell.getAttribute('r'));
          const type = cell.getAttribute('t');
          let value = firstText(cell, 'v');
          if (type === 's') value = shared[Number(value)] ?? '';
          else if (type === 'inlineStr') value = Array.from(cell.getElementsByTagName('t')).map(x => x.textContent).join('');
          else if (type === 'b') value = value === '1';
          else if (type === 'str') value = value;
          else if (value !== '' && Number.isFinite(Number(value))) value = Number(value);
          values[index] = value;
        }
        matrix.push(values);
      }
      const nonEmpty = matrix.filter(r => r.some(v => v !== undefined && v !== ''));
      if (!nonEmpty.length) continue;
      const headers = nonEmpty[0].map((h, i) => String(h ?? '').trim() || `Column ${i + 1}`);
      const records = nonEmpty.slice(1).map(row => {
        const obj = {};
        headers.forEach((h, i) => { obj[h] = row[i] ?? ''; });
        return obj;
      }).filter(row => Object.values(row).some(v => v !== ''));
      results.push({ name: `${file.name} · ${sheet.getAttribute('name') || `Sheet ${s + 1}`}`, records });
    }
    if (!results.length) throw new Error('No usable worksheets were found in this workbook.');
    return results;
  }

  const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); table[n] = c >>> 0; }
    return table;
  })();
  function crc32(bytes) { let c = 0xffffffff; for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function u16(view, o, v) { view.setUint16(o, v, true); }
  function u32(view, o, v) { view.setUint32(o, v >>> 0, true); }
  function concat(parts) { const total = parts.reduce((n, p) => n + p.length, 0); const out = new Uint8Array(total); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; }
  function zipStore(entries) {
    const locals = [], centrals = []; let offset = 0;
    for (const [name, text] of entries) {
      const nameBytes = enc.encode(name), data = typeof text === 'string' ? enc.encode(text) : text, crc = crc32(data);
      const local = new Uint8Array(30 + nameBytes.length + data.length), lv = new DataView(local.buffer);
      u32(lv, 0, 0x04034b50); u16(lv, 4, 20); u16(lv, 6, 0x0800); u16(lv, 8, 0); u16(lv, 10, 0); u16(lv, 12, 0);
      u32(lv, 14, crc); u32(lv, 18, data.length); u32(lv, 22, data.length); u16(lv, 26, nameBytes.length); u16(lv, 28, 0);
      local.set(nameBytes, 30); local.set(data, 30 + nameBytes.length); locals.push(local);
      const central = new Uint8Array(46 + nameBytes.length), cv = new DataView(central.buffer);
      u32(cv, 0, 0x02014b50); u16(cv, 4, 20); u16(cv, 6, 20); u16(cv, 8, 0x0800); u16(cv, 10, 0); u16(cv, 12, 0); u16(cv, 14, 0);
      u32(cv, 16, crc); u32(cv, 20, data.length); u32(cv, 24, data.length); u16(cv, 28, nameBytes.length); u16(cv, 30, 0); u16(cv, 32, 0); u16(cv, 34, 0); u16(cv, 36, 0); u32(cv, 38, 0); u32(cv, 42, offset);
      central.set(nameBytes, 46); centrals.push(central); offset += local.length;
    }
    const centralSize = centrals.reduce((n, c) => n + c.length, 0);
    const end = new Uint8Array(22), ev = new DataView(end.buffer);
    u32(ev, 0, 0x06054b50); u16(ev, 4, 0); u16(ev, 6, 0); u16(ev, 8, entries.length); u16(ev, 10, entries.length); u32(ev, 12, centralSize); u32(ev, 16, offset); u16(ev, 20, 0);
    return concat([...locals, ...centrals, end]);
  }
  function xmlEscape(value) { return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;'); }
  function cellXml(value, ref) {
    if (value === null || value === undefined || value === '') return `<c r="${ref}"/>`;
    if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"><v>${value}</v></c>`;
    if (typeof value === 'boolean') return `<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`;
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
  }
  function sheetXml(rows) {
    const xmlRows = rows.map((row, ri) => `<row r="${ri + 1}">${row.map((v, ci) => cellXml(v, `${columnName(ci)}${ri + 1}`)).join('')}</row>`).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xmlRows}</sheetData><autoFilter ref="A1:${columnName(Math.max(0, (rows[0] || []).length - 1))}${Math.max(1, rows.length)}"/></worksheet>`;
  }
  function exportXlsx({ headers, rows, info, filename }) {
    const dataRows = [headers, ...rows.map(row => headers.map(h => row[h]))];
    const infoRows = [['Extraction details', 'Value'], ...info.map(pair => [pair[0], pair[1]])];
    const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Extract" sheetId="1" r:id="rId1"/><sheet name="Extraction Info" sheetId="2" r:id="rId2"/></sheets></workbook>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`;
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`;
    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
    const zip = zipStore([
      ['[Content_Types].xml', contentTypes], ['_rels/.rels', rootRels], ['xl/workbook.xml', workbook], ['xl/_rels/workbook.xml.rels', rels],
      ['xl/worksheets/sheet1.xml', sheetXml(dataRows)], ['xl/worksheets/sheet2.xml', sheetXml(infoRows)]
    ]);
    const blob = new Blob([zip], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  window.OfficeIO = { readXlsx, exportXlsx };
})();
