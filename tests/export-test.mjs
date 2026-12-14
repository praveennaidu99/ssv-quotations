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
const js = async (e) => {
  const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(e.slice(0, 80) + ' -> ' + r.result.exceptionDetails.exception?.description); return r.result?.result?.value;
};
let pass = 0, fail = 0; const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n, x); } else { fail++; console.log('FAIL', n, x); } };
const type = (sel, v) => js(`(()=>{const i=${sel};i.focus();i.value=${JSON.stringify(v)};i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}));})()`);
const click = (sel) => js(`(()=>{const b=${sel};if(!b)throw new Error('no element: ${sel.replace(/'/g, '')}');b.click();})()`);
const shot = async (name, full) => { const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !!full }); fs.writeFileSync(path.join(out, name), Buffer.from(r.result.data, 'base64')); };
const waitFile = async (re, ms = 20000) => {
  for (let t = 0; t < ms; t += 200) {
    const f = fs.readdirSync(dl).find((x) => re.test(x) && !x.endsWith('.crdownload'));
    if (f) {
      try {
        const p = path.join(dl, f), s1 = fs.statSync(p).size;
        if (s1 > 0) { await sleep(150); if (fs.statSync(p).size === s1) return f; }
      } catch { }
    }
    await sleep(200);
  }
  return null;
};
try {
  for (let i = 0; i < 200 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { } await sleep(200); }
  if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data); if (m.id && P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); }
    if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
  });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  for (let w = 0; w < 45 && !(await js(`typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);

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
    const readPdfStreams = (buf) => {
      const txt = buf.toString('latin1'), out = [];
      const re = /(\d+)\s+0\s+obj\s*<<([\s\S]*?)>>\s*stream\r?\n/g; let m;
      while ((m = re.exec(txt))) {
        const lm = m[2].match(/\/Length\s+(\d+)/);
        if (!lm) continue;
        const st = m.index + m[0].length, len = parseInt(lm[1], 10);
        const chunk = buf.subarray(st, st + len);
        try { out.push(zlib.inflateSync(chunk).toString('latin1')); } catch { }
        re.lastIndex = st + len;
      }
      return out;
    };
    const streamText = readPdfStreams(b).join('\n');
    ok('PDF is true editable vector text & tables (not a JPEG screenshot)',
      streamText.includes('ARMTEC ENGINEERINGS') && streamText.includes('TEST ITEM NUMBER 1') &&
      !/\b3\s+Tr\b/.test(streamText) && !bigJpg && imgObjs <= 4,
      'images=' + imgObjs + ' bigJpg=' + bigJpg + ' size=' + (b.length / 1024 | 0) + ' KB');
    const headCount = (streamText.match(/description of work/gi) || []).length;
    ok('multi-page vector PDF repeats table header and prints Page X of Y footer',
      headCount >= n && streamText.includes('Page 1 of ' + n) && streamText.includes('Page 2 of ' + n),
      'headCount=' + headCount + ' pages=' + n);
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
    ok('Grid Invoice puts Billing/FROM + items + NET TOTAL + GST in ONE unified table & fits inside 10546 dxa',
      domTablesA === 1 && gridSums.length === 4 && gridSums.every((w) => w <= 10546) &&
      xml.includes('Billing Address:') && xml.includes('Shipping Address:') && xml.includes('FROM:') &&
      !xml.includes('@gmail.comGSTIN:'),
      'domTables=' + domTablesA + ' grids=' + JSON.stringify(gridSums));
    const mediaCnt = [...entries.keys()].filter((k) => /^word\/media\//.test(k)).length;
    ok('Grid Invoice Word .docx embeds Bank Payment details and Signature image cleanly',
      xml.includes('Payment details:') && xml.includes('AXIS BANK') && xml.includes('922020001498870') && xml.includes('UTIB0000427') &&
      mediaCnt >= 2 && xml.includes('w:keepNext'),
      'bank=' + xml.includes('AXIS BANK') + ' media=' + mediaCnt + ' keepNext=' + xml.includes('w:keepNext'));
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

  // 8. 12-Year QA Matrix: Company & Party address dedup/reload persistence, 2x2 HSN+Disc table/Word/PDF parity, header font & gap
  await click(`document.querySelector('#tabs .tab[data-view="settings"]')`); await sleep(500);
  const origCoAddr = await js(`document.getElementById('s_coAddress').value`);
  const origFromAddr = await js(`document.getElementById('s_fromAddress').value`);
  const origCoPhone = await js(`document.getElementById('s_coPhone').value`);
  await type(`document.getElementById('s_coAddress')`, '42-31.Gayathri Nagar\n42-31.Gayathri Nagar');
  await type(`document.getElementById('s_fromAddress')`, 'SSV ENGINEERING WORKS\nPLOT 15 MOULA ALI\nPLOT 15 MOULA ALI');
  await type(`document.getElementById('s_coPhone')`, 'Ph: 8247032775, 8247032775');
  // Switch view immediately & reload without artificial delay to test sync race
  await click(`document.querySelector('#tabs .tab[data-view="home"]')`); await sleep(120);
  await js(`window.__oldPage=true;location.reload()`); await sleep(250);
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.SSVStore !== 'undefined' && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  const savedCo = await js(`SSVStore.loadAll().then(d=>({a:d.settings.company.address,f:d.settings.company.fromAddress,p:d.settings.company.phone}))`);
  ok('Company address & phone deduplicate repeated lines/names and persist immediately across reload',
    savedCo.a === '42-31.Gayathri Nagar' && savedCo.f === 'PLOT 15 MOULA ALI' && savedCo.p === 'Ph: 8247032775',
    JSON.stringify(savedCo));
  // Restore original SSV header lines cleanly
  await click(`document.querySelector('#tabs .tab[data-view="settings"]')`); await sleep(400);
  await type(`document.getElementById('s_coAddress')`, origCoAddr);
  await type(`document.getElementById('s_fromAddress')`, origFromAddr);
  await type(`document.getElementById('s_coPhone')`, origCoPhone);
  await sleep(150);

  // Customer address cleanup + zero duplicate save
  await click(`document.getElementById('btnNewQuote')`); await sleep(400);
  await click(`document.querySelector('#newDocChoices button[data-layout="A"]')`); await sleep(700);
  await type(`document.getElementById('c_name')`, 'ALPHA BOILERS PVT LTD');
  await type(`document.getElementById('c_address')`, 'ALPHA BOILERS PVT LTD #44/2, IDA, Hyderabad-500055, Telangana, India. Cell: 9848011223\n#44/2, IDA, Hyderabad-500055\nPin : 500055\nCell : 98480 11223');
  await type(`document.getElementById('c_pin')`, '500055');
  await type(`document.getElementById('c_state')`, 'Telangana');
  await type(`document.getElementById('c_phone')`, '9848011223, 98480 11223');
  await type(`document.getElementById('c_gstin')`, '36ABCFA1234K1Z5');
  await type(`document.getElementById('c_email')`, 'alpha@example.com');
  await click(`document.getElementById('btnSaveCustomer')`); await sleep(350);
  await click(`document.getElementById('btnSaveCustomer')`); await sleep(350);
  const custCleanup = await js(`SSVStore.loadAll().then(d=>({matches:d.customers.filter(c=>c.name==='ALPHA BOILERS PVT LTD'),html:document.querySelector('#sheet .d-grid').innerText}))`);
  ok('Save customer cleans repeated name/cell/pin lines, prevents duplicates on re-save & never glues email+GSTIN',
    custCleanup.matches.length === 1 && custCleanup.matches[0].phone === '9848011223' &&
    custCleanup.matches[0].address === '#44/2, IDA, Hyderabad-500055' &&
    !/ALPHA BOILERS PVT LTD[\r\n]+ALPHA BOILERS/i.test(custCleanup.html) && !/example\.comGSTIN/i.test(custCleanup.html),
    JSON.stringify({ cnt: custCleanup.matches.length, phone: custCleanup.matches[0]?.phone, addr: custCleanup.matches[0]?.address }));

  // Check dynamic HSN column hiding (2x2 matrix across layouts A, C, C2) + header typography + gap
  await type(`[...document.querySelectorAll('#linesBody [data-f="description"]')].at(-1)`, 'STEAM VALVE 2 INCH');
  await type(`[...document.querySelectorAll('#linesBody [data-f="hsn"]')].at(-1)`, '   '); // whitespace counts as empty
  await type(`[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')].at(-1)`, '15000');
  await sleep(300);
  const noHsnNoDisc = await js(`(()=>{const s=document.getElementById('sheet'),hls=[...s.querySelectorAll('.d-hline')],hl=hls.at(-1).getBoundingClientRect(),t=s.querySelector('.d-title').getBoundingClientRect(),g=s.querySelector('.d-grid').getBoundingClientRect(),lr=s.querySelector('.d-head-logo img')?.getBoundingClientRect(),sc=s.getBoundingClientRect().width/s.offsetWidth||1;let logoOverlap=false;if(lr){for(const h of hls){const rg=document.createRange();rg.selectNodeContents(h);const tr=rg.getBoundingClientRect();if(lr.bottom>tr.top+1&&lr.right>tr.left+1)logoOverlap=true;}}return {ths:[...s.querySelectorAll('table.d-items thead th')].map(x=>x.textContent.trim()),cols:s.querySelectorAll('table.d-items colgroup col').length,hPt:parseFloat(getComputedStyle(s.querySelector('.d-hline')).fontSize)*0.75,logoOverlap,titleGap:Math.round(((g.top-t.bottom)/sc)*10)/10,hGap:Math.round(((t.top-hl.bottom)/sc)*10)/10,pages:document.getElementById('pageCount').textContent};})()`);
  ok('Grid invoice omits HSN when blank/whitespace, uses 10pt header, adds gap & fits 1 page',
    noHsnNoDisc.cols === 5 && !noHsnNoDisc.ths.some((t) => /HSN/i.test(t)) &&
    noHsnNoDisc.hPt >= 9.8 && !noHsnNoDisc.logoOverlap && noHsnNoDisc.titleGap >= 9 && noHsnNoDisc.hGap >= 7 && /1 page/i.test(noHsnNoDisc.pages),
    JSON.stringify(noHsnNoDisc));
  await shot('qa-invoice-clean.png');

  // Test No HSN + Discount ON in Grid Invoice (catches old cols.length===7 bug in Word export!)
  await type(`[...document.querySelectorAll('#linesBody [data-f="discountPct"]')].at(-1)`, '10');
  await sleep(250);
  fs.readdirSync(dl).forEach((f) => fs.unlinkSync(path.join(dl, f)));
  await click(`document.getElementById('btnWord')`);
  const noHsnDiscDoc = await waitFile(/\.docx$/);
  const noHsnDiscXml = noHsnDiscDoc ? readZipEntries(fs.readFileSync(path.join(dl, noHsnDiscDoc))).get('word/document.xml')?.toString('utf8') || '' : '';
  const noHsnDiscGrids = [...noHsnDiscXml.matchAll(/<w:tblGrid>(.*?)<\/w:tblGrid>/g)].map((m) => [...m[1].matchAll(/w:w="(\d+)"/g)].map((x) => Number(x[1])));
  const slRow = [...noHsnDiscXml.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)].map((m) => m[0]).find((r) => r.includes('Sl.No.'));
  const slCells = slRow ? [...slRow.matchAll(/<w:tcW\s+w:w="(\d+)"/g)].map((x) => Number(x[1])) : [];
  const mainGridSum = noHsnDiscGrids[1] ? noHsnDiscGrids[1].reduce((a, b) => a + b, 0) : 0;
  ok('Grid invoice with Disc ON & NO HSN exports valid unified 6-col Word item header without Disc/HSN column mixup',
    slCells.length === 6 && mainGridSum === 10546 && slCells.reduce((a, b) => a + b, 0) === 10546 && noHsnDiscXml.includes('Disc.') && !noHsnDiscXml.includes('HSN/SAC'),
    JSON.stringify({ slCells, mainGridSum, grids: noHsnDiscGrids.length }));

  // Test Letterhead Quotation (C) & Proforma (C2) without HSN -> then enable HSN live
  await click(`document.getElementById('btnNewQuote')`);
  for (let w = 0; w < 15 && await js(`document.getElementById('newDocDialog').hidden`); w++) await sleep(150);
  await click(`document.querySelector('#newDocChoices button[data-layout="C"]')`);
  for (let w = 0; w < 20 && !await js(`!!document.querySelector('#sheet .d-cletter')`); w++) await sleep(100);
  await type(`[...document.querySelectorAll('#linesBody [data-f="description"]')].at(-1)`, 'BOILER ANNUAL INSPECTION');
  await type(`[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')].at(-1)`, '22000');
  for (let w = 0; w < 20 && !await js(`!!document.querySelector('#sheet table.d-citems') && document.querySelector('#sheet')?.textContent.includes('BOILER ANNUAL INSPECTION')`); w++) await sleep(100);
  const qCNoHsn = await js(`(()=>{const s=document.getElementById('sheet'),sc=s.getBoundingClientRect().width/s.offsetWidth||1;return {cols:s.querySelectorAll('table.d-citems colgroup col').length,ths:[...s.querySelectorAll('table.d-citems thead th')].map(x=>x.textContent.trim()),gap:Math.round(((s.querySelector('table.d-citems').getBoundingClientRect().top-s.querySelector('.d-cletter').getBoundingClientRect().bottom)/sc)*10)/10};})()`);
  ok('Letterhead Quotation omits HSN column cleanly and keeps top gap before items table',
    qCNoHsn.cols === 5 && !qCNoHsn.ths.some((t) => /HSN/i.test(t)) && qCNoHsn.gap >= 12,
    JSON.stringify(qCNoHsn));
  // Adding an HSN code dynamically restores the column immediately
  await type(`[...document.querySelectorAll('#linesBody [data-f="hsn"]')].at(-1)`, '998719');
  for (let w = 0; w < 20 && (await js(`document.querySelectorAll('#sheet table.d-citems colgroup col').length`)) !== 6; w++) await sleep(100);
  ok('Typing an HSN code dynamically restores the HSN/SAC column',
    (await js(`document.querySelectorAll('#sheet table.d-citems colgroup col').length`)) === 6);

  // Also test Proforma (C2) without HSN -> 3 columns
  await click(`document.getElementById('btnNewQuote')`);
  for (let w = 0; w < 15 && await js(`document.getElementById('newDocDialog').hidden`); w++) await sleep(150);
  await click(`document.querySelector('#newDocChoices button[data-layout="C2"]')`); await sleep(600);
  await type(`[...document.querySelectorAll('#linesBody [data-f="description"]')].at(-1)`, 'TURNKEY STEAM PIPING');
  await type(`[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')].at(-1)`, '80000');
  await sleep(300);
  const c2NoHsn = await js(`({cols:document.querySelectorAll('#sheet table.d-c2items colgroup col').length,ths:[...document.querySelectorAll('#sheet table.d-c2items thead th')].map(x=>x.textContent.trim()),totCells:document.querySelector('#sheet tr.d-c2sum')?.children.length})`);
  ok('Proforma C2 omits HSN column when blank (3 columns and 3 summary cells)',
    c2NoHsn.cols === 3 && c2NoHsn.totCells === 3 && !c2NoHsn.ths.some((t) => /HSN/i.test(t)),
    JSON.stringify(c2NoHsn));
  // Export & re-upload the 5-column (no HSN) Quotation Word .docx to test parser round-trip
  await click(`document.getElementById('btnNewQuote')`);
  for (let w = 0; w < 15 && await js(`document.getElementById('newDocDialog').hidden`); w++) await sleep(150);
  await click(`document.querySelector('#newDocChoices button[data-layout="C"]')`); await sleep(600);
  await type(`document.getElementById('c_name')`, 'PARITY MILLS');
  await type(`[...document.querySelectorAll('#linesBody [data-f="description"]')].at(-1)`, 'BOILER NOZZLE');
  await type(`[...document.querySelectorAll('#linesBody [data-f="qty"]')].at(-1)`, '4');
  await type(`[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')].at(-1)`, '3500');
  await sleep(250);
  fs.readdirSync(dl).forEach((f) => fs.unlinkSync(path.join(dl, f)));
  await click(`document.getElementById('btnWord')`);
  const noHsnWord = await waitFile(/\.docx$/);
  await click(`document.querySelector('#tabs .tab[data-view="history"]')`); await sleep(500);
  if (noHsnWord) {
    const upDoc3 = await send('DOM.getDocument', {});
    const upIn3 = await send('DOM.querySelector', { nodeId: upDoc3.result.root.nodeId, selector: '#docUploadFile' });
    await send('DOM.setFileInputFiles', { nodeId: upIn3.result.nodeId, files: [path.join(dl, noHsnWord)] }); await sleep(900);
    const rt = await js(`([...document.querySelectorAll('#docUpLinesBody tr')].map(r=>({d:r.querySelector('[data-upf="description"]')?.value,q:r.querySelector('[data-upf="qty"]')?.value,p:r.querySelector('[data-upf="unitPrice"]')?.value})))`);
    ok('Re-uploading exported No-HSN Word .docx parses Qty & Unit Rate accurately',
      rt.some((x) => /BOILER NOZZLE/.test(x.d) && Number(x.q) === 4 && Number(x.p) === 3500),
      JSON.stringify(rt));
    await click(`document.getElementById('docUpMakeInv')`); await sleep(400);
    ok('Upload modal "Convert to GST Invoice" opens INVOICE editor with items ready to edit',
      !(await js(`document.getElementById('view-editor').hidden`)) &&
      (await js(`document.querySelector('#sheet .d-title')?.textContent`)) === 'INVOICE' &&
      (await js(`document.querySelector('#linesBody [data-f="description"]')?.value || ''`)).includes('BOILER NOZZLE'));
  } else ok('No-HSN Word .docx roundtrip', false);

  // Pre-print sanity banner: interstate buyer with manually overridden CGST+SGST + ₹0 rate
  await click(`document.getElementById('btnNewQuote')`); await sleep(400);
  await click(`document.querySelector('#newDocChoices button[data-layout="A"]')`); await sleep(500);
  await type(`document.getElementById('c_gstin')`, '27AABCU9603R1ZN');
  await type(`[...document.querySelectorAll('#linesBody [data-f="description"]')].at(-1)`, 'SANITY VALVE');
  await type(`[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')].at(-1)`, '0');
  await js(`(()=>{const t1=document.getElementById('t_tax1Label'),t2On=document.getElementById('t_tax2On'),t2=document.getElementById('t_tax2Label');t1.value='CGST';t1.dispatchEvent(new Event('input',{bubbles:true}));t1.dispatchEvent(new Event('change',{bubbles:true}));t2On.checked=true;t2On.dispatchEvent(new Event('change',{bubbles:true}));t2.value='SGST';t2.dispatchEvent(new Event('input',{bubbles:true}));t2.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await sleep(250);
  const san1 = await js(`({hid:document.getElementById('editorSanity').hidden,codes:[...document.querySelectorAll('#editorSanity [data-es]')].map(x=>x.dataset.es)})`);
  ok('Sanity banner warns on interstate CGST/SGST mismatch and ₹0 rate',
    !san1.hid && san1.codes.includes('tax_interstate') && san1.codes.includes('zero_rate'), JSON.stringify(san1));
  await type(`[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')].at(-1)`, '4500');
  await js(`(()=>{const t1=document.getElementById('t_tax1Label'),t2On=document.getElementById('t_tax2On');t1.value='IGST';t1.dispatchEvent(new Event('input',{bubbles:true}));t1.dispatchEvent(new Event('change',{bubbles:true}));t2On.checked=false;t2On.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await sleep(250);
  ok('Sanity banner clears once IGST and item rate are fixed',
    await js(`document.getElementById('editorSanity').hidden`));

  // Mobile sticky summary bar on 360px Editor without Assist FAB overlap
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 2, mobile: true }); await sleep(400);
  const meb = await js(`(()=>{const b=document.getElementById('mobileEditorBar').getBoundingClientRect(),f=document.getElementById('assistFab').getBoundingClientRect();return {w:b.width,h:b.height,right:b.right,fabLeft:f.left,net:document.getElementById('mebNet').textContent,grand:document.getElementById('mebGrand').textContent};})()`);
  ok('Mobile sticky summary bar renders cleanly at 360px without overlapping Assist FAB',
    meb.w > 180 && meb.h > 30 && meb.right <= meb.fabLeft + 1 && /4,500/.test(meb.net) && /5,310/.test(meb.grand), JSON.stringify(meb));
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(300);

  // One-click duplicate customer merger in Customers view
  await click(`document.querySelector('#tabs .tab[data-view="customers"]')`); await sleep(400);
  await click(`document.getElementById('btnAddCustomer')`); await sleep(200);
  await type(`document.getElementById('cd_name')`, 'DELTA DUP TEST');
  await type(`document.getElementById('cd_gstin')`, '36AABCU9603R1ZO');
  await type(`document.getElementById('cd_address')`, 'Plot 9, IDA');
  await click(`document.getElementById('cdSave')`); await sleep(500);
  await js(`(async()=>{await SSVStore.write({customers:[{id:'dup2',name:'DELTA DUP TEST',address:'',pin:'',state:'Telangana',phone:'9848011223',gstin:'36AABCU9603R1ZO',contact:'',email:'',aliases:[],notes:'',updatedAt:new Date().toISOString()}]});window.__oldPage=true;location.reload()})()`);
  await sleep(250);
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.SSVStore !== 'undefined' && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await click(`document.querySelector('#tabs .tab[data-view="customers"]')`); await sleep(400);
  const dupBtnTxt = await js(`document.querySelector('[data-merge-dups]')?.textContent||''`);
  if (dupBtnTxt) await click(`document.querySelector('[data-merge-dups]')`);
  await sleep(400);
  const afterMergeCnt = await js(`SSVStore.loadAll().then(d=>d.customers.filter(c=>c.name==='DELTA DUP TEST').length)`);
  ok('One-click Duplicate Customer Merger consolidates matching GSTIN records',
    /Merge \d+ duplicate/i.test(dupBtnTxt) && afterMergeCnt === 1,
    JSON.stringify({ dupBtnTxt, afterMergeCnt }));

  // Target Total reverse calculation + Uploaded Quotation -> GST Invoice button + No Orphan Signature page
  await click(`document.getElementById('btnNewQuote')`); await sleep(350);
  await click(`document.querySelector('#newDocChoices button[data-layout="A"]')`); await sleep(500);
  await type(`document.getElementById('c_name')`, 'TARGET TEST CO');
  await type(`[...document.querySelectorAll('#linesBody [data-f="description"]')].at(-1)`, 'STEAM HEADER');
  await type(`[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')].at(-1)`, '50000');
  await click(`document.getElementById('btnTargetTotOpen')`); await sleep(150);
  await type(`document.getElementById('tt_amount')`, '100000');
  await click(`document.getElementById('btnTargetTotApply')`); await sleep(300);
  ok('Target Total reverse calculator scales rate cleanly to match ₹1,00,000 Grand Total',
    (await js(`document.getElementById('totalsPreview').textContent`)).includes('₹1,00,000'),
    await js(`document.getElementById('totalsPreview').textContent`));

  // Orphan signature prevention: create borderline 21-item document where signature alone would spill past 283mm
  for (let k = 0; k < 21; k++) {
    await click(`document.getElementById('btnAddLine')`); await sleep(40);
    await type(`[...document.querySelectorAll('#linesBody [data-f="description"]')].at(-1)`, 'BORDERLINE ITEM ' + (k + 1));
    await js(`document.getElementById('acPanel').hidden=true`);
    await type(`[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')].at(-1)`, '1000');
  }
  await sleep(400);
  fs.readdirSync(dl).forEach((f) => fs.unlinkSync(path.join(dl, f)));
  await click(`document.getElementById('btnPdf')`);
  const orphanPdf = await waitFile(/\.pdf$/);
  let lastPageHasContentBeforeSign = true;
  if (orphanPdf) {
    const ob = fs.readFileSync(path.join(dl, orphanPdf));
    const olat = ob.toString('latin1'), textPages = [];
    const obRe = /(\d+)\s+0\s+obj\s*<<([\s\S]*?)>>\s*stream\r?\n/g; let om;
    while ((om = obRe.exec(olat))) {
      const lm = om[2].match(/\/Length\s+(\d+)/);
      if (!lm) continue;
      const st = om.index + om[0].length, len = parseInt(lm[1], 10);
      try {
        const s = zlib.inflateSync(ob.subarray(st, st + len)).toString('latin1');
        if (/\)\s*Tj/.test(s)) textPages.push(s);
      } catch { }
      obRe.lastIndex = st + len;
    }
    if (textPages.length >= 2) {
      const lastTxt = textPages[textPages.length - 1];
      lastPageHasContentBeforeSign = /(?:BORDERLINE ITEM|Grand Total|Payment details|Total incl\. Taxes|NET)/i.test(lastTxt);
    }
  }
  ok('Multi-page PDF pulls closing table rows before Signature so last page never shows orphan signature alone',
    !!orphanPdf && lastPageHasContentBeforeSign);

  // Customer card action button containment check at 1440px desktop & 360px mobile
  await click(`document.querySelector('#tabs .tab[data-view="customers"]')`); await sleep(400);
  const custCardDesktopOverflow = await js(`(()=>{
    const cards=[...document.querySelectorAll('#custGrid .cust-card')];
    return cards.filter(c=>{
      const cr=c.getBoundingClientRect();
      return [...c.querySelectorAll('.cust-actions button')].some(b=>{
        const br=b.getBoundingClientRect();
        return br.right > cr.right + 1 || br.left < cr.left - 1 || br.bottom > cr.bottom + 1;
      });
    }).length;
  })()`);
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 2, mobile: true });
  await sleep(250);
  const custCardMobileOverflow = await js(`(()=>{
    const cards=[...document.querySelectorAll('#custGrid .cust-card')];
    return cards.filter(c=>{
      const cr=c.getBoundingClientRect();
      return [...c.querySelectorAll('.cust-actions button')].some(b=>{
        const br=b.getBoundingClientRect();
        return br.right > cr.right + 1 || br.left < cr.left - 1 || br.bottom > cr.bottom + 1;
      });
    }).length;
  })()`);
  await send('Emulation.clearDeviceMetricsOverride');
  await sleep(200);
  await js(`document.getElementById('toast').hidden=true`);
  await shot('customers-cards-check.png');
  ok('Customer card action buttons stay strictly inside every card on both 1440px desktop and 360px mobile',
    custCardDesktopOverflow === 0 && custCardMobileOverflow === 0,
    JSON.stringify({ custCardDesktopOverflow, custCardMobileOverflow }));

  // OCR swapped Rate/Qty safeguard check (Sunrise quotation pattern where narrow Qty numeral dropped) via real Upload pipeline
  const ocrSampleFile = path.join(out, 'sunrise-ocr-sample.txt');
  fs.writeFileSync(ocrSampleFile,
    'QUOTATION\nTO:\nSUNRISE RICE INDUSTRIES\nGSTIN: 36AFAFS3776C1Z0\n' +
    'S.NO   DESCRIPTION OF WORK   HSN/SAC CODE   QUANTITY   UNIT RATE   TOTAL AMOUNT\n' +
    '01   |MS PIPES -   73063090   400   2,400\n' +
    '02   MS FITTINGS -   73079390   188   1,128\n' +
    '08   S.S BENDS   73072300   4,800   9,600\n');
  await click(`document.querySelector('#tabs .tab[data-view="history"]')`); await sleep(350);
  const ocrDocNode = await send('DOM.getDocument', {});
  const ocrInNode = await send('DOM.querySelector', { nodeId: ocrDocNode.result.root.nodeId, selector: '#docUploadFile' });
  await send('DOM.setFileInputFiles', { nodeId: ocrInNode.result.nodeId, files: [ocrSampleFile] });
  await sleep(600);
  const ocrFix = await js(`[...document.querySelectorAll('#docUpLinesBody tr')].map(r=>({d:r.querySelector('[data-upf="description"]')?.value,q:r.querySelector('[data-upf="qty"]')?.value,p:r.querySelector('[data-upf="unitPrice"]')?.value}))`);
  await click(`document.getElementById('docUpClose')`); await sleep(200);
  ok('OCR table parser recovers Rate & Qty without flipping 400 -> Qty when narrow Qty column drops',
    ocrFix.length === 3 && Number(ocrFix[0].q) === 6 && Number(ocrFix[0].p) === 400 &&
    Number(ocrFix[1].q) === 6 && Number(ocrFix[1].p) === 188 &&
    Number(ocrFix[2].q) === 2 && Number(ocrFix[2].p) === 4800,
    JSON.stringify(ocrFix));

  // Series 041-050 patch upload test against seeded dirty DB (wrong 041-050 drafts + BASEDON THIS ITEMS + kept SER/040)
  const patchFile = path.resolve(process.cwd(), 'backups/SSV-sync-041-050-clean.json');
  if (fs.existsSync(patchFile)) {
    await js(`(async()=>{
      await SSVStore.write({
        customers:[
          {id:'junk1',name:'BASEDON THIS ITEMS',address:'',pin:'500040',state:'Name',phone:'',gstin:'36AABFG9295L1ZS',contact:'',email:'',aliases:[],notes:''},
          {id:'armbad1',name:'ARMTEC ENGINEERING',address:'',pin:'500040',state:'Telangana',phone:'8247032775',gstin:'36BJGPG0949E1ZE',contact:'',email:'',aliases:[],notes:''}
        ],
        quotes:[
          {id:'keep040',layout:'A',docType:'INVOICE',number:'SER/040/26-27',date:'2026-11-17',status:'issued',committed:true,customer:{name:'MAHADEV AGRO RICE INDUSTRIES',gstin:'36ACEFM3492J1ZW'},lines:[{description:'KEPT',qty:1,unitPrice:55800}],tax1:{on:true,label:'CGST',rate:9},tax2:{on:true,label:'SGST',rate:9}},
          {id:'bad041',layout:'A',docType:'INVOICE',number:'SER/041/26-27',date:'2026-12-01',status:'draft',committed:false,customer:{name:'ARMTEC ENGINEERINGS',gstin:''},lines:[{description:'WRONG',qty:1,unitPrice:1333}],tax1:{on:true,label:'CGST',rate:9},tax2:{on:true,label:'SGST',rate:9}},
          {id:'bad047',layout:'A',docType:'INVOICE',number:'SER/047/26-27',date:'2026-12-04',status:'issued',committed:true,customer:{name:'INVOICE NO 47',gstin:''},lines:[{description:'WRONG47',qty:1,unitPrice:88660}],tax1:{on:true,label:'CGST',rate:9},tax2:{on:true,label:'SGST',rate:9}}
        ]
      });
      window.__oldPage = true;
      location.reload();
    })()`);
    await sleep(350);
    for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
    await click(`document.querySelector('#tabs .tab[data-view="history"]')`); await sleep(350);
    await js(`window.confirm=()=>true`);
    const pDoc = await send('DOM.getDocument', {});
    const pIn = await send('DOM.querySelector', { nodeId: pDoc.result.root.nodeId, selector: '#docUploadFile' });
    await send('DOM.setFileInputFiles', { nodeId: pIn.result.nodeId, files: [patchFile] });
    await sleep(800);
    const patchCheck = await js(`SSVStore.loadAll().then(d=>({
      hasKeep40: d.quotes.some(q=>q.number==='SER/040/26-27'),
      hasBad41: d.quotes.some(q=>q.id==='bad041'),
      hasBad47: d.quotes.some(q=>q.id==='bad047'),
      inv41_50: d.quotes.filter(q=>/^SER\\/0(4[1-9]|50)\\/26-27$/.test(q.number)).map(q=>({n:q.number,c:q.customer?.name,g:q.frozenTotals?.grand})).sort((a,b)=>a.n.localeCompare(b.n)),
      hasJunkCust: d.customers.some(c=>c.name==='BASEDON THIS ITEMS' || c.gstin==='36BJGPG0949E1ZE' || c.phone==='8247032775'),
      ledgers: (d.archiveMeta?.partyLedgers||[]).map(l=>l.party)
    }))`);
    ok('Series patch upload cleanly replaces wrong 041-050, removes junk/leaked customers & preserves existing SER/040',
      patchCheck.hasKeep40 && !patchCheck.hasBad41 && !patchCheck.hasBad47 &&
      patchCheck.inv41_50.length === 10 &&
      patchCheck.inv41_50[0].g === 517389 && patchCheck.inv41_50[6].g === 104312 && patchCheck.inv41_50[9].g === 16520 &&
      !patchCheck.hasJunkCust &&
      patchCheck.ledgers.some((p) => /ARUNACHALA SHIVA/i.test(p)) &&
      patchCheck.ledgers.some((p) => /J A R/i.test(p)),
      JSON.stringify(patchCheck));
  }

  // Full recovery upload test (SSV-recover-missing-and-041-050.json): restores deleted docs/bills/items/signature, clears tombstones, keeps custom web docs
  const recoverFile = path.resolve(process.cwd(), 'backups/SSV-recover-missing-and-041-050.json');
  if (fs.existsSync(recoverFile)) {
    const recMeta = JSON.parse(fs.readFileSync(recoverFile, 'utf8'));
    const sampleDoc = (recMeta.restoreMissing?.quotes || []).find((q) => q && q.number === 'SER/001/26-27') || recMeta.restoreMissing?.quotes?.[0] || {};
    const sampleBill = (recMeta.restoreMissing?.bills || [])[0] || {};
    await js(`(async()=>{
      const cur = await SSVStore.loadAll();
      cur.customers = [
        {id:'junk1',name:'BASEDON THIS ITEMS',address:'',pin:'500040',state:'Name',phone:'',gstin:'36AABFG9295L1ZS',contact:'',email:'',aliases:[],notes:''},
        {id:'armbad1',name:'ARMTEC ENGINEERING',address:'',pin:'500040',state:'Telangana',phone:'8247032775',gstin:'36BJGPG0949E1ZE',contact:'',email:'',aliases:[],notes:''}
      ];
      cur.quotes = [
        {id:'customPi1',layout:'C2',docType:'PROFORMA INVOICE',number:'PI/001/26-27',date:'2026-12-01',status:'sent',committed:true,customer:{name:'ARMTEC ENGINEERINGS',gstin:'36BCMPP1302F1ZV'},lines:[{description:'CUSTOM WEB DOC',qty:1,unitPrice:1333}],tax1:{on:true,label:'CGST',rate:9},tax2:{on:true,label:'SGST',rate:9}},
        {id:'bad047',layout:'A',docType:'INVOICE',number:'SER/047/26-27',date:'2026-12-04',status:'issued',committed:true,customer:{name:'INVOICE NO 47',gstin:''},lines:[{description:'WRONG47',qty:1,unitPrice:88660}],tax1:{on:true,label:'CGST',rate:9},tax2:{on:true,label:'SGST',rate:9}}
      ];
      cur.bills = [];
      cur.items = [];
      cur.deletions = [
        {store:'documents', id:${JSON.stringify(sampleDoc.id || '')}, at:'2026-12-13T00:00:00Z'},
        {store:'bills', id:${JSON.stringify(sampleBill.id || '')}, at:'2026-12-13T00:00:00Z'}
      ];
      cur.settings = Object.assign({}, cur.settings, { signatureDataUrl: '', signatureRemoved: true });
      await SSVStore.replaceAll(cur);
      window.__oldPage = true;
      location.reload();
    })()`);
    await sleep(350);
    for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
    await click(`document.querySelector('#tabs .tab[data-view="history"]')`); await sleep(350);
    await js(`window.confirm=()=>true`);
    const rDoc = await send('DOM.getDocument', {});
    const rIn = await send('DOM.querySelector', { nodeId: rDoc.result.root.nodeId, selector: '#docUploadFile' });
    await send('DOM.setFileInputFiles', { nodeId: rIn.result.nodeId, files: [recoverFile] });
    for (let w = 0; w < 45; w++) {
      await sleep(250);
      const ready = await js(`SSVStore.loadAll().then(d=>(d.bills||[]).length>=560&&(d.quotes||[]).length>=260)`);
      if (ready) break;
    }
    const recCheck = await js(`SSVStore.loadAll().then(d=>({
      quoteCount: (d.quotes||[]).length,
      billCount: (d.bills||[]).length,
      itemCount: (d.items||[]).length,
      hasCustomPi: (d.quotes||[]).some(q=>q.id==='customPi1'&&q.number==='PI/001/26-27'),
      hasBad47: (d.quotes||[]).some(q=>q.id==='bad047'),
      hasSer001: (d.quotes||[]).some(q=>q.number==='SER/001/26-27'),
      hasSig: !!(d.settings&&d.settings.signatureDataUrl),
      clearedDocTombstone: !(d.deletions||[]).some(x=>x.id===${JSON.stringify(sampleDoc.id || '')}),
      clearedBillTombstone: !(d.deletions||[]).some(x=>x.id===${JSON.stringify(sampleBill.id || '')}),
      hasJunkCust: (d.customers||[]).some(c=>c.name==='BASEDON THIS ITEMS'||c.gstin==='36BJGPG0949E1ZE'),
      inv41_50: (d.quotes||[]).filter(q=>/^SER\\/0(4[1-9]|50)\\/26-27$/.test(q.number)).map(q=>({n:q.number,g:q.frozenTotals?.grand})).sort((a,b)=>a.n.localeCompare(b.n))
    }))`);
    ok('Recovery bundle upload restores deleted docs, bills, items & signature, clears tombstones, fixes 041-050 & keeps custom docs',
      recCheck.quoteCount >= 260 && recCheck.billCount >= 560 && recCheck.itemCount >= 500 &&
      recCheck.hasCustomPi && !recCheck.hasBad47 && recCheck.hasSer001 && recCheck.hasSig &&
      recCheck.clearedDocTombstone && recCheck.clearedBillTombstone && !recCheck.hasJunkCust &&
      recCheck.inv41_50.length === 10 &&
      recCheck.inv41_50[0].g === 517389 && recCheck.inv41_50[6].g === 104312 && recCheck.inv41_50[9].g === 16520,
      JSON.stringify(recCheck));
  }

  ok('no script errors', errors.length === 0, errors.slice(0, 3).join(' || '));
} catch (e) { fail++; console.log('FAIL (crash)', e.message, errors.slice(0, 3)); }
finally { console.log(`\n${pass} passed, ${fail} failed`); edge.kill(); }
