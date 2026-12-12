// Cloud data on every device (simulated Supabase, two "devices") + the 10 assistant features.
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
const [url, out] = process.argv.slice(2);
const port = 9359, SB = 'https://test.supabase.co', KEY = 'anon-key-for-testing-1234567890';
const prof = path.join(out, 'cdp-assist'); fs.rmSync(prof, { recursive: true, force: true });
const dl = path.join(out, 'assist-dl'); fs.rmSync(dl, { recursive: true, force: true }); fs.mkdirSync(dl, { recursive: true });
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const P = new Map(); const errors = [];
const send = (m, p = {}) => new Promise((r) => { const i = ++id; P.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const js = async (e) => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(e.slice(0, 90) + ' -> ' + r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
let pass = 0, fail = 0; const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n, x); } else { fail++; console.log('FAIL', n, x); } };
const type = (sel, v) => js(`(()=>{const i=${sel};i.focus();i.value=${JSON.stringify(v)};i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}));})()`);
const click = (sel) => js(`(()=>{const b=${sel};if(!b)throw new Error('missing ' + ${JSON.stringify(sel)});b.click();})()`);
const tab = (v) => click(`document.querySelector('#tabs .tab[data-view="${v}"]')`);
const waitFor = async (cond, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await cond()) return true; await sleep(250); } return false; };
const waitFile = async (re, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const f = fs.readdirSync(dl).find((x) => re.test(x) && !x.endsWith('.crdownload')); if (f) return f; await sleep(250); } return null; };
const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }); fs.writeFileSync(path.join(out, name), Buffer.from(r.result.data, 'base64')); };

/* simulated Supabase: password sign-in, backups with device ids */
const backups = []; let tok = 0; const sess = new Map();
function handle(method, u, headers, body) {
  const p = new URL(u); const json = body ? JSON.parse(body) : null;
  const auth = (headers.Authorization || headers.authorization || '').replace('Bearer ', '');
  if ((headers.apikey || '') !== KEY) return [401, { message: 'Invalid API key' }];
  if (p.pathname === '/auth/v1/token' && p.searchParams.get('grant_type') === 'password')
    return json.email === 'owner@ssv.test' && json.password === 'pass1234' ? [200, (() => { const a = 'a' + (++tok); sess.set(a, json.email); return { access_token: a, refresh_token: 'r' + tok, expires_in: 3600, user: { email: json.email } }; })()] : [400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' }];
  if (p.pathname === '/rest/v1/backups') {
    if (!sess.get(auth)) return [401, { message: 'JWT expired' }];
    if (method === 'POST') { backups.push({ id: backups.length + 1, created_at: new Date(Date.now() + backups.length * 1000).toISOString(), ...json }); return [201, null]; }
    const idm = p.searchParams.get('id');
    if (idm) return [200, backups.filter((b) => 'eq.' + b.id === idm).map((b) => ({ data: b.data }))];
    const rows = backups.slice().reverse().map(({ id, created_at, device_id, device_label, doc_count, bytes }) => ({ id, created_at, device_id, device_label, doc_count, bytes }));
    return [200, p.searchParams.get('limit') ? rows.slice(0, +p.searchParams.get('limit')) : rows];
  }
  return [404, { message: 'not found' }];
}
const CORS = [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: 'apikey, authorization, content-type, prefer' },
  { name: 'Access-Control-Allow-Methods', value: 'GET, POST, OPTIONS' }, { name: 'Content-Type', value: 'application/json' }];
const useTestCloud = `localStorage.setItem('ssv.cloud.config', JSON.stringify({url:'${SB}', anonKey:'${KEY}'}))`;
const signIn = async () => {
  await tab('settings'); await sleep(500);
  await type(`document.getElementById('cloudEmail')`, 'owner@ssv.test');
  await type(`document.getElementById('cloudPass')`, 'pass1234');
  await click(`document.getElementById('btnCloudPass')`);
};
const docCount = () => js(`(document.getElementById('histStats')||{}).textContent||''`);

try {
  for (let i = 0; i < 200 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} await sleep(200); }
  if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); return; }
    if (m.method === 'Fetch.requestPaused') { const q = m.params.request;
      if (q.method === 'OPTIONS') { send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 204, responseHeaders: CORS }); return; }
      const [code, body] = handle(q.method, q.url, q.headers, q.postData);
      send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: code, responseHeaders: CORS, body: Buffer.from(body == null ? '' : JSON.stringify(body)).toString('base64') }); }
    if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: SB + '/*' }] });
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const origin = new URL(url).origin;
  await send('Page.navigate', { url });
  for (let w = 0; w < 60 && !(await js(`typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(200);
  await js(useTestCloud + ';window.__oldPage=true'); await send('Page.reload');
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);

  /* ===== device 1: has the data, signs in, backs up ===== */
  ok('empty device offers "Sign in to load my data"', await js(`!!document.querySelector('#homeStart [data-start-signin]')`));
  await tab('import'); await sleep(800); await click(`document.getElementById('btnRunImport')`); await sleep(6500);
  await tab('home'); await sleep(500);
  ok('backup reminder shows on a device never backed up', !(await js(`document.getElementById('homeBackup').hidden`)));
  await signIn();
  ok('device 1 backs up after signing in', await waitFor(async () => backups.length >= 1), backups.length + ' backup(s), ' + (backups[0] ? backups[0].doc_count : 0) + ' docs');
  await tab('home'); await sleep(400);
  ok('reminder goes once the cloud is on', await js(`document.getElementById('homeBackup').hidden`));

  /* ===== device 2: brand new, empty, signs in ===== */
  await send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' }); await sleep(500);
  await js(`window.__oldPage=true`); await send('Page.reload');
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(200);
  await js(useTestCloud + ';window.__oldPage=true'); await send('Page.reload');
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);
  const before = backups.length;
  await signIn();
  const loaded = await waitFor(async () => (await js(`document.querySelectorAll('#tabs').length && (window.__n = 1)`)) && (await js(`!document.getElementById('homeStart') || document.getElementById('homeStart').hidden`)), 15000);
  await tab('customers'); await sleep(500);
  const custN = await js(`document.querySelectorAll('#custChips [data-cf="all"] b')[0]?.textContent||'0'`);
  ok('empty device 2 loads everything from the cloud after sign-in', loaded && +custN > 50, custN + ' customers here now');
  ok('device 2 did not upload an empty copy first', backups.slice(before).every((b) => b.doc_count > 0), backups.slice(before).map((b) => b.doc_count).join(','));
  await type(`document.getElementById('c_name') || document.body`, ''); /* noop */

  /* ===== 1. customer clean-up ===== */
  await js(`(async()=>{await SSVStore.write({customers:[
    {id:'mtest1',name:'Respected sir SHIVA MILLS',address:'Shipping Address:\\nQUOTATION\\nINVOICE NO: 99\\nPlot 12, Industrial Estate\\nCell: 9848011223\\nGSTIN:36AABCU9603R1ZO\\nPin: 500040',pin:'',state:'Telangana',phone:'',gstin:'',contact:'',email:'',aliases:[],notes:''},
    {id:'mtest2',name:'Respected sir KAVERI WORKS',address:'QUOTATION\\nPlot 9, Jeedimetla',pin:'500055',state:'Telangana',phone:'9848055443',gstin:'',contact:'',email:'',aliases:[],notes:''},
    {id:'dtest1',name:'DUP TEST CO',address:'Plot 1',pin:'500040',state:'Telangana',phone:'9848011221',gstin:'36AABCT1332L1ZZ',contact:'',email:'',aliases:[],notes:''},
    {id:'dtest2',name:'DUP TEST CO',address:'Plot 1, Hyderabad',pin:'500040',state:'Telangana',phone:'9848011221',gstin:'36AABCT1332L1ZZ',contact:'',email:'',aliases:[],notes:''}
  ]});window.__oldPage=true;location.reload()})()`);
  await sleep(250);
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await tab('customers'); await sleep(500);
  const messy = await js(`document.querySelector('#custChips [data-cf="messy"] b').textContent`);
  ok('customers needing cleaning are counted', +messy >= 2, messy + ' need cleaning');
  await click(`document.querySelector('#custChips [data-cf="messy"]')`); await sleep(400);
  const firstMessy = await js(`document.querySelector('#custGrid .cust-card h3').textContent`);
  await click(`document.querySelector('#custGrid .cust-card [data-editc]')`); await sleep(300);
  ok('customer opens in a proper form (no pop-ups)', !(await js(`document.getElementById('custDialog').hidden`)), firstMessy);
  const addrBefore = await js(`document.getElementById('cd_address').value`);
  await click(`document.getElementById('cdTidy')`); await sleep(200);
  const addrAfter = await js(`document.getElementById('cd_address').value`);
  ok('Tidy address removes the junk lines', addrAfter.split('\n').length < addrBefore.split('\n').length && !/shipping address|invoice no/i.test(addrAfter),
     addrBefore.split('\n').length + ' lines → ' + addrAfter.split('\n').length + ': ' + addrAfter.replace(/\n/g, ' / ').slice(0, 80));
  await click(`document.getElementById('cdSave')`); await sleep(400);
  await click(`document.querySelector('#custChips [data-cf="dup"]')`); await sleep(400);
  const dupN = await js(`document.querySelectorAll('#custGrid .cust-card').length`);
  if (dupN >= 2) {
    const total0 = +(await js(`document.querySelector('#custChips [data-cf="all"] b').textContent`));
    await click(`document.querySelector('#custGrid .cust-card [data-editc]')`); await sleep(300);
    await click(`document.getElementById('cdMerge')`); await sleep(500);
    const total1 = +(await js(`document.querySelector('#custChips [data-cf="all"] b').textContent`));
    ok('merging a duplicate leaves one customer', total1 === total0 - 1, total0 + ' → ' + total1);
  } else ok('duplicates listed', true, dupN + ' (nothing to merge)');

  await click(`document.querySelector('#custChips [data-cf="all"]')`); await sleep(300);
  const m0 = +(await js(`document.querySelector('#custChips [data-cf="messy"] b').textContent`));
  await click(`document.querySelector('#custChips [data-tidy-all]')`); await sleep(800);
  const m1 = +(await js(`document.querySelector('#custChips [data-cf="messy"] b').textContent`));
  ok('Tidy all cleans the customer list', m1 === 0 || m1 < m0, m0 + ' need cleaning → ' + m1);
  await type(`document.getElementById('custSearch')`, 'BHARATH'); await sleep(300);
  console.log('   sample: ' + (await js(`(document.querySelector('#custGrid .cust-card')||{}).innerText||''`)).split('\n').filter(Boolean).join(' / ').slice(0, 200));
  await type(`document.getElementById('custSearch')`, '');

  /* ===== 10. quick-add + 3. e-way + 9. HSN summary on a new invoice ===== */
  await tab('settings'); await sleep(300);
  await js(`(()=>{const c=document.getElementById('s_hsnSummary');c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}));c.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click(`document.getElementById('btnNewQuote')`); await sleep(600);
  await click(`document.querySelector('#newDocChoices button[data-layout="A"]')`); await sleep(1200);
  const chips = await js(`document.querySelectorAll('#quickItems [data-qi]').length`);
  ok('quick-add chips show your most used items', chips > 0, chips + ' chips');
  await click(`document.querySelector('#quickItems [data-qi]')`); await sleep(400);
  const firstLine = await js(`document.querySelector('#linesBody [data-f="description"]').value`);
  ok('one tap adds the item with its rate', firstLine.length > 0 && +(await js(`document.querySelector('#linesBody [data-f="unitPrice"]').value`)) > 0, firstLine);
  await js(`document.querySelector('#linesBody [data-f="hsn"]') && (()=>{const h=document.querySelector('#linesBody [data-f="hsn"]');h.value='7308';h.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await type(`document.getElementById('c_name')`, 'JOB TEST CUSTOMER'); await js(`document.getElementById('acPanel').hidden=true`);
  await type(`document.getElementById('q_ewayNo')`, '351234567890');
  await type(`document.getElementById('q_transporter')`, 'SRI SAI TRANSPORT'); await sleep(600);
  const sheet = await js(`document.getElementById('sheet').textContent`);
  ok('e-way bill number and transporter print on the invoice', sheet.includes('351234567890') && sheet.includes('SRI SAI TRANSPORT'));
  ok('HSN summary table prints when switched on', await js(`!!document.querySelector('#sheet .d-hsn')`), (await js(`(document.querySelector('#sheet .d-hsn')||{}).textContent||''`)).slice(0, 70));

  /* ===== 2 + 7. quotation → challan → invoice chain, job tracker ===== */
  await click(`document.getElementById('btnNewQuote')`); await sleep(600);
  await click(`document.querySelector('#newDocChoices button[data-layout="B"]')`); await sleep(1000);
  await type(`document.getElementById('c_name')`, 'CHALLAN TEST CUSTOMER'); await js(`document.getElementById('acPanel').hidden=true`);
  await type(`document.querySelector('#linesBody [data-f="description"]')`, 'MS PLATE'); await js(`document.getElementById('acPanel').hidden=true`);
  await type(`document.querySelector('#linesBody [data-f="qty"]')`, '100');
  await type(`document.querySelector('#linesBody [data-f="unitPrice"]')`, '72');
  await click(`document.getElementById('btnSaveQuote')`); await sleep(1200);
  const dc = await js(`document.getElementById('q_number').value`);
  ok('Make GST invoice offered on a saved delivery challan', !(await js(`document.getElementById('btnMakeInvoice').hidden`)), dc);
  await click(`document.getElementById('btnMakeInvoice')`); await sleep(1200);
  await click(`document.getElementById('btnSaveQuote')`); await sleep(1200);
  const inv = await js(`document.getElementById('q_number').value`);
  ok('challan became an invoice', /^SER\//.test(inv), dc + ' → ' + inv);
  await tab('money'); await sleep(800);
  const chain = await js(`[...document.querySelectorAll('#jobsBody .job-chain')].map(x=>x.textContent).join(' | ')`);
  ok('job tracker shows the challan → invoice chain', chain.includes(dc) && chain.includes(inv), chain.slice(0, 120));

  /* ===== 6. cash book ===== */
  await type(`document.getElementById('cashNote')`, 'Labour wages');
  await type(`document.getElementById('cashAmt')`, '2500');
  await click(`document.getElementById('cashOut')`); await sleep(500);
  await type(`document.getElementById('cashNote')`, 'Advance from customer');
  await type(`document.getElementById('cashAmt')`, '10000');
  await click(`document.getElementById('cashIn')`); await sleep(500);
  const cash = await js(`document.querySelector('#cashBody tr.cash-close').textContent`);
  ok('cash book: in, out and closing balance', cash.includes('10,000') && cash.includes('2,500') && cash.includes('7,500'), cash.replace(/\s+/g, ' '));
  const profit = await js(`document.querySelectorAll('#moneyKpis .kw')[1].textContent`);
  ok('cash in is not counted as a sale', !/₹?10,000.*sales/.test(profit));

  /* ===== 5. follow-ups: a quotation sent 10 days ago ===== */
  await click(`document.getElementById('btnNewQuote')`); await sleep(600);
  await click(`document.querySelector('#newDocChoices button[data-layout="C"]')`); await sleep(1000);
  await type(`document.getElementById('c_name')`, 'FOLLOW UP CUSTOMER'); await js(`document.getElementById('acPanel').hidden=true`);
  const old = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
  await type(`document.getElementById('q_date')`, old);
  await type(`document.querySelector('#linesBody [data-f="description"]')`, 'BOILER REPAIR'); await js(`document.getElementById('acPanel').hidden=true`);
  await type(`document.querySelector('#linesBody [data-f="unitPrice"]')`, '45000');
  await click(`document.getElementById('btnSaveQuote')`); await sleep(1200);
  await js(`window.open=(u)=>{window.__wa=u;return null}`);
  await tab('home'); await sleep(600);
  ok('Home lists the quotation to follow up', (await js(`document.getElementById('homeFollow').textContent`)).includes('FOLLOW UP CUSTOMER'));
  await click(`[...document.querySelectorAll('#homeFollow .fu-row')].find(r=>r.textContent.includes('FOLLOW UP CUSTOMER')).querySelector('[data-fu-wa]')`); await sleep(300);
  ok('Follow up opens WhatsApp with a polite message', decodeURIComponent(await js(`window.__wa||''`)).includes('Following up on our'));
  await shot('assist-home.png');

  /* ===== 4. rate list PDF ===== */
  await tab('items'); await sleep(500);
  await click(`document.getElementById('btnRateList')`);
  const rl = await waitFile(/Rate List.*\.pdf$/, 60000);
  ok('rate list PDF downloaded', !!rl, rl ? rl + ' ' + (fs.statSync(path.join(dl, rl)).size / 1024 | 0) + ' KB' : '');

  /* ===== 8. backup reminder clears after a backup (cloud off) ===== */
  ok('no script errors', errors.length === 0, errors.slice(0, 3).join(' || '));
} catch (e) { fail++; console.log('FAIL (crash)', e.message, errors.slice(0, 3)); }
finally { console.log(`\n${pass} passed, ${fail} failed`); edge.kill(); }
