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

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
