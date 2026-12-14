// The assistant's part 2 (2026-12-13): questions, actions, memory and look — all on this device, no AI.
//   node tests/assist2-test.mjs <app url> <out dir>
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
const [url, out] = process.argv.slice(2);
const port = 9371, prof = path.join(out, 'cdp-assist2'); fs.rmSync(prof, { recursive: true, force: true });
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const P = new Map(); const errors = []; const dialogs = [];
const send = (m, p = {}) => new Promise((r) => { const i = ++id; P.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const js = async (e) => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(e.slice(0, 80) + ' -> ' + r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
let pass = 0, fail = 0; const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n, x); } else { fail++; console.log('FAIL', n, x); } };
const waitFor = async (cond, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await cond()) return true; await sleep(150); } return false; };
const say = async (text) => { await js(`(()=>{const i=document.getElementById('assistInput');i.value=${JSON.stringify(text)};document.getElementById('assistForm').requestSubmit();})()`); await sleep(350); };
const lastReply = () => js(`[...document.querySelectorAll('#assistLog .as-assistant')].pop()?.textContent||''`);
const press = (label) => js(`(()=>{const c=[...document.querySelectorAll('#assistLog .as-card')].pop();const b=[...c.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(label)});if(!b)return false;b.click();return true;})()`);
const lines = () => js(`[...document.querySelectorAll('#linesBody tr')].map(tr=>[tr.querySelector('[data-f="qty"]')?.value, tr.querySelector('[data-f="description"]')?.value, tr.querySelector('[data-f="unitPrice"]')?.value].join('|')).filter(x=>x.split('|')[1])`);
const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, name), Buffer.from(s.result.data, 'base64')); };
const stored = (n) => js(`SSVStore.loadAll().then(d=>d.quotes.find(q=>q.number===${JSON.stringify(n)}))`);

/* dates relative to today, so the test means the same whenever it runs */
const day = (off) => { const d = new Date(); d.setDate(d.getDate() + off); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const line = (desc, qty, price, unit = 'Nos') => ({ id: 'l' + Math.random().toString(36).slice(2, 8), hsn: '7307', description: desc, qty, unit, unitPrice: price, discountPct: 0, taxable: true, rateExpr: '', sectionHeading: false, amountOverride: null });
const ARM = { name: 'ARMTEC ENGINEERINGS', address: 'Hyderabad', pin: '500040', state: 'Telangana', phone: '9848012345', gstin: '36AABCU9603R1ZO', contact: '', email: '' };
const DEL = { name: 'DELHI STEEL CO', address: 'New Delhi', pin: '110001', state: 'Delhi', phone: '9811012345', gstin: '07AAACR5055K1Z9', contact: '', email: '' };
const doc = (o) => Object.assign({
  docType: 'INVOICE', layout: 'A', committed: true, status: 'issued', shipping: {}, shipSame: true, payments: [],
  tax1: { on: true, label: 'CGST', rate: 9 }, tax2: { on: true, label: 'SGST', rate: 9 }, roundGrandTotal: true, discountMode: 'none', discountValue: 0,
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deviceId: 'x'
}, o);
const DOCS = [
  doc({ id: 'i1', number: 'SER/001/26-27', date: day(-60), customerId: 'c1', customer: ARM, lines: [line('MS FLANGE 4 INCH', 10, 750)] }),            // 8,850 overdue
  doc({ id: 'i2', number: 'SER/002/26-27', date: day(-10), customerId: 'c1', customer: ARM, lines: [line('IBR BEND 1 1/2 INCH', 2, 1800)] }),         // 4,248 not yet due
  doc({ id: 'i3', number: 'SER/003/26-27', date: day(-45), customerId: 'c2', customer: DEL, lines: [line('GASKET', 5, 200)],
        tax1: { on: true, label: 'IGST', rate: 18 }, tax2: { on: false, label: 'SGST', rate: 9 } }),                                                // 1,180 overdue
  doc({ id: 'q1', number: 'QTN/045/26-27', docType: 'QUOTATION', layout: 'C', status: 'sent', date: day(-20), customerId: 'c1', customer: ARM,
        lines: [line('MS FLANGE 4 INCH', 10, 780), line('GASKET', 4, 210)] })
];

try {
  for (let i = 0; i < 200 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} await sleep(200); }
  if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); return; }
    if (m.method === 'Page.javascriptDialogOpening') { dialogs.push(m.params.message); send('Page.handleJavaScriptDialog', { accept: true }); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 950, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  for (let w = 0; w < 45 && !(await js(`typeof window.SSVStore !== 'undefined' && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  const base = await js(`SSVStore.loadAll()`);
  base.customers = [Object.assign({ id: 'c1', aliases: [], sources: [] }, ARM), Object.assign({ id: 'c2', aliases: [], sources: [] }, DEL)];
  base.quotes = DOCS;
  base.settings = Object.assign(base.settings || {}, { payTrackFrom: day(-365), creditDays: 30 });
  await js(`SSVStore.replaceAll(${JSON.stringify(base)})`);
  await js(`localStorage.removeItem('ssv.assist.brief'); window.__oldPage=true`); await send('Page.reload');
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await js(`window.__opened=[]; window.open=(u)=>{window.__opened.push(u);return null;}`);

  await js(`document.getElementById('assistOpen').click()`); await sleep(300);
  const brief = await lastReply();
  ok('opening the chat shows today\'s summary once a day', /Today,/.test(brief) && /2 overdue invoices/.test(brief), brief.slice(0, 160));
  await js(`openAssist(false)`).catch(() => {}); await js(`document.getElementById('assistClose').click()`); await js(`document.getElementById('assistOpen').click()`); await sleep(200);
  ok('…and not again the same day', (await js(`document.querySelectorAll('#assistLog .as-card').length`)) === 1);

  ok('amounts: 1.5 lakh, 50k, Rs. 12,500', await js(`(()=>{const a=window.__ssvAssist2.amount;return a('received 1.5 lakh')===150000&&a('got 50k from x')===50000&&a('Rs. 12,500 received')===12500})()`));

  /* questions */
  await say('who owes us?');
  let r = await lastReply();
  ok('who owes us: total and both customers, biggest first', /14,278/.test(r) && r.indexOf('ARMTEC') < r.indexOf('DELHI'), r.slice(0, 200));
  await say('how much does armtec owe');
  r = await lastReply();
  await shot('assist2-dues.png');
  ok('one customer: their balance, invoices and overdue count', /13,098/.test(r) && /SER\/001/.test(r) && /SER\/002/.test(r) && /1 overdue/.test(r), r.slice(0, 220));
  await say('sales this year');
  r = await lastReply();
  ok('sales this financial year', /3 invoices/.test(r) && /14,278/.test(r) && /1 quotation/.test(r), r);
  await say('last rate for flange');
  r = await lastReply();
  ok('last rate: the newest rate first (quotation ₹780 over invoice ₹750)', /Last rate: ₹780/.test(r) && /QTN\/045/.test(r), r.slice(0, 200));
  await say('last rate for gasket to delhi steel');
  r = await lastReply();
  ok('last rate for one customer only', /DELHI STEEL/.test(r) && /₹200/.test(r) && !/₹210/.test(r), r.slice(0, 200));
  await say('which quotations got no reply');
  r = await lastReply();
  ok('follow-ups: the quotation waiting for a reply', /QTN\/045/.test(r) && /20 days ago/.test(r), r.slice(0, 200));

  /* actions — nothing happens until the card's button is pressed */
  await say('received 10,000 from armtec by cheque');
  r = await lastReply();
  ok('payment card: oldest invoice first, split over two', /SER\/001\/26-27: ₹8,850 — clears it/.test(r) && /SER\/002\/26-27: ₹1,150 \(₹3,098 still due\)/.test(r) && /Cheque/.test(r), r.slice(0, 260));
  ok('…nothing recorded before pressing the button', ((await stored('SER/001/26-27')).payments || []).length === 0);
  await shot('assist2-payment.png');
  await press('Cancel'); await sleep(200);
  ok('Cancel records nothing', ((await stored('SER/001/26-27')).payments || []).length === 0 && /Not recorded/.test(await lastReply()));
  await say('received 5000 from armtec by cheque');
  await press('Record payment');
  ok('Record payment saves it on the oldest invoice', await waitFor(async () => { const q = await stored('SER/001/26-27'); return (q.payments || []).length === 1 && q.payments[0].amount === 5000 && q.payments[0].mode === 'cheque'; }));
  ok('…and the card cannot be pressed twice', await js(`[...[...document.querySelectorAll('#assistLog .as-card')].pop().querySelectorAll('button')].every(b=>b.disabled)`));
  await say('how much does armtec owe');
  ok('balance goes down after the payment', /8,098/.test(await lastReply()));

  await say('remind overdue customers');
  r = await lastReply();
  ok('reminders list the overdue invoices', /SER\/001/.test(r) && /SER\/003/.test(r) && !/SER\/002/.test(r), r.slice(0, 200));
  await press('WhatsApp');
  const wa = await js(`window.__opened.pop()||''`);
  ok('WhatsApp opens once, with the number and the invoice in the message', /wa\.me\/919848012345/.test(wa) && /SER%2F001/.test(wa) && (await js(`window.__opened.length`)) === 0, wa.slice(0, 120));

  await say('make invoice from quotation 45');
  r = await lastReply();
  ok('make-invoice card names the quotation', /QTN\/045\/26-27/.test(r), r.slice(0, 160));
  const dlgBefore = dialogs.length;
  await press('Make invoice'); await sleep(500);
  const ln = await lines();
  ok('invoice opens from the quotation, unsaved, with no second question', ln.some((x) => /^10\|MS FLANGE 4 INCH\|780/.test(x)) && dialogs.length === dlgBefore &&
    !(await js(`!!(window.__ssvQ && window.__ssvQ.committed)`)), JSON.stringify(ln));

  await say('open SER/003/26-27');
  ok('open a document by its number', await waitFor(async () => (await js(`document.getElementById('q_number').value`)) === 'SER/003/26-27'));

  /* memory */
  await say('same as last time for delhi steel');
  const l2 = await lines();
  ok('same as last time: their last items and rates, new and unsaved', l2.length === 1 && /^5\|GASKET\|200/.test(l2[0]) &&
    (await js(`document.getElementById('c_name').value`)) === 'DELHI STEEL CO' && /Change anything, then Save/.test(await lastReply()), JSON.stringify(l2));
  await say('usual items for armtec');
  r = await lastReply();
  ok('usual items: most taken first, with the last rate', /MS FLANGE 4 INCH — 2 times, last ₹780/.test(r), r.slice(0, 200));

  /* look */
  const nameBefore = await js(`parseFloat(getComputedStyle(document.querySelector('#sheet .d-brand-1')).fontSize)`);
  await say('make the header a little bigger');
  ok('header bigger: letterhead 100% → 105%, on the page at once', /100% → 105%/.test(await lastReply()) &&
    (await js(`getComputedStyle(document.getElementById('sheet')).getPropertyValue('--hs').trim()`)) === '1.05');
  ok('the company name really is bigger on the page', await js(`(()=>{const e=document.querySelector('#sheet .d-brand-1');return e && Math.abs(parseFloat(getComputedStyle(e).fontSize) - ${nameBefore}*1.05) < 0.3})()`));
  await press('Undo'); await sleep(150);
  ok('Undo puts it back', (await js(`getComputedStyle(document.getElementById('sheet')).getPropertyValue('--hs').trim()`)) === '1');
  await say('company name colour blue');
  ok('colour command changes the company-name colour', await waitFor(() => js(`SSVStore.loadAll().then(d=>d.settings.colors.brand==='#1f4e9c')`)));
  await press('Undo');

  /* ordinary document commands still work the old way */
  await say('quotation for ARMTEC: 3 flange @760');
  const l3 = await lines();
  ok('a normal "quotation for …" command still fills the editor', l3.some((x) => /^3\|[^|]*FLANGE[^|]*\|760/.test(x)), JSON.stringify(l3));

  /* round-off line (3 × 760 = 2,280 + 18% = 2,690.40 → 2,690) and the customer's PO on an invoice */
  await sleep(300);
  const sheetText = () => js(`document.getElementById('sheet').innerText`);
  const st1 = await sheetText();
  ok('the quotation prints a Round off line of −0.40', /Round off\s*−0\.40/.test(st1), (st1.match(/Round off[^\n]*/) || [''])[0]);
  ok('the editor totals show the round off too', /Round off/.test(await js(`document.getElementById('totalsPreview').textContent`)));
  await say('same as last time for delhi steel');
  await js(`(()=>{const a=document.getElementById('q_poNo');a.value='4500012345';a.dispatchEvent(new Event('input',{bubbles:true}));
    const b=document.getElementById('q_poDate');b.value='2026-12-01';b.dispatchEvent(new Event('input',{bubbles:true}));b.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await sleep(400);
  const st2 = await sheetText();
  ok('the invoice prints the customer PO number and date', /PO NO\s*4500012345 dt 01\/12\/2026/.test(st2), (st2.match(/PO NO[^\n]*\n?[^\n]*/) || [''])[0]);
  ok('an exact total prints no Round off line', !/Round off/.test(st2));

  /* voice */
  const v = await js(`({api: !!(window.SpeechRecognition||window.webkitSpeechRecognition), mic: !document.getElementById('assistMic').hidden})`);
  ok('the mic shows exactly when the browser can listen', v.api === v.mic, JSON.stringify(v));
  if (v.mic) {
    await js(`document.getElementById('assistLang').click()`);
    ok('the language button switches to Telugu', (await js(`document.getElementById('assistLang').textContent`)) === 'తె' && (await js(`localStorage.getItem('ssv.assist.lang')`)) === 'te-IN');
  }
  ok('no script errors', errors.length === 0, errors.join(' | ').slice(0, 300));
} catch (err) { fail++; console.log('FAIL crashed', err.stack); }
finally { edge.kill(); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
