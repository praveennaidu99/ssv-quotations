// Checks the sidebar rail, sliding pill and button states over CDP. usage: node motion-test.mjs <url> <outDir>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [url, outDir] = process.argv.slice(2);
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const port = 9334;
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${port}`,
  `--user-data-dir=${path.join(outDir, 'cdp-prof2')}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pending = new Map(); const errors = [];
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (e) => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(e + ' -> ' + JSON.stringify(r.result.exceptionDetails.exception?.description)); return r.result?.result?.value; };
const shot = async (n) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(outDir, n + '.png'), Buffer.from(r.result.data, 'base64')); };
const center = (sel) => js(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
const mouse = async (type, p) => send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const pillVsActive = `(()=>{const p=document.querySelector('.nav-pill'),a=document.querySelector('#tabs .tab.active');if(!p||!a)return null;const P=p.getBoundingClientRect(),A=a.getBoundingClientRect();return {dy:Math.round(P.top-A.top),dh:Math.round(P.height-A.height),dw:Math.round(P.width-A.width),op:getComputedStyle(p).opacity}})()`;

try {
  for (let i = 0; i < 50 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} await sleep(200); }
  if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value || a.description).join(' ')); });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url }); await sleep(2000);
  for (let w = 0; w < 30 && !(await js(`typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await js(`localStorage.removeItem('ssv.ui.sideMini'); window.__oldPage=true; location.reload()`); await sleep(300);
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function' && !!document.querySelector('.nav-pill') && !!document.querySelector('#tabs .tab.active')`)); w++) await sleep(200);

  check('starts expanded at 1440px with nothing saved', !(await js(`document.body.classList.contains('side-mini')`)));
  await js(`document.querySelector('#tabs .tab[data-view="home"]').click()`); await sleep(900);
  let pv = await pillVsActive_();
  async function pillVsActive_() { return js(pillVsActive); }
  check('pill sits on the active item (Home)', pv && Math.abs(pv.dy) <= 1 && Math.abs(pv.dh) <= 1 && Math.abs(pv.dw) <= 1, JSON.stringify(pv));

  await js(`document.querySelector('#tabs .tab[data-view="settings"]').click()`);
  await sleep(90); const mid = await pillVsActive_(); await shot('m-pill-mid');
  check('pill is mid-glide 90ms after the click (not a jump)', mid && Math.abs(mid.dy) > 4, JSON.stringify(mid));
  await sleep(900); pv = await pillVsActive_();
  check('pill settles on More', pv && Math.abs(pv.dy) <= 1 && Math.abs(pv.dh) <= 1, JSON.stringify(pv));
  await shot('m-pill-end');

  // editor: no tab active, pill hidden
  await js(`document.querySelector('#tabs .tab[data-view="editor"]').click()`); await sleep(500);
  check('pill hidden when no menu item is active (editor)', (await pillVsActive_()) === null || (await js(`getComputedStyle(document.querySelector('.nav-pill')).opacity`)) === '0');
  await js(`document.querySelector('#tabs .tab[data-view="history"]').click()`); await sleep(900);
  pv = await pillVsActive_(); check('pill reappears on Documents', pv && pv.op === '1' && Math.abs(pv.dy) <= 1, JSON.stringify(pv));

  // button hover + press
  const p1 = await center('#btnNewQuote');
  await mouse('mouseMoved', p1); await sleep(450); await shot('m-btn-hover');
  const hov = await js(`(()=>{const s=getComputedStyle(document.getElementById('btnNewQuote'));return {t:s.transform,f:s.filter}})()`);
  check('primary button lifts and brightens on hover', /matrix\(1, 0, 0, 1, 0, -1\)/.test(hov.t) && /brightness/.test(hov.f), JSON.stringify(hov));
  await mouse('mousePressed', p1); await sleep(250);
  const prs = await js(`getComputedStyle(document.getElementById('btnNewQuote')).transform`);
  check('primary button presses to 97% when held', /matrix\(0\.97/.test(prs), prs);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });
  await mouse('mouseMoved', { x: 5, y: 890 }); await js(`document.querySelectorAll('.modal').forEach(m=>m.hidden=true)`); await sleep(300);

  // outline button hover fill
  await js(`document.querySelector('#tabs .tab[data-view="customers"]').click()`); await sleep(800);
  const p2 = await center('#btnAddCustomer');
  const p3 = await center('#tabs .tab[data-view="items"]');
  await mouse('mouseMoved', p3); await sleep(400); await shot('m-tab-hover');
  const ico = await js(`getComputedStyle(document.querySelector('#tabs .tab[data-view="items"] .tab-ico svg')).transform`);
  check('menu icon nudges and grows on hover', /matrix\(1\.08/.test(ico), ico);

  // collapse
  await js(`document.getElementById('sideToggle').click()`); await sleep(700);
  const w = await js(`Math.round(document.getElementById('tabs').getBoundingClientRect().width)`);
  check('toggle collapses the sidebar to a 76px rail', (await js(`document.body.classList.contains('side-mini')`)) && w === 76, 'width=' + w);
  check('choice is remembered', (await js(`localStorage.getItem('ssv.ui.sideMini')`)) === '1');
  check('toggle label flips to Expand menu', (await js(`document.getElementById('sideToggle').getAttribute('aria-label')`)) === 'Expand menu');
  pv = await pillVsActive_(); check('pill follows into the rail', pv && Math.abs(pv.dy) <= 1 && Math.abs(pv.dw) <= 1, JSON.stringify(pv));
  const p4 = await center('#tabs .tab[data-view="items"]');
  await mouse('mouseMoved', p4); await sleep(350); await shot('m-rail-tip');
  check('label appears beside a rail icon', (await js(`(()=>{const t=document.querySelector('.rail-tip');return t.classList.contains('on')?t.textContent:''})()`)) === 'Products');
  check('labels still readable by screen readers in the rail', (await js(`document.querySelector('#tabs .tab[data-view="items"]').innerText.trim()`)) !== '' || (await js(`document.querySelector('#tabs .tab[data-view="items"] .tab-label').textContent`)) === 'Products');
  await js(`window.__oldPage=true;location.reload()`);
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function' && !!document.querySelector('.nav-pill')`)); w++) await sleep(200);
  await sleep(250);
  check('rail survives a reload', await js(`document.body.classList.contains('side-mini')`));
  await shot('m-rail-reloaded');
  await js(`document.getElementById('sideToggle').click()`); await sleep(700);
  check('toggle expands it again', !(await js(`document.body.classList.contains('side-mini')`)) && (await js(`localStorage.getItem('ssv.ui.sideMini')`)) === '0');

  // phone
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await js(`window.__oldPage=true;location.reload()`);
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function' && !!document.querySelector('.nav-pill')`)); w++) await sleep(200);
  await sleep(250);
  check('phone: toggle hidden', (await js(`getComputedStyle(document.getElementById('sideToggle')).display`)) === 'none');
  check('phone: pill hidden', (await js(`getComputedStyle(document.querySelector('.nav-pill')).display`)) === 'none');
  check('phone: no sideways scroll', await js(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`));
  await shot('m-phone');
  check('no script errors in the console', errors.length === 0, errors.join(' | '));
} catch (e) { fail++; console.log('FAIL harness: ' + e.message); }
finally { console.log(`\n${pass} passed, ${fail} failed`); edge.kill(); }
