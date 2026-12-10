// Makes test bills: an SSV invoice PDF (printed by the app itself), a supplier GST bill as PDF and as a photo-like PNG,
// and a cash-receipt photo. Also writes the true figures to expected.json.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [appUrl, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const port = 9340, prof = path.join(outDir, 'cdp-gen'); fs.rmSync(prof, { recursive: true, force: true });
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const P = new Map();
const send = (m, p = {}) => new Promise((r) => { const i = ++id; P.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const js = async (e) => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(e.slice(0, 60) + ' -> ' + r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
const pdf = async (name) => { const r = await send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true }); fs.writeFileSync(path.join(outDir, name), Buffer.from(r.result.data, 'base64')); };
const png = async (name, clip) => { const r = await send('Page.captureScreenshot', { format: 'png', clip: clip ? { ...clip, scale: 1 } : undefined, captureBeyondViewport: true }); fs.writeFileSync(path.join(outDir, name), Buffer.from(r.result.data, 'base64')); };

const SUPPLIER = `<!doctype html><meta charset=utf-8><style>
 body{font-family:Arial,sans-serif;margin:40px;color:#111;font-size:15px} h1{margin:0;font-size:26px} .r{text-align:right}
 table{border-collapse:collapse;width:100%;margin-top:16px} td,th{border:1px solid #444;padding:6px 8px} .t td{border:0;padding:3px 8px}
</style>
<h1>SRI BALAJI STEEL TRADERS</h1>
<div>Plot 14, IDA Kukatpally, Hyderabad 500072 &nbsp; Ph: 98480 12345</div>
<div>GSTIN: 36AABFS4321K1Z9</div>
<h2 style="text-align:center;margin:18px 0 6px">TAX INVOICE</h2>
<div>Invoice No: SBS/1047 &nbsp;&nbsp;&nbsp; Invoice Date: 05/11/2026</div>
<div>Bill To: SSV ENGINEERING WORKS, Moula-Ali, Hyderabad &nbsp; GSTIN: 36GKYPS9767L1ZG</div>
<table><tr><th>Sl</th><th>Description</th><th>HSN</th><th>Qty</th><th>Rate</th><th>Amount</th></tr>
<tr><td>1</td><td>MS Plate 10mm</td><td>7208</td><td>500 kg</td><td class=r>72.00</td><td class=r>36,000.00</td></tr>
<tr><td>2</td><td>MS Angle 50x50x6</td><td>7216</td><td>200 kg</td><td class=r>70.00</td><td class=r>14,000.00</td></tr></table>
<table class=t style="width:50%;margin-left:50%">
<tr><td>Taxable Value</td><td class=r>50,000.00</td></tr>
<tr><td>CGST @ 9%</td><td class=r>4,500.00</td></tr>
<tr><td>SGST @ 9%</td><td class=r>4,500.00</td></tr>
<tr><td><b>Grand Total</b></td><td class=r><b>59,000.00</b></td></tr></table>
<p>Payment: NEFT to HDFC Bank. Rupees Fifty Nine Thousand Only.</p>`;

const RECEIPT = `<!doctype html><meta charset=utf-8><style>
 body{margin:0;background:#e9e4d8} .p{width:520px;margin:30px auto;background:#fffdf5;padding:30px 34px;font-family:'Courier New',monospace;font-size:19px;color:#222;
 box-shadow:0 6px 20px rgba(0,0,0,.25);transform:rotate(-1.2deg)} h1{font-size:24px;text-align:center;margin:0 0 6px}
 .c{text-align:center} .row{display:flex;justify-content:space-between}
</style><div class=p>
<h1>SRI LAKSHMI HARDWARES</h1><div class=c>Ramanthapur, Hyderabad</div><div class=c>CASH RECEIPT</div><br>
<div class=row><span>Receipt No: 245</span><span>Date: 12/11/2026</span></div><br>
<div class=row><span>Welding rods 2 pkt</span><span>1,200.00</span></div>
<div class=row><span>Grinding disc 5 no</span><span>650.00</span></div><br>
<div class=row><b>TOTAL Rs.</b><b>1,850.00</b></div><br>
<div>Paid by CASH. Thank you.</div></div>`;

try {
  for (let i = 0; i < 50 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} await sleep(200); }
  if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); } if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }); });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1000, deviceScaleFactor: 1, mobile: false });

  // 1. supplier bill: PDF and a photo-like PNG
  await send('Page.navigate', { url: 'data:text/html;base64,' + Buffer.from(SUPPLIER).toString('base64') }); await sleep(800);
  await pdf('supplier-bill.pdf');
  await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 1000, deviceScaleFactor: 1.5, mobile: false });
  await png('supplier-bill-photo.png');
  // 2. cash receipt photo
  await send('Emulation.setDeviceMetricsOverride', { width: 640, height: 640, deviceScaleFactor: 1.5, mobile: false });
  await send('Page.navigate', { url: 'data:text/html;base64,' + Buffer.from(RECEIPT).toString('base64') }); await sleep(800);
  await png('cash-receipt-photo.png');

  // 3. an SSV invoice printed by the app itself (archive imported, newest invoice opened)
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: appUrl });
  for (let w = 0; w < 45 && !(await js(`typeof window.__ssvNavBack === 'function'`)); w++) await sleep(200);
  await sleep(250);
  await js(`document.querySelector('#tabs .tab[data-view="import"]').click()`); await sleep(800);
  await js(`document.getElementById('btnRunImport').click()`); await sleep(6000);
  const pickId = await js(`(()=>{const qs=[...document.querySelectorAll('#homeRecent .home-doc')];return null})()`);
  await js(`document.querySelector('#tabs .tab[data-view="history"]').click()`); await sleep(900);
  await js(`document.getElementById('histType').value='invoice'; document.querySelector('#tabs .tab[data-view="home"]').click(); document.querySelector('#tabs .tab[data-view="history"]').click()`); await sleep(1200);
  await js(`(document.querySelector('#histBody tr.doc-row .doc-open')||document.querySelector('#histBody tr.doc-row')).click()`); await sleep(1500);
  const inv = await js(`(()=>{const t=document.getElementById('editorSubtitle').textContent;return t})()`);
  await pdf('ssv-invoice.pdf');
  fs.writeFileSync(path.join(outDir, 'ssv-invoice-info.txt'), inv);
  console.log('made: supplier-bill.pdf, supplier-bill-photo.png, cash-receipt-photo.png, ssv-invoice.pdf (' + inv + ')');
} finally { edge.kill(); }
