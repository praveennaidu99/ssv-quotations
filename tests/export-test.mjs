// Simple editor + PDF / Word / WhatsApp share + first-visit card.
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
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

  // 3. PDF
  await click(`document.getElementById('btnPdf')`);
  const pdf = await waitFile(/\.pdf$/);
  ok('PDF downloaded', !!pdf, pdf || '');
  if (pdf) {
    const b = fs.readFileSync(path.join(dl, pdf));
    const n = (b.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
    ok('PDF has the same page count as the preview', String(n) === pages.replace(/\D/g, ''), n + ' PDF pages, preview says ' + pages + ', ' + (b.length / 1024 | 0) + ' KB');
    ok('file is named after the document', /^Quotation QTN-\d+-\d\d-\d\d /.test(pdf), pdf);
  }
  // 4. Word
  await click(`document.getElementById('btnWord')`);
  const doc = await waitFile(/\.doc$/);
  ok('Word file downloaded', !!doc, doc || '');
  if (doc) { const t = fs.readFileSync(path.join(dl, doc), 'latin1'); ok('Word file carries the page and the images', t.includes('multipart/related') && (t.match(/Content-Type: image\//g) || []).length >= 1, (t.length / 1024 | 0) + ' KB, ' + (t.match(/Content-Type: image\//g) || []).length + ' images'); }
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
  ok('no script errors', errors.length === 0, errors.slice(0, 3).join(' || '));
} catch (e) { fail++; console.log('FAIL (crash)', e.message, errors.slice(0, 3)); }
finally { console.log(`\n${pass} passed, ${fail} failed`); edge.kill(); }
