/* diag.js — the packaged application's self-check.

   This is NOT part of the application. It is injected into the window only when the
   SSV_DIAG environment variable names a file to write, and it exists so that the claims
   made about the desktop build can be recorded from inside the real, installed
   executable rather than asserted from outside it.

   It drives the app the way a person does — clicking the tabs, typing into the fields,
   pressing Save — and writes down what actually happened: which storage opened, the
   database name and version, the migration state, the device identity, the next invoice
   number, what the type-ahead found, and what the four templates printed.

   Steps are chosen with SSV_DIAG_OPTS. Everything is optional except the report. */
(function () {
  var TARGET = '__SSV_DIAG_TARGET__';
  var OPTS = __SSV_DIAG_OPTIONS__;
  var invoke = window.__TAURI__.core.invoke;

  var out = { at: new Date().toISOString(), opts: OPTS, steps: [], problems: [] };
  var $ = function (id) { return document.getElementById(id); };
  var $$ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var tab = function (n) {
    var b = document.querySelector('#tabs [data-view="' + n + '"]');
    if (b) b.click();
  };
  var fire = function (el, type) { el.dispatchEvent(new Event(type || 'input', { bubbles: true })); };
  var typeInto = function (el, v) { el.focus(); el.value = v; fire(el); };
  var tap = function (el) {
    el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  };
  var opts = function () { return $$('#acPanel .ac-opt'); };
  var optText = function () {
    return opts().map(function (o) { return o.textContent.replace(/\s+/g, ' ').trim(); });
  };
  var note = function (s) { out.steps.push(s); };

  async function ready() {
    for (var i = 0; i < 160; i++) {
      if (window.SSVStore && window.SSVDevice && $('sheet') &&
          $('sheet').textContent.replace(/\s/g, '').length > 200) return true;
      await sleep(250);
    }
    return false;
  }

  /* ---- what the packaged application is actually running on ---- */
  async function report() {
    var S = window.SSVStore, D = window.SSVDevice;
    out.origin = { href: location.href, origin: location.origin, protocol: location.protocol };
    out.storage = {
      mode: S.storageMode(),
      usingIndexedDB: S.storageMode() === 'idb',
      describes: S.describe(),
      database: S.DB_NAME,
      version: S.DB_VERSION,
      stores: S.STORE_NAMES.slice().sort(),
      available: S.available(),
      lastError: S.errorText(),
      legacyLocalStorageFound: S.legacyExists(),
      migrationFlagSet: S.migrationDone()
    };
    try { out.storage.migrationRecord = await S.getMeta('migration'); } catch (e) {}
    try { out.storage.schemaRecord = await S.getMeta('schema'); } catch (e) {}
    try { out.counts = await S.counts(); } catch (e) { out.problems.push('counts: ' + e.message); }

    out.device = D.record();
    out.device.ephemeral = D.ephemeral();
    out.numbering = { next: {}, safety: {}, issuers: {} };
    ['invoice', 'quotation', 'delivery_challan', 'proforma_invoice'].forEach(function (k) {
      out.numbering.next[k] = D.nextNumber(k);
      out.numbering.issuers[k] = D.issuersOf(k);
      var s = D.numberingSafety(k);
      out.numbering.safety[k] = { safeToday: s.safeToday, safeWhenShared: s.safeWhenShared };
    });
    out.numbering.collisions = D.numberCollisions();
    out.fingerprint = await fingerprint();
    /* "This browser is not saving your work" is only supposed to appear when a write has
       actually failed. If it is up, the run has to say so and say why. */
    out.notSavingBannerShown = !$('storageWarning').hidden;
    try {
      await window.SSVStore.setMeta('diagWriteProbe', { at: new Date().toISOString() });
      out.writeProbe = 'ok';
    } catch (e) { out.writeProbe = String((e && e.message) || e); }
    note('report');
  }

  /* ---- the archive, imported inside the desktop app ---- */
  async function runImport() {
    tab('import');
    await sleep(400);
    var b = $('btnRunImport');
    if (!b) { out.problems.push('the Import screen has no Run button'); return; }
    b.click();
    for (var i = 0; i < 240; i++) {
      await sleep(500);
      var c = await window.SSVStore.counts();
      if (c.documents > 100 && c.products > 300) { out.afterImport = c; break; }
    }
    out.importLog = (function () {
      var el = $('importSummary');
      return el ? el.textContent.replace(/\s+/g, ' ').trim().slice(0, 400) : null;
    })();
    note('import');
  }

  /* ---- restoring a backup file, which is the documented way data moves here ---- */
  async function restore(json) {
    var data = JSON.parse(json);
    out.restore = { documentsInFile: (data.quotes || []).length,
                    productsInFile: (data.items || []).length,
                    customersInFile: (data.customers || []).length,
                    madeOn: data._export && data._export.device
                            ? data._export.device.deviceLabel : null };
    var input = $('importFile');
    var file = new File([json], 'ssv-backup.json', { type: 'application/json' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    for (var i = 0; i < 120; i++) {
      await sleep(500);
      var c = await window.SSVStore.counts();
      if (c.documents === out.restore.documentsInFile) { out.restore.after = c; break; }
    }
    out.restore.deviceAfter = window.SSVDevice.record();
    note('restore');
  }

  /* ---- the type-ahead, on whatever data is now loaded ---- */
  async function typeahead() {
    tab('editor');
    await sleep(300);
    $('btnNewQuote').click();
    await sleep(200);
    var pick = document.querySelector('#newDocChoices [data-layout="A"]');
    if (pick) pick.click();
    await sleep(400);

    var t = {};
    var row = document.querySelectorAll('#linesBody tr')[0];
    var desc = row.querySelector('[data-f="description"]');

    var probe = async function (label, text) {
      typeInto(desc, text);
      await sleep(150);
      t[label] = { typed: text, found: optText().slice(0, 4) };
    };
    await probe('wordStart', 'hr pl');
    await probe('hsn', '7208');
    await probe('fractionSize', '1 ½');
    await probe('inchSize', '1-inch');
    await probe('noRate', 'bend');

    typeInto(desc, '');
    await sleep(120);
    var cust = $('c_name');
    typeInto(cust, 'armt');
    await sleep(150);
    t.customer = { typed: 'armt', found: optText().slice(0, 4) };
    typeInto(cust, '');
    await sleep(100);
    out.typeahead = t;
    note('typeahead');
  }

  /* ---- the four templates, printed by the packaged application ---- */
  async function pdfs(dir) {
    var WANT = { invoice: 'A', delivery_challan: 'B', quotation: 'C', proforma_invoice: 'C2' };
    out.pdfs = {};
    for (var key in WANT) {
      try {
        tab('history');
        await sleep(400);
        if ($('histSource')) { $('histSource').value = 'imported'; }
        if ($('histType')) { $('histType').value = key; }
        if ($('histSource')) fire($('histSource'), 'change');
        await sleep(500);
        /* the fullest document of that type, chosen through the screen itself */
        var btns = $$('#histBody [data-open]');
        var best = null, bestN = -1;
        btns.slice(0, 200).forEach(function (b) {
          var n = (b.closest('tr').textContent.match(/\d/g) || []).length;
          if (n > bestN) { bestN = n; best = b; }
        });
        if (!best) { out.pdfs[key] = { error: 'no imported document of this type' }; continue; }
        best.click();
        await sleep(1200);
        var file = dir + '\\tauri-' + key + '.pdf';
        var okPrint = await invoke('diag_pdf', { path: file });
        out.pdfs[key] = {
          number: $('q_number').value,
          layout: $('sheet').getAttribute('data-layout'),
          pageLabel: $('pageCount') ? $('pageCount').textContent.trim() : '',
          sheetChars: $('sheet').textContent.replace(/\s+/g, ' ').trim().length,
          totals: (function () {
            var el = $('totalsPreview');
            return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
          })(),
          printed: okPrint,
          file: file
        };
      } catch (e) {
        out.pdfs[key] = { error: String(e && e.message || e) };
      }
    }
    note('pdfs');
  }

  /* ---- make a document and save it, so the next launch can look for it ---- */
  async function make(mark) {
    tab('editor');
    await sleep(300);
    $('btnNewQuote').click();
    await sleep(200);
    var pick = document.querySelector('#newDocChoices [data-layout="A"]');
    if (pick) pick.click();
    await sleep(400);
    out.made = { numberOffered: $('q_number').value, note: $('numberNote').textContent.trim() };

    typeInto($('c_name'), mark);
    await sleep(200);
    /* the type-ahead offers "add new customer" as the first row; take it */
    if (opts().length) tap(opts()[0]);
    await sleep(300);
    var field = function (f) {
      /* re-queried every time: picking a product re-renders the table, and a reference
         held across that points at a row the page has already thrown away */
      return document.querySelectorAll('#linesBody tr')[0].querySelector('[data-f="' + f + '"]');
    };
    typeInto(field('description'), 'DESKTOP BUILD TEST LINE');
    await sleep(250);
    if (opts().length && /Add/.test(optText()[0] || '')) tap(opts()[0]);
    await sleep(400);
    typeInto(field('qty'), '3');
    await sleep(150);
    typeInto(field('unitPrice'), '1250');
    await sleep(400);
    out.made.lineOnScreen = {
      qty: field('qty').value, price: field('unitPrice').value,
      totals: $('totalsPreview').textContent.replace(/\s+/g, ' ').trim()
    };

    $('btnSaveQuote').click();
    await sleep(1200);
    out.made.savedAs = $('q_number').value;
    out.made.noteAfter = $('numberNote').textContent.trim();
    out.made.nextAfter = window.SSVDevice.nextNumber('invoice');
    out.made.deviceOnDocument = (await window.SSVStore.readAll('documents'))
      .filter(function (q) { return q.number === out.made.savedAs; })
      .map(function (q) { return q.deviceId; })[0] || null;
    note('make');
  }

  /* ---- and, on a later launch, look for it ---- */
  async function check(mark) {
    var docs = await window.SSVStore.readAll('documents');
    var found = docs.filter(function (q) {
      return q.customer && q.customer.name === mark;
    });
    out.check = {
      documentsInStore: docs.length,
      found: found.length,
      number: found.length ? found[0].number : null,
      total: found.length ? (found[0].lines || []).reduce(function (s, l) {
        return s + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0);
      }, 0) : null,
      deviceId: found.length ? found[0].deviceId : null,
      nextInvoice: window.SSVDevice.nextNumber('invoice')
    };
    note('check');
  }

  /* ---- the two native dialogs ----
     Pressing the real buttons and then waiting, because a Save dialog is answered by a
     person and there is no honest way to test it without one. The keystrokes come from
     outside; all this does is press the button, wait, and write down what happened. */
  async function clickDialog(which, waitMs) {
    out.dialog = out.dialog || {};
    tab('settings');
    await sleep(600);
    /* The real button, pressed the way a person presses it. The dialog that opens is
       answered from outside (see dialog-drive.ps1). The toast is sampled all the way
       through rather than once at the end, because it fades: a message read only after
       the fact is a message nobody can report. */
    $(which === 'save' ? 'btnExport' : 'btnImport').click();
    var seen = [];
    var ms = waitMs || 20000;
    for (var i = 0; i < ms / 250; i++) {
      await sleep(250);
      var t = $('toast');
      if (t && !t.hidden) {
        var text = t.textContent.replace(/\s+/g, ' ').trim();
        if (text && seen.indexOf(text) < 0) seen.push(text);
      }
    }
    out.dialog[which] = {
      messages: seen,
      counts: await window.SSVStore.counts(),
      device: window.SSVDevice.record().deviceId,
      dataOrigin: window.SSVDevice.record().dataOrigin,
      fingerprint: await fingerprint()
    };
    note('dialog:' + which);
  }

  /* The storage layer's own content hash, over every number, total, rate and alias in
     the database. Taken before a backup and again after a restore, it answers "did
     anything change?" without listing 199 documents. */
  async function fingerprint() {
    try {
      var data = await window.SSVStore.loadAll();
      var f = window.SSVStore.fingerprint(data || {});
      return { hash: f.hash, counts: f.counts, parts: f.parts };
    } catch (e) { return { error: String(e && e.message || e) }; }
  }

  async function run() {
    try {
      out.appStarted = await ready();
      if (!out.appStarted) out.problems.push('the application did not finish starting');
      await report();
      if (OPTS.import) await runImport();
      if (OPTS.restoreJson) await restore(OPTS.restoreJson);
      if (OPTS.typeahead) await typeahead();
      if (OPTS.pdfDir) await pdfs(OPTS.pdfDir);
      if (OPTS.make) await make(OPTS.make);
      if (OPTS.clickBackup) await clickDialog('save', OPTS.dialogWait);
      if (OPTS.clickRestore) await clickDialog('open', OPTS.dialogWait);
      if (OPTS.check) await check(OPTS.check);
      if (OPTS.watchSeconds) {
        /* Sit and watch, because "not saving your work" is raised by a write that fails
           — which may be seconds after the page has settled, not at boot. */
        out.watch = { bannerAppearedAfterMs: null, toasts: [] };
        for (var w = 0; w < OPTS.watchSeconds * 4; w++) {
          await sleep(250);
          var t = $('toast');
          if (t && !t.hidden) {
            var msg = t.textContent.replace(/\s+/g, ' ').trim();
            if (msg && out.watch.toasts.indexOf(msg) < 0) out.watch.toasts.push(msg);
          }
          if (out.watch.bannerAppearedAfterMs === null && !$('storageWarning').hidden) {
            out.watch.bannerAppearedAfterMs = w * 250;
          }
        }
        note('watch');
      }
      if (OPTS.import || OPTS.restoreJson || OPTS.make) {
        /* whatever the steps did, say what the store holds at the end */
        out.finalCounts = await window.SSVStore.counts();
        out.finalStorageMode = window.SSVStore.storageMode();
      }
    } catch (e) {
      out.problems.push('fatal: ' + String(e && e.stack || e));
    }
    try {
      await invoke('diag_write', { path: TARGET, json: JSON.stringify(out, null, 2) });
    } catch (e) {}
    if (!OPTS.stayOpen) { try { await invoke('diag_exit'); } catch (e) {} }
  }

  run();
})();
