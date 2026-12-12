/* =========================================================
   make-master-backup.mjs — builds an encrypted-in-transit-ready
   complete JSON & gzipped backup (`backups/SSV-complete-backup-latest.*`)
   combining:
     1) backups/SSV-complete-backup-2026-11-27.json (255 docs, 70 customers, 540 items, 563 bills)
     2) SSV_PURCHASE_BILLS_2026-27.xlsx (verified for any newer purchase entries)
     3) assets/archive-data.js (reconciled partyLedgers & auditFindings -> archiveMeta)
     4) assets/signature.png embedded as data:image/png;base64,... (so website prints signature post-login without exposing signature.png statically)

   Run:  node make-master-backup.mjs
   ========================================================= */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const srcBackup = path.join(HERE, 'backups', 'SSV-complete-backup-2026-11-27.json');
const srcArchive = path.join(HERE, 'assets', 'archive-data.js');
const srcSig = path.join(HERE, 'assets', 'signature.png');
const srcXlsx = path.join(HERE, 'SSV_PURCHASE_BILLS_2026-27.xlsx');
const outJson = path.join(HERE, 'backups', 'SSV-complete-backup-latest.json');
const outGz = path.join(HERE, 'backups', 'SSV-complete-backup-latest.json.gz');

if (!fs.existsSync(srcBackup)) throw new Error('Missing base backup: ' + srcBackup);
const data = JSON.parse(fs.readFileSync(srcBackup, 'utf8'));
data.bills = Array.isArray(data.bills) ? data.bills : [];
data.settings = data.settings || {};

function readXlsxPurchaseRows(file) {
  if (!fs.existsSync(file)) return [];
  const buf = fs.readFileSync(file);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) return [];
  const cdCount = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const entries = {};
  for (let i = 0; i < cdCount; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const comp = buf.readUInt16LE(off + 10);
    const csz = buf.readUInt32LE(off + 20);
    const nlen = buf.readUInt16LE(off + 28);
    const elen = buf.readUInt16LE(off + 30);
    const clen = buf.readUInt16LE(off + 32);
    const lhoff = buf.readUInt32LE(off + 42);
    const name = buf.slice(off + 46, off + 46 + nlen).toString('utf8');
    const start = lhoff + 30 + buf.readUInt16LE(lhoff + 26) + buf.readUInt16LE(lhoff + 28);
    const raw = buf.slice(start, start + csz);
    entries[name] = comp === 8 ? zlib.inflateRawSync(raw).toString('utf8') : raw.toString('utf8');
    off += 46 + nlen + elen + clen;
  }
  const ss = entries['xl/sharedStrings.xml'] || '';
  const strings = [...ss.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')
  );
  const sh = entries['xl/worksheets/sheet1.xml'] || '';
  return [...sh.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((m) => {
    const cells = {};
    for (const c of m[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = c[1], inner = c[2] || '';
      const refM = /r="([A-Z]+)\d+"/.exec(attrs);
      const col = refM ? refM[1] : '';
      const tm = /t="([^"]+)"/.exec(attrs);
      const typ = tm ? tm[1] : '';
      const vm = /<v>([\s\S]*?)<\/v>/.exec(inner);
      const isM = /<t[^>]*>([\s\S]*?)<\/t>/.exec(inner);
      let val = isM ? isM[1] : vm ? vm[1] : '';
      if (typ === 's' && val !== '') val = strings[+val] ?? val;
      if (col) cells[col] = val;
    }
    return cells;
  }).filter((r) => /^\d+$/.test(String(r.A || '')) && r.C && r.E);
}

const normKey = (no, dt) => String(no || '').toUpperCase().replace(/[^A-Z0-9]/g, '') + '|' + String(dt || '').trim();
const seenBillNos = new Set(data.bills.map((b) => String(b.billNo || '').toUpperCase().replace(/[^A-Z0-9]/g, '')));
const seenBillKeys = new Set(data.bills.map((b) => normKey(b.billNo, b.date)));
let xlsxAdded = 0;
for (const r of readXlsxPurchaseRows(srcXlsx)) {
  const kNo = String(r.C || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const kFull = normKey(r.C, r.D);
  if (!kNo || seenBillNos.has(kNo) || seenBillKeys.has(kFull)) continue;
  const amt = Math.round(Number(r.E) || 0);
  if (!(amt > 0)) continue;
  data.bills.push({
    id: 'xlsx-' + kNo + '-' + String(r.D || '').replace(/\D/g, ''),
    kind: 'purchase',
    party: String(r.B || 'Supplier').trim(),
    gstin: '',
    billNo: String(r.C || '').trim(),
    date: String(r.D || '').trim(),
    fy: '2026-27',
    mode: 'bank',
    cat: 'material',
    taxable: amt,
    cgst: 0,
    sgst: 0,
    igst: 0,
    total: amt,
    note: 'Synced from SSV_PURCHASE_BILLS_2026-27.xlsx'
  });
  seenBillNos.add(kNo);
  seenBillKeys.add(kFull);
  xlsxAdded++;
}

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const U = require(path.join(HERE, 'assets', 'doc-utils.js'));
U.setOwnFirmGuards({
  gst: '36GKYPS9767L1ZG',
  phones: ['8247032775', '7893647135'],
  emails: ['ssvengworks111@gmail.com', 'ssvengworks111@gmail.c']
});

let ledgerCount = 0, auditCount = 0, archiveDocsSynced = 0;
if (fs.existsSync(srcArchive)) {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(srcArchive, 'utf8'), sandbox);
  const A = sandbox.window.SSV_ARCHIVE;
  if (A && A.registers) {
    data.archiveMeta = {
      generatedAt: A.generatedAt || new Date().toISOString().slice(0, 10),
      partyLedgers: Array.isArray(A.registers.partyLedgers) ? A.registers.partyLedgers : [],
      auditFindings: Array.isArray(A.registers.auditFindings) ? A.registers.auditFindings : []
    };
    ledgerCount = data.archiveMeta.partyLedgers.length;
    auditCount = data.archiveMeta.auditFindings.length;
  }
  if (A && Array.isArray(A.customers)) {
    const dropG = new Set(['36BJGPG0949E1ZE', '36AABCB4181D1Z1', '36FGMPM4522G1ZB']);
    const repoint = new Map();
    const byG = new Map(), byN = new Map();
    data.customers = (data.customers || []).filter((c) => c && !dropG.has(String(c.gstin || '').toUpperCase().trim())).map((c) => {
      const cl = U.cleanPartyObject(c, { stopOnDoc: true });
      ['name', 'gstin', 'phone', 'email', 'pin', 'state', 'address', 'contact'].forEach((f) => { c[f] = cl[f] || ''; });
      if (c.gstin === '36FGMPM4522G1Z8') {
        c.address = 'SY NO 399/A\nMASANPALLY(V)\nPitlam Kalher\nSangareddy';
        c.pin = '502371';
        c.phone = '99596 29239';
      }
      if (c.gstin) byG.set(c.gstin, c);
      if (c.name) byN.set(U.acNorm(c.name), c);
      return c;
    });
    A.customers.forEach((ac) => {
      if (!ac || dropG.has(String(ac.gstin || '').toUpperCase().trim())) return;
      const cl = U.cleanPartyObject(ac, { stopOnDoc: true });
      const g = String(cl.gstin || '').toUpperCase().trim(), n = U.acNorm(cl.name);
      let c = (g && byG.get(g)) || (n && byN.get(n));
      if (!c) {
        c = {
          id: 'cust-' + (g || n).slice(0, 24) + '-' + data.customers.length,
          name: cl.name || '', gstin: cl.gstin || '', phone: cl.phone || '', email: cl.email || '',
          pin: cl.pin || '', state: cl.state || '', address: cl.address || '', contact: '',
          aliases: Array.isArray(ac.aliases) ? ac.aliases.slice() : [],
          imported: true, importStatus: 'verified'
        };
        data.customers.push(c);
        if (g) byG.set(g, c);
        if (n) byN.set(n, c);
      } else {
        ['address', 'pin', 'state', 'phone', 'email', 'gstin'].forEach((f) => { if (!c[f] && cl[f]) c[f] = cl[f]; });
      }
    });
    (A.documents || []).filter((d) => String(d.path || '').startsWith('D:/SSV DOC/')).forEach((ad) => {
      const numUp = String(ad.number || '').trim().toUpperCase();
      data.quotes = (data.quotes || []).filter((q) => {
        if (!q) return false;
        if (numUp && String(q.number || '').trim().toUpperCase() === numUp) return false;
        if (ad.file && q.sourceFile === ad.file) return false;
        return true;
      });
      const g = String((ad.customer && ad.customer.gstin) || '').toUpperCase().trim();
      const n = U.acNorm((ad.customer && ad.customer.name) || '');
      const cust = (g && byG.get(g)) || (n && byN.get(n));
      const labels = (ad.taxLabels || []).slice();
      const tax = ad.totals && ad.totals.tax != null ? U.num(ad.totals.tax) : 0;
      const rSum = labels.reduce((s, t) => s + U.num(t.rate), 0);
      const qObj = {
        id: 'imp-' + String(ad.file).replace(/[^A-Za-z0-9]/g, '').slice(-24) + '-' + archiveDocsSynced,
        layout: ad.layout || 'A',
        docType: ad.title || 'INVOICE',
        number: ad.number || '',
        date: ad.date || '',
        validUntil: ad.validUntil || '',
        category: ad.category || '',
        vehicle: ad.vehicle || '',
        sideNote: ad.sideNote || '',
        qtyTotalText: ad.qtyTotalText || '',
        status: (ad.key === 'invoice' || ad.key === 'delivery_challan') ? 'issued' : 'draft',
        committed: true,
        descHeading: 'DISCRIPTION OF WORK',
        customerId: cust ? cust.id : '',
        customer: U.cleanPartyObject(ad.customer || {}, { stopOnDoc: true }),
        shipSame: ad.shipSame !== false,
        shipping: ad.shipSame === false && ad.shipping ? U.cleanPartyObject(ad.shipping, { stopOnDoc: true }) : undefined,
        lines: (ad.items || []).map((it) => ({
          id: 'ln-' + Math.random().toString(36).slice(2, 9),
          description: it.description || '',
          hsn: it.hsn || '',
          qty: it.qty == null ? 0 : it.qty,
          unit: it.unit || '',
          unitPrice: it.rate == null ? 0 : it.rate,
          rateExpr: it.rateExpr || '',
          discountPct: 0,
          amountOverride: it.amountOverride
        })),
        tax1: { on: !!labels[0], label: labels[0] ? labels[0].label : 'CGST', rate: labels[0] ? labels[0].rate : 9 },
        tax2: { on: !!labels[1], label: labels[1] ? labels[1].label : 'SGST', rate: labels[1] ? labels[1].rate : 9 },
        roundGrandTotal: false,
        frozenTotals: ad.totals ? {
          netTotal: ad.totals.net,
          grand: ad.totals.grand,
          taxRows: labels.map((t) => ({ label: t.label, rate: U.num(t.rate), amount: rSum > 0 ? U.round2(tax * U.num(t.rate) / rSum) : 0 })),
          source: ad.totals.source || ''
        } : undefined,
        imported: true,
        sourceFile: ad.file,
        sourcePath: ad.path || '',
        sourceCluster: ad.cluster || '',
        importedAt: '2026-12-11',
        importStatus: ad.confidence || 'verified',
        validationStatus: ad.validationStatus || 'ok',
        validationIssues: (ad.issues || []).slice(),
        register: ad.register || null,
        createdAt: (ad.date || '2026-12-11') + 'T00:00:00.000Z',
        updatedAt: (ad.date || '2026-12-11') + 'T00:00:00.000Z'
      };
      data.quotes.push(qObj);
      archiveDocsSynced++;
    });
    if (data.settings.series && data.settings.series.invoice) {
      data.settings.series.invoice.nextSeq = Math.max(Number(data.settings.series.invoice.nextSeq) || 1, 51);
    }
  }
}

let sigBytes = 0;
if (fs.existsSync(srcSig)) {
  const sigBuf = fs.readFileSync(srcSig);
  data.settings.signatureDataUrl = 'data:image/png;base64,' + sigBuf.toString('base64');
  data.settings.signSeeded = true;
  sigBytes = sigBuf.length;
}
data.settings.logoDataUrl = 'assets/ssv-logo.png';
data.settings.boilerLogoDataUrl = 'assets/boiler-logo.png';
if (data.settings.useBoilerOnQuotation === undefined) data.settings.useBoilerOnQuotation = true;

delete data._meta;
data._export = {
  at: new Date().toISOString(),
  app: 'SSV quotations',
  device: { deviceId: 'pc-master-archive', deviceLabel: 'PC Master Archive', deviceRole: 'pc' }
};

const jsonStr = JSON.stringify(data, null, 2);
fs.writeFileSync(outJson, jsonStr, 'utf8');
const gzBuf = zlib.gzipSync(Buffer.from(JSON.stringify(data), 'utf8'));
fs.writeFileSync(outGz, gzBuf);

console.log(
  `master backup ready: ${(data.quotes || []).length} docs, ${(data.customers || []).length} customers, ` +
  `${(data.items || []).length} items, ${data.bills.length} bills (+${xlsxAdded} from xlsx), ` +
  `${ledgerCount} ledgers, ${auditCount} audit notes, signature ${Math.round(sigBytes / 1024)} KB embedded | ` +
  `json ${Math.round(Buffer.byteLength(jsonStr) / 1024)} KB, gz ${Math.round(gzBuf.length / 1024)} KB`
);
