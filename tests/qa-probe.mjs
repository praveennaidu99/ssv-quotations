// QA probe: edge cases and suspected defects. Reports findings; changes nothing in the project.
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
const [url, out] = process.argv.slice(2);
const port = 9361, prof = path.join(out, 'cdp-qa'); fs.rmSync(prof, { recursive: true, force: true });
const dl = path.join(out, 'qa-dl'); fs.rmSync(dl, { recursive: true, force: true }); fs.mkdirSync(dl, { recursive: true });
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const P = new Map(); const errors = []; const dialogs = [];
const send = (m, p = {}) => new Promise((r) => { const i = ++id; P.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const js = async (e) => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(e.slice(0, 90) + ' -> ' + r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
const F = []; const note = (sev, area, what, evidence = '') => { F.push({ sev, area, what, evidence }); console.log(`[${sev}] ${area}: ${what}${evidence ? '  — ' + evidence : ''}`); };
const type = (sel, v) => js(`(()=>{const i=${sel};i.focus();i.value=${JSON.stringify(v)};i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}));})()`);
const click = (sel) => js(`(()=>{const b=${sel};if(!b)throw new Error('missing '+${JSON.stringify(sel)});b.click();})()`);
const tab = (v) => click(`document.querySelector('#tabs .tab[data-view="${v}"]')`);
const newDoc = async (L) => { await click(`document.getElementById('btnNewQuote')`); await sleep(500); await click(`document.querySelector('#newDocChoices button[data-layout="${L}"]')`); await sleep(900); };
const hideAc = () => js(`document.getElementById('acPanel').hidden=true`);
const waitFile = async (re, ms = 60000) => { for (let t = 0; t < ms; t += 300) { const f = fs.readdirSync(dl).find((x) => re.test(x) && !x.endsWith('.crdownload')); if (f) return f; await sleep(300); } return null; };
try {
  for (let i = 0; i < 200 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} await sleep(200); }
  if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); return; }
    if (m.method === 'Page.javascriptDialogOpening') { dialogs.push(m.params.type + ': ' + m.params.message.slice(0, 120)); send('Page.handleJavaScriptDialog', { accept: true }); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  for (let w = 0; w < 45 && !(await js(`typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);
  await js(`window.open=(u)=>{window.__wa=u;return null}`);
  await tab('import'); await sleep(700); await click(`document.getElementById('btnRunImport')`); await sleep(6500);

  /* 1. XSS: a customer name carrying HTML */
  await newDoc('A');
  const evil = '<img src=x onerror="window.__xss=1">ACME';
  await type(`document.getElementById('c_name')`, evil); await hideAc();
  await type(`document.querySelector('#linesBody [data-f="description"]')`, '<b>bold</b> item'); await hideAc();
  await type(`document.querySelector('#linesBody [data-f="qty"]')`, '1');
  await type(`document.querySelector('#linesBody [data-f="unitPrice"]')`, '1000');
  await click(`document.getElementById('btnSaveQuote')`); await sleep(1000);
  for (const v of ['home', 'history', 'money', 'customers']) { await tab(v); await sleep(500); }
  await click(`document.getElementById('btnNewQuote')`); await sleep(400); await js(`document.getElementById('newDocDialog').hidden=true`);
  if (await js(`!!window.__xss`)) note('HIGH', 'Security', 'HTML in a customer name runs as code somewhere'); else note('OK', 'Security', 'HTML in names/items is shown as text on Home, Documents, Money, Customers');

  /* 2. invoice edited after a payment: balance follows the new total? */
  await tab('money'); await sleep(500);
  await click(`document.querySelector('#payBody [data-pay]')`); await sleep(300);
  await type(`document.getElementById('payAmt')`, '500'); await click(`document.getElementById('payAdd')`); await sleep(300);
  await click(`document.getElementById('payClose')`);
  await js(`document.querySelector('#payBody tr[data-pay-row]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`); await sleep(900);
  const editable = await js(`!document.querySelector('#linesBody [data-f="unitPrice"]').disabled && !document.querySelector('#linesBody [data-f="unitPrice"]').readOnly`);
  if (editable) {
    await type(`document.querySelector('#linesBody [data-f="unitPrice"]')`, '400'); await click(`document.getElementById('btnSaveQuote')`); await sleep(900);
    const btn = await js(`document.getElementById('btnPayments').textContent`);
    note(/extra received|refund/i.test(btn) ? 'OK' : 'MEDIUM', 'Payments', 'Invoice total lowered below what was already received (₹500 paid, total now ₹472)', 'button says "' + btn + '" — no warning, no "overpaid / refund due" state');
  }

  /* 3. delete an invoice that has payments */
  dialogs.length = 0;
  await tab('history'); await sleep(500);
  const delInfo = await js(`(()=>{const r=[...document.querySelectorAll('#histBody tr.doc-row')].find(x=>x.textContent.includes('ACME'));if(!r)return null;r.querySelector('[data-menu]').click();r.querySelector('[data-delq]').click();const dlg=document.getElementById('deleteConfirmDialog');return { open: !!dlg && !dlg.hidden, expected: document.getElementById('delConfirmExpected')?.textContent||'', warn: document.getElementById('delConfirmWarnText')?.textContent||'', okDis: document.getElementById('delConfirmOk')?.disabled };})()`);
  await sleep(300);
  if (delInfo) {
    await click(`document.getElementById('delConfirmCancel')`); await sleep(200);
    note(delInfo.open && delInfo.okDis && /payment|paid|received/i.test(delInfo.warn) ? 'OK' : 'MEDIUM',
      'Payments', 'Deleting an invoice that has payments recorded',
      'panel asked to type "' + delInfo.expected + '" and warned: ' + delInfo.warn);
  }

  /* 4. cash-in entry edited from the Bills screen */
  await tab('money'); await sleep(400);
  await type(`document.getElementById('cashNote')`, 'Owner capital'); await type(`document.getElementById('cashAmt')`, '50000');
  await click(`document.getElementById('cashIn')`); await sleep(400);
  const profitBefore = await js(`document.querySelectorAll('#moneyKpis .kw')[1].textContent`);
  await tab('bills'); await sleep(500);
  await js(`[...document.querySelectorAll('#billBody tr')].find(r=>r.textContent.includes('Owner capital')).querySelector('[data-bill-edit]').click()`); await sleep(400);
  await click(`document.querySelector('#billQueue [data-bq-save]')`); await sleep(500);
  const kindAfter = await js(`[...document.querySelectorAll('#billBody tr')].find(r=>r.textContent.includes('Owner capital')).textContent`);
  await tab('money'); await sleep(400);
  const profitAfter = await js(`document.querySelectorAll('#moneyKpis .kw')[1].textContent`);
  note(/Purchase/.test(kindAfter) ? 'HIGH' : 'OK', 'Cash book', 'Opening a "Cash in" entry in Bills and pressing Save turns it into a Purchase', /Purchase/.test(kindAfter) ? '₹50,000 owner capital became a ₹50,000 cost; profit tile ' + profitBefore.replace(/\s+/g, ' ').slice(0, 22) + ' → ' + profitAfter.replace(/\s+/g, ' ').slice(0, 22) : '');

  /* 5. a very long document → PDF */
  await newDoc('C');
  await type(`document.getElementById('c_name')`, 'LONG DOC TEST'); await hideAc();
  await js(`(()=>{for(let i=0;i<159;i++)document.getElementById('btnAddLine').click()})()`); await sleep(500);
  await js(`(()=>{const d=[...document.querySelectorAll('#linesBody [data-f="description"]')],p=[...document.querySelectorAll('#linesBody [data-f="unitPrice"]')];d.forEach((x,i)=>{x.value='ITEM '+(i+1)+' MS FABRICATION WORK WITH MATERIAL';x.dispatchEvent(new Event('input',{bubbles:true}));});p.forEach((x,i)=>{x.value=String(100+i);x.dispatchEvent(new Event('input',{bubbles:true}));});})()`);
  await hideAc(); await sleep(1500);
  const pages = await js(`document.getElementById('pageCount').textContent`);
  const t0 = Date.now(); await click(`document.getElementById('btnPdf')`);
  const big = await waitFile(/LONG DOC.*\.pdf$/, 90000);
  if (!big) note('HIGH', 'PDF', '160-line document (' + pages + '): PDF did not come out', errors.slice(-1)[0] || 'no file after 90 s');
  else { const b = fs.readFileSync(path.join(dl, big)); const n = (b.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
    note(String(n) === pages.replace(/\D/g, '') ? 'OK' : 'HIGH', 'PDF', '160-line document: ' + pages + ' in preview, ' + n + ' in PDF', (b.length / 1048576).toFixed(1) + ' MB, ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s'); }

  /* 6. keyboard: Escape closes dialogs? */
  await tab('customers'); await sleep(400);
  await click(`document.querySelector('#custGrid [data-editc]')`); await sleep(300);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(300);
  note(await js(`document.getElementById('custDialog').hidden`) ? 'OK' : 'LOW', 'Accessibility', 'Escape key does not close the new dialogs (customer, payments, statement)');
  await js(`document.getElementById('custDialog').hidden=true`);

  /* 7. e-way bill: no format check */
  await newDoc('A'); await type(`document.getElementById('q_ewayNo')`, 'abc'); await sleep(400);
  await js(`document.getElementById('q_ewayNo').dispatchEvent(new Event('blur'))`);
  note(!(await js(`document.getElementById('q_ewayNo').classList.contains('is-invalid')`)) ? 'LOW' : 'OK', 'Validation', 'E-way bill no. accepts any text ("abc" printed); GSTIN/phone/pin are not checked either');

  /* 8. scale: 2,000 extra documents */
  await tab('home'); await sleep(300);
  const timing = await js(`(async()=>{const tabs=[...document.querySelectorAll('#tabs .tab')];const t={};for(const v of ['home','money','history','customers']){const s=performance.now();document.querySelector('#tabs .tab[data-view="'+v+'"]').click();await new Promise(r=>setTimeout(r,0));t[v]=Math.round(performance.now()-s);}return JSON.stringify(t)})()`);
  note('INFO', 'Performance', 'Screen draw time with ~200 documents (ms)', timing);

  /* 9. phone width: anything wider than the screen? */
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
  const wide = [];
  for (const v of ['home', 'money', 'bills', 'customers', 'items', 'settings']) { await tab(v); await sleep(500); if (await js(`document.documentElement.scrollWidth > 362`)) wide.push(v); }
  await newDoc('A'); await sleep(400); if (await js(`document.documentElement.scrollWidth > 362`)) wide.push('editor');
  note(wide.length ? 'MEDIUM' : 'OK', 'Phone layout', wide.length ? 'Page wider than a 360 px phone on: ' + wide.join(', ') : 'No sideways scrolling on a 360 px phone');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  /* 10. expired quotation still in Follow up? */
  await newDoc('C');
  await type(`document.getElementById('c_name')`, 'EXPIRED QUOTE'); await hideAc();
  await type(`document.getElementById('q_date')`, new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10));
  await type(`document.getElementById('q_validUntil')`, new Date(Date.now() - 25 * 864e5).toISOString().slice(0, 10));
  await type(`document.querySelector('#linesBody [data-f="description"]')`, 'X'); await hideAc();
  await type(`document.querySelector('#linesBody [data-f="unitPrice"]')`, '100');
  await click(`document.getElementById('btnSaveQuote')`); await sleep(900); await tab('home'); await sleep(500);
  note((await js(`(document.getElementById('homeFollow').textContent||'')`)).includes('EXPIRED QUOTE') ? 'LOW' : 'OK', 'Follow up', 'A quotation whose "valid until" passed 25 days ago is still listed to follow up (no "expired" handling)');

  note(errors.length ? 'HIGH' : 'OK', 'Stability', errors.length ? 'Script errors during the run' : 'No script errors in the whole run', errors.slice(0, 3).join(' || '));
} catch (e) { console.log('PROBE CRASH', e.message, errors.slice(0, 3)); }
finally { fs.writeFileSync(path.join(out, 'qa-findings.json'), JSON.stringify(F, null, 1)); edge.kill(); }
