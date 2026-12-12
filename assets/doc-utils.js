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

  let OWN_FIRM = { gstin: '', phones: [], emails: [], names: [] };
  function setOwnFirmGuards(g) {
    g = g || {};
    OWN_FIRM = {
      gstin: String(g.gstin || g.gst || '').replace(/\s+/g, '').toUpperCase(),
      phones: [...(g.phones || [])].map((x) => String(x).replace(/\D/g, '').slice(-10)).filter((x) => x.length >= 8),
      emails: [...(g.emails || [])].map((x) => String(x).trim().toLowerCase()).filter(Boolean),
      names: [...(g.names || [])].map((x) => acNorm(x)).filter(Boolean)
    };
  }

  function isOwnFirmEmail(email, ownEmails) {
    const low = String(email || '').trim().toLowerCase();
    if (!low) return false;
    return (ownEmails || []).some((o) => {
      if (!o) return false;
      if (low === o) return true;
      // Catch scraped/truncated own-company emails like ssvengworks111@gmail.c
      return low.length >= 8 && (o.startsWith(low) || low.startsWith(o.replace(/\.com?$/, '')));
    });
  }

  function cleanPartyObject(src, opts) {
    opts = opts || {};
    const p = Object.assign({}, src || {});
    const rawName = String(p.name || '').trim();
    const ownGstin = String(opts.ownGstin || OWN_FIRM.gstin || '').replace(/\s+/g, '').toUpperCase();
    const ownPhones = new Set([...(OWN_FIRM.phones || []), ...(opts.ownPhones || [])].map((x) => String(x).replace(/\D/g, '').slice(-10)).filter((x) => x.length >= 8));
    const ownEmails = [...new Set([...(OWN_FIRM.emails || []), ...(opts.ownEmails || [])].map((x) => String(x).trim().toLowerCase()).filter(Boolean))];

    p.name = tidyName(p.name);
    p.gstin = String(p.gstin || '').replace(/\s+/g, '').toUpperCase();
    if (ownGstin && p.gstin === ownGstin) p.gstin = '';
    const pinDigits = String(p.pin || '').replace(/\D/g, '');
    p.pin = pinDigits.length === 6 ? pinDigits : String(p.pin || '').trim();
    p.state = String(p.state || '').trim();
    p.phone = dedupePhoneList(p.phone);
    if (ownPhones.size && p.phone) {
      p.phone = p.phone.split(',').map((x) => x.trim()).filter((x) => {
        const d = x.replace(/\D/g, '').slice(-10);
        return d && !ownPhones.has(d);
      }).join(', ');
    }
    p.email = dedupeEmailList(p.email);
    if (ownEmails.length && p.email) {
      p.email = p.email.split(',').map((x) => x.trim()).filter((x) => !isOwnFirmEmail(x, ownEmails)).join(', ');
    }
    p.contact = String(p.contact || '').replace(/\s+/g, ' ').trim();

    const rawAddr = String(p.address || '');
    if (!p.gstin) {
      const gm = rawAddr.toUpperCase().match(/\b\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]\b/);
      if (gm && gm[0] !== ownGstin) p.gstin = gm[0];
    }
    if (!p.pin) {
      const pm = rawAddr.match(/\bpin(?:\s*code)?\W*(\d{3})\s?(\d{3})\b/i);
      if (pm) p.pin = pm[1] + pm[2];
    }
    if (!p.phone) {
      const phm = rawAddr.match(/(?:cell|ph|mobile|mob)\s*[:.]?\s*((?:\+?91[\s-]*)?\d[\d\s\-]{8,16})/i);
      if (phm) {
        const d = phm[1].replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
        if (d.length >= 10 && !ownPhones.has(d.slice(-10))) p.phone = d.slice(-10);
      }
    }
    if (!p.state) {
      const sm = rawAddr.match(/^state\s*[:.\-]?\s*([A-Za-z][A-Za-z &]+)$/im);
      if (sm) p.state = sm[1].trim();
    }
    if (!p.state && p.gstin) p.state = stateFromGstin(p.gstin) || '';

    p.address = cleanAddressText(rawAddr, {
      name: p.name, altName: rawName, gstin: p.gstin, pin: p.pin,
      phone: [p.phone, ...ownPhones].filter(Boolean).join(','),
      email: p.email, state: p.state,
      stripInline: true, dropJunk: true, stopOnDoc: !!opts.stopOnDoc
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

  /** Parse rate/margin adjustment commands like "1 rs rise", "add 2 rs per kg", "5% markup", "less 10 rs". */
  function parseAssistRateAdjust(text) {
    const t = String(text || '').trim();
    if (!t) return null;
    // Ignore item rate expressions like "10 flange @750" or "change rate of valve to 500"
    if (/@\s*\d/.test(t) || /\brate\s+of\s+.+?\s+to\s+\d/i.test(t)) return null;
    const negRe = /\b(?:less|reduce|decrease|drop|discount|minus)\s+(?:rate\s+)?(?:by\s+)?(?:rs\.?|₹|inr)?\s*(\d+(?:\.\d+)?)\s*(%|percent|rs\.?|₹|rupees?)?/i;
    const posRe = /(?:(?:with|add|plus|\+|increase|raise|hike|give|mark\s*up)\s+(?:rate\s+)?(?:by\s+)?)?(?:rs\.?|₹|inr)?\s*(\d+(?:\.\d+)?)\s*(?:rs\.?|₹|rupees?|%|percent)?\s*(?:rise|extra|more|margin|profit|markup|hike|up)\b|\b(?:increase|raise|hike|add)\s+(?:every\s+)?(?:rate|price|amount)\s+(?:by\s+)?(?:rs\.?|₹|inr)?\s*(\d+(?:\.\d+)?)\s*(%|percent|rs\.?|₹|rupees?)?/i;
    const nm = t.match(negRe);
    if (nm) {
      const v = parseFloat(nm[1]);
      if (isFinite(v) && v > 0) {
        const isPct = /%|percent/i.test(nm[2] || '');
        return isPct ? { delta: 0, pct: -v, label: '-' + v + '%' } : { delta: -v, pct: 0, label: '-Rs ' + v };
      }
    }
    const pm = t.match(posRe);
    if (pm) {
      const rawN = pm[1] || pm[2];
      const v = parseFloat(rawN);
      if (isFinite(v) && v > 0) {
        const isPct = /%|percent/i.test((pm[0] || '') + (pm[3] || ''));
        return isPct ? { delta: 0, pct: v, label: '+' + v + '%' } : { delta: v, pct: 0, label: '+Rs ' + v };
      }
    }
    return null;
  }

  /** Repair missing OCR decimal dot in rate (e.g. 6850 -> 68.50 when 560 * 68.50 == 38360). */
  function repairOcrRateAndTotals(qty, rate, amt) {
    let q = Number(qty) || 0, r = Number(rate) || 0, a = Number(amt) || 0;
    if (q > 0 && a > 0 && r > 0) {
      const diff = Math.abs(q * r - a);
      if (diff > Math.max(2, a * 0.03)) {
        const r100 = round2(r / 100);
        if (Math.abs(q * r100 - a) <= Math.max(2, a * 0.02)) {
          r = r100;
        } else {
          const r10 = round2(r / 10);
          if (Math.abs(q * r10 - a) <= Math.max(2, a * 0.02)) r = r10;
        }
      }
    } else if (!r && q > 0 && a > 0) {
      r = round2(a / q);
    }
    return { qty: q, rate: round2(r), amt: round2(a) };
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

  /** Reconstruct aligned rows and columns from positioned words/items ([{text, x0, y0, x1, y1}]).
      Shared by both PDF.js and Tesseract OCR so table columns and left/right party blocks stay separated. */
  function reconstructTextFromWords(words) {
    const rawClean = (Array.isArray(words) ? words : [])
      .map((w) => ({
        text: String(w && w.text != null ? w.text : '').trim(),
        x0: Number(w && w.x0) || 0,
        y0: Number(w && w.y0) || 0,
        x1: Number(w && w.x1) || ((Number(w && w.x0) || 0) + 1),
        y1: Number(w && w.y1) || ((Number(w && w.y0) || 0) + 10)
      }))
      .filter((w) => w.text !== '');
    if (!rawClean.length) return '';

    const heights = rawClean.map((w) => Math.max(4, w.y1 - w.y0)).sort((a, b) => a - b);
    const medH = Math.max(6, heights[Math.floor(heights.length / 2)] || 12);
    // Drop standalone vertical table-grid border strokes misread by OCR as '|', '[', ']'
    const clean = rawClean.filter((w) => !(/^[\|\[\]]+$/.test(w.text) && ((w.x1 - w.x0) <= Math.max(8, medH * 0.6) || (w.y1 - w.y0) > medH * 1.45)));
    if (!clean.length) return '';
    const yTol = Math.max(3.5, medH * 0.52);

    // Estimate gentle camera/scan skew slope (dy/dx) from horizontally adjacent words
    const slopeSamples = [];
    const byY = clean.slice().sort((a, b) => ((a.y0 + a.y1) / 2) - ((b.y0 + b.y1) / 2) || a.x0 - b.x0);
    for (let i = 0; i < byY.length; i++) {
      const a = byY[i], ax = (a.x0 + a.x1) / 2, ay = (a.y0 + a.y1) / 2;
      for (let j = i + 1; j < byY.length && j <= i + 12; j++) {
        const b = byY[j], bx = (b.x0 + b.x1) / 2, by = (b.y0 + b.y1) / 2;
        if (Math.abs(by - ay) > medH * 0.55) break;
        const dx = bx - ax;
        if (Math.abs(dx) >= medH * 1.4 && Math.abs(dx) <= medH * 28) {
          slopeSamples.push((by - ay) / dx);
        }
      }
    }
    slopeSamples.sort((a, b) => a - b);
    let slope = slopeSamples.length >= 2 ? slopeSamples[Math.floor(slopeSamples.length / 2)] : 0;
    if (Math.abs(slope) < 0.002) slope = 0;
    else if (slope > 0.12) slope = 0.12;
    else if (slope < -0.12) slope = -0.12;

    clean.forEach((w) => {
      w.xMid = (w.x0 + w.x1) / 2;
      w.yDeskew = ((w.y0 + w.y1) / 2) - slope * w.xMid;
    });

    const sorted = clean.slice().sort((a, b) => a.yDeskew - b.yDeskew || a.x0 - b.x0);
    const rows = [];
    sorted.forEach((w) => {
      let hit = null, bestD = Infinity;
      for (let i = rows.length - 1; i >= Math.max(0, rows.length - 8); i--) {
        const d = Math.abs(w.yDeskew - rows[i].yDeskew);
        if (d <= yTol && d < bestD) { bestD = d; hit = rows[i]; }
      }
      if (!hit) rows.push({ yDeskew: w.yDeskew, items: [w] });
      else {
        hit.items.push(w);
        hit.yDeskew = (hit.yDeskew * (hit.items.length - 1) + w.yDeskew) / hit.items.length;
      }
    });

    rows.sort((a, b) => a.yDeskew - b.yDeskew);
    const colGap = Math.max(12, medH * 1.35);
    const spaceGap = Math.max(1.5, medH * 0.14);
    return rows.map((r) => {
      r.items.sort((a, b) => a.x0 - b.x0);
      let line = '', prevX1 = null;
      r.items.forEach((w) => {
        if (prevX1 !== null) {
          const gap = w.x0 - prevX1;
          line += gap >= colGap ? '   ' : (gap > spaceGap ? ' ' : '');
        }
        line += w.text;
        prevX1 = Math.max(prevX1 == null ? -Infinity : prevX1, w.x1);
      });
      return line.trim();
    }).filter(Boolean).join('\n');
  }

  const toPaise = (v) => Math.round((Number(v) || 0) * 100 + Number.EPSILON);
  const fromPaise = (p) => Math.round(Number(p) || 0) / 100;

  function calcLineAmountPaise(l) {
    if (!l || l.sectionHeading) return 0;
    if (l.amountOverride != null && l.amountOverride !== '') return toPaise(num(l.amountOverride));
    const ex = parseRateExpr(l.rateExpr);
    if (ex != null) return toPaise(ex);
    const q100 = Math.round(num(l.qty) * 100);
    const u10000 = Math.round(num(l.unitPrice) * 10000);
    const d100 = Math.round((100 - num(l.discountPct)) * 100);
    // (qty * 100) * (unitPrice * 10000) * ((100 - disc%) * 100) / 1e8 -> paise exact via integer rounding
    return Math.round((q100 * u10000 * d100) / 100000000);
  }

  /** Integer-paise document totals engine (items + discount + otherCharges + tax + rounding). */
  function calcDocTotals(doc, taxEnabled) {
    const d = doc || {};
    const taxOn = taxEnabled !== false;
    let netP = 0, taxableP = 0, qtyTotal = 0, count = 0;
    (d.lines || []).forEach((l) => {
      if (!printableLine(l) || l.sectionHeading) return;
      const p = calcLineAmountPaise(l);
      netP += p;
      if (l.taxable !== false) taxableP += p;
      qtyTotal += num(l.qty);
      count++;
    });

    let discP = 0;
    if (d.discountMode === 'pct') discP = Math.round(netP * num(d.discountValue) / 100);
    else if (d.discountMode === 'amount') discP = toPaise(num(d.discountValue));
    if (discP < 0) discP = 0;
    if (discP > netP) discP = netP;

    const afterDiscP = netP - discP;
    const otherP = Math.max(0, toPaise(num(d.otherCharges)));
    const otherTaxable = d.otherChargesTaxable !== false;
    const share = netP > 0 ? taxableP / netP : 0;
    const taxBaseP = Math.round(taxableP - discP * share) + (otherTaxable ? otherP : 0);

    const taxRows = (taxOn ? [d.tax1, d.tax2] : [])
      .filter((t) => t && t.on && num(t.rate) !== 0)
      .map((t) => {
        const amtP = Math.round(taxBaseP * num(t.rate) / 100);
        return { label: t.label || 'Tax', rate: num(t.rate), amount: fromPaise(amtP), amountP: amtP };
      });
    const taxSumP = taxRows.reduce((s, r) => s + r.amountP, 0);
    const totalBeforeTaxP = afterDiscP + otherP;
    const totalInclP = totalBeforeTaxP + taxSumP;
    const grandP = d.roundGrandTotal ? Math.round(totalInclP / 100) * 100 : totalInclP;

    return {
      netTotal: fromPaise(netP),
      discount: fromPaise(discP),
      afterDiscount: fromPaise(afterDiscP),
      otherCharges: fromPaise(otherP),
      subtotalBeforeTax: fromPaise(totalBeforeTaxP),
      taxBase: fromPaise(taxBaseP),
      taxRows: taxRows.map((r) => ({ label: r.label, rate: r.rate, amount: r.amount })),
      taxSum: fromPaise(taxSumP),
      totalIncl: fromPaise(totalInclP),
      grand: fromPaise(grandP),
      qtyTotal: round2(qtyTotal),
      count: count,
      share: share
    };
  }

  /**
   * Preview target amount adjustments WITHOUT mutating q.
   * Supports: selected_proportional | last_selected | manual_subset | discount
   * targetKind: grand | gst_inclusive | net | taxable
   * Guarantees quantities NEVER change.
   */
  function previewRepriceToTarget(q, opts) {
    opts = opts || {};
    const tgt = round2(num(opts.targetAmt != null ? opts.targetAmt : opts.amount));
    if (!q || !(tgt > 0)) return { ok: false, error: 'Enter a target total above ₹0' };
    const taxOn = opts.taxEnabled !== false;
    const targetKind = opts.targetKind || 'grand';
    const isDisc = opts.mode === 'discount' || opts.method === 'discount';
    const rawMode = opts.mode || opts.method || 'selected_proportional';
    const mode = isDisc ? 'discount'
      : rawMode === 'last_selected' || rawMode === 'last' ? 'last_selected'
      : rawMode === 'manual_subset' || rawMode === 'selected' ? 'manual_subset'
      : 'selected_proportional';
    const allowNeg = !!opts.allowNegative;

    const work = JSON.parse(JSON.stringify(q));
    const cur = calcDocTotals(work, taxOn);
    if (!(cur.netTotal > 0)) return { ok: false, error: 'Add at least one priced item before adjusting total' };

    const allPrintable = (work.lines || []).filter((l) => l && !l.sectionHeading && printableLine(l) && calcLineAmountPaise(l) > 0);
    if (!allPrintable.length) return { ok: false, error: 'No priced item lines found to adjust' };

    const activeTaxPct = taxOn ? [work.tax1, work.tax2].filter((t) => t && t.on && num(t.rate) !== 0).reduce((s, t) => s + num(t.rate), 0) : 0;
    const isTaxTarget = targetKind === 'grand' || targetKind === 'gst_inclusive';
    const isTaxBaseTarget = targetKind === 'taxable';
    const otherAmt = cur.otherCharges || 0;
    const otherTaxableAmt = work.otherChargesTaxable !== false ? otherAmt : 0;

    // Solve desired post-discount item net amount (afterDiscount)
    const solveDesiredAfterDisc = (taxShare, fixedOtherAmt, fixedOtherTaxAmt) => {
      if (targetKind === 'net') return round2(tgt - fixedOtherAmt);
      if (isTaxBaseTarget) {
        const effShare = taxShare > 0 ? taxShare : 1;
        return round2((tgt - fixedOtherTaxAmt) / effShare);
      }
      const taxFactor = (activeTaxPct / 100);
      const nonTaxOtherTax = 0;
      const denom = 1 + taxFactor * (taxShare || 0);
      const rhs = tgt - fixedOtherAmt - (fixedOtherTaxAmt * taxFactor) - nonTaxOtherTax;
      return round2(rhs / (denom || 1));
    };

    if (isDisc) {
      const neededDisc = round2(cur.netTotal - solveDesiredAfterDisc(cur.share, otherAmt, otherTaxableAmt));
      if (neededDisc < 0) return { ok: false, error: 'Target is above current total — adjust item rates instead of discount' };
      if (neededDisc > cur.netTotal) return { ok: false, error: 'Target is below ₹0 after maximum discount' };
      work.discountMode = 'amount';
      work.discountValue = neededDisc;
      let res = calcDocTotals(work, taxOn);
      const metric = (r) => isTaxTarget ? r.grand : (isTaxBaseTarget ? r.taxBase : r.subtotalBeforeTax);
      if (metric(res) !== tgt) {
        let bestD = neededDisc, bestDiff = Math.abs(metric(res) - tgt);
        for (let i = -80; i <= 80; i++) {
          const cand = round2(Math.max(0, Math.min(cur.netTotal, neededDisc + i * 0.01)));
          work.discountValue = cand;
          const r = calcDocTotals(work, taxOn);
          const diff = Math.abs(metric(r) - tgt);
          if (diff < bestDiff) { bestDiff = diff; bestD = cand; if (diff === 0) break; }
        }
        work.discountValue = bestD;
        res = calcDocTotals(work, taxOn);
      }
      return {
        ok: true,
        totals: res,
        preview: {
          mode: 'discount',
          targetKind: targetKind,
          targetAmt: tgt,
          before: cur,
          after: res,
          delta: round2(res.grand - cur.grand),
          exactMatch: Math.abs(metric(res) - tgt) <= (work.roundGrandTotal && isTaxTarget ? 0.5 : 0.01),
          discountMode: 'amount',
          discountValue: work.discountValue,
          lineChanges: []
        }
      };
    }

    // Choose which items can be adjusted
    const selSet = Array.isArray(opts.selectedLineIds) && opts.selectedLineIds.length
      ? new Set(opts.selectedLineIds.map(String))
      : null;
    let targetLines = selSet ? allPrintable.filter((l) => selSet.has(String(l.id))) : allPrintable.slice();
    if (mode === 'manual_subset' && !targetLines.length) {
      return { ok: false, error: 'Select at least one item checkbox to adjust manually' };
    }
    if (mode === 'last_selected') {
      targetLines = [targetLines.length ? targetLines[targetLines.length - 1] : allPrintable[allPrintable.length - 1]];
    }
    if (!targetLines.length) return { ok: false, error: 'Select at least one priced item to adjust' };

    const targetIds = new Set(targetLines.map((l) => l.id));
    const fixedLines = allPrintable.filter((l) => !targetIds.has(l.id));
    const fixedNet = round2(fixedLines.reduce((s, l) => s + fromPaise(calcLineAmountPaise(l)), 0));
    const targetCurrentNet = round2(targetLines.reduce((s, l) => s + fromPaise(calcLineAmountPaise(l)), 0));

    // Estimate effective tax share post-change (refined iteratively if mix of taxable/non-taxable lines exists)
    let estShare = cur.share;
    let desiredAfterDisc = solveDesiredAfterDisc(estShare, otherAmt, otherTaxableAmt);
    const desiredItemNet = () => {
      if (work.discountMode === 'pct' && num(work.discountValue) < 100) {
        return round2(desiredAfterDisc / Math.max(0.01, 1 - num(work.discountValue) / 100));
      }
      if (work.discountMode === 'amount') {
        const d = num(work.discountValue);
        if (desiredAfterDisc + d > 0) return round2(desiredAfterDisc + d);
        work.discountMode = 'none'; work.discountValue = 0;
      }
      return desiredAfterDisc;
    };

    let desiredTotalItemNet = desiredItemNet();
    let desiredSubsetNet = round2(desiredTotalItemNet - fixedNet);

    if (desiredSubsetNet < 0 && !allowNeg) {
      return {
        ok: false,
        error: 'Fixed items alone cost ₹' + fixedNet.toFixed(2) + ', exceeding target items net ₹' + desiredTotalItemNet.toFixed(2) + '. Select more items.'
      };
    }

    const beforeUnit = (l) => {
      const qv = num(l.qty) > 0 ? num(l.qty) : 1;
      const df = Math.max(0.01, 1 - num(l.discountPct) / 100);
      return (l.unitPrice != null && num(l.unitPrice) > 0 && !l.amountOverride && !l.rateExpr)
        ? num(l.unitPrice)
        : round2(fromPaise(calcLineAmountPaise(l)) / (qv * df));
    };

    const origSnapshot = targetLines.map((l) => ({
      line: l,
      oldQty: num(l.qty) > 0 ? num(l.qty) : 1,
      oldUnit: beforeUnit(l),
      oldAmt: fromPaise(calcLineAmountPaise(l))
    }));

    // Apply proportional scale within the adjustable subset only (2 passes to converge taxable share)
    for (let pass = 0; pass < 2; pass++) {
      const factor = targetCurrentNet > 0 ? desiredSubsetNet / targetCurrentNet : 1;
      origSnapshot.forEach(({ line, oldQty, oldUnit }) => {
        const nextUnit = Math.round(oldUnit * factor * 100) / 100;
        line.qty = oldQty; // quantity strictly untouched
        line.unitPrice = allowNeg ? nextUnit : Math.max(0, nextUnit);
        line.rateExpr = '';
        if (line.amountOverride != null) delete line.amountOverride;
      });
      const probe = calcDocTotals(work, taxOn);
      if (Math.abs(probe.share - estShare) < 0.0001) break;
      estShare = probe.share;
      desiredAfterDisc = solveDesiredAfterDisc(estShare, otherAmt, otherTaxableAmt);
      desiredTotalItemNet = desiredItemNet();
      desiredSubsetNet = round2(desiredTotalItemNet - fixedNet);
    }

    // Reconcile any rounding residue onto the cleanest adjustable row (prefer qty=1, else smallest qty)
    const adjLine = targetLines.find((l) => num(l.qty) === 1 && num(l.discountPct) === 0) ||
      targetLines.slice().sort((a, b) => num(a.qty) - num(b.qty) || calcLineAmountPaise(b) - calcLineAmountPaise(a))[0];

    const metric = (r) => isTaxTarget ? r.grand : (isTaxBaseTarget ? r.taxBase : r.subtotalBeforeTax);
    if (adjLine) {
      const stepFactor = (num(adjLine.qty) || 1) * Math.max(0.01, 1 - num(adjLine.discountPct) / 100);
      const now = calcDocTotals(work, taxOn);
      const netDelta = round2(desiredTotalItemNet - now.netTotal);
      if (Math.abs(netDelta) >= 0.005) {
        const candidateUp = Math.round((adjLine.unitPrice + netDelta / stepFactor) * 10000) / 10000;
        if (candidateUp < 0 && !allowNeg) {
          return { ok: false, error: 'Target requires negative unit rate on "' + (adjLine.description || 'item') + '". Select more items to share the reduction.' };
        }
        adjLine.unitPrice = allowNeg ? candidateUp : Math.max(0, candidateUp);
      }
      // Fine integer-paise search to lock grand / taxBase / subtotalBeforeTax tightly
      const curCheck = calcDocTotals(work, taxOn);
      if (Math.abs(metric(curCheck) - tgt) > 0) {
        const baseUp = adjLine.unitPrice;
        let bestUp = baseUp, bestErr = Math.abs(metric(curCheck) - tgt);
        const dpStep = (num(adjLine.qty) || 1) > 1 ? 0.001 : 0.01;
        for (let k = -120; k <= 120; k++) {
          const cand = Math.round((baseUp + k * dpStep) * 10000) / 10000;
          if (!allowNeg && cand < 0) continue;
          adjLine.unitPrice = cand;
          const err = Math.abs(metric(calcDocTotals(work, taxOn)) - tgt);
          if (err < bestErr) { bestErr = err; bestUp = cand; if (err === 0) break; }
        }
        adjLine.unitPrice = Math.round(bestUp * 100) / 100;
        // Prefer 4dp only when 2dp deviates from exact target by > 0.01
        if (Math.abs(metric(calcDocTotals(work, taxOn)) - tgt) > Math.abs(bestErr) + 0.009) {
          adjLine.unitPrice = bestUp;
        }
      }
    }

    const negLine = targetLines.find((l) => num(l.unitPrice) < 0);
    if (negLine && !allowNeg) {
      return { ok: false, error: 'Negative rate is not allowed (' + (negLine.description || 'item') + ').' };
    }

    const res = calcDocTotals(work, taxOn);
    const changes = origSnapshot.map(({ line, oldQty, oldUnit, oldAmt }) => ({
      id: line.id,
      description: line.description || '',
      qty: oldQty,
      unit: line.unit || '',
      oldRate: oldUnit,
      newRate: line.unitPrice,
      oldAmt: oldAmt,
      newAmt: fromPaise(calcLineAmountPaise(line)),
      adjusted: true
    }));

    return {
      ok: true,
      totals: res,
      preview: {
        mode: mode,
        targetKind: targetKind,
        targetAmt: tgt,
        before: cur,
        after: res,
        delta: round2(res.grand - cur.grand),
        exactMatch: Math.abs(metric(res) - tgt) <= (work.roundGrandTotal && isTaxTarget ? 0.5 : 0.01),
        roundingDiff: round2(metric(res) - tgt),
        discountMode: work.discountMode,
        discountValue: work.discountValue,
        lineChanges: changes
      }
    };
  }

  /** Apply a validated previewRepriceToTarget plan cleanly onto live document q, preserving origUnitPrice. */
  function applyRepricePlan(q, planRes) {
    if (!q || !planRes || !planRes.ok || !planRes.preview) return planRes;
    const p = planRes.preview;
    if (p.mode === 'discount') {
      q.discountMode = p.discountMode;
      q.discountValue = p.discountValue;
      return planRes;
    }
    const byId = new Map((p.lineChanges || []).map((c) => [c.id, c]));
    (q.lines || []).forEach((l) => {
      const ch = l && byId.get(l.id);
      if (!ch) return;
      if (l.origUnitPrice == null) l.origUnitPrice = ch.oldRate;
      l.qty = ch.qty;
      l.unitPrice = ch.newRate;
      l.rateExpr = '';
      if (l.amountOverride != null) delete l.amountOverride;
    });
    if (p.discountMode) {
      q.discountMode = p.discountMode;
      q.discountValue = p.discountValue;
    }
    return planRes;
  }

  /** Normalize common Indian/ISO/Excel date formats cleanly into YYYY-MM-DD (or ''). */
  function normalizeDateString(raw) {
    if (raw == null || raw === '') return '';
    if (typeof raw === 'number' && isFinite(raw) && raw > 25000 && raw < 75000) {
      const dt = new Date(Date.UTC(1899, 11, 30) + Math.round(raw) * 86400000);
      return dt.toISOString().slice(0, 10);
    }
    const s = String(raw).trim();
    let m = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s].*)?$/);
    if (m) {
      const y = +m[1], mo = +m[2], d = +m[3];
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y >= 1990 && y <= 2100) {
        return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
      }
    }
    const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
    m = s.match(/^(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{2,4})$/);
    if (m) {
      const d = +m[1], mo = +m[2], y = +m[3] < 100 ? 2000 + (+m[3]) : +m[3];
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y >= 1990 && y <= 2100) {
        return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
      }
    }
    m = s.match(/^(\d{1,2})[\s\-\/.]*(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*[\s\-\/.,]*(\d{2,4})$/i);
    if (m) {
      const d = +m[1], mo = MON[m[2].toLowerCase()], y = +m[3] < 100 ? 2000 + (+m[3]) : +m[3];
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
      }
    }
    return '';
  }

  function decodeXmlEntities(s) {
    return String(s == null ? '' : s)
      .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  }

  /**
   * Pure-JS OOXML .xlsx worksheet parser (works in browser AND Node with zero external deps).
   * Accepts Map/Object of unzipped { 'xl/worksheets/sheet1.xml': xmlString, ... }.
   */
  function parseXlsxSheetsFromEntries(entries) {
    const getEntry = (k) => (entries && typeof entries.get === 'function') ? entries.get(k) : (entries && entries[k]);
    const keys = entries && typeof entries.keys === 'function' ? [...entries.keys()] : Object.keys(entries || {});

    // 1. Shared strings table
    const shared = [];
    const ssXml = getEntry('xl/sharedStrings.xml');
    if (ssXml) {
      const siRe = /<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g;
      let sm;
      while ((sm = siRe.exec(ssXml))) {
        const inner = sm[1];
        let val = '';
        const tRe = /<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g;
        let tm;
        while ((tm = tRe.exec(inner))) val += decodeXmlEntities(tm[1]);
        shared.push(val);
      }
    }

    // 2. Date number-format lookup via styles.xml
    const customDateFmts = new Set();
    const styleIsDate = [];
    const stXml = getEntry('xl/styles.xml');
    if (stXml) {
      const nfRe = /<(?:\w+:)?numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g;
      let nm;
      while ((nm = nfRe.exec(stXml))) {
        if (/[dy]/i.test(nm[2]) && !/h:mm/i.test(nm[2].replace(/[dmy]/gi, ''))) customDateFmts.add(+nm[1]);
      }
      const xfsBlock = (stXml.match(/<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/) || [])[1] || '';
      const xfRe = /<(?:\w+:)?xf\b([^>]*)\/?>/g;
      let xm;
      while ((xm = xfRe.exec(xfsBlock))) {
        const nid = parseInt(((xm[1].match(/numFmtId="(\d+)"/) || [])[1]) || '0', 10);
        styleIsDate.push((nid >= 14 && nid <= 17) || nid === 22 || customDateFmts.has(nid));
      }
    }

    // 3. Discover sheets in workbook order
    const relsMap = {};
    const relsXml = getEntry('xl/_rels/workbook.xml.rels');
    if (relsXml) {
      const rRe = /<Relationship\b[^>]*>/g;
      let rm;
      while ((rm = rRe.exec(relsXml))) {
        const id = (rm[0].match(/Id="([^"]+)"/) || [])[1];
        const tgt = (rm[0].match(/Target="([^"]+)"/) || [])[1];
        if (id && tgt) relsMap[id] = tgt.startsWith('xl/') ? tgt : ('xl/' + tgt.replace(/^\/+/, ''));
      }
    }
    const sheetPaths = [];
    const wbXml = getEntry('xl/workbook.xml');
    if (wbXml) {
      const shRe = /<(?:\w+:)?sheet\b([^>]*)\/?>/g;
      let shm;
      while ((shm = shRe.exec(wbXml))) {
        const nm = decodeXmlEntities((shm[1].match(/name="([^"]*)"/) || [])[1] || 'Sheet');
        const rid = (shm[1].match(/(?:r:)?id="([^"]*)"/) || [])[1] || '';
        const p = relsMap[rid];
        if (p && getEntry(p)) sheetPaths.push({ name: nm, path: p });
      }
    }
    if (!sheetPaths.length) {
      keys.filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k)).sort().forEach((k, i) => {
        sheetPaths.push({ name: 'Sheet' + (i + 1), path: k });
      });
    }

    const colToIdx = (ref) => {
      const letters = (String(ref || '').match(/^([A-Z]+)/i) || [])[1] || 'A';
      let n = 0;
      for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.toUpperCase().charCodeAt(i) - 64);
      return Math.max(0, n - 1);
    };

    const tables = [];
    const textChunks = [];
    const sheets = [];

    sheetPaths.forEach(({ name, path }) => {
      const xml = getEntry(path);
      if (!xml) return;

      // Merged cell ranges
      const merges = [];
      const mcRe = /<(?:\w+:)?mergeCell\b[^>]*ref="([A-Z]+\d+:[A-Z]+\d+)"/gi;
      let mm;
      while ((mm = mcRe.exec(xml))) {
        const [a, b] = mm[1].split(':');
        const c1 = colToIdx(a), r1 = parseInt((a.match(/\d+$/) || ['1'])[0], 10);
        const c2 = colToIdx(b), r2 = parseInt((b.match(/\d+$/) || ['1'])[0], 10);
        merges.push({ r1: r1, c1: c1, r2: r2, c2: c2 });
      }

      const rowMap = new Map();
      let maxCol = 0;
      const rowRe = /<(?:\w+:)?row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?row>/g;
      let rm;
      while ((rm = rowRe.exec(xml))) {
        const rNum = parseInt(((rm[1].match(/\br="(\d+)"/) || [])[1]) || '0', 10);
        const cellsMap = new Map();
        const cRe = /<(?:\w+:)?c\b([^>]*)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
        let cm;
        while ((cm = cRe.exec(rm[2]))) {
          const attrs = cm[1], body = cm[2] || '';
          const ref = (attrs.match(/\br="([A-Z]+\d+)"/i) || [])[1] || '';
          const ci = ref ? colToIdx(ref) : (cellsMap.size);
          maxCol = Math.max(maxCol, ci);
          const t = ((attrs.match(/\bt="([^"]*)"/) || [])[1]) || '';
          const st = parseInt(((attrs.match(/\bs="(\d+)"/) || [])[1]) || '0', 10);
          let txt = '';
          if (t === 'inlineStr') {
            const itRe = /<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g;
            let itm;
            while ((itm = itRe.exec(body))) txt += decodeXmlEntities(itm[1]);
          } else {
            const vMatch = body.match(/<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/);
            const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : '';
            if (t === 's') txt = shared[parseInt(rawV, 10)] || '';
            else if (t === 'str' || t === 'e') txt = rawV;
            else if (t === 'b') txt = rawV === '1' ? 'TRUE' : 'FALSE';
            else if (rawV !== '') {
              const nv = Number(rawV);
              if (styleIsDate[st] && isFinite(nv) && nv > 25000 && nv < 75000) {
                const iso = normalizeDateString(nv);
                txt = iso ? iso.split('-').reverse().join('/') : rawV;
              } else {
                txt = rawV;
              }
            }
          }
          cellsMap.set(ci, String(txt || '').replace(/\s+/g, ' ').trim());
        }
        if (cellsMap.size) rowMap.set(rNum || (rowMap.size + 1), cellsMap);
      }

      const rowNums = [...rowMap.keys()].sort((a, b) => a - b);
      const grid = [];
      rowNums.forEach((rn) => {
        const cm = rowMap.get(rn);
        const cells = [];
        for (let ci = 0; ci <= maxCol; ) {
          const mergeHit = merges.find((mg) => mg.r1 === rn && mg.c1 === ci);
          const span = mergeHit ? (mergeHit.c2 - mergeHit.c1 + 1) : 1;
          const val = cm.get(ci) || '';
          cells.push({ text: val, span: span });
          for (let k = 1; k < span; k++) cells.push({ text: '', span: 0, cont: true });
          ci += span;
        }
        if (cells.some((c) => c.text !== '')) {
          grid.push(cells);
          const line = cells.map((c) => c.text).filter(Boolean).join('   ');
          if (line) textChunks.push(line);
        }
      });
      if (grid.length) {
        tables.push(grid);
        sheets.push({ name: name, rows: grid });
      }
    });

    return { text: textChunks.join('\n'), tables: tables, sheets: sheets, method: 'Excel (.xlsx)' };
  }

  /**
   * Standardize extracted document data and assign confidence + uncertainty flags (never fabricates values).
   */
  function normalizeExtractedDoc(doc, ctx) {
    ctx = ctx || {};
    const text = String(ctx.text || '');
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    const uncertain = [];

    // Repair and validate GSTIN
    if (doc && doc.customer && doc.customer.gstin) {
      let g = String(doc.customer.gstin).toUpperCase().replace(/[\s.\-]+/g, '');
      if (g.length === 15) {
        g = g.split('').map((ch, i) => {
          if ((i >= 2 && i <= 6) || i === 11) return ({ '0': 'O', '1': 'I', '5': 'S', '8': 'B' })[ch] || ch;
          if (i >= 7 && i <= 10) return ({ 'O': '0', 'I': '1', 'S': '5', 'B': '8' })[ch] || ch;
          if (i === 13 && ch === '2') return 'Z';
          return ch;
        }).join('');
        doc.customer.gstin = g;
      }
      if (!gstinOk(doc.customer.gstin)) {
        uncertain.push({ field: 'custGstin', label: 'Customer GSTIN', reason: 'GSTIN checksum could not be verified — check character accuracy' });
      }
    }

    // Normalize dates
    if (doc && doc.date) {
      const nd = normalizeDateString(doc.date);
      if (nd) doc.date = nd;
      else uncertain.push({ field: 'date', label: 'Document Date', reason: 'Unrecognized date format in source document' });
    } else {
      uncertain.push({ field: 'date', label: 'Document Date', reason: 'Date missing from document' });
    }
    if (doc && doc.validUntil) {
      const nv = normalizeDateString(doc.validUntil);
      if (nv) doc.validUntil = nv;
    }

    // Other charges (hamali, loading, freight, packing, forwarding, etc.)
    let otherCharges = num(doc && doc.otherCharges);
    if (!otherCharges) {
      for (const ln of lines) {
        if (/(?:hamali|freight|packing|forwarding|loading|unloading|courier|other\s*charges?)/i.test(ln) && !/total\s*incl|sub\s*-?\s*total/i.test(ln)) {
          const m = ln.match(/([\d,]+(?:\.\d{1,2})?)\s*$/);
          if (m) {
            const v = parseFloat(m[1].replace(/,/g, ''));
            if (isFinite(v) && v > 0 && v < 10000000) { otherCharges = round2(v); break; }
          }
        }
      }
      if (doc && otherCharges > 0) doc.otherCharges = otherCharges;
    }

    // Bank details & Payment terms (for review, kept on extracted metadata)
    const bankDetails = { bank: '', accHolder: '', accNo: '', ifsc: '' };
    let paymentTerms = '';
    lines.forEach((ln) => {
      if (!bankDetails.ifsc) {
        const im = ln.match(/\bIFSC\s*(?:CODE)?\s*[:.\-]?\s*([A-Z]{4}0[A-Z0-9]{6})/i);
        if (im) bankDetails.ifsc = im[1].toUpperCase();
      }
      if (!bankDetails.accNo) {
        const am = ln.match(/\b(?:A\/C|ACCOUNT|ACC)\s*(?:NO\.?|NUMBER|#)?\s*[:.\-]?\s*(\d{9,18})\b/i);
        if (am) bankDetails.accNo = am[1];
      }
      if (!bankDetails.accHolder) {
        const hm = ln.match(/\bA\/C\s*HOLDER\s*[:.\-]?\s*(.+)$/i);
        if (hm) bankDetails.accHolder = hm[1].trim();
      }
      if (!bankDetails.bank && /\bBANK\b/i.test(ln) && !/A\/C\s*HOLDER|PAYMENT\s*DETAILS/i.test(ln)) {
        bankDetails.bank = ln.replace(/^bank\s*(?:name)?\s*[:.\-]?\s*/i, '').trim();
      }
      if (!paymentTerms && /^(?:payment\s*terms?|terms\s*of\s*payment|credit\s*terms?)\s*[:.\-]/i.test(ln)) {
        paymentTerms = ln.replace(/^(?:payment\s*terms?|terms\s*of\s*payment|credit\s*terms?)\s*[:.\-]?\s*/i, '').trim();
      }
    });

    // Extract printed Grand Total / Tax totals if available to validate math
    const lastAmt = (re) => {
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!re.test(lines[i])) continue;
        const ms = [...lines[i].replace(re, ' ').matchAll(/(\d[\d,]*(?:\.\d{1,2})?)/g)];
        if (ms.length) return round2(parseFloat(ms[ms.length - 1][1].replace(/,/g, '')));
      }
      return 0;
    };
    const printedTotals = {
      netTotal: lastAmt(/\b(?:net\s*total|gross\s*net|taxable\s*value|sub\s*-?\s*total)\b/i),
      cgst: lastAmt(/\bc\.?gst\b/i),
      sgst: lastAmt(/\bs\.?gst\b/i),
      igst: lastAmt(/\bi\.?gst\b/i),
      grandTotal: lastAmt(/\b(?:grand\s*total|total\s*incl\.?\s*taxes|total\s*amount|invoice\s*value|amount\s*payable)\b/i)
    };
    const hasSignature = /authorised\s*sign|authorized\s*sign|proprietor|receiver.?s?\s*sign|signature/i.test(text);

    // Inspect lines for uncertainty without overwriting or fabricating missing numbers
    const itemLines = (doc && doc.lines ? doc.lines : []).filter((l) => l && !l.sectionHeading && String(l.description || '').trim());
    if (!itemLines.length) {
      uncertain.push({ field: 'lines', label: 'Line items', reason: 'No clear item rows extracted — review table or type lines manually' });
    } else {
      itemLines.forEach((l, idx) => {
        if (l._qtyMissing || !(num(l.qty) > 0)) {
          uncertain.push({ field: 'line_' + idx + '_qty', label: 'Row ' + (idx + 1) + ' Qty', reason: 'Quantity missing/unclear for "' + String(l.description).slice(0, 28) + '"' });
        }
        if (l._rateMissing || !(num(l.unitPrice) > 0 || parseRateExpr(l.rateExpr) != null)) {
          uncertain.push({ field: 'line_' + idx + '_rate', label: 'Row ' + (idx + 1) + ' Rate', reason: 'Unit rate missing/₹0 for "' + String(l.description).slice(0, 28) + '"' });
        }
        if (l._printedAmt > 0 && num(l.qty) > 0 && num(l.unitPrice) > 0) {
          const calcA = fromPaise(calcLineAmountPaise(l));
          if (Math.abs(calcA - l._printedAmt) > Math.max(2, l._printedAmt * 0.015)) {
            uncertain.push({ field: 'line_' + idx + '_amt', label: 'Row ' + (idx + 1) + ' Amount', reason: 'Qty×Rate (₹' + calcA + ') differs from printed amount (₹' + l._printedAmt + ')' });
          }
        }
      });
    }

    if (doc && (!doc.customer || !String(doc.customer.name || '').trim())) {
      uncertain.push({ field: 'custName', label: 'Customer Name', reason: 'Party name could not be detected cleanly' });
    }
    if (doc && !String(doc.number || '').trim()) {
      uncertain.push({ field: 'number', label: 'Document Number', reason: 'Document number not found (verify or assign number)' });
    }
    if (doc && printedTotals.grandTotal > 0 && itemLines.length) {
      const comp = calcDocTotals(doc, doc.tax1 && doc.tax1.on);
      if (Math.abs(comp.grand - printedTotals.grandTotal) > Math.max(5, printedTotals.grandTotal * 0.02)) {
        uncertain.push({
          field: 'totals', label: 'Grand Total',
          reason: 'Extracted items + GST (₹' + comp.grand + ') differs from printed Grand Total (₹' + printedTotals.grandTotal + ')'
        });
      }
    }
    if (/ocr|photo|scanned|recognition/i.test(String(ctx.method || '')) && text.replace(/\s+/g, '').length < 60) {
      uncertain.push({ field: 'ocr', label: 'Scan Quality', reason: 'Very little readable text detected — inspect photo lighting or verify manually' });
    }
    const ocrMeta = ctx.ocrMeta && typeof ctx.ocrMeta === 'object' ? ctx.ocrMeta : null;
    if (ocrMeta) {
      const meanConf = Number(ocrMeta.meanConf) || 0;
      const lowWords = Array.isArray(ocrMeta.lowWords) ? ocrMeta.lowWords : [];
      if ((meanConf > 0 && meanConf < 60) || lowWords.length >= 3) {
        const samples = lowWords.map((w) => String(w && w.text || '').trim()).filter(Boolean).slice(0, 4);
        uncertain.push({
          field: 'ocrConfidence',
          label: 'Low-clarity / Handwritten text',
          reason: 'OCR confidence ' + Math.round(meanConf || 0) + '%' +
            (samples.length ? ' (verify: ' + samples.map((s) => '"' + s + '"').join(', ') + ')' : ' — verify numbers and spelling')
        });
      }
    }

    const score = Math.max(0.15, Math.min(1, 1 - uncertain.length * 0.14));
    const overall = score >= 0.85 ? 'high' : (score >= 0.6 ? 'medium' : 'low');

    return {
      schemaVersion: 1,
      method: ctx.method || '',
      confidence: overall,
      score: Math.round(score * 100),
      uncertainFields: uncertain,
      printedTotals: printedTotals,
      bankDetails: bankDetails,
      paymentTerms: paymentTerms,
      otherCharges: otherCharges,
      hasSignature: hasSignature,
      ocrMeta: ocrMeta ? {
        meanConf: Math.round(Number(ocrMeta.meanConf) || 0),
        rotationApplied: Number(ocrMeta.rotationApplied) || 0,
        lowWordCount: Array.isArray(ocrMeta.lowWords) ? ocrMeta.lowWords.length : 0
      } : null
    };
  }

  /** Pre-flight PDF / print layout validator checking page fit, row height bounds, and signature placement. */
  function validateLayoutMetrics(m) {
    m = m || {};
    const warnings = [], errors = [];
    const pageW = num(m.pageWidthPx) || 793;
    const scrollW = num(m.scrollWidthPx) || pageW;
    const availH = num(m.printablePageHeightPx) || 1069;
    if (scrollW > pageW + 3) {
      errors.push('Content overflows horizontal A4 printable width (' + Math.round(scrollW) + 'px > ' + Math.round(pageW) + 'px)');
    }
    if (m.headerOverlap) {
      warnings.push('Company logo overlaps header text lines');
    }
    (m.rowHeights || []).forEach((h, i) => {
      if (h > availH - 20) warnings.push('Item row ' + (i + 1) + ' exceeds single-page height (' + Math.round(h) + 'px)');
    });
    if (m.signSplit) {
      errors.push('Signature block splits across page boundary');
    }
    if (m.emptyTrailingPage) {
      warnings.push('Trailing page contains blank whitespace without items or totals');
    }
    return { ok: errors.length === 0, errors: errors, warnings: warnings };
  }

  /** Re-price item unit rates or document discount to match a target Net Total or Grand Total cleanly. */
  function repriceQuoteToTarget(q, targetAmt, targetKind, method, taxEnabled, selectedLineIds) {
    const plan = previewRepriceToTarget(q, {
      targetAmt: targetAmt,
      targetKind: targetKind,
      mode: method,
      selectedLineIds: selectedLineIds,
      taxEnabled: taxEnabled
    });
    if (!plan.ok) return plan;
    return applyRepricePlan(q, plan);
  }

  const api = {
    GST_STATE_NAMES: GST_STATE_NAMES,
    stateFromGstin: stateFromGstin,
    stateCodeOfName: stateCodeOfName,
    acNorm: acNorm,
    round2: round2,
    num: num,
    toPaise: toPaise,
    fromPaise: fromPaise,
    calcLineAmountPaise: calcLineAmountPaise,
    calcDocTotals: calcDocTotals,
    previewRepriceToTarget: previewRepriceToTarget,
    applyRepricePlan: applyRepricePlan,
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
    parseAssistRateAdjust: parseAssistRateAdjust,
    repairOcrRateAndTotals: repairOcrRateAndTotals,
    setOwnFirmGuards: setOwnFirmGuards,
    crc32Bytes: crc32Bytes,
    buildZipStore: buildZipStore,
    docSanityWarnings: docSanityWarnings,
    findDuplicateCustPairs: findDuplicateCustPairs,
    reconstructTextFromWords: reconstructTextFromWords,
    normalizeDateString: normalizeDateString,
    parseXlsxSheetsFromEntries: parseXlsxSheetsFromEntries,
    normalizeExtractedDoc: normalizeExtractedDoc,
    validateLayoutMetrics: validateLayoutMetrics,
    repriceQuoteToTarget: repriceQuoteToTarget
  };

  root.SSVDocUtils = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
