/* =========================================================
   make-phone-file.mjs — builds SSV-Quotations-phone.html

   The desktop app is quotation.html plus the assets folder beside it. That does not
   survive being copied to a phone: you cannot reliably keep a folder next to a file in
   iOS Files or in a WhatsApp/Drive transfer, and a missing assets folder means an
   unstyled page with a broken logo.

   So this produces ONE file with everything inside it — both stylesheets, the script,
   the logo, the signature and the home-screen icon — that works wherever it lands.

   Run it on the PC after any change to the app:

       node make-phone-file.mjs                       plain build
       node make-phone-file.mjs ssv-backup-....json   build carrying your PC data

   The second form bakes a backup (Settings -> Download backup) into the file as
   window.SSV_SEED, so the phone opens with the real settings, price list and customers
   already in place. See startingDB() in assets/app.js. The in-progress document is
   deliberately dropped, so the phone always starts on a fresh quotation.

   Requires Node.js on the PC. The OUTPUT file needs nothing at all — that is the point.
   ========================================================= */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/* fileURLToPath, not url.pathname — this folder's name contains a space, which a URL
   percent-encodes into %20 and readFileSync then cannot find. */
const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFileSync(path.join(HERE, p), 'utf8');
const b64 = (p) => fs.readFileSync(path.join(HERE, p)).toString('base64');
const dataUri = (p) => 'data:image/png;base64,' + b64(p);

const OUT = 'SSV-Quotations-phone.html';
const backupArg = process.argv[2];

/* ---- 1. the pieces ---- */
/* ui.css loads the interface font from assets/fonts/ by a relative url(). Inlined into one
   file that path points nowhere and the phone would silently fall back to another font, so
   the font goes in as data, and the build fails if any other relative url() is left. */
/* The same applies to the logo, which ui.css uses as the sidebar / top-bar mark. */
const CSS_REFS = [
  ['url("fonts/urbanist.woff2")', 'data:font/woff2;base64,' + b64('assets/fonts/urbanist.woff2')],
  ['url("boiler-logo.png")', 'data:image/png;base64,' + b64('assets/boiler-logo.png')]
];
let ui = read('assets/ui.css');
for (const [ref, data] of CSS_REFS) {
  if (!ui.includes(ref)) throw new Error('ui.css no longer uses ' + ref + ' — update make-phone-file.mjs');
  ui = ui.split(ref).join('url("' + data + '")');
}
const leftUrls = [...ui.matchAll(/url\(\s*["']?(?!data:)([^"')]+)/g)].map((m) => m[1]);
if (leftUrls.length) throw new Error('ui.css still points at files that will not exist on a phone: ' + leftUrls.join(', '));
const doc = read('assets/document.css');
const store = read('assets/storage.js');
const mergeRules = read('assets/merge.js');
const docUtils = read('assets/doc-utils.js');
let js = read('assets/app.js');

/* The logo and signature default to relative paths; inside a single file they have to
   be the image data itself. Both quoted forms are covered — the paths appear as
   defaults and again in the one-time seeding in load(). */
const logo = dataUri('assets/ssv-logo.png');
const boiler = dataUri('assets/boiler-logo.png');
const sign = dataUri('assets/signature.png');
js = js.split("'assets/ssv-logo.png'").join(JSON.stringify(logo))
       .split("'assets/boiler-logo.png'").join(JSON.stringify(boiler))
       .split("'assets/signature.png'").join(JSON.stringify(sign));

/* Only a path the code would actually LOAD matters. app.js mentions asset file names in
   comments and in one message to the user ("assets/archive-data.js is not loaded"), and
   neither fetches anything — so the search is for image paths specifically, which are
   the ones that turn into a broken <img> on a phone. */
const strayRe = /['"][^'"]*assets\/[^'"]*\.(png|jpg|jpeg|gif|svg|webp|css)['"]/g;
if (strayRe.test(js)) {
  strayRe.lastIndex = 0;
  const stray = [...js.matchAll(strayRe)].map((m) => m[0]);
  console.warn('WARNING: asset paths still referenced and not inlined:', stray.join(', '));
}

/* A literal </script> anywhere in the script text would end the block early. */
const inlineJs = (s) => s.split('</script>').join('<\\/script>');

/* ---- 2. the data snapshot, if one was given ---- */
let seedBlock = '';
if (backupArg) {
  const raw = fs.readFileSync(backupArg, 'utf8');
  const data = JSON.parse(raw);
  if (!data || !data.settings) throw new Error(backupArg + ' is not an SSV backup (no settings)');
  delete data.working;            // start on a fresh document, not the PC's half-typed one

  /* A backup taken on the PC stores the logo and signature as the RELATIVE PATHS
     'assets/ssv-logo.png' and 'assets/signature.png' — that is all the PC ever needed. Baked
     in unchanged they would override the inlined images and the phone would show a broken
     logo and no signature: the seed wins over the defaults, and there is no assets folder
     next to the file. So the same substitution applied to the script is applied here. */
  let seedJson = JSON.stringify(data)
    .split('"assets/ssv-logo.png"').join(JSON.stringify(logo))
    .split('"assets/boiler-logo.png"').join(JSON.stringify(boiler))
    .split('"assets/signature.png"').join(JSON.stringify(sign));

  const leftover = [...seedJson.matchAll(/"[^"]*assets\/[^"]*"/g)].map((m) => m[0]);
  if (leftover.length) {
    throw new Error('the backup references files that are not inlined, and they would be ' +
                    'broken on the phone: ' + [...new Set(leftover)].join(', '));
  }

  const n = (k) => (data[k] || []).length;
  console.log(`baking in ${n('quotes')} documents, ${n('customers')} customers, ` +
              `${n('items')} price-list items from ${path.basename(backupArg)}` +
              `  [next number ${data.settings.prefix}/${String(data.settings.nextSeq).padStart(data.settings.pad || 3, '0')}]`);
  for (const k of ['customers', 'items']) {
    if (!n(k)) console.warn(`  note: the backup has no ${k} — nothing to carry over for that`);
  }

  seedBlock = '<script>window.SSV_SEED=' + inlineJs(seedJson) + ';</script>\n';
}

/* ---- 3. assemble ---- */
const icon = dataUri('assets/icon-180.png');
let html = read('quotation.html');

/* Every replacement below MUST go through a function. Passing these as replacement
   STRINGS corrupts them: $$ collapses to $, and $& $` $' splice in matched text. app.js
   uses $ and $$ as its two DOM helpers, so a string replacement rewrites every $$(...)
   call into $(...) and the app dies silently with no console error. */
const put = (s) => () => s;

html = html
  .replace('<link rel="icon" type="image/png" href="assets/boiler-logo.png">\n', put(''))
  .replace('<link rel="apple-touch-icon" href="assets/icon-180.png">\n', put(''))
  .replace('<link rel="icon" type="image/png" href="assets/boiler-logo.png">\r\n', put(''))
  .replace('<link rel="apple-touch-icon" href="assets/icon-180.png">\r\n', put(''))
  .replace('src="assets/boiler-logo.png"', put('src="' + boiler + '"'))
  .replace('<link rel="stylesheet" href="assets/ui.css">',
    put('<style>\n/* ---- assets/ui.css ---- */\n' + ui + '\n</style>'))
  .replace('<link rel="stylesheet" href="assets/document.css">',
    put('<style>\n/* ---- assets/document.css ---- */\n' + doc + '\n</style>'))
  /* The archive bundle is deliberately LEFT OUT of the phone file.

     It is ~1 MB of source data whose only purpose is the one-off import, and nobody is
     going to sit on a phone importing 199 historical documents. The phone gets the
     RESULT instead: run the import on the PC, download a backup, and rebuild this file
     with that backup — the imported customers, price list and history are then baked in
     as the seed, at a fraction of the size.

     Removing the tag rather than ignoring it matters: a src="assets/…" left behind is a
     reference to a folder that will not be beside the file on a phone. */
  /* (?!<!--) is not decoration. Without it the lazy [^]*? is free to start at the FIRST
     comment in the document and run all the way down to this script tag, because the
     match only has to END here — which is exactly what it did: 34,915 of the page's
     35,452 characters, the whole application markup, silently deleted from every phone
     build. Forbidding a second comment-open inside the match pins it to the comment
     immediately above the tag. The assertion further down is the real safety net. */
  .replace(/<!--(?:(?!<!--)[^])*?-->\s*<script src="assets\/archive-data\.js"><\/script>\n?/,
    put('<!-- The archive bundle is not inlined here; see make-phone-file.mjs. Import on\n' +
        '     the PC, back up, and rebuild this file to carry the result. -->\n'))
  /* storage.js goes in ahead of app.js, in the same order as the page, because app.js
     opens the store at boot. Ahead of both goes the one line that makes this file the
     phone: the role decides which documents may be CREATED here — no new GST invoices
     for now — while every template, including the invoice, stays in the file so that an
     invoice already in the data still opens and prints. Nothing is read from the phone
     itself to work this out; the build simply declares what it is. */
  .replace('<script src="assets/storage.js"></script>',
    put('<script>window.SSV_DEVICE_ROLE = \'phone\';</script>\n' +
        '<script>\n/* ---- assets/storage.js ---- */\n' + inlineJs(store) + '\n</script>'))
  /* merge.js goes in ahead of app.js for the same reason storage.js does: the app looks
     for the merge rules when it wires up the Settings screen. Without it the phone would
     still run, and simply have no way to add the PC's work to its own. */
  .replace('<script src="assets/merge.js"></script>',
    put('<script>\n/* ---- assets/merge.js ---- */\n' + inlineJs(mergeRules) + '\n</script>'))
  .replace('<script src="assets/doc-utils.js"></script>',
    put('<script>\n/* ---- assets/doc-utils.js ---- */\n' + inlineJs(docUtils) + '\n</script>'))
  .replace('<script src="assets/app.js"></script>',
    put(seedBlock + '<script>\n/* ---- assets/app.js ---- */\n' + inlineJs(js) + '\n</script>'));

/* Only attribute references matter. Plain mentions of "assets/ui.css" are expected —
   the inlined blocks are labelled with the file they came from. */
const linkRefs = [...html.matchAll(/(?:href|src)\s*=\s*["'](assets\/[^"']*)["']/g)].map((m) => m[1]);
if (linkRefs.length) {
  throw new Error('these still point at the assets folder and would break on a phone: ' +
                  linkRefs.join(', '));
}

/* Home-screen icon plus the iOS meta that makes an added-to-home-screen page open
   without Safari's chrome, so it behaves like an installed app. */
html = html.replace('</head>', put(
  '<link rel="apple-touch-icon" href="' + icon + '">\n' +
  '<link rel="icon" href="' + icon + '">\n' +
  '<meta name="apple-mobile-web-app-capable" content="yes">\n' +
  '<meta name="apple-mobile-web-app-status-bar-style" content="default">\n' +
  '<meta name="apple-mobile-web-app-title" content="SSV Quotes">\n' +
  '<meta name="mobile-web-app-capable" content="yes">\n' +
  '<meta name="theme-color" content="#172B4D">\n' +
  '</head>'));

/* A generated file should say so, or someone will edit it and lose the change. */
html = html.replace('<body>', put(
  '<body>\n<!-- GENERATED FILE — do not edit. Built by make-phone-file.mjs from\n' +
  '     quotation.html + assets/. Edit those, then run the script again. -->'));

/* Regression guard for the $$ trap above: if the script was mangled the count drops,
   and the failure is otherwise invisible — the page loads, throws nothing, and simply
   never renders. */
const count = (s, sub) => s.split(sub).length - 1;
for (const token of ['$$(', '$(']) {
  const want = count(js, token), got = count(html, token);
  if (got !== want) {
    throw new Error(`inlined script is corrupt: "${token}" appears ${got} times, expected ` +
                    `${want}. A replacement string ate a $ — use put() for every replace.`);
  }
}

/* The page itself must still be in the page.

   A phone build with no markup loads without error, throws nothing, and shows a blank
   screen — the failure is completely silent, and one over-greedy replacement above
   produced exactly that for every build made since the archive was added. Counting the
   landmarks costs nothing and makes that impossible to ship again. */
const LANDMARKS = ['id="sheet"', 'id="tabs"', 'id="view-editor"', 'id="view-settings"',
                   'id="linesBody"', 'id="histBody"', 'id="acPanel"', 'id="layoutStrip"',
                   'id="s_deviceLabel"', 'id="newDocChoices"',
                   'id="mergeDialog"', 'id="conflictList"', 'id="btnMerge"'];
const missing = LANDMARKS.filter((s) => !html.includes(s));
if (missing.length) {
  throw new Error('the built page has lost its markup — a replacement above matched too ' +
                  'much. Missing: ' + missing.join(', '));
}
/* Length is the blunter version of the same check: the body cannot have shrunk. */
const bodyOf = (s) => s.slice(s.indexOf('<body'));
const srcBody = bodyOf(read('quotation.html')).replace(/<script[^>]*><\/script>/g, '');
const outBody = bodyOf(html);
if (outBody.length < srcBody.length * 0.9) {
  throw new Error(`the built body is ${outBody.length} characters against the source's ` +
                  `${srcBody.length} — markup has been dropped.`);
}

fs.writeFileSync(path.join(HERE, OUT), html, 'utf8');
console.log(`${OUT}  ${(Buffer.byteLength(html) / 1024 / 1024).toFixed(2)} MB  ` +
            `(css ${(ui.length + doc.length) / 1024 | 0} KB, js ${(js.length + store.length) / 1024 | 0} KB, ` +
            `images ${(logo.length + sign.length + icon.length) / 1024 | 0} KB)`);
