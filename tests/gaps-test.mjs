// The QA gaps found on 2026-11-21 and fixed the same day — one check (or more) per gap.
//   node tests/gaps-test.mjs <app url> <out dir>
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
const [url, out] = process.argv.slice(2);
const port = 9361, prof = path.join(out, 'cdp-gaps'); fs.rmSync(prof, { recursive: true, force: true });
const SB = 'https://test.supabase.co';
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const P = new Map(); const errors = []; let promptAnswer = ''; const dialogs = [];
const send = (m, p = {}) => new Promise((r) => { const i = ++id; P.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const js = async (e) => {
  const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(e.slice(0, 80) + ' -> ' + r.result.exceptionDetails.exception?.description); return r.result?.result?.value;
};
let pass = 0, fail = 0; const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n, x); } else { fail++; console.log('FAIL', n, x); } };
const type = (sel, v) => js(`(()=>{const i=${sel};i.focus();i.value=${JSON.stringify(v)};i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}));i.dispatchEvent(new Event('blur'));})()`);
const click = (sel) => js(`(()=>{const b=${sel};if(!b)throw new Error('no element: '+${JSON.stringify(sel)});b.click();})()`);
const tab = (v) => click(`document.querySelector('#tabs .tab[data-view="${v}"]')`);
const data = () => js(`SSVStore.loadAll()`);
const toast = () => js(`(document.querySelector('.toast')||{}).textContent||''`);
const iso = (d) => { const t = new Date(); t.setDate(t.getDate() + d); return t.toISOString().slice(0, 10); };

/* the simulated shared counter + website auth */
let counter = 40; const rpcCalls = []; const authCalls = [];
function handle(method, u, body) {
  const p = new URL(u); const j = body ? JSON.parse(body) : null;
  if (p.pathname.startsWith('/auth/v1/')) authCalls.push({ method, path: p.pathname, redirect: p.searchParams.get('redirect_to'), body: j });
  if (p.pathname === '/auth/v1/token') return [200, { access_token: 'acc', refresh_token: 'ref', expires_in: 3600, user: { email: (j && j.email) || 'owner@ssv.test' } }];
  if (p.pathname === '/auth/v1/signup') {
    if (j && j.email === 'stranger@other.test') return [500, { msg: 'Database error saving new user' }];
    return [200, { id: 'u1', email: (j && j.email) || 'owner@ssv.test' }];
  }
  if (p.pathname === '/auth/v1/otp' || p.pathname === '/auth/v1/recover') return [200, {}];
  if (p.pathname === '/auth/v1/verify') return [200, { access_token: 'acc', refresh_token: 'ref', expires_in: 3600, user: { email: (j && j.email) || 'owner@ssv.test' } }];
  if (p.pathname === '/auth/v1/user' && method === 'PUT') return [200, { id: 'u1', email: 'owner@ssv.test' }];
  if (p.pathname === '/auth/v1/logout') return [204, null];
  if (p.pathname === '/rest/v1/rpc/is_allowed') return [200, true];
  if (p.pathname === '/rest/v1/rpc/take_number') { rpcCalls.push(j); counter = Math.max(counter, j.p_floor || 0) + 1; return [200, counter]; }
  if (p.pathname === '/rest/v1/backups') return method === 'GET' ? [200, []] : [201, null];
  return [404, { message: 'not found' }];
}
const CORS = [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: 'apikey, authorization, content-type, prefer' },
{ name: 'Access-Control-Allow-Methods', value: 'GET, POST, PUT, OPTIONS' }, { name: 'Content-Type', value: 'application/json' }];

const line = (desc, price) => ({ id: 'l' + Math.random().toString(36).slice(2, 8), hsn: '7308', description: desc, qty: 1, unit: 'Nos', unitPrice: price, discountPct: 0, taxable: true, rateExpr: '', sectionHeading: false, amountOverride: null });
const doc = (o) => Object.assign({
  docType: 'INVOICE', layout: 'A', committed: true, status: 'issued', customer: { name: 'LOCAL CO', address: 'Hyderabad', pin: '500040', state: 'Telangana', phone: '9848012345', gstin: '36AABCU9603R1ZO', contact: '', email: '' },
  shipping: {}, shipSame: true, tax1: { on: true, label: 'CGST', rate: 9 }, tax2: { on: true, label: 'SGST', rate: 9 }, roundGrandTotal: true, discountMode: 'none', discountValue: 0,
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deviceId: 'x'
}, o);

try {
  for (let i = 0; i < 200 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { } await sleep(200); }
  if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data); if (m.id && P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); return; }
    if (m.method === 'Page.javascriptDialogOpening') { dialogs.push(m.params.type + ': ' + m.params.message); send('Page.handleJavaScriptDialog', { accept: true, promptText: promptAnswer }); }
    if (m.method === 'Fetch.requestPaused') {
      const q = m.params.request;
      if (q.method === 'OPTIONS') { send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 204, responseHeaders: CORS }); return; }
      const [code, body] = handle(q.method, q.url, q.postData);
      send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: code, responseHeaders: CORS, body: Buffer.from(body == null ? '' : JSON.stringify(body)).toString('base64') });
    }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
  });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: SB + '/*' }, { urlPattern: 'https://ssvquotations.pages.dev/api/*' }] });  /* the Drive check stays on this PC */
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  for (let w = 0; w < 45 && !(await js(`typeof window.SSVStore !== 'undefined' && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);

  /* ---------- seed: the old wrong tax default, an invoice with a payment, quotations, cash in, a messy customer, archive mistakes ---------- */
  const base = await data();
  base.settings.tax2 = { on: true, label: 'IGST', rate: 9 };
  delete base.migrations.taxDefaultCgstSgst;
  base.customers = [
    { id: 'c1', name: 'LOCAL CO', address: 'Hyderabad', pin: '500040', state: 'Telangana', phone: '9848012345', gstin: '36AABCU9603R1ZO', aliases: [], sources: [] },
    { id: 'c2', name: 'DELHI CO', address: 'New Delhi', pin: '110001', state: 'Delhi', phone: '9811012345', gstin: '07AAACR5055K1Z9', aliases: [], sources: [] },
    { id: 'c3', name: 'Respected sir ACME WORKS', address: 'Shipping Address\nACME WORKS\nPlot 4, IDA\nCell : 9848000000', pin: '', state: '', phone: '', gstin: '', aliases: [], sources: [] }
  ];
  base.quotes = [
    doc({ id: 'inv1', number: 'SER/101/26-27', date: iso(-10), lines: [line('FABRICATION WORK', 10000)], payments: [{ id: 'p1', date: iso(-5), amount: 5000, mode: 'bank', note: '' }] }),
    doc({ id: 'q1', layout: 'C', docType: 'QUOTATION', number: 'QTN/101/26-27', date: iso(-30), validUntil: iso(-5), status: 'sent', lines: [line('OLD JOB', 2000)] }),
    doc({ id: 'q2', layout: 'C', docType: 'QUOTATION', number: 'QTN/102/26-27', date: iso(-6), validUntil: iso(10), status: 'sent', lines: [line('NEW JOB', 3000)] }),
    doc({
      id: 'imp1', number: 'SER/004/26-27', date: '2027-05-02', imported: true, lines: [line('ARCHIVE WORK', 100000)],
      tax2: { on: true, label: 'SGST', rate: 9 }, frozenTotals: { netTotal: 20000, grand: 118000, taxRows: [{ label: 'CGST', rate: 9, amount: 49000 }, { label: 'SGST', rate: 9, amount: 49000 }], source: 'test' }
    })
  ];
  base.bills = [{ id: 'b1', kind: 'cashin', party: 'Owner capital', gstin: '', billNo: '', date: iso(-3), taxable: 50000, cgst: 0, sgst: 0, igst: 0, total: 50000, mode: 'cash', cat: 'other', note: '', source: 'Cash book' }];
  await js(`(async()=>{await SSVStore.replaceAll(${JSON.stringify(base)});window.__oldPage=true;})()`);
  await send('Page.reload');
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.SSVStore !== 'undefined' && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);

  /* #5 tax default */
  let d = await data();
  ok('#5 old CGST+IGST default switched to CGST+SGST once', d.settings.tax2.label === 'SGST' && d.migrations.taxDefaultCgstSgst === true, JSON.stringify(d.settings.tax2));

  /* #2 cash in survives an edit */
  await tab('bills'); await sleep(600);
  await js(`(()=>{const s=document.querySelector('[data-bill-period][data-v="all"], [data-period="all"]'); if(s) s.click();})()`); await sleep(300);
  const hasRow = await js(`!!document.querySelector('[data-bill-edit]')`);
  if (hasRow) {
    await click(`document.querySelector('[data-bill-edit]')`); await sleep(400);
    ok('#2 the edit form offers "Cash in"', await js(`!!document.querySelector('[data-bf="kind"] option[value="cashin"]')`));
    ok('#2 the edit form opens on "Cash in"', (await js(`document.querySelector('[data-bf="kind"]').value`)) === 'cashin');
    await click(`document.querySelector('[data-bq-save]')`); await sleep(700);
    d = await data();
    ok('#2 cash in is still cash in after Save', d.bills[0].kind === 'cashin', d.bills[0].kind);
  } else ok('#2 cash entry listed on the Bills screen', false);

  /* #8 overpaid */
  await tab('history'); await sleep(600);
  await js(`openQuoteForTest = null`).catch(() => { });
  await click(`document.querySelector('[data-pay="inv1"]')`); await sleep(400);
  await type(`document.getElementById('payAmt')`, '7000'); await click(`document.getElementById('payAdd')`); await sleep(600);
  const sub = await js(`document.getElementById('paySub').textContent`);
  ok('#8 more received than owed is shown as extra, not "Paid"', /more received than is owed/.test(sub), sub.replace(/\s+/g, ' ').slice(0, 120));

  /* #14 Escape closes the pop-up */
  await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(200);
  ok('#14 Escape closes the payments pop-up', await js(`document.getElementById('payDialog').hidden`));

  /* #9 delete an invoice with payments: custom GitHub-style modal requires typing exact doc number & warns about payments/credit note */
  dialogs.length = 0;
  await tab('history'); await sleep(500);
  await click(`document.querySelector('[data-delq="inv1"]')`); await sleep(300);
  const delCheck1 = await js(`({ open: !document.getElementById('deleteConfirmDialog').hidden, exp: document.getElementById('delConfirmExpected').textContent, warn: document.getElementById('delConfirmWarnText').textContent, alt: !document.getElementById('delConfirmAltWrap').hidden, dis0: document.getElementById('delConfirmOk').disabled })`);
  await type(`document.getElementById('delConfirmInput')`, 'DELETE'); await sleep(100);
  const wrongDis = await js(`document.getElementById('delConfirmOk').disabled`);
  await type(`document.getElementById('delConfirmInput')`, 'SER/101/26-27'); await sleep(100);
  const matchEn = await js(`!document.getElementById('delConfirmOk').disabled`);
  await click(`document.getElementById('delConfirmCancel')`); await sleep(200);
  d = await data();
  ok('#9 deleting an invoice with payments opens custom type-to-confirm panel requiring doc number (cancelled → kept)',
    dialogs.length === 0 && delCheck1.open && delCheck1.exp === 'SER/101/26-27' &&
    /STOP/.test(delCheck1.warn) && /Credit Note/i.test(delCheck1.warn) && delCheck1.alt &&
    delCheck1.dis0 && wrongDis && matchEn &&
    await js(`document.getElementById('deleteConfirmDialog').hidden`) &&
    d.quotes.some((q) => q.id === 'inv1'),
    JSON.stringify({ delCheck1, wrongDis, matchEn }));

  /* #9 credit note */
  await click(`document.querySelector('[data-mkcn="inv1"]')`); await sleep(900);
  ok('#9 credit note opens on its own form', (await js(`document.querySelector('#sheet .d-title')?.textContent`)) === 'CREDIT NOTE');
  ok('#9 reference names the invoice', /Against invoice SER\/101\/26-27/.test(await js(`document.getElementById('q_reference').value`)));
  await type(`document.querySelector('#linesBody [data-f="unitPrice"]')`, '2000'); await sleep(300);
  await click(`document.getElementById('btnSaveQuote')`); await sleep(900);
  d = await data();
  const cn = d.quotes.find((q) => q.creditFor === 'inv1');
  ok('#9 credit note saved with a CN number', !!cn && /^CN\/001\//.test(cn.number), cn && cn.number);
  await tab('history'); await sleep(400);
  await click(`document.querySelector('[data-pay="inv1"]')`); await sleep(400);
  const sub2 = await js(`document.getElementById('paySub').textContent`);
  ok('#9 the credit note is taken off the invoice', /Credit notes against it/.test(sub2), sub2.replace(/\s+/g, ' ').slice(0, 140));
  await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);

  /* #15 format checks, #5 IGST for another state */
  await click(`document.getElementById('btnNewQuote')`); await sleep(500);
  await click(`document.querySelector('#newDocChoices button[data-layout="A"]')`); await sleep(800);
  await type(`document.getElementById('c_gstin')`, '36AABCU9603R1ZX'); await sleep(200);
  ok('#15 a GSTIN with a wrong check letter turns red', await js(`document.getElementById('c_gstin').classList.contains('is-invalid')`));
  await type(`document.getElementById('c_gstin')`, '36GKYPS9767L1ZG'); await sleep(200);
  ok('#15 a real GSTIN passes', !(await js(`document.getElementById('c_gstin').classList.contains('is-invalid')`)));
  await type(`document.getElementById('c_pin')`, '5000'); await sleep(100);
  ok('#15 a 4-digit pin turns red', await js(`document.getElementById('c_pin').classList.contains('is-invalid')`));
  await type(`document.getElementById('c_gstin')`, '07AAACR5055K1Z9'); await sleep(300);
  ok('#5 a Delhi GSTIN switches the tax to IGST 18%', (await js(`document.getElementById('t_tax1Label').value`)) === 'IGST' && (await js(`document.getElementById('t_tax1Rate').value`)) === '18');
  await type(`document.getElementById('c_gstin')`, '36AABCU9603R1ZO'); await sleep(300);
  ok('#5 a Telangana GSTIN switches back to CGST + SGST', (await js(`document.getElementById('t_tax1Label').value`)) === 'CGST' && (await js(`document.getElementById('t_tax2Label').value`)) === 'SGST');

  /* #16 follow-ups */
  await tab('home'); await sleep(600);
  const fu = await js(`document.getElementById('homeFollow').textContent`);
  ok('#16 an expired quotation is not "waiting"; it is offered as expired', /past the valid-until date/.test(fu) && /QTN\/101/.test(fu), fu.replace(/\s+/g, ' ').slice(0, 120));
  await click(`document.querySelector('[data-fu-expire]')`); await sleep(500);
  d = await data();
  ok('#16 "Mark as expired" marks it', d.quotes.find((q) => q.id === 'q1').status === 'expired');

  /* #13 tidy all + undo */
  await tab('customers'); await sleep(600);
  await click(`document.querySelector('[data-tidy-all]')`); await sleep(600);
  d = await data();
  ok('#13 tidy all cleans the name', d.customers.find((c) => c.id === 'c3').name === 'ACME WORKS', d.customers.find((c) => c.id === 'c3').name);
  await click(`document.querySelector('[data-tidy-undo]')`); await sleep(600);
  d = await data();
  ok('#13 Undo tidy puts it back', d.customers.find((c) => c.id === 'c3').name === 'Respected sir ACME WORKS');

  /* #11 data check */
  await tab('settings'); await sleep(600);
  ok('#11 data check finds the 2027 date and the misread tax', (await js(`document.querySelectorAll('#dataCheckBody [data-dc-fix]').length`)) === 2);
  await click(`document.querySelector('#dataCheckBody [data-dc-fix="0"]')`); await sleep(500);
  await click(`document.querySelector('#dataCheckBody [data-dc-fix="0"]')`); await sleep(500);
  d = await data();
  const imp = d.quotes.find((q) => q.id === 'imp1');
  ok('#11 date fixed to 2026, original kept', imp.date === '2026-05-02' && imp.dateAsRead === '2027-05-02');
  ok('#11 tax fixed from the rate (18000 on 118000), original kept', Math.round(imp.frozenTotals.taxRows.reduce((a, r) => a + r.amount, 0)) === 18000 && !!imp.frozenTotals.asRead);

  /* #20 jobs link by id */
  await tab('history'); await sleep(400);
  await js(`(()=>{const b=document.querySelector('[data-mkinv="q2"]'); b.click();})()`); await sleep(800);
  await click(`document.getElementById('btnSaveQuote')`); await sleep(900);
  d = await data();
  ok('#20 an invoice made from a quotation keeps its id', d.quotes.some((q) => q.fromId === 'q2'));

  /* Type-to-confirm deletion works end-to-end for Documents & Customers with zero browser confirm() */
  const q2Inv = d.quotes.find((q) => q.fromId === 'q2');
  dialogs.length = 0;
  await tab('history'); await sleep(400);
  await click(`document.querySelector('[data-delq="${q2Inv.id}"]')`); await sleep(250);
  const expDoc = await js(`document.getElementById('delConfirmExpected').textContent`);
  await type(`document.getElementById('delConfirmInput')`, expDoc.toLowerCase()); await sleep(100);
  await click(`document.getElementById('delConfirmOk')`); await sleep(450);
  d = await data();
  ok('GitHub-style delete panel deletes document only after typing exact name',
    dialogs.length === 0 && expDoc === q2Inv.number && !d.quotes.some((q) => q.id === q2Inv.id),
    JSON.stringify({ expDoc }));

  await tab('customers'); await sleep(350);
  await click(`document.querySelector('[data-delc="c3"]')`); await sleep(250);
  const custDelExp = await js(`document.getElementById('delConfirmExpected').textContent`);
  const custDisBefore = await js(`document.getElementById('delConfirmOk').disabled`);
  await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(200);
  d = await data();
  ok('Customer delete uses type-to-confirm modal requiring exact customer name & Escape cancels safely',
    dialogs.length === 0 && custDelExp === 'Respected sir ACME WORKS' && custDisBefore &&
    await js(`document.getElementById('deleteConfirmDialog').hidden`) &&
    d.customers.some((c) => c.id === 'c3'),
    JSON.stringify({ custDelExp, custDisBefore }));

  /* #7 / #6 merge: deletions stay deleted, payments from both devices are kept */
  const M = await js(`(()=>{
    const local = { settings:{}, quotes:[{id:'d1',number:'SER/1',committed:true,payments:[{id:'pa',amount:100}],updatedAt:'2026-11-02'}],
      items:[], customers:[{id:'k1',name:'KEEP',updatedAt:'2026-01-01'},{id:'k2',name:'GONE ELSEWHERE',updatedAt:'2026-01-01'}],
      deletions:[{store:'customers',id:'k9',at:'2026-11-01'}] };
    const incoming = { settings:{}, quotes:[{id:'d1',number:'SER/1',committed:true,payments:[{id:'pb',amount:50}],updatedAt:'2026-11-03'}],
      items:[], customers:[{id:'k1',name:'KEEP',updatedAt:'2026-01-01'},{id:'k9',name:'MERGED AWAY',updatedAt:'2026-01-01'}],
      deletions:[{store:'customers',id:'k2',at:'2026-11-05'}] };
    const p = SSVMerge.plan(local, incoming, { now: '2026-11-21' });
    return { custs: p.merged.customers.map(c=>c.id), pays: p.merged.quotes[0].payments.map(x=>x.id), removed: p.summary.recordsRemoved,
             conflicts: p.conflicts.length, kept: p.summary.keptDeleted, dels: p.merged.deletions.length };
  })()`);
  ok('#7 a customer merged away here is not brought back', M.custs.indexOf('k9') < 0, JSON.stringify(M));
  ok('#7 a customer deleted on the other device goes here too', M.custs.indexOf('k2') < 0 && M.custs.indexOf('k1') >= 0);
  ok('#7 that is not counted as a lost record', M.removed === 0);
  ok('#6 payments from both devices are kept, with no conflict', M.pays.join() === 'pa,pb' && M.conflicts === 0);

  /* #19 customers redraw fast */
  const t = await js(`(()=>{const t=performance.now(); for(let i=0;i<5;i++){document.querySelector('#tabs .tab[data-view="customers"]').click();} return performance.now()-t;})()`);
  ok('#19 customers screen redraws quickly', t < 1500, Math.round(t) + ' ms for 5 redraws');

  /* #21 rate list choice, thresholds as settings */
  ok('#21 rate list has a "which products" choice', await js(`document.querySelectorAll('#rateScope option').length === 3`));
  ok('#thresholds follow-up days and quick-add count are settings', await js(`!!document.getElementById('followDays') && !!document.getElementById('quickN')`));

  /* #1 the website: login page when signed out + numbers only from the shared counter */
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.SSV_DEVICE_ROLE = 'web';` });
  await js(`window.__oldPage=true`); await send('Page.reload');
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);
  ok('#1 website shows the branded login page with boiler logo when signed out', await js(`!document.getElementById('webAuthGate').hidden && document.getElementById('app').hidden && /boiler-logo\\.png/.test(document.querySelector('#webAuthGate .web-auth-logo')?.getAttribute('src')||'')`));
  await js(`localStorage.setItem('ssv.cloud.config', JSON.stringify({url:'${SB}', anonKey:'anon-key-for-testing-1234567890'}))`);
  await type(`document.getElementById('waEmail')`, 'owner@ssv.test');
  await type(`document.getElementById('waPass')`, 'pass1234');
  await click(`document.getElementById('waBtnSignIn')`); await sleep(1200);
  ok('#1 signing in on the website unlocks the workspace', await js(`document.getElementById('webAuthGate').hidden && !document.getElementById('app').hidden && !document.getElementById('btnSideSignOut').hidden`));
  ok('#1 the website knows it is the website', (await js(`SSVDevice.role()`)) === 'web');
  ok('#10 the website prints no signature file path', !(await js(`!!document.querySelector('#sheet .d-sign-img img[src^="assets/"]')`)));
  await click(`document.getElementById('btnNewQuote')`); await sleep(500);
  await click(`document.querySelector('#newDocChoices button[data-layout="A"]')`); await sleep(800);
  await type(`document.getElementById('c_name')`, 'WEB CUSTOMER'); await js(`document.getElementById('acPanel').hidden=true`);
  await js(`localStorage.removeItem('ssv.cloud.session')`);
  await click(`document.getElementById('btnSaveQuote')`); await sleep(800);
  d = await data();
  ok('#1 signed out, the website refuses to number an invoice', !d.quotes.some((q) => q.customer.name === 'WEB CUSTOMER') && /Sign in first/.test(await toast()), await toast());
  await js(`localStorage.setItem('ssv.cloud.session', JSON.stringify({access:'acc',refresh:'ref',expiresAt:Date.now()+3600000,email:'owner@ssv.test'}))`);
  await click(`document.getElementById('btnSaveQuote')`); await sleep(1500);
  d = await data();
  const web = d.quotes.find((q) => q.customer.name === 'WEB CUSTOMER');
  ok('#1 signed in, the number comes from the shared counter', !!web && web.number === 'SER/' + String(counter).padStart(3, '0') + '/' + web.number.split('/')[2], web && web.number + ' counter=' + counter);
  ok('#1 the counter was told the highest number already here', rpcCalls.length > 0 && rpcCalls[0].p_floor >= 101 && /^SER\|/.test(rpcCalls[0].p_series), JSON.stringify(rpcCalls[0]));
  await click(`document.getElementById('btnSideSignOut')`); await sleep(400);
  ok('#1 sign out returns to the branded login page', await js(`!document.getElementById('webAuthGate').hidden && document.getElementById('app').hidden`));

  // Self-registration + allow-list block + redirect_to
  await click(`document.querySelector('#waTabs [data-wa-mode="signup"]')`); await sleep(200);
  await type(`document.getElementById('waEmail')`, 'stranger@other.test');
  await type(`document.getElementById('waPass')`, 'secret123');
  await type(`document.getElementById('waPass2')`, 'secret123');
  await click(`document.getElementById('waBtnSignUp')`); await sleep(500);
  ok('#1 registration blocks non-allowed email cleanly', /allow-list/i.test(await js(`document.getElementById('waError').textContent`)));

  await type(`document.getElementById('waEmail')`, 'owner@ssv.test');
  await click(`document.getElementById('waBtnSignUp')`); await sleep(500);
  const signupCall = authCalls.find((c) => c.path === '/auth/v1/signup' && c.body.email === 'owner@ssv.test');
  ok('#1 registration sends redirect_to and shows confirmation code step', !!signupCall && /http/.test(signupCall.redirect || '') && !(await js(`document.getElementById('waCodeRow').hidden`)));
  await type(`document.getElementById('waCode')`, '123456');
  await click(`document.getElementById('waBtnVerifyCode')`); await sleep(900);
  ok('#1 verifying confirmation code unlocks website workspace', await js(`document.getElementById('webAuthGate').hidden && !document.getElementById('app').hidden`));
  await click(`document.getElementById('btnSideSignOut')`); await sleep(400);

  // OTP / Magic Link request + hash callback
  await type(`document.getElementById('waEmail')`, 'owner@ssv.test');
  await click(`document.getElementById('waBtnSendCode')`); await sleep(500);
  const otpCall = authCalls.find((c) => c.path === '/auth/v1/otp');
  ok('#1 OTP / magic link sends redirect_to URL', !!otpCall && /http/.test(otpCall.redirect || ''));
  await click(`document.getElementById('waBtnBackPass')`); await sleep(200);

  // Recover email
  await click(`document.querySelector('#waTabs [data-wa-mode="recover"]')`); await sleep(200);
  await click(`document.getElementById('waBtnRecover')`); await sleep(500);
  ok('#1 forgot password sends reset email with redirect_to', authCalls.some((c) => c.path === '/auth/v1/recover' && /http/.test(c.redirect || '')) && /Password reset email sent/.test(await js(`document.getElementById('waNotice').textContent`)));

  // Magic link #access_token hash redirect auto-unlocks and cleans URL hash
  await js(`localStorage.removeItem('ssv.cloud.session')`);
  await send('Page.navigate', { url: 'about:blank' }); await sleep(200);
  await send('Page.navigate', { url: url + '#access_token=acc&refresh_token=ref&expires_in=3600&type=magiclink' });
  for (let w = 0; w < 40 && !(await js(`typeof window.__ssvNavBack === 'function' && document.getElementById('webAuthGate')?.hidden && location.hash === ''`)); w++) await sleep(200);
  await sleep(200);
  ok('#1 clicking magic link unlocks workspace and cleans hash', await js(`document.getElementById('webAuthGate').hidden && !document.getElementById('app').hidden && location.hash === ''`));

  // token_hash query link verifies cleanly
  await js(`localStorage.removeItem('ssv.cloud.session')`);
  await send('Page.navigate', { url: 'about:blank' }); await sleep(200);
  await send('Page.navigate', { url: url + '?token_hash=th_test_99&type=signup' });
  for (let w = 0; w < 40 && !(await js(`typeof window.__ssvNavBack === 'function' && document.getElementById('webAuthGate')?.hidden && location.search === ''`)); w++) await sleep(200);
  await sleep(200);
  ok('#1 token_hash email link verifies and unlocks workspace', await js(`document.getElementById('webAuthGate').hidden && !document.getElementById('app').hidden && location.search === ''`));

  // Recovery link shows Set New Password form and updates password cleanly
  await js(`localStorage.removeItem('ssv.cloud.session')`);
  await send('Page.navigate', { url: 'about:blank' }); await sleep(200);
  await send('Page.navigate', { url: url + '#access_token=acc&refresh_token=ref&expires_in=3600&type=recovery' });
  for (let w = 0; w < 40 && !(await js(`typeof window.__ssvNavBack === 'function' && !document.getElementById('webAuthGate')?.hidden && !document.getElementById('waResetWrap')?.hidden`)); w++) await sleep(200);
  await sleep(200);
  ok('#1 recovery link opens inline Set New Password screen', await js(`!document.getElementById('webAuthGate').hidden && !document.getElementById('waResetWrap').hidden`));
  await type(`document.getElementById('waNewPass')`, 'newpass123');
  await type(`document.getElementById('waNewPass2')`, 'newpass123');
  await click(`document.getElementById('waBtnSaveNewPass')`); await sleep(1000);
  ok('#1 saving new password unlocks workspace', authCalls.some((c) => c.path === '/auth/v1/user' && c.method === 'PUT') && await js(`document.getElementById('webAuthGate').hidden && !document.getElementById('app').hidden`));

  ok('no script errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) { fail++; console.log('FAIL crashed', e.message); }
finally { console.log(`\n${pass} passed, ${fail} failed`); try { ws.close(); } catch { } edge.kill(); process.exit(fail ? 1 : 0); }
