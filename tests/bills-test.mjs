// Uploads the four test bills on the Bills screen and checks what was read, the ledger, persistence and restore.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [url, inDir, outDir] = process.argv.slice(2);
const port = 9341, prof = path.join(outDir, 'cdp-bills'); fs.rmSync(prof, { recursive: true, force: true });
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const P = new Map(); const errors = [];
const send = (m, p = {}) => new Promise((r) => { const i = ++id; P.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const js = async (e) => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(e.slice(0, 70) + ' -> ' + (r.result.exceptionDetails.exception?.description || '')); return r.result?.result?.value; };
const shot = async (n) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(outDir, n + '.png'), Buffer.from(r.result.data, 'base64')); };
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); };
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.6;

const FILES = [
  ['supplier-bill.pdf', 'application/pdf', { kind: 'purchase', gstin: '36AABFS4321K1Z9', billNo: 'SBS/1047', date: '2026-11-05', taxable: 50000, cgst: 4500, sgst: 4500, total: 59000, mode: 'bank', partyHas: 'BALAJI' }],
  ['supplier-bill-photo.png', 'image/png', { kind: 'purchase', gstin: '36AABFS4321K1Z9', billNo: 'SBS/1047', date: '2026-11-05', taxable: 50000, cgst: 4500, sgst: 4500, total: 59000, mode: 'bank', partyHas: 'BALAJI' }],
  ['cash-receipt-photo.png', 'image/png', { kind: 'purchase', billNo: '245', date: '2026-11-12', total: 1850, mode: 'cash', partyHas: 'LAKSHMI' }],
  ['ssv-invoice.pdf', 'application/pdf', { kind: 'sale', billNo: 'SER/050/26-27', total: 16520, partyHas: 'MAHADEV' }]
];

try {
  for (let i = 0; i < 50 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { } await sleep(200); }
  if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r));
  let dialogs = []; globalThis.__dialogs = dialogs;
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data); if (m.id && P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); return; }
    if (m.method === 'Page.javascriptDialogOpening') { dialogs.push(m.params.message); send('Page.handleJavaScriptDialog', { accept: !/counted twice/.test(m.params.message) }); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  for (let w = 0; w < 45 && !(await js(`typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);
  await js(`document.querySelector('#tabs .tab[data-view="bills"]').click()`); await sleep(800);
  check('Bills screen opens with 4 KPI tiles and an empty ledger', (await js(`document.querySelectorAll('#billKpis .kw').length`)) === 4 && /No bills yet/.test(await js(`document.getElementById('billBody').textContent`)));
  await shot('b-empty');

  // upload all four at once, as a person would
  const payload = FILES.map(([n, t]) => ({ n, t, b: fs.readFileSync(path.join(inDir, n)).toString('base64') }));
  await js(`(()=>{const list=${JSON.stringify(payload)};const dt=new DataTransfer();
    for(const f of list){const bin=atob(f.b),u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);dt.items.add(new File([u],f.n,{type:f.t}));}
    const inp=document.getElementById('billFile');inp.files=dt.files;inp.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await sleep(1500); await shot('b-reading');
  const t0 = Date.now();
  let done = false;
  while (Date.now() - t0 < 150000) {
    const st = await js(`[...document.querySelectorAll('#billQueue .bq')].map(b=>b.classList.contains('bq-reading')?'r':'d').join('')`);
    if (st && st.length === 4 && !st.includes('r')) { done = true; break; }
    await sleep(1000);
  }
  console.log('   reading took ' + Math.round((Date.now() - t0) / 1000) + 's');
  check('all four bills were read (no reader stuck)', done);
  await shot('b-review');

  const read = await js(`[...document.querySelectorAll('#billQueue .bq')].map(b=>{const o={name:b.querySelector('.bq-head b').textContent,method:b.querySelector('.bq-head .pill').textContent};
    b.querySelectorAll('[data-bf]').forEach(i=>o[i.getAttribute('data-bf')]=i.value);o.check=b.querySelector('.bq-checkline').textContent;o.flagged=[...b.querySelectorAll('.bq-f.is-check [data-bf]')].map(i=>i.getAttribute('data-bf')).join(',');return o;})`);
  for (const r of read) {
    const exp = FILES.find((f) => f[0] === r.name)[2];
    console.log(`\n   ${r.name}  [${r.method}]\n     read: ${r.kind} | ${r.party} | ${r.gstin} | no ${r.billNo} | ${r.date} | taxable ${r.taxable} | cgst ${r.cgst} sgst ${r.sgst} igst ${r.igst} | total ${r.total} | ${r.mode}\n     ${r.check}\n     marked to check: ${r.flagged}`);
    const right = [];
    const wrong = [];
    const cmp = (k, ok) => (ok ? right : wrong).push(k);
    cmp('type', r.kind === exp.kind);
    if (exp.total) cmp('total', near(r.total, exp.total));
    if (exp.taxable) cmp('taxable', near(r.taxable, exp.taxable));
    if (exp.cgst) cmp('cgst', near(r.cgst, exp.cgst));
    if (exp.sgst) cmp('sgst', near(r.sgst, exp.sgst));
    if (exp.billNo) cmp('bill no', String(r.billNo).toUpperCase() === exp.billNo);
    if (exp.date) cmp('date', r.date === exp.date);
    if (exp.gstin) cmp('gstin', r.gstin === exp.gstin);
    if (exp.mode) cmp('paid by', r.mode === exp.mode);
    if (exp.partyHas) cmp('party', String(r.party).toUpperCase().includes(exp.partyHas));
    console.log('     right: ' + right.join(', ') + (wrong.length ? '   WRONG: ' + wrong.join(', ') : ''));
    check(r.name + ': total read correctly', exp.total ? near(r.total, exp.total) : true);
  }

  const dumps = await js(`[...document.querySelectorAll('#billQueue .bq')].map(b=>({n:b.querySelector('.bq-head b').textContent,t:(b.querySelector('.bq-text')||{}).textContent||''}))`); /* bq-text-dump */
  for (const d of dumps) fs.writeFileSync(path.join(outDir, 'text-' + d.n + '.txt'), d.t);
  // save them (fixing nothing) and check the ledger adds up
  let refused = 0;
  for (let i = 0; i < 8; i++) {
    const before = await js(`document.querySelectorAll('#billQueue .bq').length`); if (!before) break;
    await js(`(()=>{const b=document.querySelector('#billQueue .bq [data-bq-save]');if(b)b.click();})()`); await sleep(500);
    if ((await js(`document.querySelectorAll('#billQueue .bq').length`)) === before) { refused++; await js(`document.querySelector('#billQueue .bq [data-bq-skip]').click()`); await sleep(300); }
  }
  console.log('   refused as duplicates: ' + refused);
  const queueLeft = await js(`document.querySelectorAll('#billQueue .bq').length`);
  check('the queue is cleared (saved or skipped)', queueLeft === 0, 'left in queue: ' + queueLeft);
  check('exactly one reading was refused as a duplicate', refused === 1, String(refused));
  const rows = await js(`document.querySelectorAll('#billBody tr[data-bill]').length`);
  check('ledger lists the saved bills (the duplicate refused)', rows === 3, rows + ' rows');
  const kpis = await js(`[...document.querySelectorAll('#billKpis .kw')].map(k=>k.querySelector('.kw-k').textContent+' '+k.querySelector('.kw-v').textContent+' | '+k.querySelector('.kw-s').textContent)`);
  console.log('\n   KPIs: ' + kpis.join('\n         '));
  check('saving the same supplier bill twice (PDF + photo) asks first, and No keeps it out', globalThis.__dialogs.some((d) => /already saved/.test(d)) && rows === 3, globalThis.__dialogs.filter((d) => /counted twice/.test(d)).length + ' duplicate question(s)');
  await shot('b-ledger');

  // persistence across a reload
  await js('window.__oldPage=true;location.reload()');
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);
  await js(`document.querySelector('#tabs .tab[data-view="bills"]').click()`); await sleep(800);
  check('bills are still there after closing and reopening', (await js(`document.querySelectorAll('#billBody tr[data-bill]').length`)) === 3);

  // edit one
  await js(`document.querySelector('#billBody tr[data-bill] [data-bill-edit]').click()`); await sleep(400);
  await js(`(()=>{const i=document.querySelector('#billQueue [data-bf="note"]');i.value='checked';i.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#billQueue [data-bq-save]').click();})()`); await sleep(500);
  check('editing a bill updates it, not a second copy', (await js(`document.querySelectorAll('#billBody tr[data-bill]').length`)) === 3);

  // a manual cash sale
  await js(`document.getElementById('btnBillHand').click()`); await sleep(300);
  await js(`(()=>{const s=(k,v)=>{const i=document.querySelector('#billQueue .bq [data-bf="'+k+'"]');i.value=v;i.dispatchEvent(new Event('input',{bubbles:true}));};
    s('kind','sale');s('party','Walk-in customer');s('total','2500');s('taxable','2500');s('mode','cash');document.querySelector('#billQueue [data-bq-save]').click();})()`); await sleep(500);
  check('a bill typed in by hand is saved', (await js(`document.querySelectorAll('#billBody tr[data-bill]').length`)) === 4);

  // Purchase Register row delete opens GitHub-style type-to-confirm modal requiring exact bill number
  const regDelPre = await js(`(()=>{const d=document.querySelector('[data-pur-del]');if(!d)return null;const cnt=document.querySelectorAll('[data-pur-del]').length;d.click();return {cnt,open:!document.getElementById('deleteConfirmDialog').hidden,exp:document.getElementById('delConfirmExpected').textContent,dis:document.getElementById('delConfirmOk').disabled};})()`);
  await js(`(()=>{const i=document.getElementById('delConfirmInput');i.value='WRONG';i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const stillDis = await js(`document.getElementById('delConfirmOk').disabled`);
  await js(`document.getElementById('delConfirmCancel').click()`); await sleep(150);
  const afterCancelCnt = await js(`document.querySelectorAll('[data-pur-del]').length`);
  // Now test actual type-to-confirm delete on the first Purchase Register row
  await js(`document.querySelector('[data-pur-del]').click()`); await sleep(150);
  await js(`(()=>{const i=document.getElementById('delConfirmInput');i.value=document.getElementById('delConfirmExpected').textContent;i.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('delConfirmOk').click();})()`);
  await sleep(150);
  const afterDelCnt = await js(`document.querySelectorAll('[data-pur-del]').length`);
  check('Annual Purchase Register delete requires typing exact invoice number, Cancel preserves, matching text deletes',
    !!regDelPre && regDelPre.open && !!regDelPre.exp && regDelPre.dis && stillDis &&
    afterCancelCnt === regDelPre.cnt && afterDelCnt === regDelPre.cnt - 1,
    JSON.stringify({ regDelPre, stillDis, afterCancelCnt, afterDelCnt }));

  // restore a backup that carries bills
  await js(`(async()=>{const b={version:2,settings:{company:{name:'X',gst:'36GKYPS9767L1ZG'}},customers:[],items:[],quotes:[],
     bills:[{id:'bkp1',kind:'purchase',party:'From backup',gstin:'',billNo:'B-1',date:'2026-10-01',taxable:100,cgst:9,sgst:9,igst:0,total:118,mode:'cash',note:'',source:'test',createdAt:'2026-10-01T00:00:00Z'}]};
     const f=new File([JSON.stringify(b)],'b.json',{type:'application/json'});const inp=document.getElementById('importFile');const dt=new DataTransfer();dt.items.add(f);inp.files=dt.files;inp.dispatchEvent(new Event('change',{bubbles:true}));
     for(let w=0;w<20&&document.getElementById('deleteConfirmDialog').hidden;w++)await new Promise(r=>setTimeout(r,80));
     const di=document.getElementById('delConfirmInput');
     if(di&&!document.getElementById('deleteConfirmDialog').hidden){di.value='REPLACE';di.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('delConfirmOk').click();}
     await new Promise(r=>setTimeout(r,1500));})()`);
  await js(`document.querySelector('#tabs .tab[data-view="home"]').click(); document.querySelector('#tabs .tab[data-view="bills"]').click()`); await sleep(600);
  await js(`document.querySelector('#billPeriod [data-period="all"]').click()`); await sleep(300);
  const after = await js(`[...document.querySelectorAll('#billBody tr[data-bill] .bt-party b')].map(b=>b.textContent)`);
  check('restoring a backup brings its bills (and only its bills)', after.length === 1 && after[0] === 'From backup', after.join(','));

  // phone layout
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await js('window.__oldPage=true;location.reload()');
  for (let w = 0; w < 60 && !(await js(`!window.__oldPage && typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);
  await js(`document.querySelector('#tabs .tab[data-view="bills"]').click()`); await sleep(800);
  check('phone: Bills tab in the bottom bar, no sideways scroll', (await js(`getComputedStyle(document.querySelector('#tabs .tab[data-view="bills"]')).display`)) !== 'none' &&
    await js(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`));
  check('phone: Take a photo button shown', (await js(`getComputedStyle(document.getElementById('btnBillCamera')).display`)) !== 'none');
  await shot('b-phone');
  check('no script errors', errors.length === 0, errors.join(' | '));
} catch (e) { fail++; console.log('FAIL harness: ' + e.message); }
finally { console.log(`\n${pass} passed, ${fail} failed`); edge.kill(); }
