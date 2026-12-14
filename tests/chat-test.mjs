// The chat assistant in the app: typed commands offline, the AI (simulated) when signed in, nothing saved by itself.
//   node tests/chat-test.mjs <app url> <out dir>
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
const [url, out] = process.argv.slice(2);
const port = 9363, prof = path.join(out, 'cdp-chat'); fs.rmSync(prof, { recursive: true, force: true });
const SB = 'https://test.supabase.co', WK = 'https://ssvquotations.pages.dev';
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const P = new Map(); const errors = [];
const send = (m, p = {}) => new Promise((r) => { const i = ++id; P.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const js = async (e) => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(e.slice(0, 80) + ' -> ' + r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
let pass = 0, fail = 0; const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n, x); } else { fail++; console.log('FAIL', n, x); } };
const say = async (text, wait = 700) => {
  await js(`(()=>{const i=document.getElementById('assistInput');i.value=${JSON.stringify(text)};document.getElementById('assistForm').requestSubmit();})()`);
  await sleep(Math.min(wait, 250));
  for (let w = 0; w < 30 && await js(`!!document.querySelector('#assistLog .as-wait')`); w++) await sleep(200);
  await sleep(Math.max(150, wait - 250));
};
const lastReply = () => js(`[...document.querySelectorAll('#assistLog .as-assistant')].pop()?.textContent||''`);
const lines = () => js(`[...document.querySelectorAll('#linesBody tr')].map(tr=>[tr.querySelector('[data-f="qty"]')?.value, tr.querySelector('[data-f="description"]')?.value, tr.querySelector('[data-f="unitPrice"]')?.value].join('|')).filter(x=>!/^\\|?\\|/.test(x)&&x.split('|')[1])`);

let aiReply = null; const aiRequests = [];
const CORS = [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: 'authorization, content-type, apikey, prefer' },
  { name: 'Access-Control-Allow-Methods', value: 'GET, POST, OPTIONS' }, { name: 'Content-Type', value: 'application/json' }];
try {
  for (let i = 0; i < 200 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} await sleep(200); }
  if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); return; }
    if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
    if (m.method === 'Fetch.requestPaused') {
      const q = m.params.request;
      const done = (code, body) => send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: code, responseHeaders: CORS, body: Buffer.from(body == null ? '' : JSON.stringify(body)).toString('base64') });
      if (q.method === 'OPTIONS') return done(204, null);
      if (q.url.startsWith(WK + '/api/assist')) { aiRequests.push({ headers: q.headers, body: JSON.parse(q.postData) }); const [c, b] = aiReply; return done(c, b); }
      if (q.url.includes('/rest/v1/backups')) return done(q.method === 'GET' ? 200 : 201, q.method === 'GET' ? [] : null);
      return done(404, { message: 'nf' });
    }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: SB + '/*' }, { urlPattern: WK + '/*' }] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 950, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  for (let w = 0; w < 45 && !(await js(`typeof window.SSVStore !== 'undefined' && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(200);

  const base = await js(`SSVStore.loadAll()`);
  base.customers = [
    { id: 'c1', name: 'ARMTEC ENGINEERINGS', address: 'Hyderabad', pin: '500040', state: 'Telangana', phone: '9848012345', gstin: '36AABCU9603R1ZO', aliases: [], sources: [] },
    { id: 'c2', name: 'DELHI STEEL CO', address: 'New Delhi', pin: '110001', state: 'Delhi', phone: '9811012345', gstin: '07AAACR5055K1Z9', aliases: [], sources: [] }];
  base.items = [
    { id: 'p1', description: 'MS FLANGE 4 INCH', hsn: '7307', unit: 'Nos', unitPrice: 0, latestRate: 750, rateHistory: [], aliases: [], useCount: 5 },
    { id: 'p2', description: 'IBR BEND 1 1/2 INCH', hsn: '7307', unit: 'Nos', unitPrice: 0, latestRate: 1800, rateHistory: [], aliases: [], useCount: 3 },
    { id: 'p3', description: 'GASKET', hsn: '4016', unit: 'Nos', unitPrice: 200, rateHistory: [], aliases: [], useCount: 9 }];
  base.quotes = [];
  await js(`SSVStore.replaceAll(${JSON.stringify(base)})`);
  await js(`window.__oldPage=true`); await send('Page.reload');
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.SSVStore !== 'undefined' && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(200);

  /* the button is at the bottom of the sidebar and opens the panel */
  const pos = await js(`(()=>{const b=document.getElementById('assistOpen').getBoundingClientRect();const n=document.getElementById('tabs').getBoundingClientRect();return {b:b.bottom,n:n.bottom,vis:b.width>0}})()`);
  ok('Assistant button sits at the bottom of the sidebar', pos.vis && pos.n - pos.b < 40, JSON.stringify(pos));
  await js(`document.getElementById('assistOpen').click()`); await sleep(300);
  ok('the chat opens, with a greeting and the day\'s summary', !(await js(`document.getElementById('assistPanel').hidden`)) &&
    await js(`[...document.querySelectorAll('#assistLog .as-msg')].some((m) => /Tell me what to make/.test(m.textContent)) && /Today,/.test((document.querySelector('#assistLog .as-card') || {}).textContent || '')`));
  ok('signed out it says typed commands', /typed commands/.test(await js(`document.getElementById('assistMode').textContent`)));

  /* 1. typed command, offline reader, no AI */
  await say('Quotation for ARMTEC: 10 flange @750, 2 bend @1800');
  const l1 = await lines();
  ok('a typed command starts a quotation for the saved customer', (await js(`document.getElementById('c_name').value`)) === 'ARMTEC ENGINEERINGS' && (await js(`document.querySelector('#sheet .d-ctitle')?.textContent`)) === 'QUOTATION');
  ok('…with both items, matched to the price list, at the typed rates', l1.length === 2 && /10\|MS FLANGE 4 INCH\|750/.test(l1[0]) && /2\|IBR BEND 1 1\/2 INCH\|1800/.test(l1[1]), JSON.stringify(l1));
  ok('the reply says to check and Save', /Check it and press Save/.test(await lastReply()), await lastReply());
  await say('add 5 gasket');
  const l2 = await lines();
  ok('"add 5 gasket" adds a line at the last known rate', l2.length === 3 && /5\|GASKET\|200/.test(l2[2]), JSON.stringify(l2));
  ok('the AI was not used for plain commands', aiRequests.length === 0);

  /* 2. free chat, signed out → asks to sign in, nothing changes */
  await say('can you make something for the delhi people');
  ok('free chat while signed out asks to sign in', /Sign in/.test(await lastReply()));

  /* 3. signed in: the AI (simulated) fills an invoice; the app adds the rate and the tax */
  await js(`localStorage.setItem('ssv.cloud.config', JSON.stringify({url:'${SB}', anonKey:'anon-key-for-testing-1234567890'}));
            localStorage.setItem('ssv.cloud.session', JSON.stringify({access:'acc-1',refresh:'ref',expiresAt:Date.now()+3600000,email:'owner@ssv.test'}))`);
  aiReply = [200, { result: { reply: 'Invoice for Delhi Steel with 3 flanges.', action: 'new', docType: 'invoice', customerId: 'c2', customerName: '', replaceLines: true,
    lines: [{ productId: 'p1', description: 'MS FLANGE 4 INCH', qty: 3, unit: '', rate: 0 }], projectTitle: '', reference: 'PO 55', tax: '' } }];
  await say('delhi vaalla ki 3 flanges bill cheyyi', 1200);
  const req = aiRequests[0];
  ok('the AI is asked, signed in, from the PC app address', !!req && req.headers.Authorization === 'Bearer acc-1');
  ok('it is sent only the matching customers and products, not the whole data', !!req && /DELHI STEEL CO/.test(req.body.context) && !/ARMTEC/.test(req.body.context.split('CUSTOMERS')[1].split('PRODUCTS')[0]) && /MS FLANGE 4 INCH \| Nos \| 750/.test(req.body.context), req && req.body.context.split('\n').slice(0, 6).join(' / '));
  ok('the AI plan fills an invoice for that customer', (await js(`document.getElementById('c_name').value`)) === 'DELHI STEEL CO' && (await js(`document.querySelector('#sheet .d-title')?.textContent`)) === 'INVOICE');
  const l3 = await lines();
  ok('the rate the AI left out comes from the price list', l3.length === 1 && /3\|MS FLANGE 4 INCH\|750/.test(l3[0]), JSON.stringify(l3));
  ok('another state → IGST 18% by itself', (await js(`document.getElementById('t_tax1Label').value`)) === 'IGST');
  ok('reference filled', (await js(`document.getElementById('q_reference').value`)) === 'PO 55');
  ok('the AI reply is shown', /Invoice for Delhi Steel/.test(await lastReply()));

  /* 4. the AI asks back */
  aiReply = [200, { result: { reply: 'Which flange — 4 inch or 6 inch?', action: 'question' } }];
  await say('add a flange', 900);
  ok('a question from the AI is shown and changes nothing', /Which flange/.test(await lastReply()) && (await lines()).length === 1);

  /* 5. allowance used up → plain message; a typed command still works through the reader */
  aiReply = [429, { error: 'The free daily allowance is used up. It resets at 5:30 am India time — typed commands still work.' }];
  await say('something the reader cannot read', 900);
  ok('daily limit reached → told plainly', /allowance is used up/.test(await lastReply()));
  await say('add 2 gasket and 1 bend', 900);
  ok('…and commands still fill the editor', (await lines()).length === 3, JSON.stringify(await lines()));

  /* 6. nothing was ever saved by the assistant */
  const d = await js(`SSVStore.loadAll()`);
  ok('the assistant saved nothing — the person presses Save', d.quotes.length === 0);

  /* 7. a saved document is not changed */
  await js(`document.getElementById('btnSaveQuote').click()`); await sleep(900);
  await say('add 1 gasket');
  ok('a saved document is not changed by chat', /already saved/.test(await lastReply()));

  /* 7b. create with inline address/GSTIN/description + in-place draft conversion & edits */
  await say('Quotation for Zenith Boilers, Address: Plot 12 IDA Jeedimetla Hyderabad 500055, GSTIN 36AAACZ1234K1Z5: 5 Nos Superheater Coil 2 Inch @ 18000', 800);
  const zl = await lines();
  ok('creates quotation with inline address, pin, GSTIN & description',
    (await js(`document.getElementById('c_name').value`)) === 'ZENITH BOILERS' &&
    /Plot 12 IDA Jeedimetla/.test(await js(`document.getElementById('c_address').value`)) &&
    (await js(`document.getElementById('c_pin').value`)) === '500055' &&
    (await js(`document.getElementById('c_gstin').value`)) === '36AAACZ1234K1Z5' &&
    (await js(`document.getElementById('c_state').value`)) === 'Telangana' &&
    zl.some((x) => /5\|SUPERHEATER COIL 2 INCH\|18000/.test(x)), JSON.stringify(zl));
  await say('convert to invoice', 700);
  ok('converts open unsaved quotation to invoice without losing items or customer',
    (await js(`document.querySelector('#sheet .d-title')?.textContent`)) === 'INVOICE' &&
    (await js(`document.getElementById('c_name').value`)) === 'ZENITH BOILERS' &&
    (await lines()).some((x) => /SUPERHEATER COIL 2 INCH/.test(x)));
  await say('change address to Plot 99 Nacharam Hyderabad 500076', 700);
  await say('change rate of superheater coil to 19500', 700);
  ok('edits address & line rate on the open draft cleanly',
    /Plot 99 Nacharam/.test(await js(`document.getElementById('c_address').value`)) &&
    (await js(`document.getElementById('c_pin').value`)) === '500076' &&
    (await lines()).some((x) => /5\|SUPERHEATER COIL 2 INCH\|19500/.test(x)));

  /* 7c. attach an external .docx Word document -> convert directly & edit via AI */
  const makeStoreZip = (files) => {
    const locals = [], cds = []; let off = 0;
    for (const [name, content] of files) {
      const raw = Buffer.from(content, 'utf8'), nb = Buffer.from(name, 'utf8');
      const l = Buffer.alloc(30 + nb.length);
      l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0, 8);
      l.writeUInt32LE(raw.length, 18); l.writeUInt32LE(raw.length, 22); l.writeUInt16LE(nb.length, 26); nb.copy(l, 30);
      locals.push(l, raw);
      const c = Buffer.alloc(46 + nb.length);
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0, 10);
      c.writeUInt32LE(raw.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42); nb.copy(c, 46);
      cds.push(c); off += l.length + raw.length;
    }
    const cd = Buffer.concat(cds), eo = Buffer.alloc(22);
    eo.writeUInt32LE(0x06054b50, 0); eo.writeUInt16LE(files.length, 8); eo.writeUInt16LE(files.length, 10);
    eo.writeUInt32LE(cd.length, 12); eo.writeUInt32LE(off, 16);
    return Buffer.concat([...locals, cd, eo]);
  };
  const chatDocx = path.join(out, 'chat-attach.docx');
  const chatDocXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    '<w:p><w:r><w:t>QUOTATION</w:t></w:r></w:p>' +
    '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>TO:</w:t></w:r></w:p><w:p><w:r><w:t>VIKRAM SUGAR MILLS</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>GSTIN: 36AABCV1234F1Z2</w:t></w:r></w:p><w:p><w:r><w:t>Kamareddy, Telangana</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>Date: 04/12/2026</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
    '<w:tbl>' +
    '<w:tr><w:tc><w:p><w:r><w:t>S.NO</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>DESCRIPTION OF WORK</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>HSN/SAC</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>QUANTITY</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>UNIT RATE</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>AMOUNT</w:t></w:r></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>STEAM VALVE 3 INCH</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>8481</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>4 Nos</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>9,500</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>38,000</w:t></w:r></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>PRESSURE GAUGE 4 INCH</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>9026</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>2 Nos</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>2,200</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>4,400</w:t></w:r></w:p></w:tc></w:tr>' +
    '</w:tbl></w:body></w:document>';
  fs.writeFileSync(chatDocx, makeStoreZip([['word/document.xml', chatDocXml]]));

  const cd1 = await send('DOM.getDocument', {});
  const ci1 = await send('DOM.querySelector', { nodeId: cd1.result.root.nodeId, selector: '#assistFile' });
  await send('DOM.setFileInputFiles', { nodeId: ci1.result.nodeId, files: [chatDocx] }); await sleep(700);
  const pill1 = await js(`document.getElementById('assistAttachBar')?.textContent||''`);
  ok('attaching .docx to Assistant shows parsed file summary badge', !await js(`document.getElementById('assistAttachBar').hidden`) && /chat-attach\.docx.*2 items/i.test(pill1), pill1);
  await say('Convert this to Invoice for Bharat Boilers, Address: Plot 77 Patancheru 502319', 900);
  const convL = await lines();
  ok('converts attached .docx into Invoice for named company & address with parsed items/rates',
    (await js(`document.querySelector('#sheet .d-title')?.textContent`)) === 'INVOICE' &&
    (await js(`document.getElementById('c_name').value`)) === 'BHARAT BOILERS' &&
    /Plot 77 Patancheru/.test(await js(`document.getElementById('c_address').value`)) &&
    (await js(`document.getElementById('c_pin').value`)) === '502319' &&
    convL.some((x) => /4\|STEAM VALVE 3 INCH\|9500/.test(x)) && convL.some((x) => /2\|PRESSURE GAUGE 4 INCH\|2200/.test(x)),
    JSON.stringify(convL));

  // Attach again and route edit instruction through AI (/api/assist gets ATTACHED DOCUMENT context)
  const ci2 = await send('DOM.querySelector', { nodeId: (await send('DOM.getDocument', {})).result.root.nodeId, selector: '#assistFile' });
  await send('DOM.setFileInputFiles', { nodeId: ci2.result.nodeId, files: [chatDocx] }); await sleep(700);
  aiReply = [200, { result: {
    reply: 'Created Quotation for Vikram Sugar Mills with updated quantity and custom spec.',
    action: 'new', docType: 'quotation', customerId: '', customerName: 'VIKRAM SUGAR MILLS',
    customerAddress: 'Kamareddy Sugar Zone', customerGstin: '36AABCV1234F1Z2', replaceLines: true,
    lines: [{ description: 'STEAM VALVE 3 INCH IBR FLANGED', hsn: '8481', qty: 8, unit: 'Nos', rate: 9500 }]
  } }];
  await say('Create quotation for Vikram Sugar Mills from this file and change valve quantity to 8 with IBR flanged spec', 1100);
  const aiAttReq = aiRequests.at(-1);
  ok('AI request carries extracted ATTACHED DOCUMENT text & parsed items cleanly',
    !!aiAttReq && /ATTACHED DOCUMENT \(chat-attach\.docx/.test(aiAttReq.body.context) && /STEAM VALVE 3 INCH/.test(aiAttReq.body.context) && /8481/.test(aiAttReq.body.context));
  ok('AI-edited document fills new Quotation with custom spec, address, GSTIN & qty 8',
    (await js(`document.querySelector('#sheet .d-ctitle')?.textContent`)) === 'QUOTATION' &&
    (await js(`document.getElementById('c_name').value`)) === 'VIKRAM SUGAR MILLS' &&
    (await js(`document.getElementById('c_gstin').value`)) === '36AABCV1234F1Z2' &&
    (await lines()).some((x) => /8\|STEAM VALVE 3 INCH IBR FLANGED\|9500/.test(x)));

  const actCheck = await js(`(()=>{const a=[...document.querySelectorAll('#assistLog .as-actions')].at(-1);return a?{note:a.querySelector('.as-check-note')?.textContent||'',edit:!!a.querySelector('[data-as-act="edit"]'),prev:!!a.querySelector('[data-as-act="preview"]'),save:!!a.querySelector('[data-as-act="save"]')}:null})()`);
  ok('Assistant reply offers inline Edit, Preview, Save actions and file verification note',
    !!actCheck && actCheck.edit && actCheck.prev && actCheck.save && /verify/i.test(actCheck.note),
    JSON.stringify(actCheck));
  await js(`(()=>{const a=[...document.querySelectorAll('#assistLog .as-actions')].at(-1);a.querySelector('[data-as-act="edit"]').click()})()`); await sleep(300);
  ok('inline Edit button opens the editor form', !(await js(`document.getElementById('view-editor').hidden`)));
  const qBeforeSave = await js(`SSVStore.loadAll().then(d=>d.quotes.length)`);
  await js(`(()=>{const a=[...document.querySelectorAll('#assistLog .as-actions')].at(-1);a.querySelector('[data-as-act="save"]').click()})()`); await sleep(1000);
  const qAfterSave = await js(`(async()=>{const d=await SSVStore.loadAll();const b=[...document.querySelectorAll('#assistLog .as-actions')].at(-1).querySelector('[data-as-act="save"]');return {cnt:d.quotes.length,lbl:b.textContent,dis:b.disabled}})()`);
  ok('inline Save button persists drafted document and updates state to Saved',
    qAfterSave.cnt === qBeforeSave + 1 && qAfterSave.dis && /Saved/i.test(qAfterSave.lbl),
    JSON.stringify({ qBeforeSave, qAfterSave }));

  await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await js(`document.getElementById('assistInput').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(200);
  ok('Escape closes the chat', await js(`document.getElementById('assistPanel').hidden`));

  /* 7d. Supplier PI-style MAKE/QTY/UNIT/RATE/AMOUNT attachment + 1 rs rise + follow-up customer switch */
  await js(`document.getElementById('assistOpen').click()`); await sleep(200);
  await js(`SSVStore.loadAll().then(async d => {
    d.customers.push({ id:'c_sahasra', name:'SAHASRA RICE INDUSTRIES', gstin:'36AFPFS1361G1ZS', phone:'8247032775', email:'ssvengworks111@gmail.c', state:'Telangana', pin:'507160', address:'Bodulabanda', aliases:[], sources:[] });
    await SSVStore.write({ customers: d.customers });
  })`);
  await sleep(200);
  const piTxtPath = path.join(out, 'supplier-pi.txt');
  fs.writeFileSync(piTxtPath, [
    'PROFORMA INVOICE',
    'SRI BALAJI STEELS',
    'M/s. SSV ENGINEERING   PI-NO : 3361',
    'S.No.   PARTICULARS   MAKE   QrY   NIT   RATE   AMOUNT',
    '1   [SHEET 3 MM X 4F X 15 F - 36 NOS   SAIL   5040   KGS | 63.00   317520.00',
    '7   |SQ BOX 50 X 50 X 3 - 20 NOS   NEZONE/MPL   560   KGS | 6850   38360.00',
    '10  [FLAT 40 X 5 - 5 NOS   ROLLING   50   KGS = 5200   2600.00',
    'HAMALI CHARGES   10000.00',
    'FREIGHT CHARGES EXTRA   1841185.00',
    'GST 18% EXTRA   331413.30',
    'TOTAL   28680   KGS   21,72,598.00'
  ].join('\n'), 'utf8');
  const ci3 = await send('DOM.querySelector', { nodeId: (await send('DOM.getDocument', {})).result.root.nodeId, selector: '#assistFile' });
  await send('DOM.setFileInputFiles', { nodeId: ci3.result.nodeId, files: [piTxtPath] }); await sleep(700);
  await say('create quotation with 1 rs rise for every quantity in our style', 700);
  const piLines = await js(`[...document.querySelectorAll('#linesBody tr')].map(tr=>({d:tr.querySelector('[data-f="description"]')?.value,q:tr.querySelector('[data-f="qty"]')?.value,u:tr.querySelector('[data-f="unit"]')?.value,p:tr.querySelector('[data-f="unitPrice"]')?.value}))`);
  ok('parses supplier MAKE/QTY/UNIT/RATE/AMOUNT accurately, repairs 6850->68.5, adds +1 rs rise, skips GST/Hamali items & ignores bogus customer phrase',
    piLines.length === 3 &&
    piLines[0].q === '5040' && piLines[0].u === 'KGS' && piLines[0].p === '64' && !/^\[/.test(piLines[0].d) &&
    piLines[1].q === '560' && piLines[1].p === '69.5' &&
    piLines[2].q === '50' && piLines[2].p === '53' &&
    (await js(`document.getElementById('c_name').value`)) === '',
    JSON.stringify({ c: await js(`document.getElementById('c_name').value`), piLines }));
  await say('Quotation for SAHASRA RICE INDUSTRIES', 700);
  ok('follow-up Quotation for SAHASRA updates customer cleanly without duplicating items or leaking own phone/email',
    (await js(`document.getElementById('c_name').value`)) === 'SAHASRA RICE INDUSTRIES' &&
    (await js(`document.getElementById('c_phone').value`)) === '' &&
    (await js(`document.getElementById('c_email').value`)) === '' &&
    (await js(`document.querySelectorAll('#linesBody tr').length`)) === 3,
    JSON.stringify({ c: await js(`document.getElementById('c_name').value`), ph: await js(`document.getElementById('c_phone').value`), em: await js(`document.getElementById('c_email').value`), cnt: await js(`document.querySelectorAll('#linesBody tr').length`) }));

  // Even when AI responds to a customer change with redundant zero-rate lines and replaceLines:false, assistApply must NOT duplicate rows or zero rates
  await js(`document.querySelector('#tabs .tab[data-view="customers"]').click()`); await sleep(150);
  await js(`document.querySelector('#tabs .tab[data-view="editor"]').click()`); await sleep(150);
  aiReply = [200, { result: {
    reply: 'Updated customer to ARMTEC ENGINEERINGS.', action: 'update', docType: 'quotation',
    customerId: 'c1', replaceLines: false,
    lines: [{ description: 'SHEET 3 MM X 4F X 15 F - 36 NOS', qty: 5040, unit: 'KGS', rate: 0 }]
  } }];
  await say('please switch party only to armtec engineerings', 900);
  ok('AI update response never duplicates existing line items or overwrites rate with 0',
    (await js(`document.getElementById('c_name').value`)) === 'ARMTEC ENGINEERINGS' &&
    (await js(`document.querySelectorAll('#linesBody tr').length`)) === 3 &&
    (await js(`document.querySelector('#linesBody [data-f="unitPrice"]')?.value`)) === '64');
  await js(`document.getElementById('assistClose').click()`); await sleep(150);

  /* 7e. Photo attachment sends multimodal vision image to /api/assist, falls back cleanly on AI error, and powers Upload Modal AI Re-read */
  const photoPngData = await js(`(()=>{
    const c=document.createElement('canvas'); c.width=1100; c.height=1500;
    const x=c.getContext('2d'); x.fillStyle='#ffffff'; x.fillRect(0,0,1100,1500);
    x.fillStyle='#111111'; x.font='bold 34px Arial, sans-serif';
    ['QUOTATION','TO: GAMMA BOILER WORKS','DATE: 12/12/2026',
     'SL NO   DESCRIPTION   QTY   RATE   AMOUNT',
     '01   STEAM VALVE   10 Nos   2500   25000'
    ].forEach((ln,i)=>x.fillText(ln, 70, 120 + i*72));
    return c.toDataURL('image/png').split(',')[1];
  })()`);
  const photoPngPath = path.join(out, 'assist-photo.png');
  fs.writeFileSync(photoPngPath, Buffer.from(photoPngData, 'base64'));
  await js(`document.getElementById('assistOpen').click()`); await sleep(200);
  const ci4 = await send('DOM.querySelector', { nodeId: (await send('DOM.getDocument', {})).result.root.nodeId, selector: '#assistFile' });
  await send('DOM.setFileInputFiles', { nodeId: ci4.result.nodeId, files: [photoPngPath] });
  for (let w = 0; w < 60 && !(await js(`(document.getElementById('assistAttachBar')?.textContent||'').includes('1 item')`)); w++) await sleep(350);
  aiReply = [200, { provider: 'gemini', fallbackFrom: null, result: {
    reply: 'Read from photo via Gemini Vision.', action: 'new', docType: 'quotation',
    docNumber: 'QTN/888/26-27', docDate: '2026-12-10', customerName: 'GAMMA BOILER WORKS', replaceLines: true,
    lines: [{ description: 'VISION STEAM VALVE', hsn: '8481', qty: 10, unit: 'Nos', rate: 2500 }]
  } }];
  await say('convert this photo', 1000);
  const photoReq = aiRequests.at(-1);
  ok('photo attachment sends compressed JPEG image + structured extraction to /api/assist via Gemini Vision',
    !!photoReq && Array.isArray(photoReq.body.images) && photoReq.body.images.length === 1 &&
    photoReq.body.images[0].mimeType === 'image/jpeg' && photoReq.body.images[0].data.length > 1000 &&
    (await js(`document.getElementById('q_number').value`)) === 'QTN/888/26-27' &&
    (await js(`document.getElementById('c_name').value`)) === 'GAMMA BOILER WORKS' &&
    (await lines()).some((x) => /10\|VISION STEAM VALVE\|2500/.test(x)),
    JSON.stringify({ imgs: photoReq?.body?.images?.length, num: await js(`document.getElementById('q_number').value`), cust: await js(`document.getElementById('c_name').value`) }));

  // If /api/assist is temporarily unavailable on a photo, client cleanly falls back to local OCR parse
  const ci5 = await send('DOM.querySelector', { nodeId: (await send('DOM.getDocument', {})).result.root.nodeId, selector: '#assistFile' });
  await send('DOM.setFileInputFiles', { nodeId: ci5.result.nodeId, files: [photoPngPath] });
  for (let w = 0; w < 60 && !(await js(`(document.getElementById('assistAttachBar')?.textContent||'').includes('1 item')`)); w++) await sleep(350);
  aiReply = [502, { error: 'Temporary outage' }];
  await say('convert this photo', 1000);
  ok('photo conversion falls back to local OCR gracefully if AI endpoint fails',
    /GAMMA BOILER WORKS/i.test(await js(`document.getElementById('c_name').value`)) &&
    (await lines()).some((x) => /STEAM VALVE.*2500/i.test(x)),
    await js(`document.getElementById('c_name').value`));
  await js(`document.getElementById('assistClose').click()`); await sleep(150);

  // Upload dialog "Re-read photo with AI" button works cleanly when signed in
  await js(`document.querySelector('#tabs .tab[data-view="history"]').click()`); await sleep(200);
  const uci = await send('DOM.querySelector', { nodeId: (await send('DOM.getDocument', {})).result.root.nodeId, selector: '#docUploadFile' });
  await send('DOM.setFileInputFiles', { nodeId: uci.result.nodeId, files: [photoPngPath] });
  for (let w = 0; w < 60 && !(await js(`!document.getElementById('docUpBody').hidden`)); w++) await sleep(350);
  const aiBtnVis = await js(`!document.getElementById('docUpAiRead').hidden`);
  aiReply = [200, { provider: 'gemini', fallbackFrom: null, result: {
    reply: 'Extracted photo.', action: 'new', docType: 'quotation',
    docNumber: 'QTN/909/26-27', customerName: 'GAMMA AI REVIEWED',
    lines: [{ description: 'AI REVIEWED VALVE', hsn: '8481', qty: 12, unit: 'Nos', rate: 2750 }]
  } }];
  await js(`document.getElementById('docUpAiRead').click()`); await sleep(700);
  const aiRev = await js(`({ num: document.getElementById('docUp_number').value, cust: document.getElementById('docUp_custName').value, sub: document.getElementById('docUpSub').textContent, desc: document.querySelector('#docUpLinesBody [data-upf="description"]')?.value, rate: document.querySelector('#docUpLinesBody [data-upf="unitPrice"]')?.value })`);
  ok('Upload review modal "Re-read photo with AI" sends image and updates fields for review before saving',
    aiBtnVis && aiRev.num === 'QTN/909/26-27' && aiRev.cust === 'GAMMA AI REVIEWED' &&
    /Gemini Vision AI/i.test(aiRev.sub) && /AI REVIEWED VALVE/.test(aiRev.desc) && aiRev.rate === '2750',
    JSON.stringify({ aiBtnVis, aiRev }));
  await js(`document.getElementById('docUpClose').click()`); await sleep(150);

  /* 8. phone */
  await send('Emulation.setDeviceMetricsOverride', { width: 380, height: 800, deviceScaleFactor: 2, mobile: true }); await sleep(500);
  const ph = await js(`(()=>{const f=document.getElementById('assistFab').getBoundingClientRect();return {fab:f.width>0, side:document.getElementById('assistOpen').getBoundingClientRect().width, w:document.documentElement.scrollWidth}})()`);
  ok('on the phone a round button opens it, no sideways scroll', ph.fab && ph.side === 0 && ph.w <= 380, JSON.stringify(ph));
  await js(`document.getElementById('assistFab').click()`); await sleep(300);
  const pw = await js(`document.getElementById('assistPanel').getBoundingClientRect().width`);
  const paOk = await js(`(()=>{const p=document.getElementById('assistPanel'),b=document.getElementById('assistAttach');return p.scrollWidth<=p.clientWidth+1 && b.getBoundingClientRect().width>20})()`);
  ok('the chat and attach button fit the phone screen', pw > 300 && pw <= 380 && paOk, String(pw));

  ok('no script errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) { fail++; console.log('FAIL crashed', e.message); }
finally { console.log(`\n${pass} passed, ${fail} failed`); try { ws.close(); } catch {} edge.kill(); process.exit(fail ? 1 : 0); }
