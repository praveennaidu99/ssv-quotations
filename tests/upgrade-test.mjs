// End-to-end acceptance tests A-O: editable doc numbers, revisions, negotiated/partial
// conversion, paise financial engine, XLSX/DOCX/uncertain extraction, stamp/dual-sign multi-page PDF & DOCX.
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';

const [url, out] = process.argv.slice(2);
const port = 9362, prof = path.join(out, 'cdp-upgrade'); fs.rmSync(prof, { recursive: true, force: true });
const dl = path.join(out, 'upgrade-dl'); fs.rmSync(dl, { recursive: true, force: true }); fs.mkdirSync(dl, { recursive: true });
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const P = new Map(); const errors = [];
const send = (m, p = {}) => new Promise((r) => { const i = ++id; P.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const js = async (e) => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(e.slice(0, 80) + ' -> ' + r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
let pass = 0, fail = 0; const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n, x); } else { fail++; console.log('FAIL', n, x); } };
const type = (sel, v) => js(`(()=>{const i=${sel};i.focus();i.value=${JSON.stringify(v)};i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}));})()`);
const click = (sel) => js(`(()=>{const b=${sel};if(!b)throw new Error('no element: ${sel.replace(/'/g, '')}');b.click();})()`);
const waitFile = async (re, ms = 20000) => {
  for (let t = 0; t < ms; t += 200) {
    const f = fs.readdirSync(dl).find((x) => re.test(x) && !x.endsWith('.crdownload'));
    if (f) {
      try { const p = path.join(dl, f), s1 = fs.statSync(p).size; if (s1 > 0) { await sleep(150); if (fs.statSync(p).size === s1) return f; } } catch {}
    }
    await sleep(200);
  }
  return null;
};

function makeStoreZip(entries) {
  const crcTbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); crcTbl[i] = c; }
  const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcTbl[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const locals = [], centrals = []; let offset = 0;
  for (const [name, data] of entries) {
    const nm = Buffer.from(name, 'utf8'), d = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8'), crc = crc32(d);
    const lh = Buffer.alloc(30 + nm.length); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(d.length, 18); lh.writeUInt32LE(d.length, 22); lh.writeUInt16LE(nm.length, 26); nm.copy(lh, 30);
    locals.push(lh, d);
    const cd = Buffer.alloc(46 + nm.length); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6);
    cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(d.length, 20); cd.writeUInt32LE(d.length, 24); cd.writeUInt16LE(nm.length, 28);
    cd.writeUInt32LE(offset, 42); nm.copy(cd, 46); centrals.push(cd); offset += lh.length + d.length;
  }
  const cdBuf = Buffer.concat(centrals), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

function readZipXmlMap(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) { if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
  const count = dv.getUint16(eocd + 10, true); let p = dv.getUint32(eocd + 16, true);
  const out = new Map();
  for (let i = 0; i < count && p + 46 <= buf.length; i++) {
    const comp = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nlen = dv.getUint16(p + 28, true),
      xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), lho = dv.getUint32(p + 42, true);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8'); p += 46 + nlen + xlen + clen;
    const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true), slice = buf.subarray(start, start + csize);
    if (/\.(xml|rels)$/i.test(name)) out.set(name, comp === 8 ? zlib.inflateRawSync(slice).toString('utf8') : slice.toString('utf8'));
  }
  return out;
}

try {
  for (let i = 0; i < 200 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} await sleep(200); }
  if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); }
    if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  for (let w = 0; w < 45 && !(await js(`typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);

  // Clean slate DB via Settings not needed (fresh CDP profile starts clean)
  // 1. Editable Invoice / Quotation Number + Audit Trail (customNumber preserved across date changes & edits)
  await click(`document.getElementById('btnNewQuote')`); await sleep(400);
  await click(`document.querySelector('#newDocChoices button[data-layout="A"]')`); await sleep(500);
  await type(`document.getElementById('q_number')`, 'EXT/INV/2026/088');
  await type(`document.getElementById('q_date')`, '2026-06-15');
  await sleep(150);
  const keptExtNum = await js(`document.getElementById('q_number').value`);
  await type(`document.getElementById('c_name')`, 'CUSTOM NUM CLIENT');
  await type(`document.getElementById('c_gstin')`, '36AABCU9603R1ZP');
  await type(`[...document.querySelectorAll('#linesBody [data-f="description"]')].at(-1)`, 'BOILER COIL');
  await type(`[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')].at(-1)`, '1500');
  await click(`document.getElementById('btnSaveQuote')`); await sleep(600);
  await type(`document.getElementById('q_number')`, 'SER/045/26-27');
  await click(`document.getElementById('btnSaveQuote')`); await sleep(600);
  const auditInfo = await js(`SSVStore.loadAll().then(d => { const q = d.quotes.find(x => x.customer?.name === 'CUSTOM NUM CLIENT'); return { num: q?.number, hist: q?.numberHistory, serNext: d.settings.series.invoice.nextSeq }; })`);
  ok('Custom external doc number survives date change & tracks audit trail on edit',
    keptExtNum === 'EXT/INV/2026/088' && auditInfo.num === 'SER/045/26-27' && auditInfo.hist?.length === 1 && auditInfo.hist[0].from === 'EXT/INV/2026/088',
    JSON.stringify({ keptExtNum, auditInfo }));

  // 2. Criteria A, B, C, D: Quotation Revisions + Unchanged & Negotiated Partial Conversions (original untouched)
  await click(`document.getElementById('btnNewQuote')`); await sleep(400);
  await click(`document.querySelector('#newDocChoices button[data-layout="C"]')`); await sleep(500);
  await type(`document.getElementById('c_name')`, 'APEX SUGAR MILLS');
  await type(`document.getElementById('c_gstin')`, '36AABCA1234D1Z5');
  await type(`[...document.querySelectorAll('#linesBody [data-f="description"]')].at(-1)`, 'BOILER HEADER PIPE');
  await type(`[...document.querySelectorAll('#linesBody [data-f="qty"]')].at(-1)`, '10');
  await type(`[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')].at(-1)`, '2500');
  await click(`document.getElementById('btnAddLine')`); await sleep(100);
  await type(`[...document.querySelectorAll('#linesBody [data-f="description"]')].at(-1)`, 'MANHOLE GASKET');
  await type(`[...document.querySelectorAll('#linesBody [data-f="qty"]')].at(-1)`, '5');
  await type(`[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')].at(-1)`, '1000');
  await click(`document.getElementById('btnSaveQuote')`); await sleep(600);

  // Open fold and save Rev 1 snapshot
  await js(`document.querySelector('#quoteRevBar').closest('details').open = true`);
  await click(`document.getElementById('btnSaveRevision')`); await sleep(400);
  const rev1State = await js(`({ badge: document.getElementById('quoteRevBadge').textContent, revs: document.querySelectorAll('#quoteRevList .rev-item').length })`);
  ok('Criterion D/Rev: Immutable revision snapshot saved cleanly on quotation',
    rev1State.badge === 'Rev 1' && rev1State.revs === 1, JSON.stringify(rev1State));

  // Verify direct Quotation lifecycle controls (#quoteLifeBar): Reject -> Accept -> Convert directly
  const lifeCheck = await js(`({ barVis: !document.getElementById('quoteLifeBar').hidden, convVis: !document.getElementById('btnQuoteConvertTop').hidden })`);
  await click(`document.getElementById('btnQuoteReject')`); await sleep(150);
  const rejSt = await js(`document.getElementById('quoteStatusPill').textContent`);
  await click(`document.getElementById('btnQuoteAccept')`); await sleep(150);
  const accSt = await js(`document.getElementById('quoteStatusPill').textContent`);
  ok('Quotation lifecycle bar offers direct Accept / Revise / Reject / Convert controls',
    lifeCheck.barVis && lifeCheck.convVis && rejSt === 'Rejected' && accSt === 'Accepted',
    JSON.stringify({ lifeCheck, rejSt, accSt }));

  // Partial negotiated conversion (5 of 10 BOILER HEADER @ ₹2200 + 5 GASKET @ ₹900) -> Save Inv 1
  await click(`document.getElementById('btnQuoteConvertTop')`); await sleep(300);
  await js(`(()=>{const rows=[...document.querySelectorAll('#cqLinesBody tr')]; const r0q=rows[0].querySelector('[data-cq-f="billQty"]'); r0q.value='5'; r0q.dispatchEvent(new Event('input',{bubbles:true})); const r0r=rows[0].querySelector('[data-cq-f="agreedRate"]'); r0r.value='2200'; r0r.dispatchEvent(new Event('input',{bubbles:true})); const r1r=rows[1].querySelector('[data-cq-f="agreedRate"]'); r1r.value='900'; r1r.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click(`document.getElementById('cqConfirm')`); await sleep(500);
  await click(`document.getElementById('btnSaveQuote')`); await sleep(600);

  // Verify original quotation untouched AND status = partially_invoiced
  const midCheck = await js(`SSVStore.loadAll().then(d => { const q = d.quotes.find(x => x.customer?.name === 'APEX SUGAR MILLS' && x.layout === 'C'); const inv1 = d.quotes.find(x => x.fromId === q.id); return { qStatus: q.status, qUnit0: q.lines[0].unitPrice, qQty0: q.lines[0].qty, revCount: q.revisions.length, invRate0: inv1.lines[0].unitPrice, invQuoted0: inv1.lines[0].quotedUnitPrice }; })`);
  ok('Criteria B, C, D: Partial negotiated conversion preserves original quotation untouched & marks partially_invoiced',
    midCheck.qStatus === 'partially_invoiced' && midCheck.qUnit0 === 2500 && midCheck.qQty0 === 10 && midCheck.invRate0 === 2200 && midCheck.invQuoted0 === 2500 && midCheck.revCount >= 2,
    JSON.stringify(midCheck));

  // Open original quotation -> reopen Convert modal -> verify duplicate warning & remaining qty = 5 -> save Inv 2 -> marks invoiced
  await js(`SSVStore.loadAll().then(d => { const q = d.quotes.find(x => x.customer?.name === 'APEX SUGAR MILLS' && x.layout === 'C'); document.querySelector('#tabs .tab[data-view="history"]').click(); window.__openQid = q.id; })`);
  await sleep(400);
  await js(`document.querySelector('#histBody tr[data-open="' + window.__openQid + '"]').click()`);
  await sleep(500);
  await js(`document.querySelector('#quoteRevBar').closest('details').open = true`);
  await click(`document.getElementById('btnOpenConvertDlg')`); await sleep(300);
  const cqCheck2 = await js(`({ dup: !document.getElementById('cqDupWarn').hidden, remQty: document.querySelector('#cqLinesBody tr:nth-child(1) [data-cq-f="billQty"]').value, ch1: document.querySelector('#cqLinesBody tr:nth-child(1) [data-cq-chk]').checked, ch2: document.querySelector('#cqLinesBody tr:nth-child(2) [data-cq-chk]').checked })`);
  await js(`document.getElementById('cqPriceMode').value='original'; document.getElementById('cqPriceMode').dispatchEvent(new Event('change',{bubbles:true}));`);
  await click(`document.getElementById('cqConfirm')`); await sleep(500);
  await click(`document.getElementById('btnSaveQuote')`); await sleep(600);
  const finalQStatus = await js(`SSVStore.loadAll().then(d => d.quotes.find(x => x.id === window.__openQid).status)`);
  ok('Criteria A & Duplicate guard: Second conversion detects prior invoice, prefills remaining qty 5, unchanged mode keeps ₹2,500, and marks invoiced',
    cqCheck2.dup && cqCheck2.remQty === '5' && cqCheck2.ch1 && !cqCheck2.ch2 && finalQStatus === 'invoiced',
    JSON.stringify({ cqCheck2, finalQStatus }));

  // 3. Criteria J, K, L: Financial Engine in UI (Preview + Apply 25,000 -> 22,000 Net + GST-inclusive + offline command)
  await click(`document.getElementById('btnNewQuote')`); await sleep(400);
  await click(`document.querySelector('#newDocChoices button[data-layout="A"]')`); await sleep(500);
  await type(`document.getElementById('c_name')`, 'CALC ENGINE TEST');
  await type(`[...document.querySelectorAll('#linesBody [data-f="description"]')].at(-1)`, 'STEAM DRUM');
  await type(`[...document.querySelectorAll('#linesBody [data-f="qty"]')].at(-1)`, '10');
  await type(`[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')].at(-1)`, '2500');
  await click(`document.getElementById('btnTargetTotOpen')`); await sleep(200);
  await type(`document.getElementById('tt_amount')`, '22000');
  await js(`document.getElementById('tt_kind').value='net'; document.getElementById('tt_kind').dispatchEvent(new Event('change',{bubbles:true}));`);
  await click(`document.getElementById('btnTargetTotPreview')`); await sleep(200);
  const prevHtml = await js(`document.getElementById('tt_preview').textContent`);
  await click(`document.getElementById('btnTargetTotApply')`); await sleep(300);
  const calcRes = await js(`({ qty: document.querySelector('#linesBody [data-f="qty"]').value, rate: document.querySelector('#linesBody [data-f="unitPrice"]').value, tot: document.getElementById('totalsPreview').textContent })`);
  ok('Criteria J/K/L: Preview shows diff and Apply hits ₹22,000 Net exactly while keeping Qty = 10 untouched',
    /25,000.*22,000/.test(prevHtml) && calcRes.qty === '10' && Number(calcRes.rate) === 2200 && /22,000/.test(calcRes.tot),
    JSON.stringify({ prevHtml, calcRes }));

  // Offline assistant target total command (Criterion N)
  await click(`document.getElementById('assistOpen')`); await sleep(250);
  await type(`document.getElementById('assistInput')`, 'adjust grand total to 11800');
  await js(`document.getElementById('assistForm').requestSubmit()`); await sleep(400);
  ok('Criterion N: Offline typed command adjusts open draft Grand Total cleanly',
    /11,800/.test(await js(`document.getElementById('totalsPreview').textContent`)),
    await js(`document.getElementById('totalsPreview').textContent`));
  await click(`document.getElementById('assistClose')`); await sleep(200);

  // 4. Criteria E, F, G: Upload real .xlsx workbook & .docx with missing rate -> Uncertain confidence + Other charges
  const upInputX = await send('DOM.querySelector', { nodeId: (await send('DOM.getDocument', { depth: -1 })).result.root.nodeId, selector: '#docUploadFile' });
  const xlsxPath = path.join(dl, 'supplier-quote.xlsx');
  const sharedStringsXml = '<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="7" uniqueCount="7">' +
    '<si><t>QUOTATION FOR BOILER PARTS</t></si>' +
    '<si><t>SL NO</t></si><si><t>DESCRIPTION</t></si><si><t>QTY</t></si><si><t>RATE</t></si><si><t>AMOUNT</t></si>' +
    '<si><t>SAFETY VALVE ASSY</t></si></sst>';
  const wbXml = '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Quote" sheetId="1" r:id="rId1"/></sheets></workbook>';
  const wbRels = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>';
  const stylesXml = '<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>';
  const sheetXml = '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    '<row r="1"><c r="A1" t="s"><v>0</v></c></row>' +
    '<row r="2"><c r="A2" t="inlineStr"><is><t>Customer Name: BHARAT SUGAR LTD</t></is></c></row>' +
    '<row r="3"><c r="A3" t="inlineStr"><is><t>Date:</t></is></c><c r="B3" s="1"><v>46113</v></c></row>' +
    '<row r="4"><c r="A4" t="s"><v>1</v></c><c r="B4" t="s"><v>2</v></c><c r="C4" t="s"><v>3</v></c><c r="D4" t="s"><v>4</v></c><c r="E4" t="s"><v>5</v></c></row>' +
    '<row r="5"><c r="A5"><v>1</v></c><c r="B5" t="s"><v>6</v></c><c r="C5"><v>4</v></c><c r="D5"><v>1500</v></c><c r="E5"><v>6000</v></c></row>' +
    '<row r="6"><c r="A6"><v>2</v></c><c r="B6" t="inlineStr"><is><t>UNCLEAR HANDWRITTEN SEAL</t></is></c><c r="C6"><v>2</v></c></row>' +
    '<row r="7"><c r="B7" t="inlineStr"><is><t>Freight Charges</t></is></c><c r="E7"><v>750</v></c></row>' +
    '</sheetData><mergeCells count="1"><mergeCell ref="A1:E1"/></mergeCells></worksheet>';
  fs.writeFileSync(xlsxPath, makeStoreZip([
    ['xl/sharedStrings.xml', sharedStringsXml],
    ['xl/workbook.xml', wbXml],
    ['xl/_rels/workbook.xml.rels', wbRels],
    ['xl/styles.xml', stylesXml],
    ['xl/worksheets/sheet1.xml', sheetXml]
  ]));
  await send('DOM.setFileInputFiles', { nodeId: upInputX.result.nodeId, files: [xlsxPath] });
  await sleep(900);
  const upX = await js(`({ open: !document.getElementById('docUploadDialog').hidden, badge: document.getElementById('docUpConfBadge').textContent, unc: document.getElementById('docUpUncertain').textContent, date: document.getElementById('docUp_date').value, other: document.getElementById('docUp_otherCharges').value, rows: [...document.querySelectorAll('#docUpLinesBody tr')].length, rate1: document.querySelector('#docUpLinesBody tr:nth-child(2) [data-upf="unitPrice"]').className })`);
  ok('Criteria F & G: XLSX upload parses serial date, merged header, otherCharges=750, and flags missing rate without fabricating',
    upX.open && upX.date === '2026-04-01' && upX.other === '750' && upX.rows === 2 && /is-uncertain/.test(upX.rate1) && /Row 2 Rate/i.test(upX.unc),
    JSON.stringify(upX));
  await click(`document.getElementById('docUpClose')`); await sleep(200);

  // 4b. Criteria E & F: Upload .docx with multi-page repeated table header, w:vMerge & bad GSTIN checksum
  const docxPath = path.join(dl, 'multipage-quote.docx');
  const docxXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    '<w:p><w:r><w:t>TO: DECCAN BOILER WORKS</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>GSTIN: 36AABCU9603R1ZZ</w:t></w:r></w:p>' +
    '<w:tbl>' +
    '<w:tr><w:tc><w:p><w:r><w:t>SL NO</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>DESCRIPTION</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>QTY</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>UNIT RATE</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>AMOUNT</w:t></w:r></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>IBR STEAM HEADER</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>2 Nos</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>4500</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>9000</w:t></w:r></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:t>SL NO</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>DESCRIPTION</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>QTY</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>UNIT RATE</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>AMOUNT</w:t></w:r></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>SAFETY VALVE FLANGE</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>3 Nos</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1200</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>3600</w:t></w:r></w:p></w:tc></w:tr>' +
    '</w:tbl></w:body></w:document>';
  fs.writeFileSync(docxPath, makeStoreZip([['word/document.xml', docxXml]]));
  await send('DOM.setFileInputFiles', { nodeId: upInputX.result.nodeId, files: [docxPath] });
  await sleep(900);
  const upD = await js(`({ open: !document.getElementById('docUploadDialog').hidden, rows: document.querySelectorAll('#docUpLinesBody tr').length, gstCls: document.getElementById('docUp_custGstin').className, unc: document.getElementById('docUpUncertain').textContent })`);
  ok('Criterion E/F: DOCX skips repeated multi-page table headers and flags invalid GSTIN checksum cleanly',
    upD.open && upD.rows === 2 && /is-uncertain/.test(upD.gstCls) && /GSTIN/i.test(upD.unc),
    JSON.stringify(upD));
  await click(`document.getElementById('docUpClose')`); await sleep(200);

  // Rotated 90-deg scanned PNG OCR auto-orientation recovery test
  const rotPngData = await js(`(()=>{
    const c=document.createElement('canvas'); c.width=1100; c.height=1500;
    const x=c.getContext('2d'); x.fillStyle='#ffffff'; x.fillRect(0,0,1100,1500);
    x.fillStyle='#111111'; x.font='bold 34px Arial, sans-serif';
    ['QUOTATION','TO: APEX ROTATE MILLS','GSTIN: 36AABCA1234D1Z5','DATE: 12/12/2026',
     'SL NO   DESCRIPTION   QTY   RATE   AMOUNT',
     '01   BOILER FLANGE   4 Nos   2500   10000'
    ].forEach((ln,i)=>x.fillText(ln, 70, 120 + i*72));
    // Rotate 270 deg clockwise (90 deg counter-clockwise) so upright recovery requires 90 deg rotation
    const r=document.createElement('canvas'); r.width=1500; r.height=1100;
    const rx=r.getContext('2d'); rx.fillStyle='#ffffff'; rx.fillRect(0,0,1500,1100);
    rx.translate(r.width/2, r.height/2); rx.rotate(-Math.PI/2);
    rx.drawImage(c, -c.width/2, -c.height/2);
    return r.toDataURL('image/png').split(',')[1];
  })()`);
  const rotPath = path.join(out, 'rotated-quote-90.png');
  fs.writeFileSync(rotPath, Buffer.from(rotPngData, 'base64'));
  await send('DOM.setFileInputFiles', { nodeId: upInputX.result.nodeId, files: [rotPath] });
  for (let w = 0; w < 60 && !(await js(`!document.getElementById('docUpBody').hidden`)); w++) await sleep(400);
  const rotRes = await js(`({ sub: document.getElementById('docUpSub').textContent, cust: document.getElementById('docUp_custName').value, rows: [...document.querySelectorAll('#docUpLinesBody tr')].map(r=>({ d: r.querySelector('[data-upf="description"]')?.value, p: r.querySelector('[data-upf="unitPrice"]')?.value })) })`);
  ok('OCR auto-rotates 90° sideways scanned image and extracts items & customer cleanly',
    /90° auto-rotated/i.test(rotRes.sub) && /APEX/i.test(rotRes.cust) && rotRes.rows.some((r) => /BOILER|FLANGE/i.test(r.d) && Number(r.p) === 2500),
    JSON.stringify(rotRes));
  await click(`document.getElementById('docUpClose')`); await sleep(200);

  // 5. Criteria H, I, O: Multi-page Long Descriptions + Stamp + Dual Receiver Signature -> PDF & Word Verification
  await js(`SSVStore.loadAll().then(async d=>{const cvs=document.createElement('canvas');cvs.width=64;cvs.height=64;const g=cvs.getContext('2d');g.strokeStyle='#1d4ed8';g.lineWidth=6;g.beginPath();g.arc(32,32,26,0,Math.PI*2);g.stroke();d.settings.stampDataUrl=cvs.toDataURL('image/png');d.settings.signPosition='dual';d.settings.showCustSign=true;d.settings.showStamp=true;await SSVStore.write({settings:d.settings});window.__oldPage=true;location.reload();})`);
  await sleep(250);
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);

  await click(`document.getElementById('btnNewQuote')`); await sleep(350);
  await click(`document.querySelector('#newDocChoices button[data-layout="A"]')`); await sleep(500);
  await type(`document.getElementById('c_name')`, 'MULTIPAGE BOILER CORP');
  await type(`document.getElementById('q_otherCharges')`, '1250');
  const longText = 'HEAVY DUTY IBR STEAM HEADER ASSEMBLY ' + Array.from({ length: 18 }, (_, i) => `SPECIFICATION CLAUSE ${i + 1} TESTING PRESSURE 18 KG/CM2`).join(' ');
  for (let i = 0; i < 8; i++) {
    if (i > 0) { await click(`document.getElementById('btnAddLine')`); await sleep(40); }
    await type(`[...document.querySelectorAll('#linesBody [data-f="description"]')].at(-1)`, `ITEM ${i + 1}: ` + longText);
    await js(`document.getElementById('acPanel').hidden=true`);
    await type(`[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')].at(-1)`, '3500');
  }
  await sleep(400);
  fs.readdirSync(dl).forEach((f) => fs.unlinkSync(path.join(dl, f)));
  await click(`document.getElementById('btnPdf')`);
  const mpPdf = await waitFile(/\.pdf$/);
  const valMeta = await js(`window._LAST_PDF_VALIDATION`);
  const tailAlignOk = await js(`(()=>{const sn=document.querySelector('#sheet .d-sidenote');const trs=[...document.querySelectorAll('#sheet tbody.d-tail > tr')];return sn && Number(sn.getAttribute('rowspan'))===5 && trs.some(r=>r.textContent.includes('Total incl. Taxes')&&r.children.length===2&&r.children[0].classList.contains('d-taxrow'));})()`);
  let pdfPages = 0, pdfLastHasContent = false, pdfHasCustSign = false;
  if (mpPdf) {
    const pb = fs.readFileSync(path.join(dl, mpPdf));
    const lat = pb.toString('latin1'), pageTexts = [];
    const obRe = /(\d+)\s+0\s+obj\s*<<([\s\S]*?)>>\s*stream\r?\n/g; let m;
    while ((m = obRe.exec(lat))) {
      const lm = m[2].match(/\/Length\s+(\d+)/);
      if (!lm) continue;
      const st = m.index + m[0].length, len = parseInt(lm[1], 10);
      try {
        const s = zlib.inflateSync(pb.subarray(st, st + len)).toString('latin1');
        if (/\)\s*Tj/.test(s)) pageTexts.push(s);
      } catch {}
      obRe.lastIndex = st + len;
    }
    pdfPages = pageTexts.length;
    const allPdfTxt = pageTexts.join('\n');
    const lastPdfTxt = pageTexts[pageTexts.length - 1] || '';
    pdfHasCustSign = /Receiver/.test(allPdfTxt) && /Other charges/i.test(allPdfTxt);
    pdfLastHasContent = /(?:Grand Total|Total incl\. Taxes|ITEM \d+|Other charges)/i.test(lastPdfTxt) && /Receiver|SSV/i.test(lastPdfTxt);
  }
  ok('Criteria H, I, O: Multi-page wrapped PDF passes layout validator with Stamp + Dual Signature + no split or orphan page',
    !!mpPdf && pdfPages >= 2 && valMeta?.ok === true && !valMeta.signSplit && !valMeta.emptyTrailingPage && pdfHasCustSign && pdfLastHasContent && tailAlignOk,
    JSON.stringify({ pdfPages, valMeta, pdfHasCustSign, pdfLastHasContent, tailAlignOk }));

  await click(`document.getElementById('btnWord')`);
  const mpWord = await waitFile(/\.docx$/);
  let docxOk = false;
  if (mpWord) {
    const map = readZipXmlMap(fs.readFileSync(path.join(dl, mpWord)));
    const xml = map.get('word/document.xml') || '';
    const rels = map.get('word/_rels/document.xml.rels') || '';
    docxOk = xml.includes('cantSplit') && xml.includes('tblHeader') && /Receiver/.test(xml) && /Other charges/.test(xml) && /Company Stamp/.test(xml) && /image\d+\.png/.test(rels);
  }
  ok('Word OOXML exports dual signature table, Company Stamp, repeating table headers, and Other charges',
    docxOk, mpWord || 'missing');

  // 6. Customer 360° Workspace + Ledger PDF / CSV Exports + Browser Back History Stack
  await click(`document.querySelector('#tabs .tab[data-view="home"]')`); await sleep(400);
  const topCustHit = await js(`(()=>{const r=document.querySelector('#homeTopCust .tc-row[data-cust-key]');if(!r)return '';r.click();return r.dataset.custKey;})()`);
  await sleep(450);
  const chOverview = await js(`({open:!document.getElementById('view-customer').hidden,bc:document.getElementById('custHubBc').textContent,kpis:document.querySelectorAll('#custHubKpis .kw').length,projRows:document.querySelectorAll('#custHubProjectsCard tbody tr').length,ledRows:document.querySelectorAll('#custHubLedgerCard tbody tr').length,itemCnt:document.querySelectorAll('#custHubItemsCard .cust-rate-item').length})`);
  ok('Clicking Home Top Customer opens Customer 360 hub with KPIs, projects & account ledger',
    !!topCustHit && chOverview.open && chOverview.kpis === 4 && chOverview.projRows >= 1 && chOverview.ledRows >= 1 && chOverview.itemCnt >= 1,
    JSON.stringify({ topCustHit, chOverview }));

  // Sub-tab filtering
  await click(`document.querySelector('#custHubSubtabs [data-chtab="ledger"]')`); await sleep(150);
  ok('Customer sub-tab filters to Account Ledger section cleanly',
    await js(`document.getElementById('custHubProjectsCard').hidden && !document.getElementById('custHubLedgerCard').hidden`));
  await click(`document.querySelector('#custHubSubtabs [data-chtab="all"]')`); await sleep(150);

  // Download Customer Ledger PDF & Export CSV
  fs.readdirSync(dl).forEach((f) => fs.unlinkSync(path.join(dl, f)));
  await click(`document.getElementById('btnCustLedgerPdf')`);
  const ledgerPdf = await waitFile(/^Ledger.*\.pdf$/);
  await click(`document.getElementById('btnCustLedgerCsv')`);
  const ledgerCsv = await waitFile(/^Ledger.*\.csv$/);
  const csvTxt = ledgerCsv ? fs.readFileSync(path.join(dl, ledgerCsv), 'utf8') : '';
  ok('Customer Ledger PDF and Excel CSV export cleanly with transactions and project summary',
    !!ledgerPdf && !!ledgerCsv && /ACCOUNT LEDGER/.test(csvTxt) && /DOCUMENTS & PROJECTS/.test(csvTxt),
    JSON.stringify({ ledgerPdf, ledgerCsv }));

  // Browser Back navigation stack: modal -> previous view -> Customers -> Home (without exiting page)
  await js(`(()=>{const b=document.getElementById('btnCustHubEdit');if(b)b.click();})()`); await sleep(200);
  const dlgOpened = await js(`!document.getElementById('custDialog').hidden`);
  await js(`history.back()`); await sleep(250);
  const backClosedModalOnly = await js(`document.getElementById('custDialog').hidden && !document.getElementById('view-customer').hidden`);
  await js(`history.back()`); await sleep(250);
  const backToHome = await js(`!document.getElementById('view-home').hidden && document.getElementById('view-customer').hidden`);
  // Customers grid -> Customer 360 -> New Invoice -> Editor Back -> Customer 360 -> Cust Back -> Customers
  await click(`document.querySelector('#tabs .tab[data-view="customers"]')`); await sleep(350);
  await click(`document.querySelector('#custGrid [data-viewc]')`); await sleep(350);
  await click(`document.getElementById('btnCustNewInv')`); await sleep(350);
  const inEdFromHub = await js(`!document.getElementById('view-editor').hidden`);
  await click(`document.getElementById('btnEditorBack')`); await sleep(250);
  const backToHubFromEd = await js(`!document.getElementById('view-customer').hidden && document.getElementById('view-editor').hidden`);
  await click(`document.getElementById('btnCustBack')`); await sleep(250);
  const backToCustList = await js(`!document.getElementById('view-customers').hidden && document.getElementById('view-customer').hidden`);
  ok('Browser & UI Back button step backward cleanly across modals, Customer 360, Editor, Customers & Home without exiting page',
    dlgOpened && backClosedModalOnly && backToHome && inEdFromHub && backToHubFromEd && backToCustList,
    JSON.stringify({ dlgOpened, backClosedModalOnly, backToHome, inEdFromHub, backToHubFromEd, backToCustList }));

  // 360px Mobile check on Customer 360 Hub
  await click(`document.querySelector('#custGrid [data-viewc]')`); await sleep(350);
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 2, mobile: true }); await sleep(300);
  ok('360px mobile Customer 360 hub renders cleanly without sideways overflow',
    await js(`!document.getElementById('view-customer').hidden && document.documentElement.scrollWidth <= document.documentElement.clientWidth`));
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(200);

  ok('no script errors', errors.length === 0, errors.slice(0, 3).join(' || '));
} catch (e) { fail++; console.log('FAIL (crash)', e.message, errors.slice(0, 3)); }
finally { console.log(`\n${pass} passed, ${fail} failed`); edge.kill(); }
