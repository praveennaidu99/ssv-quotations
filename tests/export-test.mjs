// Simple editor + PDF / Word / WhatsApp share + first-visit card.
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
const [url, out] = process.argv.slice(2);
const port = 9355, prof = path.join(out, 'cdp-export'); fs.rmSync(prof, { recursive: true, force: true });
const dl = path.join(out, 'export-dl'); fs.rmSync(dl, { recursive: true, force: true }); fs.mkdirSync(dl, { recursive: true });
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
const shot = async (name, full) => { const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !!full }); fs.writeFileSync(path.join(out, name), Buffer.from(r.result.data, 'base64')); };
const waitFile = async (re, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const f = fs.readdirSync(dl).find((x) => re.test(x) && !x.endsWith('.crdownload')); if (f) return f; await sleep(250); } return null; };
try {
  for (let i = 0; i < 200 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} await sleep(200); }
  if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); }
    if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url }); await sleep(3000);

  // 1. first visit
  ok('empty device shows the "bring in your data" card', !(await js(`document.getElementById('homeStart').hidden`)));
  await shot('ex-home-empty.png');
  await js(`document.querySelector('#tabs .tab[data-view="import"]').click()`); await sleep(800);
  await click(`document.getElementById('btnRunImport')`); await sleep(6000);
  await js(`document.querySelector('#tabs .tab[data-view="home"]').click()`); await sleep(500);
  ok('card goes away once data is in', await js(`document.getElementById('homeStart').hidden`));

  // 2. the simple editor
  await js(`window.open=(u)=>{window.__wa=u;return null}`);
  await click(`document.getElementById('btnNewQuote')`); await sleep(600);
  await click(`document.querySelector('#newDocChoices button[data-layout="C"]')`); await sleep(1200);
  const visible = await js(`[...document.querySelectorAll('.pane-form input,.pane-form select,.pane-form textarea')].filter(e=>e.checkVisibility()).length`);
  ok('far fewer boxes on screen at first', visible <= 15, visible + ' visible boxes (was ~50)');
  const steps = await js(`[...document.querySelectorAll('.ed-step h2')].map(h=>h.textContent.trim()).join(' / ')`);
  ok('three numbered steps', /1\s*Customer.*2\s*Items.*3\s*Tax/.test(steps), steps);
  await shot('ex-editor.png');

  // fill a quotation with a project title and a long-ish item list
  await type(`document.getElementById('c_name')`, 'AR'); await sleep(400);
  const sug = await js(`document.querySelectorAll('#acPanel:not([hidden]) .ac-opt').length`);
  ok('past clients suggested from 2 letters', sug > 0, sug + ' suggestions');
  await js(`(()=>{const o=document.querySelector('#acPanel .ac-opt');o.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true}));o.click()})()`); await sleep(400);
  await type(`document.getElementById('q_projectTitle')`, '6-TONE BOILER ERECTION');
  for (let i = 0; i < 28; i++) {
    if (i) { await click(`document.getElementById('btnAddLine')`); await sleep(60); }
    await type(`[...document.querySelectorAll('#linesBody [data-f="description"]')].at(-1)`, 'TEST ITEM NUMBER ' + (i + 1) + ' WITH A DESCRIPTION');
    await js(`document.getElementById('acPanel').hidden=true`);
    await type(`[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')].at(-1)`, String(1000 + i * 10));
  }
  await sleep(800);
  const align = await js(`getComputedStyle(document.querySelector('#sheet .d-cproject')).textAlign`);
  ok('project title prints on the left', align === 'left' || align === 'start', align);
  const pages = await js(`document.getElementById('pageCount').textContent`);

  // 3. Vector PDF (real selectable text + vector borders, not a full-page JPEG image)
  await click(`document.getElementById('btnPdf')`);
  const pdf = await waitFile(/\.pdf$/);
  ok('PDF downloaded', !!pdf, pdf || '');
  if (pdf) {
    const b = fs.readFileSync(path.join(dl, pdf));
    fs.writeFileSync(path.join(out, 'sample-quotation-vector.pdf'), b);
    const lat = b.toString('latin1');
    const n = (lat.match(/\/Type\s*\/Page[^s]/g) || []).length;
    ok('PDF has the same page count as the preview', String(n) === pages.replace(/\D/g, ''), n + ' PDF pages, preview says ' + pages + ', ' + (b.length / 1024 | 0) + ' KB');
    ok('file is named after the document', /^Quotation QTN-\d+-\d\d-\d\d /.test(pdf), pdf);
    const imgObjs = (lat.match(/\/Subtype\s*\/Image/g) || []).length;
    const bigJpg = (lat.match(/\/Width\s+(\d+)/g) || []).some((m) => parseInt(m.replace(/\D+/g, ''), 10) >= 800);
    let streamText = '';
    const stRe = /stream\r?\n([\s\S]*?)\r?\n?endstream/g; let sm;
    while ((sm = stRe.exec(lat))) {
      const hdrLen = sm[0].startsWith('stream\r\n') ? 8 : 7;
      const chunk = b.subarray(sm.index + hdrLen, sm.index + hdrLen + sm[1].length);
      try { streamText += zlib.inflateSync(chunk).toString('latin1') + '\n'; } catch { streamText += sm[1] + '\n'; }
    }
    ok('PDF is true editable vector text & tables (not a JPEG screenshot)',
      streamText.includes('ARMTEC ENGINEERINGS') && streamText.includes('TEST ITEM NUMBER 1') &&
      !/\b3\s+Tr\b/.test(streamText) && !bigJpg && imgObjs <= 4,
      'images=' + imgObjs + ' bigJpg=' + bigJpg + ' size=' + (b.length / 1024 | 0) + ' KB');
  }
  // 4. Word (.docx OOXML)
  const readZipEntries = (buf) => {
    const map = new Map();
    let p = 0;
    while (p + 30 <= buf.length && buf.readUInt32LE(p) === 0x04034B50) {
      const comp = buf.readUInt16LE(p + 8);
      const csize = buf.readUInt32LE(p + 18);
      const nlen = buf.readUInt16LE(p + 26);
      const xlen = buf.readUInt16LE(p + 28);
      const name = buf.subarray(p + 30, p + 30 + nlen).toString('utf8');
      const start = p + 30 + nlen + xlen;
      if (comp === 0) map.set(name, buf.subarray(start, start + csize));
      p = start + csize;
    }
    return map;
  };
  await click(`document.getElementById('btnWord')`);
  const doc = await waitFile(/\.docx$/);
  ok('Word (.docx) file downloaded', !!doc, doc || '');
  if (doc) {
    const b = fs.readFileSync(path.join(dl, doc));
    fs.writeFileSync(path.join(out, 'sample-quotation.docx'), b);
    const entries = readZipEntries(b);
    const docXml = entries.get('word/document.xml')?.toString('utf8') || '';
    const relXml = entries.get('word/_rels/document.xml.rels')?.toString('utf8') || '';
    const media = [...entries.keys()].filter((k) => /^word\/media\//.test(k));
    const gridSums = [...docXml.matchAll(/<w:tblGrid>(.*?)<\/w:tblGrid>/g)]
      .map((m) => [...m[1].matchAll(/w:w="(\d+)"/g)].reduce((s, x) => s + Number(x[1]), 0));
    ok('Word .docx carries valid OOXML, images, and A4-bounded tables',
      b.subarray(0, 2).toString('ascii') === 'PK' &&
      entries.has('[Content_Types].xml') && entries.has('_rels/.rels') && entries.has('word/styles.xml') &&
      media.length >= 1 && relXml.includes('media/image1.') &&
      docXml.includes('w:w="11906"') && docXml.includes('w:val="none"') &&
      docXml.includes('xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"') &&
      !docXml.includes('2006/pic"') &&
      gridSums.length >= 2 && gridSums.every((w) => w <= 10546),
      (b.length / 1024 | 0) + ' KB, ' + media.length + ' media, grids=' + JSON.stringify(gridSums));
  }
  // 4b. Grid GST Invoice .docx check (Billing/Shipping/Meta never clip or glue GSTIN)
  fs.readdirSync(dl).forEach((f) => fs.unlinkSync(path.join(dl, f)));
  await click(`document.getElementById('btnNewQuote')`); await sleep(500);
  await click(`document.querySelector('#newDocChoices button[data-layout="A"]')`); await sleep(900);
  await type(`document.getElementById('c_name')`, 'AR'); await sleep(350);
  await js(`(()=>{const o=document.querySelector('#acPanel .ac-opt');o.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true}));o.click()})()`); await sleep(400);
  await type(`document.getElementById('c_email')`, 'ssvengworks111@gmail.com');
  await type(`[...document.querySelectorAll('#linesBody [data-f="description"]')].at(-1)`, 'BOILER PIPEWORK SUPPLY');
  await type(`[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')].at(-1)`, '25000');
  await sleep(400);
  await click(`document.getElementById('btnWord')`);
  const invDoc = await waitFile(/\.docx$/);
  if (invDoc) {
    const ib = fs.readFileSync(path.join(dl, invDoc));
    fs.writeFileSync(path.join(out, 'sample-invoice.docx'), ib);
    const entries = readZipEntries(ib);
    const xml = entries.get('word/document.xml')?.toString('utf8') || '';
    const gridSums = [...xml.matchAll(/<w:tblGrid>(.*?)<\/w:tblGrid>/g)]
      .map((m) => [...m[1].matchAll(/w:w="(\d+)"/g)].reduce((s, x) => s + Number(x[1]), 0));
    const domTablesA = await js(`document.querySelectorAll('#sheet table.d-items:not(.d-hsn)').length`);
    ok('Grid Invoice puts items + NET TOTAL + GST in ONE unified table & fits inside 10546 dxa',
      domTablesA === 1 && gridSums.length === 5 && gridSums.every((w) => w <= 10546) &&
      xml.includes('Billing Address:') && xml.includes('Shipping Address:') &&
      !xml.includes('@gmail.comGSTIN:'),
      'domTables=' + domTablesA + ' grids=' + JSON.stringify(gridSums));
  } else ok('Grid Invoice .docx downloaded', false);
  // Check Delivery Challan (B) also keeps items + NET TOTAL + Grand Total in ONE table
  await click(`document.getElementById('btnNewQuote')`); await sleep(400);
  await click(`document.querySelector('#newDocChoices button[data-layout="B"]')`); await sleep(700);
  ok('Delivery Challan puts items + NET TOTAL + Grand Total in ONE unified table',
    (await js(`document.querySelectorAll('#sheet table.d-items:not(.d-hsn)').length`)) === 1);
  // 4c. Proforma (Layout C2) .docx check
  fs.readdirSync(dl).forEach((f) => fs.unlinkSync(path.join(dl, f)));
  await click(`document.getElementById('btnNewQuote')`); await sleep(500);
  await click(`document.querySelector('#newDocChoices button[data-layout="C2"]')`); await sleep(800);
  await type(`document.getElementById('c_name')`, 'AR'); await sleep(350);
  await js(`(()=>{const o=document.querySelector('#acPanel .ac-opt');o.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true}));o.click()})()`); await sleep(400);
  await type(`[...document.querySelectorAll('#linesBody [data-f="description"]')].at(-1)`, 'TURNKEY BOILER PLANT');
  await type(`[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')].at(-1)`, '100000');
  await sleep(300);
  await click(`document.getElementById('btnWord')`);
  const piDoc = await waitFile(/\.docx$/);
  if (piDoc) {
    const entries = readZipEntries(fs.readFileSync(path.join(dl, piDoc)));
    const xml = entries.get('word/document.xml')?.toString('utf8') || '';
    const gridSums = [...xml.matchAll(/<w:tblGrid>(.*?)<\/w:tblGrid>/g)]
      .map((m) => [...m[1].matchAll(/w:w="(\d+)"/g)].reduce((s, x) => s + Number(x[1]), 0));
    const domTablesC2 = await js(`document.querySelectorAll('#sheet table.d-items:not(.d-hsn)').length`);
    ok('Proforma C2 puts items + GROSS NET + notes in ONE unified A4 table',
      domTablesC2 === 1 && gridSums.length === 4 && gridSums.every((w) => w <= 10546) &&
      xml.includes('GROSS NET') && xml.includes('TOTAL AMOUNT'),
      'domTables=' + domTablesC2 + ' grids=' + JSON.stringify(gridSums));
  } else ok('Proforma C2 .docx downloaded', false);
  // Restore back onto saved Quotation for WhatsApp & share tests below
  await click(`document.querySelector('#tabs .tab[data-view="history"]')`); await sleep(500);
  await js(`(()=>{const r=[...document.querySelectorAll('#histBody tr.doc-row')].find(x=>/QTN|Quotation/i.test(x.textContent));(r?.querySelector('.doc-open')||document.querySelector('#histBody tr.doc-row .doc-open')).click();})()`); await sleep(900);
  // 5. WhatsApp (headless has no share sheet → PDF + WhatsApp chat)
  fs.readdirSync(dl).forEach((f) => fs.unlinkSync(path.join(dl, f)));
  await js(`navigator.canShare=()=>false`);
  await click(`document.getElementById('btnShareWa')`); await sleep(4000);
  const wa = await js(`window.__wa||''`);
  ok('WhatsApp opens with a message about the attached PDF', decodeURIComponent(wa).includes('Please find attached'), decodeURIComponent(wa).split('\n').slice(0, 3).join(' | '));
  ok('and the PDF is ready to attach', !!(await waitFile(/\.pdf$/, 8000)));
  // 6. phone share path: a share sheet that takes files
  await js(`navigator.canShare=()=>true; navigator.share=(d)=>{window.__shared=d.files[0].name+'|'+d.files[0].type+'|'+d.files[0].size; return Promise.resolve();}`);
  await click(`document.getElementById('btnShareWa')`); await sleep(3000);
  const sh = await js(`window.__shared||''`);
  ok('on a phone the PDF itself goes to the share sheet', sh.includes('.pdf|application/pdf|'), sh);
  await shot('ex-editor-filled.png');

  // 7. Upload external documents (.docx compressed + follow-up update) & auto-save new customer/products
  const makeDeflateZip = (files) => {
    const crcTbl = new Uint32Array(256);
    for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); crcTbl[i] = c >>> 0; }
    const crc32 = (u) => { let c = 0xffffffff; for (let i = 0; i < u.length; i++) c = crcTbl[(c ^ u[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const locals = [], cds = []; let off = 0;
    for (const [name, content] of files) {
      const raw = Buffer.from(content, 'utf8'), comp = zlib.deflateRawSync(raw), nb = Buffer.from(name, 'utf8'), crc = crc32(raw);
      const l = Buffer.alloc(30 + nb.length);
      l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0, 6); l.writeUInt16LE(8, 8);
      l.writeUInt32LE(crc, 14); l.writeUInt32LE(comp.length, 18); l.writeUInt32LE(raw.length, 22);
      l.writeUInt16LE(nb.length, 26); nb.copy(l, 30); locals.push(l, comp);
      const c = Buffer.alloc(46 + nb.length);
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10);
      c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(raw.length, 24);
      c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42); nb.copy(c, 46); cds.push(c);
      off += l.length + comp.length;
    }
    const cdBuf = Buffer.concat(cds), eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(off, 16);
    return Buffer.concat([...locals, cdBuf, eocd]);
  };
  const extDocx = path.join(out, 'external-quote.docx');
  const extXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    '<w:p><w:r><w:t>QUOTATION</w:t></w:r></w:p>' +
    '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>TO:</w:t></w:r></w:p><w:p><w:r><w:t>DECCAN SUGAR MILLS LTD</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>GST IN.No.: 29AABCS1234F1Z5</w:t></w:r></w:p><w:p><w:r><w:t>Plot 88, Whitefield</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>Pin Code : 560048</w:t></w:r></w:p><w:p><w:r><w:t>Cell : 9845012345</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>purchase@deccansugar.example</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>Date: 02/12/2026</w:t></w:r></w:p><w:p><w:r><w:t>QTN No: QTN/901/26-27</w:t></w:r></w:p><w:p><w:r><w:t>Valid until: 17/12/2026</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
    '<w:p><w:r><w:t>STEAM LINE UPGRADE</w:t></w:r></w:p>' +
    '<w:tbl>' +
    '<w:tr><w:tc><w:p><w:r><w:t>S.NO</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>DESCRIPTION OF WORK</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>HSN/SAC CODE</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>QUANTITY</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>UNIT RATE</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>TOTAL AMOUNT</w:t></w:r></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:t>01</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>SUPERHEATER COIL 2 INCH</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>7304</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>5 Nos</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>12,500</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>62,500</w:t></w:r></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:t>02</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>ECONOMISER TUBE ASSEMBLY</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>8402</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>2 Sets</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>45,000</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>90,000</w:t></w:r></w:p></w:tc></w:tr>' +
    '</w:tbl></w:body></w:document>';
  fs.writeFileSync(extDocx, makeDeflateZip([['word/document.xml', extXml]]));

  await click(`document.querySelector('#tabs .tab[data-view="history"]')`); await sleep(600);
  const upDoc = await send('DOM.getDocument', {});
  const upInput = await send('DOM.querySelector', { nodeId: upDoc.result.root.nodeId, selector: '#docUploadFile' });
  await send('DOM.setFileInputFiles', { nodeId: upInput.result.nodeId, files: [extDocx] }); await sleep(900);
  const upState = await js(`({open:!document.getElementById('docUploadDialog').hidden,num:document.getElementById('docUp_number').value,st:document.getElementById('docUp_custState').value,tax:document.getElementById('docUp_taxMode').value,auto:document.getElementById('docUpAutoInfo').textContent})`);
  ok('Upload modal opens on compressed .docx with auto-detected state, IGST & learn badges',
    upState.open && upState.num === 'QTN/901/26-27' && upState.st === 'Karnataka' && upState.tax === 'igst' &&
    /New customer.*DECCAN SUGAR MILLS LTD/.test(upState.auto) && /2 new products added/.test(upState.auto),
    JSON.stringify(upState));
  await click(`document.getElementById('docUpSave')`); await sleep(900);

  const afterUp = await js(`SSVStore.loadAll().then(d=>({custs:d.customers.filter(c=>c.name==='DECCAN SUGAR MILLS LTD'),items:d.items.filter(i=>/SUPERHEATER COIL 2 INCH|ECONOMISER TUBE ASSEMBLY/.test(i.description)),q:d.quotes.find(q=>q.number==='QTN/901/26-27')}))`);
  ok('Uploading .docx saves new document + new customer + 2 new products to DB',
    afterUp.q && afterUp.custs.length === 1 && afterUp.custs[0].gstin === '29AABCS1234F1Z5' &&
    afterUp.custs[0].phone === '9845012345' && afterUp.items.length === 2 &&
    afterUp.items.some((x) => x.unitPrice === 12500) && afterUp.items.some((x) => x.unitPrice === 45000),
    JSON.stringify({ q: afterUp.q?.number, cust: afterUp.custs[0]?.name, items: afterUp.items.map((x) => x.description + '@' + x.unitPrice) }));

  // Upload second external invoice (.docx) for SAME customer updating missing contact + adding new product + updating rate
  const extInv = path.join(out, 'external-invoice.docx');
  const invXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    '<w:p><w:r><w:t>INVOICE</w:t></w:r></w:p>' +
    '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Billing Address:</w:t></w:r></w:p><w:p><w:r><w:t>DECCAN SUGAR MILLS LTD</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>Contact : Ravi Kumar</w:t></w:r></w:p><w:p><w:r><w:t>GSTIN:29AABCS1234F1Z5</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>DATE: 03/12/2026</w:t></w:r></w:p><w:p><w:r><w:t>INVOICE NO SER/902/26-27</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
    '<w:tbl>' +
    '<w:tr><w:tc><w:p><w:r><w:t>Sl.No.</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Description of work</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>HSN/SAC</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Quantity</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Unit price</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Amount</w:t></w:r></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>SUPERHEATER COIL 2 INCH</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>7304</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>4 Nos</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>13,200</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>52,800</w:t></w:r></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>ASH HANDLING VALVE</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>8481</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1 Nos</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>8,500</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>8,500</w:t></w:r></w:p></w:tc></w:tr>' +
    '</w:tbl></w:body></w:document>';
  fs.writeFileSync(extInv, makeDeflateZip([['word/document.xml', invXml]]));
  const upDoc2 = await send('DOM.getDocument', {});
  const upInput2 = await send('DOM.querySelector', { nodeId: upDoc2.result.root.nodeId, selector: '#docUploadFile' });
  await send('DOM.setFileInputFiles', { nodeId: upInput2.result.nodeId, files: [extInv] }); await sleep(900);
  await click(`document.getElementById('docUpSave')`); await sleep(800);
  const afterInv = await js(`SSVStore.loadAll().then(d=>({custs:d.customers.filter(c=>c.name==='DECCAN SUGAR MILLS LTD'),valve:d.items.find(i=>i.description==='ASH HANDLING VALVE'),coil:d.items.find(i=>i.description==='SUPERHEATER COIL 2 INCH')}))`);
  ok('Second upload updates missing customer fields without duplicate and adds/updates product rates',
    afterInv.custs.length === 1 && afterInv.custs[0].contact === 'Ravi Kumar' &&
    afterInv.valve?.unitPrice === 8500 && afterInv.coil?.latestRate === 13200,
    JSON.stringify({ custCnt: afterInv.custs.length, contact: afterInv.custs[0]?.contact, coilLatest: afterInv.coil?.latestRate, valve: afterInv.valve?.unitPrice }));

  // Verify mobile 360px layout on Documents screen with + Upload document button
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 2, mobile: true }); await sleep(400);
  ok('360px mobile Documents screen with Upload button has no sideways overflow',
    await js(`document.documentElement.scrollWidth <= document.documentElement.clientWidth && document.getElementById('btnUploadDoc').getBoundingClientRect().width > 0`));
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  ok('no script errors', errors.length === 0, errors.slice(0, 3).join(' || '));
} catch (e) { fail++; console.log('FAIL (crash)', e.message, errors.slice(0, 3)); }
finally { console.log(`\n${pass} passed, ${fail} failed`); edge.kill(); }
