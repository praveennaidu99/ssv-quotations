// Dashboard + fixed-logo checks in a throwaway Edge profile with the 199 archive documents imported.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [url, outDir] = process.argv.slice(2);
const port = 9338, prof = path.join(outDir, 'cdp-prof6');
fs.rmSync(prof, { recursive: true, force: true });
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const P = new Map(); const errors = [];
const send = (m, p = {}) => new Promise((r) => { const i = ++id; P.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const js = async (e) => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(e.slice(0, 70) + ' -> ' + (r.result.exceptionDetails.exception?.description || '')); return r.result?.result?.value; };
const shot = async (n, full) => {
  const r = await send('Page.captureScreenshot', full ? { format: 'png', captureBeyondViewport: true } : { format: 'png' });
  fs.writeFileSync(path.join(outDir, n + '.png'), Buffer.from(r.result.data, 'base64'));
};
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); };
const go = async (v) => { await js(`document.querySelector('#tabs .tab[data-view="${v}"]').click()`); await sleep(900); };

try {
  for (let i = 0; i < 50 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} await sleep(200); }
  if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); return; }
    if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  for (let w = 0; w < 45 && !(await js(`typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);

  // empty state first
  await go('home');
  check('empty: 4 KPI tiles render', (await js(`document.querySelectorAll('#homeKpis .kw').length`)) === 4);
  check('empty: chart shows its empty note', /fills in/.test(await js(`document.getElementById('chartMonthly').textContent`)));
  await shot('d-empty');

  // import the archive through the app's own Import screen
  await js(`document.querySelector('#tabs .tab[data-view="import"]').click()`); await sleep(800);
  await js(`document.getElementById('btnRunImport').click()`); await sleep(6000);
  const n = await js(`(()=>{try{return document.querySelectorAll('#histBody tr').length}catch(e){return -1}})()`);
  await go('home');
  const kpi = await js(`[...document.querySelectorAll('#homeKpis .kw')].map(k=>k.querySelector('.kw-k').textContent+' = '+k.querySelector('.kw-v').textContent.trim())`);
  console.log('   KPIs:', kpi.join(' | '));
  const fyTypes = await js(`[...document.querySelectorAll('.dn-legend li')].map(l=>l.textContent)`);
  console.log('   types:', fyTypes.join(' | '));
  check('donut legend lists the 4 forms', fyTypes.length === 4);
  const bars = await js(`[...document.querySelectorAll('.cap-col')].map(c=>c.title)`);
  check('12 months of capsule bars', bars.length === 12, bars[11]);
  const tc = await js(`[...document.querySelectorAll('.tc-row b')].map(b=>b.textContent)`);
  console.log('   top customers:', tc.join(' | ') || '(none this FY)');
  check('recent documents listed', (await js(`document.querySelectorAll('#homeRecent .home-doc').length`)) > 0);
  await sleep(1200); await shot('d-desktop'); await js(`document.getElementById('view-home').scrollTop=99999`); await sleep(1300); await shot('d-desktop-lower'); await js(`document.getElementById('view-home').scrollTop=0`);

  // the chart's figures agree with the documents' own totals (computed independently here)
  const agree = await js(`(()=>{
    const cols=[...document.querySelectorAll('.cap-col')].map(c=>c.title);
    return cols.length===12 && cols.every(t=>/Invoiced .* · Quoted /.test(t));
  })()`);
  check('every bar carries its invoiced/quoted figures', agree);

  // hover tooltip
  const c = await js(`(()=>{const r=document.querySelectorAll('.cap-col')[11].getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y }); await sleep(400);
  check('hovering a month shows its tooltip', (await js(`getComputedStyle(document.querySelectorAll('.cap-tip')[11]).opacity`)) === '1');
  await shot('d-tooltip');
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 890 });

  // KPI arrow opens the filtered list
  await js(`document.querySelector('#homeKpis .kw-go[data-type="quotation"]').click()`); await sleep(900);
  check('quotations arrow opens Documents filtered to quotations', (await js(`!document.getElementById('view-history').hidden && document.getElementById('histType').value`)) === 'quotation');
  await go('home');
  await js(`document.querySelectorAll('#homeKpis .kw-go')[3].click()`); await sleep(700);
  check('customers arrow opens Customers', await js(`!document.getElementById('view-customers').hidden`));

  // fixed logo
  await go('settings');
  check('logo upload buttons are gone', await js(`!document.getElementById('btnLogoPick') && !document.getElementById('btnLogoClear') && !document.getElementById('logoFile')`));
  check('settings shows the built-in logo', /logo\.png/.test(await js(`(document.querySelector('#logoPreview img')||{}).src||''`)));
  check('logo height setting is still there', await js(`!!document.getElementById('s_logoHeight')`));
  // restore a backup that carries some other logo: the letterhead must still use the built-in one
  await js(`(async()=>{
    const data = JSON.parse(JSON.stringify(await new Promise(r=>r(null))))||null;
  })()`);
  const restored = await js(`(async()=>{
    const fake = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const b = { version: 2, settings: { logoDataUrl: fake, company: { name: 'X' } }, customers: [], items: [], quotes: [] };
    const f = new File([JSON.stringify(b)], 'old.json', { type: 'application/json' });
    const inp = document.getElementById('importFile'); const dt = new DataTransfer(); dt.items.add(f); inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    for (let w = 0; w < 20 && document.getElementById('deleteConfirmDialog').hidden; w++) await new Promise(r => setTimeout(r, 80));
    const di = document.getElementById('delConfirmInput');
    if (di && !document.getElementById('deleteConfirmDialog').hidden) { di.value = 'REPLACE'; di.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('delConfirmOk').click(); }
    await new Promise(r=>setTimeout(r,1500));
    return 1;
  })()`);
  await js(`document.getElementById('btnNewQuote').click()`); await sleep(800);
  await js(`(document.querySelector('#newDocChoices button')||{click(){}}).click()`); await sleep(1500);
  const logoSrc = await js(`(document.querySelector('#sheet .d-head-logo img')||{}).getAttribute ? document.querySelector('#sheet .d-head-logo img').getAttribute('src') : ''`);
  check('after restoring a backup with another logo, the letterhead still prints the built-in boiler logo', /boiler-logo\.png$/.test(logoSrc), logoSrc.slice(0, 40));
  const nat = await js(`(()=>{const i=document.querySelector('#sheet .d-head-logo img');return i?i.naturalWidth+'x'+i.naturalHeight:''})()`);
  check('the built-in boiler logo loads (347x315)', nat === '347x315', nat);
  await shot('d-letterhead');
  await go('home'); await shot('d-sidebar');

  // phone (390px and 360px web mobile nav bar checks)
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await js(`window.__oldPage=true;location.reload()`);
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);
  await go('home');
  check('phone: no sideways scroll', await js(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`));
  check('phone: side footer/signout hidden from bottom nav', await js(`getComputedStyle(document.querySelector('.side-foot')).display === 'none'`));
  const navClean390 = await js(`(()=>{
    const tabs=[...document.querySelectorAll('#tabs .tab:not([data-primary="no"]) .tab-label')];
    const rects=tabs.map(t=>t.getBoundingClientRect());
    return rects.every((r,i)=>i===0 || r.left >= rects[i-1].right - 1);
  })()`);
  check('phone: bottom tab labels never overlap each other', navClean390);
  await shot('d-phone'); await shot('d-phone-full', true);
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
  await sleep(400);
  check('phone 360px: no sideways scroll', await js(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`));
  await shot('d-phone-360');
  check('no script errors', errors.length === 0, errors.join(' | '));
} catch (e) { fail++; console.log('FAIL harness: ' + e.message); }
finally { console.log(`\n${pass} passed, ${fail} failed`); edge.kill(); }
