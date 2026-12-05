/* =========================================================
   doc-utils.js — pure document, address, parser, zip & QA
   sanity helpers shared cleanly across SSV desktop, web,
   phone, and Node unit tests (no DOM required).
   ========================================================= */
(function (root) {
  'use strict';

  const round2 = (n) => Math.round((Number(n) || 0) * 100 + Number.EPSILON) / 100;
  const num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };

  const GST_STATE_NAMES = {
    '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
    '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar',
    '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram',
    '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand',
    '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu',
    '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala',
    '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar Islands', '36': 'Telangana',
    '37': 'Andhra Pradesh', '38': 'Ladakh'
  };
  const stateFromGstin = (gstin) => GST_STATE_NAMES[String(gstin || '').trim().slice(0, 2)] || '';

  function acNorm(s) {
    return String(s == null ? '' : s).toUpperCase()
      .replace(/[”“"']/g, '"')
      .replace(/½/g, ' 1/2').replace(/¼/g, ' 1/4').replace(/¾/g, ' 3/4')
      .replace(/⅓/g, ' 1/3').replace(/⅔/g, ' 2/3').replace(/⅛/g, ' 1/8')
      .replace(/\s*-\s*/g, ' ')
      .replace(/[^A-Z0-9"\/. ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function stateCodeOfName(stateStr) {
    const s = acNorm(stateStr).replace(/^\d+\s+/, '');
    if (!s) return '';
    for (const code of Object.keys(GST_STATE_NAMES)) {
      if (acNorm(GST_STATE_NAMES[code]) === s) return code;
    }
    return '';
  }

  function parseRateExpr(expr) {
    const s = String(expr == null ? '' : expr).trim();
    if (!s) return null;
    const parts = s.split(/[x×*]/i)
      .map((p) => p.replace(/[^\d.]/g, ''))
      .filter((p) => p !== '')
      .map(Number)
      .filter((n) => isFinite(n));
    if (!parts.length) return null;
    return round2(parts.reduce((a, b) => a * b, 1));
  }

  function printableLine(l) {
    return !!l && (
      String(l.description || '').trim() !== '' ||
      num(l.unitPrice) !== 0 ||
      parseRateExpr(l.rateExpr) != null
    );
  }

  function hasAnyHsn(lines) {
    return (lines || []).some((l) => l && !l.sectionHeading && printableLine(l) && String(l.hsn || '').trim() !== '');
  }

  const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  function gstinOk(v) {
    const g = String(v || '').replace(/\s+/g, '').toUpperCase();
    if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return false;
    let sum = 0;
    for (let i = 0; i < 14; i++) {
      const p = GSTIN_CHARS.indexOf(g[i]) * (i % 2 ? 2 : 1);
      sum += Math.floor(p / 36) + (p % 36);
    }
    return GSTIN_CHARS[(36 - (sum % 36)) % 36] === g[14];
  }
  function phoneOk(v) {
    const parts = String(v || '').split(/[,;\/]| {2,}/).map((x) => x.replace(/\D/g, '')).filter(Boolean);
    if (!parts.length) return false;
    return parts.every((d) => {
      const n = d.replace(/^(91|0)(?=\d{10}$)/, '');
      return /^[6-9]\d{9}$/.test(n) || /^0\d{9,11}$/.test(d);
    });
  }
  const pinOk = (v) => /^[1-9]\d{5}$/.test(String(v || '').replace(/\s+/g, ''));
  const ewayOk = (v) => /^\d{12}$/.test(String(v || '').replace(/\s+/g, ''));

  const JUNK_LINE = /shipping address|billing address|invoice\W*no|quotation\W*no|^pin\b|pin\s*code|\bSER\/|\bQTN\/|gst\s*in|gstin|\bcell\b|\bph(one)?\s*[:.]|e\s*-?\s*mail|@|iec\s*no|state\s*code/i;
  const DOC_START = /^(quotation|proforma\s*invoice|tax\s*invoice|invoice\b|delivery\s*challan|estimate\b|date\s*[:\-]|s\.?\s*no\b|sl\.?\s*no\b|work\b|description\b|unit\s*rate|total\b|transfer\b|\d+\s*-?\s*tone?\b|fire\s*tube|s\.?\s*description|\d+\s*tph\b|boiler\s+err?ection|\d{1,2}\s+\D.*\d[\d,]*$)/i;
  const GREETING = /^(respected\s+sir|dear\s+sir|sir\b|to\s*[:,]?$)/i;

  function tidyName(n) {
    let t = String(n || '').replace(GREETING, '').replace(/\b(invoice|quotation)\W*no\b.*$/i, '').replace(/\b(cell|ph|mobile)\b.*$/i, '').replace(/\s+/g, ' ').trim();
    const w = t.split(' ');
    if (w.length >= 2 && w.length % 2 === 0 && w.slice(0, w.length / 2).join(' ').toUpperCase() === w.slice(w.length / 2).join(' ').toUpperCase()) {
      t = w.slice(0, w.length / 2).join(' ');
    }
    return t || String(n || '').trim();
  }

  function dedupePhoneList(val) {
    const seen = new Set(), out = [];
    String(val || '').split(/[,\n/]+/).forEach((raw) => {
      const t = raw.replace(/\s+/g, ' ').trim();
      if (!t) return;
      const digits = t.replace(/\D/g, '').slice(-10) || t.toLowerCase();
      if (seen.has(digits)) return;
      seen.add(digits);
      out.push(t);
    });
    return out.join(', ');
  }

  function dedupeEmailList(val) {
    const seen = new Set(), out = [];
    String(val || '').split(/[,\n]+/).forEach((raw) => {
      const t = raw.replace(/\s+/g, ' ').trim();
      if (!t) return;
      const k = t.toLowerCase();
      if (seen.has(k)) return;
      seen.add(k);
      out.push(t);
    });
    return out.join(', ');
  }

  function cleanTextLinesOnly(str) {
    const seen = new Set(), out = [];
    String(str || '').replace(/\r\n?/g, '\n').split('\n').forEach((raw) => {
      const t = raw.replace(/[ \t]+/g, ' ').trim();
      if (!t) return;
      const k = t.toUpperCase();
      if (seen.has(k)) return;
      seen.add(k);
      out.push(t);
    });
    return out.join('\n');
  }

  function cleanAddressText(addr, opts) {
    opts = opts || {};
    const nameRaw = String(opts.name || '').trim();
    const nameNorm = acNorm(nameRaw);
    const altNorm = acNorm(opts.altName || '');
    const gst = String(opts.gstin || '').replace(/\s+/g, '').toUpperCase();
    const pin = String(opts.pin || '').replace(/\D/g, '');
    const phoneDigits = String(opts.phone || '').split(/[,/\s]+/).map((x) => x.replace(/\D/g, '').slice(-10)).filter((x) => x.length >= 8);
    const emailLow = String(opts.email || '').trim().toLowerCase();
    const stateNorm = acNorm(opts.state || '');
    const stripInline = opts.stripInline !== false;
    const dropJunk = opts.dropJunk !== false;
    const stopOnDoc = !!opts.stopOnDoc;

    const escName = nameRaw ? nameRaw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+') : '';
    const leadNameRe = escName ? new RegExp('^' + escName + '(?:\\s*[,:\\-./]+\\s*|\\s+)(.+)$', 'i') : null;

    const seen = new Set(), out = [];
    let stopped = false;
    const normalized = String(addr || '').replace(/\r\n?/g, '\n')
      .replace(/([^\s\n])(GST\s*IN\b|GSTIN\s*[:.])/gi, '$1\n$2');
    normalized.split('\n').forEach((raw, idx) => {
      if (stopped) return;
      let l = raw.replace(/[ \t]+/g, ' ').trim();
      if (!l) return;
      l = l.replace(/^(?:billing|shipping|from)\s*address\s*[:.]?\s*/i, '').trim();
      if (!l) return;
      if (/^(?:s\.?\s*no\.?\s+description|sl\.?\s*no\.?\s+description|respected\s+sir|dear\s+sir|to\s*[:,]?$)/i.test(l)) return;
      if (stopOnDoc && DOC_START.test(l) && !JUNK_LINE.test(l)) { stopped = true; return; }

      let ln = acNorm(l);
      if ((nameNorm && ln === nameNorm) || (altNorm && ln === altNorm)) return;
      if (dropJunk && JUNK_LINE.test(l)) return;
      if (dropJunk && ((nameNorm && ln.indexOf(nameNorm) === 0 && JUNK_LINE.test(l)) ||
          (altNorm && ln.indexOf(altNorm) === 0 && JUNK_LINE.test(l)))) return;
      if (leadNameRe && idx <= 1) {
        const lm = l.match(leadNameRe);
        if (lm && lm[1] && lm[1].trim().length >= 5) l = lm[1].trim();
      }

      if (stripInline) {
        if (gst) l = l.replace(new RegExp('[,.\\s]*(?:gst\\s*in\\.?\\s*(?:no\\.?\\s*)?|gstin)\\s*[:.]?\\s*' + gst + '\\b', 'gi'), '').trim();
        if (phoneDigits.length) {
          l = l.replace(/[.,\s]*(?:\bcell\b|\bmob(?:ile)?\b|\bph(?:one)?\b)\s*[:.]?\s*(?:\+?91[\s-]*)?[\d\s\-/]{8,25}$/gi, (full) => {
            const d = full.replace(/\D/g, '').slice(-10);
            return phoneDigits.some((p) => d && (d === p || full.replace(/\D/g, '').includes(p))) ? '' : full;
          }).trim();
        }
        if (pin) l = l.replace(new RegExp('[,.\\s]*pin(?:\\s*code)?\\s*[:.-]?\\s*' + pin + '\\b', 'gi'), '').trim();
        if (stateNorm) {
          l = l.replace(/(?:^|[.,\s;:\-]+)(?:state\s*[:.-]?\s*)?([a-z][a-z\s&]+?)(?:,\s*india)?[.,\s]*$/i, (full, st) =>
            acNorm(st) === stateNorm ? '' : full).trim();
        }
        l = l.replace(/[,\s]+$/, '').trim();
      }
      if (!l) return;

      ln = acNorm(l);
      if (!ln || (nameNorm && ln === nameNorm) || (altNorm && ln === altNorm)) return;
      if (gst && /^(?:gst\s*in|gstin)/i.test(l) && l.toUpperCase().replace(/\s+/g, '').includes(gst)) return;
      if (pin && /^(?:pin|pincode|pin\s*code)\b/i.test(l) && l.replace(/\D/g, '').includes(pin)) return;
      if (stateNorm && /^state\b/i.test(l) && acNorm(l).includes(stateNorm)) return;
      if (emailLow && l.toLowerCase().replace(/^e[\s-]*mail\s*[:.]?\s*/i, '') === emailLow) return;
      if (phoneDigits.length && /^(?:cell|ph|phone|mob|mobile)\b/i.test(l)) {
        const ld = l.replace(/\D/g, '');
        if (phoneDigits.some((p) => ld.includes(p))) return;
      }

      if (seen.has(ln)) return;
      seen.add(ln);
      out.push(l);
    });
    return out.join('\n');
  }

  function cleanPartyObject(src, opts) {
    const p = Object.assign({}, src || {});
    const rawName = String(p.name || '').trim();
    p.name = tidyName(p.name);
    p.gstin = String(p.gstin || '').replace(/\s+/g, '').toUpperCase();
    const pinDigits = String(p.pin || '').replace(/\D/g, '');
    p.pin = pinDigits.length === 6 ? pinDigits : String(p.pin || '').trim();
    p.state = String(p.state || '').trim();
    p.phone = dedupePhoneList(p.phone);
    p.email = dedupeEmailList(p.email);
    p.contact = String(p.contact || '').replace(/\s+/g, ' ').trim();

    const rawAddr = String(p.address || '');
    if (!p.gstin) {
      const gm = rawAddr.toUpperCase().match(/\b\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]\b/);
      if (gm) p.gstin = gm[0];
    }
    if (!p.pin) {
      const pm = rawAddr.match(/\bpin(?:\s*code)?\W*(\d{3})\s?(\d{3})\b/i);
      if (pm) p.pin = pm[1] + pm[2];
    }
    if (!p.phone) {
      const phm = rawAddr.match(/(?:cell|ph|mobile|mob)\s*[:.]?\s*((?:\+?91[\s-]*)?\d[\d\s\-]{8,16})/i);
      if (phm) {
        const d = phm[1].replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
        if (d.length >= 10) p.phone = d.slice(-10);
      }
    }
    if (!p.state) {
      const sm = rawAddr.match(/^state\s*[:.\-]?\s*([A-Za-z][A-Za-z &]+)$/im);
      if (sm) p.state = sm[1].trim();
    }
    if (!p.state && p.gstin) p.state = stateFromGstin(p.gstin) || '';

    p.address = cleanAddressText(rawAddr, {
      name: p.name, altName: rawName, gstin: p.gstin, pin: p.pin, phone: p.phone, email: p.email, state: p.state,
      stripInline: true, dropJunk: true, stopOnDoc: !!(opts && opts.stopOnDoc)
    });
    if (!p.pin && p.address) {
      const ap = p.address.replace(/\n/g, ' ').match(/\b(\d{3})\s?(\d{3})\b/);
      if (ap) p.pin = ap[1] + ap[2];
    }
    return p;
  }

  function cleanCompanySettings(s) {
    if (!s || typeof s !== 'object') return false;
    const co = s.company || (s.company = {});
    const snap = JSON.stringify({ brandLines: s.brandLines, co: co });
    if (typeof s.brandLines === 'string') s.brandLines = cleanTextLinesOnly(s.brandLines);
    co.name = String(co.name || '').replace(/\s+/g, ' ').trim();
    co.fromName = String(co.fromName || '').replace(/\s+/g, ' ').trim();
    co.gst = String(co.gst || '').replace(/\s+/g, '').toUpperCase();
    co.iec = String(co.iec || '').replace(/\s+/g, '').toUpperCase();
    co.phone = dedupePhoneList(co.phone);
    co.email = String(co.email || '').replace(/\s+/g, ' ').trim();
    co.contactPerson = String(co.contactPerson || '').replace(/\s+/g, ' ').trim();
    co.contactMobile = dedupePhoneList(co.contactMobile);
    co.contactEmail = dedupeEmailList(co.contactEmail);
    co.address = cleanAddressText(co.address, { name: co.name, altName: co.fromName, stripInline: false, dropJunk: false });
    co.branchAddress = cleanAddressText(co.branchAddress, { name: co.name, altName: co.fromName, stripInline: false, dropJunk: false });
    co.fromAddress = cleanAddressText(co.fromAddress, { name: co.fromName, altName: co.name, stripInline: false, dropJunk: false });
    return JSON.stringify({ brandLines: s.brandLines, co: co }) !== snap;
  }

  function parseDocQtyAndUnit(raw) {
    const s = String(raw || '').trim();
    if (!s) return { qty: 1, unit: '' };
    const m = s.match(/^(\d+(?:,\d+)*(?:\.\d+)?)\s*([A-Za-z.\-\/%]+)?$/);
    if (m) return { qty: parseFloat(m[1].replace(/,/g, '')) || 1, unit: (m[2] || '').trim() };
    const n = parseFloat(s.replace(/,/g, ''));
    return { qty: isFinite(n) && n > 0 ? n : 1, unit: '' };
  }

  function parseDocRateCell(raw, qty) {
    const s = String(raw || '').trim();
    if (!s) return { unitPrice: 0, rateExpr: '' };
    if (/^\d+(?:\.\d+)?\s*[x×*]\s*[\d,]+/i.test(s)) {
      const nums = s.split(/\s*[x×*]\s*/i).map((x) => parseFloat(x.replace(/,/g, '')));
      if (nums.length >= 2 && nums.every((v) => isFinite(v) && v >= 0)) {
        const prod = nums.reduce((a, b) => a * b, 1);
        return { unitPrice: qty ? Math.round((prod / qty) * 100) / 100 : prod, rateExpr: s };
      }
    }
    const cleaned = s.replace(/\b(?:rs|inr)\.?\s*/gi, '').replace(/[₹,]/g, '');
    const m = cleaned.match(/-?\d+(?:\.\d+)?/);
    const n = m ? parseFloat(m[0]) : NaN;
    return { unitPrice: isFinite(n) ? n : 0, rateExpr: '' };
  }

  function parseAssistPartySegment(seg) {
    let s = String(seg || '').trim();
    const out = { customerName: '', customerAddress: '', customerGstin: '', customerPhone: '', customerPin: '', customerState: '' };
    if (!s) return out;
    const gm = s.toUpperCase().match(/\b\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]\b/);
    if (gm) {
      out.customerGstin = gm[0];
      s = s.replace(new RegExp('(?:gst\\s*in|gstin)?\\s*[:\\-]?\\s*' + gm[0], 'i'), ' ');
    }
    const phm = s.match(/(?:cell|ph|phone|mob(?:ile)?)\s*[:.\-]?\s*((?:\+?91[\s-]*)?\d[\d\s\-]{8,14})/i);
    if (phm) {
      const d = phm[1].replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
      if (d.length >= 10) out.customerPhone = d.slice(-10);
      s = s.replace(phm[0], ' ');
    }
    const pm = s.match(/\b(?:pin(?:\s*code)?\s*[:.\-]?\s*)?(\d{6})\b/i);
    if (pm) {
      out.customerPin = pm[1];
      s = s.replace(new RegExp('(?:pin(?:\\s*code)?\\s*[:.\\-]?)?\\s*' + pm[1] + '\\b', 'i'), ' ');
    }
    const addrSplit = s.match(/^(.+?)\s*,?\s*\b(?:address|addr)\s*[:\-]\s*(.+)$/i);
    if (addrSplit) {
      out.customerName = addrSplit[1].replace(/[,\s]+$/, '').trim();
      out.customerAddress = addrSplit[2].replace(/\s*,\s*$/, '').trim();
    } else {
      const parts = s.split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean);
      out.customerName = (parts.shift() || '').trim();
      if (parts.length) out.customerAddress = parts.join(', ');
    }
    out.customerAddress = out.customerAddress.replace(/\s+/g, ' ').replace(/^[,\s-]+|[,\s-]+$/g, '').trim();
    out.customerName = out.customerName.replace(/\s+/g, ' ').replace(/^[,\s-]+|[,\s-]+$/g, '').trim();
    if (!out.customerState && out.customerGstin) out.customerState = stateFromGstin(out.customerGstin) || '';
    return out;
  }

  let CRC32_TABLE = null;
  function crc32Bytes(bytes) {
    if (!CRC32_TABLE) {
      CRC32_TABLE = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC32_TABLE[i] = c >>> 0;
      }
    }
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function buildZipStore(entries) {
    const te = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    entries.forEach((ent) => {
      const nameBytes = te.encode(ent.name);
      const data = ent.data instanceof Uint8Array ? ent.data : te.encode(String(ent.data || ''));
      const crc = crc32Bytes(data);
      const lh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034B50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, 0, true);
      lv.setUint16(12, 0x5421, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);
      localParts.push(lh, data);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014B50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x5421, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      centralParts.push(ch);
      offset += lh.length + data.length;
    });
    const cdSize = centralParts.reduce((a, p) => a + p.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054B50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const out = new Uint8Array(offset + cdSize + eocd.length);
    let p = 0;
    localParts.forEach((b) => { out.set(b, p); p += b.length; });
    centralParts.forEach((b) => { out.set(b, p); p += b.length; });
    out.set(eocd, p);
    return out;
  }

  /** Pre-print / pre-save sanity warnings for an open document (never blocks saving). */
  function docSanityWarnings(q, co) {
    const out = [];
    if (!q || typeof q !== 'object') return out;
    const c = q.customer || {};
    const coGst = String((co && co.gst) || '36BYIPS9712P1ZV').replace(/\s+/g, '').toUpperCase();
    const coCode = /^\d{2}/.test(coGst) ? coGst.slice(0, 2) : '36';
    const buyerGst = String(c.gstin || '').replace(/\s+/g, '').toUpperCase();
    const buyerCode = (/^\d{2}/.test(buyerGst) ? buyerGst.slice(0, 2) : '') || stateCodeOfName(c.state);

    const t1On = !!(q.tax1 && q.tax1.on), t2On = !!(q.tax2 && q.tax2.on);
    const t1Lbl = String((q.tax1 && q.tax1.label) || '').toUpperCase();
    const t2Lbl = String((q.tax2 && q.tax2.label) || '').toUpperCase();
    const hasCgstSgst = (t1On && /CGST|SGST/.test(t1Lbl)) || (t2On && /CGST|SGST/.test(t2Lbl));
    const hasIgst = (t1On && /IGST/.test(t1Lbl)) || (t2On && /IGST/.test(t2Lbl));

    if (buyerCode && GST_STATE_NAMES[buyerCode] && (hasCgstSgst || hasIgst)) {
      if (buyerCode === coCode && hasIgst && !hasCgstSgst) {
        out.push({
          code: 'tax_intrastate',
          text: 'Buyer is in ' + GST_STATE_NAMES[buyerCode] + ' (same state as your firm) — CGST + SGST usually applies instead of IGST.'
        });
      } else if (buyerCode !== coCode && hasCgstSgst && !hasIgst) {
        out.push({
          code: 'tax_interstate',
          text: 'Interstate buyer (' + GST_STATE_NAMES[buyerCode] + ') — check whether IGST applies instead of CGST + SGST.'
        });
      }
    }

    const lines = Array.isArray(q.lines) ? q.lines : [];
    if (q.layout !== 'B' || q.dcShowRates) {
      const zeroCount = lines.filter((l) =>
        l && !l.sectionHeading && String(l.description || '').trim() !== '' &&
        num(l.unitPrice) <= 0 && parseRateExpr(l.rateExpr) == null &&
        (l.amountOverride == null || l.amountOverride === '')
      ).length;
      if (zeroCount > 0) {
        out.push({
          code: 'zero_rate',
          text: zeroCount + ' item' + (zeroCount === 1 ? ' has' : 's have') + ' a ₹0 rate — confirm before sending.'
        });
      }
    }

    if (String(c.gstin || '').trim() && !gstinOk(c.gstin)) {
      out.push({ code: 'bad_gstin', text: 'Buyer GSTIN "' + String(c.gstin).trim() + '" failed check digit / format check.' });
    }
    if (String(c.phone || '').trim() && !phoneOk(c.phone)) {
      out.push({ code: 'bad_phone', text: 'Buyer phone "' + String(c.phone).trim() + '" does not look like a 10-digit number.' });
    }
    if (String(c.pin || '').trim() && !pinOk(c.pin)) {
      out.push({ code: 'bad_pin', text: 'PIN "' + String(c.pin).trim() + '" should be 6 digits.' });
    }
    if (String(q.ewayNo || '').trim() && !ewayOk(q.ewayNo)) {
      out.push({ code: 'bad_eway', text: 'E-Way Bill "' + String(q.ewayNo).trim() + '" should be 12 digits.' });
    }
    return out;
  }

  /** Group duplicate customers by normalized GSTIN or normalized name into flat {keep, drop, reason} pairs.
      Uses Union-Find so transitive links resolve to one canonical keeper, while refusing to merge
      two records that hold distinct non-empty GSTINs. */
  function findDuplicateCustPairs(customers) {
    const list = Array.isArray(customers) ? customers.filter((c) => c && c.id) : [];
    const n = list.length;
    if (n < 2) return [];

    const parent = Array.from({ length: n }, (_, i) => i);
    const hasGstReason = new Array(n).fill(false);
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const compGstSet = (root) => {
      const set = new Set();
      for (let i = 0; i < n; i++) {
        if (find(i) !== root) continue;
        const g = String(list[i].gstin || '').replace(/\s+/g, '').toUpperCase();
        if (g) set.add(g);
      }
      return set;
    };
    const union = (a, b, isGst) => {
      const ra = find(a), rb = find(b);
      if (ra === rb) { if (isGst) hasGstReason[ra] = true; return true; }
      if (!isGst) {
        const ga = compGstSet(ra), gb = compGstSet(rb);
        if (ga.size && gb.size) {
          for (const g of ga) if (!gb.has(g)) return false;
        }
      }
      parent[rb] = ra;
      if (isGst || hasGstReason[rb]) hasGstReason[ra] = true;
      return true;
    };

    const byGst = new Map(), byName = new Map();
    list.forEach((c, idx) => {
      const g = String(c.gstin || '').replace(/\s+/g, '').toUpperCase();
      const nm = acNorm(c.name);
      if (g) { if (!byGst.has(g)) byGst.set(g, idx); else union(byGst.get(g), idx, true); }
      if (nm) { if (!byName.has(nm)) byName.set(nm, idx); else union(byName.get(nm), idx, false); }
    });

    const fields = ['name', 'address', 'pin', 'state', 'phone', 'gstin', 'contact', 'email'];
    const score = (c) => {
      const g = String(c.gstin || '').replace(/\s+/g, '').toUpperCase();
      const validG = g && gstinOk(g) ? 1000 : (g ? 200 : 0);
      const filled = fields.reduce((s, f) => s + (String(c[f] || '').trim() ? 1 : 0), 0);
      const addrLen = Math.min(200, String(c.address || '').trim().length) / 200;
      return validG + filled * 20 + addrLen;
    };

    const groups = new Map();
    for (let i = 0; i < n; i++) {
      const r = find(i);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(list[i]);
    }

    const pairs = [];
    for (const [root, members] of groups.entries()) {
      if (members.length < 2) continue;
      const sorted = members.slice().sort((a, b) => score(b) - score(a) || String(a.id).localeCompare(String(b.id)));
      const keep = sorted[0];
      const reason = hasGstReason[root] ? 'Same GSTIN' : 'Same name';
      for (let k = 1; k < sorted.length; k++) {
        pairs.push({ keep: keep, drop: sorted[k], reason: reason });
      }
    }
    return pairs;
  }

  const api = {
    GST_STATE_NAMES: GST_STATE_NAMES,
    stateFromGstin: stateFromGstin,
    stateCodeOfName: stateCodeOfName,
    acNorm: acNorm,
    round2: round2,
    num: num,
    parseRateExpr: parseRateExpr,
    printableLine: printableLine,
    hasAnyHsn: hasAnyHsn,
    gstinOk: gstinOk,
    phoneOk: phoneOk,
    pinOk: pinOk,
    ewayOk: ewayOk,
    JUNK_LINE: JUNK_LINE,
    DOC_START: DOC_START,
    GREETING: GREETING,
    tidyName: tidyName,
    dedupePhoneList: dedupePhoneList,
    dedupeEmailList: dedupeEmailList,
    cleanTextLinesOnly: cleanTextLinesOnly,
    cleanAddressText: cleanAddressText,
    cleanPartyObject: cleanPartyObject,
    cleanCompanySettings: cleanCompanySettings,
    parseDocQtyAndUnit: parseDocQtyAndUnit,
    parseDocRateCell: parseDocRateCell,
    parseAssistPartySegment: parseAssistPartySegment,
    crc32Bytes: crc32Bytes,
    buildZipStore: buildZipStore,
    docSanityWarnings: docSanityWarnings,
    findDuplicateCustPairs: findDuplicateCustPairs
  };

  root.SSVDocUtils = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
