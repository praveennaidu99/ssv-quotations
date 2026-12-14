// The "Google Drive copy" part of More → Cloud backup, in Edge, with the server and Google's
// sign-in window simulated (requests intercepted over CDP). node tests/drive-ui-test.mjs <url> <outDir>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [url, outDir] = process.argv.slice(2);
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const port = 9347, SB = 'https://test.supabase.co', API = 'https://ssvquotations.pages.dev/api/drive/';
const prof = path.join(outDir, 'cdp-prof-drive'); fs.rmSync(prof, { recursive: true, force: true });
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pending = new Map(); const errors = [];
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (e) => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(e.slice(0, 80) + ' -> ' + (r.result.exceptionDetails.exception?.description || '')); return r.result?.result?.value; };
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); };
const waitFor = async (cond, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await cond()) return true; await sleep(150); } return false; };

/* ---- the simulated server ---- */
let configured = true, link = null, calls = [], backupCount = 0, nextBackupError = '';
function drive(method, action, body) {
  calls.push(action);
  if (action === 'status') return [200, { configured, clientId: configured ? 'cid.apps.googleusercontent.com' : '', status: link }];
  if (action === 'connect') { if (body.code !== 'CODE-FROM-GOOGLE') return [502, { error: 'bad code' }]; link = { connected: true, google_email: 'owner@gmail.com', last_backup_at: null }; return [200, { ok: true, google_email: 'owner@gmail.com' }]; }
  if (action === 'backup') {
    if (nextBackupError) { const e = nextBackupError; nextBackupError = ''; link.last_error = e; return [502, { error: e, revoked: true }]; }
    backupCount++; link.last_backup_at = new Date().toISOString(); link.last_file = 'ssv-backup-2026-12-13_0915.json.gz'; link.last_error = null;
    return [200, { ok: true, name: link.last_file }];
  }
  if (action === 'disconnect') { link = null; return [200, { ok: true }]; }
  return [404, {}];
}
/* Google's sign-in script, faked: requestCode() answers with a code, like the real pop-up after "Allow" */
const FAKE_GSI = `window.google={accounts:{oauth2:{initCodeClient:(c)=>({requestCode:()=>{window.__gsiScope=c.scope;window.__gsiClient=c.client_id;setTimeout(()=>c.callback({code:'CODE-FROM-GOOGLE'}),50)}})}}};`;
const HDR = [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: 'apikey, authorization, content-type, prefer' },
  { name: 'Access-Control-Allow-Methods', value: 'GET, POST, OPTIONS' }, { name: 'Content-Type', value: 'application/json' }];

try {
  for (let i = 0; i < 50 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} await sleep(200); }
  if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', async (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Fetch.requestPaused') {
      const q = m.params.request, rid = m.params.requestId;
      const reply = (code, body, hdr = HDR) => send('Fetch.fulfillRequest', { requestId: rid, responseCode: code, responseHeaders: hdr, body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)).toString('base64') });
      if (q.method === 'OPTIONS') return send('Fetch.fulfillRequest', { requestId: rid, responseCode: 204, responseHeaders: HDR });
      if (q.url.startsWith('https://accounts.google.com/gsi/client')) return reply(200, FAKE_GSI, [{ name: 'Content-Type', value: 'text/javascript' }]);
      if (q.url.startsWith(API)) {
        if (!/Bearer good-token/.test(q.headers.Authorization || '')) return reply(401, { error: 'Sign in first' });
        const [c, b] = drive(q.method, q.url.slice(API.length), q.postData ? JSON.parse(q.postData) : {});
        return reply(c, b);
      }
      if (q.url.startsWith(SB + '/rest/v1/backups')) return reply(q.method === 'POST' ? 201 : 200, q.method === 'POST' ? '' : []);
      return reply(404, {});
    }
    if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: SB + '/*' }, { urlPattern: API + '*' }, { urlPattern: 'https://accounts.google.com/*' }] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  for (let w = 0; w < 45 && !(await js(`typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await js(`localStorage.setItem('ssv.cloud.config', JSON.stringify({url:'${SB}', anonKey:'anon-key-for-testing-1234567890'}));
    localStorage.setItem('ssv.cloud.session', JSON.stringify({access:'good-token',refresh:'r',expiresAt:Date.now()+3600e3,email:'owner@ssv.test'}));
    localStorage.removeItem('ssv.drive'); window.__oldPage=true`);
  await send('Page.reload');
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await js(`document.querySelector('#tabs .tab[data-view="settings"]').click()`);
  const txt = () => js(`document.getElementById('driveStatus').textContent`);
  const shown = (b) => js(`!document.getElementById('${b}').hidden`);
  const toast = () => js(`(document.querySelector('.toast')||{}).textContent||''`);

  check('the Drive part shows inside the signed-in cloud card', await js(`!document.getElementById('cloudOn').hidden && !!document.getElementById('driveBox')`));
  check('it asks the server for the Drive status by itself', await waitFor(async () => /automatically/.test(await txt())), await txt());
  check('not connected: offers "Connect Google Drive" only', (await shown('btnDriveConnect')) && !(await shown('btnDriveNow')) && !(await shown('btnDriveOff')));

  await js(`document.getElementById('btnDriveConnect').click()`);
  check('connect: Google is asked for drive.file only, with the server\'s client id',
    await waitFor(() => js(`window.__gsiScope === 'https://www.googleapis.com/auth/drive.file' && window.__gsiClient === 'cid.apps.googleusercontent.com'`)));
  check('connect: the code goes to the server and the first copy is made', await waitFor(() => Promise.resolve(backupCount === 1)), calls.join(','));
  check('after connecting: shows the account and the last copy', await waitFor(async () => /owner@gmail\.com/.test(await txt()) && /Last copy/.test(await txt())), await txt());
  check('after connecting: "Copy to Drive now" and "Disconnect" appear, Connect hides',
    (await shown('btnDriveNow')) && (await shown('btnDriveOff')) && !(await shown('btnDriveConnect')));

  await js(`document.getElementById('btnDriveNow').click()`);
  check('"Copy to Drive now" makes another copy and says so', await waitFor(async () => backupCount === 2 && /Copied to Google Drive/.test(await toast())), await toast());

  /* automatic: a copy happens only when a day has passed */
  const before = backupCount;
  await js(`window.__ssvDrive.maybe()`); await sleep(600);
  check('automatic copy does NOT repeat within the same day', backupCount === before);
  link.last_backup_at = new Date(Date.now() - 25 * 3600e3).toISOString();
  await js(`(()=>{const d=JSON.parse(localStorage.getItem('ssv.drive'));d.at=0;localStorage.setItem('ssv.drive',JSON.stringify(d));window.__ssvDrive.state.info=d;})()`);
  await js(`window.__ssvDrive.maybe()`);
  check('automatic copy happens when the last one is over a day old', await waitFor(() => Promise.resolve(backupCount === before + 1)));

  nextBackupError = 'Google Drive permission was removed or expired — press "Connect Google Drive" again.';
  await js(`document.getElementById('btnDriveNow').click()`);
  check('permission removed: the message is shown in red', await waitFor(() => js(`document.getElementById('driveStatus').classList.contains('is-warn')`)), await txt());
  check('permission removed: a "Reconnect Google Drive" button appears', await waitFor(async () => (await shown('btnDriveConnect')) && /Reconnect/.test(await js(`document.getElementById('btnDriveConnect').textContent`))));

  await js(`document.getElementById('btnDriveOff').click()`);
  check('disconnect: back to "Connect Google Drive"', await waitFor(async () => (await shown('btnDriveConnect')) && !(await shown('btnDriveNow'))), calls.slice(-3).join(','));

  configured = false;
  await js(`(()=>{const d=JSON.parse(localStorage.getItem('ssv.drive'));d.at=0;window.__ssvDrive.state.info=d;window.__ssvDrive.render();})()`);
  check('server not set up: says so plainly and hides the buttons', await waitFor(async () => /Not set up on the server/.test(await txt()) && !(await shown('btnDriveConnect'))), await txt());

  check('no script errors', errors.length === 0, errors.join(' | ').slice(0, 300));
} catch (err) { fail++; console.log('FAIL crashed', err.stack); }
finally { edge.kill(); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
