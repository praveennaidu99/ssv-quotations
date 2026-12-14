// Tests the cloud backup against a simulated Supabase (requests intercepted inside Edge over CDP).
import { spawn } from 'node:child_process';
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';

const [url, outDir] = process.argv.slice(2);
const unpack = (d) => (d && typeof d._gz === 'string' ? JSON.parse(zlib.gunzipSync(Buffer.from(d._gz, 'base64')).toString('utf8')) : d);
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const port = 9335, SB = 'https://test.supabase.co';
const prof = path.join(outDir, 'cdp-prof3'); fs.rmSync(prof, { recursive: true, force: true });
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pending = new Map(); const errors = [];
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (e) => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(e.slice(0, 80) + ' -> ' + (r.result.exceptionDetails.exception?.description || '')); return r.result?.result?.value; };
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); };
const waitFor = async (cond, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await cond()) return true; await sleep(200); } return false; };

/* ---------- the simulated Supabase ---------- */
const ALLOWED = ['owner@ssv.test'];          // allowed_users
const USERS = ['owner@ssv.test', 'stranger@other.test'];  // auth users (stranger exists but is not allowed)
const CODE = '123456';
const backups = []; const calls = []; let tokenN = 0, refreshes = 0;
const sessions = new Map();                 // access token -> email
function issue(email) { const a = 'acc-' + (++tokenN), r = 'ref-' + tokenN; sessions.set(a, email); sessions.set(r, email); return { access_token: a, refresh_token: r, expires_in: 3600, user: { email } }; }
function handle(method, u, headers, body) {
  const p = new URL(u); const auth = (headers.Authorization || headers.authorization || '').replace('Bearer ', '');
  const json = body ? JSON.parse(body) : null; calls.push(method + ' ' + p.pathname);
  if ((headers.apikey || '') !== 'anon-key-for-testing-1234567890') return [401, { message: 'Invalid API key' }];
  if (p.pathname === '/auth/v1/otp') return USERS.includes(json.email) ? [200, {}] : [422, { msg: 'Signups not allowed for otp' }];
  if (p.pathname === '/auth/v1/verify') return json.token === CODE && USERS.includes(json.email) ? [200, issue(json.email)] : [403, { msg: 'Token has expired or is invalid' }];
  if (p.pathname === '/auth/v1/token') { refreshes++; const e = sessions.get(json.refresh_token); return e ? [200, issue(e)] : [400, { error_description: 'Invalid Refresh Token' }]; }
  if (p.pathname === '/auth/v1/logout') return [204, null];
  if (p.pathname === '/rest/v1/backups') {
    const email = sessions.get(auth); if (!email) return [401, { message: 'JWT expired' }];
    const allowed = ALLOWED.includes(email);
    if (method === 'POST') { if (!allowed) return [403, { message: 'new row violates row-level security policy for table "backups"' }];
      backups.push({ id: backups.length + 1, created_at: new Date(Date.now() + backups.length * 1000).toISOString(), user_email: email, auth, ...json }); return [201, null]; }
    if (method === 'GET') { if (!allowed) return [200, []];
      const idm = p.searchParams.get('id');
      if (idm) return [200, backups.filter((b) => 'eq.' + b.id === idm).map((b) => ({ data: b.data }))];
      return [200, backups.slice().reverse().map(({ id, created_at, user_email, device_label, doc_count, bytes }) => ({ id, created_at, user_email, device_label, doc_count, bytes }))]; }
    if (method === 'DELETE' || method === 'PATCH') return [405, { message: 'no policy' }];
  }
  return [404, { message: 'not found' }];
}
const CORS = [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: 'apikey, authorization, content-type, prefer' },
  { name: 'Access-Control-Allow-Methods', value: 'GET, POST, OPTIONS' }, { name: 'Content-Type', value: 'application/json' }];

try {
  for (let i = 0; i < 50 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} await sleep(200); }
  if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', async (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Fetch.requestPaused') {
      const q = m.params.request;
      if (q.method === 'OPTIONS') { send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 204, responseHeaders: CORS }); return; }
      const [code, body] = handle(q.method, q.url, q.headers, q.postData);
      send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: code, responseHeaders: CORS, body: Buffer.from(body == null ? '' : JSON.stringify(body)).toString('base64') });
    }
    if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: SB + '/*' }, { urlPattern: 'https://ssvquotations.pages.dev/api/*' }] });  /* the Drive check stays on this PC */
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  for (let w = 0; w < 45 && !(await js(`typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);
  const toast = () => js(`(document.querySelector('.toast')||{}).textContent||''`);
  /* The app now ships with SSV's own project built in, so the setup form never shows; point
     this device at the simulated project instead, and give it data — an empty device is
     (deliberately) never backed up. */
  check('built-in project: the card opens on sign-in, not setup', await js(`document.querySelector('#tabs .tab[data-view="settings"]').click(), document.getElementById('cloudSetup').hidden && !document.getElementById('cloudSignIn').hidden`));
  await js(`localStorage.setItem('ssv.cloud.config', JSON.stringify({url:'${SB}', anonKey:'anon-key-for-testing-1234567890'}));window.__oldPage=true`);
  await send('Page.reload');
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);
  await js(`document.querySelector('#tabs .tab[data-view="import"]').click()`); await sleep(800);
  await js(`document.getElementById('btnRunImport').click()`); await sleep(6500);
  await js(`document.querySelector('#tabs .tab[data-view="settings"]').click()`); await sleep(500);
  check('test project in use -> sign-in shown', await js(`document.getElementById('cloudSetup').hidden && !document.getElementById('cloudSignIn').hidden`));

  await js(`document.getElementById('cloudEmail').value='nobody@nowhere.test'; document.getElementById('btnCloudSend').click()`); await sleep(800);
  check('unknown email is told it is not allowed (no sign-up)', /not allowed/.test(await toast()), await toast());
  await js(`document.getElementById('cloudEmail').value='Owner@SSV.test'; document.getElementById('btnCloudSend').click()`); await sleep(800);
  check('allowed email gets a code', !(await js(`document.getElementById('cloudCodeRow').hidden`)) && /code was sent/.test(await toast()));
  await js(`document.getElementById('cloudCode').value='000000'; document.getElementById('btnCloudVerify').click()`); await sleep(800);
  check('wrong code is refused', /did not work/.test(await toast()) && !(await js(`localStorage.getItem('ssv.cloud.session')`)));
  await js(`document.getElementById('cloudCode').value='123456'; document.getElementById('btnCloudVerify').click()`);
  check('right code signs in and backs up at once', await waitFor(async () => backups.length === 1));
  const b1 = backups[0];
  const local = await js(`(()=>{const x=JSON.parse(JSON.stringify(window.__ssvPayloadProbe||null));return x})()`);
  check('backup sent with the signed-in token', b1 && /^acc-/.test(b1.auth));
  const d1 = unpack(b1 && b1.data);
  check('backup data is stored compressed', b1 && b1.data && typeof b1.data._gz === 'string', JSON.stringify(b1.data).length + ' chars stored for ' + (b1 && b1.bytes) + ' bytes of data');
  check('backup data is the Download-backup format', d1 && d1.settings && Array.isArray(d1.quotes) && d1._export && d1._export.app === 'SSV quotations' && !('_meta' in d1), Object.keys(d1 || {}).join(','));
  check('device and counts recorded', b1 && b1.device_id && typeof b1.doc_count === 'number' && b1.bytes > 100 && b1.sha256 && b1.sha256.length === 64);
  check('card shows signed in + last backed up', await waitFor(async () => /Last backed up/.test(await js(`document.getElementById('cloudStatus').textContent`))) && (await js(`document.getElementById('cloudPill').textContent`)) === 'On');

  // no change -> no upload
  await js(`document.getElementById('btnCloudNow').click()`); await sleep(1500);   // forced: uploads even if same
  check('Back up now forces a copy', backups.length === 2);
  const before = backups.length;
  await js(`document.querySelector('#tabs .tab[data-view="home"]').click(); document.querySelector('#tabs .tab[data-view="settings"]').click()`);
  await sleep(6000);
  check('nothing changed -> nothing uploaded', backups.length === before, 'count ' + backups.length);

  // a real edit -> automatic backup a few seconds later
  const oldTerms = await js(`document.getElementById('s_terms').value`);
  await js(`(()=>{const t=document.getElementById('s_terms'); t.value='CLOUD TEST TERMS'; t.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  check('an edit is backed up automatically within ~5s', await waitFor(async () => backups.length === before + 1, 12000));
  check('the new copy contains the edit', JSON.stringify(unpack(backups.at(-1)?.data)?.settings || {}).includes('CLOUD TEST TERMS'));

  // token refresh
  await js(`(()=>{const s=JSON.parse(localStorage.getItem('ssv.cloud.session'));s.expiresAt=Date.now()-1000;localStorage.setItem('ssv.cloud.session',JSON.stringify(s))})()`);
  await js(`document.getElementById('btnCloudNow').click()`);
  check('expired token is refreshed, backup still lands', await waitFor(async () => refreshes === 1 && backups.length === before + 2));

  // list + restore the copy from before the edit
  await js(`document.getElementById('btnCloudList').click()`);
  check('Show backups lists them, newest first', await waitFor(async () => (await js(`document.querySelectorAll('#cloudList tbody tr').length`)) === backups.length));
  const oldestId = 1;
  await js(`document.querySelector('[data-cloud-restore="${oldestId}"]').click()`);
  for (let w = 0; w < 20 && await js(`document.getElementById('deleteConfirmDialog').hidden`); w++) await sleep(100);
  await js(`(()=>{const i=document.getElementById('delConfirmInput');i.value='REPLACE';i.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('delConfirmOk').click();})()`);
  check('restoring an older copy brings the old data back (after the REPLACE confirm)', await waitFor(async () => (await js(`document.getElementById('s_terms').value`)) === oldTerms), 'terms now: ' + (await js(`document.getElementById('s_terms').value`)).slice(0, 30));
  check('the restore itself is then backed up as a new copy', await waitFor(async () => backups.length === before + 3, 12000));

  // a signed-in user who is NOT on the allow-list
  await js(`localStorage.setItem('ssv.cloud.session', JSON.stringify({access:'${issue('stranger@other.test').access_token}',refresh:'x',expiresAt:Date.now()+3600e3,email:'stranger@other.test'}))`);
  await js(`document.getElementById('btnCloudNow').click()`); await sleep(1500);
  check('a user not on the allow-list cannot add backups', /Problem/.test(await js(`document.getElementById('cloudPill').textContent`)) && /row-level security/.test(await js(`document.getElementById('cloudStatus').textContent`)));

  // sign out
  await js(`document.getElementById('btnCloudOut').click()`); await sleep(400);
  check('sign out clears the session and shows sign-in', !(await js(`localStorage.getItem('ssv.cloud.session')`)) && !(await js(`document.getElementById('cloudSignIn').hidden`)));
  const n = backups.length;
  await js(`(()=>{const t=document.getElementById('s_terms'); t.value='AFTER SIGN OUT'; t.dispatchEvent(new Event('input',{bubbles:true}))})()`); await sleep(6000);
  check('signed out -> no uploads', backups.length === n);
  check('the app never tried to delete or change a backup', !calls.some((c) => /^(DELETE|PATCH)/.test(c)));

  /* 2026-12-13: newer, plainly-safe work from another device comes in by itself at start-up */
  const mine = unpack(backups.at(-1).data);
  const theirs = JSON.parse(JSON.stringify(mine));
  theirs._export = Object.assign({}, theirs._export, { at: new Date().toISOString(), device: { deviceId: 'other-device-1', deviceLabel: 'Office PC' } });
  theirs.quotes = (theirs.quotes || []).concat([{
    id: 'from-office-1', number: 'SER/901/26-27', docType: 'INVOICE', layout: 'A', committed: true, status: 'issued', date: new Date().toISOString().slice(0, 10),
    customer: { name: 'OFFICE PC CUSTOMER', address: 'Hyderabad', pin: '', state: 'Telangana', phone: '', gstin: '', contact: '', email: '' },
    lines: [{ id: 'l1', description: 'WORK DONE AT OFFICE', qty: 1, unit: 'Nos', unitPrice: 1000, hsn: '9987', discountPct: 0, taxable: true, rateExpr: '', sectionHeading: false, amountOverride: null }],
    tax1: { on: true, label: 'CGST', rate: 9 }, tax2: { on: true, label: 'SGST', rate: 9 }, shipping: {}, shipSame: true, payments: [],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deviceId: 'other-device-1'
  }]);
  backups.push({ id: backups.length + 1, created_at: new Date(Date.now() + 60000).toISOString(), user_email: 'owner@ssv.test', device_id: 'other-device-1',
    device_label: 'Office PC', doc_count: theirs.quotes.length, bytes: 1, data: theirs });
  await js(`localStorage.setItem('ssv.cloud.session', JSON.stringify({access:'${issue('owner@ssv.test').access_token}',refresh:'x',expiresAt:Date.now()+3600e3,email:'owner@ssv.test'})); window.__oldPage=true`);
  await send('Page.reload');
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  check('newer work from another device is brought in by itself', await waitFor(() => js(`SSVStore.loadAll().then(d=>d.quotes.some(q=>q.number==='SER/901/26-27'))`), 15000));
  check('…and says so', await waitFor(async () => /Brought in the newer work from Office PC — 1 new document/.test(await toast()), 5000), await toast());
  check('…with no pre-merge file download and no banner left to press', await js(`document.getElementById('homeCloud').hidden !== false`));
  check('no script errors', errors.length === 0, errors.join(' | '));
  // put the terms back the way they were for the person using this browser profile (throwaway profile anyway)
} catch (e) { fail++; console.log('FAIL harness: ' + e.message); }
finally { console.log(`\n${pass} passed, ${fail} failed`); edge.kill(); }
