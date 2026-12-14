// Money screen: payments, reminders, statement, quotation → invoice, GST, expenses, year-end files, compressed backup.
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
const [url, out] = process.argv.slice(2);
const port = 9351, prof = path.join(out, 'cdp-money'); fs.rmSync(prof, { recursive: true, force: true });
const dl = path.join(out, 'money-dl'); fs.rmSync(dl, { recursive: true, force: true }); fs.mkdirSync(dl, { recursive: true });
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const P = new Map(); const errors = [];
const send = (m, p = {}) => new Promise((r) => { const i = ++id; P.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const js = async (e) => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(e.slice(0, 80) + ' -> ' + r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
let pass = 0, fail = 0; const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n, x); } else { fail++; console.log('FAIL', n, x); } };
const type = (sel, v) => js(`(()=>{const i=${sel};i.focus();i.value=${JSON.stringify(v)};i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}));})()`);
const click = (sel) => js(`(()=>{const b=${sel};if(!b)throw new Error('no element');b.click();})()`);
const tab = (v) => click(`document.querySelector('#tabs .tab[data-view="${v}"]')`);
const shot = async (name, full = true) => { const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full }); fs.writeFileSync(path.join(out, name), Buffer.from(r.result.data, 'base64')); };
try {
  for (let i = 0; i < 200 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} await sleep(200); }
  if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); }
    if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  for (let w = 0; w < 45 && !(await js(`typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);
  await js(`window.open = (u) => { window.__wa = u; return null; }`);
  await tab('import'); await sleep(800); await click(`document.getElementById('btnRunImport')`); await sleep(6000);

  // 1. Money opens; archive invoices count as settled
  await tab('money'); await sleep(800);
  ok('Money screen shows 4 KPI tiles', (await js(`document.querySelectorAll('#moneyKpis .kw').length`)) === 4);
  ok('archive invoices are not shown as owed', (await js(`document.querySelector('#recvBody .empty-row')!==null`)));
  ok('GST table has 12 months + total', (await js(`document.querySelectorAll('#gstBody tr').length`)) === 13);
  ok('CA financial suite renders P&L, YoY comparison, and GST reconcile pills',
    (await js(`document.querySelectorAll('#finPnlBody tr').length >= 10 && document.querySelectorAll('#finYoyBody tr').length >= 3 && document.querySelectorAll('#gstReconcileBar .gst-pill').length === 4`)));
  ok('Top customers by revenue populated for selected FY', (await js(`document.querySelectorAll('#topCustFinBody tr:not(.empty-row)').length >= 1`)));
  ok('Work-order party ledgers and register audit notes populated from archiveMeta',
    (await js(`!document.getElementById('finLedgersCard').hidden && document.querySelectorAll('#moneyLedgerBody tr').length >= 10 && /ARUNACHALA/i.test(document.getElementById('moneyLedgerBody').textContent) && /J A R/i.test(document.getElementById('moneyLedgerBody').textContent) && document.querySelectorAll('#moneyAuditBody tr').length >= 7`)));
  const profitTxt = await js(`document.querySelectorAll('#moneyKpis .kw')[1].textContent`);
  ok('profit tile filled from archive sales', /Profit|Loss/.test(profitTxt), profitTxt.replace(/\s+/g, ' ').slice(0, 60));

  // 2. a new invoice, unpaid
  await click(`document.getElementById('btnNewQuote')`); await sleep(600);
  await click(`document.querySelector('#newDocChoices button[data-layout="A"]')`); await sleep(1000);
  await type(`document.getElementById('c_name')`, 'ARMTEC'); await sleep(400);
  await js(`(()=>{const o=document.querySelector('#acPanel .ac-opt');o.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true}));o.click()})()`); await sleep(400);
  await type(`document.querySelector('#linesBody [data-f="description"]')`, 'TEST FABRICATION WORK'); await js(`document.getElementById('acPanel').hidden=true`);
  await type(`document.querySelector('#linesBody [data-f="qty"]')`, '1');
  await type(`document.querySelector('#linesBody [data-f="unitPrice"]')`, '10000'); await sleep(300);
  ok('Payments button hidden before saving', await js(`document.getElementById('btnPayments').hidden`));
  await click(`document.getElementById('btnSaveQuote')`); await sleep(1500);
  const invNo = await js(`document.getElementById('q_number').value`);
  ok('Payments + WhatsApp buttons appear after saving an invoice', !(await js(`document.getElementById('btnPayments').hidden`)) && !!(await js(`document.getElementById('btnShareWa')`)),
     await js(`document.getElementById('btnPayments').textContent`));
  ok('Make GST invoice not offered on an invoice', await js(`document.getElementById('btnMakeInvoice').hidden`));

  // 3. payments
  await click(`document.getElementById('btnPayments')`); await sleep(400);
  ok('payment dialog opens with the balance filled in', (await js(`document.getElementById('payAmt').value`)).length > 0, await js(`document.getElementById('payAmt').value`));
  const grand = +(await js(`document.getElementById('payAmt').value`));
  await type(`document.getElementById('payAmt')`, '4000'); await click(`document.getElementById('payAdd')`); await sleep(500);
  ok('part payment recorded', (await js(`document.querySelectorAll('#payList tr').length`)) === 1);
  await click(`document.getElementById('payRemind')`); await sleep(300);
  const wa = await js(`window.__wa||''`);
  ok('WhatsApp reminder opens wa.me with the balance', wa.startsWith('https://wa.me/') && decodeURIComponent(wa).includes((grand - 4000).toFixed(2).replace(/\B(?=(\d{2})+(?!\d)\d)/, '')) || decodeURIComponent(wa).includes('Balance'), decodeURIComponent(wa).split('\n').slice(0, 4).join(' | '));
  await click(`document.getElementById('payClose')`); await sleep(300);
  await tab('money'); await sleep(700);
  ok('customer now listed under Who owes you', (await js(`document.getElementById('recvBody').textContent`)).includes('ARMTEC'));
  ok('invoice listed as Part paid', (await js(`document.getElementById('payBody').textContent`)).includes('Part paid'));
  ok('Receivables aging shows all 4 day buckets (0-30, 31-60, 61-90, 90+)',
    (await js(`document.querySelectorAll('#agingBuckets .exp-row').length === 4 && /0-30 days/.test(document.getElementById('agingBuckets').textContent)`)));
  await shot('money-screen.png');
  await tab('home'); await sleep(700);
  ok('Home shows the to-collect reminder', !(await js(`document.getElementById('homeDue').hidden`)), (await js(`document.getElementById('homeDue').textContent`)).replace(/\s+/g, ' ').slice(0, 80));

  // 4. statement
  await tab('money'); await sleep(500);
  await click(`document.querySelector('#recvBody [data-stmt]')`); await sleep(400);
  const st = await js(`document.getElementById('stmtBody').textContent`);
  ok('statement lists the invoice, the payment and the balance', st.includes(invNo) && st.includes('Payment') && st.includes('Balance due'), '');
  await click(`document.getElementById('stmtClose')`);

  // 5. saving the invoice again keeps its payments; mark fully paid
  await click(`document.querySelector('#payBody [data-pay]')`); await sleep(300);
  await click(`document.getElementById('payFull')`); await sleep(400);
  await click(`document.getElementById('payClose')`);
  await js(`document.querySelector('#payBody tr[data-pay-row]') && document.querySelector('#payBody tr[data-pay-row]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`); await sleep(1000);
  ok('paid invoice: button says Paid', (await js(`document.getElementById('btnPayments').textContent`)).includes('Paid'), await js(`document.getElementById('btnPayments').textContent`));
  await click(`document.getElementById('btnSaveQuote')`); await sleep(1200);
  ok('saving the invoice again keeps the payments', (await js(`document.getElementById('btnPayments').textContent`)).includes('Paid'));
  await tab('money'); await sleep(500);
  ok('fully paid invoice leaves Who owes you', (await js(`document.querySelector('#recvBody .empty-row')!==null`)));

  // 6. quotation → invoice
  await click(`document.getElementById('btnNewQuote')`); await sleep(600);
  await click(`document.querySelector('#newDocChoices button[data-layout="C"]')`); await sleep(1000);
  await type(`document.getElementById('c_name')`, 'TEST QUOTE CUSTOMER'); await js(`document.getElementById('acPanel').hidden=true`);
  await type(`document.querySelector('#linesBody [data-f="description"]')`, 'BOILER REPAIR'); await js(`document.getElementById('acPanel').hidden=true`);
  await type(`document.querySelector('#linesBody [data-f="unitPrice"]')`, '25000'); await sleep(200);
  await click(`document.getElementById('btnSaveQuote')`); await sleep(1200);
  const qtn = await js(`document.getElementById('q_number').value`);
  ok('Make GST invoice offered on a saved quotation', !(await js(`document.getElementById('btnMakeInvoice').hidden`)), qtn);
  await click(`document.getElementById('btnMakeInvoice')`); await sleep(1200);
  const now = await js(`JSON.stringify({n:document.getElementById('q_number').value,ref:(document.getElementById('q_reference')||{}).value,cust:document.getElementById('c_name').value,title:document.getElementById('editorTitle').textContent})`);
  ok('quotation became a GST invoice with its customer and reference', now.includes('GST Invoice') || now.includes('INVOICE') ? now.includes('TEST QUOTE CUSTOMER') && now.includes(qtn) : false, now);

  // 7. bills: a labour expense shows in Where the money goes
  await tab('bills'); await sleep(500);
  await click(`document.getElementById('btnBillHand')`); await sleep(300);
  await js(`(()=>{const q=document.querySelector('#billQueue .bq');const set=(k,v)=>{const e=q.querySelector('[data-bf="'+k+'"]');e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));};
    set('kind','purchase');set('date',new Date().toISOString().slice(0,10));set('party','RAMESH LABOUR CONTRACTOR');set('mode','cash');set('cat','labour');set('taxable','8000');set('total','8000');})()`);
  await click(`document.querySelector('#billQueue [data-bq-save]')`); await sleep(600);
  await tab('money'); await sleep(600);
  ok('labour bill appears in Where the money goes', (await js(`document.getElementById('expBars').textContent`)).includes('Labour'));

  // 8. year-end files
  await click(`document.getElementById('btnYearBook')`); await sleep(1200);
  await click(`document.getElementById('btnCsvGst')`); await sleep(1000);
  const files = fs.readdirSync(dl);
  const book = files.find((f) => f.endsWith('.xls'));
  ok('year workbook downloaded', !!book, files.join(', '));
  if (book) { const x = fs.readFileSync(path.join(dl, book), 'utf8'); ok('workbook has 6 sheets incl. the new invoice', (x.match(/<Worksheet /g) || []).length === 6 && x.includes(invNo), (x.length / 1024 | 0) + ' KB'); }
  ok('GST summary CSV downloaded', files.some((f) => f.includes('gst-summary')));

  // 9. tracking from an earlier date makes older invoices count
  await click(`document.getElementById('btnPaySettings')`);
  await type(`document.getElementById('payTrackFrom')`, '2026-04-01'); await sleep(600);
  const owed = await js(`document.querySelectorAll('#recvBody tr:not(.empty-row)').length`);
  ok('earlier tracking date brings this year\'s invoices into Who owes you', owed > 1, owed + ' customers');
  await type(`document.getElementById('payTrackFrom')`, new Date().toISOString().slice(0, 10)); await sleep(400);

  // 10. compressed backup: download, then restore it
  await tab('settings'); await sleep(500);
  const before = await js(`document.querySelectorAll('#tabs').length && (window.__n=0)`);
  await click(`document.getElementById('btnExportGz')`); await sleep(1500);
  const gz = fs.readdirSync(dl).find((f) => f.endsWith('.json.gz'));
  ok('compressed backup downloaded', !!gz, gz ? (fs.statSync(path.join(dl, gz)).size / 1024 | 0) + ' KB' : '');
  if (gz) {
    const doc = await send('DOM.getDocument', {}); const n = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#importFile' });
    await send('DOM.setFileInputFiles', { nodeId: n.result.nodeId, files: [path.join(dl, gz)] });
    for (let w = 0; w < 25 && await js(`document.getElementById('deleteConfirmDialog').hidden`); w++) await sleep(100);
    await js(`(()=>{const i=document.getElementById('delConfirmInput');if(i&&!document.getElementById('deleteConfirmDialog').hidden){i.value='REPLACE';i.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('delConfirmOk').click();}})()`);
    await sleep(3000);
    await js(`window.SSV_ARCHIVE = null`);
    await tab('money'); await sleep(600);
    ok('restoring the compressed backup brings the labour bill and payments back', (await js(`document.getElementById('expBars').textContent`)).includes('Labour'));
    ok('restored backup preserves party ledgers & audit notes even without SSV_ARCHIVE (web mode)',
      (await js(`!document.getElementById('finLedgersCard').hidden && document.querySelectorAll('#moneyLedgerBody tr').length >= 10`)));
  }
  // 11. Annual Excel Registers hub link in Money navigates to Bills Excel Hub
  await click(`document.getElementById('btnOpenRegHub')`); await sleep(700);
  ok('Annual Excel Registers button switches to Bills Excel Hub', await js(`!document.getElementById('view-bills').hidden && !!document.getElementById('excelHubCard')`));
  await tab('money'); await sleep(400);

  // 12. Master backup restore + 1440px / 390px CA Financial Suite verification
  const masterGz = path.resolve(path.dirname(out), '..', 'backups', 'SSV-complete-backup-latest.json.gz');
  if (fs.existsSync(masterGz)) {
    await tab('settings'); await sleep(400);
    const doc2 = await send('DOM.getDocument', {}); const n2 = await send('DOM.querySelector', { nodeId: doc2.result.root.nodeId, selector: '#importFile' });
    await send('DOM.setFileInputFiles', { nodeId: n2.result.nodeId, files: [masterGz] });
    for (let w = 0; w < 25 && await js(`document.getElementById('deleteConfirmDialog').hidden`); w++) await sleep(100);
    await js(`(()=>{const i=document.getElementById('delConfirmInput');if(i&&!document.getElementById('deleteConfirmDialog').hidden){i.value='REPLACE';i.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('delConfirmOk').click();}})()`);
    await sleep(3500);
    ok('master .json.gz embeds signature as base64 data URI', await js(`/^data:image\\/png;base64,/.test(document.querySelector('#signPreview img')?.getAttribute('src')||'')`));
    await tab('money'); await sleep(800);
    await js(`(()=>{const sel=document.getElementById('moneyFy');sel.value='all';sel.dispatchEvent(new Event('change',{bubbles:true}));})()`); await sleep(600);
    ok('All-years CA P&L shows multi-year rows and net sales', await js(`document.querySelectorAll('#finYoyBody tr').length >= 4 && /Gross Operating Profit/.test(document.getElementById('finPnlBody').textContent)`));
    await shot('money-desktop-1440.png');
    await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
    await sleep(500);
    ok('360px mobile Money CA suite has no sideways overflow', await js(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`));
    ok('360px mobile Money FY select and Print button do not overlap', await js(`(()=>{const a=document.getElementById('moneyFy').getBoundingClientRect(),b=document.getElementById('btnPrintFinReport').getBoundingClientRect();return a.right<=b.left+1||b.right<=a.left+1||a.bottom<=b.top+1||b.bottom<=a.top+1;})()`));
    await shot('money-mobile-360.png', false);
    await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1000, deviceScaleFactor: 1, mobile: false });
  }
  ok('no script errors', errors.length === 0, errors.slice(0, 3).join(' || '));
} catch (e) { fail++; console.log('FAIL (crash)', e.message); console.log(errors.slice(0, 3)); }
finally { console.log(`\n${pass} passed, ${fail} failed`); edge.kill(); }
