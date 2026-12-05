/* make-desktop-dist.mjs — stage the existing web app as the desktop app's frontend.

   The Windows application is the SAME application. There is no second copy of app.js, no
   second stylesheet and no second set of templates: this script copies the files that
   already drive quotation.html into desktop/dist, which is the directory Tauri bundles
   into the executable.

   Why copy at all, rather than pointing Tauri at the project root? Because the root also
   holds the 1.3 MB phone build, the README, this script and the node_modules of the test
   harness, and every one of them would be compiled into the shipped binary. The copy is
   generated, never edited, and is rebuilt from source on every run — the same
   relationship make-phone-file.mjs has with SSV-Quotations-phone.html.

   Run:  node make-desktop-dist.mjs        (also run automatically before a Tauri build) */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(HERE, 'desktop', 'dist');

/* Exactly what the application needs to run, and nothing else. The archive bundle IS
   included: importing the old files is a PC job, and the desktop app is the PC. */
const FILES = [
  'quotation.html',
  'assets/ui.css',
  'assets/document.css',
  'assets/storage.js',
  'assets/merge.js',
  'assets/doc-utils.js',
  'assets/app.js',
  'assets/archive-data.js',
  'assets/ssv-logo.png',
  'assets/boiler-logo.png',
  'assets/signature.png',
  'assets/icon-180.png',
  'assets/fonts/urbanist.woff2',      /* the interface font, referenced from ui.css */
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

/* A stale file left behind from an earlier layout would be bundled and shipped, so the
   directory is emptied rather than written over. */
if (fs.existsSync(DIST)) fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(path.join(DIST, 'assets'), { recursive: true });

let bytes = 0;
for (const f of FILES) {
  const src = path.join(HERE, f);
  if (!fs.existsSync(src)) throw new Error('missing source file: ' + f);
  const dst = path.join(DIST, f);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  bytes += fs.statSync(dst).size;
}

/* The same guard the phone build has, for the same reason: a page that has lost its
   markup loads, throws nothing, and shows a blank screen. */
const html = fs.readFileSync(path.join(DIST, 'quotation.html'), 'utf8');
const LANDMARKS = ['id="sheet"', 'id="tabs"', 'id="view-editor"', 'id="view-settings"',
                   'id="linesBody"', 'id="histBody"', 'id="acPanel"', 'id="layoutStrip"',
                   'id="s_deviceLabel"', 'id="numberNote"',
                   'id="mergeDialog"', 'id="conflictList"', 'id="btnMerge"'];
const missing = LANDMARKS.filter((s) => !html.includes(s));
if (missing.length) throw new Error('the staged page has lost its markup: ' + missing.join(', '));

/* Every asset the page references must have come across, or the desktop app opens with a
   broken logo and no stylesheet — the exact failure the phone build had. */
const refs = [...html.matchAll(/(?:href|src)\s*=\s*["'](?!data:|#|https?:)([^"']+)["']/g)].map((m) => m[1]);
const absent = refs.filter((r) => !fs.existsSync(path.join(DIST, r)));
if (absent.length) throw new Error('the page references files that were not staged: ' + absent.join(', '));

console.log(`desktop/dist  ${refs.length} referenced files, ${FILES.length} staged, ` +
            `${(bytes / 1024 / 1024).toFixed(2)} MB`);
