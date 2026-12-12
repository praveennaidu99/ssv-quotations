// Pure-Node unit tests for assets/doc-utils.js (no browser needed).
// Run: node tests/doc-utils-test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const U = require('../assets/doc-utils.js');

let pass = 0, fail = 0;
function test(name, fn) {
  try {
    fn();
    console.log('PASS', name);
    pass++;
  } catch (e) {
    console.log('FAIL', name, '—', e.message || e);
    fail++;
  }
}

test('hasAnyHsn ignores blank, whitespace-only, and sectionHeading rows', () => {
  assert.equal(U.hasAnyHsn([]), false);
  assert.equal(U.hasAnyHsn([{ description: 'Valve', hsn: '   ', unitPrice: 100 }]), false);
  assert.equal(U.hasAnyHsn([{ sectionHeading: true, description: 'Sec', hsn: '8481' }]), false);
  assert.equal(U.hasAnyHsn([{ description: '', hsn: '8481', unitPrice: 0 }]), false);
  assert.equal(U.hasAnyHsn([{ description: 'Valve', hsn: '8481', unitPrice: 100 }]), true);
});

test('cleanPartyObject strips repeated name, Cell/Pin/GSTIN junk, and glued email+GSTIN', () => {
  const c = U.cleanPartyObject({
    name: '  ALPHA BOILERS PVT LTD  ',
    address: 'ALPHA BOILERS PVT LTD\n#44/2, IDA\nHyderabad-500055\nCell: 9848011223\nShipping Address\n#44/2, IDA\na@example.comGSTIN:36AABCU9603R1ZM\nPin: 500055',
    phone: '+91 98480 11223 / 9848011223',
    gstin: '36AABCU9603R1ZM',
    email: 'a@example.com'
  });
  assert.equal(c.name, 'ALPHA BOILERS PVT LTD');
  assert.equal(c.phone, '+91 98480 11223');
  assert.equal(c.pin, '500055');
  assert.equal(c.state, 'Telangana');
  assert.equal(c.address, '#44/2, IDA\nHyderabad-500055');
});

test('cleanCompanySettings removes duplicate lines, phones, and contact emails cleanly', () => {
  const s = {
    brandLines: 'S S V\nENGINEERING WORKS\nS S V',
    company: {
      name: 'SSV   ENGINEERING WORKS',
      address: 'SSV ENGINEERING WORKS\n42-31 Gayathri Nagar\n42-31 Gayathri Nagar',
      branchAddress: 'BRANCH: Plot 1\nBRANCH: Plot 1',
      fromName: 'SSV ENGINEERING WORKS',
      fromAddress: '42-31 Gayathri Nagar\nHyderabad',
      phone: '8247032775, +91 82470 32775, 7893647135',
      contactMobile: '8247032775, 8247032775',
      contactEmail: 'ssv@test.com, SSV@TEST.COM'
    }
  };
  assert.equal(U.cleanCompanySettings(s), true);
  assert.equal(s.brandLines, 'S S V\nENGINEERING WORKS');
  assert.equal(s.company.address, '42-31 Gayathri Nagar');
  assert.equal(s.company.branchAddress, 'BRANCH: Plot 1');
  assert.equal(s.company.phone, '8247032775, 7893647135');
  assert.equal(s.company.contactMobile, '8247032775');
  assert.equal(s.company.contactEmail, 'ssv@test.com');
  assert.equal(U.cleanCompanySettings(s), false);
});

test('parseDocQtyAndUnit & parseDocRateCell parse mixed units and expressions', () => {
  assert.deepEqual(U.parseDocQtyAndUnit('12 Nos'), { qty: 12, unit: 'Nos' });
  assert.deepEqual(U.parseDocQtyAndUnit('1,250.5 Kgs'), { qty: 1250.5, unit: 'Kgs' });
  assert.deepEqual(U.parseDocRateCell('Rs. 14,500', 2), { unitPrice: 14500, rateExpr: '' });
  assert.deepEqual(U.parseDocRateCell('2 x 2000', 2), { unitPrice: 2000, rateExpr: '2 x 2000' });
});

test('parseAssistPartySegment extracts GSTIN, PIN, mobile, address, and state', () => {
  const p = U.parseAssistPartySegment('Bharat Boilers, Address: Plot 77 Patancheru 502319, GSTIN: 36AABCU9603R1ZM, Cell: 9848011223');
  assert.equal(p.customerName, 'Bharat Boilers');
  assert.equal(p.customerAddress, 'Plot 77 Patancheru');
  assert.equal(p.customerPin, '502319');
  assert.equal(p.customerGstin, '36AABCU9603R1ZM');
  assert.equal(p.customerPhone, '9848011223');
  assert.equal(p.customerState, 'Telangana');
});

test('buildZipStore & crc32Bytes produce valid PKZIP archive', () => {
  const zip = U.buildZipStore([{ name: 'hello.txt', data: 'world' }]);
  assert.equal(zip[0], 0x50);
  assert.equal(zip[1], 0x4B);
  assert.equal(zip[2], 0x03);
  assert.equal(zip[3], 0x04);
  assert.ok(Buffer.from(zip).toString('utf8').includes('hello.txt'));
  assert.ok(Buffer.from(zip).toString('utf8').includes('world'));
});

test('docSanityWarnings flags GST interstate/intrastate mismatch, bad check-digit, and ₹0 rate (except Challan)', () => {
  const co = { gst: '36GKYPS9767L1ZG' };
  const inter = U.docSanityWarnings({
    layout: 'A',
    customer: { gstin: '27AABCU9603R1ZN' },
    tax1: { label: 'CGST', rate: 9, on: true },
    tax2: { label: 'SGST', rate: 9, on: true },
    lines: [{ description: 'Valve', unitPrice: 0 }]
  }, co);
  assert.ok(inter.some((w) => w.code === 'tax_interstate'));
  assert.ok(inter.some((w) => w.code === 'zero_rate'));
  assert.ok(!inter.some((w) => w.code === 'bad_gstin'));

  const intra = U.docSanityWarnings({
    layout: 'A',
    customer: { gstin: '36AABCU9603R1ZO' },
    tax1: { label: 'IGST', rate: 18, on: true },
    tax2: { label: '', rate: 0, on: false },
    lines: [{ description: 'Valve', unitPrice: 1200 }]
  }, co);
  assert.ok(intra.some((w) => w.code === 'tax_intrastate'));
  assert.ok(!intra.some((w) => w.code === 'zero_rate'));

  const badG = U.docSanityWarnings({
    layout: 'A',
    customer: { gstin: '36AABCU9603R1ZM' },
    tax1: { label: 'CGST', rate: 9, on: true },
    tax2: { label: 'SGST', rate: 9, on: true },
    lines: [{ description: 'Valve', unitPrice: 1200 }]
  }, co);
  assert.ok(badG.some((w) => w.code === 'bad_gstin'));

  const dc = U.docSanityWarnings({
    layout: 'B',
    dcShowRates: false,
    customer: { gstin: '36AABCU9603R1ZO' },
    tax1: { on: false },
    tax2: { on: false },
    lines: [{ description: 'Spares', unitPrice: 0 }]
  }, co);
  assert.equal(dc.length, 0);
});

test('findDuplicateCustPairs pairs GSTIN & normalized name duplicates without merging distinct GSTINs', () => {
  const pairs = U.findDuplicateCustPairs([
    { id: 'c1', name: 'DELTA BOILERS', gstin: '', address: 'IDA', phone: '' },
    { id: 'c2', name: 'DELTA BOILERS PVT LTD', gstin: '36AABCU9603R1ZO', address: 'Plot 5, IDA', phone: '9848011223', pin: '500055' },
    { id: 'c3', name: 'Delta-Boilers', gstin: '', address: '' },
    { id: 'c4', name: 'DELTA BOILERS', gstin: '36AABCU9603R1ZO', address: '' },
    { id: 's1', name: 'SAI ENG', gstin: '36GKYPS9767L1ZG', address: 'Hyd' },
    { id: 's2', name: 'SAI ENG', gstin: '27AABCU9603R1ZN', address: 'Pune' }
  ]);
  assert.equal(pairs.length, 3);
  assert.equal(pairs.every((p) => p.keep.id === 'c2' && p.drop.id !== 'c2'), true);
  assert.ok(pairs.some((p) => p.drop.id === 'c4' && p.reason === 'Same GSTIN'));
  assert.ok(!pairs.some((p) => p.keep.id === 's1' || p.drop.id === 's2'));
});

test('reconstructTextFromWords aligns PDF/OCR table columns & party headers by coordinates', () => {
  const txt = U.reconstructTextFromWords([
    { text: 'BILLING:', x0: 20, y0: 50, x1: 65, y1: 62 },
    { text: 'DATE:', x0: 320, y0: 51, x1: 355, y1: 63 },
    { text: '09/12/2026', x0: 360, y0: 51, x1: 420, y1: 63 },
    { text: '1', x0: 20, y0: 120, x1: 28, y1: 132 },
    { text: 'STEAM', x0: 60, y0: 120, x1: 100, y1: 132 },
    { text: 'VALVE', x0: 104, y0: 120, x1: 140, y1: 132 },
    { text: '4 Nos', x0: 250, y0: 121, x1: 285, y1: 133 },
    { text: '9,500', x0: 330, y0: 120, x1: 365, y1: 132 },
    { text: '38,000', x0: 410, y0: 120, x1: 455, y1: 132 }
  ]);
  const lines = txt.split('\n');
  assert.equal(lines.length, 2);
  assert.ok(/BILLING:\s{3,}DATE: 09\/12\/2026/.test(lines[0]));
  assert.ok(/1\s{3,}STEAM VALVE\s{3,}4 Nos\s{3,}9,500\s{3,}38,000/.test(lines[1]));

  // Tilted receipt photo (~ -1.2 deg, large 68px OCR height) keeps TOTAL + amount on one row & normal spaces single
  const tilt = U.reconstructTextFromWords([
    { text: 'SRI', x0: 100, y0: 100, x1: 190, y1: 168 },
    { text: 'LAKSHMI', x0: 225, y0: 96, x1: 420, y1: 164 },
    { text: 'HARDWARES', x0: 455, y0: 90, x1: 700, y1: 158 },
    { text: 'TOTAL', x0: 90, y0: 520, x1: 230, y1: 588 },
    { text: 'Rs.', x0: 260, y0: 516, x1: 340, y1: 584 },
    { text: '1,850.00', x0: 760, y0: 502, x1: 980, y1: 570 }
  ]);
  const tiltLines = tilt.split('\n');
  assert.equal(tiltLines.length, 2);
  assert.equal(tiltLines[0], 'SRI LAKSHMI HARDWARES');
  assert.ok(/TOTAL Rs\.\s{3,}1,850\.00/.test(tiltLines[1]), tilt);
});

test('repriceQuoteToTarget scales rates and computes exact discount to hit Net & Grand totals', () => {
  const q1 = {
    tax1: { on: true, label: 'CGST', rate: 9 },
    tax2: { on: true, label: 'SGST', rate: 9 },
    discountMode: 'none',
    discountValue: 0,
    roundGrandTotal: true,
    lines: [
      { description: 'VALVE', qty: 1, unitPrice: 60000, discountPct: 0, taxable: true },
      { description: 'FLANGE', qty: 2, unitPrice: 20000, discountPct: 0, taxable: true }
    ]
  };
  const q2 = JSON.parse(JSON.stringify(q1));
  const rGrand = U.repriceQuoteToTarget(q1, 100000, 'grand', 'rates', true);
  assert.equal(rGrand.ok, true);
  assert.equal(rGrand.totals.grand, 100000);

  const rNet = U.repriceQuoteToTarget(q2, 85000, 'net', 'discount', true);
  assert.equal(rNet.ok, true);
  assert.equal(q2.discountMode, 'amount');
  assert.equal(rNet.totals.afterDiscount, 85000);
  assert.equal(U.repriceQuoteToTarget(q1, 85000, 'net', 'discount', true).ok, false);
});

test('Financial engine Scenario J/K/L: 25,000 -> 22,000, GST-inclusive, modes, immutable qty & paise safety', () => {
  const base = {
    tax1: { on: true, label: 'CGST', rate: 9 },
    tax2: { on: true, label: 'SGST', rate: 9 },
    discountMode: 'none',
    discountValue: 0,
    otherCharges: 0,
    roundGrandTotal: true,
    lines: [
      { id: 'l1', description: 'BOILER TUBE', qty: 2, unitPrice: 7500, discountPct: 0, taxable: true },
      { id: 'l2', description: 'GASKET SET', qty: 5, unitPrice: 2000, discountPct: 0, taxable: true }
    ]
  };
  // Scenario J: Net 25,000 -> 22,000 proportional across selected, quantities strictly unchanged
  const pJ = U.previewRepriceToTarget(base, { targetAmt: 22000, targetKind: 'net', mode: 'selected_proportional' });
  assert.equal(pJ.ok, true);
  assert.equal(pJ.preview.before.netTotal, 25000);
  assert.equal(pJ.preview.after.netTotal, 22000);
  assert.equal(pJ.preview.lineChanges[0].qty, 2);
  assert.equal(pJ.preview.lineChanges[1].qty, 5);
  assert.equal(pJ.preview.delta < 0, true);

  // Last-selected mode keeps first line rate fixed (7500) and adjusts only l2
  const pLast = U.previewRepriceToTarget(base, { targetAmt: 22000, targetKind: 'net', mode: 'last_selected' });
  assert.equal(pLast.ok, true);
  assert.equal(pLast.preview.lineChanges.length, 1);
  assert.equal(pLast.preview.lineChanges[0].id, 'l2');
  assert.equal(pLast.preview.lineChanges[0].newRate, 1400); // 15000 + 5*1400 = 22000

  // Negative-rate guard rejects reducing last item beyond 0
  const pNeg = U.previewRepriceToTarget(base, { targetAmt: 10000, targetKind: 'net', mode: 'last_selected' });
  assert.equal(pNeg.ok, false);
  assert.match(pNeg.error, /exceeding|Negative/i);

  // Manual subset (selecting only l1) adjusts only l1 and lands exact GST-inclusive target ₹25,960 (Net 22,000 + 18% GST)
  const clone = JSON.parse(JSON.stringify(base));
  const pK = U.previewRepriceToTarget(clone, { targetAmt: 25960, targetKind: 'gst_inclusive', mode: 'manual_subset', selectedLineIds: ['l1'] });
  assert.equal(pK.ok, true);
  assert.equal(pK.preview.after.grand, 25960);
  U.applyRepricePlan(clone, pK);
  assert.equal(clone.lines[0].origUnitPrice, 7500);
  assert.equal(clone.lines[1].unitPrice, 2000); // l2 untouched!
  assert.equal(U.calcDocTotals(clone).grand, 25960);
});

test('normalizeDateString converts Indian, alphanumeric, ISO, and Excel serial dates', () => {
  assert.equal(U.normalizeDateString('09/12/2026'), '2026-12-09');
  assert.equal(U.normalizeDateString('05-Nov-26'), '2026-11-05');
  assert.equal(U.normalizeDateString('2026-04-01T10:20:00Z'), '2026-04-01');
  assert.equal(U.normalizeDateString(46365), '2026-12-09');
  assert.equal(U.normalizeDateString('31/19/2026'), '');
});

test('parseXlsxSheetsFromEntries decodes sharedStrings, merged cells, dates, and inline strings', () => {
  const map = new Map([
    ['xl/sharedStrings.xml', '<sst><si><t>QUOTATION</t></si><si><t>STEAM VALVE 2"</t></si><si><t>Nos</t></si></sst>'],
    ['xl/styles.xml', '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'],
    ['xl/workbook.xml', '<workbook><sheets><sheet name="Quote" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'],
    ['xl/worksheets/sheet1.xml',
      '<worksheet><sheetData>' +
      '<row r="1"><c r="A1" t="s"><v>0</v></c></row>' +
      '<row r="2"><c r="A2" t="inlineStr"><is><t>Date</t></is></c><c r="B2" s="1"><v>46365</v></c></row>' +
      '<row r="3"><c r="A3" t="inlineStr"><is><t>Description</t></is></c><c r="B3" t="inlineStr"><is><t>Qty</t></is></c><c r="C3" t="inlineStr"><is><t>Rate</t></is></c></row>' +
      '<row r="4"><c r="A4" t="s"><v>1</v></c><c r="B4"><v>4</v></c><c r="C4"><v>9500</v></c></row>' +
      '</sheetData><mergeCells><mergeCell ref="A1:C1"/></mergeCells></worksheet>']
  ]);
  const res = U.parseXlsxSheetsFromEntries(map);
  assert.equal(res.sheets.length, 1);
  assert.equal(res.tables[0][0][0].span, 3);
  assert.equal(res.tables[0][0][0].text, 'QUOTATION');
  assert.ok(res.text.includes('09/12/2026'));
  assert.ok(res.text.includes('STEAM VALVE 2"'));
});

test('parseXlsxSheetsFromEntries reads real GP_TRADERS_PURCHASE_BILLS.xlsx cleanly', async () => {
  const fs = await import('node:fs');
  const zlib = await import('node:zlib');
  const buf = fs.readFileSync('GP_TRADERS_PURCHASE_BILLS.xlsx');
  const entries = new Map();
  let p = 0;
  while (p + 30 <= buf.length && buf.readUInt32LE(p) === 0x04034b50) {
    const comp = buf.readUInt16LE(p + 8), csz = buf.readUInt32LE(p + 18), nl = buf.readUInt16LE(p + 26), el = buf.readUInt16LE(p + 28);
    const nm = buf.subarray(p + 30, p + 30 + nl).toString('utf8');
    const raw = buf.subarray(p + 30 + nl + el, p + 30 + nl + el + csz);
    if (/\.(xml|rels)$/i.test(nm)) entries.set(nm, (comp ? zlib.inflateRawSync(raw) : raw).toString('utf8'));
    p += 30 + nl + el + csz;
  }
  const parsed = U.parseXlsxSheetsFromEntries(entries);
  assert.ok(parsed.tables.length >= 1);
  assert.ok(parsed.tables[0].length > 10);
  assert.ok(/G\.P\.?TRADERS/i.test(parsed.text));
});

test('normalizeExtractedDoc flags uncertain fields without fabricating missing rates/qty and extracts charges/bank', () => {
  const doc = {
    number: '',
    date: '09/12/2026',
    tax1: { on: true, label: 'CGST', rate: 9 },
    tax2: { on: true, label: 'SGST', rate: 9 },
    customer: { name: 'ALPHA BOILERS', gstin: '36AABCU9603R1ZZ' }, // bad check-digit Z at end
    lines: [{ id: '1', description: 'FLANGE', qty: 1, unitPrice: 0, _rateMissing: true }]
  };
  const meta = U.normalizeExtractedDoc(doc, {
    method: 'Photo, text recognition',
    text: 'ALPHA BOILERS\n1 FLANGE\nFreight charges 1500\nAXIS BANK\nIFSC: UTIB0000427\nA/C No: 922020001498870\nPayment terms: 30 days credit\nGrand Total 15000\nAuthorised Signatory'
  });
  assert.equal(meta.otherCharges, 1500);
  assert.equal(meta.bankDetails.ifsc, 'UTIB0000427');
  assert.equal(meta.bankDetails.accNo, '922020001498870');
  assert.equal(meta.paymentTerms, '30 days credit');
  assert.equal(meta.hasSignature, true);
  assert.equal(doc.lines[0].unitPrice, 0); // NEVER fabricated!
  assert.ok(meta.uncertainFields.some((u) => u.field === 'custGstin'));
  assert.ok(meta.uncertainFields.some((u) => u.field === 'number'));
  assert.ok(meta.uncertainFields.some((u) => u.field === 'line_0_rate'));
  assert.ok(meta.confidence !== 'high');
});

test('validateLayoutMetrics flags overflow and split signature cleanly', () => {
  assert.equal(U.validateLayoutMetrics({ pageWidthPx: 793, scrollWidthPx: 793 }).ok, true);
  assert.equal(U.validateLayoutMetrics({ pageWidthPx: 793, scrollWidthPx: 840 }).ok, false);
  assert.equal(U.validateLayoutMetrics({ signSplit: true }).ok, false);
});

test('own-firm guards strip leaked SSV phone & truncated email from customers cleanly', () => {
  U.setOwnFirmGuards({ gst: '36GKYPS9767L1ZG', phones: ['8247032775', '7893647135'], emails: ['ssvengworks111@gmail.com'] });
  const c = U.cleanPartyObject({
    name: 'SAHASRA RICE INDUSTRIES',
    gstin: '36AFPFS1361G1ZS',
    phone: '8247032775',
    email: 'ssvengworks111@gmail.c',
    pin: '507160',
    state: 'Telangana',
    address: 'Bodulabanda'
  });
  assert.equal(c.gstin, '36AFPFS1361G1ZS');
  assert.equal(c.phone, '');
  assert.equal(c.email, '');
  assert.equal(c.address, 'Bodulabanda');
  U.setOwnFirmGuards({});
});

test('parseAssistRateAdjust & repairOcrRateAndTotals handle supplier quotes accurately', () => {
  assert.equal(U.parseAssistRateAdjust('create quotation with 1 rs rise for every quantity in our style').delta, 1);
  assert.equal(U.parseAssistRateAdjust('increase by 5% margin').pct, 5);
  assert.equal(U.parseAssistRateAdjust('less 2.5 rs').delta, -2.5);
  assert.equal(U.parseAssistRateAdjust('10 flange @ 750'), null);
  assert.equal(U.repairOcrRateAndTotals(560, 6850, 38360).rate, 68.5);
  assert.equal(U.repairOcrRateAndTotals(50, 5200, 2600).rate, 52);
});

test('normalizeExtractedDoc flags low-confidence / handwritten OCR scans and records rotationApplied', () => {
  const doc = {
    number: 'QTN/101/26-27',
    date: '2026-12-12',
    tax1: { on: true, label: 'CGST', rate: 9 },
    tax2: { on: true, label: 'SGST', rate: 9 },
    customer: { name: 'SUNRISE RICE INDUSTRIES', gstin: '36AFAFS3776C1Z0' },
    lines: [{ id: '1', description: 'MS PIPE', qty: 2, unitPrice: 1200 }]
  };
  const meta = U.normalizeExtractedDoc(doc, {
    method: 'Photo, text recognition (90° auto-rotated)',
    text: 'QUOTATION\nQTN/101/26-27\nSUNRISE RICE INDUSTRIES\n1 MS PIPE 2 1200 2400',
    ocrMeta: {
      meanConf: 48,
      rotationApplied: 90,
      lowWords: [{ text: '2', confidence: 39 }, { text: '1200', confidence: 44 }, { text: 'PIPE', confidence: 51 }]
    }
  });
  assert.equal(meta.ocrMeta.rotationApplied, 90);
  assert.equal(meta.ocrMeta.meanConf, 48);
  assert.ok(meta.uncertainFields.some((u) => u.field === 'ocrConfidence' && /1200/.test(u.reason)));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
