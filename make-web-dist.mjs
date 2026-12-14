/* =========================================================
   make-web-dist.mjs — the website build (web/dist), for Cloudflare Pages or any static host.

   The same application as the PC and the phone: this copies the files it needs, untouched,
   with quotation.html served as index.html so the site's root address opens the app.

   Deliberately LEFT OUT: assets/archive-data.js. It is the 199 historical documents with
   customer names, GSTINs and amounts, used only for the one-off import, and a website's
   files can be downloaded by anyone who can reach the address. Its script tag is removed
   from the staged page, so nothing tries to load it (the Import screen already says so
   when the archive is absent).

   The signature image is NOT included (2026-11-21): anyone with the link could download it.
   The PC embeds it in the data, so it reaches the website with the cloud backup after
   sign-in. The page also declares itself the website (SSV_DEVICE_ROLE = 'web'), which makes
   every new number come from the shared counter in Supabase.

       node make-web-dist.mjs
   ========================================================= */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(HERE, 'web', 'dist');

const FILES = [
  'assets/ui.css',
  'assets/document.css',
  'assets/storage.js',
  'assets/merge.js',
  'assets/doc-utils.js',
  'assets/app.js',
  'assets/ssv-logo.png',
  'assets/boiler-logo.png',
  'assets/icon-180.png',
  'assets/brand/ssv-icon-256.png',
  'assets/brand/ssv-logo-on-green-512.png',
  'assets/fonts/urbanist.woff2',
  /* offline bill readers (Bills screen), loaded only when a bill is read */
  'assets/vendor/pdfjs/pdf.min.js',
  'assets/vendor/pdfjs/pdf.worker.min.js',
  'assets/vendor/tesseract/tesseract.min.js',
  'assets/vendor/tesseract/worker.min.js',
  'assets/vendor/tesseract/core/tesseract-core-simd-lstm.wasm.js',
  'assets/vendor/tesseract/core/tesseract-core-lstm.wasm.js',
  'assets/vendor/tesseract/lang/eng.traineddata.gz',
  /* PDF making (PDF, WhatsApp share) */
  'assets/vendor/pdfmake/html2canvas.min.js',
  'assets/vendor/pdfmake/jspdf.umd.min.js',
  'assets/vendor/pdfjs/LICENSE.txt',
  'assets/vendor/tesseract/LICENSE.txt',
  'assets/vendor/tesseract/core/LICENSE.txt',
  'assets/vendor/README.txt'
];

if (fs.existsSync(DIST)) fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

let bytes = 0;
for (const f of FILES) {
  const src = path.join(HERE, f);
  if (!fs.existsSync(src)) throw new Error('missing source file: ' + f);
  const dst = path.join(DIST, f);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  bytes += fs.statSync(dst).size;
}

/* the page: quotation.html as index.html, minus the archive, plus an icon and no indexing */
let html = fs.readFileSync(path.join(HERE, 'quotation.html'), 'utf8');
const ARCHIVE_TAG = '<script src="assets/archive-data.js"></script>';
if (!html.includes(ARCHIVE_TAG)) throw new Error('quotation.html no longer loads the archive the way this script expects — check it');
html = html.split(ARCHIVE_TAG).join('<!-- archive-data.js is not published on the website (make-web-dist.mjs) -->');
if (!html.includes('<script src="assets/storage.js"></script>')) throw new Error('quotation.html no longer loads storage.js the expected way');
html = html.replace('<script src="assets/storage.js"></script>', () => "<link rel=\"manifest\" href=\"manifest.webmanifest\">\n<script>window.SSV_DEVICE_ROLE = 'web';</script>\n<script src=\"assets/storage.js\"></script>");
if (/signature\.png/.test(fs.readdirSync(path.join(DIST, 'assets')).join(' '))) throw new Error('the signature must not be published');
html = html.replace('</head>', () =>
  '<meta name="robots" content="noindex, nofollow">\n' +
  '<meta name="theme-color" content="#172B4D">\n' +
  '</head>');

/* every file the page points at must be in the build */
const refs = [...html.matchAll(/(?:href|src)\s*=\s*["'](assets\/[^"']*)["']/g)].map((m) => m[1]);
const missing = refs.filter((r) => !fs.existsSync(path.join(DIST, r)));
if (missing.length) throw new Error('the page points at files the build does not have: ' + missing.join(', '));
if (/archive-data/.test(html.replace(/<!--[\s\S]*?-->/g, ''))) throw new Error('the archive is still referenced');
fs.writeFileSync(path.join(DIST, 'index.html'), html);
bytes += Buffer.byteLength(html);

/* Cloudflare Pages Functions (Advanced Mode): /api/assist + authenticated /api/signature + clean / redirect */
const WORKER_SRC = path.join(HERE, 'worker', 'index.js');
if (!fs.existsSync(WORKER_SRC)) throw new Error('missing source file: worker/index.js');
let workerCode = fs.readFileSync(WORKER_SRC, 'utf8');
const SIGN_SRC = path.join(HERE, 'assets', 'signature.png');
if (fs.existsSync(SIGN_SRC)) {
  const sigB64 = fs.readFileSync(SIGN_SRC).toString('base64');
  workerCode = workerCode.replace("const BUNDLED_SIGNATURE_B64 = '';", () => "const BUNDLED_SIGNATURE_B64 = '" + sigB64 + "';");
}
fs.writeFileSync(path.join(DIST, '_worker.js'), workerCode);
bytes += fs.statSync(path.join(DIST, '_worker.js')).size;

/* PWA manifest & offline-capable shell cache for Chrome/Edge/Android Add-to-Home-Screen */
const MANIFEST = {
  name: 'SSV Quotations & Invoices',
  short_name: 'SSV Quotes',
  description: 'SSV Engineering Works — Quotations, Delivery Challans & GST Invoices',
  start_url: '/quotation.html',
  scope: '/',
  display: 'standalone',
  background_color: '#0D4F40',
  theme_color: '#0D4F40',
  icons: [
    { src: 'assets/icon-180.png', sizes: '180x180', type: 'image/png' },
    { src: 'assets/brand/ssv-icon-256.png', sizes: '256x256', type: 'image/png' },
    { src: 'assets/brand/ssv-logo-on-green-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
  ]
};
fs.writeFileSync(path.join(DIST, 'manifest.webmanifest'), JSON.stringify(MANIFEST, null, 2));
bytes += fs.statSync(path.join(DIST, 'manifest.webmanifest')).size;

const BUILD_STAMP = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
const SW_JS = `/* SSV Quotations PWA service worker — network-first for fresh releases, cache fallback offline */
const CACHE = 'ssv-pwa-' + '${BUILD_STAMP}';   /* new name each build, so old caches are cleared */
const SHELL = ['/', '/quotation.html', '/assets/ui.css', '/assets/document.css', '/assets/storage.js', '/assets/merge.js', '/assets/doc-utils.js', '/assets/app.js', '/manifest.webmanifest'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL).catch(() => {})).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(
    fetch(req).then((res) => {
      if (res && res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone())).catch(() => {});
      return res;
    }).catch(() => caches.match(req))
  );
});
`;
fs.writeFileSync(path.join(DIST, 'sw.js'), SW_JS);
bytes += fs.statSync(path.join(DIST, 'sw.js')).size;

/* Cloudflare Pages reads this: keep search engines out, never frame the app, send no referrer */
fs.writeFileSync(path.join(DIST, '_headers'),
  '/*\n' +
  '  X-Robots-Tag: noindex, nofollow\n' +
  '  X-Frame-Options: DENY\n' +
  '  X-Content-Type-Options: nosniff\n' +
  '  Referrer-Policy: no-referrer\n' +
  '  Permissions-Policy: camera=(), microphone=(), geolocation=()\n');
fs.writeFileSync(path.join(DIST, 'robots.txt'), 'User-agent: *\nDisallow: /\n');

console.log('web/dist ready: ' + (FILES.length + 4) + ' files, ' + Math.round(bytes / 1024) + ' KB (archive left out)');
