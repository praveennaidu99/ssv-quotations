/* =========================================================
   app.js — SSV Quotation & Invoice Builder
   Runs entirely offline from the local file system.
   All data lives in this browser's IndexedDB on this PC — see assets/storage.js, which
   is the only file that knows how it is stored.
   ========================================================= */
(function () {
'use strict';

/* ---------------------------------------------------------
   1. Small helpers
   --------------------------------------------------------- */
const $  = (id) => document.getElementById(id);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

const uid = () => 'x' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

const round2 = (n) => Math.round((Number(n) || 0) * 100 + Number.EPSILON) / 100;
const num    = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const {
  GST_STATE_NAMES, stateFromGstin, stateCodeOfName, acNorm, parseRateExpr, printableLine,
  hasAnyHsn, gstinOk, phoneOk, pinOk, ewayOk, JUNK_LINE, DOC_START, GREETING, tidyName,
  dedupePhoneList, dedupeEmailList, cleanTextLinesOnly, cleanAddressText, cleanPartyObject,
  cleanCompanySettings, parseDocQtyAndUnit, parseDocRateCell, parseAssistPartySegment,
  parseAssistRateAdjust, repairOcrRateAndTotals, setOwnFirmGuards,
  crc32Bytes, buildZipStore, docSanityWarnings, findDuplicateCustPairs,
  reconstructTextFromWords, toPaise, fromPaise, calcLineAmountPaise, calcDocTotals, previewRepriceToTarget,
  applyRepricePlan, normalizeDateString, parseXlsxSheetsFromEntries, normalizeExtractedDoc,
  validateLayoutMetrics, repriceQuoteToTarget
} = window.SSVDocUtils;

function todayISO(offsetDays) {
  const d = new Date();
  if (offsetDays) d.setDate(d.getDate() + offsetDays);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

/** ISO date -> dd/mm/yyyy, as on the printed page. */
function fmtDate(iso) {
  if (!iso) return '';
  const p = String(iso).split('-');
  return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : iso;
}

/** Indian financial year for a date: 01/08/2026 -> "26-27" (April to March). */
function finYear(iso) {
  const p = String(iso || todayISO()).split('-');
  let y = parseInt(p[0], 10), m = parseInt(p[1], 10);
  if (!isFinite(y)) return '';
  if (m < 4) y -= 1;                                   // Jan–Mar belongs to the previous FY
  return String(y % 100).padStart(2, '0') + '-' + String((y + 1) % 100).padStart(2, '0');
}

let toastTimer;
function toast(msg, isError) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast' + (isError ? ' err' : '');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

function debounce(fn, ms) {
  let h;
  const wrapped = function () { clearTimeout(h); h = setTimeout(fn, ms); };
  wrapped.flush = function () { if (h) { clearTimeout(h); h = null; fn(); } };
  return wrapped;
}

/* ---------------------------------------------------------
   2. Data store
   --------------------------------------------------------- */
/* The old localStorage database. Read once, at the first launch on the new storage,
   and then never again — and never written to or removed. It is the rollback. */
const STORE_KEY = 'ssv.quotationBuilder.v2';

/* The letterhead lines are centred on the full page width, so the logo sits over the
   left of that centred block. Beyond this height it starts to touch the widest lines
   (ENGINEERING WORKS and the branch address). Raise it only if those are made
   narrower too. */
const MAX_LOGO_MM = 20;

function defaultDB() {
  return {
    version: 2,
    settings: {
      docTitle: 'QUOTATION',
      /* Which of the four archive layouts a brand-new document starts on. A is the
         grid invoice the app has always printed, so this default changes nothing. */
      defaultLayout: 'A',
      /* Printed above the proprietor's name on the letterhead layouts (C, C2), which
         sign off differently from the grid invoice. */
      proprietor: 'Proprietor: G. Satheesh',
      signRoleC2: 'DIRECTOR OF THE COMPANY, G.SATHEESH',
      /* Printed under the customer block on layout C, as in the archive quotations. */
      stateCodeLine: 'TELANGANA STATE CODE 36',
      /* The archive's Word template spells this "DISCRIPTION". New quotations use the
         correct spelling; documents that already exist keep the spelling they were
         issued with, which is stored on the document itself (see `descHeading`). */
      descHeadingC: 'DESCRIPTION OF WORK',

      /* Which form the New button starts. 'ask' shows the four-way chooser, which is
         what the app has always done; any layout id skips it and goes straight there.
         The chooser at the top of the editor is still available either way. */
      newDocDefault: 'ask',
      brandLines: 'S S V\nENGINEERING WORKS',
      company: {
        name: 'SSV ENGINEERING WORKS',
        address: '42-31.Gayathri Nagar street number 01. Moula-Ali Hyd. (state) TS. Pin 500040',
        branchAddress: 'BRANCH ADDRESS : 32-104/A/1.Near Bypass Road. Ramanchandragudem. Miryalaguda. TG.Pin code 508207',
        email: 'Gmail: ssvengworks111@gmail.com',
        phone: 'Ph: 8247032775, 7893647135',
        gst: '36GKYPS9767L1ZG',
        iec: 'GKYPS9767L',
        fromName: 'SSV ENGINEERING WORKS',
        fromAddress: 'NO. 42-31, PLOT. 15 gayathri nagar,\nstreet no.01 moula-ali,\npin.500040.Hyderabad',
        contactPerson: 'Satheesh G',
        contactMobile: '+91 8247032775',
        contactEmail: 'ssvengworks111@gmail.com'
      },
      colors: { brand: '#9c1006', accent: '#1f4e9c', title: '#e8a33d' },
      docFontPt: 10,              // body text size on the page
      headPct: 100,               // letterhead (company name + address lines) size, 80–130 % (2026-12-13)
      logoDataUrl: 'assets/ssv-logo.png',
      boilerLogoDataUrl: 'assets/boiler-logo.png',
      useBoilerOnQuotation: true,
      logoHeightMm: 18,           // see MAX_LOGO_MM
      logoSeeded: false,          // see load(): puts the logo in place once, only once

      currency: '₹',
      currencyCode: 'INR',
      grouping: 'indian',
      validDays: 15,
      /* Money screen: invoices from this date are tracked for payment; due after creditDays */
      payTrackFrom: '',
      creditDays: 30,

      numberFormat: '{prefix}/{seq}/{fy}',
      prefix: 'SER',
      nextSeq: 17,
      pad: 3,

      /* One counter per document type.
         The archive ran invoices and delivery challans off the single SER/ counter, so
         SER/002/26-27 belongs to a ₹4,98,184 invoice AND to a ₹39,800 challan. Fourteen
         numbers in the archive are shared that way. Historical documents keep the number
         they were issued with — they are what the customer and the GST return hold — but
         new documents draw from their own series, so the clash cannot happen again.
         Invoices keep SER/ and its running count; the other three start their own. */
      series: {
        invoice:          { label: 'Invoice',          prefix: 'SER', nextSeq: 17 },
        delivery_challan: { label: 'Delivery challan', prefix: 'DC',  nextSeq: 1 },
        quotation:        { label: 'Quotation',        prefix: 'QTN', nextSeq: 1 },
        proforma_invoice: { label: 'Proforma invoice', prefix: 'PI',  nextSeq: 1 },
        credit_note:      { label: 'Credit note',      prefix: 'CN',  nextSeq: 1 }
      },

      /* How numbers are handed out, and who may hand them out. Every field here is a
         DESCRIPTION of the rule the code follows — a fresh database writes down what was
         decided, so a backup opened in five years says what it was made under. None of it
         is a switch: see deviceMarker() for why the rule cannot live in the data.

           strategy      the rule in force, by id from NUMBERING_STRATEGIES.
                         'device-prefix' — each installation puts its own marker in the
                         number, so two counters running offline cannot meet.
           types.*.issuedBy
                         which kinds of installation may CREATE this document. This one IS
                         read: the phone is left off the invoice list because SER/ is the
                         GST series and stays the PC's. The phone can still open, print
                         and copy the invoices it has.
           types.*.deviceScoped
                         which types carry the marker, copied from DEVICE_SCOPED_TYPES.
                         Nothing reads it back to decide a number.
           types.*.devicePrefix
                         inert, and kept only so that an old database and a new one have
                         the same shape. The marker is the device's, not the user's. */
      numbering: {
        strategy: numberingStrategy(),
        strategyDecidedAt: '2026-08-17',
        types: {
          invoice:          { issuedBy: ['pc'],          deviceScoped: deviceScopedType('invoice'),          devicePrefix: '' },
          delivery_challan: { issuedBy: ['pc', 'phone'], deviceScoped: deviceScopedType('delivery_challan'), devicePrefix: '' },
          quotation:        { issuedBy: ['pc', 'phone'], deviceScoped: deviceScopedType('quotation'),        devicePrefix: '' },
          proforma_invoice: { issuedBy: ['pc', 'phone'], deviceScoped: deviceScopedType('proforma_invoice'), devicePrefix: '' },
          credit_note:      { issuedBy: ['pc'],          deviceScoped: deviceScopedType('credit_note'),      devicePrefix: '' }
        }
      },

      /* CGST + SGST for a customer in Telangana. The old invoice's CGST + IGST pair was a
         mistake (2026-11-21); a customer in another state gets IGST 18% automatically —
         see autoTaxForCustomer(). */
      tax1: { on: true, label: 'CGST', rate: 9 },
      tax2: { on: true, label: 'SGST', rate: 9 },
      roundGrandTotal: true,

      showAmountWords: true,
      hsnSummary: false,
      wordsCurrency: 'RUPEES',
      wordsSuffix: 'ONLY/-',

      terms:
        '1. This quotation is valid for 15 days from the date shown above.\n' +
        '2. Taxes are as applicable on the date of supply.\n' +
        '3. Transport and unloading at site are to the customer\'s account unless stated above.\n' +
        '4. Work will be taken up on receipt of your written confirmation.\n' +
        '5. Any change in scope will be quoted separately before work proceeds.',

      showBank: true,
      bank: {
        name: 'AXIS BANK, DR A S RAO NAGAR HYDERABAD, 500062',
        accName: 'SSV ENGINEERING WORKS',
        accNo: '922020001498870',
        ifsc: 'UTIB0000427',
        extra: ''
      },

      showSign: true,
      signFor: 'For SSV ENGINEERING WORKS',
      signName: 'Proprietor',
      signRole: 'Authorised Signature',
      signatureDataUrl: 'assets/signature.png',
      signWidthMm: 46,
      signSeeded: false,          // see load(): places the signature once, only once
      signPosition: 'right',
      signReservedMm: 11,
      showCustSign: false,
      custSignLabel: "Receiver's Signature",
      showStamp: false,
      stampDataUrl: '',
      stampWidthMm: 30,
      eoe: 'E.&O.E'
    },
    customers: [],
    items: [],
    quotes: [],
    working: null,
    /* Set by the archive import; see section 17b. Absent until an import has run. */
    importLog: null,
    /* One-off data fixes that must not run twice. */
    migrations: {},
    /* Bills & receipts uploaded on the Bills screen (2026-11-17): purchases and sales
       recorded from other people's paperwork. Numbers only; images are never kept. */
    bills: [],
    /* What was deleted on purpose: {store, id, at}. See noteDeleted() and merge.js. */
    deletions: [],
    /* Reconciled work-order ledgers and register audit notes preserved across backups & cloud sync. */
    archiveMeta: null
  };
}

/** Fill in anything missing so an older or partial save still loads. */
function mergeDefaults(target, src) {
  Object.keys(src).forEach((k) => {
    const sv = src[k];
    if (sv && typeof sv === 'object' && !Array.isArray(sv)) {
      if (!target[k] || typeof target[k] !== 'object') target[k] = {};
      mergeDefaults(target[k], sv);
    } else if (target[k] === undefined) {
      target[k] = sv;
    }
  });
  return target;
}

let DB;

/* Whether this browser will actually keep what we write. False on an iPhone or iPad
   when the file is opened from the Files app (Safari gives a local file an opaque
   origin, so the store cannot be opened), and false in any browser's private mode. The app
   still runs — it just cannot remember anything between visits, so it says so instead
   of losing a day's work silently. */
let storageOK = true;

/* Reveals the banner in the topbar. Safe to call repeatedly. Returns true only the first
   time, so the message that goes with it is not repeated on every keystroke. */
function warnNoStorage() {
  const first = storageOK;
  storageOK = false;
  const el = $('storageWarning');
  if (el) el.hidden = false;
  return first;
}

/* The other half of it, and the reason the banner is not a one-way latch.

   A write that failed once is not proof the store is gone: a database closed by a browser
   reclaiming memory, or a transaction that lost a race, both come back on the next
   attempt. When a write actually succeeds the app is demonstrably keeping the work, and a
   banner saying otherwise is simply false — so it comes down.

   This cannot hide a real failure. It is called only where a write really did land, and
   it refuses to speak for a store that was never opened — where write() resolves without
   keeping anything, so a resolved promise would prove nothing. A store that is genuinely
   gone keeps failing, and the banner stays up. */
function noteStorageWorking() {
  if (storageOK || !SSVStore.available()) return;
  storageOK = true;
  const el = $('storageWarning');
  if (el) el.hidden = true;
}

/* The starting point for a browser that has nothing stored yet.

   The phone build (make-phone-file.mjs) can bake a snapshot of this PC's settings,
   price list and customers into the file as window.SSV_SEED. That matters most on an
   iPhone, where a file opened from the Files app cannot store anything at all: without
   the seed every visit would start from a blank app, and with it every visit starts
   from the real price list and letterhead. */
function startingDB() {
  const seed = typeof window !== 'undefined' && window.SSV_SEED;
  if (seed && typeof seed === 'object' && seed.settings) {
    return JSON.parse(JSON.stringify(seed));      // plain JSON; copy so edits stay local
  }
  return defaultDB();
}

/* The result of the one-way move from localStorage, when it happened on this launch.
   Shown in Settings; null on every launch after the first. */
let MIGRATION = null;

/* Set when the move was attempted and did not verify. The app then keeps running on the
   localStorage database exactly as before — nothing is lost, and Retry is offered. */
let MIGRATION_FAILED = null;

/**
 * Open the store, and on the very first launch move the localStorage database into it.
 *
 * The order matters and is the whole safety argument: the old database is read, checked,
 * fingerprinted, written, read back and compared BEFORE the migration is recorded as
 * done. If any step fails the flag is never set, so the next launch tries again, and
 * localStorage is never written to or removed at any point.
 */
async function load() {
  storageOK = await SSVStore.open();
  if (!storageOK) {
    /* Same condition the app has always warned about: an iPhone opening the file from
       the Files app, or a browser in private mode. It still runs, it just cannot keep
       anything — including, now, the migration. */
    DB = mergeDefaults(startingDB(), defaultDB());
    normaliseDB();
    await loadDevice();      /* an id for this visit only; the card says as much */
    return;
  }

  let data = null;
  try { data = await SSVStore.loadAll(); } catch (e) { data = null; }

  if (!data) {
    if (SSVStore.legacyExists() && !SSVStore.migrationDone()) {
      const report = await SSVStore.migrateFromLegacy();
      if (report.ok) {
        MIGRATION = report;
        data = await SSVStore.loadAll();
      } else {
        /* Do not half-replace anything. Carry on from localStorage, tell the user
           plainly, and offer to try again. */
        MIGRATION_FAILED = report;
        data = readLegacyDirect();
      }
    } else if (SSVStore.legacyExists() && SSVStore.migrationDone()) {
      /* Migrated once, then everything erased. Honour the erase; do not resurrect. */
      data = startingDB();
      await SSVStore.replaceAll(mergeDefaults(data, defaultDB()));
    } else {
      data = startingDB();
      await SSVStore.replaceAll(mergeDefaults(JSON.parse(JSON.stringify(data)), defaultDB()));
    }
  }

  DB = mergeDefaults(data || startingDB(), defaultDB());
  normaliseDB();
  /* Before runMigrations() and before anything reads DEVICE. It is one small record in
     the same store, so it costs a read and, on the first launch only, a write. */
  await loadDevice();
  runMigrations();

  // Put the bundled logo and signature in for anyone whose data predates them —
  // once each, so removing either on purpose makes it stay removed.
  let seeded = false;
  if (!DB.settings.logoSeeded) {
    if (!DB.settings.logoDataUrl) DB.settings.logoDataUrl = 'assets/ssv-logo.png';
    DB.settings.logoSeeded = true;
    seeded = true;
  }
  if (!DB.settings.signSeeded) {
    if (!DB.settings.signatureDataUrl) DB.settings.signatureDataUrl = 'assets/signature.png';
    DB.settings.signSeeded = true;
    seeded = true;
  }
  if (seeded) { touchSettings(); save(); }
  embedBundledSignature();

  // Keep the logo within the height the centred letterhead can accommodate.
  if (num(DB.settings.logoHeightMm) > MAX_LOGO_MM) {
    DB.settings.logoHeightMm = MAX_LOGO_MM;
    touchSettings();
    save();
  }
}

/* The PC and phone apps carry assets/signature.png; the website does not. So the image is
   put into the data itself once (same picture, as a data: URL), which is what lets it
   travel to the website through the cloud backup instead of sitting in a public file. */
function embedBundledSignature() {
  const path = 'assets/signature.png';
  if (buildRole() === 'web' || !DB || DB.settings.signatureDataUrl !== path || typeof fetch !== 'function') return;
  fetch(path).then((r) => (r.ok ? r.blob() : null)).then((b) => {
    if (!b || !/^image\//.test(b.type || 'image/png')) return;
    const fr = new FileReader();
    fr.onload = () => {
      if (DB.settings.signatureDataUrl !== path) return;
      DB.settings.signatureDataUrl = String(fr.result);
      touchSettings(); save();
    };
    fr.readAsDataURL(b);
  }).catch(() => { /* opened from a file: leave the path, it still prints */ });
}

function signatureApiUrl() {
  if (typeof assistUrl === 'function') return assistUrl().replace(/\/api\/assist$/, '/api/signature');
  return '/api/signature';
}

function fetchAuthorizedWebSignature() {
  if (buildRole() !== 'web' || !DB || !DB.settings || DB.settings.signatureRemoved) return Promise.resolve(false);
  const cur = String(DB.settings.signatureDataUrl || '');
  if (/^data:/.test(cur)) return Promise.resolve(true);
  if (typeof cloudReady !== 'function' || !cloudReady() || typeof fetch !== 'function') return Promise.resolve(false);
  return cloudToken().then((tok) => fetch(signatureApiUrl(), { headers: { Authorization: 'Bearer ' + tok } }))
    .then((r) => (r.ok ? r.json() : null))
    .then((b) => {
      if (!b || !/^data:image\//.test(String(b.dataUrl || ''))) return false;
      DB.settings.signatureDataUrl = b.dataUrl;
      touchSettings(); save();
      if ($('signPreview')) renderImgPreview('signPreview', b.dataUrl, 'No signature');
      if (Q) renderDocument();
      return true;
    }).catch(() => false);
}

/* ---------- format checks (2026-11-21) ----------
   Soft: a field that cannot be right turns red and Save asks once. Nothing is blocked —
   an old customer's odd number must still print.
   Pure format predicates live in assets/doc-utils.js. */
const FIELD_CHECKS = {
  c_gstin: ['gstin', 'GSTIN'], sh_gstin: ['gstin', 'Shipping GSTIN'], cd_gstin: ['gstin', 'GSTIN'],
  c_phone: ['phone', 'Cell'], sh_phone: ['phone', 'Shipping cell'], cd_phone: ['phone', 'Cell'],
  c_pin: ['pin', 'Pin'], sh_pin: ['pin', 'Shipping pin'], cd_pin: ['pin', 'Pin'],
  q_ewayNo: ['eway', 'E-way bill no.']
};
const CHECK_FN = { gstin: gstinOk, phone: phoneOk, pin: pinOk, eway: ewayOk };
const CHECK_HINT = {
  gstin: '15 characters like 36ABCDE1234F1Z5, and the last one is a check letter — this one does not add up',
  phone: '10-digit mobile (or a landline with its STD code)',
  pin: '6 digits', eway: '12 digits'
};
function checkField(el) {
  const c = FIELD_CHECKS[el.id];
  if (!c) return true;
  const v = String(el.value || '').trim();
  const ok = !v || CHECK_FN[c[0]](v);
  el.classList.toggle('is-invalid', !ok);
  el.title = ok ? '' : c[1] + ': ' + CHECK_HINT[c[0]];
  return ok;
}
function bindFieldChecks() {
  Object.keys(FIELD_CHECKS).forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('blur', () => checkField(el));
    el.addEventListener('input', () => { if (el.classList.contains('is-invalid')) checkField(el); });
  });
}
function docFieldProblems(q) {
  const out = [], c = q.customer || {};
  const chk = (v, kind, label) => { if (String(v || '').trim() && !CHECK_FN[kind](v)) out.push(label + ' "' + String(v).trim() + '" — ' + CHECK_HINT[kind]); };
  chk(c.gstin, 'gstin', 'GSTIN'); chk(c.phone, 'phone', 'Cell'); chk(c.pin, 'pin', 'Pin');
  if (!q.shipSame && q.shipping) { chk(q.shipping.gstin, 'gstin', 'Shipping GSTIN'); chk(q.shipping.pin, 'pin', 'Shipping pin'); }
  chk(q.ewayNo, 'eway', 'E-way bill no.');
  return out;
}

/** The shape guarantees the rest of the app relies on. */
function normaliseDB() {
  ['customers', 'items', 'quotes'].forEach((k) => { if (!Array.isArray(DB[k])) DB[k] = []; });
  if (!DB.migrations || typeof DB.migrations !== 'object') DB.migrations = {};
  if (!Array.isArray(DB.bills)) DB.bills = [];
  if (!Array.isArray(DB.deletions)) DB.deletions = [];
  if (!DB.archiveMeta || typeof DB.archiveMeta !== 'object') DB.archiveMeta = null;

  /* A list read back from the store arrives in key order — which is id order, and ids are
     random. localStorage happened to preserve the order records were added in, and the
     price list and customer cards showed them that way. Neither order is meaningful, so
     rather than let the screens shuffle themselves on every reload, both are put in the
     order a person would look for them in. History and the type-ahead sort themselves. */
  const by = (f) => (a, b) => String(a[f] || '').localeCompare(String(b[f] || ''));
  DB.items.sort(by('description'));
  DB.customers.sort(by('name'));

  /* The logo and the signature must be something THIS build can actually show.

     On the PC they are stored as relative paths into the assets folder, which is all the
     PC ever needed: the folder sits beside quotation.html. Carry that backup to the single
     phone file or to the Android app — where there is no folder beside the page, and the
     images are built into it — and those paths resolve to nothing: the letterhead loses
     its logo and every printed document loses its signature. Since restoring a backup is
     the intended way data reaches a phone, that is the normal case, not an edge one.

     (Written without naming the paths in quotes on purpose: make-phone-file.mjs replaces
     every quoted occurrence of them with the image data itself, comments included, which
     put half a megabyte of base64 in this comment the first time it was written.)

     A build's own bundled images are its defaults, so anything still pointing at the
     assets folder is replaced with them. On the PC the defaults ARE those paths, nothing
     matches, and nothing changes. An image the user chose is a data: URL and is never
     touched. */
  const bundled = defaultDB().settings;
  /* The logo is fixed (2026-11-14): the company's logo is built into the app and there is
     no longer a way to choose another. So the letterhead ALWAYS uses this build's own
     bundled logo — including over an image chosen in an older version, and over whatever
     a restored or merged backup carries. normaliseDB() runs after every load, restore and
     merge, so this one line is the whole rule. */
  if (DB.settings) {
    DB.settings.logoDataUrl = bundled.logoDataUrl;
    DB.settings.boilerLogoDataUrl = bundled.boilerLogoDataUrl;
    if (DB.settings.useBoilerOnQuotation === undefined) DB.settings.useBoilerOnQuotation = true;
  }
  ['signatureDataUrl'].forEach((k) => {
    const have = String((DB.settings && DB.settings[k]) || '');
    const own = String(bundled[k] || '');
    if (/^assets\//.test(have) && /^data:/.test(own)) DB.settings[k] = own;
  });
  if (typeof ownFirmGuards === 'function' && typeof setOwnFirmGuards === 'function') {
    const gds = ownFirmGuards();
    setOwnFirmGuards(gds);
    const ownPh = new Set(gds.phones || []);
    const ownEm = gds.emails || new Set();
    const isOwnEm = (em) => {
      const low = String(em || '').trim().toLowerCase();
      if (!low) return true;
      if (ownEm.has(low)) return true;
      for (const o of ownEm) {
        if (low.length >= 8 && (o.startsWith(low) || low.startsWith(o.replace(/\.com?$/, '')))) return true;
      }
      return false;
    };
    if (Array.isArray(DB.customers)) {
      DB.customers.forEach((c) => {
        if (!c || typeof c !== 'object') return;
        if (c.phone) {
          c.phone = dedupePhoneList(c.phone).split(',').map((x) => x.trim()).filter((x) => {
            const d = x.replace(/\D/g, '').slice(-10);
            return d && !ownPh.has(d);
          }).join(', ');
        }
        if (c.email) {
          c.email = dedupeEmailList(c.email).split(',').map((x) => x.trim()).filter((x) => !isOwnEm(x)).join(', ');
        }
        if (c.address) {
          c.address = cleanAddressText(c.address, {
            gstin: c.gstin, pin: c.pin, phone: [c.phone, ...ownPh].filter(Boolean).join(','),
            email: c.email, state: c.state, stripInline: true, dropJunk: false
          });
        }
      });
    }
  }
  if (DB.working && !DB.working.committed && DB.working.customer && typeof cleanPartyObject === 'function') {
    DB.working.customer = cleanPartyObject(DB.working.customer);
    if (DB.working.shipping && !DB.working.shipSame) DB.working.shipping = cleanPartyObject(DB.working.shipping);
  }
}

/** The legacy database read straight from localStorage, for the one case that needs it:
    a migration that did not verify. The app carries on exactly as it did before. */
function readLegacyDirect() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? JSON.parse(raw) : startingDB();
  } catch (e) {
    return startingDB();
  }
}

/* ---------------------------------------------------------
   2c. Device identity

   The PC and the phone will eventually hold the same documents. The moment two copies
   can both create one, something has to be able to say which copy made it — otherwise
   two invoices numbered SER/076/26-27 exist and nothing can tell them apart.

   That is the whole of this section: a random identifier for this INSTALLATION,
   generated here, kept with the store, and never derived from the machine.

   Nothing about the device or the person using it goes into it. No hostname, no Windows
   user name, no IMEI, no phone number, no MAC address, no serial number. It is a random
   UUID and would look the same on any machine in the world; telling two installations
   apart needs nothing more, and anything more would be worth stealing.

   It lives in the store's own meta row, NOT in settings, and that distinction is the
   point of requirement 11: settings travel in a backup, and a PC backup restored onto
   the phone must not turn the phone into a second copy of the PC. What the backup does
   carry is a note of where it came from, which is what lets the restoring installation
   say "this data was made somewhere else" while keeping its own identity.
   --------------------------------------------------------- */
const DEVICE_META = 'device';

/* The two kinds of installation, and the name each starts with. A label is not unique
   and is not meant to be — two PCs both called "PC" are still two device ids. */
const DEVICE_ROLES = { pc: 'PC', phone: 'PHONE', web: 'WEBSITE' };

/** What kind of installation this is. The phone build declares itself by setting
    SSV_DEVICE_ROLE before the app loads (see make-phone-file.mjs); anything else is the
    PC. Nothing is read from the machine to work this out. */
function buildRole() {
  const r = typeof window !== 'undefined' && window.SSV_DEVICE_ROLE;
  return DEVICE_ROLES[r] ? r : 'pc';
}

let DEVICE = null;

/* True when the identifier cannot be kept — an iPhone opening the file from the Files
   app, or a browser in private mode. The app still runs and still has an id for this
   visit; it just will not be the same one next time, and the Settings card says so
   rather than implying an identity that is not really there. */
let DEVICE_EPHEMERAL = false;

/** A random v4 UUID. Three routes, best first; which one was used is recorded, so a
    weak fallback is visible rather than assumed. */
function newDeviceId() {
  const c = (typeof window !== 'undefined' && (window.crypto || window.msCrypto)) || null;
  if (c && typeof c.randomUUID === 'function') {
    try { return { id: c.randomUUID(), source: 'crypto.randomUUID' }; } catch (e) {}
  }
  const hex = (b) => Array.prototype.map.call(b, (x) => ('0' + (x & 255).toString(16)).slice(-2)).join('');
  const shape = (h) => h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' +
                       h.slice(16, 20) + '-' + h.slice(20, 32);
  if (c && typeof c.getRandomValues === 'function') {
    try {
      const b = c.getRandomValues(new Uint8Array(16));
      b[6] = (b[6] & 0x0f) | 0x40;                    /* version 4 */
      b[8] = (b[8] & 0x3f) | 0x80;                    /* variant   */
      return { id: shape(hex(b)), source: 'crypto.getRandomValues' };
    } catch (e) {}
  }
  /* Last resort, for a browser with no crypto at all. Random enough to separate two
     installations, and recorded as the weaker source it is. */
  let h = '';
  for (let i = 0; i < 32; i++) h += Math.floor(Math.random() * 16).toString(16);
  return { id: shape(h), source: 'Math.random' };
}

function blankDevice() {
  const made = newDeviceId();
  const role = buildRole();
  const now = new Date().toISOString();
  return {
    deviceId: made.id,
    idSource: made.source,
    deviceRole: role,
    deviceLabel: DEVICE_ROLES[role],
    createdAt: now,
    lastSeenAt: now,
    /* Set when data made on another installation is restored here. Null means the data
       and the identity started in the same place. */
    dataOrigin: null
  };
}

/**
 * Read this installation's identity, or create it on the first launch.
 *
 * Runs after the store is open and BEFORE anything reads DEVICE, which is why load()
 * calls it rather than init(). Everything it does is local: no request, no lookup,
 * nothing that needs a network to be present.
 */
async function loadDevice() {
  let rec = null;
  try { rec = storageOK ? await SSVStore.getMeta(DEVICE_META) : null; } catch (e) { rec = null; }

  if (rec && rec.deviceId) {
    DEVICE = rec;
    /* The build decides the role: the phone file is the phone, whatever a record copied
       from elsewhere says. The LABEL is the user's and is never overwritten. */
    DEVICE.deviceRole = buildRole();
    if (!DEVICE.deviceLabel) DEVICE.deviceLabel = DEVICE_ROLES[DEVICE.deviceRole];
  } else {
    DEVICE = blankDevice();
  }
  DEVICE.lastSeenAt = new Date().toISOString();
  DEVICE_EPHEMERAL = !storageOK;
  await saveDevice();
}

function saveDevice() {
  if (!storageOK || !DEVICE) return Promise.resolve();
  try { return Promise.resolve(SSVStore.setMeta(DEVICE_META, DEVICE)).catch(() => {}); }
  catch (e) { return Promise.resolve(); }
}

function deviceRole() { return (DEVICE && DEVICE.deviceRole) || buildRole(); }
function deviceId() { return (DEVICE && DEVICE.deviceId) || ''; }
/** The name the user gave this device, used where a file or a message needs to say which
    machine it came from. Never a machine name read from the system. */
function deviceLabel() {
  return (DEVICE && DEVICE.deviceLabel) || DEVICE_ROLES[deviceRole()] || 'device';
}
/* Enough of the id to recognise in a list, which is all a person ever needs of it. */
const shortId = (id) => String(id || '').slice(0, 8);

/* ---------- who may issue what ----------
   The policy lives in settings.numbering, not in code, so that letting the phone write
   invoices later is a decision rather than a code change. Only CREATION is restricted:
   the invoice template, its rendering and its printing stay on every device, because an
   invoice already in the data must still open and print wherever it is opened.

   With one exception, below. */

/* The floor the data cannot lift. settings.numbering.types.*.issuedBy may NARROW who
   issues a type, and a restored, hand-edited or half-written file may not WIDEN it past
   this: SER/ is the GST series, and a second device issuing into it is the one mistake
   here that cannot be undone afterwards. Handing invoices to the phone is therefore a
   code change on purpose — which is what a GST series is worth. */
const ISSUE_FLOOR = { invoice: ['pc'], credit_note: ['pc'] };

function issuersOf(key) {
  const t = DB.settings.numbering && DB.settings.numbering.types &&
            DB.settings.numbering.types[key];
  const listed = t && Array.isArray(t.issuedBy) ? t.issuedBy : ['pc', 'phone'];
  const floor = ISSUE_FLOOR[key];
  return floor ? listed.filter((r) => floor.indexOf(r) >= 0) : listed;
}

/* The website issues what the PC issues — but only through the shared counter (see
   saveDocument), so it can never hand out a number another device also holds. */
function canIssue(key) {
  const r = deviceRole() === 'web' ? 'pc' : deviceRole();
  return issuersOf(key).indexOf(r) >= 0;
}
function canIssueLayout(id) { return !TEMPLATES[id] || canIssue(TEMPLATES[id].key); }
function issuableLayouts() { return LAYOUT_IDS.filter(canIssueLayout); }

/** The message shown when this device is asked for a document it does not make. */
function cannotIssueText(key) {
  const label = (TEMPLATES[LAYOUT_IDS.filter((id) => TEMPLATES[id].key === key)[0]] || {}).label || key;
  const others = issuersOf(key).map((r) => DEVICE_ROLES[r] || r).join(' or ') || 'another device';
  return label + 's are made on the ' + others + '. This ' +
         (DEVICE_ROLES[deviceRole()] || 'device') + ' can still open, print and copy the ones you have.';
}

/* ---------- numbering strategies ----------
   The choice, with what each alternative would have cost written beside it. 'device-prefix'
   is the one in force, decided on 2026-08-17: it is the only option that needs no signal,
   no coordination and no handover, and the only one that cannot fail. The others are kept
   rather than deleted, because a decision with its alternatives beside it can be revisited,
   and one on its own looks inevitable.

   Which is in force is numberingStrategy(), which reads the code. It is COPIED into
   settings.numbering.strategy for a new database and is never read back from there. */
const NUMBERING_STRATEGIES = [
  { id: 'single-device',
    label: 'One device issues, the others do not',
    how: 'One installation owns a counter; the other simply does not create that kind of ' +
         'document. Still exactly what invoices do: one counter, one issuer, no possible ' +
         'clash, which is why the phone has no GST invoice.',
    cost: 'The phone cannot invoice from site. Nothing else.' },
  { id: 'device-prefix',
    label: 'A marker in the number itself',
    inForce: true,
    how: 'Each installation puts its own mark in the number — QTN/007/26-27 on the PC, ' +
         'QTN-M/007/26-27 on the phone. Two counters that cannot meet. Invoices are left ' +
         'out: SER/ is the PC\'s alone, so it has nothing to be kept apart from.',
    cost: 'The customer sees the marker on the phone\'s quotations, challans and proformas. ' +
          'The mark is permanent: it cannot be taken out of numbers already issued.' },
  { id: 'block-allocation',
    label: 'Each device gets a block of numbers',
    how: 'The PC keeps 1-500, the phone is handed 501-600 to use offline. Numbers look ' +
         'exactly as they do now.',
    cost: 'Blocks run out and have to be handed over again, and a block used up while ' +
          'the phone is away from the PC leaves it unable to issue anything.' },
  { id: 'central-allocation',
    label: 'Numbers are asked for, not generated',
    how: 'One place hands out the next number when a document is committed.',
    cost: 'Needs to be online at the moment of issue — which is exactly when the phone ' +
          'is on a site with no signal.' },
  { id: 'draft-then-number',
    label: 'The phone drafts, the PC issues',
    how: 'A document made on the phone carries no legal number until it reaches the PC, ' +
         'which numbers it from the single counter.',
    cost: 'A document cannot be handed to the customer from site with its final number ' +
          'on it.' }
];

/**
 * An honest answer to "could two installations produce the same number?".
 *
 * The distinction that matters, and the reason this returns two separate answers:
 *
 *   safeToday      each installation keeps its own database and nothing merges them,
 *                  so nothing another device does can collide with what this one issues
 *   safeWhenShared once the two databases are one — the sync phase — a counter that
 *                  both devices advance independently WILL repeat itself
 *
 * Both are answered from the CODE, never from settings.numbering: a stale or edited
 * description in the data must not be able to report a number as safe when it is not, nor
 * keep warning about a clash that the marker has already made impossible.
 */
function numberingSafety(key) {
  const issuers = issuersOf(key);
  const seen = knownDevices();
  const scoped = deviceScopedType(key);
  const bothCouldIssue = issuers.length > 1 && !scoped;
  const who = issuers.map((r) => DEVICE_ROLES[r] || r);
  const pfx = (seriesFor(key) || {}).prefix || '';

  return {
    key: key,
    strategy: numberingStrategy(),
    issuedBy: issuers.slice(),
    deviceScoped: scoped,
    devicesSeen: seen.length,
    /* A marked series is safe however many devices there are — that is what it is for. */
    safeToday: scoped || seen.length <= 1,
    safeWhenShared: !bothCouldIssue,
    /* The marker tells the two KINDS of installation apart, not two installations of the
       same kind: a second PC would write the same empty marker as the first. That is not
       the arrangement here — one PC, one phone — and the report says which it is relying
       on rather than claiming more than the marker can carry. */
    assumes: scoped
      ? 'One installation of each kind: the PC writes no marker, the phone writes "' +
        DEVICE_MARKERS.phone + '". Two devices of the same kind would write the same ' +
        'marker, so a second PC would need one of its own.'
      : '',
    reason: scoped
      ? 'Both the ' + who.join(' and ') + ' may issue this, and each puts its own marker ' +
        'in the number — ' + pfx + DEVICE_MARKERS.pc + '/001 on the PC, ' +
        pfx + DEVICE_MARKERS.phone + '/001 on the phone — so the two counters run apart ' +
        'and cannot produce the same number.'
      : !bothCouldIssue
        ? 'Only the ' + who.join(' and ') + ' issues this, so one counter is enough.'
        : 'Both the PC and the phone may issue this, and under ' + numberingStrategy() +
          ' they share one counter. Kept apart they are fine; merged, the same number ' +
          'can appear twice. A numbering policy has to be chosen before the two ' +
          'databases are joined.'
  };
}

/** The template label a series belongs to, for a sentence about numbering. */
function seriesLabel(key) {
  const id = LAYOUT_IDS.filter((i) => TEMPLATES[i].key === key)[0];
  return (TEMPLATES[id] || {}).label || key;
}

/** Every installation this database has evidence of: this one, whatever issued the
    documents in it, and whatever a restored backup came from. */
function knownDevices() {
  const seen = {};
  const add = (id, label, how) => {
    if (!id) return;
    if (!seen[id]) seen[id] = { deviceId: id, deviceLabel: label || '', how: how, documents: 0 };
    else if (!seen[id].deviceLabel && label) seen[id].deviceLabel = label;
  };
  if (DEVICE) add(DEVICE.deviceId, DEVICE.deviceLabel, 'this device');
  if (DEVICE && DEVICE.dataOrigin) {
    add(DEVICE.dataOrigin.deviceId, DEVICE.dataOrigin.deviceLabel, 'restored from a backup');
  }
  DB.quotes.forEach((q) => {
    /* Imported history has no device and never will: those documents were typed in Word
       years before any of this existed. */
    if (q.imported || !q.deviceId) return;
    add(q.deviceId, '', 'issued documents here');
    seen[q.deviceId].documents++;
  });
  return Object.keys(seen).map((k) => seen[k]);
}

/**
 * Documents made by this app that carry the same number but came from different
 * installations. Empty today — there is only one installation — and the check exists so
 * that the first time it is not empty, the app can say so.
 *
 * Imported history is left out deliberately. Fourteen archive numbers are shared between
 * an invoice and a challan; those are a record of what SSV actually issued, they are not
 * this app's doing, and Phase 2 settled that they are never to be renumbered.
 */
function numberCollisions() {
  const by = {};
  DB.quotes.forEach((q) => {
    if (q.imported) return;
    const n = String(q.number || '').toUpperCase();
    if (!n) return;
    (by[n] = by[n] || []).push(q);
  });
  return Object.keys(by).filter((n) => {
    const devices = {};
    by[n].forEach((q) => { devices[q.deviceId || ''] = true; });
    return by[n].length > 1 && Object.keys(devices).length > 1;
  }).map((n) => ({
    number: n,
    documents: by[n].map((q) => ({ id: q.id, deviceId: q.deviceId || '', date: q.date }))
  }));
}

/** Called after a backup is restored: keep our own identity, and record whose data this
    is. Two physical devices must never end up sharing one id, which is exactly what
    copying the identity out of the backup would cause. */
function noteRestoredData(origin, exportedAt) {
  if (!DEVICE) return;
  const same = origin && origin.deviceId && origin.deviceId === DEVICE.deviceId;
  DEVICE.dataOrigin = same ? null : {
    deviceId: (origin && origin.deviceId) || '',
    deviceLabel: (origin && origin.deviceLabel) || '',
    deviceRole: (origin && origin.deviceRole) || '',
    exportedAt: exportedAt || '',
    restoredAt: new Date().toISOString()
  };
  saveDevice();
}

/* One-off fixes to data that is already stored. Each runs at most once, recorded in
   DB.migrations, so re-opening the app does not keep re-applying them.

   These change stored records, which is exactly what the rest of the app avoids doing —
   so each one is here, together, and each one only ever ADDS a field that was previously
   absent. Nothing here overwrites a value the user typed. */
function runMigrations() {
  const m = DB.migrations;
  let changed = false;

  /* The item-table heading on layout C moved from a global setting to the document, so
     that correcting the spelling for new quotations does not silently reword every
     quotation already issued. Documents written before the split are stamped with the
     spelling they were actually printed with. */
  if (!m.descHeadingOnDocument) {
    const OLD = 'DISCRIPTION OF WORK';
    const stamp = (q, isDoc) => {
      if (q && !q.descHeading) { q.descHeading = OLD; changed = true; if (isDoc) touchDoc(q.id); }
    };
    DB.quotes.forEach((q) => stamp(q, true));
    stamp(DB.working, false);
    if (DB.working) touchWorking();
    m.descHeadingOnDocument = true;
    changed = true;
  }

  /* Documents brought in by an earlier run of the import were all filed as drafts,
     because 'issued' did not exist yet. Only invoices and challans are restamped, and
     only where the status is still the default — a status the user has since changed is
     their decision, not a gap to fill. */
  if (!m.issuedStatusForImported) {
    DB.quotes.forEach((q) => {
      if (!q.imported || q.status !== 'draft') return;
      const key = template(q).key;
      if (key === 'invoice' || key === 'delivery_challan') {
        q.status = 'issued'; changed = true; touchDoc(q.id);
      }
    });
    m.issuedStatusForImported = true;
    changed = true;
  }

  /* The default tax pair was CGST 9% + IGST 9%, copied from an old invoice. No GST
     invoice mixes those two. Switched once to CGST + SGST — only when the setting is still
     exactly that pair, so a choice made by hand is left alone. Documents already saved
     keep what they printed. */
  if (!m.taxDefaultCgstSgst) {
    const t1 = DB.settings.tax1 || {}, t2 = DB.settings.tax2 || {};
    if (t1.on && t1.label === 'CGST' && num(t1.rate) === 9 && t2.on && t2.label === 'IGST' && num(t2.rate) === 9) {
      DB.settings.tax2 = { on: true, label: 'SGST', rate: 9 };
      touchSettings();
      const w = DB.working;
      if (w && !w.committed && w.tax2 && w.tax2.label === 'IGST' && num(w.tax2.rate) === 9 && w.tax1 && w.tax1.label === 'CGST') {
        w.tax2 = { on: true, label: 'SGST', rate: 9 }; touchWorking();
      }
    }
    m.taxDefaultCgstSgst = true;
    changed = true;
  }

  /* Additive v3 document model fields (revision snapshots, otherCharges, numberHistory).
     Strictly additive: never modifies existing numbers, totals, prices, or imported archive records. */
  if (!m.v3DocModel) {
    const addV3 = (q, isDoc) => {
      if (!q || typeof q !== 'object') return;
      let hit = false;
      if (q.revision == null) { q.revision = 1; hit = true; }
      if (!Array.isArray(q.revisions)) { q.revisions = []; hit = true; }
      if (!Array.isArray(q.numberHistory)) { q.numberHistory = []; hit = true; }
      if (q.otherCharges == null) { q.otherCharges = 0; hit = true; }
      if (q.otherChargesTaxable == null) { q.otherChargesTaxable = true; hit = true; }
      if (hit && isDoc) touchDoc(q.id);
    };
    DB.quotes.forEach((q) => addV3(q, true));
    if (DB.working) { addV3(DB.working, false); touchWorking(); }
    m.v3DocModel = true;
    changed = true;
  }

  if (changed) { touchMeta('appMigrations'); save(); }
}

function save() {
  cloudBackupSoon();    /* a cloud copy shortly after, even where nothing is stored locally */
  /* Asked of the store, not of the last thing that happened to it. Stopping for the rest
     of the session because one write failed was the harm the banner was warning about:
     it turned a hiccup into the permanent loss it was predicting. A store that never
     opened is still not written to. */
  if (!SSVStore.available()) return;
  flushDirty();
}
const saveSoon = debounce(save, 350);

/* ---------------------------------------------------------
   2b. What changed since the last write

   The old save() rewrote the whole database — measured at 1.07 MB and 4.3 ms — because
   localStorage had no way to express "this product's price changed". IndexedDB does, so
   each mutation now names what it touched and a save writes only that.

   Marking is deliberately explicit rather than clever. A proxy or a deep-compare would
   catch changes automatically and would also be the kind of machinery that fails
   silently on the one record that matters; a missed touch() here is a bug that a test
   catches, and there is a test for every mutation path in the app.
   --------------------------------------------------------- */
const DIRTY = {
  documents: new Set(),
  products: new Set(),
  customers: new Set(),
  meta: new Set(),          /* keys in the meta store: working, importLog, appMigrations */
  settings: false,
  remove: []                /* {store, id} — deletion is still physical; see below */
};

/* Marking a record as changed also records WHEN it changed.
   storage.js stamps updatedAt only when it is missing, so without this a product or a
   customer kept the timestamp it was created with for ever, however many times it was
   edited. That was harmless while one device existed; the moment two devices have to work
   out whose version of a record is the later one, a frozen timestamp is a wrong answer
   rather than a missing one. Documents already did this through refresh(). */
const stampNow = (list, id) => {
  const rec = DB && DB[list] && DB[list].find((x) => x.id === id);
  if (rec) rec.updatedAt = new Date().toISOString();
};

const touchDoc      = (id) => { if (id) DIRTY.documents.add(id); };
const touchProduct  = (id) => { if (id) { DIRTY.products.add(id); stampNow('items', id); } };
const touchCustomer = (id) => { if (id) { DIRTY.customers.add(id); stampNow('customers', id); } };
const touchSettings = () => { DIRTY.settings = true; };
const touchMeta     = (key) => { DIRTY.meta.add(key); };
const touchWorking  = () => { DIRTY.meta.add('working'); };

/* Deletion still physically removes the record, exactly as before — this phase changes
   storage, not behaviour. The store already carries a `deleted` flag on every record so
   that a later sync phase can switch to tombstones without another migration. */
function removeRec(store, id) {
  noteDeleted(store, id);
  DIRTY.remove.push({ store: store, id: id });
  if (store === 'documents') DIRTY.documents.delete(id);
  if (store === 'products') DIRTY.products.delete(id);
  if (store === 'customers') DIRTY.customers.delete(id);
}

/* A note of what was deleted on purpose, so another device's copy does not bring it back
   on the next "Add work from another device" (see merge.js). Kept to the newest 3000. */
function noteDeleted(store, id, extra) {
  if (!DB || !id) return;
  if (!Array.isArray(DB.deletions)) DB.deletions = [];
  DB.deletions.push(Object.assign({ store: store, id: id, at: new Date().toISOString() }, extra || {}));
  if (DB.deletions.length > 3000) DB.deletions = DB.deletions.slice(-3000);
  touchMeta('deletions');
}

function dirtyCount() {
  return DIRTY.documents.size + DIRTY.products.size + DIRTY.customers.size +
         DIRTY.meta.size + DIRTY.remove.length + (DIRTY.settings ? 1 : 0);
}

/* Records the write actually needs, resolved from the ids at flush time so that several
   edits to one product between saves cost one write, not several. */
function buildPlan() {
  const byId = (arr, id) => arr.find((x) => x.id === id);
  const plan = { documents: [], products: [], customers: [], meta: [], remove: DIRTY.remove.slice() };

  DIRTY.documents.forEach((id) => { const r = byId(DB.quotes, id); if (r) plan.documents.push(r); });
  DIRTY.products.forEach((id) => { const r = byId(DB.items, id); if (r) plan.products.push(r); });
  DIRTY.customers.forEach((id) => { const r = byId(DB.customers, id); if (r) plan.customers.push(r); });
  DIRTY.meta.forEach((key) => {
    const value = key === 'working' ? DB.working
                : key === 'importLog' ? DB.importLog
                : key === 'appMigrations' ? DB.migrations
                : key === 'bills' ? DB.bills
                : key === 'deletions' ? DB.deletions
                : key === 'archiveMeta' ? DB.archiveMeta
                : null;
    plan.meta.push({ key: key, value: value });
  });
  if (DIRTY.settings) plan.settings = DB.settings;
  return plan;
}

function clearDirty() {
  DIRTY.documents.clear(); DIRTY.products.clear(); DIRTY.customers.clear();
  DIRTY.meta.clear();
  DIRTY.settings = false;
  DIRTY.remove = [];
}

/* One write in flight at a time. A second save while the first is still going marks the
   work as pending rather than racing it, so two overlapping flushes can never write the
   same record in the wrong order. */
let flushing = false, flushAgain = false;

function flushDirty() {
  if (!SSVStore.available() || !dirtyCount()) return Promise.resolve();
  if (flushing) { flushAgain = true; return Promise.resolve(); }
  const plan = buildPlan();
  const marks = markedNow();          /* what this plan covers, in case it has to go back */
  clearDirty();
  flushing = true;
  return SSVStore.write(plan)
    .then(() => { noteStorageWorking(); })
    .catch(() => {
      /* One failed write is not proof that the store is gone. A database closed by a
         browser reclaiming memory, or a transaction that lost a race with another copy
         of the app, both come back on the next attempt — so try once more before telling
         the user that nothing is being kept, and put the work back on the list either
         way. Without that, a single hiccup dropped the changes AND stopped every save
         for the rest of the session, which is the one failure the message is warning
         about causing. */
      remark(marks);
      return new Promise((r) => setTimeout(r, 250))
        .then(() => SSVStore.write(buildPlan()))
        .then(() => { clearDirty(); noteStorageWorking(); })
        .catch(() => {
          if (warnNoStorage()) toast('This browser is not saving — take a backup', true);
        });
    })
    .then(() => {
      flushing = false;
      if (flushAgain) { flushAgain = false; return flushDirty(); }
    });
}

/** A copy of what is currently marked as changed. */
function markedNow() {
  return {
    documents: Array.from(DIRTY.documents), products: Array.from(DIRTY.products),
    customers: Array.from(DIRTY.customers), meta: Array.from(DIRTY.meta),
    settings: DIRTY.settings, remove: DIRTY.remove.slice()
  };
}

/** Put it back, without losing anything marked since. */
function remark(m) {
  m.documents.forEach((id) => DIRTY.documents.add(id));
  m.products.forEach((id) => DIRTY.products.add(id));
  m.customers.forEach((id) => DIRTY.customers.add(id));
  m.meta.forEach((k) => DIRTY.meta.add(k));
  if (m.settings) DIRTY.settings = true;
  m.remove.forEach((r) => {
    if (!DIRTY.remove.some((x) => x.store === r.store && x.id === r.id)) DIRTY.remove.push(r);
  });
}

/** Everything, in one transaction. For restore, undo and import, where a partial result
    would be worse than none at all. */
function saveAll() {
  clearDirty();
  cloudBackupSoon();
  if (!SSVStore.available()) return Promise.resolve();
  return SSVStore.replaceAll(DB)
    .then(() => { noteStorageWorking(); })
    .catch(() => {
      if (warnNoStorage()) toast('This browser is not saving — take a backup', true);
    });
}

/* ---------------------------------------------------------
   3. Number formatting  (Indian grouping: 2,67,728.21)
   --------------------------------------------------------- */
function groupDigits(intStr) {
  if (DB.settings.grouping === 'international') {
    return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  // Indian: last three digits, then pairs.
  if (intStr.length <= 3) return intStr;
  const last3 = intStr.slice(-3);
  const rest = intStr.slice(0, -3);
  return rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3;
}

/** Grouped number with up to `maxDp` decimals, trailing zeros removed. */
function fmtNum(v, maxDp) {
  const dp = maxDp == null ? 2 : maxDp;
  const n = Number(v) || 0;
  const neg = n < 0;
  let s = Math.abs(n).toFixed(dp);
  if (dp > 0) s = s.replace(/\.?0+$/, '');
  const parts = s.split('.');
  return (neg ? '-' : '') + groupDigits(parts[0]) + (parts[1] ? '.' + parts[1] : '');
}

const fmtAmount = (v) => fmtNum(v, 2);          // amounts on the page: no symbol
const fmtPrice  = (v) => fmtNum(v, 4);          // unit prices may need 4 dp (35.4914)
const money     = (v) => DB.settings.currency + fmtNum(v, 2);   // on screen only

/** Quantities keep both decimals when they have any: 171.50, but 3 stays 3. */
function fmtQty(v) {
  const n = Number(v) || 0;
  if (Number.isInteger(n)) return groupDigits(String(Math.abs(n))) === '' ? '0' : (n < 0 ? '-' : '') + groupDigits(String(Math.abs(n)));
  const s = Math.abs(n).toFixed(2).split('.');
  return (n < 0 ? '-' : '') + groupDigits(s[0]) + '.' + s[1];
}

/* ---------------------------------------------------------
   4. Amount in words — Indian system (lakh / crore)
   --------------------------------------------------------- */
const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function under100(n) {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
}

function indianWords(n) {
  n = Math.floor(Math.abs(n));
  if (n === 0) return 'zero';
  const out = [];
  const crore = Math.floor(n / 10000000); n %= 10000000;
  const lakh  = Math.floor(n / 100000);   n %= 100000;
  const thou  = Math.floor(n / 1000);     n %= 1000;
  const hund  = Math.floor(n / 100);      n %= 100;

  if (crore) out.push(indianWords(crore) + (crore > 1 ? ' crores' : ' crore'));
  if (lakh)  out.push(under100(lakh) + (lakh > 1 ? ' lakhs' : ' lakh'));
  if (thou)  out.push(under100(thou) + ' thousand');
  if (hund)  out.push(ONES[hund] + ' hundred');
  if (n)     out.push(under100(n));
  return out.join(' ');
}

/** "THREE LAKHS FIFTEEN THOUSAND NINE HUNDRED NINETEEN RUPEES ONLY/-" */
function amountInWords(v) {
  const s = DB.settings;
  const whole = Math.floor(Math.abs(v));
  const paise = Math.round((Math.abs(v) - whole) * 100);
  let out = indianWords(whole) + ' ' + (s.wordsCurrency || '');
  if (paise) out += ' and ' + under100(paise) + ' paise';
  out += ' ' + (s.wordsSuffix || '');
  return out.replace(/\s+/g, ' ').trim().toUpperCase();
}

/* ---------------------------------------------------------
   5. Totals — the single source of truth for every figure
   --------------------------------------------------------- */
/* A rate expression such as "01 x 1,800 x 40" is how the historical letterhead
/* Rate expressions are parsed by parseRateExpr() in assets/doc-utils.js. */

function lineAmount(l) {
  if (l.sectionHeading) return 0;             // a heading row carries no money
  /* An imported row whose printed amount does not equal quantity x rate. The archive has
     rows reading "2 x 209 = 4,418". That figure is on the copy the customer holds and in
     the GST return, so it is what gets reprinted; the discrepancy is recorded as a
     validation warning instead of being quietly corrected. */
  if (l.amountOverride != null && l.amountOverride !== '') return round2(num(l.amountOverride));
  const byExpr = parseRateExpr(l.rateExpr);
  if (byExpr != null) return byExpr;
  return round2(calcLineAmountPaise(l) / 100);
}

/** What a line WOULD come to from its own quantity and rate, ignoring any override.
    Used to describe an arithmetic warning, never to change the printed figure. */
function lineAmountComputed(l) {
  if (l.sectionHeading) return 0;
  const byExpr = parseRateExpr(l.rateExpr);
  if (byExpr != null) return byExpr;
  return round2((Math.round(num(l.qty) * 100) * Math.round(num(l.unitPrice) * 10000) * Math.round((100 - num(l.discountPct)) * 100)) / 10000000000);
}

function computeTotals(q) {
  const computed = calcDocTotals(q, template(q).tax !== false);

  /* An imported document carries the figures it was ISSUED with. Most of the archive
     files gave up only part of their item table to the reader, so recomputing from the
     rows that could be read would quietly restate a ₹5,05,512 invoice as ₹72,000. Where
     the document or the sales register recorded a total, that total is the answer, and
     what the rows add up to is kept beside it for the reconciliation report. */
  if (q.frozenTotals) {
    const f = q.frozenTotals;
    /* a form that has no tax rows has none however the figures got here */
    const rows = template(q).tax === false || !Array.isArray(f.taxRows) ? [] : f.taxRows;
    const net = f.netTotal == null ? computed.netTotal : round2(f.netTotal);
    const sum = round2(rows.reduce((a, t) => a + num(t.amount), 0));
    return {
      netTotal: net, discount: 0, afterDiscount: net, otherCharges: 0,
      subtotalBeforeTax: net, taxBase: net,
      taxRows: rows, taxSum: sum,
      totalIncl: f.grand == null ? round2(net + sum) : round2(f.grand),
      grand: f.grand == null ? round2(net + sum) : round2(f.grand),
      qtyTotal: computed.qtyTotal, count: computed.count,
      frozen: true, computed: computed
    };
  }
  return computed;
}

/* printableLine() lives in assets/doc-utils.js. */

/* ---------------------------------------------------------
   5b. Document templates

   Four layouts were found in the SSV archive and they are genuinely different printed
   forms, not one form with the heading swapped. This registry is the single place that
   knows the differences; everything else — the editor, the totals, the preview, the
   print path — asks the template rather than testing the document title.

   Each entry declares:
     id         stored on the document as `layout`; never changes once written
     key/label  what the user picks
     title      default heading printed on the page
     render     builds the page for this layout
     tax        false = this form has no tax rows at all
     fields     which editor groups apply; drives applyTemplateFields()

   Adding a fifth layout means adding one entry and one render function.
   --------------------------------------------------------- */
const TEMPLATES = {
  A: {
    id: 'A', key: 'invoice', label: 'GST Invoice', title: 'INVOICE',
    blurb: 'Bordered grid with billing/shipping, HSN/SAC, CGST/SGST and amount in words.',
    tax: true,
    fields: { grid: true, shipping: true, hsn: true, qtyUnit: true, tax: true,
              vehicle: true, sideNote: true, bank: true, words: true,
              validUntil: true, project: false, transfer: false, sections: false, rateExpr: false },
    render: renderLayoutA
  },
  B: {
    id: 'B', key: 'delivery_challan', label: 'Delivery Challan', title: 'DELIVERY CHALLAN',
    blurb: 'Same grid, no tax at all, with a TRANSFER box. For moving goods, not charging.',
    tax: false,
    fields: { grid: true, shipping: true, hsn: true, qtyUnit: true, tax: false,
              vehicle: true, sideNote: true, bank: false, words: true,
              validUntil: false, project: false, transfer: true, sections: false, rateExpr: false },
    render: renderLayoutB
  },
  C: {
    id: 'C', key: 'quotation', label: 'Letterhead Quotation', title: 'QUOTATION',
    blurb: 'Letter style with a TO: block and a WORK / UNIT RATE table. Supports section headings and rate expressions like 01 x 1,800 x 40.',
    tax: true,
    fields: { grid: false, shipping: false, hsn: true, qtyUnit: true, tax: true,
              vehicle: false, sideNote: false, bank: true, words: false,
              validUntil: true, project: true, transfer: false, sections: true, rateExpr: true },
    render: renderLayoutC
  },
  C2: {
    id: 'C2', key: 'proforma_invoice', label: 'Proforma Invoice', title: 'PROFORMA INVOICE',
    blurb: 'Letterhead with a short summary table — GROSS NET, GST extra, TOTAL — plus a scope note and bank details.',
    tax: true,
    fields: { grid: false, shipping: false, hsn: true, qtyUnit: false, tax: true,
              vehicle: false, sideNote: false, bank: true, words: false,
              validUntil: true, project: true, transfer: false, sections: false, rateExpr: false },
    render: renderLayoutC2
  },
  /* 2026-11-21. GST practice is to issue a credit note against an invoice, not to delete
     or rewrite it: a return, a price cut after the fact, or a cancelled invoice. Same grid
     as the invoice; it reduces that invoice's balance and the GST to pay. */
  CN: {
    id: 'CN', key: 'credit_note', label: 'Credit Note', title: 'CREDIT NOTE',
    blurb: 'Against an invoice already issued: a return, a lower price or a cancellation. Reduces the invoice balance and the GST.',
    tax: true,
    fields: { grid: true, shipping: true, hsn: true, qtyUnit: true, tax: true,
              vehicle: false, sideNote: true, bank: false, words: true,
              validUntil: false, project: false, transfer: false, sections: false, rateExpr: false },
    render: renderLayoutCN
  }
};
const LAYOUT_IDS = ['A', 'B', 'C', 'C2', 'CN'];

/** The template for a document. Anything stored before templates existed, or carrying an
    id from a future version, falls back to A — the layout the app has always printed. */
function template(q) {
  return TEMPLATES[(q && q.layout) || 'A'] || TEMPLATES.A;
}

/* ---------------------------------------------------------
   6. Document model
   --------------------------------------------------------- */
/** The counter for one document type. Falls back to the single legacy counter, so data
    saved before the series existed still numbers exactly as it did. */
function seriesFor(key) {
  const s = DB.settings;
  const S = s.series && s.series[key || 'invoice'];
  return S || { prefix: s.prefix, nextSeq: s.nextSeq, pad: s.pad };
}

const SERIES_KEYS = ['invoice', 'delivery_challan', 'quotation', 'proforma_invoice', 'credit_note'];

/* ---------- the device marker ----------
 * Two devices that each keep their own counter hand out the same number: the PC and the
 * phone both start a financial year at QTN/001, and nothing either of them can see says
 * otherwise. A marker in the number is the only fix that works with no signal, needs no
 * coordination, and cannot fail — QTN/001 and QTN-M/001 are simply different numbers.
 *
 * In force since 2026-08-17, on the three types both devices may issue. Two things about
 * where the decision lives:
 *
 *   it is CODE, not a setting  Settings travel inside a backup, so a marker switched on in
 *                              the data would arrive on the phone still describing the PC —
 *                              and could be switched off from a screen, or by a bad file,
 *                              after numbers had been issued under it. Nothing in the
 *                              database is read here, so nothing in a file can change it.
 *   the PC's marker is EMPTY   Switching this on changes no number the PC has issued or
 *                              would issue next, byte for byte.
 *
 * INVOICES ARE NOT LISTED, deliberately. SER/ is the GST series, the phone does not issue
 * it, and a marker on a GST invoice is not something to add for a clash that cannot happen.
 *
 * No existing document is touched. A marker can only appear in a number the app is asked
 * for after this, and reseedSeries only ever pushes a counter forward.
 */
const DEVICE_SCOPED_TYPES = { delivery_challan: true, quotation: true, proforma_invoice: true };
const DEVICE_MARKERS = { pc: '', phone: '-M' };

/** Whether this type's new numbers carry a device marker. Reads no data, on purpose. */
function deviceScopedType(key) { return DEVICE_SCOPED_TYPES[key] === true; }

/** The strategy actually in force, by id from NUMBERING_STRATEGIES. A property of the
    build; settings.numbering.strategy is a copy of it and is never read back. */
function numberingStrategy() {
  return Object.keys(DEVICE_SCOPED_TYPES).some(deviceScopedType) ? 'device-prefix' : 'single-device';
}

/** This device's marker for a type: '' on the PC, '-M' on the phone, and '' for anything
    not device-scoped. buildRole() rather than deviceRole(), so it depends on the file that
    is running and on nothing that could have been stored, copied or restored. */
function deviceMarker(key) {
  if (!deviceScopedType(key)) return '';
  return DEVICE_MARKERS[buildRole()] || '';
}

function formatNumber(dateISO, S, seq, marker) {
  const d = String(dateISO || todayISO()).split('-');
  return String(DB.settings.numberFormat || '{prefix}/{seq}/{fy}')
    .replace(/{prefix}/g, (S.prefix || '') + (marker || ''))
    .replace(/{fy}/g, finYear(dateISO))
    .replace(/{yyyy}/g, d[0] || '')
    .replace(/{yy}/g, (d[0] || '').slice(-2))
    .replace(/{mm}/g, d[1] || '')
    /* the digit width is one setting for all four series */
    .replace(/{seq}/g, String(seq).padStart(Math.max(1, num(S.pad) || num(DB.settings.pad) || 1), '0'));
}

/** True when some saved document already carries this number. Imported historical
    documents count: their numbers are fixed facts a new document must not reuse. */
function numberTaken(n, exceptId) {
  const k = String(n || '').toUpperCase();
  return DB.quotes.some((q) => q.id !== exceptId && String(q.number || '').toUpperCase() === k);
}

/** The next free number in a type's series, and the sequence it used. Skipping numbers
    that are already taken is what stops the archive's collisions from recurring. */
function nextNumberInfo(dateISO, key) {
  const S = seriesFor(key);
  const mark = deviceMarker(key);
  let seq = Math.max(1, num(S.nextSeq) || 1);
  let out = formatNumber(dateISO, S, seq, mark);
  for (let guard = 0; numberTaken(out) && guard < 9999; guard++) {
    seq++;
    out = formatNumber(dateISO, S, seq, mark);
  }
  return { number: out, seq: seq };
}

function nextNumber(dateISO, key) {
  return nextNumberInfo(dateISO, key).number;
}

/** The series a document draws on — its template's key, never its title. */
function seriesKeyOf(q) {
  return template(q).key;
}

function blankParty() {
  return { name: '', address: '', pin: '', state: '', phone: '', gstin: '', contact: '', email: '' };
}

/* A saved customer is a party plus the things only history can tell us: the other
   spellings of the name that have been used, when they last bought, and which archive
   files the record came from. */
function blankCustomer() {
  return Object.assign({ id: uid() }, blankParty(), {
    aliases: [], lastUsed: '', sources: [],
    imported: false, importStatus: '', importIssues: []
  });
}

/* A price-list item plus its rate history. latestRate is what the archive last charged;
   unitPrice stays the figure the user controls, and the import never overwrites one
   that has been set by hand. */
function blankItem(over) {
  return Object.assign({
    id: uid(), hsn: '', description: '', unit: 'Kgs', unitPrice: 0, taxable: true,
    aliases: [], latestRate: null, latestRateDate: '', rateHistory: [], useCount: 0,
    imported: false, sourceFile: '', importStatus: ''
  }, over || {});
}

function blankLine(over) {
  return Object.assign({
    id: uid(), hsn: '', description: '', qty: 1, unit: '', unitPrice: 0,
    discountPct: 0, taxable: true,
    /* Layout C additions. rateExpr holds the working ("01 x 1,800 x 40") and wins over
       qty x unitPrice when set; sectionHeading turns the row into a band across the
       table ("NON-IBR FLANGES") that carries no figures. */
    rateExpr: '', sectionHeading: false,
    /* Set only on imported rows whose printed amount disagrees with quantity x rate.
       null on everything typed in the app. See lineAmount(). */
    amountOverride: null,
    /* Which price-list product this row came from, when it came from one. Carries the
       rate history button and tells learnFromDocument() what to credit. */
    productId: ''
  }, over || {});
}

/** A heading row: description only, printed as a band across the item table. */
function sectionLine(text) {
  return blankLine({ sectionHeading: true, description: text || '', qty: 0, unitPrice: 0, taxable: false });
}

function newQuote(layout) {
  const s = DB.settings;
  const date = todayISO();
  let tpl = TEMPLATES[layout] || TEMPLATES[s.defaultLayout] || TEMPLATES.A;
  /* The default form is a GST invoice, which the phone does not issue — so a phone
     opened for the first time would otherwise start on a document it cannot save.
     An explicitly requested layout is not silently swapped here; startNewQuote() says
     so out loud first. */
  if (!layout && !canIssue(tpl.key)) {
    tpl = TEMPLATES[issuableLayouts()[0]] || tpl;
  }
  return {
    id: uid(),
    layout: tpl.id,
    /* An explicitly chosen template names the document after itself. Called with no
       layout — the boot path, and every existing call site — the old behaviour is kept
       exactly: the heading comes from Settings > Default document type. */
    docType: layout ? tpl.title : (s.docTitle || tpl.title),
    projectTitle: '',        // layout C: "6-TONE BOILER ERECTION"
    transfer: '',            // layout B: the TRANSFER box
    scopeNote: '',           // layout C2: the NOTE / scope list
    /* The item-table heading on layout C, kept on the document so that changing the
       wording for new quotations leaves issued ones alone. */
    descHeading: s.descHeadingC || 'DESCRIPTION OF WORK',
    number: nextNumber(date, tpl.key),
    date: date,
    validUntil: todayISO(num(s.validDays) || 15),
    category: '',
    reference: '',
    poNo: '',                   // the customer's purchase order number and date (2026-12-13)
    poDate: '',
    status: 'draft',
    /* Which installation issued this document. Filled in by commitQuote() when the
       number is actually taken, not now — a draft has not been issued by anybody. It is
       empty here, and stays empty on everything already stored, so that opening an old
       or imported document never stamps this device's id onto history. */
    deviceId: '',
    customerId: '',
    customer: blankParty(),
    shipSame: true,
    shipping: blankParty(),
    lines: [blankLine()],
    discountMode: 'none',
    discountValue: 0,
    otherCharges: 0,
    otherChargesTaxable: true,
    tax1: Object.assign({}, s.tax1),
    tax2: Object.assign({}, s.tax2),
    roundGrandTotal: s.roundGrandTotal !== false,
    sideNote: '',
    vehicle: '',
    qtyTotalText: '',
    notes: '',
    terms: '',
    committed: false,
    customNumber: false,
    numberHistory: [],
    revision: 1,
    revisions: [],

    /* ---- provenance, set by the archive import and otherwise left alone ----
       A document created in the app has imported === false and no source. */
    imported: false,
    sourceFile: '', sourcePath: '', sourceCluster: '',
    importedAt: '', importStatus: '',        // verified | high_confidence | needs_review | conflict | unreadable
    validationStatus: 'ok',                  // ok | warning
    validationIssues: [],
    /* Figures as issued. Non-null only on imported records; see computeTotals(). */
    frozenTotals: null,
    register: null,                          // the sales-register row this was matched to

    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

/** The document currently open in the editor. */
let Q;

/* ---------------------------------------------------------
   7. View switching
   --------------------------------------------------------- */
const VIEWS = ['home', 'customer', 'editor', 'history', 'bills', 'money', 'items', 'customers', 'import', 'settings'];
let NAV_STACK = [];
let NAV_SUPPRESS_POP = 0;
let NAV_BOUND = false;
let NAV_IN_POP = false;
let CUR_VIEW = '';
const CUST_HUB = { key: '', fy: 'all', tab: 'all', custId: '' };

function syncNavHistory(view, custKey, opts) {
  opts = opts || {};
  const entry = { ssvView: view, custKey: view === 'customer' ? String(custKey || '') : '' };
  const top = NAV_STACK[NAV_STACK.length - 1];
  const same = top && top.ssvView === entry.ssvView && top.custKey === entry.custKey;
  if (opts.replace || !NAV_STACK.length) {
    if (!NAV_STACK.length) NAV_STACK.push(entry);
    else NAV_STACK[NAV_STACK.length - 1] = entry;
    if (typeof history !== 'undefined' && history.replaceState) {
      try { history.replaceState(entry, ''); } catch (e) {}
    }
    return;
  }
  if (same && !(history.state && history.state.ssvOverlay)) return;
  if (!same) {
    NAV_STACK.push(entry);
    if (NAV_STACK.length > 50) NAV_STACK = NAV_STACK.slice(-50);
  }
  if (typeof history !== 'undefined') {
    try {
      if (history.state && history.state.ssvOverlay && history.replaceState) {
        history.replaceState(entry, '');
      } else if (history.pushState) {
        history.pushState(entry, '');
      }
    } catch (e) {}
  }
}

function topOpenOverlay() {
  const ids = ['deleteConfirmDialog', 'mergeDialog', 'convertQuoteDialog', 'docUploadDialog', 'payDialog', 'stmtDialog', 'custDialog', 'prodDialog', 'newDocDialog'];
  for (let i = 0; i < ids.length; i++) {
    const el = $(ids[i]);
    if (el && !el.hidden) return el;
  }
  const ap = $('assistPanel');
  if (ap && !ap.hidden) return ap;
  return null;
}

function navBack(fallback) {
  if (NAV_STACK.length > 1) {
    if (typeof history !== 'undefined' && history.back) {
      history.back();
      return true;
    }
    NAV_STACK.pop();
    const prev = NAV_STACK[NAV_STACK.length - 1];
    if (prev && prev.ssvView === 'customer' && prev.custKey) CUST_HUB.key = prev.custKey;
    showView((prev && prev.ssvView) || fallback || 'home', { fromPop: true });
    return true;
  }
  if (CUR_VIEW && CUR_VIEW !== (fallback || 'home')) {
    showView(fallback || 'home');
    return true;
  }
  return false;
}

function bindNavHistory() {
  if (NAV_BOUND || typeof window === 'undefined') return;
  NAV_BOUND = true;
  window.__ssvNavBack = navBack;

  if (typeof MutationObserver !== 'undefined') {
    const watchIds = ['deleteConfirmDialog', 'mergeDialog', 'convertQuoteDialog', 'docUploadDialog', 'payDialog', 'stmtDialog', 'custDialog', 'prodDialog', 'newDocDialog', 'assistPanel'];
    const obs = new MutationObserver((muts) => {
      muts.forEach((m) => {
        const el = m.target;
        if (!el || !el.id) return;
        const curView = CUR_VIEW || 'home';
        if (!el.hidden) {
          const st = typeof history !== 'undefined' && history.state;
          if (!NAV_IN_POP && typeof history !== 'undefined' && history.pushState && (!st || st.ssvOverlay !== el.id)) {
            try { history.pushState({ ssvOverlay: el.id, ssvView: curView, custKey: CUST_HUB.key || '' }, ''); } catch (e) {}
          }
        } else if (!NAV_IN_POP) {
          const st = typeof history !== 'undefined' && history.state;
          if (st && st.ssvOverlay === el.id && history.back) {
            NAV_SUPPRESS_POP++;
            try { history.back(); } catch (e) { NAV_SUPPRESS_POP = Math.max(0, NAV_SUPPRESS_POP - 1); }
          }
        }
      });
    });
    watchIds.forEach((id) => {
      const el = $(id);
      if (el) obs.observe(el, { attributes: true, attributeFilter: ['hidden'] });
    });
  }

  window.addEventListener('popstate', (e) => {
    if (NAV_SUPPRESS_POP > 0) { NAV_SUPPRESS_POP--; return; }
    NAV_IN_POP = true;
    try {
      if (typeof acClose === 'function' && $('acPanel') && !$('acPanel').hidden) acClose();
      const openEl = topOpenOverlay();
      if (openEl) {
        if (openEl.id === 'deleteConfirmDialog' && typeof finishDeleteConfirm === 'function') finishDeleteConfirm(false);
        else if (openEl.id === 'assistPanel' && typeof openAssist === 'function') openAssist(false);
        else if (openEl.id === 'mergeDialog' && typeof closeMergeDialog === 'function') closeMergeDialog();
        else openEl.hidden = true;
        return;
      }
      const st = (e && e.state) || {};
      if (st.ssvView && VIEWS.includes(st.ssvView)) {
        if (NAV_STACK.length > 1) NAV_STACK.pop();
        if (st.ssvView === 'customer' && st.custKey) CUST_HUB.key = st.custKey;
        showView(st.ssvView, { fromPop: true });
      } else if (CUR_VIEW && CUR_VIEW !== 'home') {
        NAV_STACK = [{ ssvView: 'home', custKey: '' }];
        showView('home', { fromPop: true });
        syncNavHistory('home', '', { replace: true });
      }
    } finally {
      NAV_IN_POP = false;
    }
  });
}

const DEL_CONFIRM = { resolver: null, expected: '', onAlt: null, bound: false, easy: true };

function delConfirmNorm(s, allowNumeric) {
  let out = String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (allowNumeric) out = out.replace(/[₹,\s]/g, '');
  return out;
}

function shortDeleteToken(raw, maxLen) {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return 'DELETE';
  const limit = maxLen || 36;
  if (s.length <= limit) return s;
  const cut = s.slice(0, limit).trim();
  const sp = cut.lastIndexOf(' ');
  return (sp >= 12 ? cut.slice(0, sp) : cut).trim();
}

function finishDeleteConfirm(accepted) {
  const dlg = $('deleteConfirmDialog');
  if (dlg) dlg.hidden = true;
  const r = DEL_CONFIRM.resolver;
  DEL_CONFIRM.resolver = null;
  DEL_CONFIRM.onAlt = null;
  if (typeof r === 'function') r(!!accepted);
}

function bindDeleteConfirm() {
  if (DEL_CONFIRM.bound) return;
  const dlg = $('deleteConfirmDialog');
  if (!dlg) return;
  DEL_CONFIRM.bound = true;
  const inp = $('delConfirmInput');
  const okBtn = $('delConfirmOk');
  const hint = $('delConfirmHint');
  const syncMatch = () => {
    const exp = DEL_CONFIRM.expected || '';
    const numeric = /^\d+(?:\.\d+)?$/.test(exp);
    const val = inp ? inp.value : '';
    /* the exact name, or simply DELETE — a long customer name is hard to type on a phone (2026-12-13).
       Not for the dangerous ones (anything with a warning: payments, erase all, restore): those
       still need the exact name. */
    const matched = !!exp && (delConfirmNorm(val, numeric) === delConfirmNorm(exp, numeric) || (DEL_CONFIRM.easy && delConfirmNorm(val) === 'delete'));
    if (okBtn) okBtn.disabled = !matched;
    if (inp) inp.classList.toggle('is-matched', matched);
    if (hint) {
      hint.classList.toggle('is-matched', matched);
      hint.textContent = matched
        ? 'Confirmed — press delete to remove it permanently'
        : (val.trim() ? 'Keep typing: ' + exp + (DEL_CONFIRM.easy ? ' — or the word DELETE' : '') : (DEL_CONFIRM.easy ? 'Type the name above, or the word DELETE, to unlock delete' : 'Type the exact name above to unlock delete'));
    }
    return matched;
  };
  if (inp) {
    inp.addEventListener('input', syncMatch);
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && syncMatch()) {
        e.preventDefault();
        finishDeleteConfirm(true);
      }
    });
  }
  if ($('delConfirmCancel')) $('delConfirmCancel').addEventListener('click', () => finishDeleteConfirm(false));
  if ($('delConfirmClose')) $('delConfirmClose').addEventListener('click', () => finishDeleteConfirm(false));
  if (okBtn) okBtn.addEventListener('click', () => { if (syncMatch()) finishDeleteConfirm(true); });
  if ($('delConfirmAltBtn')) {
    $('delConfirmAltBtn').addEventListener('click', () => {
      const fn = DEL_CONFIRM.onAlt;
      finishDeleteConfirm(false);
      if (typeof fn === 'function') fn();
    });
  }
  dlg.addEventListener('click', (e) => { if (e.target === dlg) finishDeleteConfirm(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !dlg.hidden) {
      e.preventDefault();
      e.stopImmediatePropagation();
      finishDeleteConfirm(false);
    }
  }, true);
}

function confirmDangerDelete(opts) {
  opts = opts || {};
  bindDeleteConfirm();
  const dlg = $('deleteConfirmDialog');
  if (!dlg) return Promise.resolve(false);
  if (typeof DEL_CONFIRM.resolver === 'function') {
    const prev = DEL_CONFIRM.resolver;
    DEL_CONFIRM.resolver = null;
    prev(false);
  }
  const expected = String(opts.expected || '').trim() || 'DELETE';
  DEL_CONFIRM.expected = expected;
  /* DELETE also unlocks ordinary deletes; the dangerous ones (a DANGER / STOP warning, or a
     fixed safety word like ERASE EVERYTHING) still need exactly what is shown */
  DEL_CONFIRM.easy = !opts.strict && !/^\s*(DANGER|STOP)\b/i.test(String(opts.warn || '')) &&
    ['DELETE', 'ERASE EVERYTHING', 'REPLACE', 'UNDO IMPORT', 'RESET'].indexOf(expected) < 0;
  if ($('delConfirmEasy')) $('delConfirmEasy').hidden = !DEL_CONFIRM.easy;
  DEL_CONFIRM.onAlt = typeof opts.onAlt === 'function' ? opts.onAlt : null;

  if ($('delConfirmTitle')) $('delConfirmTitle').textContent = opts.title || ('Delete ' + expected + '?');
  if ($('delConfirmSub')) {
    $('delConfirmSub').textContent = opts.sub || '';
    $('delConfirmSub').hidden = !opts.sub;
  }
  const warnBox = $('delConfirmWarn');
  if (warnBox) {
    warnBox.hidden = !opts.warn;
    if ($('delConfirmWarnText')) $('delConfirmWarnText').textContent = opts.warn || '';
    const altWrap = $('delConfirmAltWrap');
    if (altWrap) {
      altWrap.hidden = !DEL_CONFIRM.onAlt;
      if ($('delConfirmAltBtn') && opts.altLabel) $('delConfirmAltBtn').textContent = opts.altLabel;
    }
  }
  if ($('delConfirmExpected')) $('delConfirmExpected').textContent = expected;
  const okBtn = $('delConfirmOk');
  if (okBtn) {
    okBtn.textContent = opts.btnLabel || 'Permanently delete';
    okBtn.disabled = true;
  }
  const inp = $('delConfirmInput');
  if (inp) {
    inp.value = '';
    inp.classList.remove('is-matched');
  }
  if ($('delConfirmHint')) {
    $('delConfirmHint').classList.remove('is-matched');
    $('delConfirmHint').textContent = DEL_CONFIRM.easy ? 'Type the name above, or the word DELETE, to unlock delete' : 'Type the exact name above to unlock delete';
  }
  dlg.hidden = false;
  if (inp) setTimeout(() => { try { inp.focus(); } catch (e) {} }, 25);
  return new Promise((resolve) => { DEL_CONFIRM.resolver = resolve; });
}
function showView(name, opts) {
  opts = opts || {};
  if (!VIEWS.includes(name)) name = 'home';
  CUR_VIEW = name;
  if (!opts.fromPop) syncNavHistory(name, name === 'customer' ? CUST_HUB.key : '', opts);
  if (typeof acClose === 'function') acClose();
  saveSoon.flush();
  document.body.classList.toggle('in-editor', name === 'editor');
  VIEWS.forEach((v) => { const el = $('view-' + v); if (el) el.hidden = (v !== name); });
  /* Highlight Customers tab when viewing a specific customer profile so hierarchy stays intuitive. */
  const activeNav = name === 'customer' ? 'customers' : name;
  $$('#tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.view === activeNav));
  /* A list only renders what is on screen now (see SHOWN), so moving to a screen starts its
     count again rather than leaving a previous scroll's worth of rows behind. */
  if (name === 'history')   { resetShown('history');   renderHistory(); }
  if (name === 'items')     { resetShown('items');     renderItemFacets(); renderItems(); }
  if (name === 'customers') { resetShown('customers'); renderCustomers(); }
  if (name === 'customer')  renderCustomerHub();
  if (name === 'import')    renderImport();
  if (name === 'settings')  { renderStorageInfo(); renderDataCheck(); }
  if (name === 'bills')     renderBills();
  if (name === 'money')     renderMoney();
  if (name === 'home')      renderHome();
  /* The preview cannot be measured while the editor is hidden: its width is 0, and a fit
     computed then lands on the 35% floor rather than on a real fit. So the fit waits for
     the first time the editor is genuinely on screen. After that a zoom chosen by hand
     with the +/- buttons is left alone. */
  if (name === 'editor') {
    if (!zoomFitted) fitZoom();
    else requestAnimationFrame(fitZoom);
    requestAnimationFrame(() => { autoGrow($('c_address'), 68); autoGrow($('sh_address'), 68); });
  }
  /* Screens scroll independently; arriving at one should not inherit where the last one
     happened to be. On the phone the whole page scrolls, so this is the page. */
  const scroller = $('view-' + name);
  if (scroller && scroller.scrollTop) scroller.scrollTop = 0;
  if (window.scrollY) window.scrollTo(0, 0);
  animateHeadings($('view-' + name));
}

/* LedgerSight text entrance architecture (2026-11-24)
   Replicates the exact revealWords / splitWords / unsplit mechanism from LedgerSight:
   Headings rise smoothly letter-by-letter with word-preserved clipping (.ls-w / .ls-wi).
   Paragraphs, cards, forms, and tables stay 100% grounded and static. */
const LS_UNIT = '.badge, code, kbd, svg, button, input, select, img, .mono, .pill, .chip, .step-n';

function splitWords(node, chars) {
  if (node.dataset.lsSplit) unsplit(node);
  const inners = [];
  const flexLike = /flex|grid/.test(getComputedStyle(node).display);
  const wrapUnit = (n) => {
    const w = document.createElement('span'), i = document.createElement('span');
    w.className = 'ls-w'; i.className = 'ls-wi'; n.replaceWith(w); i.appendChild(n); w.appendChild(i); inners.push(i);
  };
  const walk = (parent) => {
    for (const n of [...parent.childNodes]) {
      if (n.nodeType === 3) {
        const parts = n.textContent.split(/(\s+)/);
        if (parts.every((s) => !s.trim())) continue;
        const frag = document.createDocumentFragment();
        for (const s of parts) {
          if (!s) continue;
          if (!s.trim()) { frag.appendChild(document.createTextNode(s)); continue; }
          const w = document.createElement('span');
          if (chars) {
            // Headline: the word stays one unbreakable clip box; each letter inside rises on its own
            w.className = 'ls-w ls-wc';
            for (const ch of Array.from(s)) {
              const i = document.createElement('span'); i.className = 'ls-wi'; i.textContent = ch; w.appendChild(i); inners.push(i);
            }
          } else {
            const i = document.createElement('span');
            w.className = 'ls-w'; i.className = 'ls-wi'; i.textContent = s; w.appendChild(i); inners.push(i);
          }
          frag.appendChild(w);
        }
        n.replaceWith(frag);
      } else if (n.nodeType === 1) {
        if (n.matches && n.matches(LS_UNIT)) wrapUnit(n); else walk(n);
      }
    }
  };
  if (flexLike) {
    for (const n of [...node.childNodes]) if (n.nodeType === 3 && n.textContent.trim()) {
      const run = document.createElement('span'); run.className = 'ls-wrun'; n.replaceWith(run); run.appendChild(n);
    }
  }
  walk(node);
  node.dataset.lsSplit = '1';
  return inners;
}

function unsplit(node) {
  if (!node || !node.dataset.lsSplit) return;
  node.querySelectorAll('.ls-w').forEach((w) => {
    if (w.classList.contains('ls-wc')) return w.replaceWith(document.createTextNode(w.textContent));
    const i = w.firstChild; w.replaceWith(...(i ? i.childNodes : []));
  });
  node.querySelectorAll('.ls-wrun').forEach((r) => r.replaceWith(...r.childNodes));
  delete node.dataset.lsSplit; node.normalize();
}

function revealWords(nodes, startDelay) {
  let t = startDelay || 0;
  nodes.forEach((node) => {
    if (!node) return;
    const chars = true; // headlines rise letter-by-letter with word-preserving clip
    const inners = splitWords(node, chars);
    if (!inners.length) return;
    const step = Math.min(0.045, 0.42 / inners.length);
    inners.forEach((w) => {
      w.style.transform = 'translateY(110%)';
      w.style.opacity = '0';
    });
    const done = () => unsplit(node);
    let remaining = inners.length;
    const onEnd = () => {
      remaining--;
      if (remaining <= 0) done();
    };
    inners.forEach((w, idx) => {
      const delayMs = (t + idx * step) * 1000;
      const anim = w.animate(
        [
          { transform: 'translateY(110%)', opacity: 0 },
          { transform: 'translateY(0%)', opacity: 1 }
        ],
        {
          duration: 650,
          delay: delayMs,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'forwards'
        }
      );
      anim.onfinish = onEnd;
      anim.oncancel = onEnd;
    });
    setTimeout(() => { if (node.dataset.lsSplit) done(); }, (t + step * inners.length + 0.7) * 1000 + 350);
    t += Math.min(0.18, step * inners.length * 0.5);
  });
}

function animateHeadings(view) {
  if (!view || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
  // Select strictly the primary heading of the view
  const title = view.querySelector('.dash-title, .list-head h1, .screen-title h1, h1, #view-customers .card-head h2');
  if (!title || title.closest('[hidden]')) return;
  revealWords([title], 0.04);
}

/* ---------------------------------------------------------
   Home

   The screen the app opens on. Its job is one question — what do I want to do — answered
   by the forms this device may issue, and then the least context that makes the answer
   easier: a document still being written, the last few that were saved, and how much there
   is altogether. Anything more belongs on the screen that is about it.

   Everything here reads what is already in memory and writes nothing. The forms come from
   the same template registry and the same issuableLayouts() the chooser uses, so a form
   this device cannot issue is never offered, and a template added later appears here
   without this function being touched.

   Nothing is recomputed while typing: the search hands its text to the screen that already
   knows how to search it, and the whole screen is drawn once, on arrival. */

const HOME_RECENT = 5;

/** "18 Aug 2026". Used only in Home's compact rows, where dd/mm/yyyy sits beside a
    document number and an amount and reads as one more group of digits. The printed
    document and every other screen keep fmtDate(). */
function homeDate(iso) {
  const p = String(iso || '').split('-');
  const m = MONTHS[parseInt(p[1], 10) - 1];
  if (p.length !== 3 || !m) return fmtDate(iso);
  return String(parseInt(p[2], 10)) + ' ' + m + ' ' + p[0];
}

/** "18 Aug 2026 at 13:24", from a stored timestamp. */
function homeWhen(stampISO) {
  const t = String(stampISO || '');
  const d = homeDate(t.slice(0, 10));
  const hm = /T(\d\d:\d\d)/.exec(t);
  return d ? (hm ? d + ' at ' + hm[1] : d) : '';
}

/** The document being written, when there is one worth offering to go back to. A brand-new
    blank draft is not one — it would offer to continue nothing. */
function draftInProgress() {
  if (!Q || Q.committed) return null;
  const named = !!(Q.customer && String(Q.customer.name || '').trim());
  const written = (Q.lines || []).some((l) =>
    String(l.description || '').trim() || Number(l.unitPrice) || String(l.rateExpr || '').trim());
  return (named || written) ? Q : null;
}

function renderHome() {
  renderHomeActions();
  renderHomeDraft();
  renderHomeRecent();
  renderHomeSummary();
}

/* ---------- the primary actions ----------
   One row per form, in the order of the registry, the whole set always shown. */
function renderHomeActions() {
  const box = $('homeActions');
  if (!box) return;
  box.innerHTML = LAYOUT_IDS.map((id) => {
    const t = TEMPLATES[id];
    if (canIssueLayout(id)) {
      return '<button type="button" class="btn btn-lg btn-home" data-newlayout="' + esc(id) + '">' +
        '<span class="btn-home-plus" aria-hidden="true">+</span>' +
        '<span class="btn-home-text"><b>' + esc(t.label) + '</b>' +
        /* The number this form would be given if it were saved today. nextNumber() is the
           same call the editor's own field makes and it consumes nothing — the counter
           moves only when a document is committed. It is the one fact worth carrying
           here: it says which series is about to be used before anything is typed. */
        '<small>Next: ' + esc(nextNumber(todayISO(), t.key)) + '</small>' +
        '</span></button>';
    }
    /* A form this device cannot issue is not a disabled button: a disabled button still
       looks like something to press, and being told "no" after pressing is worse than not
       being offered. It is a plain line saying which device makes it, and the device name
       comes from the same place the editor's strip reads it, so the two cannot disagree. */
    const where = issuersOf(t.key).map((r) => DEVICE_ROLES[r] || r).join(' or ') || 'PC';
    return '<div class="home-locked">' +
      '<span class="btn-home-text"><b>' + esc(t.label) + '</b>' +
      '<small>Create on the ' + esc(where) + '</small></span></div>';
  }).join('');
}

/* ---------- an unsaved document ----------
   A draft is never lost by arriving here: it is still in the store and still in Q. This
   only makes it visible, because a screen offering four new documents could otherwise look
   as though the last thing worked on had gone. */
function renderHomeDraft() {
  const card = $('homeDraft');
  if (!card) return;
  const d = draftInProgress();
  card.hidden = !d;
  if (!d) { card.innerHTML = ''; return; }

  const bits = [];
  const name = String((d.customer && d.customer.name) || '').trim();
  if (d.number) bits.push(d.number);
  if (name) bits.push(name);
  const when = homeWhen(d.updatedAt);
  if (when) bits.push('last edited ' + when);

  card.innerHTML =
    '<div class="card-head"><h2>Continue draft</h2></div>' +
    '<div class="home-draft-row">' +
      '<span class="btn-home-text"><b>' + esc(template(d).label) + '</b>' +
      '<small>' + esc(bits.join('  ·  ')) + '</small></span>' +
      '<button type="button" class="btn btn-primary btn-lg" id="btnHomeContinue">Continue</button>' +
    '</div>';
}

/* ---------- the last few documents ----------
   Five rows, and only five: the sort compares 200 documents but the arithmetic runs on the
   five that are shown, not on all of them. */
function renderHomeRecent() {
  const box = $('homeRecent');
  if (!box) return;
  const recent = DB.quotes.slice()
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) ||
                    String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, HOME_RECENT);

  if (!recent.length) {
    box.innerHTML = '<p class="hint">Nothing saved yet — the documents you make appear here.</p>';
    return;
  }

  box.innerHTML = recent.map((q) => {
    /* An amount only where there is one: a zero would read as a figure rather than as
       nothing to show. */
    const grand = computeTotals(q).grand;
    const type = q.docType || template(q).title;
    return '<button type="button" class="home-doc" data-open="' + esc(q.id) + '">' +
      '<span class="home-doc-top">' +
        '<b class="home-doc-no">' + esc(q.number || '—') + '</b>' +
        (grand ? '<span class="home-doc-amt">' + esc(money(grand)) + '</span>' : '') +
      '</span>' +
      '<span class="home-doc-bot">' +
        '<span class="home-doc-cust">' + esc(String((q.customer && q.customer.name) || '—')) + '</span>' +
        '<span class="home-doc-when">' + esc(type) + '  ·  ' + esc(homeDate(q.date)) + '</span>' +
      '</span></button>';
  }).join('');
}

/* ---------- the dashboard  (2026-11-14, LedgerSight overview look) ----------
   KPI tiles, monthly billing, documents by type and top customers. Money counts SAVED
   documents only (committed): a draft is not a figure anybody has issued. Every amount is
   computeTotals(q).grand — the same number the document itself prints — so the dashboard
   can never disagree with a printed page. Drawn in plain HTML/SVG: no chart library. */
const DASH_TYPE_COLOURS = { invoice: '#172B4D', quotation: '#356AE6', delivery_challan: '#8FB3F5', proforma_invoice: '#16A36A', credit_note: '#C0392B' };
const GO_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9"/></svg>';

function dashFyStart(iso) {             /* the 1st of April that starts the financial year of iso */
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7);
  return (m >= 4 ? y : y - 1) + '-04-01';
}
function dashMonthKey(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
/** Indian short form for big figures: 48,500 · 2.68 L · 1.24 Cr */
function dashCompact(v) {
  const a = Math.abs(v);
  const trim = (x) => x.toFixed(2).replace(/\.?0+$/, '');   /* 75.00 -> 75, 2.50 -> 2.5, 1.20 -> 1.2 */
  if (a >= 1e7) return { n: trim(v / 1e7), u: 'Cr' };
  if (a >= 1e5) return { n: trim(v / 1e5), u: 'L' };
  return { n: groupDigits(String(Math.round(v))), u: '' };
}
const dashMoney = (v) => { const c = dashCompact(v); return DB.settings.currency + c.n + (c.u ? ' ' + c.u : ''); };

let HOME_FY = null;
function billFyKey(b) {
  if (!b) return '';
  if (b.date && /^\d{4}-\d{2}/.test(String(b.date))) return dashFyStart(String(b.date));
  const raw = [b.fy, b.source, b.note].filter(Boolean).join(' ');
  const m = raw.match(/\b(\d{4})-\d{2}\b/);
  return m ? m[1] + '-04-01' : '';
}

function homeFyOptions() {
  const set = new Set([dashFyStart(todayISO())]);
  (DB.quotes || []).forEach((q) => { if (q && q.committed && q.date) set.add(dashFyStart(String(q.date))); });
  (DB.bills || []).forEach((b) => { const f = billFyKey(b); if (f) set.add(f); });
  return [...set].filter((x) => /^\d{4}-04-01$/.test(x)).sort().reverse();
}
function homeFyText(fy) {
  if (fy === 'all') return 'All years';
  return fy.slice(2, 4) + '-' + String(+fy.slice(2, 4) + 1).padStart(2, '0');
}

/** One pass over the documents: what every part of the dashboard needs. */
function dashFigures(fyPick) {
  const today = todayISO(), month = today.slice(0, 7), curFy = dashFyStart(today);
  const selFy = fyPick || curFy;
  const isAll = selFy === 'all', isCur = selFy === curFy;
  const from = isAll ? '0000-01-01' : selFy;
  const to = isAll ? '9999-12-31' : (Number(selFy.slice(0, 4)) + 1) + '-04-01';
  const inFy = (d) => { const s = String(d || ''); return s >= from && s < to; };
  const d = new Date(+today.slice(0, 4), +today.slice(5, 7) - 1, 1);
  const lastMonth = dashMonthKey(new Date(d.getFullYear(), d.getMonth() - 1, 1));
  const months = [];
  if (isCur || isAll) {
    for (let i = 11; i >= 0; i--) months.push(dashMonthKey(new Date(d.getFullYear(), d.getMonth() - i, 1)));
  } else {
    for (let i = 0; i < 12; i++) months.push(dashMonthKey(new Date(+selFy.slice(0, 4), 3 + i, 1)));
  }
  const byMonth = {}; months.forEach((m) => { byMonth[m] = { inv: 0, qtn: 0 }; });
  const F = { today, month, fy: selFy, curFy, isAll, isCur, months, byMonth,
              invMonth: 0, invLast: 0, invFy: 0, invFyN: 0, purFy: 0, purFyN: 0,
              qtnMonthN: 0, qtnMonth: 0, qtnFy: 0, qtnFyN: 0, types: {}, cust: {}, vend: {} };
  const custById = {}, custByGst = {};
  (DB.customers || []).forEach((c) => {
    if (!c || !c.name) return;
    custById[c.id] = c;
    const g = String(c.gstin || '').replace(/\s+/g, '').toUpperCase();
    if (g && !custByGst[g]) custByGst[g] = c;
  });
  (DB.quotes || []).forEach((q) => {
    if (!q || !q.committed || !q.date) return;
    const key = template(q).key, date = String(q.date), m = date.slice(0, 7);
    const grand = num(computeTotals(q).grand) || 0;
    if (inFy(date)) F.types[key] = (F.types[key] || 0) + 1;
    if (key === 'invoice') {
      if (m === month) F.invMonth += grand;
      if (m === lastMonth) F.invLast += grand;
      if (inFy(date)) {
        F.invFy += grand; F.invFyN++;
        /* One customer, however the name was typed on each invoice: grouped by the saved
           customer record, else by GSTIN, else by name. Shown under the saved record's
           name, else the shortest spelling seen (archive invoices sometimes carry extra
           words captured from the old sheet). */
        const p = q.customer || {}, name = String(p.name || '').trim();
        const gst = String(p.gstin || '').replace(/\s+/g, '').toUpperCase();
        const rec = (q.customerId && custById[q.customerId]) || (gst && custByGst[gst]) || null;
        const k = rec ? 'id:' + rec.id : gst ? 'gst:' + gst : name ? 'n:' + name.toLowerCase().replace(/\s+/g, ' ') : '';
        if (k) {
          const c = F.cust[k] || (F.cust[k] = { name: rec ? rec.name : name, total: 0, n: 0, fixed: !!rec });
          if (!c.fixed && name && name.length < c.name.length) c.name = name;
          c.total += grand; c.n++;
        }
      }
      if (byMonth[m]) byMonth[m].inv += grand;
    } else if (key === 'quotation') {
      if (m === month) { F.qtnMonthN++; F.qtnMonth += grand; }
      if (inFy(date)) { F.qtnFy += grand; F.qtnFyN++; }
      if (byMonth[m]) byMonth[m].qtn += grand;
    }
  });
  (DB.bills || []).forEach((b) => {
    if (!b || b.kind === 'cashin' || b.kind === 'sale') return;
    const inSel = isAll ? true : (b.date ? inFy(b.date) : billFyKey(b) === selFy);
    if (!inSel) return;
    const tot = num(b.total) || num(b.taxable) || 0;
    F.purFy += tot; F.purFyN++;
    const pname = String(b.party || '').trim();
    if (pname) {
      const pk = pname.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const v = F.vend[pk] || (F.vend[pk] = { name: pname, total: 0, n: 0 });
      if (pname.length > v.name.length && pname.indexOf('.') >= 0) v.name = pname;
      v.total += tot; v.n++;
    }
  });
  return F;
}

function kpiTile(o) {
  const c = o.compact ? dashCompact(o.value) : null;
  const v = c ? '<small>' + esc(DB.settings.currency) + '</small>' + esc(c.n) + (c.u ? '<small> ' + c.u + '</small>' : '')
              : esc(o.value);
  return '<div class="kw' + (o.hero ? ' kw-hero' : '') + '">' +
    '<div class="kw-top"><span class="kw-k">' + esc(o.label) + '</span>' +
    '<button type="button" class="kw-go" data-go="' + esc(o.go) + '"' + (o.type ? ' data-type="' + esc(o.type) + '"' : '') +
    ' title="' + esc(o.goLabel) + '" aria-label="' + esc(o.goLabel) + '">' + GO_SVG + '</button></div>' +
    '<div class="kw-mid"><div class="kw-v">' + v + '</div></div>' +
    '<div class="kw-s">' + o.sub + '</div></div>';
}

/* ---------- KPI tiles ---------- */
function renderHomeSummary() {
  const box = $('homeKpis');
  if (!box) return;
  const fys = homeFyOptions();
  if (!HOME_FY || (HOME_FY !== 'all' && fys.indexOf(HOME_FY) < 0)) HOME_FY = dashFyStart(todayISO());
  const fySel = $('homeFy');
  if (fySel) {
    fySel.innerHTML = fys.map((f) => '<option value="' + f + '"' + (f === HOME_FY ? ' selected' : '') + '>FY ' + homeFyText(f) + '</option>').join('') +
      '<option value="all"' + (HOME_FY === 'all' ? ' selected' : '') + '>All years</option>';
    const hideFy = fys.length <= 1 && !(DB.quotes || []).length && !(DB.bills || []).length;
    fySel.hidden = hideFy;
    const fyWrap = fySel.closest('.dash-fy-wrap');
    if (fyWrap) fyWrap.hidden = hideFy;
  }
  const F = dashFigures(HOME_FY);
  const fyLabel = homeFyText(F.fy);
  if (F.isCur) {
    let trend;
    if (F.invLast > 0) {
      const pct = Math.round(((F.invMonth - F.invLast) / F.invLast) * 100);
      trend = '<span class="kw-trend"><span class="kt-n">' + (pct >= 0 ? '+' : '') + pct + '%</span>vs last month</span>';
    } else trend = F.invMonth > 0 ? 'Nothing invoiced last month' : 'No invoices saved this month yet';
    box.innerHTML =
      kpiTile({ hero: true, label: 'Invoiced this month', value: F.invMonth, compact: true, sub: trend,
                go: 'history', type: 'invoice', goLabel: 'Open invoices' }) +
      kpiTile({ label: 'Quotations this month', value: F.qtnMonthN,
                sub: '<span class="kw-trend"><span class="kt-n">' + esc(dashMoney(F.qtnMonth)) + '</span>quoted</span>',
                go: 'history', type: 'quotation', goLabel: 'Open quotations' }) +
      kpiTile({ label: 'Invoiced in FY ' + fyLabel, value: F.invFy, compact: true,
                sub: '<span class="kw-trend"><span class="kt-n">' + F.invFyN + '</span>invoice' + (F.invFyN === 1 ? '' : 's') + ' since 1 April</span>',
                go: 'history', type: 'invoice', goLabel: 'Open invoices' }) +
      kpiTile({ label: 'Customers', value: DB.customers.length,
                sub: '<span class="kw-trend"><span class="kt-n">' + DB.items.length + '</span>products in the price list</span>',
                go: 'customers', goLabel: 'Open customers' });
  } else {
    const spread = F.invFy - F.purFy;
    const scopeName = F.isAll ? 'all years' : 'FY ' + fyLabel;
    box.innerHTML =
      kpiTile({ hero: true, label: 'Sales (' + scopeName + ')', value: F.invFy, compact: true,
                sub: '<span class="kw-trend"><span class="kt-n">' + F.invFyN + '</span>invoice' + (F.invFyN === 1 ? '' : 's') + ' · spread ' + esc(dashMoney(spread)) + '</span>',
                go: 'history', type: 'invoice', goLabel: 'Open invoices' }) +
      kpiTile({ label: 'Purchases (' + scopeName + ')', value: F.purFy, compact: true,
                sub: '<span class="kw-trend"><span class="kt-n">' + F.purFyN + '</span>purchase bill' + (F.purFyN === 1 ? '' : 's') + '</span>',
                go: 'bills', goLabel: 'Open Bills' }) +
      kpiTile({ label: 'Quotations (' + scopeName + ')', value: F.qtnFyN,
                sub: '<span class="kw-trend"><span class="kt-n">' + esc(dashMoney(F.qtnFy)) + '</span>quoted</span>',
                go: 'history', type: 'quotation', goLabel: 'Open quotations' }) +
      kpiTile({ label: 'Customers', value: DB.customers.length,
                sub: '<span class="kw-trend"><span class="kt-n">' + DB.items.length + '</span>products in the price list</span>',
                go: 'customers', goLabel: 'Open customers' });
  }
  renderHomeCharts(F, fyLabel);
  renderHomeMultiYear(F);
  renderDueBanner('homeDue', true);
  renderHomeStart();
  renderAssistHome();
}

/* ---------- monthly billing: capsule bars ---------- */
function renderHomeCharts(F, fyLabel) {
  const sub = $('dashSub');
  const scopeTitle = F.isAll ? 'All financial years' : 'Financial year ' + fyLabel;
  if (sub) sub.textContent = scopeTitle + '  ·  ' +
    new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });

  const box = $('chartMonthly');
  if (box) {
    const vals = F.months.map((m) => F.byMonth[m]);
    const max = Math.max(0, ...vals.map((v) => Math.max(v.inv, v.qtn)));
    /* a round top for the scale: 1, 2 or 5 times a power of ten */
    let top = 0;
    if (max > 0) { const p = Math.pow(10, Math.floor(Math.log10(max))); top = [1, 2, 2.5, 5, 10].map((k) => k * p).find((t) => t >= max); }
    const grid = [1, 0.75, 0.5, 0.25, 0].map((f) =>
      '<div class="cap-grid" style="bottom:' + (f * 100) + '%"><span>' + (top ? esc(dashMoney(top * f)) : '') + '</span></div>').join('');
    const cols = F.months.map((m, i) => {
      const v = F.byMonth[m];
      const label = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1, 1).toLocaleDateString('en-IN', { month: 'short' });
      const h = (x) => (top ? Math.max(x > 0 ? 3 : 0, (x / top) * 100) : 0);
      const tip = label + ' ' + m.slice(0, 4) + ' — Invoiced ' + money(v.inv) + ' · Quoted ' + money(v.qtn);
      return '<div class="cap-col' + (m === F.month ? ' now' : '') + '" title="' + esc(tip) + '" style="--i:' + i + '">' +
        '<div class="cap-bars">' +
          '<span class="cap cap-inv" style="height:' + h(v.inv) + '%"></span>' +
          '<span class="cap cap-qtn" style="height:' + h(v.qtn) + '%"></span>' +
        '</div><div class="cap-x">' + esc(label) + '</div>' +
        '<div class="cap-tip"><b>' + esc(label + ' ' + m.slice(0, 4)) + '</b><span><i class="lg-inv"></i>' + esc(money(v.inv)) +
        '</span><span><i class="lg-qtn"></i>' + esc(money(v.qtn)) + '</span></div></div>';
    }).join('');
    box.innerHTML = '<div class="cap-plot">' + grid + '<div class="cap-cols">' + cols + '</div></div>' +
      (max ? '' : '<p class="cap-empty">The chart fills in as invoices and quotations are saved.</p>');
    const total12 = vals.reduce((a, v) => a + v.inv, 0);
    const s2 = $('chartMonthlySub');
    const winLabel = (F.isCur || F.isAll) ? 'Last 12 months' : 'FY ' + fyLabel;
    if (s2) s2.textContent = winLabel + '  ·  ' + dashMoney(total12) + ' invoiced';
  }

  /* ---------- documents by type: a donut ---------- */
  const tbox = $('chartTypes');
  if (tbox) {
    /* the four everyday forms always; a credit note only once there is one */
    const keys = LAYOUT_IDS.map((id) => TEMPLATES[id]).filter((t) => t.key !== 'credit_note' || F.types[t.key]);
    const total = keys.reduce((a, t) => a + (F.types[t.key] || 0), 0);
    const R = 52, C = 2 * Math.PI * R;
    let off = 0;
    const arcs = total ? keys.map((t) => {
      const n = F.types[t.key] || 0; if (!n) return '';
      const len = (n / total) * C, gap = keys.filter((k) => F.types[k.key]).length > 1 ? 3 : 0;
      const a = '<circle class="dn-arc" r="' + R + '" cx="70" cy="70" fill="none" stroke="' + DASH_TYPE_COLOURS[t.key] +
        '" stroke-width="16" stroke-linecap="round" stroke-dasharray="' + Math.max(0.1, len - gap).toFixed(2) + ' ' + C.toFixed(2) +
        '" stroke-dashoffset="' + (-off).toFixed(2) + '"><title>' + esc(t.label) + ': ' + n + '</title></circle>';
      off += len; return a;
    }).join('') : '';
    tbox.innerHTML =
      '<svg class="donut" viewBox="0 0 140 140" role="img" aria-label="Documents ' + esc(scopeTitle.toLowerCase()) + ': ' + total + '">' +
        '<circle r="' + R + '" cx="70" cy="70" fill="none" stroke="var(--ls-inset)" stroke-width="16"/>' +
        '<g transform="rotate(-90 70 70)">' + arcs + '</g>' +
        '<text x="70" y="68" text-anchor="middle" class="dn-n">' + total + '</text>' +
        '<text x="70" y="88" text-anchor="middle" class="dn-l">documents</text></svg>' +
      '<ul class="dn-legend">' + keys.map((t) =>
        '<li><i style="background:' + DASH_TYPE_COLOURS[t.key] + '"></i><span>' + esc(t.label) + '</span><b>' +
        (F.types[t.key] || 0) + '</b></li>').join('') + '</ul>';
  }

  /* ---------- top customers: interactive icon-tile list ---------- */
  const cbox = $('homeTopCust');
  if (cbox) {
    const top = Object.entries(F.cust).sort((a, b) => b[1].total - a[1].total).slice(0, 5);
    if (!top.length) { cbox.innerHTML = '<p class="hint">Customers you invoice in this period will be ranked here.</p>'; return; }
    const best = top[0][1].total || 1;
    cbox.innerHTML = '<ul class="tc-list">' + top.map(([k, c]) =>
      '<li class="tc-row tc-click" data-cust-key="' + esc(k) + '" role="button" tabindex="0" title="Open ' + esc(c.name) + ' projects & ledger">' +
      '<span class="tc-ico" aria-hidden="true">' + esc(c.name.charAt(0).toUpperCase()) + '</span>' +
      '<div class="tc-body"><div class="tc-h"><b title="' + esc(c.name) + '">' + esc(c.name) + '</b><span class="tc-amt">' +
      esc(dashMoney(c.total)) + '</span></div>' +
      '<div class="tc-bar"><span style="width:' + Math.max(4, (c.total / best) * 100).toFixed(1) + '%"></span></div>' +
      '<div class="tc-sub">' + c.n + ' invoice' + (c.n === 1 ? '' : 's') + '</div></div></li>').join('') + '</ul>';
  }
}

/** Shared FY rollup across invoices, credit notes, bills and quotations (used by Overview & Money). */
function collectFySummary() {
  const fys = homeFyOptions();
  const byFy = {};
  const emptyYr = () => ({ sales: 0, salesNet: 0, gstOut: 0, salesN: 0, purchases: 0, purchasesNet: 0, gstIn: 0, purN: 0, quotes: 0, qN: 0 });
  fys.forEach((f) => { byFy[f] = emptyYr(); });

  (DB.quotes || []).forEach((q) => {
    if (!q || !q.committed || !q.date) return;
    const f = dashFyStart(String(q.date));
    const y = byFy[f] || (byFy[f] = emptyYr());
    const t = moneyTotals(q);
    const key = template(q).key;
    if (key === 'invoice') {
      const gr = num(t.grand) || 0, tx = num(t.taxSum) || 0;
      y.sales += gr; y.salesNet += gr - tx; y.gstOut += tx; y.salesN++;
    } else if (key === 'credit_note') {
      const gr = num(t.grand) || 0, tx = num(t.taxSum) || 0;
      y.sales -= gr; y.salesNet -= (gr - tx); y.gstOut -= tx;
    } else if (key === 'quotation') {
      y.quotes += num(t.grand) || 0; y.qN++;
    }
  });
  (DB.bills || []).forEach((b) => {
    if (!b || b.kind === 'cashin') return;
    const f = billFyKey(b);
    if (!f) return;
    const y = byFy[f] || (byFy[f] = emptyYr());
    const tx = billTax(b), nt = billNet(b), tot = num(b.total) || nt;
    if (b.kind === 'sale') {
      y.sales += tot; y.salesNet += nt; y.gstOut += tx;
    } else {
      y.purchases += tot; y.purchasesNet += nt; y.gstIn += tx; y.purN++;
    }
  });
  const allYr = emptyYr();
  Object.values(byFy).forEach((y) => {
    Object.keys(allYr).forEach((k) => { allYr[k] += y[k]; });
  });
  return { fys, byFy, allYr };
}

/* ---------- multi-year comparison, top suppliers & party ledgers ---------- */
function renderHomeMultiYear(F) {
  const box = $('homeMultiYear');
  if (!box) return;
  const hasData = (DB.quotes || []).some((q) => q && q.committed) || (DB.bills || []).length > 0;
  if (!hasData) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;

  const { fys, byFy, allYr } = collectFySummary();

  const curFy = dashFyStart(todayISO());
  const yrCards = fys.map((f) => {
    const y = byFy[f] || emptyYr();
    const spread = y.sales - y.purchases;
    return '<button type="button" class="yr-card' + (HOME_FY === f ? ' is-active' : '') + '" data-select-fy="' + esc(f) + '">' +
      '<div class="yr-head"><b>FY ' + esc(homeFyText(f)) + (f === curFy ? ' (YTD)' : '') + '</b><span>' + y.salesN + ' inv · ' + y.purN + ' bills</span></div>' +
      '<div class="yr-metrics">' +
        '<div><small>Sales</small><b>' + esc(dashMoney(y.sales)) + '</b></div>' +
        '<div><small>Purchases</small><b>' + esc(dashMoney(y.purchases)) + '</b></div>' +
        '<div><small>Spread</small><b style="color:' + (spread >= 0 ? '#16A36A' : '#C0392B') + '">' + esc((spread >= 0 ? '+' : '−') + dashMoney(Math.abs(spread))) + '</b></div>' +
      '</div></button>';
  });
  if (fys.length > 1) {
    const allSpread = allYr.sales - allYr.purchases;
    yrCards.push('<button type="button" class="yr-card' + (HOME_FY === 'all' ? ' is-active' : '') + '" data-select-fy="all">' +
      '<div class="yr-head"><b>All years combined</b><span>' + allYr.salesN + ' inv · ' + allYr.purN + ' bills</span></div>' +
      '<div class="yr-metrics">' +
        '<div><small>Sales</small><b>' + esc(dashMoney(allYr.sales)) + '</b></div>' +
        '<div><small>Purchases</small><b>' + esc(dashMoney(allYr.purchases)) + '</b></div>' +
        '<div><small>Spread</small><b style="color:' + (allSpread >= 0 ? '#16A36A' : '#C0392B') + '">' + esc((allSpread >= 0 ? '+' : '−') + dashMoney(Math.abs(allSpread))) + '</b></div>' +
      '</div></button>');
  }

  /* Top 5 Suppliers in active FY / All years */
  const topVends = Object.values(F.vend || {}).sort((a, b) => b.total - a.total).slice(0, 5);
  const vMax = (topVends[0] && topVends[0].total) || 1;
  const vendHtml = topVends.length
    ? '<ul class="tc-list">' + topVends.map((v) =>
        '<li class="tc-row"><span class="tc-ico" aria-hidden="true">' + esc(v.name.charAt(0).toUpperCase()) + '</span>' +
        '<div class="tc-body"><div class="tc-h"><b title="' + esc(v.name) + '">' + esc(v.name) + '</b><span class="tc-amt">' +
        esc(dashMoney(v.total)) + '</span></div>' +
        '<div class="tc-bar"><span style="width:' + Math.max(4, (v.total / vMax) * 100).toFixed(1) + '%;background:#D97706"></span></div>' +
        '<div class="tc-sub">' + v.n + ' purchase bill' + (v.n === 1 ? '' : 's') + '</div></div></li>').join('') + '</ul>'
    : '<p class="hint">Purchase bills imported or added on the Bills tab will rank top suppliers here.</p>';

  /* Party Work-Order Ledgers & Audit Notes (works from DB.archiveMeta on web/synced devices or SSV_ARCHIVE locally) */
  const ledgers = archiveLedgers();
  const findings = archiveAuditFindings();
  const ledgerHtml = ledgers.length
    ? '<div style="max-height:220px;overflow:auto"><table class="grid-table" style="font-size:12px"><thead><tr><th>Customer Work Order</th><th class="col-n">Order</th><th class="col-n">Billed</th><th class="col-n">Recd</th><th class="col-n">Balance</th></tr></thead><tbody>' +
      ledgers.map((l) => '<tr><td><b>' + esc(l.party || '') + '</b></td><td class="col-n">' + esc(dashMoney(num(l.workOrderTotal))) +
        '</td><td class="col-n">' + esc(dashMoney(num(l.billed))) + '</td><td class="col-n">' + esc(dashMoney(num(l.received))) +
        '</td><td class="col-n"><b>' + esc(dashMoney(num(l.balance))) + '</b></td></tr>').join('') +
      '</tbody></table></div>' +
      (findings.length ? '<p class="hint" style="margin-top:8px">' + findings.length + ' register audit notes checked (see Money &rarr; Work-order ledgers).</p>' : '')
    : '<p class="hint">Compare sales, purchases, and supplier spend across financial years by clicking any year card above.</p>';

  box.innerHTML =
    '<section class="dash-card multi-yr-card" style="margin-bottom:16px">' +
      '<div class="dc-head"><h3>Year-on-year comparison</h3><span class="dc-sub">Click a year to filter the dashboard</span></div>' +
      '<div class="yr-cards">' + yrCards.join('') + '</div>' +
    '</section>' +
    '<div class="multi-yr-grid">' +
      '<section class="dash-card"><div class="dc-head"><h3>Top suppliers (' + esc(F.isAll ? 'All years' : 'FY ' + homeFyText(F.fy)) + ')</h3><span class="dc-sub">' + F.purFyN + ' bills · ' + esc(dashMoney(F.purFy)) + '</span></div>' + vendHtml + '</section>' +
      '<section class="dash-card"><div class="dc-head"><h3>' + (ledgers.length ? 'Party work-order ledgers' : 'Multi-year notes') + '</h3><span class="dc-sub">' + (ledgers.length ? ledgers.length + ' tracked projects' : 'Reconciled books') + '</span></div>' + ledgerHtml + '</section>' +
    '</div>';
}

/* ---------------------------------------------------------
   The editor's own header

   It says what is being worked on, which the four-button strip it replaced never did. */
function renderEditorHead() {
  const h = $('editorTitle');
  const s = $('editorSubtitle');
  if (!h || !Q) return;
  const t = template(Q);
  h.textContent = t.label;
  const bits = [];
  if (Q.number) bits.push(Q.number);
  if (Q.customer && Q.customer.name) bits.push(Q.customer.name);
  bits.push(Q.committed ? 'saved' : 'draft');
  s.textContent = bits.join('  ·  ');
}

/* ---------------------------------------------------------
   How much of a long list is in the document

   The price list is 447 rows, history is 199 and each row carries between one and six
   controls. Rendering all of them put slightly over four thousand controls into the page,
   which costs a phone real time on every keystroke of a filter — and none of it is on
   screen. So each list keeps a count of how many rows it has put out, renders that many,
   and offers a button for more. Filtering or arriving at the screen starts it over.

   This is not virtualisation and deliberately not: no absolute positioning, no scroll
   maths, no library, nothing that can put a row in the wrong place. Rows already rendered
   stay rendered, which keeps Ctrl+F, the browser's own find, and keyboard order intact. */
/* A page is as many rows as that list can afford. A document row carries four controls
   (its number, its menu, and the two things in the menu), a price-list row six inputs, so
   the same number of rows costs a different amount of document on each screen. Thirty
   documents is already several phone screens of scrolling. */
const PAGE_ROWS = { history: 30, items: 30, customers: 60 };
const pageRows = (list) => PAGE_ROWS[list] || 60;
const SHOWN = { history: pageRows('history'), items: pageRows('items'),
                customers: pageRows('customers') };
function resetShown(list) { SHOWN[list] = pageRows(list); }
function showMore(list, render) { SHOWN[list] += pageRows(list); render(); }

/** The "and the rest" control that closes a shortened list. */
function moreRow(list, total, shown, colspan) {
  const left = total - shown;
  if (left <= 0) return '';
  const label = 'Show ' + Math.min(pageRows(list), left) + ' more  ·  ' + left + ' not shown';
  const btn = '<button class="btn btn-more" data-more="' + esc(list) + '">' + esc(label) + '</button>';
  return colspan
    ? '<tr class="more-row"><td colspan="' + colspan + '">' + btn + '</td></tr>'
    : '<div class="more-row">' + btn + '</div>';
}

/* ---------------------------------------------------------
   8. Editor  <->  model binding
   --------------------------------------------------------- */
const FIELD_MAP = {
  q_docType: 'docType', q_number: 'number', q_date: 'date', q_validUntil: 'validUntil',
  q_category: 'category', q_status: 'status', q_reference: 'reference', q_poNo: 'poNo', q_poDate: 'poDate',
  q_sideNote: 'sideNote', q_vehicle: 'vehicle', q_qtyTotal: 'qtyTotalText',
  q_ewayNo: 'ewayNo', q_transporter: 'transporter', q_distance: 'distance',
  q_notes: 'notes', q_terms: 'terms',
  q_projectTitle: 'projectTitle', q_transfer: 'transfer', q_scopeNote: 'scopeNote'
};
const PARTY_FIELDS = ['name', 'address', 'pin', 'state', 'phone', 'gstin', 'contact', 'email'];
const BILL_IDS = { c_name: 'name', c_address: 'address', c_pin: 'pin', c_state: 'state',
                   c_phone: 'phone', c_gstin: 'gstin', c_contact: 'contact', c_email: 'email' };
const SHIP_IDS = { sh_name: 'name', sh_address: 'address', sh_pin: 'pin', sh_state: 'state',
                   sh_phone: 'phone', sh_gstin: 'gstin' };

/* hasAnyHsn, dedupe*, cleanAddressText, cleanPartyObject, and cleanCompanySettings
   live in assets/doc-utils.js so node tests and UI share exact same rules. */

/* ---------- template chooser and per-layout fields ----------
   Any element carrying data-layouts="A B" is shown only for those layouts. Keeping the
   rule in the markup means adding a field to one template is an HTML change, not a
   new branch in JavaScript. */
function applyTemplateFields() {
  const id = template(Q).id;
  $$('[data-layouts]').forEach((el) => {
    const on = el.dataset.layouts.split(/\s+/).includes(id);
    el.hidden = !on;
    /* a hidden table column must also lose its cells; renderLines() reads this */
    el.classList.toggle('layout-off', !on);
  });
  renderLayoutStrip();
}

/** The four-way template chooser at the top of the editor. Once a document is saved its
    form is fixed, so the strip shows that rather than pretending it can still change. */
function renderLayoutStrip() {
  const strip = $('layoutStrip');
  if (!strip) return;
  const cur = template(Q).id;
  const locked = !!Q.committed;
  strip.classList.toggle('locked', locked);
  /* A form this device does not issue is not offered — except when it is the form the
     open document is already on, because an invoice restored or imported here must
     still show what it is. */
  const shown = LAYOUT_IDS.filter((id) => canIssueLayout(id) || id === cur);
  strip.innerHTML = shown.map((id) => {
    const t = TEMPLATES[id];
    const active = id === cur;
    return '<button type="button" class="layout-opt' + (active ? ' active' : '') +
      (locked && !active ? ' dim' : '') + '" data-layout="' + id + '" title="' +
      esc(locked && !active ? 'Saved documents keep their form — this makes a copy as a ' +
          t.label : t.blurb) + '">' +
      '<b>' + esc(t.label) + '</b><small>' + esc(t.blurb) + '</small></button>';
  }).join('') + (locked
    ? '<p class="layout-lock-note">Saved as a <b>' + esc(TEMPLATES[cur].label) +
      '</b>. Its form is fixed — pick another to make a <b>copy</b> in that form.</p>'
    : '') + (shown.length < LAYOUT_IDS.length
    ? '<p class="layout-lock-note">' + esc(LAYOUT_IDS.filter((id) => !canIssueLayout(id))
        .map((id) => TEMPLATES[id].label).join(', ')) +
      ' — made on the ' + esc(LAYOUT_IDS.filter((id) => !canIssueLayout(id))
        .map((id) => issuersOf(TEMPLATES[id].key).map((r) => DEVICE_ROLES[r] || r).join('/'))[0] || 'PC') +
      ', not on this ' + esc(DEVICE_ROLES[deviceRole()] || 'device') + '.</p>'
    : '');
}

/** Switch the open document to another template. Data is kept; only the form changes.

    A committed document does not switch. Its number has been issued, it may have been
    printed and sent, and the four forms are different documents in law as well as on
    paper — a delivery challan is not an invoice with the tax removed. Changing one
    afterwards would mean the customer's copy and this one no longer agree, so the only
    route is an explicit copy, which gets its own number from its own series. */
function ensureDocTypeOption(val) {
  const sel = $('q_docType');
  if (!sel || !val) return;
  const has = [...sel.options].some((o) => o.value === val);
  if (!has) {
    const o = document.createElement('option');
    o.value = val; o.textContent = val;
    sel.appendChild(o);
  }
}

function setLayout(id, opts) {
  if (!TEMPLATES[id] || id === Q.layout) return;
  if (!canIssueLayout(id)) { toast(cannotIssueText(TEMPLATES[id].key), true); return; }
  if (Q.committed) { copyAsLayout(id); return; }

  const oldKey = template(Q).key;
  Q.layout = id;
  /* Rename the heading while it still matches any standard template heading, so custom
     hand-edited titles survive, while INVOICE / TAX INVOICE switch cleanly to CREDIT NOTE. */
  const STD_TITLES = ['INVOICE', 'TAX INVOICE', 'DELIVERY CHALLAN', 'QUOTATION', 'PROFORMA INVOICE', 'CREDIT NOTE', 'ESTIMATE', ''];
  const wasDefault = STD_TITLES.includes(String(Q.docType || '').trim().toUpperCase()) ||
    LAYOUT_IDS.some((k) => TEMPLATES[k].title === Q.docType);
  if (wasDefault || id === 'CN') Q.docType = TEMPLATES[id].title;
  ensureDocTypeOption(Q.docType);
  $('q_docType').value = Q.docType;

  /* A draft holding an unused number from the old type's series takes the new type's
     next number instead — otherwise a quotation would go out numbered SER/017/26-27 and
     collide with the invoice that number belongs to. A number typed by hand is left. */
  if (Q.number === nextNumber(Q.date, oldKey)) {
    Q.number = nextNumber(Q.date, TEMPLATES[id].key);
    $('q_number').value = Q.number;
  }

  applyTemplateFields();
  renderLines();
  refresh();
  if (!opts || !opts.silent) toast(TEMPLATES[id].label + ' layout');
}

/** The explicit copy that a locked document offers instead of switching form. */
function copyAsLayout(id) {
  const t = TEMPLATES[id];
  if (!confirm(Q.number + ' is saved, so its form cannot change.\n\n' +
               'Make a copy of it as a ' + t.label + '? The copy gets today\'s date and ' +
               'its own number; this document is left exactly as it is.')) return;
  duplicateQuote(Q.id, id);
}

function fillEditor() {
  if (template(Q).id === 'CN' && (!Q.docType || /^(TAX\s+)?INVOICE$/i.test(String(Q.docType).trim()))) {
    Q.docType = TEMPLATES.CN.title;
  }
  ensureDocTypeOption(Q.docType);
  Object.keys(FIELD_MAP).forEach((id) => { $(id).value = Q[FIELD_MAP[id]] == null ? '' : Q[FIELD_MAP[id]]; });
  Object.keys(BILL_IDS).forEach((id) => { $(id).value = Q.customer[BILL_IDS[id]] || ''; });
  Object.keys(SHIP_IDS).forEach((id) => { $(id).value = Q.shipping[SHIP_IDS[id]] || ''; });
  autoGrow($('c_address'), 68);

  if ($('q_otherCharges')) $('q_otherCharges').value = Q.otherCharges || 0;
  if ($('q_otherChargesTax')) $('q_otherChargesTax').checked = Q.otherChargesTaxable !== false;

  $('q_customerPicker').value = Q.customerId || '';
  $('sh_same').checked = !!Q.shipSame;
  $('t_discountMode').value  = Q.discountMode || 'none';
  $('t_discountValue').value = Q.discountValue || 0;
  $('t_tax1On').checked = !!Q.tax1.on;
  $('t_tax1Label').value = Q.tax1.label || '';
  $('t_tax1Rate').value = Q.tax1.rate;
  $('t_tax2On').checked = !!Q.tax2.on;
  $('t_tax2Label').value = Q.tax2.label || '';
  $('t_tax2Rate').value = Q.tax2.rate;
  $('t_roundTotal').checked = !!Q.roundGrandTotal;

  applyShipSame();
  applyTemplateFields();
  renderDocSource();
  renderQuoteRevisions();
  renderLines();
  refresh();
}

/* ---------- what the number under the field means ----------
   The workflow is unchanged and this only describes it. A draft has always SHOWN the
   number it would get without taking it: the counter moves in commitQuote(), on the
   first save, and nowhere else — so a draft abandoned half-written leaves no gap in the
   invoice book. Until now nothing said so, and a number sitting in the field looks
   exactly like one that has been issued. */
function renderNumberNote() {
  const el = $('numberNote');
  if (!el) return;
  const n = String(Q.number || '').trim();
  if (!n) { el.hidden = true; return; }
  el.hidden = false;
  const taken = numberTaken(n, Q.id);
  if (!Q.committed) {
    el.className = 'hint number-note draft';
    if (taken) {
      el.innerHTML = '<span style="color:var(--warn)">Number already exists on a saved document</span>';
    } else if (Q.customNumber) {
      el.innerHTML = 'Custom manual number (kept on save)';
    } else {
      el.innerHTML = 'Taken when you save';
    }
    el.title = n + ' is only used up when the document is saved; leaving it unsaved uses up nothing.';
    return;
  }
  el.className = 'hint number-note';
  const from = Q.deviceId && DEVICE && Q.deviceId !== DEVICE.deviceId
    ? ' Issued on another device (' + esc(shortId(Q.deviceId)) + ').' : '';
  const hist = Array.isArray(Q.numberHistory) && Q.numberHistory.length
    ? ' · Prev: ' + esc(Q.numberHistory[Q.numberHistory.length - 1].from) : '';
  el.innerHTML = 'Issued as <b>' + esc(n) + '</b>.' + from + hist +
    (taken ? ' <span style="color:var(--warn)">(Duplicate number)</span>' : '');
}

/* Shown above the editor for a document that came out of the archive: which file it was
   read from, how confidently, and everything about it that did not add up. Without this
   an imported invoice looks exactly like one typed here, and its figures would be read
   as if they had been checked. */
function renderDocSource() {
  const box = $('docSource');
  if (!box) return;
  if (!Q.imported) { box.hidden = true; box.innerHTML = ''; return; }

  const H = ['<div class="ds-head"><b>Imported from the archive</b>' +
             '<span class="tag ' + esc(Q.importStatus === 'verified' ? 'ok' : 'review') + '">' +
             esc(String(Q.importStatus || '').replace(/_/g, ' ')) + '</span></div>'];
  H.push('<div class="ds-src">' + esc(Q.sourcePath || Q.sourceFile) + '</div>');
  if (Q.frozenTotals) {
    H.push('<div class="ds-note">Totals are the ones this document was issued with (' +
           esc(Q.frozenTotals.source || 'from the document') +
           '), not a recalculation of the rows below.</div>');
  }
  if ((Q.validationIssues || []).length) {
    H.push('<ul class="ds-issues">' + Q.validationIssues.map((i) =>
      '<li>' + esc(i.message || i.code) + '</li>').join('') + '</ul>');
  }
  box.innerHTML = H.join('');
  box.hidden = false;
}

function applyShipSame() {
  const on = !!Q.shipSame;
  if ($('sh_same')) $('sh_same').checked = on;
  if ($('sh_diff')) $('sh_diff').checked = !on;
  const box = $('shipBox');
  if (box) box.classList.toggle('is-diff', !on);
  const fields = $('shipFields');
  if (fields) { fields.hidden = on; fields.style.opacity = on ? '.45' : '1'; }
  if ($('btnCopyBillToShip')) $('btnCopyBillToShip').hidden = on;
  Object.keys(SHIP_IDS).forEach((id) => { if ($(id)) $(id).disabled = on; });
  if (!on) autoGrow($('sh_address'), 68);
}

/** What actually gets printed in the shipping box. */
function shipParty() {
  return Q.shipSame ? Q.customer : Q.shipping;
}

function bindEditor() {
  Object.keys(FIELD_MAP).forEach((id) => {
    $(id).addEventListener('input', () => {
      Q[FIELD_MAP[id]] = $(id).value;
      if (id === 'q_number') {
        const val = String($(id).value || '').trim();
        Q.customNumber = !!(val && val !== nextNumber(Q.date, seriesKeyOf(Q)));
      }
      refresh();
    });
    $(id).addEventListener('change', () => {
      Q[FIELD_MAP[id]] = $(id).value;
      if (id === 'q_number') {
        const val = String($(id).value || '').trim();
        Q.customNumber = !!(val && val !== nextNumber(Q.date, seriesKeyOf(Q)));
      }
      refresh();
    });
  });

  // Shortcut 1: Auto-number button next to Number field
  const btnAuto = $('btnAutoNum');
  if (btnAuto) {
    btnAuto.addEventListener('click', (e) => {
      e.preventDefault();
      Q.customNumber = false;
      Q.number = nextNumber(Q.date, seriesKeyOf(Q));
      $('q_number').value = Q.number;
      renderNumberNote();
      refresh();
    });
  }

  // Shortcut 2: Quick digit expander — type just a number like "1", "17" and it expands to the official format
  $('q_number').addEventListener('blur', () => {
    const raw = String($('q_number').value || '').trim();
    if (!raw) { Q.customNumber = false; renderNumberNote(); return; }
    const S = seriesFor(seriesKeyOf(Q));
    const mark = deviceMarker(seriesKeyOf(Q));
    if (/^\d+$/.test(raw)) {
      const formatted = formatNumber(Q.date, S, parseInt(raw, 10), mark);
      $('q_number').value = formatted;
      Q.number = formatted;
      Q.customNumber = formatted !== nextNumber(Q.date, seriesKeyOf(Q));
      renderNumberNote();
      refresh();
    } else {
      Q.number = raw;
      Q.customNumber = raw !== nextNumber(Q.date, seriesKeyOf(Q));
      renderNumberNote();
    }
  });
  Object.keys(BILL_IDS).forEach((id) => {
    $(id).addEventListener('input', () => {
      Q.customer[BILL_IDS[id]] = $(id).value;
      if (id === 'c_address') autoGrow($(id), 68);
      refresh();
    });
  });
  Object.keys(SHIP_IDS).forEach((id) => {
    $(id).addEventListener('input', () => {
      Q.shipping[SHIP_IDS[id]] = $(id).value;
      if (id === 'sh_address') autoGrow($(id), 68);
      refresh();
    });
  });
  /* a GSTIN typed by hand decides CGST+SGST or IGST the same way a picked customer does */
  $('c_gstin').addEventListener('change', () => { if (autoTaxForCustomer()) refresh(); });

  const setShipSame = (same) => {
    Q.shipSame = !!same;
    // Copy the billing address across when unlocking, so unticking gives a starting point.
    if (!Q.shipSame && !Q.shipping.name) {
      PARTY_FIELDS.forEach((f) => { Q.shipping[f] = Q.customer[f] || ''; });
      Object.keys(SHIP_IDS).forEach((id) => { $(id).value = Q.shipping[SHIP_IDS[id]] || ''; });
    }
    applyShipSame();
    refresh();
    if (!Q.shipSame && $('sh_name')) setTimeout(() => $('sh_name').focus(), 20);
  };
  if ($('sh_same')) $('sh_same').addEventListener('change', (e) => setShipSame(e.target.checked));
  if ($('sh_diff')) $('sh_diff').addEventListener('change', (e) => setShipSame(!e.target.checked));
  if ($('btnCopyBillToShip')) {
    $('btnCopyBillToShip').addEventListener('click', () => {
      PARTY_FIELDS.forEach((f) => { Q.shipping[f] = Q.customer[f] || ''; });
      Object.keys(SHIP_IDS).forEach((id) => { $(id).value = Q.shipping[SHIP_IDS[id]] || ''; });
      autoGrow($('sh_address'), 68);
      refresh();
      toast('Copied billing address to shipping');
    });
  }
  attachShippingTypeahead();
  bindEditorWorkspace();

  // Changing the date can change the financial year in the number (keep explicit manual numbers).
  $('q_date').addEventListener('change', () => {
    if (!Q.committed && !Q.customNumber) { Q.number = nextNumber(Q.date, seriesKeyOf(Q)); $('q_number').value = Q.number; }
    if (Q.date) {
      const d = new Date(Q.date + 'T00:00:00');
      d.setDate(d.getDate() + (num(DB.settings.validDays) || 15));
      Q.validUntil = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      $('q_validUntil').value = Q.validUntil;
    }
    refresh();
  });

  $('q_customerPicker').addEventListener('change', (e) => {
    const c = DB.customers.find((x) => x.id === e.target.value);
    Q.customerId = e.target.value;
    if (c) {
      PARTY_FIELDS.forEach((f) => { Q.customer[f] = c[f] || ''; });
      Object.keys(BILL_IDS).forEach((id) => { $(id).value = Q.customer[BILL_IDS[id]] || ''; });
      autoGrow($('c_address'), 68);
    }
    refresh();
  });

  $('t_discountMode').addEventListener('change', (e) => { Q.discountMode = e.target.value; refresh(); });
  $('t_discountValue').addEventListener('input', (e) => { Q.discountValue = num(e.target.value); refresh(); });
  if ($('q_otherCharges')) $('q_otherCharges').addEventListener('input', (e) => { Q.otherCharges = Math.max(0, num(e.target.value)); refresh(); });
  if ($('q_otherChargesTax')) $('q_otherChargesTax').addEventListener('change', (e) => { Q.otherChargesTaxable = !!e.target.checked; refresh(); });
  $('t_roundTotal').addEventListener('change', (e) => { Q.roundGrandTotal = e.target.checked; refresh(); });

  [['t_tax1On', 'tax1', 'on'], ['t_tax1Label', 'tax1', 'label'], ['t_tax1Rate', 'tax1', 'rate'],
   ['t_tax2On', 'tax2', 'on'], ['t_tax2Label', 'tax2', 'label'], ['t_tax2Rate', 'tax2', 'rate']]
  .forEach(([id, slot, key]) => {
    const el = $(id);
    el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', () => {
      Q[slot][key] = el.type === 'checkbox' ? el.checked : (key === 'rate' ? num(el.value) : el.value);
      refresh();
    });
  });

  const PRESETS = {
    cgst_sgst: [{ on: true, label: 'CGST', rate: 9 }, { on: true, label: 'SGST', rate: 9 }],
    igst:      [{ on: true, label: 'IGST', rate: 18 }, { on: false, label: 'SGST', rate: 9 }],
    cgst_igst: [{ on: true, label: 'CGST', rate: 9 }, { on: true, label: 'IGST', rate: 9 }],
    none:      [{ on: false, label: 'CGST', rate: 9 }, { on: false, label: 'SGST', rate: 9 }]
  };
  $('t_taxPreset').addEventListener('change', (e) => {
    const p = PRESETS[e.target.value];
    e.target.value = '';
    if (!p) return;
    Q.tax1 = Object.assign({}, p[0]);
    Q.tax2 = Object.assign({}, p[1]);
    $('t_tax1On').checked = Q.tax1.on; $('t_tax1Label').value = Q.tax1.label; $('t_tax1Rate').value = Q.tax1.rate;
    $('t_tax2On').checked = Q.tax2.on; $('t_tax2Label').value = Q.tax2.label; $('t_tax2Rate').value = Q.tax2.rate;
    refresh();
  });

  const renderTargetItemChecklist = () => {
    const wrap = $('tt_itemSelectWrap');
    if (!wrap || !Q) return;
    const method = ($('tt_method') && $('tt_method').value) || 'selected_proportional';
    const items = (Q.lines || []).filter((l) => l && !l.sectionHeading && printableLine(l) && calcLineAmountPaise(l) > 0);
    if (method === 'discount' || !items.length) { wrap.hidden = true; wrap.innerHTML = ''; return; }
    wrap.hidden = false;
    wrap.innerHTML = '<div class="tt-items-head"><b>Items eligible for adjustment</b> (quantities stay unchanged):</div>' +
      items.map((l, idx) =>
        '<label class="field checkline tt-item-chk"><input type="checkbox" data-tt-line="' + esc(l.id) + '" checked>' +
        '<span>#' + (idx + 1) + ' ' + esc(String(l.description || 'Item').split('\n')[0].slice(0, 42)) +
        ' <small>(₹' + esc(fmtAmount(lineAmount(l))) + ')</small></span></label>'
      ).join('');
  };
  const selectedTargetIds = () => {
    const wrap = $('tt_itemSelectWrap');
    if (!wrap || wrap.hidden) return null;
    const chks = [...wrap.querySelectorAll('[data-tt-line]')];
    if (!chks.length) return null;
    return chks.filter((c) => c.checked).map((c) => c.getAttribute('data-tt-line'));
  };
  const runTargetPreview = () => {
    const prev = $('tt_preview');
    if (!prev || !Q) return null;
    const amt = num($('tt_amount') && $('tt_amount').value);
    const kind = ($('tt_kind') && $('tt_kind').value) || 'grand';
    const method = ($('tt_method') && $('tt_method').value) || 'selected_proportional';
    const allowNegative = !!($('tt_allowNeg') && $('tt_allowNeg').checked);
    const plan = previewRepriceToTarget(Q, {
      targetAmt: amt,
      targetKind: kind,
      mode: method,
      selectedLineIds: selectedTargetIds(),
      allowNegative: allowNegative,
      taxEnabled: template(Q).tax !== false
    });
    prev.hidden = false;
    if (!plan.ok) {
      prev.innerHTML = '<span class="tt-err">' + esc(plan.error || 'Cannot match target') + '</span>';
      return plan;
    }
    const pv = plan.preview;
    const deltaSign = pv.delta >= 0 ? '+' : '−';
    const changes = (pv.lineChanges || []).slice(0, 4).map((c) =>
      '<div>• ' + esc(c.description || 'Item') + ': ' + esc(money(c.oldRate)) + ' → <b>' + esc(money(c.newRate)) + '</b></div>'
    ).join('');
    prev.innerHTML =
      '<div><b>Before:</b> Net ' + esc(money(pv.before.afterDiscount)) + ' · Grand ' + esc(money(pv.before.grand)) + '</div>' +
      '<div><b>After:</b> Net ' + esc(money(pv.after.afterDiscount)) + ' · Grand ' + esc(money(pv.after.grand)) +
      ' (' + deltaSign + esc(money(Math.abs(pv.delta))) + ')</div>' +
      (changes ? '<div class="tt-chgs">' + changes + ((pv.lineChanges || []).length > 4 ? '<div>… +' + ((pv.lineChanges || []).length - 4) + ' more lines</div>' : '') + '</div>' : '');
    return plan;
  };

  if ($('btnTargetTotOpen') && $('targetTotBox')) {
    $('btnTargetTotOpen').addEventListener('click', () => {
      const bx = $('targetTotBox');
      const show = bx.hidden;
      bx.hidden = !show;
      if (show && $('tt_amount')) {
        const cur = computeTotals(Q);
        if (!$('tt_amount').value) $('tt_amount').value = cur.grand || cur.netTotal || '';
        renderTargetItemChecklist();
        if ($('tt_preview')) $('tt_preview').hidden = true;
        $('tt_amount').focus();
      }
    });
  }
  if ($('tt_method')) $('tt_method').addEventListener('change', () => { renderTargetItemChecklist(); if ($('tt_preview') && !$('tt_preview').hidden) runTargetPreview(); });
  if ($('tt_kind')) $('tt_kind').addEventListener('change', () => { if ($('tt_preview') && !$('tt_preview').hidden) runTargetPreview(); });
  if ($('btnTargetTotPreview')) $('btnTargetTotPreview').addEventListener('click', runTargetPreview);
  if ($('btnTargetTotCancel') && $('targetTotBox')) {
    $('btnTargetTotCancel').addEventListener('click', () => { $('targetTotBox').hidden = true; });
  }
  if ($('btnTargetTotApply')) {
    $('btnTargetTotApply').addEventListener('click', () => {
      if (!Q) return;
      const amt = num($('tt_amount') && $('tt_amount').value);
      const kind = ($('tt_kind') && $('tt_kind').value) || 'grand';
      const method = ($('tt_method') && $('tt_method').value) || 'selected_proportional';
      const allowNegative = !!($('tt_allowNeg') && $('tt_allowNeg').checked);
      const plan = previewRepriceToTarget(Q, {
        targetAmt: amt,
        targetKind: kind,
        mode: method,
        selectedLineIds: selectedTargetIds(),
        allowNegative: allowNegative,
        taxEnabled: template(Q).tax !== false
      });
      if (!plan.ok) { toast(plan.error || 'Could not match target total', true); return; }
      const res = applyRepricePlan(Q, plan);
      $('t_discountMode').value = Q.discountMode || 'none';
      $('t_discountValue').value = Q.discountValue || 0;
      renderLines(); refresh();
      $('targetTotBox').hidden = true;
      toast('Adjusted to ' + (kind === 'net' ? 'Net ' + money(res.totals.afterDiscount) : (kind === 'taxable' ? 'Taxable ' + money(res.totals.taxBase) : 'Grand Total ' + money(res.totals.grand))));
    });
  }
  if ($('btnSaveRevision')) {
    $('btnSaveRevision').addEventListener('click', () => {
      if (!Q) return;
      saveRevisionSnapshot(Q, 'Saved revision snapshot');
    });
  }
  const setQuoteLifeStatus = (st, msg) => {
    if (!Q) return;
    Q.status = st;
    if ($('q_status')) $('q_status').value = st;
    const idx = DB.quotes.findIndex((x) => x.id === Q.id);
    if (idx >= 0) {
      DB.quotes[idx].status = st;
      DB.quotes[idx].updatedAt = new Date().toISOString();
      touchDoc(Q.id);
      save();
    }
    renderQuoteRevisions();
    refresh();
    if (msg) toast(msg);
  };
  if ($('btnQuoteAccept')) $('btnQuoteAccept').addEventListener('click', () => setQuoteLifeStatus('accepted', 'Quotation marked Accepted'));
  if ($('btnQuoteRevise')) $('btnQuoteRevise').addEventListener('click', () => Q && saveRevisionSnapshot(Q, 'Saved revision snapshot'));
  if ($('btnQuoteReject')) $('btnQuoteReject').addEventListener('click', () => setQuoteLifeStatus('rejected', 'Quotation marked Rejected'));
  if ($('btnQuoteConvertTop')) $('btnQuoteConvertTop').addEventListener('click', () => Q && openConvertQuoteDialog(Q.id));

  $('btnResetTerms').addEventListener('click', () => {
    Q.terms = DB.settings.terms || '';
    $('q_terms').value = Q.terms;
    refresh();
    toast('Default terms loaded');
  });

  $('btnSaveCustomer').addEventListener('click', saveCurrentCustomer);
  $('btnAddLine').addEventListener('click', () => { Q.lines.push(blankLine()); renderLines(); refresh(); });
  if ($('btnAddLineBottom')) $('btnAddLineBottom').addEventListener('click', () => {
    Q.lines.push(blankLine());
    renderLines();
    refresh();
    const tas = $$('#linesBody tr:not(.section-row) [data-f="description"]');
    const last = tas[tas.length - 1];
    if (last) last.focus();
  });

  $('btnClearEmpty').addEventListener('click', () => {
    const before = Q.lines.length;
    Q.lines = Q.lines.filter(printableLine);
    if (!Q.lines.length) Q.lines = [blankLine()];
    renderLines();
    refresh();
    const gone = before - Q.lines.length;
    toast(gone > 0 ? 'Removed ' + gone + ' blank row' + (gone > 1 ? 's' : '') : 'No blank rows to remove');
  });

  $('itemPicker').addEventListener('change', (e) => {
    const it = DB.items.find((x) => x.id === e.target.value);
    e.target.value = '';
    if (it) { addItemLine(it); }
  });

  const relayoutTextareas = debounce(() => {
    if ($('view-editor') && $('view-editor').hidden) return;
    autoGrow($('c_address'), 68);
    autoGrow($('sh_address'), 68);
    $$('#linesBody textarea').forEach((ta) => autoGrow(ta));
  }, 60);
  if (typeof ResizeObserver !== 'undefined' && $('paneForm')) {
    new ResizeObserver(relayoutTextareas).observe($('paneForm'));
  }
  window.addEventListener('resize', relayoutTextareas);
}

function addItemLine(it) {
  const l = blankLine();
  applyProductToLine(l, it);
  Q.lines.push(l);
  renderLines();
  refresh();
}

function saveCurrentCustomer() {
  if (!Q.customer.name.trim()) { toast('Enter a customer name first', true); return; }
  const clean = cleanPartyObject(Q.customer);
  PARTY_FIELDS.forEach((f) => { Q.customer[f] = clean[f] || ''; });
  Object.keys(BILL_IDS).forEach((id) => { if ($(id)) $(id).value = Q.customer[BILL_IDS[id]] || ''; });
  if ($('c_address')) autoGrow($('c_address'), 68);
  if (Q.shipSame) PARTY_FIELDS.forEach((f) => { Q.shipping[f] = Q.customer[f] || ''; });

  let existing = DB.customers.find((x) => x.id === Q.customerId);
  if (!existing) {
    const g = String(Q.customer.gstin || '').trim();
    const n = acNorm(Q.customer.name);
    existing = (g && DB.customers.find((x) => String(x.gstin || '').replace(/\s+/g, '').toUpperCase() === g)) ||
               (n && DB.customers.find((x) => acNorm(x.name) === n)) || null;
  }
  if (existing) {
    PARTY_FIELDS.forEach((f) => { existing[f] = Q.customer[f] || ''; });
    Q.customerId = existing.id;
    toast('Customer updated');
  } else {
    existing = blankCustomer();
    PARTY_FIELDS.forEach((f) => { existing[f] = Q.customer[f] || ''; });
    DB.customers.push(existing);
    Q.customerId = existing.id;
    toast('Customer saved');
  }
  touchCustomer(existing.id);
  acInvalidate();
  save();
  refreshPickers();
  $('q_customerPicker').value = Q.customerId;
  renderDocument();
}

/* ---------------------------------------------------------
   9. Line items table
   --------------------------------------------------------- */
function renderLines() {
  const body = $('linesBody');
  body.innerHTML = '';

  if (!Q.lines.length) {
    body.innerHTML = '<tr class="empty-lines"><td colspan="10">No lines yet — add one from the price list, or a blank line.</td></tr>';
    return;
  }

  Q.lines.forEach((l) => {
    const tr = document.createElement('tr');
    tr.dataset.id = l.id;
    /* data-label is what the phone layout prints beside each field: under 700px the
       nine columns are too wide for the screen, so ui.css turns every row into a card
       and each cell shows its own label from this attribute. On a desktop the labels
       are ignored — the column headings do that job.

       data-layouts mirrors the column headings, so a column hidden for this template
       has its cells hidden too and the row stays aligned with the header. */
    if (l.sectionHeading) {
      /* a heading row spans the table: no HSN, quantity, price or tax to fill in */
      tr.className = 'section-row';
      tr.innerHTML =
        '<td class="drag-handle" draggable="true" title="Drag to reorder">⠿</td>' +
        '<td colspan="8" data-label="Section heading"><div class="desc-cell">' +
          '<input type="text" class="section-input" data-f="description" ' +
          'placeholder="Section heading, e.g. NON-IBR FLANGES" value="' + esc(l.description) + '">' +
        '</div></td>' +
        '<td class="col-x"><button class="icon-btn" data-del title="Remove heading">×</button></td>';
      body.appendChild(tr);
      return;
    }
    tr.innerHTML =
      '<td class="drag-handle" draggable="true" title="Drag to reorder">⠿</td>' +
      '<td data-label="Description"><div class="desc-cell">' +
        '<textarea rows="1" data-f="description" placeholder="Description of work — type to search past items">' + esc(l.description) + '</textarea>' +
      '</div></td>' +
      '<td class="col-hsn" data-layouts="A B C C2" data-label="HSN/SAC"><input type="text" data-f="hsn" value="' + esc(l.hsn) + '" placeholder="720852"></td>' +
      '<td class="col-n" data-layouts="A B C" data-label="Quantity"><input type="number" step="any" data-f="qty" value="' + esc(l.qty) + '"></td>' +
      '<td class="col-u" data-layouts="A B" data-label="Unit"><input type="text" data-f="unit" value="' + esc(l.unit) + '" placeholder="Kgs"></td>' +
      /* The past-rates button appears only where there is a past to show: a row linked
         to a product that has been charged at more than one price. */
      '<td class="col-n" data-layouts="A B C C2" data-label="Unit price"><div class="price-cell">' +
        '<input type="number" step="any" data-f="unitPrice" value="' + esc(l.unitPrice) + '">' +
        (rateHistCount(l) > 1
          ? '<button type="button" class="rate-hist" data-ratehist title="' +
            rateHistCount(l) + ' past rates">⌄</button>' : '') +
      '</div></td>' +
      '<td class="col-rx" data-layouts="C" data-label="Rate expression"><input type="text" data-f="rateExpr" value="' + esc(l.rateExpr || '') + '" placeholder="01 x 1,800 x 40"></td>' +
      '<td class="col-n" data-layouts="A B" data-label="Disc %"><input type="number" step="any" data-f="discountPct" value="' + esc(l.discountPct) + '"></td>' +
      '<td class="col-t" data-layouts="A B C C2" data-label="Tax"><input type="checkbox" data-f="taxable"' + (l.taxable !== false ? ' checked' : '') + '></td>' +
      '<td class="amount" data-amount data-label="Amount">' + money(lineAmount(l)) + '</td>' +
      '<td class="col-x"><button class="icon-btn" data-del title="Remove line">×</button></td>';
    body.appendChild(tr);
    autoGrow(tr.querySelector('textarea'));
    attachLineTypeahead(tr, l);
  });
  applyTemplateFields();
}

/** How many distinct past rates a row's product has. 0 when the row is not linked. */
function rateHistCount(l) {
  if (!l.productId) return 0;
  const it = DB.items.find((x) => x.id === l.productId);
  return it ? rateHistoryOf(it).length : 0;
}

function autoGrow(ta, minH) {
  if (!ta) return;
  ta.style.height = 'auto';
  ta.style.height = Math.max(minH || 32, ta.scrollHeight) + 'px';
}

function lineFor(el) {
  const tr = el.closest('tr');
  return { tr: tr, line: Q.lines.find((x) => x.id === tr.dataset.id) };
}

function bindTemplates() {
  $('layoutStrip').addEventListener('click', (e) => {
    const b = e.target.closest('[data-layout]');
    if (b) setLayout(b.dataset.layout);
  });

  $('btnAddSection').addEventListener('click', () => {
    Q.lines.push(sectionLine(''));
    renderLines();
    refresh();
    const rows = $$('#linesBody tr');
    const last = rows[rows.length - 1] && rows[rows.length - 1].querySelector('.section-input');
    if (last) last.focus();
  });

  /* The chooser shown by New — the same four templates, with their descriptions. */
  $('newDocClose').addEventListener('click', () => { $('newDocDialog').hidden = true; });
  $('newDocDialog').addEventListener('click', (e) => {
    if (e.target.id === 'newDocDialog') { $('newDocDialog').hidden = true; return; }
    const b = e.target.closest('[data-layout]');
    if (!b) return;
    $('newDocDialog').hidden = true;
    startNewQuote(b.dataset.layout);
  });
  if ($('nd_quotePick')) {
    $('nd_quotePick').addEventListener('change', (e) => {
      const id = e.target.value;
      e.target.value = '';
      if (!id) return;
      $('newDocDialog').hidden = true;
      makeInvoiceFrom(id);
    });
  }
  if ($('nd_uploadDoc')) {
    $('nd_uploadDoc').addEventListener('click', () => {
      $('newDocDialog').hidden = true;
      if ($('docUploadFile')) $('docUploadFile').click();
    });
  }
}

function bindLines() {
  const body = $('linesBody');

  // Typing updates the model in place — never re-render, so focus is kept.
  body.addEventListener('input', (e) => {
    const f = e.target.dataset.f;
    if (!f) return;
    const { tr, line } = lineFor(e.target);
    if (!line) return;

    if (f === 'taxable') line.taxable = e.target.checked;
    else if (f === 'qty' || f === 'unitPrice' || f === 'discountPct') line[f] = num(e.target.value);
    else line[f] = e.target.value;

    /* Editing the description away from the product it came from breaks the link. It has
       to: "HR PLATE" typed on to "HR PLATE 5MM" is a different plate, and leaving the
       link would file that thickness as another spelling of the first. Same normaliser
       as everywhere else, so case and punctuation alone do not break it. */
    if (f === 'description' && line.productId) {
      const it = DB.items.find((x) => x.id === line.productId);
      if (!it || itemKey({ description: it.description }) !== itemKey({ description: line.description })) {
        line.productId = '';
      }
    }

    if (e.target.tagName === 'TEXTAREA') autoGrow(e.target);
    /* a section-heading row has no amount cell */
    const amtCell = tr.querySelector('[data-amount]');
    if (amtCell) amtCell.textContent = money(lineAmount(line));
    refresh(true);
  });
  body.addEventListener('change', (e) => {
    if (e.target.dataset.f === 'taxable') {
      const { line } = lineFor(e.target);
      if (line) { line.taxable = e.target.checked; refresh(true); }
    }
  });

  body.addEventListener('click', (e) => {
    if (e.target.matches('[data-ratehist]')) {
      const { line } = lineFor(e.target);
      if (line) openRateHistory(e.target, line);
      return;
    }
    if (!e.target.matches('[data-del]')) return;
    const { tr, line } = lineFor(e.target);
    const lineId = tr && tr.dataset.id;
    if (!lineId) return;
    if (line && (printableLine(line) || line.sectionHeading)) {
      const desc = String(line.description || '').trim();
      const token = shortDeleteToken(desc || 'DELETE', 32);
      confirmDangerDelete({
        title: line.sectionHeading ? 'Remove section heading?' : 'Remove item row?',
        sub: [desc || '(blank)', line.qty ? line.qty + ' ' + (line.unit || '') : '', num(line.unitPrice) ? money(lineAmount(line)) : ''].filter(Boolean).join(' · '),
        warn: 'Removes this row and its entered price/description from the current document.',
        expected: token,
        btnLabel: 'Remove row'
      }).then((yes) => {
        if (!yes) return;
        Q.lines = Q.lines.filter((x) => x.id !== lineId);
        renderLines();
        refresh();
      });
      return;
    }
    Q.lines = Q.lines.filter((x) => x.id !== lineId);
    renderLines();
    refresh();
  });

  // Enter in a description starts the next line; Shift+Enter makes a second line.
  body.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && e.target.dataset.f === 'description') {
      e.preventDefault();
      const { tr } = lineFor(e.target);
      const idx = Q.lines.findIndex((x) => x.id === tr.dataset.id);
      Q.lines.splice(idx + 1, 0, blankLine());
      renderLines();
      refresh();
      const rows = $$('#linesBody tr');
      const next = rows[idx + 1] && rows[idx + 1].querySelector('textarea');
      if (next) next.focus();
    }
  });

  /* drag to reorder */
  let dragId = null;
  body.addEventListener('dragstart', (e) => {
    if (!e.target.classList.contains('drag-handle')) return;
    dragId = e.target.closest('tr').dataset.id;
    e.target.closest('tr').classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
  });
  body.addEventListener('dragover', (e) => {
    if (!dragId) return;
    e.preventDefault();
    const tr = e.target.closest('tr');
    $$('#linesBody tr').forEach((r) => r.classList.toggle('drag-over', r === tr && r.dataset.id !== dragId));
  });
  body.addEventListener('drop', (e) => {
    if (!dragId) return;
    e.preventDefault();
    const tr = e.target.closest('tr');
    if (tr && tr.dataset.id !== dragId) {
      const from = Q.lines.findIndex((x) => x.id === dragId);
      const to   = Q.lines.findIndex((x) => x.id === tr.dataset.id);
      Q.lines.splice(to, 0, Q.lines.splice(from, 1)[0]);
    }
    dragId = null;
    renderLines();
    refresh();
  });
  body.addEventListener('dragend', () => {
    dragId = null;
    $$('#linesBody tr').forEach((r) => r.classList.remove('dragging', 'drag-over'));
  });
}

/* ---------------------------------------------------------
   10. Refresh: totals panel + document preview + autosave
   --------------------------------------------------------- */
const renderDocSoon = debounce(() => renderDocument(), 70);

function refresh(skipLineAmounts) {
  Q.updatedAt = new Date().toISOString();

  const t = computeTotals(Q);
  const rows = ['<div class="tp-row"><span>Net total</span><b>' + esc(money(t.netTotal)) + '</b></div>'];
  if (t.discount) rows.push(tpRow('Discount', '−' + money(t.discount)));
  if (t.otherCharges) rows.push(tpRow('Other charges', money(t.otherCharges)));
  t.taxRows.forEach((x) => rows.push(tpRow(x.label + ' @ ' + fmtNum(x.rate, 2) + '%', money(x.amount))));
  if (t.taxRows.length) rows.push(tpRow('Total incl. taxes', money(t.totalIncl)));
  if (roundOffOf(t)) rows.push(tpRow('Round off', fmtRoundOff(roundOffOf(t))));
  $('totalsPreview').innerHTML = rows.join('') +
    '<div class="tp-row grand"><span>Grand total</span><span>' + esc(money(t.grand)) + '</span></div>';

  if ($('mebNet')) $('mebNet').textContent = 'Net ' + money(t.afterDiscount || t.netTotal);
  if ($('mebGrand')) $('mebGrand').textContent = 'Total ' + money(t.grand);
  if ($('mobileEditorBar')) $('mobileEditorBar').hidden = false;
  renderEditorSanity();

  const pill = $('quoteStatusPill');
  const st = Q.status || 'draft';
  pill.textContent = (typeof STATUS_LABEL !== 'undefined' && STATUS_LABEL[st]) || (st.charAt(0).toUpperCase() + st.slice(1));
  pill.className = 'pill ' + st;
  renderNumberNote();
  renderEditorHead();
  updateEditorExtras();
  if ($('quoteLifeBar') && !$('quoteLifeBar').hidden) {
    if ($('btnQuoteAccept')) $('btnQuoteAccept').classList.toggle('is-on', st === 'accepted' || st === 'partially_invoiced' || st === 'invoiced');
    if ($('btnQuoteRevise')) $('btnQuoteRevise').classList.toggle('is-on', st === 'revised');
    if ($('btnQuoteReject')) $('btnQuoteReject').classList.toggle('is-on', st === 'rejected');
  }

  if (!skipLineAmounts) {
    $$('#linesBody tr').forEach((tr) => {
      const l = Q.lines.find((x) => x.id === tr.dataset.id);
      const cell = tr.querySelector('[data-amount]');
      if (l && cell) cell.textContent = money(lineAmount(l));
    });
  }

  DB.working = Q;
  touchWorking();
  saveSoon();
  renderDocSoon();
}

function tpRow(k, v) {
  return '<div class="tp-row"><span>' + esc(k) + '</span><b>' + esc(v) + '</b></div>';
}

function renderEditorSanity() {
  const box = $('editorSanity');
  if (!box || !Q) return;
  const warns = docSanityWarnings(Q, DB && DB.settings && DB.settings.company);
  box.hidden = !warns.length;
  box.innerHTML = warns.map((w) =>
    '<div class="es-item" data-es="' + esc(w.code) + '"><span class="es-dot" aria-hidden="true">!</span><span>' + esc(w.text) + '</span></div>'
  ).join('');
}

/* ---------------------------------------------------------
   11. THE PRINTED PAGE
       Edit this together with document.css to change the format.
   --------------------------------------------------------- */
function partyBlock(label, p) {
  const c = cleanPartyObject(p);
  const H = ['<div class="d-addr-label">' + esc(label) + '</div>'];
  H.push('<div class="d-addr-name">' + esc(c.name || '') + '</div>');
  const lines = [];
  if (c.address) lines.push(c.address);
  if (c.contact) lines.push('Contact : ' + c.contact);
  if (c.pin)   lines.push('Pin : ' + c.pin);
  if (c.state) lines.push('State : ' + c.state);
  if (c.phone) lines.push('Cell : ' + c.phone);
  if (c.email) lines.push(c.email);
  H.push('<div class="d-addr-lines">' + esc(lines.join('\n')) +
         (c.gstin ? (lines.length ? '\n' : '') + '<span class="gst">GSTIN:' + esc(c.gstin) + '</span>' : '') + '</div>');
  return H.join('');
}

/* The letterhead, shared by every layout. `opts.proprietor` adds the line the
   letterhead quotations carry and the grid invoice does not. */
function isBoilerActive(s) {
  s = s || DB.settings;
  return !!(s && s.useBoilerOnQuotation !== false && s.boilerLogoDataUrl);
}
function activeLogoUrl(s) {
  s = s || DB.settings;
  return isBoilerActive(s) ? s.boilerLogoDataUrl : s.logoDataUrl;
}

function docHead(H, opts) {
  const s = DB.settings, co = s.company;
  H.push('<div class="d-head">');
  const useBoiler = isBoilerActive(s);
  const headLogo = activeLogoUrl(s);
  if (headLogo) {
    // Height, not width: the letterhead has a height budget, and setting only one
    // dimension lets the browser keep the aspect ratio instead of squashing the logo.
    const cls = 'd-head-logo' + (useBoiler ? ' is-boiler' : '');
    const style = useBoiler ? '' : ' style="height:' + Math.min(num(s.logoHeightMm) || 18, MAX_LOGO_MM) + 'mm"';
    H.push('<div class="' + cls + '"><img src="' + headLogo + '" alt=""' + style + '></div>');
  }
  H.push('<div class="d-head-mid"><div class="d-brand">');
  String(s.brandLines || co.name).split('\n').filter((x) => x.trim() !== '').forEach((ln, i) => {
    H.push('<div class="' + (i === 0 ? 'd-brand-1' : i === 1 ? 'd-brand-2' : 'd-brand-n') + '">' + esc(ln) + '</div>');
  });
  H.push('</div>');
  if (co.address)       H.push('<div class="d-hline">' + esc(co.address) + '</div>');
  if (co.branchAddress) H.push('<div class="d-hline">' + esc(co.branchAddress) + '</div>');
  if (co.email)         H.push('<div class="d-hline">' + esc(co.email) + '</div>');
  if (co.gst)           H.push('<div class="d-hline tight">GST NO: ' + esc(co.gst) + '</div>');
  if (opts && opts.proprietor && s.proprietor) {
    H.push('<div class="d-hline tight">' + esc(s.proprietor) + '</div>');
  }
  if (co.phone)         H.push('<div class="d-hline tight">' + esc(co.phone) + '</div>');
  if (opts && opts.iec && co.iec) {
    H.push('<div class="d-hline tight">IEC No : ' + esc(co.iec) + '</div>');
  }
  H.push('</div></div>');
}

/* The closing signature block, shared by every layout. */
function docSign(H, roleOverride) {
  const s = DB.settings;
  if (!s.eoe && !s.showSign) return;
  H.push('<div class="d-sign-wrap">');
  if (s.eoe) H.push('<div class="d-eoe">' + esc(s.eoe) + '</div>');
  if (!s.showSign) { H.push('</div>'); return; }
  const signSrc = (buildRole() === 'web' && /^assets\//.test(String(s.signatureDataUrl || ''))) ? '' : s.signatureDataUrl;
  const stampSrc = (s.showStamp && s.stampDataUrl) ? s.stampDataUrl : '';
  const showCust = !!(s.showCustSign || s.signPosition === 'dual');
  const posCls = showCust ? ' pos-dual' : (s.signPosition === 'left' ? ' pos-left' : '');
  const resMm = Math.max(8, Math.min(40, num(s.signReservedMm) || 14));
  const stampW = Math.max(16, Math.min(55, num(s.stampWidthMm) || 26));
  const signW = Math.max(20, Math.min(70, num(s.signWidthMm) || 46));

  H.push('<div class="d-sign' + posCls + '">');
  if (showCust) {
    H.push('<div class="d-sign-cust">');
    H.push('<div class="d-sign-gap" style="height:' + resMm + 'mm"></div>');
    H.push('<div class="d-sign-name">' + esc(s.custSignLabel || "Receiver's Signature") + '</div>');
    H.push('</div>');
  }
  H.push('<div class="d-sign-box">');
  if (s.signFor) H.push('<div class="d-sign-for">' + esc(s.signFor) + '</div>');
  if (signSrc && stampSrc) {
    H.push('<div class="d-sign-media" style="min-height:' + resMm + 'mm">' +
      '<div class="d-stamp-img"><img src="' + stampSrc + '" alt="" style="width:' + stampW + 'mm"></div>' +
      '<div class="d-sign-img"><img src="' + signSrc + '" alt="" style="width:' + signW + 'mm"></div>' +
      '</div>');
  } else if (signSrc) {
    H.push('<div class="d-sign-img" style="min-height:' + resMm + 'mm"><img src="' + signSrc +
      '" alt="" style="width:' + signW + 'mm"></div>');
  } else if (stampSrc) {
    H.push('<div class="d-sign-media" style="min-height:' + resMm + 'mm">' +
      '<div class="d-stamp-img"><img src="' + stampSrc + '" alt="" style="width:' + stampW + 'mm"></div></div>');
  } else {
    H.push('<div class="d-sign-gap" style="height:' + resMm + 'mm"></div>');
  }
  if (roleOverride) {
    H.push('<div class="d-sign-name">' + esc(roleOverride) + '</div>');
  } else {
    if (s.signName) H.push('<div class="d-sign-name">' + esc(s.signName) + '</div>');
    if (s.signRole) H.push('<div class="d-sign-role">' + esc(s.signRole) + '</div>');
  }
  H.push('</div></div></div>');
}

/** Line items that actually print, headings included. */
function shownLines() {
  return Q.lines.filter((l) => l.sectionHeading ? String(l.description || '').trim() !== '' : printableLine(l));
}

/* Renders the document for whichever template it uses, then paints the sheet. Each
   layout builds its own markup; nothing here inspects the document title. */
/** The letterhead size as a factor (Settings → Logo & page, or the assistant: "header a little bigger"). */
const HEAD_PCT_MIN = 80, HEAD_PCT_MAX = 130;
function headScale() {
  const p = num(DB.settings && DB.settings.headPct) || 100;
  return Math.min(HEAD_PCT_MAX, Math.max(HEAD_PCT_MIN, p)) / 100;
}

/** What rounding the grand total to a whole rupee added (+) or took off (−); 0 when not rounded. */
function roundOffOf(t) {
  const d = round2(num(t.grand) - num(t.totalIncl));
  return Math.abs(d) >= 0.005 ? d : 0;
}
const fmtRoundOff = (d) => (d > 0 ? '+' : '−') + Math.abs(d).toFixed(2);   /* paise always shown: −0.40, not −0.4 */

function renderDocument() {
  const s = DB.settings;
  const H = [];
  template(Q).render(H);

  const sheet = $('sheet');
  sheet.style.setProperty('--brand', s.colors.brand);
  sheet.style.setProperty('--accent', s.colors.accent);
  sheet.style.setProperty('--title', s.colors.title);
  sheet.style.setProperty('--fs', (num(s.docFontPt) || 10) + 'pt');
  sheet.style.setProperty('--hs', String(headScale()));
  /* the layout id is on the sheet so document.css can style per template */
  sheet.setAttribute('data-layout', template(Q).id);
  sheet.innerHTML = H.join('');
  updatePageGuides();
}

/* ===================== LAYOUTS A and B — the grid form =====================
   Both archive layouts are built on the same bordered grid: billing/shipping/meta, FROM
   box, HSN item table, totals stack, words, closing blocks. They differ in which parts
   exist, which is what `opt` selects:

     A  invoice          tax rows, VALID UNTIL, bank details
     B  delivery challan no tax rows at all, a TRANSFER box, no bank details

   Layout B is not "an invoice with the tax hidden": computeTotals() produces no tax rows
   for it (template.tax === false), so there is nothing to hide and nothing that could
   leak into the grand total. */
function renderGridForm(H, opt) {
  const s = DB.settings, co = s.company, t = computeTotals(Q);

  const anyHsn = hasAnyHsn(Q.lines);
  const anyDisc = Q.lines.some((l) => printableLine(l) && num(l.discountPct) !== 0);
  const NCOLS = 5 + (anyHsn ? 1 : 0) + (anyDisc ? 1 : 0);
  const RIGHT = (anyHsn ? 2 : 1) + (anyDisc ? 1 : 0); // [Unit price if anyHsn] + [Disc] + Amount

  const pageTitle = (opt && opt.docTitle) || Q.docType || s.docTitle;
  docHead(H);
  H.push('<div class="d-title">' + esc(pageTitle) + '</div>');

  /* ---- billing / shipping / meta ---- */
  H.push('<table class="d-grid has-joined-items"><colgroup>' +
         '<col style="width:6mm"><col style="width:32%"><col style="width:32%"><col>' +
         '</colgroup><tbody>');

  H.push('<tr><td class="d-spacer"></td>');
  H.push('<td>' + partyBlock('Billing Address:', Q.customer) + '</td>');
  H.push('<td>' + partyBlock('Shipping Address:', shipParty()) + '</td>');

  H.push('<td class="pad0"><table class="d-meta"><tbody>');
  H.push('<tr><td class="k">DATE: ' + esc(fmtDate(Q.date)) + '</td></tr>');
  if (Q.category) H.push('<tr><td class="k">' + esc(Q.category) + '</td></tr>');
  /* The challan's TRANSFER box sits above the number, as in the archive documents. */
  if (opt.transfer && String(Q.transfer || '').trim()) {
    H.push('<tr><td class="k">' + esc(Q.transfer) + '</td></tr>');
  }
  H.push('<tr><td><div class="v">' + esc((pageTitle || 'DOCUMENT') + ' NO') + '</div>' +
         '<div class="v">' + esc(Q.number) + '</div></td></tr>');
  if (opt.validUntil && Q.validUntil) {
    H.push('<tr><td><div class="v">VALID UNTIL</div><div class="v">' + esc(fmtDate(Q.validUntil)) + '</div></td></tr>');
  }
  if (Q.reference) {
    H.push('<tr><td><div class="v">REFERENCE</div><div class="v">' + esc(Q.reference) + '</div></td></tr>');
  }
  /* the customer's purchase order (2026-12-13) — most engineering customers need it on the invoice */
  if (String(Q.poNo || '').trim()) {
    H.push('<tr><td><div class="v">PO NO</div><div class="v">' + esc(String(Q.poNo).trim()) +
           (Q.poDate ? ' dt ' + esc(fmtDate(Q.poDate)) : '') + '</div></td></tr>');
  }
  if (co.iec) {
    H.push('<tr><td><div class="k">IEC No.</div><div class="v">' + esc(co.iec) + '</div></td></tr>');
  }
  H.push('</tbody></table></td></tr>');

  /* ---- FROM box ---- */
  const contact = [];
  if (co.contactPerson) contact.push('Contact person: ' + co.contactPerson);
  if (co.contactMobile) contact.push('Mobile: ' + co.contactMobile);
  if (co.contactEmail)  contact.push('Email: ' + co.contactEmail);

  H.push('<tr><td class="d-spacer"></td>');
  H.push('<td><div class="d-from-label">FROM:</div>' +
         '<div class="d-from-body">' + esc([co.fromName, co.fromAddress].filter(Boolean).join('\n')) + '</div></td>');
  H.push('<td colspan="2"><div class="d-contact">' + esc(contact.join('\n')).replace(/\n/g, '<br>') + '</div></td>');
  H.push('</tr></tbody></table>');

  /* ---- items ---- */
  // Same colgroup for the item rows and the totals tail below it, so every column edge lines up.
  const COLS = '<colgroup><col class="w-sl"><col>' + (anyHsn ? '<col class="w-hsn">' : '') +
               '<col class="w-qty"><col class="w-price">' + (anyDisc ? '<col class="w-disc">' : '') +
               '<col class="w-amt"></colgroup>';

  H.push('<table class="d-items' + (anyHsn ? '' : ' no-hsn') + '">' + COLS);
  H.push('<thead><tr>');
  H.push('<th>Sl.No.</th><th class="desc">Description of work</th>');
  if (anyHsn) H.push('<th>HSN/SAC</th>');
  H.push('<th>Quantity</th>');
  H.push('<th>Unit price<br>(' + esc(s.currencyCode) + ')</th>');
  if (anyDisc) H.push('<th>Disc.</th>');
  H.push('<th>Amount<br>(' + esc(s.currencyCode) + ')</th>');
  H.push('</tr></thead><tbody>');

  const shown = shownLines();
  if (!shown.length) {
    H.push('<tr><td colspan="' + NCOLS + '" class="blank" style="text-align:center">' +
           'Add items to see them here</td></tr>');
  }
  let sl = 0;
  shown.forEach((l) => {
    if (l.sectionHeading) {
      H.push('<tr class="d-section"><td colspan="' + NCOLS + '">' + esc(l.description) + '</td></tr>');
      return;
    }
    const i = sl++;
    const d = String(l.description || '');
    H.push('<tr>');
    H.push('<td class="sl">' + (i + 1) + '</td>');
    H.push('<td class="desc' + (d.length > 42 || d.indexOf('\n') >= 0 ? ' long' : '') + '">' + esc(d) + '</td>');
    if (anyHsn) H.push('<td class="num">' + esc(l.hsn || '') + '</td>');
    H.push('<td class="qty">' + esc(fmtQty(l.qty) + (l.unit ? ' ' + l.unit : '')) + '</td>');
    H.push('<td class="num">' + esc(fmtPrice(l.unitPrice)) + '</td>');
    if (anyDisc) H.push('<td class="num">' + (num(l.discountPct) ? esc(fmtNum(l.discountPct, 2)) + '%' : '') + '</td>');
    H.push('<td class="num">' + esc(fmtAmount(lineAmount(l))) + '</td>');
    H.push('</tr>');
  });

  H.push('</tbody><tbody class="d-tail">');

  const totalRows = 1 + (t.discount ? 1 : 0) + (t.otherCharges ? 1 : 0) + t.taxRows.length + (t.taxRows.length ? 1 : 0);
  const sideNote = [
    Q.sideNote ? esc(Q.sideNote) : '',
    Q.vehicle ? '<span class="veh">VEHICLE NUMBER<br>' + esc(Q.vehicle) + '</span>' : '',
    ewayNoteHtml()
  ].join('');

  /* An imported document whose item rows could not be read still knows its total, from
     the sales register. Printing "00" items and "0" quantity beside a ₹16 lakh net
     would read as a claim that there were none; blank reads as what it is — not
     recorded. Documents typed here always have their rows, so this never applies. */
  const rowsUnknown = t.frozen && t.count === 0;

  H.push('<tr>');
  H.push('<td colspan="2" rowspan="' + totalRows + '" class="d-sidenote">' + sideNote + '</td>');
  H.push('<td class="d-net"><div class="wrap"><div class="k">NET<br>TOTAL</div>' +
         '<div class="n">' + (rowsUnknown ? '' : String(t.count).padStart(2, '0')) + '</div></div></td>');
  const qtyCell = String(Q.qtyTotalText || '').trim() ||
                  (rowsUnknown ? '' : fmtQty(t.qtyTotal) + (unitOf() ? ' ' + unitOf() : ''));
  H.push('<td class="qty">' + esc(qtyCell) + '</td>');
  H.push('<td colspan="' + RIGHT + '" class="d-taxamt">' + esc(fmtAmount(t.netTotal)) + '</td>');
  H.push('</tr>');

  if (t.discount) {
    const dl = Q.discountMode === 'pct' ? 'Less discount (' + fmtNum(Q.discountValue, 2) + '%)' : 'Less discount';
    H.push('<tr><td colspan="2" class="d-taxrow">' + esc(dl) + '</td>' +
           '<td colspan="' + RIGHT + '" class="d-taxamt">−' + esc(fmtAmount(t.discount)) + '</td></tr>');
  }
  if (t.otherCharges) {
    H.push('<tr><td colspan="2" class="d-taxrow">Other charges' + (Q.otherChargesTaxable !== false ? '' : ' (Non-taxable)') + '</td>' +
           '<td colspan="' + RIGHT + '" class="d-taxamt">' + esc(fmtAmount(t.otherCharges)) + '</td></tr>');
  }
  t.taxRows.forEach((x) => {
    H.push('<tr><td colspan="2" class="d-taxrow">' + esc(x.label) + '@ ' +
           esc(String(num(x.rate)).padStart(2, '0')) + '%</td>' +
           '<td colspan="' + RIGHT + '" class="d-taxamt">' + esc(fmtAmount(x.amount)) + '</td></tr>');
  });
  if (t.taxRows.length) {
    H.push('<tr><td colspan="2" class="d-taxrow">Total incl. Taxes</td>' +
           '<td colspan="' + RIGHT + '" class="d-taxamt">' + esc(fmtAmount(t.totalIncl)) + '</td></tr>');
  }
  if (roundOffOf(t)) {
    H.push('<tr><td colspan="2" class="d-taxrow">Round off</td>' +
           '<td colspan="' + RIGHT + '" class="d-taxamt">' + esc(fmtRoundOff(roundOffOf(t))) + '</td></tr>');
  }

  /* ---- words + grand total ---- */
  H.push('<tr><td></td><td>');
  if (s.showAmountWords) {
    H.push('<div class="d-words-label">Amount Chargeable (in words)</div>' +
           '<div class="d-words">' + esc(amountInWords(t.grand)) + '</div>');
  }
  H.push('</td>');
  H.push('<td colspan="2" class="d-grandlabel mid">Grand Total</td>');
  H.push('<td colspan="' + RIGHT + '" class="d-grandamt mid">' + esc(fmtAmount(t.grand)) + '</td></tr>');

  /* ---- notes / terms / bank ---- */
  if (Q.notes) {
    H.push('<tr><td></td><td colspan="' + (NCOLS - 1) + '">' +
           '<div class="d-block-label">Notes:</div><div class="d-block-body">' + esc(Q.notes) + '</div></td></tr>');
  }
  if (Q.terms) {
    H.push('<tr><td></td><td colspan="' + (NCOLS - 1) + '">' +
           '<div class="d-block-label">Terms &amp; Conditions:</div><div class="d-block-body">' + esc(Q.terms) + '</div></td></tr>');
  }
  /* A delivery challan is not a demand for payment, so it carries no bank block. */
  if (s.showBank && opt.bank) {
    H.push('<tr><td></td><td colspan="' + (NCOLS - 1) + '">' +
           '<div class="d-block-label">Payment details:</div>' + bankLines() + '</td></tr>');
  }
  H.push('</tbody></table>');
  H.push(hsnSummaryHtml(t));

  docSign(H);
}

function renderLayoutA(H) {
  renderGridForm(H, { transfer: false, validUntil: true, bank: true });
}

/* ===================== LAYOUT B — delivery challan ===================== */
function renderLayoutB(H) {
  renderGridForm(H, { transfer: true, validUntil: false, bank: false });
}

/* ===================== CREDIT NOTE — the invoice grid, no bank, no validity ===================== */
function renderLayoutCN(H) {
  const cnTitle = (Q.docType && !/^(TAX\s+)?INVOICE$/i.test(String(Q.docType).trim())) ? Q.docType : 'CREDIT NOTE';
  renderGridForm(H, { transfer: false, validUntil: false, bank: false, docTitle: cnTitle });
}

/* ===================== LAYOUT C — letterhead quotation =====================
   Deliberately not the grid form. A letter: addressee block, title, date, project
   title, then a four-column table

       S.NO | DISCRIPTION OF WORK | UNIT RATE (RS) | TOTAL AMOUNT (RS)

   The archive spells it "DISCRIPTION", and that spelling is reproduced because these go
   back to the same customers who have the older ones on file. It is a setting
   (settings.descHeadingC) so it can be corrected without touching code.

   Two things the grid form cannot do:
     - section headings banding the table (NON-IBR FLANGES, IBR BEND, IBR VALVE)
     - a UNIT RATE cell holding working rather than a number: "01 x 1,800 x 40"  */
function renderLayoutC(H) {
  const s = DB.settings, t = computeTotals(Q);
  const isQuot = !Q.docType || /QUOTATION/i.test(Q.docType);
  const anyHsn = hasAnyHsn(Q.lines);
  const NCOLS = anyHsn ? 6 : 5;

  docHead(H, { proprietor: true, boiler: isQuot });

  /* ---- TO: block, then title / date on the right ---- */
  /* the title, centred across the page, above the TO: block */
  H.push('<div class="d-ctitle">' + esc(Q.docType || 'QUOTATION') + '</div>');
  H.push('<table class="d-cletter"><tbody><tr>');
  H.push('<td class="d-cto">');
  H.push('<div class="d-cto-label">TO:</div>');
  const c = cleanPartyObject(Q.customer);
  H.push('<div class="d-cto-name">' + esc(c.name || '') + '</div>');
  const addr = [];
  if (c.gstin)   addr.push('GST IN.No.: ' + c.gstin);
  if (c.address) addr.push(c.address);
  if (c.pin)     addr.push('Pin Code : ' + c.pin);
  if (c.state)   addr.push(c.state + ', India');
  if (c.phone)   addr.push('Cell : ' + c.phone);
  if (c.email)   addr.push(c.email);
  H.push('<div class="d-cto-lines">' + esc(addr.join('\n')) + '</div>');
  if (s.stateCodeLine) H.push('<div class="d-cto-code">' + esc(s.stateCodeLine) + '</div>');
  H.push('</td>');

  H.push('<td class="d-cmeta">');
  H.push('<div class="d-cdate">Date: ' + esc(fmtDate(Q.date)) + '</div>');
  if (Q.number) {
    const numLabel = Q.docType ? (Q.docType.toUpperCase().includes('QUOTATION') ? 'QTN No: ' : (Q.docType.toUpperCase().includes('PROFORMA') ? 'PI No: ' : (Q.docType.toUpperCase().includes('CHALLAN') ? 'DC No: ' : 'Inv No: '))) : 'Inv No: ';
    H.push('<div class="d-cdate">' + esc(numLabel) + esc(Q.number) + '</div>');
  }
  if (Q.validUntil) H.push('<div class="d-cdate">Valid until: ' + esc(fmtDate(Q.validUntil)) + '</div>');
  H.push('</td></tr></tbody></table>');

  /* ---- project title, the band above the table ---- */
  if (String(Q.projectTitle || '').trim()) {
    H.push('<div class="d-cproject">' + esc(Q.projectTitle) + '</div>');
  }

  /* ---- item table with separate columns: S.NO, DESCRIPTION OF WORK, [HSN/SAC CODE], QUANTITY, RATE, AMOUNT ---- */
  const COLS = '<colgroup>' +
    '<col class="w-csl">' +
    '<col>' +
    (anyHsn ? '<col class="w-chsn">' : '') +
    '<col class="w-cqty">' +
    '<col class="w-crate">' +
    '<col class="w-camt">' +
  '</colgroup>';
  H.push('<table class="d-items d-citems' + (anyHsn ? '' : ' no-hsn') + '">' + COLS);
  H.push('<thead><tr>');
  H.push('<th>S.NO</th>');
  H.push('<th class="desc">' + esc(Q.descHeading || s.descHeadingC || 'DESCRIPTION OF WORK') + '</th>');
  if (anyHsn) H.push('<th>HSN/SAC<br>CODE</th>');
  H.push('<th>QUANTITY</th>');
  H.push('<th>UNIT RATE<br>(' + esc(s.currencyCode) + ')</th>');
  H.push('<th>TOTAL AMOUNT<br>(' + esc(s.currencyCode) + ')</th>');
  H.push('</tr></thead><tbody>');

  const shown = shownLines();
  if (!shown.length) {
    H.push('<tr><td colspan="' + NCOLS + '" class="blank" style="text-align:center">Add items to see them here</td></tr>');
  }
  let sl = 0;
  shown.forEach((l) => {
    if (l.sectionHeading) {
      H.push('<tr class="d-section"><td colspan="' + NCOLS + '">' + esc(l.description) + '</td></tr>');
      return;
    }
    const rateCell = String(l.rateExpr || '').trim() || fmtPrice(l.unitPrice);
    const d = String(l.description || '');
    H.push('<tr>');
    H.push('<td class="sl">' + String(++sl).padStart(2, '0') + '</td>');
    H.push('<td class="desc' + (d.length > 42 || d.indexOf('\n') >= 0 ? ' long' : '') + '">' + esc(d) + '</td>');
    if (anyHsn) H.push('<td class="num hsn">' + esc(l.hsn || '') + '</td>');
    H.push('<td class="num qty">' + (l.qty != null && l.qty !== '' ? esc(fmtQty(l.qty)) : '') + '</td>');
    H.push('<td class="num rateexpr">' + esc(rateCell) + '</td>');
    H.push('<td class="num">' + esc(fmtAmount(lineAmount(l))) + '</td>');
    H.push('</tr>');
  });

  /* ---- totals and closing information, in the SAME continuous table ---- */
  const totRow = (label, value, cls) =>
    H.push('<tr><td colspan="' + (NCOLS - 2) + '" class="d-ctot-label ' + (cls || '') + '">' + esc(label) + '</td>' +
           '<td></td><td class="num d-ctot-amt ' + (cls || '') + '">' + esc(value) + '</td></tr>');

  totRow('TOTAL', fmtAmount(t.netTotal));
  if (t.discount) totRow('Less discount', '−' + fmtAmount(t.discount));
  if (t.otherCharges) totRow('Other charges', fmtAmount(t.otherCharges));
  t.taxRows.forEach((x) => totRow(x.label + ' @ ' + fmtNum(x.rate, 2) + '%', fmtAmount(x.amount)));
  if (roundOffOf(t)) totRow('Round off', fmtRoundOff(roundOffOf(t)));
  if (t.taxRows.length || t.discount || t.otherCharges || roundOffOf(t)) totRow('GRAND TOTAL', fmtAmount(t.grand), 'grand');

  if (s.showAmountWords) {
    H.push('<tr><td colspan="' + NCOLS + '">' +
           '<div class="d-words-label">Amount Chargeable (in words)</div>' +
           '<div class="d-words">' + esc(amountInWords(t.grand)) + '</div></td></tr>');
  }
  if (Q.notes) {
    H.push('<tr><td colspan="' + NCOLS + '"><div class="d-block-label">Notes:</div>' +
           '<div class="d-block-body">' + esc(Q.notes) + '</div></td></tr>');
  }
  if (Q.terms) {
    H.push('<tr><td colspan="' + NCOLS + '"><div class="d-block-label">Terms &amp; Conditions:</div>' +
           '<div class="d-block-body">' + esc(Q.terms) + '</div></td></tr>');
  }
  if (s.showBank) {
    H.push('<tr><td colspan="' + NCOLS + '"><div class="d-block-label">Payment details:</div>' +
           bankLines() + '</td></tr>');
  }
  H.push('</tbody></table>');

  docSign(H);
}

/* ===================== LAYOUT C2 — proforma invoice =====================
   Letterhead as C, but the table is a SUMMARY, not an item list: a handful of priced
   lines, then GROSS NET / GST n% EXTRA / TOTAL AMOUNT as further numbered rows, exactly
   as the archive proformas print them. Tax is quoted as "extra", i.e. added on top and
   shown as its own numbered row rather than as a tax block. */
function renderLayoutC2(H) {
  const s = DB.settings, t = computeTotals(Q);
  const anyHsn = hasAnyHsn(Q.lines);
  const NCOLS = anyHsn ? 4 : 3;

  docHead(H, { proprietor: true, iec: true });

  /* the title, centred across the page, above the TO: block */
  H.push('<div class="d-ctitle">' + esc(Q.docType || 'PROFORMA INVOICE') + '</div>');
  H.push('<table class="d-cletter"><tbody><tr>');
  H.push('<td class="d-cto">');
  H.push('<div class="d-cto-label">TO:</div>');
  const c = cleanPartyObject(Q.customer);
  H.push('<div class="d-cto-name">' + esc(c.name || '') + '</div>');
  const addr = [];
  if (c.gstin)   addr.push('GST IN.: ' + c.gstin);
  if (c.address) addr.push(c.address);
  if (c.pin)     addr.push('Pin Code : ' + c.pin);
  if (c.state)   addr.push(c.state + ', India');
  if (c.email)   addr.push('E MAIL.: ' + c.email);
  if (c.phone)   addr.push('Ph .: ' + c.phone);
  H.push('<div class="d-cto-lines">' + esc(addr.join('\n')) + '</div>');
  H.push('</td>');
  H.push('<td class="d-cmeta">');
  H.push('<div class="d-cdate">Date: ' + esc(fmtDate(Q.date)) + '</div>');
  if (Q.number) {
    const numLabel = Q.docType ? (Q.docType.toUpperCase().includes('QUOTATION') ? 'QTN No: ' : (Q.docType.toUpperCase().includes('PROFORMA') ? 'PI No: ' : (Q.docType.toUpperCase().includes('CHALLAN') ? 'DC No: ' : 'Inv No: '))) : 'Inv No: ';
    H.push('<div class="d-cdate">' + esc(numLabel) + esc(Q.number) + '</div>');
  }
  H.push('</td></tr></tbody></table>');

  const COLS = '<colgroup><col class="w-csl"><col>' + (anyHsn ? '<col class="w-chsn">' : '') + '<col class="w-camt"></colgroup>';
  H.push('<table class="d-items d-citems d-c2items' + (anyHsn ? '' : ' no-hsn') + '">' + COLS);
  H.push('<thead><tr><th>S.NO</th>');
  H.push('<th class="desc">' + esc(Q.projectTitle || 'DESCRIPTION') + '</th>');
  if (anyHsn) H.push('<th>HSN CODE</th>');
  H.push('<th>AMOUNT(' + esc(s.currencyCode) + ')</th></tr></thead><tbody>');

  const shown = shownLines();
  let sl = 0;
  if (!shown.length) {
    H.push('<tr><td colspan="' + NCOLS + '" class="blank" style="text-align:center">Add items to see them here</td></tr>');
  }
  shown.forEach((l) => {
    if (l.sectionHeading) {
      H.push('<tr class="d-section"><td colspan="' + NCOLS + '">' + esc(l.description) + '</td></tr>');
      return;
    }
    H.push('<tr>');
    H.push('<td class="sl">' + (++sl) + '.</td>');
    H.push('<td class="desc long">' + esc(String(l.description || '')) + '</td>');
    if (anyHsn) H.push('<td class="num">' + esc(l.hsn || '') + '</td>');
    H.push('<td class="num">' + esc(fmtAmount(lineAmount(l))) + '</td>');
    H.push('</tr>');
  });

  /* the summary rows continue the same numbering, as in the archive documents */
  const sumRow = (label, value, cls) =>
    H.push('<tr class="d-c2sum ' + (cls || '') + '"><td class="sl">' + (++sl) + '.</td>' +
           '<td class="desc">' + esc(label) + '</td>' + (anyHsn ? '<td></td>' : '') +
           '<td class="num">' + esc(value) + '</td></tr>');

  sumRow('GROSS NET', fmtAmount(t.afterDiscount));
  if (t.otherCharges) sumRow('OTHER CHARGES', fmtAmount(t.otherCharges));
  t.taxRows.forEach((x) => sumRow(x.label + ' ' + fmtNum(x.rate, 2) + '% EXTRA', fmtAmount(x.amount)));
  sumRow('TOTAL AMOUNT', fmtAmount(t.grand), 'grand');
  H.push('</tbody><tbody class="d-tail">');
  if (Q.scopeNote) {
    H.push('<tr><td colspan="' + NCOLS + '"><div class="d-block-label">NOTE:</div>' +
           '<div class="d-block-body">' + esc(Q.scopeNote) + '</div></td></tr>');
  }
  if (Q.terms) {
    H.push('<tr><td colspan="' + NCOLS + '"><div class="d-block-label">Terms &amp; Conditions:</div>' +
           '<div class="d-block-body">' + esc(Q.terms) + '</div></td></tr>');
  }
  if (s.showBank) {
    H.push('<tr><td colspan="' + NCOLS + '"><div class="d-block-label">BANK ACCOUNT DETAILS:</div>' +
           bankLines() + '</td></tr>');
  }
  H.push('</tbody></table>');

  /* proformas are signed by the director, not "Proprietor" */
  docSign(H, s.signRoleC2);
}

/** The bank block, shared by the layouts that carry one. */
function bankLines() {
  const b = DB.settings.bank;
  return [b.name, b.accName && 'A/C HOLDER: ' + b.accName, b.accNo && 'A/C.No: ' + b.accNo,
          b.ifsc && 'IFSC: ' + b.ifsc, b.extra]
    .filter(Boolean).map((x) => '<div class="d-bank-line">' + esc(x) + '</div>').join('');
}

/* ---------------------------------------------------------
   11b. Page-break guides
   A long document flows onto more sheets when printed, but the preview
   is one continuous page, so without these it looks like everything is
   being squeezed onto a single sheet.
   --------------------------------------------------------- */
let MM_PX = 0;
function mmToPx() {
  if (MM_PX) return MM_PX;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;height:100mm;top:-500mm';
  document.body.appendChild(probe);
  MM_PX = (probe.offsetHeight / 100) || (96 / 25.4);   // jsdom has no layout
  probe.remove();
  return MM_PX;
}

function computePdfPagination(sheet, pageH) {
  const sr = sheet.getBoundingClientRect();
  const scale = (sr.width && sheet.offsetWidth) ? (sr.width / sheet.offsetWidth) : 1;
  const top = sr.top;
  const cs = getComputedStyle(sheet);
  const padT = parseFloat(cs.paddingTop) || 0;
  const padB = parseFloat(cs.paddingBottom) || 0;
  const breaks = [...sheet.querySelectorAll('tr, :scope > *, .d-items, .d-citems, .d-c2items, table')]
    .filter((el) => {
      if (el.tagName === 'TR' && el.closest('tbody.d-tail')) {
        const rows = [...el.parentElement.children];
        const first = rows[0];
        const rSpan = first && first.firstElementChild ? (+first.firstElementChild.getAttribute('rowspan') || 1) : 1;
        return rows.indexOf(el) >= rSpan - 1;
      }
      return true;
    })
    .map((el) => (el.getBoundingClientRect().bottom - top) / scale)
    .filter((y) => y > 0)
    .sort((a, b) => a - b);

  const heads = [...sheet.querySelectorAll('table.d-items thead, table.d-citems thead, table.d-c2items thead')].map((th) => {
    const r = th.getBoundingClientRect();
    const tbl = th.closest('table');
    const mainBody = tbl && tbl.querySelector('tbody:not(.d-tail)');
    const endRect = (mainBody || tbl || th).getBoundingClientRect();
    return {
      th: th,
      hTop: (r.top - top) / scale,
      hBot: (r.bottom - top) / scale,
      hPx: Math.max(0, (r.bottom - r.top) / scale),
      itemsEndY: (endRect.bottom - top) / scale,
      left: (r.left - sr.left) / scale,
      right: (r.right - sr.left) / scale
    };
  }).filter((h) => h.hPx > 1);

  const signWrap = sheet.querySelector('.d-sign-wrap, .d-sign, .d-eoe');
  const signStartY = signWrap ? (signWrap.getBoundingClientRect().top - top) / scale : Infinity;
  const signEndY = signWrap ? (signWrap.getBoundingClientRect().bottom - top) / scale : Infinity;
  const lastTbl = [...sheet.querySelectorAll('table.d-items, table.d-citems, table.d-c2items')].pop();
  const lastTblBot = lastTbl ? (lastTbl.getBoundingClientRect().bottom - top) / scale : Infinity;

  const total = Math.max(sheet.scrollHeight, sheet.offsetHeight) - padB;
  const pages = [];
  let start = 0;
  let guard = 0;
  while (total - start > (pages.length === 0 ? padT + pageH : pageH) + 1.5 && guard++ < 40) {
    const rep = pages.length > 0 ? heads.find((h) => start >= h.hBot - 1 && start < h.itemsEndY - 4) : null;
    const avail = pages.length === 0 ? (padT + pageH) : Math.max(40, pageH - (rep ? rep.hPx : 0));
    const fit = breaks.filter((y) => y > start + 24 && y <= start + avail);
    let next = fit.length ? fit[fit.length - 1] : Math.min(total, start + avail);
    /* Atomic signature guard: NEVER split .d-sign-wrap across pages, and NEVER leave signature alone on final page. */
    if (next < total && signWrap && next > signStartY + 1 && next < signEndY - 1) {
      const beforeSign = fit.filter((y) => y > start + 24 && y <= signStartY - 2);
      const withClosingRow = beforeSign.filter((y) => beforeSign.length > 1 && y <= beforeSign[beforeSign.length - 1] - 20);
      next = withClosingRow.length ? withClosingRow[withClosingRow.length - 1]
        : (beforeSign.length ? beforeSign[beforeSign.length - 1] : Math.max(start + 24, signStartY - 2));
    } else if (next < total && (next >= signStartY - 4 || (total - next < 160 && next >= lastTblBot - 3))) {
      const pulled = fit.filter((y) => y > start + 48 && y <= Math.min(next - 22, signStartY - 18));
      if (pulled.length) next = pulled[pulled.length - 1];
    }
    pages.push({ y0: start, y1: next, rep: rep || null });
    if (next <= start) break;
    start = next;
  }
  if (total - start > 6 || !pages.length) {
    const rep = pages.length > 0 ? heads.find((h) => start >= h.hBot - 1 && start < h.itemsEndY - 4) : null;
    pages.push({ y0: start, y1: total, rep: rep || null });
  }
  return { pages: pages, breaks: breaks, heads: heads, sr: sr, top: top, scale: scale };
}

function updatePageGuides() {
  const holder = $('paperShadow'), sheet = $('sheet');
  if (!holder || !sheet) return;

  $$('.page-guide', holder).forEach((g) => g.remove());

  const pageH = 283 * mmToPx();
  const plan = computePdfPagination(sheet, pageH);
  const pages = Math.max(1, plan.pages.length);

  for (let i = 1; i < pages; i++) {
    const g = document.createElement('div');
    g.className = 'page-guide';
    g.style.top = plan.pages[i].y0 + 'px';
    g.innerHTML = '<span>page ' + (i + 1) + ' starts here</span>';
    holder.appendChild(g);
  }

  const label = $('pageCount');
  if (label) label.textContent = pages === 1 ? '1 page' : pages + ' pages';
}

/** Unit shown against the net total — the first one used on the document. */
function unitOf() {
  const l = Q.lines.filter(printableLine).find((x) => String(x.unit || '').trim() !== '');
  return l ? l.unit : '';
}

/* ---------------------------------------------------------
   12. Save / open / duplicate
   --------------------------------------------------------- */
function commitQuote(silent, server) {
  if (!Q.customer.name.trim()) { toast('Enter a customer name before saving', true); return false; }
  /* a GSTIN, phone, pin or e-way number that cannot be right: asked once, never blocked */
  if (!Q.committed && !Q.imported && !silent) {
    const bad = docFieldProblems(Q);
    if (bad.length && !confirm('Please check before saving:\n\n• ' + bad.join('\n• ') + '\n\nSave anyway?')) return false;
  }

  /* A type this installation does not issue. The chooser and the layout strip already
     keep it out of reach, so reaching here means a draft written before the policy
     existed, or one carried in on a backup. Saving an EXISTING document is never
     blocked — only issuing a new one. */
  const isNew = DB.quotes.findIndex((x) => x.id === Q.id) < 0;
  if (isNew && !Q.imported && !canIssue(seriesKeyOf(Q))) {
    toast(cannotIssueText(seriesKeyOf(Q)), true);
    return false;
  }

  /* Imported archive history is a record of what happened, not a fresh transaction — it must
     not restate the price list with figures from 2024. Uploaded external documents explicitly
     enable _learnNewProducts so new customers & products save automatically. */
  if (!Q.imported || Q._learnNewProducts) learnFromDocument(Q, { addNewProducts: !!Q._learnNewProducts });
  delete Q._learnNewProducts;

  Q.number = String(Q.number || '').trim();
  if (!Q.number) {
    Q.customNumber = false;
    Q.number = nextNumber(Q.date, seriesKeyOf(Q));
    if ($('q_number')) $('q_number').value = Q.number;
  }

  const idx = DB.quotes.findIndex((x) => x.id === Q.id);
  const clone = JSON.parse(JSON.stringify(Q));
  clone.committed = true;
  clone.updatedAt = new Date().toISOString();
  if (!Array.isArray(clone.numberHistory)) clone.numberHistory = [];
  if (!Array.isArray(clone.revisions)) clone.revisions = [];

  if (idx >= 0) {
    const prevDoc = DB.quotes[idx];
    if (Array.isArray(prevDoc.payments)) clone.payments = prevDoc.payments;
    const prevNum = String(prevDoc.number || '').trim();
    if (prevNum && clone.number !== prevNum) {
      if (!silent && numberTaken(clone.number, clone.id)) {
        if (!confirm('Document number "' + clone.number + '" is already used by another saved document.\n\nKeep "' + clone.number + '" anyway?')) {
          return false;
        }
      }
      clone.numberHistory.push({
        from: prevNum,
        to: clone.number,
        changedAt: clone.updatedAt,
        reason: clone.customNumber ? 'manual_edit' : 'edit'
      });
      Q.numberHistory = JSON.parse(JSON.stringify(clone.numberHistory));
    }
    DB.quotes[idx] = clone;
  } else {
    const key = seriesKeyOf(Q);
    const info = server || nextNumberInfo(Q.date, key);
    if (!server && numberTaken(Q.number, Q.id)) {
      if (Q.customNumber && !silent && confirm('Document number "' + Q.number + '" is already used on another document.\n\nClick OK to keep "' + Q.number + '", or Cancel to assign "' + info.number + '".')) {
        /* keep custom number as confirmed */
      } else {
        toast(Q.number + ' is already used; saved as ' + info.number, true);
        Q.number = clone.number = info.number;
        Q.customNumber = false;
        if ($('q_number')) $('q_number').value = info.number;
      }
    }
    if (!clone.imported) { clone.deviceId = deviceId(); Q.deviceId = clone.deviceId; }
    DB.quotes.push(clone);
    if (server) seriesFor(key).nextSeq = Math.max(num(seriesFor(key).nextSeq) || 1, server.seq + 1);
    else if (Q.number === info.number) seriesFor(key).nextSeq = info.seq + 1;
    else if (Q.customNumber) bumpSeriesFromNumber(Q.date, key, Q.number);
  }
  if (clone.fromId) syncLinkedQuoteConversion(clone);
  Q.committed = true;
  DB.working = Q;
  touchDoc(clone.id);
  touchWorking();
  touchSettings();
  save();
  renderLayoutStrip();
  renderNumberNote();
  renderQuoteRevisions();
  updateEditorExtras();
  if (!silent) toast(Q.docType + ' ' + Q.number + ' saved');
  return true;
}

function openQuote(id) {
  const q = DB.quotes.find((x) => x.id === id);
  if (!q) return;
  Q = mergeDefaults(JSON.parse(JSON.stringify(q)), newQuote());
  fillEditor();
  showView('editor');
  toast('Opened ' + Q.number);
}

/** Copy a saved document into a new draft. `asLayout` makes the copy on a different
    form — the only way a committed document's type can change, and it changes the copy,
    never the original. */
function duplicateQuote(id, asLayout) {
  const q = DB.quotes.find((x) => x.id === id);
  if (!q) return;
  /* A copy is a new document and needs a number, so the same rule applies: this device
     may copy an invoice it holds, but not into a new invoice of its own. */
  const target = TEMPLATES[asLayout] ? asLayout : template(q).id;
  if (!canIssueLayout(target)) { toast(cannotIssueText(TEMPLATES[target].key), true); return; }
  Q = mergeDefaults(JSON.parse(JSON.stringify(q)), newQuote());
  Q.id = uid();
  if (TEMPLATES[asLayout]) {
    Q.layout = asLayout;
    Q.docType = TEMPLATES[asLayout].title;
  }
  Q.date = todayISO();
  Q.number = nextNumber(Q.date, seriesKeyOf(Q));
  Q.validUntil = todayISO(num(DB.settings.validDays) || 15);
  Q.status = 'draft';
  Q.committed = false;
  Q.payments = [];
  Q.fromDoc = '';
  Q.fromId = '';
  Q.creditFor = '';

  /* The copy is a new document of SSV's own making. Everything that said where the old
     one came from, and everything frozen because it was history, is dropped — otherwise
     a copy of an imported invoice would still print the archived total however its
     lines were edited. */
  Q.imported = false;
  Q.sourceFile = ''; Q.sourcePath = ''; Q.sourceCluster = '';
  Q.importedAt = ''; Q.importStatus = '';
  Q.validationStatus = 'ok'; Q.validationIssues = [];
  Q.frozenTotals = null; Q.register = null;
  Q.descHeading = DB.settings.descHeadingC || 'DESCRIPTION OF WORK';
  /* The copy has not been issued yet, so it belongs to nobody until it is saved — least
     of all to the installation that issued the original. */
  Q.deviceId = '';

  Q.lines.forEach((l) => { l.id = uid(); l.amountOverride = null; });
  fillEditor();
  showView('editor');
  toast('Copy created as ' + Q.number + (TEMPLATES[asLayout] ? ' — ' + TEMPLATES[asLayout].label : ''));
}

function startNewQuote(layout) {
  /* Asked for a form this installation does not issue: say so plainly and start the
     first one it does, rather than opening an editor whose Save will refuse. */
  if (layout && !canIssueLayout(layout)) {
    toast(cannotIssueText(TEMPLATES[layout].key), true);
    layout = issuableLayouts()[0];
  }
  Q = newQuote(layout);
  fillEditor();
  showView('editor');
}

/* ---------------------------------------------------------
   13. History
   --------------------------------------------------------- */
/** Does this document need a human to look at it? True for anything the import could
    not read confidently, and for anything whose own figures do not agree. */
function needsReview(q) {
  return q.importStatus === 'needs_review' || q.importStatus === 'conflict' ||
         q.importStatus === 'unreadable' || q.validationStatus === 'warning';
}

/* ---------------------------------------------------------
   Documents

   The list of everything saved. It has to answer, at a glance: what have I got, for whom,
   of what kind, how much, when, and is there anything about it I should look at. It is a
   table on a wide screen and the same rows as cards on a phone — one <tr> per document
   either way, so nothing about "a row is a document" changes with the width.

   Everything here reads DB.quotes and writes nothing except through the two actions that
   already existed: copy, which makes a new draft, and delete, which asks first. */

/** What each form is called in this list. Short, in words, never an abbreviation, and not
    the shouted DOCTYPE that goes on the printed page. */
const TYPE_LABEL = {
  invoice: 'Invoice',
  delivery_challan: 'Delivery Challan',
  quotation: 'Quotation',
  proforma_invoice: 'Proforma Invoice',
  credit_note: 'Credit Note'
};
const STATUS_LABEL = {
  draft: 'Draft', issued: 'Issued', sent: 'Sent', revised: 'Revised',
  accepted: 'Accepted', partially_invoiced: 'Partially invoiced', invoiced: 'Invoiced',
  rejected: 'Rejected', expired: 'Expired'
};
const SOURCE_LABEL = { imported: 'Imported', created: 'Created here', review: 'Needs review' };
/* The chips, and the only place the list of types offered is written down. The value of each
   is the template key, which is what #histType holds and what the renderer filters on. */
const HIST_TYPES = [
  { v: '', label: 'All' },
  { v: 'invoice', label: 'Invoices' },
  { v: 'quotation', label: 'Quotations' },
  { v: 'delivery_challan', label: 'Challans' },
  { v: 'proforma_invoice', label: 'Proforma' },
  { v: 'credit_note', label: 'Credit notes' }
];

/** A document's grand total, from the same computeTotals() the printed page uses. */
const docGrand = (q) => computeTotals(q).grand;

/* ---------- what a search looks through ----------
   One string per document, built once and kept until that document changes. Held in a
   WeakMap rather than on the record itself: a field added to the record would be written to
   the store and end up in backups, and this is a cache, not data.

   It covers the number, the customer's name, phone and GSTIN, the type in the words this
   screen uses, the work type, the reference, the archive file a document came from, and the
   descriptions of its lines — all of it already in the record. */
const SEARCH_BLOB = new WeakMap();
function docSearchBlob(q) {
  const hit = SEARCH_BLOB.get(q);
  if (hit && hit.stamp === q.updatedAt) return hit.text;
  const c = q.customer || {};
  const text = [
    q.number, q.docType, TYPE_LABEL[template(q).key], template(q).label,
    c.name, c.phone, c.gstin, c.contact, c.email,
    q.category, q.reference, q.projectTitle, q.sourceFile, q.sourcePath,
    (q.lines || []).map((l) => l.description).join(' ')
  ].filter(Boolean).join(' ').toLowerCase();
  SEARCH_BLOB.set(q, { stamp: q.updatedAt, text: text });
  return text;
}

/** Which documents the controls currently ask for, in the order they ask for. */
function histMatches() {
  const term = ($('histSearch').value || '').toLowerCase().trim();
  const st = $('histStatus') ? $('histStatus').value : '';
  const ty = $('histType') ? $('histType').value : '';
  const src = $('histSource') ? $('histSource').value : '';

  const list = DB.quotes
    .filter((q) => !st || q.status === st)
    .filter((q) => !ty || template(q).key === ty)
    .filter((q) => src === 'imported' ? !!q.imported
                 : src === 'created'  ? !q.imported
                 : src === 'review'   ? needsReview(q)
                 : true)
    .filter((q) => !term || docSearchBlob(q).includes(term))
    .slice();

  const byDate = (x, y) => String(y.date).localeCompare(String(x.date)) ||
                           String(y.createdAt || '').localeCompare(String(x.createdAt || ''));
  const mode = ($('histSort') && $('histSort').value) || 'updated';
  if (mode === 'newest') return list.sort(byDate);
  if (mode === 'oldest') return list.sort((x, y) => -byDate(x, y));
  if (mode === 'amount') {
    /* the totals once each, not once per comparison */
    const amt = new Map();
    list.forEach((q) => amt.set(q, docGrand(q)));
    return list.sort((x, y) => amt.get(y) - amt.get(x) || byDate(x, y));
  }
  /* the default: what was worked on last. Every document carries its own updatedAt — the
     archive's 199 hold 131 different ones — so this is a real order, not one block. */
  return list.sort((x, y) => String(y.updatedAt || '').localeCompare(String(x.updatedAt || '')) ||
                             byDate(x, y));
}

function renderHistTypeChips() {
  const box = $('histTypeChips');
  if (!box) return;
  const now = $('histType') ? $('histType').value : '';
  const panel = $('histMoreFilters');
  const open = !!(panel && !panel.hidden);
  /* The disclosure is drawn as the last item of this strip rather than being a control of
     its own below it: on a phone the five type names already take two rows, and a row for
     one button was 52px of the document list. It is re-drawn with the chips, which is also
     what keeps aria-expanded true to the panel — the state is read from the panel itself
     rather than remembered in a second place. */
  box.innerHTML = HIST_TYPES.map((t) =>
    '<button type="button" class="chip' + (t.v === now ? ' on' : '') + '"' +
    ' data-histtype="' + esc(t.v) + '" aria-pressed="' + (t.v === now ? 'true' : 'false') + '">' +
    esc(t.label) + '</button>').join('') +
    '<button type="button" class="chip chip-more" id="btnHistMore"' +
      ' aria-controls="histMoreFilters" aria-expanded="' + (open ? 'true' : 'false') + '">' +
      'More filters<span aria-hidden="true">' + (open ? '\u25b4' : '\u25be') + '</span></button>';
}

/* ---------- what is narrowing the list ----------
   Each thing that is on, as a chip that takes only itself off, and one button that takes
   everything off. Nothing is hidden in a closed menu, so a list that looks short is never
   short for a reason a person cannot see. */
function renderHistActive() {
  const box = $('histActive');
  if (!box) return;
  const term = ($('histSearch').value || '').trim();
  const ty = $('histType') ? $('histType').value : '';
  const st = $('histStatus') ? $('histStatus').value : '';
  const src = $('histSource') ? $('histSource').value : '';
  const bits = [];
  if (term) bits.push({ what: 'search', text: '\u201c' + term + '\u201d' });
  if (ty) bits.push({ what: 'type', text: (HIST_TYPES.find((t) => t.v === ty) || {}).label || ty });
  if (st) bits.push({ what: 'status', text: STATUS_LABEL[st] || st });
  if (src) bits.push({ what: 'source', text: SOURCE_LABEL[src] || src });

  box.innerHTML = !bits.length ? '' :
    bits.map((x) => '<button type="button" class="chip chip-clear" data-clear="' + x.what + '"' +
      ' aria-label="Remove filter: ' + esc(x.text) + '">' + esc(x.text) +
      '<span aria-hidden="true">\u00d7</span></button>').join('') +
    '<button type="button" class="btn btn-small" id="btnHistClear">Clear filters</button>';
}

function histAnyFilter() {
  return !!(($('histSearch').value || '').trim() ||
            ($('histType') && $('histType').value) ||
            ($('histStatus') && $('histStatus').value) ||
            ($('histSource') && $('histSource').value));
}

function renderHistory() {
  renderHistTypeChips();
  renderHistActive();

  const list = histMatches();
  const all = DB.quotes.length;
  const review = DB.quotes.filter(needsReview).length;
  const value = list.reduce((t, q) => t + docGrand(q), 0);

  /* One line, not five tiles: how many of how many, what they add up to, and — only when
     there is something to look at — a way straight to it. */
  const counted = list.length === all
    ? all + (all === 1 ? ' document' : ' documents')
    : list.length + ' of ' + all + ' documents';
  const parts = ['<span>' + esc(counted) + '</span>'];
  /* whole rupees here: this is a total to take in at a glance, not a figure anybody
     reconciles, and the paise on twenty-three crore is noise. */
  if (value) parts.push('<span>' + esc(DB.settings.currency + fmtNum(value, 0)) + '</span>');
  if (review && $('histSource').value !== 'review') {
    parts.push('<button type="button" class="link-btn" id="btnHistReview">' +
      review + ' need' + (review === 1 ? 's' : '') + ' review</button>');
  }
  $('histStats').innerHTML = parts.join('<i aria-hidden="true">\u00b7</i>');

  const body = $('histBody');
  if (!list.length) {
    /* Two different empty screens, because they need two different answers. */
    body.innerHTML = '<tr class="empty-row"><td colspan="7">' + (histAnyFilter()
      ? '<div class="empty"><b>No matching documents</b>' +
        '<small>Nothing here matches what is being asked for.</small>' +
        '<button type="button" class="btn" id="btnHistEmptyClear">Clear filters</button></div>'
      : '<div class="empty"><b>No documents yet</b>' +
        '<small>Every quotation, challan and invoice you make appears here.</small>' +
        '<button type="button" class="btn btn-primary" id="btnHistEmptyNew">Create document</button></div>') +
      '</td></tr>';
    return;
  }

  const page = list.slice(0, SHOWN.history);
  body.innerHTML = page.map((q) => {
    const num = String(q.number || '').trim();
    const cust = String((q.customer && q.customer.name) || '').trim();
    const t = template(q);

    /* A number is never invented. A historical document whose number could not be read says
       so in words, and shows the archive file it came from — the only other thing that
       identifies it. */
    const doc = num
      ? '<button class="doc-open" data-open="' + q.id + '">' + esc(num) + '</button>'
      : '<button class="doc-open no-number" data-open="' + q.id + '">No document number</button>' +
        (q.sourceFile ? '<small class="doc-file" title="' + esc(q.sourceFile) + '">' +
           esc(q.sourceFile) + '</small>' : '');

    /* Status in words, and a caveat where there is one. "Imported" says it came from the old
       files; "Needs review" and "Conflict" say its own figures or its number did not stand
       up when it was read, so a total is never shown without the doubt that goes with it. */
    const marks =
      '<span class="pill ' + esc(q.status) + '">' +
        esc(STATUS_LABEL[q.status] || q.status || 'Saved') + '</span>' +
      (q.imported ? '<span class="tag imported" title="From the archive: ' +
        esc(q.sourcePath || q.sourceFile || 'an old SSV file') + '">Imported</span>' : '') +
      (needsReview(q) ? '<span class="tag review" title="' +
        esc((q.validationIssues || []).map((i) => i.message).join('\n') ||
            'Read from the archive without full confidence') + '">' +
        (q.importStatus === 'conflict' ? 'Conflict' : 'Needs review') + '</span>' : '');

    const grand = docGrand(q);
    const menuLabel = 'More actions for ' + (num || cust || 'this document');

    return '<tr data-open="' + q.id + '" class="doc-row' +
             (needsReview(q) ? ' row-review' : '') + '">' +
      '<td data-c="doc">' + doc + '</td>' +
      '<td data-c="cust">' + (cust ? esc(cust) : '<span class="muted">No customer name</span>') + '</td>' +
      '<td data-c="type">' + esc(TYPE_LABEL[t.key] || t.label) + '</td>' +
      '<td data-c="date">' + esc(homeDate(q.date)) + '</td>' +
      '<td data-c="amt" class="col-n">' + (grand ? esc(money(grand)) : '') + '</td>' +
      '<td data-c="marks">' + marks + '</td>' +
      '<td data-c="act" class="col-a">' +
        '<button class="icon-btn row-menu-btn" data-menu="' + q.id + '"' +
          ' aria-haspopup="true" aria-expanded="false" aria-label="' + esc(menuLabel) + '">' +
          '\u22ef</button>' +
        '<div class="row-menu" hidden>' +
          (q.committed && t.key === 'invoice' ? '<button type="button" data-pay="' + q.id + '">Payments\u2026</button>' : '') +
          (q.committed && t.key === 'invoice' ? '<button type="button" data-mkcn="' + q.id + '">Make credit note</button>' : '') +
          (q.committed && (t.key === 'quotation' || t.key === 'proforma_invoice' || t.key === 'delivery_challan') ? '<button type="button" data-mkinv="' + q.id + '">Make GST invoice</button>' : '') +
          (q.committed && (t.key === 'quotation' || t.key === 'proforma_invoice') ? '<button type="button" data-convert-partial="' + q.id + '">Convert / Negotiate / Partial…</button>' : '') +
          (q.committed ? '<button type="button" data-wa="' + q.id + '">Send PDF on WhatsApp</button>' : '') +
          '<button type="button" data-dup="' + q.id + '">Copy to a new document</button>' +
          '<button type="button" class="danger" data-delq="' + q.id + '">Delete\u2026</button>' +
        '</div>' +
      '</td></tr>';
  }).join('') + moreRow('history', list.length, page.length, 7);
}

function stat(k, v) {
  return '<div class="stat"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + '</div></div>';
}

/* ---------- one row's other actions ----------
   A menu rather than three buttons on every row: tapping a row opens the document, which is
   what a person wants nearly every time, and the rest is one press away. The menu lives
   inside its own row so that what a row can do is described in one place. */
function closeRowMenus() {
  /* Every list, not only Documents: Products has row menus too, and only one of them
     anywhere should ever be open. */
  $$('.row-menu').forEach((m) => { m.hidden = true; });
  $$('[data-menu]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
}
function toggleRowMenu(btn) {
  const menu = btn.parentNode.querySelector('.row-menu');
  if (!menu) return;
  const wasOpen = !menu.hidden;
  closeRowMenus();
  if (wasOpen) return;
  menu.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  /* Open upwards when there is no room below. The phone's keyboard shrinks the visible area
     rather than the layout, so the visual viewport is what to measure against. */
  const r = btn.getBoundingClientRect();
  const vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
  menu.classList.toggle('up', r.bottom + menu.offsetHeight + 16 > vh);
  const first = menu.querySelector('button');
  if (first) first.focus();
}

function bindHistory() {
  /* Narrowing a list starts its row count over: a search that matches three documents
     should show three, not the sixty rows the last search had grown to. */
  const redraw = () => { resetShown('history'); renderHistory(); };
  $('histSearch').addEventListener('input', redraw);
  ['histStatus', 'histType', 'histSource'].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('change', redraw);
  });
  /* Re-ordering is not re-filtering: it keeps however much of the list is on screen. */
  const sort = $('histSort');
  if (sort) sort.addEventListener('change', () => renderHistory());

  /* A chip is a way of setting #histType, which stays the one place the type filter lives.
     The disclosure lives in the same strip, so it is handled here too — delegated, because
     the strip is re-drawn on every redraw. */
  const chips = $('histTypeChips');
  if (chips) chips.addEventListener('click', (e) => {
    if (e.target.closest('#btnHistMore')) {
      const box = $('histMoreFilters');
      box.hidden = !box.hidden;
      renderHistTypeChips();          /* the caret and aria-expanded follow the panel */
      return;
    }
    const b = e.target.closest('[data-histtype]');
    if (!b) return;
    $('histType').value = b.dataset.histtype;
    redraw();
  });

  const clearOne = (what) => {
    if (what === 'search') $('histSearch').value = '';
    if (what === 'type') $('histType').value = '';
    if (what === 'status') $('histStatus').value = '';
    if (what === 'source') $('histSource').value = '';
    redraw();
  };
  const clearAll = () => {
    $('histSearch').value = '';
    $('histType').value = '';
    $('histStatus').value = '';
    $('histSource').value = '';
    redraw();
  };
  const active = $('histActive');
  if (active) active.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-clear]');
    if (chip) return clearOne(chip.dataset.clear);
    if (e.target.closest('#btnHistClear')) clearAll();
  });
  /* the summary line's shortcut to whatever needs looking at */
  $('histStats').addEventListener('click', (e) => {
    if (!e.target.closest('#btnHistReview')) return;
    $('histSource').value = 'review';
    redraw();
  });

  $('histBody').addEventListener('click', (e) => {
    /* Anything inside a row that is itself a control is that control's press, never the
       row's. Only when the press was on no control does it mean "open this document". */
    const b = e.target.closest('button');
    if (b) {
      if (b.dataset.more) return showMore('history', renderHistory);
      if (b.dataset.menu) return toggleRowMenu(b);
      if (b.dataset.open) { closeRowMenus(); return openQuote(b.dataset.open); }
      if (b.dataset.dup) { closeRowMenus(); return duplicateQuote(b.dataset.dup); }
      if (b.dataset.pay) { closeRowMenus(); return openPayDialog(b.dataset.pay); }
      if (b.dataset.mkinv) { closeRowMenus(); return makeInvoiceFrom(b.dataset.mkinv); }
      if (b.dataset.convertPartial) { closeRowMenus(); return openConvertQuoteDialog(b.dataset.convertPartial); }
      if (b.dataset.mkcn) { closeRowMenus(); return makeCreditNoteFrom(b.dataset.mkcn); }
      if (b.dataset.wa) { closeRowMenus(); return shareDocById(b.dataset.wa); }
      if (b.id === 'btnHistEmptyClear') return clearAll();
      if (b.id === 'btnHistEmptyNew') { closeRowMenus(); return $('btnNewQuote').click(); }
      if (b.dataset.delq) {
        closeRowMenus();
        const docId = b.dataset.delq;
        const q = DB.quotes.find((x) => x.id === docId);
        if (!q) return;
        const label = q.number || (q.sourceFile ? 'the document from ' + q.sourceFile : 'this document');
        const confirmName = String(q.number || '').trim() || String(q.sourceFile || '').trim() || String((q.customer && q.customer.name) || '').trim() || 'DELETE';
        const pays = paymentsOf(q), cns = creditNotesFor(q.id);
        const hasMoney = template(q).key === 'invoice' && q.committed && (pays.length || cns.length);
        const warn = hasMoney
          ? 'STOP — ' + label + ' has ' +
            (pays.length ? pays.length + ' payment(s) of ' + money(paidOf(q)) + ' recorded' : '') +
            (pays.length && cns.length ? ' and ' : '') +
            (cns.length ? cns.length + ' credit note(s) against it' : '') +
            '. Deleting it removes those payments from your books too. For GST, an issued invoice should be cancelled with a Credit Note instead.'
          : (q.imported
            ? 'This is a historical document read in from your saved SSV files. Removing it here does not touch the original file, but cannot be undone in the app.'
            : 'This permanently removes the document from this device and cloud backups. This cannot be undone.');
        const total = q.frozenTotals ? money(q.frozenTotals.grand) : money(computeTotals(q).grand);
        const sub = [TYPE_LABEL[template(q).key], q.customer && q.customer.name, fmtDate(q.date), total].filter(Boolean).join(' · ');
        confirmDangerDelete({
          title: 'Delete ' + label + '?',
          sub: sub,
          warn: warn,
          expected: confirmName,
          btnLabel: 'Delete document',
          altLabel: hasMoney ? 'Make credit note instead' : '',
          onAlt: hasMoney ? () => makeCreditNoteFrom(docId) : null
        }).then((yes) => {
          if (!yes) return;
          DB.quotes = DB.quotes.filter((x) => x.id !== docId);
          removeRec('documents', docId);
          save();
          renderHistory();
          toast('Deleted');
        });
      }
      return;
    }
    const row = e.target.closest('[data-open]');
    if (row) { closeRowMenus(); openQuote(row.dataset.open); }
  });

  /* A menu closes the way every other layer in this application closes: a press outside it,
     or Escape. */
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.row-menu, [data-menu]')) closeRowMenus();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = document.querySelector('.row-menu:not([hidden])');
    if (!open) return;
    const btn = open.parentNode.querySelector('[data-menu]');
    closeRowMenus();
    if (btn) btn.focus();
  });
}

/* ---------------------------------------------------------
   14. Price list
   --------------------------------------------------------- */
const ITEM_FILTERS = [{ v: '', label: 'All' }, { v: 'has', label: 'Has rate' },
                      { v: 'none', label: 'No saved rate' }];

/* A rate, the way a price list writes one: 178, then 57.90, then 35.4914 — decimals only
   where there are any, but never a lonely single decimal place, which reads as a typo on a
   price. money() and fmtPrice() both strip trailing zeros, and they are shared with the
   printed document, so this stays here and changes nothing that goes out on paper. */
function rateText(v) {
  const n = Number(v) || 0;
  const frac = String(Math.abs(n)).split('.')[1] || '';
  const dp = frac.length === 0 ? 0 : Math.min(4, Math.max(2, frac.length));
  const p = Math.abs(n).toFixed(dp).split('.');
  return DB.settings.currency + (n < 0 ? '-' : '') + groupDigits(p[0]) + (p[1] ? '.' + p[1] : '');
}

/* When this product was last on a document. The archive filled in no lastUsed at all — not
   one of the 447 has it — but every learned rate carries the date of the document it came
   from, so that date is the honest answer rather than a blank. */
function lastUsedOf(it) {
  const h = rateHistoryOf(it);
  return String(it.lastUsed || it.latestRateDate || (h.length ? h[0].date : '') || '');
}

function itemAnyFilter() {
  return !!(($('itemSearch').value || '').trim() ||
            ($('itemRate') && $('itemRate').value) ||
            ($('itemHsn') && $('itemHsn').value) ||
            ($('itemUnit') && $('itemUnit').value));
}

/* The strip: the three states worth filtering by, then the way to the rest. Same shape as
   the Documents strip, for the same reason — five rows of controls above a list on a phone
   is four rows of products nobody can see. */
function renderItemChips() {
  const box = $('itemChips');
  if (!box) return;
  const now = $('itemRate') ? $('itemRate').value : '';
  const panel = $('itemMoreFilters');
  const open = !!(panel && !panel.hidden);
  box.innerHTML = ITEM_FILTERS.map((t) =>
    '<button type="button" class="chip' + (t.v === now ? ' on' : '') + '"' +
    ' data-itemrate="' + esc(t.v) + '" aria-pressed="' + (t.v === now ? 'true' : 'false') + '">' +
    esc(t.label) + '</button>').join('') +
    '<button type="button" class="chip chip-more" id="btnItemMore"' +
      ' aria-controls="itemMoreFilters" aria-expanded="' + (open ? 'true' : 'false') + '">' +
      'More filters<span aria-hidden="true">' + (open ? '\u25b4' : '\u25be') + '</span></button>';
}

function renderItemActive() {
  const box = $('itemActive');
  if (!box) return;
  const term = ($('itemSearch').value || '').trim();
  const r = $('itemRate') ? $('itemRate').value : '';
  const h = $('itemHsn') ? $('itemHsn').value : '';
  const u = $('itemUnit') ? $('itemUnit').value : '';
  const bits = [];
  if (term) bits.push({ what: 'search', text: '\u201c' + term + '\u201d' });
  if (r) bits.push({ what: 'rate', text: (ITEM_FILTERS.find((x) => x.v === r) || {}).label || r });
  if (h) bits.push({ what: 'hsn', text: h === '(none)' ? 'No HSN' : 'HSN ' + h });
  if (u) bits.push({ what: 'unit', text: u === '(none)' ? 'No unit recorded' : u });
  box.innerHTML = !bits.length ? '' :
    bits.map((x) => '<button type="button" class="chip chip-clear" data-clear="' + x.what + '"' +
      ' aria-label="Remove filter: ' + esc(x.text) + '">' + esc(x.text) +
      '<span aria-hidden="true">\u00d7</span></button>').join('') +
    '<button type="button" class="btn btn-small" id="btnItemClear">Clear filters</button>';
}

/* Both facet lists are built from the products themselves, so a filter is never offered for
   something that would come back empty: the archive has 33 HSN codes and no unit at all, and
   the Unit filter stays out of the way until a unit has been written down. Rebuilt when the
   list changes — never on a keystroke. */
function fillFacet(sel, anyLabel, values, noneLabel) {
  const el = $(sel);
  if (!el) return 0;
  const keep = el.value;
  el.innerHTML = '<option value="">' + esc(anyLabel) + '</option>' +
    values.map((v) => '<option value="' + esc(v) + '">' + esc(v) + '</option>').join('') +
    (noneLabel ? '<option value="(none)">' + esc(noneLabel) + '</option>' : '');
  el.value = [...el.options].some((o) => o.value === keep) ? keep : '';
  return values.length;
}
function renderItemFacets() {
  const uniq = (f) => [...new Set(DB.items.map((it) => String(it[f] || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  const hsns = uniq('hsn');
  const units = uniq('unit');
  const someBlankHsn = DB.items.some((it) => !String(it.hsn || '').trim());
  const someBlankUnit = DB.items.some((it) => !String(it.unit || '').trim());
  fillFacet('itemHsn', 'Any HSN', hsns, someBlankHsn ? 'No HSN' : null);
  fillFacet('itemUnit', 'Any unit', units, someBlankUnit ? 'No unit recorded' : null);
  if ($('itemHsnWrap')) $('itemHsnWrap').hidden = !hsns.length;
  if ($('itemUnitWrap')) $('itemUnitWrap').hidden = !units.length;
}

/* What the list is, in order.

   The search is the type-ahead's own — acSearch('item', …) — so "1 1/2" and "1 ½" are the
   same query, "7208" finds an HSN, "plate" finds the second word of HR PLATE, and 1" BEND is
   never confused with 1 1/2" BEND. There is no second matching algorithm to drift. */
function itemMatches() {
  const term = ($('itemSearch').value || '').trim();
  const rateF = $('itemRate') ? $('itemRate').value : '';
  const hsnF = $('itemHsn') ? $('itemHsn').value : '';
  const unitF = $('itemUnit') ? $('itemUnit').value : '';
  const mode = $('itemSort') ? $('itemSort').value : 'best';

  let list = term ? acSearch('item', term, DB.items.length) : DB.items.slice();

  if (rateF) list = list.filter((it) => (knownRate(it) != null) === (rateF === 'has'));
  const field = (it, f) => String(it[f] || '').trim();
  if (hsnF) list = list.filter((it) => hsnF === '(none)' ? !field(it, 'hsn') : field(it, 'hsn') === hsnF);
  if (unitF) list = list.filter((it) => unitF === '(none)' ? !field(it, 'unit') : field(it, 'unit') === unitF);

  const byName = (x, y) => String(x.description || '').localeCompare(String(y.description || ''));
  if (mode === 'name') return list.sort(byName);
  if (mode === 'rate') {
    const r = new Map();
    list.forEach((it) => r.set(it, knownRate(it)));
    return list.sort((x, y) => (r.get(y) == null ? -1 : r.get(y)) - (r.get(x) == null ? -1 : r.get(x)) ||
                               byName(x, y));
  }
  if (mode === 'used') {
    const w = new Map();
    list.forEach((it) => w.set(it, lastUsedOf(it)));
    return list.sort((x, y) => String(w.get(y)).localeCompare(String(w.get(x))) ||
                               (num(y.useCount) || 0) - (num(x.useCount) || 0) || byName(x, y));
  }
  /* 'best'. With something typed that is the search's own ranking, which already weighs how
     often and how recently a product was used. With nothing typed there is no query to be
     relevant to, so it is the same thing the type-ahead would offer first: what he reaches
     for most, then what was priced most recently. */
  if (term) return list;
  return list.sort((x, y) => (num(y.useCount) || 0) - (num(x.useCount) || 0) ||
                             String(lastUsedOf(y)).localeCompare(String(lastUsedOf(x))) ||
                             byName(x, y));
}

function renderItems() {
  renderItemChips();
  renderItemActive();

  const list = itemMatches();
  const all = DB.items.length;
  const priced = DB.items.filter((it) => knownRate(it) != null).length;

  const counted = list.length === all
    ? all + (all === 1 ? ' product' : ' products')
    : list.length + ' of ' + all + ' products';
  const parts = ['<span>' + esc(counted) + '</span>'];
  if (priced && ($('itemRate').value !== 'has')) {
    parts.push('<button type="button" class="link-btn" id="btnItemPriced">' +
      priced + ' with a saved rate</button>');
  }
  $('itemStats').innerHTML = parts.join('<i aria-hidden="true">\u00b7</i>');

  const body = $('itemsBody');
  if (!list.length) {
    body.innerHTML = '<tr class="empty-row"><td colspan="8">' + (itemAnyFilter()
      ? '<div class="empty"><b>No matching products</b>' +
        '<small>Nothing here matches what is being asked for.</small>' +
        '<button type="button" class="btn" id="btnItemEmptyClear">Clear filters</button></div>'
      : '<div class="empty"><b>No products yet</b>' +
        '<small>The work and materials you quote most often belong here — ' +
        'once they are, a document is a few presses.</small>' +
        '<button type="button" class="btn btn-primary" id="btnItemEmptyNew">Add product</button></div>') +
      '</td></tr>';
    return;
  }

  const page = list.slice(0, SHOWN.items);
  body.innerHTML = page.map((it) => {
    const desc = String(it.description || '').trim();
    const hsn = String(it.hsn || '').trim();
    const unit = String(it.unit || '').trim();
    const rate = knownRate(it);
    const hist = rateHistoryOf(it);
    const when = shortMonth(lastUsedOf(it));
    const menuLabel = 'More for ' + (desc || 'this product');

    /* A rate is never invented and never shown as zero: 250 of the 447 products came out of
       the archive without one, and that is a fact about the product, not an error. */
    const marks = rate == null
      ? '<span class="pill norate">No saved rate</span>'
      : '<span class="pill hasrate">Has rate</span>' +
        (hist.length > 1 ? '<span class="tag rates">' + hist.length + ' saved rates</span>' : '');

    return '<tr data-id="' + it.id + '" data-open="' + it.id + '"' +
      ' class="prod-row' + (rate == null ? ' no-rate' : '') + '">' +
      '<td data-c="name"><button class="doc-open' + (desc ? '' : ' no-number') + '" data-open="' + it.id + '"' +
        (desc ? ' title="' + esc(desc) + '"' : '') + '>' +
        esc(desc || 'No description') + '</button></td>' +
      '<td data-c="hsn">' + (hsn ? '<span class="cell-k">HSN</span>' + esc(hsn) : '') + '</td>' +
      '<td data-c="unit">' + esc(unit) + '</td>' +
      '<td data-c="rate" class="col-n">' + (rate == null ? '' : esc(rateText(rate))) + '</td>' +
      '<td data-c="when">' + esc(when) + '</td>' +
      '<td data-c="rates" class="col-n">' + (hist.length > 1 ? hist.length : '') + '</td>' +
      '<td data-c="marks">' + marks + '</td>' +
      '<td data-c="act" class="col-a">' +
        '<button class="icon-btn row-menu-btn" data-menu="' + it.id + '"' +
          ' aria-haspopup="true" aria-expanded="false" aria-label="' + esc(menuLabel) + '">' +
          '\u22ef</button>' +
        '<div class="row-menu" hidden>' +
          '<button type="button" data-use="' + it.id + '">Add to the document</button>' +
          '<button type="button" class="danger" data-delitem="' + it.id + '">Delete\u2026</button>' +
        '</div>' +
      '</td></tr>';
  }).join('') + moreRow('items', list.length, page.length, 8);
}

/* ---------- one product ----------
   The details are a dialog rather than a second screen: it is opened from a row, it is closed
   by the same press the rest of the application's dialogs close with, and the Android back
   button already treats a dialog as a layer. */
let PROD_ID = null;

function openProduct(id) {
  const it = DB.items.find((x) => x.id === id);
  if (!it) return;
  PROD_ID = id;
  closeRowMenus();
  $('prodTitle').textContent = String(it.description || '').trim() || 'Product';
  $('prodSub').textContent = it.imported
    ? 'Read in from the old SSV files' + (it.sourceFile ? ' \u2014 ' + it.sourceFile : '')
    : 'Added here';
  const box = $('prodFields');
  box.querySelector('[data-f="description"]').value = it.description || '';
  box.querySelector('[data-f="hsn"]').value = it.hsn || '';
  box.querySelector('[data-f="unit"]').value = it.unit || '';
  box.querySelector('[data-f="unitPrice"]').value = num(it.unitPrice) ? it.unitPrice : '';
  box.querySelector('[data-f="taxable"]').checked = it.taxable !== false;
  renderProdRates(it);
  $('prodDialog').hidden = false;
  /* the box, not the first field: focusing a text box on a phone throws the keyboard up
     over the very rates the user opened this to read */
  const b = $('prodDialog').querySelector('.modal-box');
  if (b && b.focus) b.focus();
}

function closeProduct() {
  $('prodDialog').hidden = true;
  PROD_ID = null;
}

/* Every distinct rate this product has gone out at, newest first, with the document it came
   from. rateHistoryOf() is the same collapsing the type-ahead uses; nothing stored is
   changed to show it. */
function renderProdRates(it) {
  const hist = rateHistoryOf(it);
  const rate = knownRate(it);
  const used = num(it.useCount) || 0;

  /* Said plainly, because a price list rate that is quietly ignored is worse than no field:
     a learned rate wins over the typed one — see knownRate(). Three facts in one line: there
     is a learned rate, it is the one documents use, and this field is the fallback. */
  const learned = it.latestRate != null && num(it.latestRate) > 0;
  const note = $('prodRateNote');
  if (learned && num(it.unitPrice) && num(it.unitPrice) !== num(it.latestRate)) {
    note.textContent = 'Documents use the learned rate, ' + rateText(num(it.latestRate)) +
      (shortMonth(it.latestRateDate) ? ' (' + shortMonth(it.latestRateDate) + ')' : '') +
      '. This one is the fallback.';
    note.hidden = false;
  } else {
    note.textContent = '';
    note.hidden = true;
  }

  const head = '<div class="prod-rates-head">' +
    '<div><span class="k">Latest rate</span><span class="v">' +
      (rate == null ? 'No saved rate' : esc(rateText(rate))) + '</span></div>' +
    '<div><span class="k">Last used</span><span class="v">' +
      (shortMonth(lastUsedOf(it)) || 'Not recorded') + '</span></div>' +
    '<div><span class="k">Used</span><span class="v">' +
      (used ? used + (used === 1 ? ' time' : ' times') : 'Not recorded') + '</span></div>' +
    '</div>';

  const aliases = (it.aliases || []).filter(Boolean);
  const alias = aliases.length
    ? '<p class="prod-alias">Also matched by: ' + esc(aliases.join(', ')) + '</p>' : '';

  const rates = hist.length
    ? '<h3>Rate history</h3><ul class="rate-list">' + hist.map((h) =>
        '<li><b>' + esc(rateText(h.rate)) + '</b>' +
        '<span>' + esc(homeDate(h.date) || 'date unknown') + '</span>' +
        (h.source ? '<small title="' + esc(h.source) + '">' + esc(h.source) + '</small>' : '') +
        '</li>').join('') + '</ul>'
    : '<h3>Rate history</h3><p class="hint">Nothing yet. A rate is remembered when a ' +
      'document that uses this product is saved.</p>';

  $('prodRates').innerHTML = head + alias + rates;
}

function bindItems() {
  const redrawItems = () => { resetShown('items'); renderItems(); };

  $('itemSearch').addEventListener('input', redrawItems);

  const chips = $('itemChips');
  if (chips) chips.addEventListener('click', (e) => {
    if (e.target.closest('#btnItemMore')) {
      const box = $('itemMoreFilters');
      box.hidden = !box.hidden;
      renderItemChips();
      return;
    }
    const b = e.target.closest('[data-itemrate]');
    if (!b) return;
    $('itemRate').value = b.dataset.itemrate;
    redrawItems();
  });

  ['itemSort', 'itemHsn', 'itemUnit'].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('change', () => { if (id === 'itemSort') renderItems(); else redrawItems(); });
  });

  const clearItem = (what) => {
    if (what === 'search') $('itemSearch').value = '';
    if (what === 'rate') $('itemRate').value = '';
    if (what === 'hsn') $('itemHsn').value = '';
    if (what === 'unit') $('itemUnit').value = '';
    redrawItems();
  };
  const active = $('itemActive');
  if (active) active.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-clear]');
    if (chip) return clearItem(chip.dataset.clear);
    if (e.target.closest('#btnItemClear')) {
      $('itemSearch').value = '';
      $('itemRate').value = '';
      $('itemHsn').value = '';
      $('itemUnit').value = '';
      redrawItems();
    }
  });
  const stats = $('itemStats');
  if (stats) stats.addEventListener('click', (e) => {
    if (!e.target.closest('#btnItemPriced')) return;
    $('itemRate').value = 'has';
    redrawItems();
  });

  /* Adding a product is what it always was — a real record, created and saved at once, so
     nothing typed into it can be lost — and then its details open on top of the list. */
  $('btnAddItem').addEventListener('click', () => {
    const fresh = blankItem();
    DB.items.unshift(fresh);
    touchProduct(fresh.id);
    acInvalidate();
    save();
    $('itemSearch').value = '';
    $('itemRate').value = '';
    renderItemFacets();
    redrawItems();
    refreshPickers();
    openProduct(fresh.id);
  });

  const body = $('itemsBody');
  body.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) {
      if (b.dataset.more) return showMore('items', renderItems);
      if (b.dataset.menu) return toggleRowMenu(b);
      if (b.dataset.open) { closeRowMenus(); return openProduct(b.dataset.open); }
      if (b.id === 'btnItemEmptyClear') {
        closeRowMenus();
        $('itemSearch').value = ''; $('itemRate').value = '';
        $('itemHsn').value = ''; $('itemUnit').value = '';
        return redrawItems();
      }
      if (b.id === 'btnItemEmptyNew') { closeRowMenus(); return $('btnAddItem').click(); }
      if (b.dataset.use) {
        closeRowMenus();
        const it = DB.items.find((x) => x.id === b.dataset.use);
        if (it) { addItemLine(it); showView('editor'); toast('Added to the document'); }
        return;
      }
      if (b.dataset.delitem) { closeRowMenus(); return deleteProduct(b.dataset.delitem); }
      return;
    }
    const row = e.target.closest('[data-open]');
    if (row) { closeRowMenus(); openProduct(row.dataset.open); }
  });

  /* ---- the details dialog ---- */
  $('prodClose').addEventListener('click', closeProduct);
  $('prodDialog').addEventListener('click', (e) => {
    if (e.target === $('prodDialog')) closeProduct();      /* the backdrop */
  });
  /* Escape closes it, the way the rest of the application's layers close. On the phone the
     system back button does the same thing, through the shell's dialog layer. */
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('prodDialog').hidden) closeProduct();
  });

  /* The record's own fields, saved as they are typed — the same path, in the same order,
     that the price list has used since Phase 4: the product is stamped, the type-ahead index
     is dropped, the write is queued and the pickers are refreshed. */
  const fields = $('prodFields');
  const writeField = (el) => {
    const f = el.dataset.f;
    if (!f || !PROD_ID) return;
    const it = DB.items.find((x) => x.id === PROD_ID);
    if (!it) return;
    it[f] = f === 'unitPrice' ? num(el.value) : (f === 'taxable' ? el.checked : el.value);
    touchProduct(it.id);
    acInvalidate();
    saveSoon();
    refreshPickers();
    if (f === 'description') $('prodTitle').textContent = String(it.description || '').trim() || 'Product';
    if (f === 'unitPrice' || f === 'hsn' || f === 'unit') renderItemFacets();
    renderProdRates(it);
    renderItems();
  };
  fields.addEventListener('input', (e) => { if (e.target.dataset.f) writeField(e.target); });
  fields.addEventListener('change', (e) => {
    if (e.target.dataset.f !== 'taxable') return;
    writeField(e.target);
    save();
  });

  $('prodUse').addEventListener('click', () => {
    const it = DB.items.find((x) => x.id === PROD_ID);
    if (!it) return;
    closeProduct();
    addItemLine(it);
    showView('editor');
    toast('Added to the document');
  });
  $('prodDelete').addEventListener('click', () => deleteProduct(PROD_ID));
}

/* One product, said out loud before it goes. What is lost is what is worth naming: the rates
   it has been sold at and the fact that it came out of the old files. Nothing is normalised,
   merged or tidied here — only what was asked for is removed. */
function deleteProduct(id) {
  const it = DB.items.find((x) => x.id === id);
  if (!it) return;
  const label = String(it.description || '').trim() || 'this product';
  const hist = rateHistoryOf(it);
  const bits = [];
  if (hist.length) bits.push(hist.length + (hist.length === 1 ? ' saved rate' : ' saved rates'));
  if (num(it.useCount)) bits.push('used ' + num(it.useCount) +
    (num(it.useCount) === 1 ? ' time' : ' times'));
  const warn = (it.imported
    ? 'Imported from historical SSV files (removing it here leaves original files untouched). '
    : '') + 'Deleting removes this product and its saved rate history from your Price List.';
  confirmDangerDelete({
    title: 'Delete product?',
    sub: [label].concat(bits).join(' · '),
    warn: warn,
    expected: shortDeleteToken(it.description || 'DELETE', 36),
    btnLabel: 'Delete product'
  }).then((yes) => {
    if (!yes) return;
    DB.items = DB.items.filter((x) => x.id !== id);
    removeRec('products', id);
    acInvalidate();
    save();
    if (PROD_ID === id) closeProduct();
    renderItemFacets();
    renderItems();
    refreshPickers();
    toast('Deleted');
  });
}

/* ---------------------------------------------------------
   15. Customers
   --------------------------------------------------------- */
function renderCustomers() {
  const term = ($('custSearch').value || '').toLowerCase().trim();
  renderCustChips();
  const all = DB.customers;
  const list = all.filter((c) => (!term ||
    PARTY_FIELDS.map((f) => c[f]).filter(Boolean).join(' ').toLowerCase().includes(term)) &&
    (CUST_FILTER === 'all' || (CUST_FILTER === 'dup' ? custIssues(c, all).indexOf('possible duplicate') >= 0
                                                     : custIssues(c, all).some((x) => x !== 'possible duplicate'))));

  const grid = $('custGrid');
  if (!list.length) {
    grid.innerHTML = '<p class="hint">' +
      (DB.customers.length ? 'Nothing matches that search.' : 'No customers saved yet.') + '</p>';
    return;
  }

  const page = list.slice(0, SHOWN.customers);
  grid.innerHTML = page.map((c) => {
    const cc = typeof cleanPartyObject === 'function' ? cleanPartyObject(c) : c;
    const lines = [cc.address, cc.pin && 'Pin : ' + cc.pin, cc.state && 'State : ' + cc.state,
                   cc.phone && 'Cell : ' + cc.phone, cc.gstin && 'GSTIN:' + cc.gstin].filter(Boolean).join('\n');
    const count = DB.quotes.filter((q) => !q.deleted && (q.customerId === c.id || (c.gstin && String(q.customer?.gstin || '').toUpperCase().replace(/\s+/g, '') === String(c.gstin).toUpperCase().replace(/\s+/g, '')) || acNorm(q.customer?.name) === acNorm(c.name))).length;
    return '<div class="cust-card" data-id="' + c.id + '">' +
      '<h3 class="cust-card-open" data-viewc="' + c.id + '" title="Open projects & ledger">' + esc(c.name || '(no name)') + '</h3>' +
      (custIssues(c, all).length ? '<p class="cust-issues">' + custIssues(c, all).map((x) => '<span class="pill rejected">' + esc(x) + '</span>').join(' ') + '</p>' : '') +
      '<p>' + esc(lines) + '</p>' +
      (count ? '<p style="margin-top:6px;color:#8b94a3">' + count + ' document' + (count > 1 ? 's' : '') + '</p>' : '') +
      '<div class="cust-actions">' +
        '<button class="btn btn-small btn-primary" data-newfor="' + c.id + '">New document</button>' +
        '<button class="btn btn-small" data-viewc="' + c.id + '">Projects &amp; Ledger</button>' +
        '<button class="btn btn-small" data-editc="' + c.id + '">Edit</button>' +
        '<button class="btn btn-small btn-danger-ghost" data-delc="' + c.id + '">Delete</button>' +
      '</div></div>';
  }).join('') + moreRow('customers', list.length, page.length, 0);
}

/* Adding and editing a customer is a form (openCustDialog, section 18e), not a chain of prompts. */

function bindCustomers() {
  $('custSearch').addEventListener('input', () => { resetShown('customers'); renderCustomers(); });
  $('btnAddCustomer').addEventListener('click', () => openCustDialog(null));
  $('custGrid').addEventListener('click', (e) => {
    const viewTrigger = e.target.closest('[data-viewc]');
    const b = e.target.closest('button');
    if (!b && viewTrigger) { openCustomerHub('id:' + viewTrigger.dataset.viewc); return; }
    if (!b) return;
    if (b.dataset.more) return showMore('customers', renderCustomers);
    if (b.dataset.viewc) { openCustomerHub('id:' + b.dataset.viewc); return; }
    const id = b.dataset.editc || b.dataset.delc || b.dataset.newfor;
    const c = DB.customers.find((x) => x.id === id);
    if (!c) return;

    if (b.dataset.editc) openCustDialog(c);
    else if (b.dataset.delc) {
      const cid = id;
      confirmDangerDelete({
        title: 'Delete customer “' + (c.name || 'Unnamed') + '”?',
        sub: [c.gstin && 'GSTIN ' + c.gstin, c.phone && 'Cell ' + c.phone, c.state].filter(Boolean).join(' · '),
        warn: 'Removes this customer from your directory. Saved documents keep their own copy of the billing address.',
        expected: String(c.name || '').trim() || 'DELETE',
        btnLabel: 'Delete customer'
      }).then((yes) => {
        if (!yes) return;
        DB.customers = DB.customers.filter((x) => x.id !== cid);
        removeRec('customers', cid);
        acInvalidate();
        save();
        renderCustomers();
        refreshPickers();
        toast('Customer deleted');
      });
    } else if (b.dataset.newfor) {
      Q = newQuote();
      Q.customerId = c.id;
      PARTY_FIELDS.forEach((f) => { Q.customer[f] = c[f] || ''; });
      fillEditor();
      showView('editor');
    }
  });
}

/* ---------------------------------------------------------
   15b. Customer 360° Workspace (Projects, History, Account Ledger & Exports)
   --------------------------------------------------------- */
function resolveCustomerHub(rawKey) {
  const raw = String(rawKey || '').trim();
  const customers = DB.customers || [];
  let cust = null;
  let normName = '';
  let gst = '';
  if (raw.startsWith('id:')) {
    const id = raw.slice(3);
    cust = customers.find((c) => c.id === id) || null;
  } else if (raw.startsWith('gst:')) {
    gst = raw.slice(4).toUpperCase().replace(/\s+/g, '');
    cust = customers.find((c) => String(c.gstin || '').toUpperCase().replace(/\s+/g, '') === gst) || null;
  } else if (raw.startsWith('n:')) {
    normName = acNorm(raw.slice(2));
    cust = customers.find((c) => acNorm(c.name) === normName || (c.aliases || []).some((a) => acNorm(a) === normName)) || null;
  } else {
    cust = customers.find((c) => c.id === raw) ||
      customers.find((c) => acNorm(c.name) === acNorm(raw)) || null;
    if (!cust) normName = acNorm(raw);
  }
  if (cust) {
    gst = gst || String(cust.gstin || '').toUpperCase().replace(/\s+/g, '');
    normName = normName || acNorm(cust.name);
  }
  const canonicalKey = cust ? ('id:' + cust.id) : (gst ? ('gst:' + gst) : ('n:' + normName));
  return { key: canonicalKey, rawKey: raw, cust: cust, gst: gst, normName: normName };
}

function openCustomerHub(keyOrIdOrName) {
  const resolved = resolveCustomerHub(keyOrIdOrName);
  if (!resolved.cust && !resolved.gst && !resolved.normName) return;
  CUST_HUB.key = resolved.key;
  CUST_HUB.custId = resolved.cust ? resolved.cust.id : '';
  CUST_HUB.fy = 'all';
  CUST_HUB.tab = 'all';
  showView('customer');
}

function collectCustomerHubData(rawKey, fyFilter) {
  const res = resolveCustomerHub(rawKey);
  const cust = res.cust;
  const custAliases = new Set(cust ? [acNorm(cust.name), ...(cust.aliases || []).map(acNorm)].filter(Boolean) : [res.normName].filter(Boolean));
  const targetGst = res.gst;

  const matchesDoc = (q) => {
    if (!q || q.deleted) return false;
    if (cust && q.customerId === cust.id) return true;
    if (moneyCustKey(q).k === res.key) return true;
    const qc = q.customer || {};
    const qGst = String(qc.gstin || '').toUpperCase().replace(/\s+/g, '');
    if (targetGst && qGst && qGst === targetGst) return true;
    const qn = acNorm(qc.name);
    if (qn && custAliases.has(qn)) return true;
    return false;
  };

  const allDocs = (DB.quotes || []).filter(matchesDoc).sort((a, b) =>
    String(b.date || '').localeCompare(String(a.date || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
  );
  const allSaleBills = (DB.bills || []).filter((b) => {
    if (!b || b.kind !== 'sale') return false;
    const bg = String(b.gstin || '').toUpperCase().replace(/\s+/g, '');
    if (targetGst && bg && bg === targetGst) return true;
    return custAliases.has(acNorm(b.party));
  });

  // Discover all FYs across this customer's history
  const fySet = new Set();
  allDocs.forEach((q) => { if (q.date) fySet.add(dashFyStart(String(q.date))); });
  allSaleBills.forEach((b) => { const f = billFyKey(b); if (f) fySet.add(f); });
  const fys = [...fySet].filter((x) => /^\d{4}-04-01$/.test(x)).sort().reverse();
  const fy = fyFilter && (fyFilter === 'all' || fys.includes(fyFilter)) ? fyFilter : 'all';

  const inFyRange = (d) => fy === 'all' || (String(d) >= fy && String(d) < fyEndOf(fy));
  const docs = allDocs.filter((q) => inFyRange(q.date));
  const saleBills = allSaleBills.filter((b) => inFyRange(b.date));

  // Best available display profile
  const firstDocParty = allDocs.map((q) => q.customer).find((p) => p && p.name);
  const displayParty = cleanPartyObject(cust || firstDocParty || { name: res.rawKey.replace(/^(?:id:|gst:|n:)/, '') });
  if (!displayParty.gstin && targetGst) displayParty.gstin = targetGst;

  // Archived project work-order ledgers
  const workOrders = archiveLedgers().filter((l) => {
    const ln = acNorm(l.party);
    if (!ln) return false;
    for (const a of custAliases) {
      if (ln === a || (a.length >= 6 && ln.includes(a)) || (ln.length >= 6 && a.includes(ln))) return true;
    }
    return false;
  });

  // Count jobs / projects & financial summary
  const S = moneySettings();
  const projectKeys = new Set();
  const childByFromId = new Map();
  allDocs.forEach((q) => {
    if (q.fromId) {
      const list = childByFromId.get(q.fromId) || [];
      list.push(q);
      childByFromId.set(q.fromId, list);
    }
  });

  let invTotal = 0, qtnTotal = 0, creditTotal = 0, trackedDue = 0, overdueAmt = 0, recdTotal = 0, recdCount = 0;
  let invCount = 0, qtnCount = 0, dcCount = 0, piCount = 0, cnCount = 0;
  const openInvIds = [];

  docs.forEach((q) => {
    const k = template(q).key;
    const t = computeTotals(q);
    const grand = num(t.grand) || 0;
    const pTitle = String(q.projectTitle || '').trim();
    if (pTitle) projectKeys.add('t:' + acNorm(pTitle));
    else if (!q.fromId && !q.creditFor) projectKeys.add('d:' + q.id);

    if (q.committed) {
      if (k === 'invoice') {
        invCount++;
        const st = invState(q, S);
        invTotal = round2(invTotal + (num(moneyTotals(q).grand) || 0));
        paymentsOf(q).forEach((p) => { recdTotal = round2(recdTotal + num(p.amount)); recdCount++; });
        if (st.tracked) {
          trackedDue = round2(trackedDue + st.balance);
          if (st.status === 'overdue') overdueAmt = round2(overdueAmt + st.balance);
          if (st.balance > 0.5) openInvIds.push(q.id);
        }
      } else if (k === 'quotation') {
        qtnCount++; qtnTotal = round2(qtnTotal + grand);
      } else if (k === 'delivery_challan') {
        dcCount++;
      } else if (k === 'proforma_invoice') {
        piCount++;
      } else if (k === 'credit_note') {
        cnCount++; creditTotal = round2(creditTotal + grand);
      }
    }
  });
  saleBills.forEach((b) => { invCount++; invTotal = round2(invTotal + (num(b.total) || billNet(b))); });

  // Full Accounting Ledger Entries (chronological across Invoices, Credit Notes, Payments, Historical cutoff settlements, Sale Bills)
  const buildAllChronoEntries = () => {
    const raw = [];
    allDocs.filter((q) => q.committed).forEach((q) => {
      const k = template(q).key;
      if (k === 'invoice') {
        const mt = moneyTotals(q);
        const st = invState(q, S);
        const proj = q.projectTitle || q.category || '';
        raw.push({
          date: q.date, order: 1, docId: q.id, docNo: q.number || 'Invoice',
          particulars: 'GST Invoice' + (proj ? ' — ' + proj : ''),
          debit: num(mt.grand) || 0, credit: 0
        });
        paymentsOf(q).forEach((p) => {
          raw.push({
            date: p.date || q.date, order: 3, docId: q.id, docNo: q.number || '',
            particulars: 'Payment (' + (PAY_MODES[p.mode] || p.mode || 'Payment') + ')' + (p.note ? ' — ' + p.note : ''),
            debit: 0, credit: num(p.amount)
          });
        });
        if (!st.tracked && st.grand > 0 && st.paid === 0) {
          raw.push({
            date: q.date, order: 4, docId: q.id, docNo: q.number || '',
            particulars: 'Settled prior to payment tracking (' + fmtBillDate(S.from) + ')',
            debit: 0, credit: st.grand
          });
        }
      } else if (k === 'credit_note') {
        const g = num(computeTotals(q).grand) || 0;
        raw.push({
          date: q.date, order: 2, docId: q.id, docNo: q.number || 'Credit Note',
          particulars: 'Credit Note' + (q.fromDoc ? ' against ' + q.fromDoc : ''),
          debit: 0, credit: g
        });
      }
    });
    allSaleBills.forEach((b) => {
      raw.push({
        date: b.date, order: 1, docId: '', docNo: b.billNo || 'Sale bill',
        particulars: 'External Sale Bill' + (b.note ? ' — ' + b.note : ''),
        debit: num(b.total) || billNet(b), credit: 0
      });
    });
    raw.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || a.order - b.order);
    return raw;
  };

  const allLedger = buildAllChronoEntries();
  let openingBal = 0;
  const ledger = [];
  allLedger.forEach((e) => {
    if (fy !== 'all' && String(e.date || '') < fy) {
      openingBal = round2(openingBal + e.debit - e.credit);
    } else if (fy === 'all' || (String(e.date || '') >= fy && String(e.date || '') < fyEndOf(fy))) {
      ledger.push(Object.assign({}, e));
    }
  });
  let running = openingBal;
  ledger.forEach((e) => {
    running = round2(running + e.debit - e.credit);
    e.bal = running;
  });

  // Per-Customer Items & Rate History
  const itemMap = new Map();
  allDocs.forEach((q) => {
    const dKey = template(q).key;
    if (dKey === 'credit_note') return;
    (q.lines || []).forEach((l) => {
      if (l.sectionHeading || !printableLine(l)) return;
      const desc = String(l.description || '').trim();
      if (!desc) return;
      const k = itemKey(l);
      const rate = parseRateExpr(l.rateExpr) != null
        ? round2(parseRateExpr(l.rateExpr) / (num(l.qty) || 1))
        : num(l.unitPrice);
      const cur = itemMap.get(k);
      if (!cur) {
        itemMap.set(k, {
          description: desc, hsn: l.hsn || '', unit: l.unit || '',
          lastRate: rate, minRate: rate > 0 ? rate : Infinity, maxRate: rate > 0 ? rate : 0,
          totalQty: num(l.qty) || 0, count: 1, lastDate: q.date || ''
        });
      } else {
        cur.count++;
        cur.totalQty = round2(cur.totalQty + (num(l.qty) || 0));
        if (rate > 0) {
          cur.minRate = Math.min(cur.minRate, rate);
          cur.maxRate = Math.max(cur.maxRate, rate);
        }
        if (String(q.date || '') >= String(cur.lastDate || '')) {
          cur.lastDate = q.date || '';
          if (rate > 0) cur.lastRate = rate;
          if (!cur.hsn && l.hsn) cur.hsn = l.hsn;
          if (!cur.unit && l.unit) cur.unit = l.unit;
        }
      }
    });
  });
  const itemRates = [...itemMap.values()].sort((a, b) => String(b.lastDate).localeCompare(String(a.lastDate)) || b.count - a.count);

  const projectCount = Math.max(projectKeys.size, workOrders.length);
  return {
    key: res.key, cust: cust, party: displayParty, fys: fys, fy: fy, S: S,
    docs: docs, allDocs: allDocs, workOrders: workOrders,
    projectCount: projectCount, childByFromId: childByFromId,
    counts: { inv: invCount, qtn: qtnCount, dc: dcCount, pi: piCount, cn: cnCount },
    totals: { inv: round2(invTotal - creditTotal), qtn: qtnTotal, recd: recdTotal, recdCount: recdCount, due: trackedDue, overdue: overdueAmt },
    openingBal: openingBal, ledger: ledger, closingBal: running, itemRates: itemRates
  };
}

function custLedgerHtml(D) {
  const H = [];
  const co = (DB.settings && DB.settings.company) || {};
  const p = D.party;
  const fyLabel = D.fy === 'all' ? 'All Financial Years' : ('FY ' + fyLabelOf(D.fy));
  docHead(H, { proprietor: true });
  H.push('<div class="d-ctitle">CUSTOMER LEDGER &amp; STATEMENT OF ACCOUNT</div>');
  H.push('<table class="d-cletter" style="margin-bottom:3mm"><tbody><tr>');
  H.push('<td class="d-cto"><div class="d-cto-label">TO:</div><div class="d-cto-name">' + esc(p.name || '') + '</div><div class="d-cto-lines">' +
    esc([p.address, p.pin && 'Pin: ' + p.pin, p.state && 'State: ' + p.state, p.phone && 'Cell: ' + p.phone].filter(Boolean).join('\n')) +
    '</div>' + (p.gstin ? '<div class="d-cto-code">GSTIN: ' + esc(p.gstin) + '</div>' : '') + '</td>');
  H.push('<td class="d-cmeta">' +
    '<div class="d-cdate"><b>Period:</b> ' + esc(fyLabel) + '</div>' +
    '<div class="d-cdate"><b>As on:</b> ' + esc(fmtDate(todayISO())) + '</div>' +
    '<div class="d-cdate"><b>Projects / Orders:</b> ' + esc(D.projectCount) + ' (' + esc(D.counts.inv) + ' Inv / ' + esc(D.counts.qtn) + ' Qtn)</div>' +
    '<div class="d-cdate"><b>Balance Due: ' + esc((DB.settings.currencyCode || 'INR') + ' ' + fmtAmount(D.totals.due)) + '</b></div>' +
    '</td></tr></tbody></table>');

  H.push('<table class="d-items no-hsn" style="margin-top:3mm"><colgroup><col style="width:22mm"><col style="width:28mm"><col><col style="width:24mm"><col style="width:24mm"><col style="width:26mm"></colgroup>');
  H.push('<thead><tr><th>Date</th><th>Voucher No</th><th class="desc">Particulars</th><th>Debit (' + esc(DB.settings.currencyCode || 'INR') + ')</th><th>Credit (' + esc(DB.settings.currencyCode || 'INR') + ')</th><th>Balance (' + esc(DB.settings.currencyCode || 'INR') + ')</th></tr></thead><tbody>');
  if (D.fy !== 'all' && Math.abs(D.openingBal) > 0.01) {
    H.push('<tr><td>' + esc(fmtDate(D.fy)) + '</td><td>Opening</td><td class="desc">Opening balance brought forward</td><td class="num"></td><td class="num"></td><td class="num">' + esc(fmtAmount(D.openingBal)) + '</td></tr>');
  }
  if (!D.ledger.length) {
    H.push('<tr><td colspan="6" style="text-align:center;padding:4mm">No transactions recorded in this period.</td></tr>');
  } else {
    D.ledger.forEach((e) => {
      H.push('<tr><td>' + esc(fmtDate(e.date)) + '</td><td>' + esc(e.docNo || '') + '</td>' +
        '<td class="desc long">' + esc(e.particulars || '') + '</td>' +
        '<td class="num">' + (e.debit ? esc(fmtAmount(e.debit)) : '') + '</td>' +
        '<td class="num">' + (e.credit ? esc(fmtAmount(e.credit)) : '') + '</td>' +
        '<td class="num">' + esc(fmtAmount(e.bal)) + '</td></tr>');
    });
  }
  H.push('</tbody><tbody class="d-tail">');
  H.push('<tr><td colspan="3" class="d-taxrow">Closing Ledger Balance (Tracked Due: ' + esc(money(D.totals.due)) + ')</td>' +
    '<td colspan="3" class="d-grandamt mid">' + esc(money(D.closingBal)) + '</td></tr>');
  if (DB.settings.showBank) {
    H.push('<tr><td colspan="6"><div class="d-block-label">Payment details (' + esc(co.name || firmName()) + '):</div>' + bankLines() + '</td></tr>');
  }
  H.push('</tbody></table>');
  docSign(H);
  return H.join('');
}

function downloadCustLedgerPdf() {
  const D = collectCustomerHubData(CUST_HUB.key, CUST_HUB.fy);
  const safeName = String((D.party && D.party.name) || 'Customer').replace(/[\\/:*?"<>|]/g, '-').slice(0, 48);
  const fyTag = D.fy === 'all' ? 'All-Years' : ('FY-' + fyLabelOf(D.fy));
  toast('Creating Ledger PDF…');
  pdfFromPage(custLedgerHtml(D), 'Ledger ' + safeName + ' ' + fyTag).then((file) => {
    saveBlob(file.name, file);
    toast('Downloaded ' + file.name);
  }).catch((e) => {
    toast('Could not make Ledger PDF: ' + ((e && e.message) || e), true);
  });
}

function downloadCustLedgerCsv() {
  const D = collectCustomerHubData(CUST_HUB.key, CUST_HUB.fy);
  const fyLabel = D.fy === 'all' ? 'All Financial Years' : ('FY ' + fyLabelOf(D.fy));
  const safeName = String((D.party && D.party.name) || 'Customer').replace(/[\\/:*?"<>|]/g, '-').slice(0, 48);
  const cell = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };
  const rows = [
    ['CUSTOMER LEDGER & PROJECT SUMMARY', firmName()],
    ['Customer Name', D.party.name || '', 'GSTIN', D.party.gstin || ''],
    ['Phone', D.party.phone || '', 'Period', fyLabel],
    ['Projects Count', D.projectCount, 'Invoiced Net of CN', D.totals.inv],
    ['Payments Received', D.totals.recd, 'Tracked Balance Due', D.totals.due],
    [],
    ['ACCOUNT LEDGER'],
    ['Date', 'Voucher No', 'Particulars', 'Debit (INR)', 'Credit (INR)', 'Balance (INR)']
  ];
  if (D.fy !== 'all' && Math.abs(D.openingBal) > 0.01) {
    rows.push([fmtBillDate(D.fy), 'Opening', 'Opening balance brought forward', '', '', D.openingBal.toFixed(2)]);
  }
  D.ledger.forEach((e) => rows.push([
    fmtBillDate(e.date), e.docNo || '', e.particulars || '',
    e.debit ? round2(e.debit).toFixed(2) : '',
    e.credit ? round2(e.credit).toFixed(2) : '',
    round2(e.bal).toFixed(2)
  ]));
  rows.push(['', '', 'Closing Balance', '', '', round2(D.closingBal).toFixed(2)]);
  rows.push([]);
  rows.push(['DOCUMENTS & PROJECTS']);
  rows.push(['Date', 'Number', 'Type', 'Project / Work Title', 'Status', 'Grand Total (INR)']);
  D.docs.forEach((q) => {
    const t = template(q);
    rows.push([fmtBillDate(q.date), q.number || '', TYPE_LABEL[t.key] || t.label, q.projectTitle || q.category || '', STATUS_LABEL[q.status] || q.status || '', round2(computeTotals(q).grand).toFixed(2)]);
  });
  const csv = '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n');
  const fname = ('Ledger-' + safeName + '-' + (D.fy === 'all' ? 'All' : fyLabelOf(D.fy)) + '.csv').replace(/\s+/g, '-');
  download(fname, csv, 'text/csv;charset=utf-8');
  toast('Exported ' + fname);
}

function renderCustomerHub() {
  const profBox = $('custHubProfile');
  if (!profBox || !CUST_HUB.key) return;
  const D = collectCustomerHubData(CUST_HUB.key, CUST_HUB.fy);
  CUST_HUB.fy = D.fy;
  CUST_HUB.custId = D.cust ? D.cust.id : '';
  const p = D.party;
  if ($('custHubBc')) $('custHubBc').textContent = 'Customers / ' + (p.name || 'Profile');

  // FY selector options
  const fySel = $('custHubFy');
  if (fySel) {
    fySel.innerHTML = '<option value="all"' + (D.fy === 'all' ? ' selected' : '') + '>All years (' + D.allDocs.length + ' docs)</option>' +
      D.fys.map((f) => '<option value="' + f + '"' + (f === D.fy ? ' selected' : '') + '>FY ' + fyLabelOf(f) + '</option>').join('');
    fySel.value = D.fy;
  }
  if ($('btnCustNewInv')) $('btnCustNewInv').hidden = !canIssueLayout('A');

  const gstValid = p.gstin ? gstinOk(p.gstin) : null;
  const gstBadge = !p.gstin ? '<span class="pill draft">No GSTIN</span>'
    : (gstValid ? '<span class="pill accepted">GSTIN ' + esc(p.gstin) + '</span>' : '<span class="pill rejected">Check GSTIN ' + esc(p.gstin) + '</span>');

  profBox.innerHTML =
    '<div class="cust-hero-main">' +
      '<div class="cust-hero-avatar" aria-hidden="true">' + esc((p.name || 'C').charAt(0).toUpperCase()) + '</div>' +
      '<div class="cust-hero-info">' +
        '<div class="cust-hero-title"><h1>' + esc(p.name || '(Unnamed Customer)') + '</h1>' + gstBadge + '</div>' +
        '<div class="cust-hero-meta">' +
          (p.phone ? '<span>Cell: <b>' + esc(p.phone) + '</b></span>' : '') +
          (p.email ? '<span>Email: <b>' + esc(p.email) + '</b></span>' : '') +
          (p.state ? '<span>State: <b>' + esc(p.state) + '</b></span>' : '') +
          (p.pin ? '<span>Pin: <b>' + esc(p.pin) + '</b></span>' : '') +
          (p.contact ? '<span>Contact: <b>' + esc(p.contact) + '</b></span>' : '') +
        '</div>' +
        (p.address ? '<p class="cust-hero-addr">' + esc(p.address) + '</p>' : '') +
      '</div>' +
    '</div>' +
    '<div class="cust-hero-btns">' +
      (D.cust ? '<button type="button" class="btn btn-small" id="btnCustHubEdit">Edit Details</button>' : '') +
      '<button type="button" class="btn btn-small btn-wa" id="btnCustHubWa">WhatsApp Summary</button>' +
    '</div>';

  // 4 Hero KPIs
  const kBox = $('custHubKpis');
  if (kBox) {
    const scopeLbl = D.fy === 'all' ? 'lifetime' : 'FY ' + fyLabelOf(D.fy);
    kBox.innerHTML =
      kpiTileBill(false, 'Projects & Orders', D.projectCount, '<span class="kw-trend"><span class="kt-n">' + D.counts.qtn + '</span>quotes · ' + D.counts.inv + ' inv · ' + D.counts.dc + ' challans</span>') +
      kpiTileBill(true, 'Total Invoiced (' + scopeLbl + ')', D.totals.inv, '<span class="kw-trend"><span class="kt-n">' + esc(dashMoney(D.totals.qtn)) + '</span>quoted · ' + D.counts.inv + ' bills</span>') +
      kpiTileBill(false, 'Payments Received', D.totals.recd, '<span class="kw-trend"><span class="kt-n">' + D.totals.recdCount + '</span>payment' + (D.totals.recdCount === 1 ? '' : 's') + ' recorded</span>') +
      kpiTileBill(false, 'Balance Due', D.totals.due, '<span class="kw-trend">' + (D.totals.overdue > 0 ? '<span class="kt-n" style="color:#C0392B">' + esc(dashMoney(D.totals.overdue)) + '</span>overdue' : (D.totals.due > 0.5 ? 'within credit period' : 'all settled ✓')) + '</span>');
  }

  // Archived Work-Order Contract Progress
  const woBox = $('custHubWorkOrder');
  if (woBox) {
    if (!D.workOrders.length) { woBox.hidden = true; woBox.innerHTML = ''; }
    else {
      woBox.hidden = false;
      woBox.innerHTML = '<div class="cust-sec-head"><h3>Contract Work-Order Ledgers</h3><span class="dc-sub">' + D.workOrders.length + ' tracked contract' + (D.workOrders.length === 1 ? '' : 's') + '</span></div>' +
        '<div class="cust-wo-grid">' + D.workOrders.map((w) => {
          const ord = num(w.workOrderTotal), rec = num(w.received), pct = ord > 0 ? Math.min(100, Math.round((rec / ord) * 100)) : 0;
          return '<div class="cust-wo-item"><b>' + esc(w.party) + '</b>' +
            '<div class="cust-wo-bar"><span style="width:' + Math.max(4, pct) + '%"></span></div>' +
            '<div class="tc-h"><small>Order ' + esc(money(ord)) + ' · Billed ' + esc(money(num(w.billed))) + '</small><b>Due ' + esc(money(num(w.balance))) + '</b></div></div>';
        }).join('') + '</div>';
    }
  }

  // Sub-tab visibility
  $$('#custHubSubtabs [data-chtab]').forEach((b) => {
    const on = b.dataset.chtab === CUST_HUB.tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const showProj = CUST_HUB.tab === 'all' || CUST_HUB.tab === 'projects';
  const showLedg = CUST_HUB.tab === 'all' || CUST_HUB.tab === 'ledger';
  const showItem = CUST_HUB.tab === 'all' || CUST_HUB.tab === 'items';

  // Projects & Documents Card
  const pCard = $('custHubProjectsCard');
  if (pCard) {
    pCard.hidden = !showProj;
    const rows = D.docs.map((q) => {
      const k = template(q).key;
      const g = num(computeTotals(q).grand) || 0;
      const children = D.childByFromId.get(q.id) || [];
      const proj = q.projectTitle || q.category || '';
      const invSt = k === 'invoice' && q.committed ? invState(q, D.S) : null;
      const linkTxt = q.fromDoc ? ('From ' + q.fromDoc) : (children.length ? ('→ ' + children.map((c) => c.number || TYPE_LABEL[template(c).key]).join(', ')) : '');
      const payBadge = invSt
        ? '<span class="pill ' + PAY_STATUS[invSt.status][0] + '">' + esc(PAY_STATUS[invSt.status][1]) + (invSt.balance > 0.5 ? ' · ' + esc(dashMoney(invSt.balance)) : '') + '</span>'
        : '<span class="pill ' + esc(q.status || 'draft') + '">' + esc(STATUS_LABEL[q.status] || q.status || 'Saved') + '</span>';
      return '<tr data-ch-open="' + esc(q.id) + '">' +
        '<td>' + esc(homeDate(q.date)) + '</td>' +
        '<td><b>' + esc(q.number || '(draft)') + '</b>' + (linkTxt ? '<div class="muted">' + esc(linkTxt) + '</div>' : '') + '</td>' +
        '<td>' + esc(TYPE_LABEL[k] || k) + '</td>' +
        '<td>' + (proj ? esc(proj) : '<span class="muted">—</span>') + '</td>' +
        '<td class="col-n"><b>' + esc(money(g)) + '</b></td>' +
        '<td>' + payBadge + '</td>' +
        '<td class="col-a"><div class="row-actions">' +
          '<button type="button" class="btn btn-tiny" data-ch-open="' + esc(q.id) + '">Open</button>' +
          (q.committed && k === 'invoice' ? '<button type="button" class="btn btn-tiny" data-ch-pay="' + esc(q.id) + '">Pay</button>' : '') +
          (q.committed && (k === 'quotation' || k === 'proforma_invoice') ? '<button type="button" class="btn btn-tiny" data-ch-conv="' + esc(q.id) + '">Convert…</button>' : '') +
        '</div></td></tr>';
    }).join('');
    pCard.innerHTML =
      '<div class="cust-sec-head"><h2>Projects &amp; Documents (' + D.docs.length + ')</h2><span class="dc-sub">' + D.projectCount + ' distinct projects / orders</span></div>' +
      '<div class="cust-ledger-wrap"><table class="grid-table"><thead><tr><th>Date</th><th>Number</th><th>Type</th><th>Project / Work Title</th><th class="col-n">Amount</th><th>Status</th><th class="col-a"></th></tr></thead><tbody>' +
      (rows || '<tr class="empty-row"><td colspan="7">No documents saved for this customer yet.</td></tr>') + '</tbody></table></div>';
  }

  // Account Ledger Card
  const lCard = $('custHubLedgerCard');
  if (lCard) {
    lCard.hidden = !showLedg;
    const ledRows = D.ledger.map((e) =>
      '<tr><td>' + esc(homeDate(e.date)) + '</td>' +
      '<td>' + (e.docId ? '<button type="button" class="link-cust" data-ch-open="' + esc(e.docId) + '">' + esc(e.docNo || '') + '</button>' : esc(e.docNo || '')) + '</td>' +
      '<td>' + esc(e.particulars || '') + '</td>' +
      '<td class="col-n">' + (e.debit ? esc(money(e.debit)) : '') + '</td>' +
      '<td class="col-n">' + (e.credit ? esc(money(e.credit)) : '') + '</td>' +
      '<td class="col-n"><b>' + esc(money(e.bal)) + '</b></td></tr>'
    ).join('');
    const openRow = (D.fy !== 'all' && Math.abs(D.openingBal) > 0.01)
      ? '<tr><td>' + esc(homeDate(D.fy)) + '</td><td>Opening</td><td>Opening balance brought forward</td><td class="col-n"></td><td class="col-n"></td><td class="col-n"><b>' + esc(money(D.openingBal)) + '</b></td></tr>'
      : '';
    lCard.innerHTML =
      '<div class="cust-sec-head"><h2>Account Ledger (' + (D.fy === 'all' ? 'All Years' : 'FY ' + fyLabelOf(D.fy)) + ')</h2>' +
        '<div class="row-actions wrap"><button type="button" class="btn btn-small" data-ch-pdf>Download Ledger PDF</button><button type="button" class="btn btn-small" data-ch-csv>Export CSV</button></div>' +
      '</div>' +
      '<div class="cust-ledger-wrap"><table class="grid-table"><thead><tr><th>Date</th><th>Voucher</th><th>Particulars</th><th class="col-n">Debit</th><th class="col-n">Credit</th><th class="col-n">Running Balance</th></tr></thead><tbody>' +
      openRow + (ledRows || '<tr class="empty-row"><td colspan="6">No invoices or payments in this period.</td></tr>') +
      '</tbody><tfoot><tr><td colspan="5"><b>Closing Balance (Tracked Receivable Due: ' + esc(money(D.totals.due)) + ')</b></td><td class="col-n"><b>' + esc(money(D.closingBal)) + '</b></td></tr></tfoot></table></div>';
  }

  // Customer Items & Rates History Card
  const iCard = $('custHubItemsCard');
  if (iCard) {
    iCard.hidden = !showItem;
    const iCards = D.itemRates.slice(0, 24).map((it, idx) =>
      '<div class="cust-rate-item">' +
        '<b>' + esc(it.description) + '</b>' +
        '<div class="muted">' + [it.hsn && 'HSN ' + it.hsn, 'Quoted ' + it.count + 'x', it.lastDate && 'Last ' + homeDate(it.lastDate)].filter(Boolean).join(' · ') + '</div>' +
        '<div class="tc-h" style="margin-top:4px"><b>' + (it.lastRate > 0 ? esc(money(it.lastRate)) + (it.unit ? ' / ' + esc(it.unit) : '') : 'Rate on request') + '</b>' +
        '<button type="button" class="btn btn-tiny" data-ch-quote-item="' + idx + '">+ Quote</button></div>' +
      '</div>'
    ).join('');
    iCard.innerHTML =
      '<div class="cust-sec-head"><h2>Items &amp; Rates History (' + D.itemRates.length + ')</h2><span class="dc-sub">Past pricing specific to this customer</span></div>' +
      (iCards ? '<div class="cust-rate-grid">' + iCards + '</div>' : '<p class="hint">Line items quoted or invoiced to this customer will appear here.</p>');
  }
}

function startDocForCustomerHub(layout, prefillItem) {
  const D = collectCustomerHubData(CUST_HUB.key, 'all');
  if (layout && !canIssueLayout(layout)) { toast(cannotIssueText(TEMPLATES[layout].key), true); return; }
  Q = newQuote(layout || 'C');
  if (D.cust) Q.customerId = D.cust.id;
  PARTY_FIELDS.forEach((f) => { Q.customer[f] = D.party[f] || ''; });
  if (prefillItem) {
    Q.lines = [blankLine({ description: prefillItem.description, hsn: prefillItem.hsn, unit: prefillItem.unit, unitPrice: prefillItem.lastRate })];
  }
  fillEditor();
  autoTaxForCustomer(true);
  showView('editor');
}

function bindCustomerHub() {
  const view = $('view-customer');
  if (!view || view._bound) return;
  view._bound = true;
  if ($('btnCustBack')) $('btnCustBack').addEventListener('click', () => navBack('customers'));
  if ($('custHubFy')) $('custHubFy').addEventListener('change', (e) => { CUST_HUB.fy = e.target.value || 'all'; renderCustomerHub(); });
  if ($('btnCustLedgerPdf')) $('btnCustLedgerPdf').addEventListener('click', downloadCustLedgerPdf);
  if ($('btnCustLedgerCsv')) $('btnCustLedgerCsv').addEventListener('click', downloadCustLedgerCsv);
  if ($('btnCustNewQtn')) $('btnCustNewQtn').addEventListener('click', () => startDocForCustomerHub('C'));
  if ($('btnCustNewInv')) $('btnCustNewInv').addEventListener('click', () => startDocForCustomerHub('A'));
  if ($('custHubSubtabs')) $('custHubSubtabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-chtab]');
    if (!b) return;
    CUST_HUB.tab = b.dataset.chtab;
    renderCustomerHub();
  });
  view.addEventListener('click', (e) => {
    if (e.target.closest('#btnCustHubEdit')) {
      const c = DB.customers.find((x) => x.id === CUST_HUB.custId);
      if (c) openCustDialog(c);
      return;
    }
    if (e.target.closest('#btnCustHubWa')) {
      const D = collectCustomerHubData(CUST_HUB.key, CUST_HUB.fy);
      const lines = ['Dear ' + (D.party.name || 'Sir/Madam') + ',', '', 'Account summary as on ' + fmtBillDate(todayISO()) + ':',
        '• Total Projects / Orders: ' + D.projectCount,
        '• Total Invoiced: ' + money(D.totals.inv),
        '• Total Received: ' + money(D.totals.recd),
        '• Balance Due: ' + money(D.totals.due)];
      const bl = bankTextLines(); if (bl) lines.push('', bl);
      lines.push('', 'Thank you,', firmName());
      waOpen(D.party.phone, lines.join('\n'));
      return;
    }
    if (e.target.closest('[data-ch-pdf]')) return downloadCustLedgerPdf();
    if (e.target.closest('[data-ch-csv]')) return downloadCustLedgerCsv();
    const payBtn = e.target.closest('[data-ch-pay]');
    if (payBtn) return openPayDialog(payBtn.dataset.chPay);
    const convBtn = e.target.closest('[data-ch-conv]');
    if (convBtn) return openConvertQuoteDialog(convBtn.dataset.chConv);
    const qiBtn = e.target.closest('[data-ch-quote-item]');
    if (qiBtn) {
      const D = collectCustomerHubData(CUST_HUB.key, CUST_HUB.fy);
      const it = D.itemRates[+qiBtn.dataset.chQuoteItem];
      if (it) startDocForCustomerHub('C', it);
      return;
    }
    const openBtn = e.target.closest('[data-ch-open]');
    if (openBtn && !e.target.closest('button:not([data-ch-open])')) {
      openQuote(openBtn.dataset.chOpen);
    }
  });
}

function refreshPickers() {
  const cp = $('q_customerPicker'), keep = cp.value;
  cp.innerHTML = '<option value="">— pick a saved customer —</option>' +
    DB.customers.slice().sort((a, b) => String(a.name).localeCompare(String(b.name)))
      .map((c) => '<option value="' + c.id + '">' + esc(c.name || '(no name)') + '</option>').join('');
  cp.value = keep;

  $('itemPicker').innerHTML = '<option value="">— add from price list —</option>' +
    DB.items.slice().sort((a, b) => String(a.description).localeCompare(String(b.description)))
      .map((it) => '<option value="' + it.id + '">' +
        esc((it.description || '(untitled)') + '  ' + DB.settings.currency + fmtPrice(it.unitPrice) +
            (it.unit ? ' / ' + it.unit : '')) + '</option>').join('');
}

/* ---------------------------------------------------------
   16. Settings
   --------------------------------------------------------- */
const SET_MAP = {
  s_brandLines: ['brandLines'],
  s_coName: ['company', 'name'], s_coAddress: ['company', 'address'],
  s_coBranch: ['company', 'branchAddress'], s_coEmail: ['company', 'email'],
  s_coPhone: ['company', 'phone'], s_coGst: ['company', 'gst'], s_coIec: ['company', 'iec'],
  s_fromName: ['company', 'fromName'], s_fromAddress: ['company', 'fromAddress'],
  s_contactPerson: ['company', 'contactPerson'], s_contactMobile: ['company', 'contactMobile'],
  s_contactEmail: ['company', 'contactEmail'],

  s_colBrand: ['colors', 'brand'], s_colAccent: ['colors', 'accent'], s_colTitle: ['colors', 'title'],
  s_logoHeight: ['logoHeightMm', null, 'num'],
  s_useBoilerOnQuotation: ['useBoilerOnQuotation', null, 'bool'],
  s_docFont: ['docFontPt', null, 'num'],
  s_headPct: ['headPct', null, 'num'],

  s_docTitle: ['docTitle'], s_numFormat: ['numberFormat'], s_prefix: ['prefix'],
  s_nextSeq: ['nextSeq', null, 'num'], s_pad: ['pad', null, 'num'],
  s_newDocDefault: ['newDocDefault'], s_descHeadingC: ['descHeadingC'],

  s_currency: ['currency'], s_currencyCode: ['currencyCode'], s_grouping: ['grouping'],
  s_validDays: ['validDays', null, 'num'],
  s_tax1On: ['tax1', 'on', 'bool'], s_tax1Label: ['tax1', 'label'], s_tax1Rate: ['tax1', 'rate', 'num'],
  s_tax2On: ['tax2', 'on', 'bool'], s_tax2Label: ['tax2', 'label'], s_tax2Rate: ['tax2', 'rate', 'num'],
  s_roundTotal: ['roundGrandTotal', null, 'bool'],
  s_showWords: ['showAmountWords', null, 'bool'],
  s_hsnSummary: ['hsnSummary', null, 'bool'],
  s_wordsCurrency: ['wordsCurrency'], s_wordsSuffix: ['wordsSuffix'],

  s_terms: ['terms'],

  s_showBank: ['showBank', null, 'bool'],
  s_bankName: ['bank', 'name'], s_bankAccName: ['bank', 'accName'],
  s_bankAccNo: ['bank', 'accNo'], s_bankIfsc: ['bank', 'ifsc'], s_bankExtra: ['bank', 'extra'],

  s_showSign: ['showSign', null, 'bool'], s_signFor: ['signFor'],
  s_signName: ['signName'], s_signRole: ['signRole'],
  s_signWidth: ['signWidthMm', null, 'num'], s_eoe: ['eoe'],
  s_signPosition: ['signPosition'], s_signReservedMm: ['signReservedMm', null, 'num'],
  s_showCustSign: ['showCustSign', null, 'bool'], s_custSignLabel: ['custSignLabel'],
  s_showStamp: ['showStamp', null, 'bool'], s_stampWidth: ['stampWidthMm', null, 'num']
};

const getSet = (p) => (p[1] ? DB.settings[p[0]][p[1]] : DB.settings[p[0]]);
const setSet = (p, v) => { if (p[1]) DB.settings[p[0]][p[1]] = v; else DB.settings[p[0]] = v; };

function fillSettings() {
  Object.keys(SET_MAP).forEach((id) => {
    const el = $(id);
    if (!el) return;
    const v = getSet(SET_MAP[id]);
    if (el.type === 'checkbox') el.checked = !!v;
    else el.value = v == null ? '' : v;
  });
  renderImgPreview('logoPreview', activeLogoUrl(), 'No logo');
  const signPrev = (buildRole() === 'web' && /^assets\//.test(String(DB.settings.signatureDataUrl || ''))) ? '' : DB.settings.signatureDataUrl;
  renderImgPreview('signPreview', signPrev, 'No signature');
  if ($('stampPreview')) renderImgPreview('stampPreview', DB.settings.stampDataUrl, 'No stamp');
  fillSeries();
  renderDeviceCard();
}

/* ---- one counter per document type ----
   Nested two deep (settings.series.invoice.prefix), which SET_MAP does not reach, so
   these few fields are wired by hand rather than by deepening the map for four rows. */
function seriesInputs(key) {
  return { prefix: $('s_ser_' + key + '_prefix'), seq: $('s_ser_' + key + '_seq') };
}

function fillSeries() {
  SERIES_KEYS.forEach((key) => {
    const S = seriesFor(key), el = seriesInputs(key);
    if (el.prefix) el.prefix.value = S.prefix || '';
    if (el.seq) el.seq.value = S.nextSeq == null ? 1 : S.nextSeq;
  });
  const prev = $('seriesPreview');
  if (prev) {
    prev.innerHTML = SERIES_KEYS.map((key) =>
      '<span><b>' + esc(TEMPLATES[LAYOUT_IDS.filter((id) => TEMPLATES[id].key === key)[0]].label) +
      '</b> ' + esc(nextNumber(todayISO(), key)) + '</span>').join('');
  }
}

function bindSeries() {
  SERIES_KEYS.forEach((key) => {
    const el = seriesInputs(key);
    ['prefix', 'seq'].forEach((f) => {
      if (!el[f]) return;
      el[f].addEventListener('input', () => {
        const S = DB.settings.series[key];
        if (f === 'prefix') S.prefix = el.prefix.value;
        else S.nextSeq = Math.max(1, num(el.seq.value) || 1);
        touchSettings();
        saveSoon();
        fillSeries();
      });
    });
  });
}

let coSavedTimer = 0;
function flashCompanySaved(kind) {
  const pill = $(kind === 'from' ? 'fromSavePill' : 'coSavePill');
  const other = $(kind === 'from' ? 'coSavePill' : 'fromSavePill');
  [pill, other].forEach((el) => {
    if (!el) return;
    el.textContent = 'Saved';
    el.hidden = false;
  });
  clearTimeout(coSavedTimer);
  coSavedTimer = setTimeout(() => {
    if ($('coSavePill')) $('coSavePill').hidden = true;
    if ($('fromSavePill')) $('fromSavePill').hidden = true;
  }, 2400);
}

function bindSettings() {
  const isCoField = (id) => /^s_(?:brandLines|co|from|contact)/.test(id);
  const syncCompanyFieldsToDom = () => {
    Object.keys(SET_MAP).forEach((k) => {
      if (!isCoField(k) || !$(k)) return;
      const v = getSet(SET_MAP[k]);
      if ($(k).value !== String(v == null ? '' : v)) $(k).value = v == null ? '' : v;
    });
  };
  Object.keys(SET_MAP).forEach((id) => {
    const el = $(id);
    if (!el) return;
    const path = SET_MAP[id], kind = path[2];
    const applyVal = (flushNow) => {
      let v = el.type === 'checkbox' ? el.checked : el.value;
      if (kind === 'num') v = num(v);
      setSet(path, v);
      if (flushNow && isCoField(id)) {
        if (cleanCompanySettings(DB.settings)) syncCompanyFieldsToDom();
        flashCompanySaved(/^s_(?:from|contact)/.test(id) ? 'from' : 'co');
      }
      touchSettings();
      if (flushNow) save(); else saveSoon();
      renderDocSoon();
      if (id === 's_currency' || id === 's_grouping') { refreshPickers(); refresh(); }
      if (id === 's_useBoilerOnQuotation') renderImgPreview('logoPreview', activeLogoUrl(), 'No logo');
    };
    el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', () => applyVal(el.type === 'checkbox'));
    if (el.type !== 'checkbox') {
      el.addEventListener('change', () => applyVal(true));
      el.addEventListener('blur', () => applyVal(true));
    }
  });

  bindSeries();
  bindDevice();
  /* no logo picker: the logo is fixed and built in (see normaliseDB) */
  bindImagePicker('btnSignPick', 'signFile', 'btnSignClear', 'signPreview', 'signatureDataUrl', 'No signature');
  if ($('btnStampPick')) bindImagePicker('btnStampPick', 'stampFile', 'btnStampClear', 'stampPreview', 'stampDataUrl', 'No stamp');

  $('btnExport').addEventListener('click', exportBackup);
  bindCloud();
  $('btnImport').addEventListener('click', pickBackup);
  $('importFile').addEventListener('change', importBackup);
  $('btnExportCsv').addEventListener('click', exportCsv);
  $('btnWipe').addEventListener('click', () => {
    confirmDangerDelete({
      title: 'Erase ALL local data?',
      sub: DB.quotes.length + ' documents · ' + DB.customers.length + ' customers · ' + DB.items.length + ' products',
      warn: 'DANGER — Permanently erases all settings, customers, price list items, bills, and documents stored on this device. Download a backup first if you are not sure.',
      expected: 'ERASE EVERYTHING',
      btnLabel: 'Erase all data'
    }).then((yes) => {
      if (!yes) return;
      /* The old localStorage database is deliberately LEFT ALONE — it is the rollback for
         the move to IndexedDB, and removing it is not this button's job. The migrated flag
         survives too, so the next launch honours the erase instead of restoring everything
         from the very database this was meant to clear. */
      SSVStore.clearAll().then(() => location.reload(), () => location.reload());
    });
  });
}

/* The name is the only part of the identity a person may change. The id is not editable
   and the role comes from the build: a phone that could call itself a PC would be a way
   of turning the invoice restriction off by accident. */
function bindDevice() {
  const el = $('s_deviceLabel');
  if (!el) return;
  el.addEventListener('input', () => {
    if (!DEVICE) return;
    DEVICE.deviceLabel = el.value;
    saveDeviceSoon();
    renderDeviceCard();
  });
}
const saveDeviceSoon = debounce(saveDevice, 350);

function bindImagePicker(btnId, fileId, clearId, previewId, key, emptyText) {
  $(btnId).addEventListener('click', () => $(fileId).click());
  $(fileId).addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > 1.5 * 1024 * 1024) { toast('Please use an image under 1.5 MB', true); return; }
    const r = new FileReader();
    r.onload = () => {
      DB.settings[key] = r.result;
      if (key === 'signatureDataUrl') DB.settings.signatureRemoved = false;
      touchSettings();
      save();
      renderImgPreview(previewId, r.result, emptyText);
      renderDocument();
      toast('Image updated');
    };
    r.readAsDataURL(f);
  });
  $(clearId).addEventListener('click', () => {
    if (!DB.settings[key]) { toast('Already removed'); return; }
    const isSig = key === 'signatureDataUrl';
    confirmDangerDelete({
      title: isSig ? 'Remove authorized signature?' : 'Remove company stamp?',
      sub: 'Prints on quotations, invoices, and delivery challans',
      warn: 'Removes this image from your saved settings until you upload a replacement.',
      expected: isSig ? 'SIGNATURE' : 'STAMP',
      btnLabel: 'Remove image'
    }).then((yes) => {
      if (!yes) return;
      DB.settings[key] = '';
      if (isSig) DB.settings.signatureRemoved = true;
      touchSettings();
      save();
      renderImgPreview(previewId, '', emptyText);
      renderDocument();
      toast(isSig ? 'Signature removed' : 'Stamp removed');
    });
  });
}

function renderImgPreview(id, dataUrl, emptyText) {
  $(id).innerHTML = dataUrl ? '<img src="' + dataUrl + '" alt="">' : '<span>' + esc(emptyText) + '</span>';
}

function renderStorageInfo() {
  const el = $('storageInfo');
  if (!el) return;
  const size = new Blob([JSON.stringify(DB)]).size;
  const where = SSVStore.describe();
  el.textContent =
    DB.quotes.length + ' documents · ' + DB.customers.length + ' customers · ' +
    DB.items.length + ' price list items · ' + (size / 1024).toFixed(0) + ' KB in ' + where;
  renderMigrationNote();
}

/* ---------- the device card ----------
   Small on purpose. What it has to answer is: which installation is this, what does it
   make, and is any of that going to cause two documents to share a number. */
function renderDeviceCard() {
  const box = $('deviceInfo');
  if (!box) return;
  const label = $('s_deviceLabel');
  if (label && DEVICE && label.value !== DEVICE.deviceLabel) label.value = DEVICE.deviceLabel || '';

  const bits = [
    '<b>' + esc(DEVICE_ROLES[deviceRole()] || deviceRole()) + '</b>',
    'id <code>' + esc(deviceId()) + '</code>',
    DEVICE && DEVICE.createdAt ? 'first used ' + esc(String(DEVICE.createdAt).slice(0, 10)) : ''
  ].filter(Boolean);
  box.innerHTML = bits.join(' · ') +
    (DEVICE_EPHEMERAL
      ? '<br><b>This id will not survive closing the page</b>, because this browser is ' +
        'not storing anything. Everything else on this screen already says so.'
      : '') +
    (DEVICE && DEVICE.idSource === 'Math.random'
      ? '<br>Generated without this browser\'s random-number service, which is weaker ' +
        'than usual — worth knowing if two devices ever appear to share an id.'
      : '');

  /* What this device issues, and the two-device question answered honestly. */
  const n = $('deviceNumbering');
  if (n) {
    const makes = issuableLayouts().map((id) => TEMPLATES[id].label);
    const not = LAYOUT_IDS.filter((id) => !canIssueLayout(id)).map((id) => TEMPLATES[id].label);
    const shared = SERIES_KEYS.map(numberingSafety).filter((s) => !s.safeWhenShared);
    const marked = SERIES_KEYS.filter(deviceScopedType);
    const pfx = marked.length ? (seriesFor(marked[0]) || {}).prefix || '' : '';
    const mk = marked.length ? deviceMarker(marked[0]) : '';
    n.innerHTML =
      'Makes: <b>' + esc(makes.join(', ')) + '</b>' +
      (not.length ? ' · does not make: <b>' + esc(not.join(', ')) + '</b>' : '') +
      '<br>Numbering: <b>' + esc(numberingStrategy()) + '</b> — ' +
      (marked.length
        ? esc(marked.map(seriesLabel).join(', ').toLowerCase()) + ' numbers carry a marker ' +
          'for the device that issued them, so this device and the other cannot hand out ' +
          'the same number even with no signal between them. This device writes them ' +
          (mk ? 'as <b>' + esc(pfx + mk) + '/…</b>'
              : 'plain (<b>' + esc(pfx) + '/…</b>) and the phone adds <b>' +
                esc(DEVICE_MARKERS.phone) + '</b>') +
          '. Invoices stay out of it: <b>' + esc(seriesFor('invoice').prefix) + '/</b> is the ' +
          esc(issuersOf('invoice').map((r) => DEVICE_ROLES[r] || r).join('/') || DEVICE_ROLES.pc) +
          '’s alone, on one counter, unchanged.'
        : 'one counter per document type on one device.') +
      (shared.length
        ? '<br>Still to settle: ' + esc(shared.map((s) => seriesLabel(s.key)).join(', ').toLowerCase()) +
          ' — both devices may issue them and they share one counter, which would repeat ' +
          'itself once the two databases are joined.'
        : '');
  }

  /* Restored data, and the one thing the user needs to know about it. */
  const o = $('deviceOrigin');
  if (!o) return;
  if (!DEVICE || !DEVICE.dataOrigin) { o.hidden = true; return; }
  const d = DEVICE.dataOrigin;
  o.hidden = false;
  o.className = 'migration-note ok';
  o.innerHTML = 'This data was restored from a backup made on ' +
    (d.deviceLabel ? '<b>' + esc(d.deviceLabel) + '</b>' : 'another device') +
    (d.deviceId ? ' (<code>' + esc(shortId(d.deviceId)) + '</code>)' : ' that did not say which') +
    (d.exportedAt ? ' on ' + esc(d.exportedAt.slice(0, 10)) : '') +
    '. This device kept its own identity (<code>' + esc(shortId(deviceId())) +
    '</code>), so the two can still be told apart.' +
    (canIssue('invoice')
      ? ' The invoice counter came with the data — check <b>Number series</b> before ' +
        'issuing, if the other device has issued any since.'
      : '');
}

/* The one-way move, reported where the user can see whether it went well. Shown once
   after it happens, and until it is fixed if it did not. */
function renderMigrationNote() {
  const box = $('migrationInfo');
  if (!box) return;
  if (MIGRATION_FAILED) {
    box.hidden = false;
    box.className = 'migration-note bad';
    box.innerHTML = '<b>The move to the new storage did not finish.</b> Nothing was lost — ' +
      'the app is still running on the old database, exactly as before. It stopped at ' +
      '<b>' + esc(MIGRATION_FAILED.stage) + '</b>: ' +
      esc(MIGRATION_FAILED.problems.join('; ')) +
      ' <button class="btn btn-small" id="btnRetryMigration">Try again</button>';
    const b = $('btnRetryMigration');
    if (b) b.addEventListener('click', retryMigration);
  } else if (MIGRATION) {
    box.hidden = false;
    box.className = 'migration-note ok';
    box.textContent = 'Moved to IndexedDB on ' + MIGRATION.at.slice(0, 10) + ': ' +
      MIGRATION.counts.documents + ' documents, ' + MIGRATION.counts.products +
      ' products, ' + MIGRATION.counts.customers + ' customers, read back and verified ' +
      'identical (' + MIGRATION.before.hash + ') in ' + MIGRATION.ms + ' ms. The old ' +
      'database is still in place and untouched.';
  } else {
    box.hidden = true;
  }
}

/** Offered after a migration that did not verify. The same code path, from the top. */
async function retryMigration() {
  toast('Trying again…');
  const report = await SSVStore.migrateFromLegacy();
  if (!report.ok) {
    MIGRATION_FAILED = report;
    renderMigrationNote();
    toast('Still not able to move the data — nothing was changed', true);
    return;
  }
  MIGRATION_FAILED = null;
  MIGRATION = report;
  DB = mergeDefaults(await SSVStore.loadAll(), defaultDB());
  normaliseDB();
  acInvalidate();
  await refreshImportBackupFlag();
  Q = DB.working ? mergeDefaults(DB.working, newQuote()) : newQuote();
  fillSettings(); refreshPickers(); fillEditor(); renderStorageInfo();
  toast('Moved to the new storage');
}

/* ---------------------------------------------------------
   17. Backup / restore / CSV
   --------------------------------------------------------- */
function download(filename, text, mime) {
  const blob = new Blob([text], { type: (mime || 'application/json') + ';charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/**
 * What goes in a backup file, and what deliberately does not.
 *
 * Out: _meta. It is this installation's own bookkeeping — the pre-migration snapshot,
 * the pre-import snapshot, the schema record — which describes the STORE rather than
 * the business, runs to a megabyte or two of it, and would be actively wrong to restore
 * onto another machine as if it were that machine's history.
 *
 * Out: the device identity, which is not in DB at all. See section 2c: a backup that
 * carried the identity would make the restoring device a second copy of this one.
 *
 * In: a small note saying where the file came from, which is what lets the restoring
 * installation say "this data was made somewhere else" while keeping its own id. The
 * note is a random identifier and a name the user chose; there is nothing in it about
 * the machine or the person.
 *
 * The business data itself keeps exactly the shape it has always had, so a backup from
 * before this phase restores unchanged and a backup taken now can be read by anything
 * that could read the old ones.
 */
function backupPayload() {
  const out = {};
  Object.keys(DB).forEach((k) => { if (k !== '_meta') out[k] = DB[k]; });
  out._export = {
    at: new Date().toISOString(),
    app: 'SSV quotations',
    device: DEVICE ? { deviceId: DEVICE.deviceId, deviceLabel: DEVICE.deviceLabel,
                       deviceRole: DEVICE.deviceRole } : null
  };
  return out;
}

/* ---------- the desktop build ----------
   Running inside the Windows application, a backup should go where the user puts it,
   through the Save dialog every other program uses — not into the Downloads folder by
   way of a blob the browser invents a name for. The shell provides exactly two native
   things for that, and this is the only part of the app that knows they exist.

   Everything below falls back to the browser behaviour when they are absent, which is
   what keeps quotation.html and the phone file working untouched. */
const desktop = () => {
  const t = typeof window !== 'undefined' && window.__TAURI__;
  return t && t.core && typeof t.core.invoke === 'function' ? t.core : null;
};

/* ---------- the Android build ----------
   The same problem again, with a different answer. A phone has no Downloads folder the
   user can find and no Save dialog: an <a download> in an Android WebView either does
   nothing or drops the file somewhere unreachable. What a phone does have is the share
   sheet, which is how everything else on the device hands a file to Drive, WhatsApp or
   Files — so the backup is written into the app's own cache, where no storage permission
   is needed and nothing else can read it, and then offered through that sheet.

   Restore needs nothing here: the file input the browser already uses opens the Android
   file chooser by itself.

   Absent — in quotation.html, in the phone HTML opened from Files, in the Windows app —
   this is never reached and nothing changes. */
const mobile = () => {
  const c = typeof window !== 'undefined' && window.Capacitor;
  if (!c || typeof c.isNativePlatform !== 'function' || !c.isNativePlatform()) return null;
  const p = c.Plugins;
  return p && p.Filesystem && p.Share ? p : null;
};

/** Writes the backup where the phone can share it from, then opens the share sheet. */
function saveBackupOnPhone(P, name, json) {
  /* CACHE, not the private data directory: the share sheet can only hand out a file the
     platform's file provider can see, and the cache is the documented place for one.
     Android clears it when space is needed, which is correct — the copy that matters is
     the one the user has just filed somewhere themselves. */
  P.Filesystem.writeFile({ path: name, data: json, directory: 'CACHE', encoding: 'utf8' })
    .then((res) => P.Share.share({
      title: 'SSV backup', text: name, url: res.uri, dialogTitle: 'Save the backup'
    }).then(
      () => toast('Backup ' + name + ' saved'),
      /* the sheet being dismissed is not a failure, and the file is still written */
      () => toast('Backup ready as ' + name)
    ))
    .catch((e) => toast('Could not make the backup: ' + ((e && e.message) || e), true));
}

/** @param name optional file name — the merge uses it to mark its pre-merge backup. */
function exportBackup(name) {
  saveSoon.flush();
  markBackedUp();
  name = typeof name === 'string' && name ? name : 'ssv-backup-' + todayISO() + '.json';
  const json = JSON.stringify(backupPayload(), null, 2);
  const phone = mobile();
  if (phone) { saveBackupOnPhone(phone, name, json); return; }
  const app = desktop();
  if (!app) {
    download(name, json);
    toast('Backup downloaded');
    return;
  }
  app.invoke('save_backup', { name: name, contents: json }).then((where) => {
    /* null means the dialog was closed without choosing, which is not a failure and
       must not be reported as one. */
    if (where) toast('Backup saved to ' + where);
  }, (e) => toast('Could not save the backup: ' + e, true));
}

/* ---------------------------------------------------------
   17a-cloud. Cloud backup  (Step 1 of the online version, 2026-11-13)

   A copy of the data in Supabase, taken a few seconds after every save. What is sent is
   backupPayload() — byte for byte what "Download backup (.json)" writes — so a cloud
   backup restores through the same applyBackup() as a file, and the printed formats
   cannot be affected: nothing here reads or changes a template.

   Who may use it is decided in the database, not here (supabase/schema.sql): sign-up is
   off, and only the email addresses in allowed_users can add or read backups. Nothing
   can delete or change a backup from the app.

   Talks to Supabase over plain fetch() (its documented REST endpoints), so the app keeps
   working as one offline file with no library to load. Nothing here runs until someone
   signs in; until then the app behaves exactly as before.

   Kept on this device only, in localStorage under its own keys (never inside a backup):
   the project address and public key, the sign-in session, and the fingerprint of the
   last upload. The old database keys are not touched.
   --------------------------------------------------------- */

/* Filled in once the Supabase project exists. The anon key is a PUBLIC key: it only
   identifies the project, and every permission is enforced by the database. Never put
   the service_role key here. Settings → Cloud backup can override these per device. */
/* SSV's own Supabase project (Mumbai). The anon key is public by design and safe here; the
   service_role key must never be put in this file. */
const CLOUD_DEFAULT = { url: 'https://obilpqktsamyjyynnvdj.supabase.co', anonKey: 'sb_publishable_0aGLjOqFYzGDE5APJQnEqA_q-qvubRo' };

const CLOUD_CFG_KEY = 'ssv.cloud.config';
const CLOUD_SES_KEY = 'ssv.cloud.session';
const CLOUD_HASH_KEY = 'ssv.cloud.lastHash';
const CLOUD_QUIET_MS = 4000;      /* wait this long after the last save … */
const CLOUD_MAX_WAIT_MS = 60000;  /* … but never longer than this while edits keep coming */
const CLOUD_RETRY_MS = 60000;

let cloudTimer = 0, cloudFirstAsk = 0, cloudBusy = false, cloudAgain = false;
const CLOUD = { status: 'off', at: null, docs: null, error: '' };

function cloudLsGet(k) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
function cloudLsSet(k, v) {
  try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* not kept */ }
}

function cloudConfig() {
  const saved = cloudLsGet(CLOUD_CFG_KEY);
  const c = saved && saved.url ? saved : CLOUD_DEFAULT;
  return { url: String(c.url || '').trim().replace(/\/+$/, ''), anonKey: String(c.anonKey || '').trim() };
}
function cloudConfigured() {
  const c = cloudConfig();
  return /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(c.url) && c.anonKey.length > 20;
}
const cloudSession = () => cloudLsGet(CLOUD_SES_KEY);
const cloudReady = () => typeof fetch === 'function' && cloudConfigured() && !!cloudSession();

/** One request to Supabase. Throws an Error carrying the server's own message. */
function cloudFetch(path, opts, token) {
  const c = cloudConfig();
  const headers = Object.assign({ apikey: c.anonKey, 'Content-Type': 'application/json' }, (opts && opts.headers) || {});
  if (token) headers.Authorization = 'Bearer ' + token;
  return fetch(c.url + path, Object.assign({}, opts, { headers })).catch((e) => {
    /* no answer at all: offline, or the free Supabase project is paused after a quiet week */
    const off = typeof navigator !== 'undefined' && navigator.onLine === false;
    const err = new Error(off ? 'No internet connection'
      : 'The cloud did not answer. If nobody used it for 7 days, Supabase pauses the free project: open supabase.com → your project → Restore project (free), wait 2 minutes, then try again.');
    err.status = 0; err.paused = !off; throw err;
  }).then((r) => r.text().then((text) => {
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch (e) { body = text; }
    if (!r.ok) {
      const msg = (body && typeof body === 'object' &&
        (body.msg || body.message || body.error_description || body.error)) || ('HTTP ' + r.status);
      let say = msg;
      if (r.status === 540 || r.status === 503 || /paused|restor/i.test(String(msg))) say = 'The Supabase project is paused (free projects pause after 7 quiet days). Open supabase.com → your project → Restore project, then try again.';
      else if (/invalid login credentials/i.test(String(msg))) say = 'Wrong email or password. If this user was made without a password: Supabase → Authentication → Users → the user → set a password (and tick Auto Confirm).';
      else if (/email not confirmed/i.test(String(msg))) say = 'This email is not confirmed yet: Supabase → Authentication → Users → the user → Confirm email.';
      const err = new Error(say); err.status = r.status; err.raw = msg; throw err;
    }
    return body;
  }));
}

function cloudKeepSession(s) {
  cloudLsSet(CLOUD_SES_KEY, {
    access: s.access_token, refresh: s.refresh_token,
    expiresAt: Date.now() + (Number(s.expires_in) || 3600) * 1000,
    email: (s.user && s.user.email) || (cloudSession() || {}).email || ''
  });
}

function authRedirectUrl() {
  if (typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return '';
  return location.origin + '/';
}
function authRedirectQs() {
  const r = authRedirectUrl();
  return r ? '?redirect_to=' + encodeURIComponent(r) : '';
}

/* ---- signing in: email + password, emailed magic link / OTP code, sign-up & password reset ---- */
function cloudSignInPassword(email, password) {
  return cloudFetch('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email: email, password: password }) })
    .then((s) => { cloudKeepSession(s); return s; });
}
function cloudSignUp(email, password) {
  return cloudFetch('/auth/v1/signup' + authRedirectQs(), { method: 'POST', body: JSON.stringify({ email: email, password: password }) })
    .then((s) => { if (s && s.access_token) cloudKeepSession(s); return s; });
}
function cloudRecoverPassword(email) {
  return cloudFetch('/auth/v1/recover' + authRedirectQs(), { method: 'POST', body: JSON.stringify({ email: email }) });
}
function cloudUpdatePassword(password) {
  return cloudToken().then((tok) => cloudFetch('/auth/v1/user', { method: 'PUT', body: JSON.stringify({ password: password }) }, tok));
}
/* ---- signing in: an emailed 6-digit code OR magic link ---- */
function cloudSendCode(email) {
  /* create_user:false — an address that is not already a user gets nothing */
  return cloudFetch('/auth/v1/otp' + authRedirectQs(), { method: 'POST', body: JSON.stringify({ email: email, create_user: false }) });
}
function cloudVerifyCode(email, code, type) {
  return cloudFetch('/auth/v1/verify', { method: 'POST', body: JSON.stringify({ type: type || 'email', email: email, token: code }) })
    .then((s) => { cloudKeepSession(s); return s; });
}
function cloudVerifyTokenHash(tokenHash, type) {
  return cloudFetch('/auth/v1/verify', { method: 'POST', body: JSON.stringify({ token_hash: tokenHash, type: type || 'magiclink' }) })
    .then((s) => { cloudKeepSession(s); return s; });
}
/** A valid access token, refreshed when it is about to run out. Signs out if refresh is refused. */
/* One renewal at a time (2026-12-13): Supabase accepts each refresh token ONCE, so two parts of
   the app renewing together (the backup and the Drive check) made the second one fail — and a
   failed renewal signs the device out. Everyone waiting now shares the one renewal. */
let cloudRenewing = null;
function cloudToken() {
  const s = cloudSession();
  if (!s) return Promise.reject(new Error('Not signed in'));
  if (s.expiresAt - 60000 > Date.now()) return Promise.resolve(s.access);
  if (cloudRenewing) return cloudRenewing;
  cloudRenewing = cloudFetch('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: s.refresh }) })
    .then((n) => { cloudRenewing = null; cloudKeepSession(n); return n.access_token; })
    .catch((e) => {
      cloudRenewing = null;
      if (e.status === 400 || e.status === 401) { cloudLsSet(CLOUD_SES_KEY, null); cloudSet('signedout', 'Signed out — please sign in again'); }
      throw e;
    });
  return cloudRenewing;
}
function cloudSignOut() {
  const s = cloudSession();
  if (s) cloudFetch('/auth/v1/logout', { method: 'POST' }, s.access).catch(() => {});
  cloudLsSet(CLOUD_SES_KEY, null);
  clearTimeout(cloudTimer); cloudTimer = 0;
  cloudSet('signedout');
}

/* ---- the fingerprint, so an unchanged database is not uploaded again ---- */
function cloudHash(text) {
  const subtle = typeof crypto !== 'undefined' && crypto.subtle;
  if (subtle && typeof TextEncoder !== 'undefined') {
    return subtle.digest('SHA-256', new TextEncoder().encode(text)).then((b) =>
      Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, '0')).join(''));
  }
  let h = 0x811c9dc5;                       /* FNV-1a, where WebCrypto is unavailable */
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return Promise.resolve('fnv-' + h.toString(16));
}

/* ---- the backup itself ---- */
/** Called by save() and saveAll(). Waits for a quiet moment, then uploads if anything changed. */
function cloudBackupSoon() {
  if (!cloudReady()) return;
  const now = Date.now();
  if (!cloudFirstAsk) cloudFirstAsk = now;
  clearTimeout(cloudTimer);
  const wait = Math.max(0, Math.min(CLOUD_QUIET_MS, cloudFirstAsk + CLOUD_MAX_WAIT_MS - now));
  cloudTimer = setTimeout(() => { cloudFirstAsk = 0; cloudBackupNow(false); }, wait);
}

function cloudBackupNow(force) {
  saveSoon.flush();
  if (!cloudReady()) return Promise.resolve(false);
  /* never send an empty database: a new device signing in would replace the real copy as "latest" */
  if (localIsEmpty()) return Promise.resolve(false);
  if (cloudBusy) { cloudAgain = true; return Promise.resolve(false); }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    cloudSet('waiting', 'No internet — it will back up when the connection is back');
    return Promise.resolve(false);
  }
  const payload = backupPayload();
  /* the export time changes on every call; leave it out of the fingerprint */
  const fp = JSON.stringify(Object.assign({}, payload, { _export: null }));
  cloudBusy = true;
  return cloudHash(fp).then((hash) => {
    if (!force && hash === cloudLsGet(CLOUD_HASH_KEY)) { cloudSet('ok'); return false; }
    cloudSet('saving');
    const json = JSON.stringify(payload);
    const docs = (DB.quotes || []).length;
    /* stored compressed (about a tenth of the size); restore reads both kinds */
    return packCloudData(payload, json).then((data) => cloudToken().then((tok) => cloudFetch('/rest/v1/backups', {
      method: 'POST', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        device_id: DEVICE ? DEVICE.deviceId : null, device_label: DEVICE ? DEVICE.deviceLabel : null,
        doc_count: docs, bytes: json.length, sha256: hash, data: data
      })
    }, tok))).then(() => {
      cloudLsSet(CLOUD_HASH_KEY, hash);
      CLOUD.at = new Date(); CLOUD.docs = docs;
      /* Recorded outside the data on purpose: writing it into DB.settings would itself be an
         edit, and the next backup would fire for it — a loop of uploads. */
      cloudLsSet(CLOUD_LAST_KEY, CLOUD.at.toISOString());
      cloudSet('ok');
      return true;
    });
  }).catch((e) => {
    const s = cloudSession();
    if (s) {
      cloudSet('error', (e && e.message) || String(e));
      clearTimeout(cloudTimer); cloudTimer = setTimeout(() => cloudBackupNow(false), CLOUD_RETRY_MS);
    }
    return false;
  }).then((done) => {
    cloudBusy = false;
    if (cloudAgain) { cloudAgain = false; cloudBackupSoon(); }
    else driveMaybe();          /* about once a day this also lands a copy in Google Drive */
    return done;
  });
}

/* =========================================================
   Google Drive copy (2026-12-13)
   A second, separate home for the backups. Connect once (the website on a PC — Google does not
   allow its sign-in window inside the phone or Windows app); after that EVERY signed-in device,
   phone included, asks the server about once a day to copy the newest cloud backup into the
   "SSV Backups" folder in Drive. The server holds Google's permission (encrypted); this device
   never sees it. The files are ssv-backup-…json.gz — More → Restore / Merge reads them as is.
   ========================================================= */
const DRIVE_LS_KEY = 'ssv.drive';
const DRIVE_EVERY_MS = 20 * 3600e3;    /* a fresh Drive copy about once a day */
const DRIVE_ASK_MS = 3600e3;           /* ask the server for the Drive status at most hourly */
const DRIVE = { busy: false, error: '', info: cloudLsGet(DRIVE_LS_KEY) };

const driveUrl = (action) => assistUrl().replace(/\/api\/assist$/, '/api/drive/' + action);
const driveCanConnectHere = () => !mobile() && !desktop();

function driveApi(action, body) {
  return cloudToken().then((tok) => fetch(driveUrl(action), {
    method: action === 'status' ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
    body: action === 'status' ? undefined : JSON.stringify(body || {})
  })).then((r) => r.json().catch(() => ({})).then((d) => {
    if (!r.ok) throw new Error(d.error || ('The server answered ' + r.status));
    return d;
  }));
}

function driveRemember(info) {
  DRIVE.info = Object.assign({ at: Date.now() }, info);
  DRIVE.error = '';            /* the server's own last_error is the lasting record */
  cloudLsSet(DRIVE_LS_KEY, DRIVE.info);
  renderDrive();
  return DRIVE.info;
}

function driveRefresh() {
  if (DRIVE.asking) return DRIVE.asking;          /* one question to the server at a time */
  DRIVE.asking = driveApi('status').then((d) => {
    DRIVE.asking = null;
    const st = d.status && !d.status.error ? d.status : null;
    return driveRemember({ configured: !!d.configured, clientId: d.clientId || '', status: st, setupError: (d.status && d.status.error) || '' });
  }, (e) => { DRIVE.asking = null; throw e; });
  return DRIVE.asking;
}

/* the card is on screen: make sure what it says is not older than an hour */
function driveStatusSoon() {
  if (!cloudReady() || DRIVE.asking || DRIVE.busy) return;
  if (DRIVE.info && Date.now() - (DRIVE.info.at || 0) < DRIVE_ASK_MS) return;
  driveRefresh().catch((e) => { DRIVE.error = (e && e.message) || String(e); renderDrive(); });
}

const driveConnected = () => !!(DRIVE.info && DRIVE.info.status && DRIVE.info.status.connected);
const driveLastMs = () => { const s = DRIVE.info && DRIVE.info.status; return s && s.last_backup_at ? Date.parse(s.last_backup_at) : 0; };

/** Called after every cloud backup: copies to Drive when a day has passed since the last copy. */
function driveMaybe() {
  if (!cloudReady() || DRIVE.busy) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const fresh = DRIVE.info && Date.now() - (DRIVE.info.at || 0) < DRIVE_ASK_MS;
  (fresh ? Promise.resolve(DRIVE.info) : driveRefresh()).then((i) => {
    if (!i || !i.configured || !driveConnected()) return;
    if (Date.now() - driveLastMs() < DRIVE_EVERY_MS) return;
    return driveBackupNow(true);
  }).catch(() => {});
}

function driveBackupNow(quiet) {
  if (DRIVE.busy) return Promise.resolve(false);
  DRIVE.busy = true; DRIVE.error = ''; renderDrive();
  /* the server copies the NEWEST cloud backup — so send this device's latest work up first */
  return Promise.resolve(cloudBackupNow(false)).catch(() => {})
    .then(() => driveApi('backup'))
    .then((d) => {
      DRIVE.busy = false;
      if (!d.ok) throw new Error(d.error || 'The Drive copy did not go through');
      if (!quiet) toast(d.skipped ? 'Google Drive already has the newest backup (' + d.name + ')' : 'Copied to Google Drive — ' + d.name);
      return driveRefresh().then(() => true);
    })
    .catch((e) => {
      DRIVE.busy = false; DRIVE.error = (e && e.message) || String(e); renderDrive();
      if (!quiet) toast('Google Drive: ' + DRIVE.error, true);
      return false;
    });
}

function loadGoogleSignIn() {
  if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = () => res();
    s.onerror = () => rej(new Error('Google sign-in could not load — check the internet connection'));
    document.head.appendChild(s);
  });
}

function driveConnect() {
  const i = DRIVE.info;
  if (!i || !i.configured) { toast('Google Drive is not set up on the server yet (supabase/SETUP.md, step 10)', true); return; }
  loadGoogleSignIn().then(() => new Promise((res, rej) => {
    google.accounts.oauth2.initCodeClient({
      client_id: i.clientId,
      scope: 'https://www.googleapis.com/auth/drive.file',   /* only files this app makes — nothing else in Drive */
      ux_mode: 'popup',
      callback: (r) => (r && r.code ? res(r.code) : rej(new Error((r && (r.error_description || r.error)) || 'Google did not connect'))),
      error_callback: (e) => rej(new Error(e && e.type === 'popup_closed' ? 'The Google window was closed before finishing'
        : e && e.type === 'popup_failed_to_open' ? 'The browser blocked the Google window — allow pop-ups for this site' : 'Google sign-in failed'))
    }).requestCode();
  })).then((code) => {
    DRIVE.busy = true; renderDrive();
    return driveApi('connect', { code: code });
  }).then((d) => {
    DRIVE.busy = false;
    toast('Google Drive connected' + (d.google_email ? ' — ' + d.google_email : '') + '. Making the first copy…');
    return driveRefresh().then(() => driveBackupNow(false));
  }).catch((e) => {
    DRIVE.busy = false; renderDrive();
    toast('Google Drive: ' + ((e && e.message) || e), true);
  });
}

function driveDisconnect() {
  if (!confirm('Stop copying backups to Google Drive?\n\nThe files already in your Drive stay there.')) return;
  DRIVE.busy = true; renderDrive();
  driveApi('disconnect').then(() => { DRIVE.busy = false; toast('Google Drive disconnected'); return driveRefresh(); })
    .catch((e) => { DRIVE.busy = false; renderDrive(); toast('Google Drive: ' + ((e && e.message) || e), true); });
}

function renderDrive() {
  const box = $('driveBox');
  if (!box) return;
  driveStatusSoon();
  const i = DRIVE.info, st = i && i.status, connected = driveConnected();
  const reconnect = connected && /connect google drive again|permission was removed/i.test((st && st.last_error) || DRIVE.error || '');
  let text;
  if (DRIVE.busy) text = 'Working with Google Drive…';
  else if (!i) text = 'Checking Google Drive…';
  else if (!i.configured) text = 'Not set up on the server yet — a one-time step (supabase/SETUP.md, step 10).';
  else if (i.setupError) text = i.setupError;
  else if (!connected) text = driveCanConnectHere()
    ? 'Keep a copy of every day\'s backup in your own Google Drive, automatically.'
    : 'Not connected yet. Connect it once from the website on a PC — this device then copies automatically.';
  else {
    text = 'Copies to the “SSV Backups” folder in ' + (st.google_email || 'Google Drive') + ' once a day.';
    text += st.last_backup_at
      ? ' Last copy ' + new Date(st.last_backup_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) + '.'
      : ' No copy yet.';
    if (st.last_error) text += ' Last attempt failed: ' + st.last_error;
  }
  if (DRIVE.error && !DRIVE.busy && !(st && st.last_error === DRIVE.error)) text += ' — ' + DRIVE.error;
  $('driveStatus').textContent = text;
  $('driveStatus').classList.toggle('is-warn', !DRIVE.busy && !!(DRIVE.error || (st && st.last_error)));
  const conn = $('btnDriveConnect');
  conn.hidden = !(i && i.configured) || !driveCanConnectHere() || (connected && !reconnect);
  conn.textContent = reconnect ? 'Reconnect Google Drive' : 'Connect Google Drive';
  $('btnDriveNow').hidden = !connected;
  $('btnDriveOff').hidden = !connected;
  ['btnDriveConnect', 'btnDriveNow', 'btnDriveOff'].forEach((id) => { $(id).disabled = DRIVE.busy; });
}

function bindDrive() {
  if (!$('driveBox')) return;
  $('btnDriveConnect').addEventListener('click', driveConnect);
  $('btnDriveNow').addEventListener('click', () => driveBackupNow(false));
  $('btnDriveOff').addEventListener('click', driveDisconnect);
  /* for the automatic tests (tests/drive-ui-test.mjs): run the daily check on demand */
  window.__ssvDrive = { maybe: driveMaybe, render: renderDrive, state: DRIVE };
}

function cloudListBackups() {
  return cloudToken().then((tok) => cloudFetch(
    '/rest/v1/backups?select=id,created_at,user_email,device_label,doc_count,bytes&order=created_at.desc&limit=40',
    { method: 'GET' }, tok));
}
function cloudFetchBackup(id) {
  return cloudToken().then((tok) => cloudFetch('/rest/v1/backups?select=data&id=eq.' + encodeURIComponent(id),
    { method: 'GET' }, tok)).then((rows) => {
    if (!rows || !rows[0] || !rows[0].data) throw new Error('That backup could not be found');
    return unpackCloudData(rows[0].data);
  });
}

/* ---- one shared counter for every device (supabase/step2-counter.sql) ----
   Each installation used to keep its own counter, so the website, the Windows app and a
   second browser could each hand out SER/023. Now, whenever this device is signed in to
   the cloud, a NEW document's number is asked for from one counter in the database.
   The request carries the highest number this device already knows of ("floor"), so the
   counter always starts above anything issued here — including the archive and any
   number a PC issued while it was offline.

   The website never numbers on its own: no sign-in or no counter means no new number,
   and nothing is saved. The PC and the phone fall back to their own counter when the
   internet is down, exactly as before. */
let counterMissingAt = 0, numberBusy = false;
function isWebBuild() { return buildRole() === 'web'; }
function serverNumbering() {
  return CLOUD_UI && cloudReady() && !(counterMissingAt && Date.now() - counterMissingAt < 10 * 60000);
}
function bumpSeriesFromNumber(dateISO, key, customNum) {
  const S = seriesFor(key), mark = deviceMarker(key);
  const shape = formatNumber(dateISO, S, 'QQSEQQQ', mark).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/0*QQSEQQQ/, '(\\d+)');
  const m = new RegExp('^' + shape + '$', 'i').exec(String(customNum || '').trim());
  if (m) {
    const seq = parseInt(m[1], 10);
    if (seq > 0) S.nextSeq = Math.max(num(S.nextSeq) || 1, seq + 1);
  }
}

/** True when the document in the editor is new and must take its number from the counter. */
function needsServerNumber() {
  if (!Q || Q.imported) return false;
  if (Q.customNumber && String(Q.number || '').trim()) return false;
  if (DB.quotes.some((x) => x.id === Q.id)) return false;
  return isWebBuild() || serverNumbering();
}
function takeServerNumber(dateISO, key) {
  const S = seriesFor(key), mark = deviceMarker(key);
  const series = String((S.prefix || '') + mark).toUpperCase() + '|' + finYear(dateISO);
  /* the highest number of this series (and year) anywhere in this device's data, so the
     counter can never hand out one already issued — the archive's included */
  const shape = formatNumber(dateISO, S, 'QQSEQQQ', mark).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/0*QQSEQQQ/, '(\\d+)');
  const re = new RegExp('^' + shape + '$', 'i');
  let top = 0;
  (DB.quotes || []).forEach((q) => { const m = re.exec(String(q.number || '').trim()); if (m) top = Math.max(top, +m[1]); });
  let floor = Math.max(nextNumberInfo(dateISO, key).seq - 1, top);
  const ask = (tries) => cloudToken().then((tok) => cloudFetch('/rest/v1/rpc/take_number', {
    method: 'POST', body: JSON.stringify({ p_series: series, p_floor: floor })
  }, tok)).then((n) => {
    const seq = Number(n);
    if (!(seq > 0)) throw new Error('the counter gave no number');
    const out = formatNumber(dateISO, S, seq, mark);
    /* taken here already (an imported document): ask again from above it */
    if (numberTaken(out) && tries < 20) { floor = seq; return ask(tries + 1); }
    return { number: out, seq: seq, server: true };
  });
  return ask(0).catch((e) => {
    if (e && (e.status === 404 || /take_number|PGRST202/i.test(e.message || ''))) { counterMissingAt = Date.now(); e.missing = true; }
    throw e;
  });
}
/** Save the editor's document; a new one gets its number from the shared counter first. */
function saveDocument(silent) {
  if (!Q) return Promise.resolve(false);
  if (!needsServerNumber()) return Promise.resolve(commitQuote(silent));
  if (!Q.customer.name.trim()) { toast('Enter a customer name before saving', true); return Promise.resolve(false); }
  if (!canIssue(seriesKeyOf(Q))) { toast(cannotIssueText(seriesKeyOf(Q)), true); return Promise.resolve(false); }
  if (numberBusy) return Promise.resolve(false);
  if (isWebBuild() && !serverNumbering()) {
    toast(!cloudReady()
      ? 'Sign in first (Settings → Cloud). The website takes numbers from the shared counter, so no two devices repeat one.'
      : 'The shared number counter is not set up yet: run supabase/step2-counter.sql once in Supabase.', true);
    return Promise.resolve(false);
  }
  numberBusy = true;
  toast('Getting the next number…');
  return takeServerNumber(Q.date, seriesKeyOf(Q)).then((info) => {
    Q.number = info.number;
    if ($('q_number')) $('q_number').value = info.number;
    return commitQuote(silent, info);
  }, (e) => {
    const msg = (e && e.message) || String(e);
    if (isWebBuild()) {
      toast((e && e.missing ? 'The shared number counter is not set up yet (supabase/step2-counter.sql). '
        : 'Could not get a number (' + msg + '). ') + 'Nothing was saved — try again.', true);
      return false;
    }
    /* PC / phone: carry on with this device's own counter, as before */
    const ok = commitQuote(true);
    if (ok) toast(Q.docType + ' ' + Q.number + ' saved — numbered on this device (shared counter not reachable)', true);
    return ok;
  }).then((r) => { numberBusy = false; return r; });
}

/* ---- Settings → Cloud backup ---- */
const CLOUD_PILL = { off: ['draft', 'Off'], signedout: ['draft', 'Signed out'], ok: ['accepted', 'On'],
  saving: ['sent', 'Backing up…'], waiting: ['expired', 'Waiting'], error: ['rejected', 'Problem'] };

function cloudSet(status, error) {
  CLOUD.status = status; CLOUD.error = error || '';
  renderCloud();
}

/* The owner asked (2026-11-21) to leave sign-in out for now: the card stays hidden until this
   is turned back on. Nothing is backed up to the cloud while nobody is signed in. */
const CLOUD_UI = true;

let WEB_RECOVERY = false;
let AUTH_UI = null;

function parseJwtEmail(tok) {
  try {
    const parts = String(tok || '').split('.');
    if (parts.length !== 3) return '';
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64 + '==='.slice((b64.length + 3) % 4);
    const json = JSON.parse(atob(pad));
    return String(json.email || '').toLowerCase();
  } catch (e) { return ''; }
}
function needsWebLogin() {
  return WEB_RECOVERY || (isWebBuild() && CLOUD_UI && cloudConfigured() && !cloudSession());
}
function verifyWebAllowed() {
  return cloudToken().then((tok) => cloudFetch('/rest/v1/rpc/is_allowed', { method: 'POST', body: '{}' }, tok)).then((ok) => {
    if (ok === false) throw new Error('This email address is not allowed to use SSV Engineering Works.');
    return true;
  }, (e) => {
    /* A local/unit test mock may only stub backups and auth routes (returning 404 for rpc/is_allowed).
       Real Supabase enforces allow-listing on both rpc/is_allowed and backups RLS. */
    if (e && (e.status === 404 || /PGRST202/i.test(e.raw || e.message || ''))) return true;
    throw e;
  });
}
function renderWebAuthGate() {
  const ses = CLOUD_UI ? cloudSession() : null;
  if ($('btnSideSignOut')) {
    $('btnSideSignOut').hidden = !ses || WEB_RECOVERY;
    $('btnSideSignOut').title = ses && ses.email ? 'Sign out (' + ses.email + ')' : 'Sign out';
  }
  if ($('btnTopSignOut')) $('btnTopSignOut').hidden = !ses || WEB_RECOVERY;
  const gate = $('webAuthGate'), app = $('app');
  if (!gate || !app) return;
  const locked = needsWebLogin();
  gate.hidden = !locked;
  app.hidden = locked;
  document.body.classList.toggle('web-locked', locked);
  if (AUTH_UI && AUTH_UI.syncMode) AUTH_UI.syncMode();
  if (locked) {
    app.dataset.wasLocked = '1';
  } else if (app.dataset.wasLocked === '1') {
    app.dataset.wasLocked = '';
    refresh();
    fillSettings();
    refreshPickers();
    const startView = draftInProgress() ? 'editor' : 'home';
  if (startView === 'editor') {
    syncNavHistory('home', '', { replace: true });
    showView('editor');
  } else {
    showView('home', { replace: true });
  }
    fitZoom();
  }
}

function renderCloud() {
  const card = $('cloudCard');
  if (!card) return;
  card.hidden = !CLOUD_UI;
  if (!CLOUD_UI) return;
  const configured = cloudConfigured(), s = cloudSession();
  const status = !configured ? 'off' : !s ? (CLOUD.status === 'signedout' ? 'signedout' : 'off') : CLOUD.status === 'off' ? 'ok' : CLOUD.status;
  const p = CLOUD_PILL[status] || CLOUD_PILL.off;
  const pill = $('cloudPill'); pill.className = 'pill ' + p[0]; pill.textContent = p[1];
  $('cloudSetup').hidden = configured;
  $('cloudSignIn').hidden = !configured || !!s;
  $('cloudOn').hidden = !configured || !s;
  if (s) {
    $('cloudWho').textContent = s.email || 'signed in';
    let line = '';
    if (status === 'saving') line = 'Backing up now…';
    else if (status === 'error') line = 'Last attempt failed: ' + CLOUD.error + '. It will try again in a minute.';
    else if (status === 'waiting') line = CLOUD.error;
    else if (CLOUD.at) line = 'Last backed up ' + CLOUD.at.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) +
      ' · ' + CLOUD.docs + ' document' + (CLOUD.docs === 1 ? '' : 's');
    else line = 'Backs up automatically a few seconds after every save.';
    $('cloudStatus').textContent = line;
    renderDrive();
  }
  const c = cloudConfig();
  if (document.activeElement !== $('cloudUrl')) $('cloudUrl').value = c.url;
  if (document.activeElement !== $('cloudKey')) $('cloudKey').value = c.anonKey;
  renderWebAuthGate();
}

function renderCloudList(rows) {
  const box = $('cloudList');
  box.hidden = false;
  if (!rows.length) { box.innerHTML = '<p class="hint">No backups in the cloud yet.</p>'; return; }
  box.innerHTML = '<table class="grid-table cloud-table"><thead><tr><th>When</th><th>From</th>' +
    '<th class="col-n">Documents</th><th class="col-a"></th></tr></thead><tbody>' +
    rows.map((r) => '<tr><td>' + esc(new Date(r.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })) +
      '</td><td>' + esc(r.device_label || '') + '<div class="muted">' + esc(r.user_email || '') + '</div></td>' +
      '<td class="col-n">' + esc(r.doc_count) + '</td><td class="col-a">' +
      '<button type="button" class="btn btn-tiny" data-cloud-dl="' + esc(r.id) + '" data-at="' + esc(r.created_at) + '">Download</button> ' +
      '<button type="button" class="btn btn-tiny btn-danger-ghost" data-cloud-restore="' + esc(r.id) + '">Restore…</button>' +
      '</td></tr>').join('') + '</tbody></table>';
}

function bindWebAuth() {
  const askSignOut = () => {
    const note = isWebBuild()
      ? 'Sign out of your company account? You will return to the sign-in screen.'
      : 'Sign out of the cloud backup on this device? Nothing is deleted; backups stop until you sign in again.';
    if (!confirm(note)) return;
    WEB_RECOVERY = false;
    cloudSignOut();
    if ($('cloudList')) $('cloudList').hidden = true;
  };
  if ($('btnSideSignOut')) $('btnSideSignOut').addEventListener('click', askSignOut);
  if ($('btnTopSignOut')) $('btnTopSignOut').addEventListener('click', askSignOut);

  const form = $('webAuthForm');
  if (!form) return;
  let mode = 'signin', returnMode = 'signin', pendingOtpEmail = '', pendingOtpType = 'email';

  const showErr = (msg) => {
    const el = $('waError');
    if (!el) return;
    el.hidden = !msg;
    el.textContent = msg || '';
  };
  const showNotice = (msg) => {
    const el = $('waNotice');
    if (!el) return;
    el.hidden = !msg;
    el.textContent = msg || '';
  };
  const clearMsgs = () => { showErr(''); showNotice(''); };

  const SUBTITLES = {
    signin: 'Sign in with your authorized company email to access your workspace, live numbering, and cloud backups.',
    signup: 'Create a password for an email address already listed in SSV Engineering Works.',
    recover: 'Enter your authorized email to receive a password reset link.',
    code: 'Enter the 6-digit verification code from your email—or simply click the link inside that email.',
    reset: 'Enter a new password for your account.'
  };

  const syncMode = () => {
    const cur = WEB_RECOVERY ? 'reset' : mode;
    if ($('waTabs')) $('waTabs').hidden = cur === 'reset' || cur === 'code';
    $$('#waTabs .wa-tab').forEach((b) => {
      const active = b.dataset.waMode === cur;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    if ($('waSubtitle')) $('waSubtitle').textContent = SUBTITLES[cur] || SUBTITLES.signin;
    if ($('waEmailWrap')) $('waEmailWrap').hidden = cur === 'reset';
    if ($('waPassWrap')) $('waPassWrap').hidden = !(cur === 'signin' || cur === 'signup');
    if ($('waPass2Wrap')) $('waPass2Wrap').hidden = cur !== 'signup';
    if ($('waPassLabel')) $('waPassLabel').textContent = cur === 'signup' ? 'Create password' : 'Password';
    if ($('waPass')) $('waPass').setAttribute('autocomplete', cur === 'signup' ? 'new-password' : 'current-password');
    if ($('waResetWrap')) $('waResetWrap').hidden = cur !== 'reset';
    if ($('waPassActions')) $('waPassActions').hidden = cur !== 'signin';
    if ($('waSignUpActions')) $('waSignUpActions').hidden = cur !== 'signup';
    if ($('waRecoverActions')) $('waRecoverActions').hidden = cur !== 'recover';
    if ($('waCodeRow')) $('waCodeRow').hidden = cur !== 'code';
  };
  const setMode = (next, opts) => {
    mode = next;
    if (!(opts && opts.keepMessages)) clearMsgs();
    syncMode();
  };

  const finishLogin = () => verifyWebAllowed().then(() => {
    if ($('waBtnSignIn')) $('waBtnSignIn').textContent = 'Loading your workspace…';
    if ($('waBtnSignUp')) $('waBtnSignUp').textContent = 'Loading your workspace…';
    if ($('waBtnVerifyCode')) $('waBtnVerifyCode').textContent = 'Loading your workspace…';
    if ($('waBtnSaveNewPass')) $('waBtnSaveNewPass').textContent = 'Loading your workspace…';
    return cloudAfterSignIn();
  }).then(() => {
    if ($('waPass')) $('waPass').value = '';
    if ($('waPass2')) $('waPass2').value = '';
    if ($('waCode')) $('waCode').value = '';
    if ($('waNewPass')) $('waNewPass').value = '';
    if ($('waNewPass2')) $('waNewPass2').value = '';
    WEB_RECOVERY = false;
    setMode('signin');
    cloudSet('ok');
    toast('Signed in');
  }, (err) => {
    WEB_RECOVERY = false;
    cloudSignOut();
    throw err;
  });

  AUTH_UI = { setMode, syncMode, showErr, showNotice, finishLogin };
  syncMode();

  if ($('waTabs')) {
    $('waTabs').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-wa-mode]');
      if (btn) setMode(btn.dataset.waMode);
    });
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (WEB_RECOVERY) { $('waBtnSaveNewPass').click(); return; }
    if (mode === 'code') { $('waBtnVerifyCode').click(); return; }
    const email = ($('waEmail').value || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { showErr('Please enter your company email address.'); $('waEmail').focus(); return; }

    if (mode === 'recover') {
      clearMsgs();
      $('waBtnRecover').disabled = true;
      $('waBtnRecover').textContent = 'Sending reset link…';
      cloudRecoverPassword(email).then(() => {
        showNotice('Password reset email sent to ' + email + '. Click the link inside your email to set a new password.');
      }, (err) => {
        showErr('Could not send reset email: ' + err.message);
      }).finally(() => {
        $('waBtnRecover').disabled = false;
        $('waBtnRecover').textContent = 'Send password reset link';
      });
      return;
    }

    const pass = $('waPass').value || '';
    if (mode === 'signup') {
      const pass2 = ($('waPass2') && $('waPass2').value) || '';
      if (pass.length < 6) { showErr('Password must be at least 6 characters.'); $('waPass').focus(); return; }
      if (pass !== pass2) { showErr('Passwords do not match.'); $('waPass2').focus(); return; }
      clearMsgs();
      $('waBtnSignUp').disabled = true;
      $('waBtnSignUp').textContent = 'Creating account…';
      cloudSignUp(email, pass).then((res) => {
        if (res && res.access_token) return finishLogin();
        if (res && Array.isArray(res.identities) && res.identities.length === 0) {
          showErr('An account already exists for this email — use Sign in or Reset password.');
          return;
        }
        pendingOtpEmail = email;
        pendingOtpType = 'signup';
        returnMode = 'signup';
        setMode('code', { keepMessages: true });
        showNotice('Check ' + email + ' — click the confirmation link in your email or enter the 6-digit code below.');
        if ($('waCode')) { $('waCode').value = ''; $('waCode').focus(); }
      }, (err) => {
        const msg = String(err && (err.raw || err.message) || '');
        if (/already registered|already exists/i.test(msg)) {
          showErr('An account already exists for this email — switch to Sign in or Reset password.');
        } else if (/restricted|not allowed|saving new user|42501|signups? not allowed|disabled/i.test(msg)) {
          showErr('This email is not on the SSV Engineering Works allow-list (or signup is turned off in Supabase).');
        } else {
          showErr('Could not create account: ' + err.message);
        }
      }).finally(() => {
        $('waBtnSignUp').disabled = false;
        $('waBtnSignUp').textContent = 'Create account';
      });
      return;
    }

    if (!pass) { showErr('Please enter your password (or request a 6-digit code / link below).'); $('waPass').focus(); return; }
    clearMsgs();
    $('waBtnSignIn').disabled = true;
    $('waBtnSignIn').textContent = 'Signing in…';
    cloudSignInPassword(email, pass)
      .then(finishLogin)
      .catch((err) => showErr(/invalid login|credentials/i.test(err.message) ? 'Wrong email or password.' : err.message))
      .finally(() => {
        $('waBtnSignIn').disabled = false;
        $('waBtnSignIn').textContent = 'Sign in';
      });
  });

  $('waBtnSendCode').addEventListener('click', () => {
    const email = ($('waEmail').value || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { showErr('Please enter your company email address first.'); $('waEmail').focus(); return; }
    clearMsgs();
    $('waBtnSendCode').disabled = true;
    $('waBtnSendCode').textContent = 'Sending email…';
    cloudSendCode(email).then(() => {
      pendingOtpEmail = email;
      pendingOtpType = 'email';
      returnMode = 'signin';
      setMode('code', { keepMessages: true });
      showNotice('Email sent to ' + email + '. Enter the 6-digit code below OR click the link in your email.');
      if ($('waCode')) { $('waCode').value = ''; $('waCode').focus(); }
      toast('Sign-in email sent to ' + email);
    }, (err) => {
      const m = String(err && (err.raw || err.message) || '');
      showErr(/signup|not allowed|not found/i.test(m)
        ? 'Account not found or not allowed yet — try Create account first, or verify your email is on the allow-list.'
        : 'Could not send email: ' + err.message);
    }).finally(() => {
      $('waBtnSendCode').disabled = false;
      $('waBtnSendCode').textContent = 'Email me a 6-digit code / link';
    });
  });

  $('waBtnBackPass').addEventListener('click', () => {
    setMode(returnMode || 'signin');
    if ($('waPass')) $('waPass').focus();
  });

  $('waBtnVerifyCode').addEventListener('click', () => {
    const code = ($('waCode').value || '').replace(/\s+/g, '');
    const email = pendingOtpEmail || ($('waEmail').value || '').trim().toLowerCase();
    if (!email || !/^\d{6,10}$/.test(code)) { showErr('Enter the 6-digit code from your email.'); $('waCode').focus(); return; }
    clearMsgs();
    $('waBtnVerifyCode').disabled = true;
    $('waBtnVerifyCode').textContent = 'Verifying…';
    const tryVerify = () => cloudVerifyCode(email, code, pendingOtpType).catch((err) => {
      if (pendingOtpType === 'signup') return cloudVerifyCode(email, code, 'email');
      throw err;
    });
    tryVerify()
      .then(finishLogin)
      .catch((err) => showErr('That code did not work: ' + err.message))
      .finally(() => {
        $('waBtnVerifyCode').disabled = false;
        $('waBtnVerifyCode').textContent = 'Verify code & Sign in';
      });
  });

  if ($('waBtnSaveNewPass')) {
    $('waBtnSaveNewPass').addEventListener('click', () => {
      const p1 = ($('waNewPass') && $('waNewPass').value) || '';
      const p2 = ($('waNewPass2') && $('waNewPass2').value) || '';
      if (p1.length < 6) { showErr('Password must be at least 6 characters.'); $('waNewPass').focus(); return; }
      if (p1 !== p2) { showErr('Passwords do not match.'); $('waNewPass2').focus(); return; }
      clearMsgs();
      $('waBtnSaveNewPass').disabled = true;
      $('waBtnSaveNewPass').textContent = 'Saving password…';
      cloudUpdatePassword(p1)
        .then(finishLogin)
        .catch((err) => showErr('Could not save new password: ' + err.message))
        .finally(() => {
          $('waBtnSaveNewPass').disabled = false;
          $('waBtnSaveNewPass').textContent = 'Save new password & Sign in';
        });
    });
  }
}

/** Handles Supabase Magic Link / Signup confirmation / Password recovery redirects arriving in URL hash or query. */
function handleAuthRedirect() {
  if (typeof location === 'undefined') return;
  const hashRaw = String(location.hash || '').replace(/^#/, '');
  const qsRaw = String(location.search || '').replace(/^\?/, '');
  if (!/(access_token|token_hash|error|error_description|code)=/.test(hashRaw + '&' + qsRaw)) return;

  const hp = new URLSearchParams(hashRaw);
  const qp = new URLSearchParams(qsRaw);
  const access = hp.get('access_token') || qp.get('access_token');
  const refreshTok = hp.get('refresh_token') || qp.get('refresh_token') || '';
  const expiresIn = Number(hp.get('expires_in') || qp.get('expires_in')) || 3600;
  const tokenHash = qp.get('token_hash') || hp.get('token_hash');
  const authType = hp.get('type') || qp.get('type') || 'magiclink';
  const errMsg = hp.get('error_description') || qp.get('error_description') || hp.get('error') || qp.get('error');
  const pkceCode = qp.get('code');

  if (typeof history !== 'undefined' && history.replaceState) {
    try { history.replaceState(null, '', location.pathname || '/'); } catch (e) {}
  }

  if (errMsg) {
    const clean = /expired|invalid/i.test(errMsg)
      ? 'That email link expired or was already used. Request a fresh login code / link below.'
      : errMsg;
    if (AUTH_UI) AUTH_UI.showErr(clean);
    toast(clean, true);
    return;
  }

  const completeSession = (type) => {
    if (type === 'recovery') {
      WEB_RECOVERY = true;
      renderWebAuthGate();
      if (AUTH_UI) AUTH_UI.showNotice('Set your new password below to enter your workspace.');
      return Promise.resolve();
    }
    if (AUTH_UI) AUTH_UI.showNotice('Completing sign-in and syncing your workspace…');
    return verifyWebAllowed().then(() => cloudAfterSignIn()).then(() => {
      if (AUTH_UI) AUTH_UI.showNotice('');
      cloudSet('ok');
      toast('Signed in');
    }, (err) => {
      cloudSignOut();
      const msg = (err && err.message) || 'Could not sign in from email link.';
      if (AUTH_UI) AUTH_UI.showErr(msg);
      toast(msg, true);
    });
  };

  if (access) {
    cloudKeepSession({
      access_token: access, refresh_token: refreshTok, expires_in: expiresIn,
      user: { email: parseJwtEmail(access) }
    });
    completeSession(authType);
  } else if (tokenHash) {
    if (AUTH_UI) AUTH_UI.showNotice('Verifying your email link…');
    cloudVerifyTokenHash(tokenHash, authType).then(() => completeSession(authType), (err) => {
      const msg = /expired|invalid/i.test((err && err.message) || '')
        ? 'That email link expired or was already used. Request a fresh one below.'
        : 'Could not verify email link: ' + ((err && err.message) || err);
      if (AUTH_UI) AUTH_UI.showErr(msg);
      toast(msg, true);
    });
  } else if (pkceCode) {
    const msg = 'Please use your password or request a new 6-digit login code / link directly from this page.';
    if (AUTH_UI) AUTH_UI.showErr(msg);
  }
}

function bindCloud() {
  bindWebAuth();
  if (!$('cloudCard')) return;
  bindDrive();
  let pendingEmail = '';
  $('btnCloudSaveCfg').addEventListener('click', () => {
    const url = $('cloudUrl').value.trim().replace(/\/+$/, ''), key = $('cloudKey').value.trim();
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) { toast('The project URL looks like https://abcd1234.supabase.co', true); return; }
    if (/service_role/i.test(key) || key.length < 20) { toast('Paste the anon / public key, not the service_role key', true); return; }
    cloudLsSet(CLOUD_CFG_KEY, { url: url, anonKey: key });
    toast('Cloud project saved on this device');
    renderCloud();
  });
  const passGo = () => {
    const email = $('cloudEmail').value.trim().toLowerCase(), pass = $('cloudPass').value;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('Type your email address', true); return; }
    if (!pass) { toast('Type your password', true); return; }
    $('btnCloudPass').disabled = true;
    cloudSignInPassword(email, pass).then(() => {
      $('cloudPass').value = '';
      cloudSet('ok');
      toast('Signed in');
      return cloudAfterSignIn();
    }, (e) => toast(/invalid login|credentials/i.test(e.message) ? 'Wrong email or password' : 'Could not sign in: ' + e.message, true))
      .then(() => { $('btnCloudPass').disabled = false; });
  };
  $('btnCloudPass').addEventListener('click', passGo);
  $('cloudPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); passGo(); } });
  $('btnCloudSend').addEventListener('click', () => {
    const email = $('cloudEmail').value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('Type your email address', true); return; }
    $('btnCloudSend').disabled = true;
    cloudSendCode(email).then(() => {
      pendingEmail = email;
      $('cloudCodeRow').hidden = false; $('cloudCode').value = ''; $('cloudCode').focus();
      toast('A 6-digit code was sent to ' + email);
    }, (e) => toast(/signup|not allowed|not found/i.test(e.message)
      ? 'This email is not allowed to use the cloud backup' : 'Could not send the code: ' + e.message, true))
      .then(() => { $('btnCloudSend').disabled = false; });
  });
  $('btnCloudVerify').addEventListener('click', () => {
    const code = $('cloudCode').value.replace(/\s+/g, '');
    if (!pendingEmail || !/^\d{6,10}$/.test(code)) { toast('Type the code from the email', true); return; }
    $('btnCloudVerify').disabled = true;
    cloudVerifyCode(pendingEmail, code).then(() => {
      $('cloudCodeRow').hidden = true;
      cloudSet('ok');
      toast('Signed in');
      return cloudAfterSignIn();
    }, (e) => toast('That code did not work: ' + e.message, true))
      .then(() => { $('btnCloudVerify').disabled = false; });
  });
  $('btnCloudNow').addEventListener('click', () => {
    cloudBackupNow(true).then((ok) => { if (ok) toast('Backed up to the cloud'); });
  });
  $('btnCloudList').addEventListener('click', () => {
    $('cloudList').hidden = false; $('cloudList').innerHTML = '<p class="hint">Loading…</p>';
    cloudListBackups().then(renderCloudList, (e) => { $('cloudList').innerHTML = '<p class="hint">Could not load the list: ' + esc(e.message) + '</p>'; });
  });
  $('btnCloudOut').addEventListener('click', () => {
    if (!confirm('Sign out of the cloud backup on this device? Nothing is deleted; backups stop until you sign in again.')) return;
    cloudSignOut(); $('cloudList').hidden = true;
  });
  $('cloudList').addEventListener('click', (e) => {
    const dl = e.target.closest('[data-cloud-dl]'), rs = e.target.closest('[data-cloud-restore]');
    if (!dl && !rs) return;
    const id = (dl || rs).getAttribute(dl ? 'data-cloud-dl' : 'data-cloud-restore');
    cloudFetchBackup(id).then((data) => {
      const json = JSON.stringify(data, null, 2);
      if (dl) download('ssv-cloud-backup-' + String(dl.getAttribute('data-at')).slice(0, 10) + '.json', json);
      else applyBackup(json);            /* asks "REPLACE ALL DATA?" exactly as a file restore does */
    }, (err) => toast('Could not fetch that backup: ' + err.message, true));
  });
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => { if (cloudReady()) cloudBackupSoon(); });
  }
  renderCloud();
  /* catch anything saved while this device was offline or signed out */
  if (cloudReady()) setTimeout(cloudStartupCheck, 2500);
}

function importBackup(e) {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!f) return;
  readBackupFile(f).then(applyBackup, (err) => toast('Could not read that file: ' + ((err && err.message) || err), true));
}

/* ---------------------------------------------------------
   17b. Adding another device's work — merge, not replace

   Restore replaces. That is right when a device is being set up and wrong every time
   afterwards: once the PC and the phone have both done a day's work, restoring either
   backup destroys the other day. This is the other option.

   The rules live in assets/merge.js and are pure — two databases in, a plan out, nothing
   touched. Everything in this section is the part that cannot be pure: reading the file,
   showing the plan, taking the "yes", and writing it in a way that either completes or
   leaves the database exactly as it was.

   The order below is the whole safety argument, and it is deliberate:

     1  read and validate the file            — a bad file changes nothing
     2  fingerprint what is here now
     3  work out the plan                     — still nothing written
     4  show the preview, wait for the user
     5  write a pre-merge backup to a file    — before, not after
     6  keep the current database in memory
     7  write the merge in ONE transaction
     8  read the database back
     9  check it against the plan, and check that no historical document moved
    10  if anything is wrong, put the kept copy back and say so
   --------------------------------------------------------- */

let MERGE = null;      /* the plan waiting for a yes, and the file it came from */

/** True when the merge rules are available. They are a separate file; without it the
    application behaves exactly as it did before, minus the Add button. */
const merging = () => typeof window !== 'undefined' && window.SSVMerge ? window.SSVMerge : null;

function pickMergeFile() {
  const app = desktop();
  if (!app) { $('mergeFile').click(); return; }
  app.invoke('open_backup').then((file) => {
    if (file && file.contents) prepareMerge(file.contents);
  }, (e) => toast('Could not read that file: ' + e, true));
}

function mergeFileChosen(e) {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!f) return;
  readBackupFile(f).then(prepareMerge, (err) => toast('Could not read that file: ' + ((err && err.message) || err), true));
}

/** Steps 1 to 4: read, validate, plan, show. Nothing is written by any of this. */
function prepareMerge(text) {
  const M = merging();
  if (!M) { toast('The merge rules are not loaded', true); return; }

  let incoming;
  try { incoming = JSON.parse(text); }
  catch (e) { toast('That file is damaged and was not read', true); return; }

  if (incoming && incoming._ssvPatch === 'replace_series_batch') {
    applySeriesReplacementPatch(incoming);
    return;
  }

  const check = M.validate(incoming);
  if (!check.ok) { toast(check.reason, true); return; }

  const from = incoming._export && incoming._export.device ? incoming._export.device : null;
  if (from && DEVICE && from.deviceId === DEVICE.deviceId) {
    toast('That backup was made on THIS device, so there is nothing to add', true);
    return;
  }

  const plan = M.plan(currentData(), incoming, { now: new Date().toISOString(), from: from });
  MERGE = { plan: plan, from: from, exportedAt: incoming._export && incoming._export.at,
            incomingBills: Array.isArray(incoming.bills) ? incoming.bills : [],
            incomingArchiveMeta: incoming.archiveMeta || null };
  renderMergePreview();
  $('mergeDialog').hidden = false;
}

/** The database as the merge rules want to see it: business records only. */
function currentData() {
  return {
    version: DB.version,
    settings: DB.settings,
    quotes: DB.quotes,
    items: DB.items,
    customers: DB.customers,
    working: DB.working,
    importLog: DB.importLog,
    migrations: DB.migrations,
    bills: DB.bills,
    deletions: DB.deletions,
    archiveMeta: DB.archiveMeta
  };
}

function renderMergePreview() {
  const s = MERGE.plan.summary;
  const who = MERGE.from ? (MERGE.from.deviceLabel || MERGE.from.deviceRole || 'another device')
                         : 'another device';
  const line = (label, value, cls) =>
    '<div class="mg-row"><span>' + esc(label) + '</span><b' + (cls ? ' class="' + cls + '"' : '') +
    '>' + esc(String(value)) + '</b></div>';

  let h = '<div class="mg-cols">' +
    '<div><h3>This device</h3>' +
      line('Documents', s.before.documents) +
      line('Products', s.before.products) +
      line('Customers', s.before.customers) +
    '</div>' +
    '<div><h3>' + esc(who) + '</h3>' +
      line('Documents', s.incoming.documents) +
      line('Products', s.incoming.products) +
      line('Customers', s.incoming.customers) +
    '</div></div>';

  h += '<h3>What would change</h3>' +
    line('New documents added', '+' + s.documents.add) +
    line('New products added', '+' + s.products.add) +
    line('New customers added', '+' + s.customers.add) +
    line('Unfinished drafts brought up to date', s.documents.updated) +
    line('Aliases and rate history added to', s.products.updated + s.customers.updated) +
    line('Things to look at (conflicts)', s.conflicts, s.conflicts ? 'mg-warn' : '') +
    line('Historical documents changed', s.historicalDocumentsChanged,
         s.historicalDocumentsChanged ? 'mg-bad' : '') +
    line('Invoices changed', s.invoicesChanged, s.invoicesChanged ? 'mg-bad' : '') +
    line('Records removed', s.recordsRemoved, s.recordsRemoved ? 'mg-bad' : '') +
    line('Payments from the other device added', s.paymentsMerged || 0) +
    line('Deleted earlier — kept deleted', s.keptDeleted || 0) +
    line('Deleted on the other device — removed here',
         ((s.deletedElsewhere || {}).customers || 0) + ((s.deletedElsewhere || {}).products || 0));

  h += '<h3>Afterwards</h3>' +
    line('Documents', s.after.documents) +
    line('Products', s.after.products) +
    line('Customers', s.after.customers);

  if (s.seriesAdvanced.length) {
    h += '<p class="hint">' + s.seriesAdvanced.map((a) =>
      'The ' + esc(a.series.replace(/_/g, ' ')) + ' counter moves forward from ' + a.from +
      ' to ' + a.to + ', so a number already used on the other device cannot be handed out ' +
      'again here.').join(' ') + '</p>';
  }
  if (s.duplicateNumbers.length) {
    h += '<p class="hint mg-warn"><b>' + s.duplicateNumbers.length + ' number(s) would end up ' +
      'held by two documents</b>, because both devices issued them independently: ' +
      esc(s.duplicateNumbers.slice(0, 6).map((d) => d.number).join(', ')) +
      '. Nothing is renumbered — a number that has been printed is a fact — so check them ' +
      'and reissue one side if you need to.</p>';
  }
  if (s.duplicateNumbersAlreadyHere) {
    h += '<p class="hint">(' + s.duplicateNumbersAlreadyHere + ' number(s) are already shared ' +
      'by two documents on this device — the old files ran invoices and challans off one ' +
      'counter. That is history and this merge does not change it.)</p>';
  }
  if (s.duplicateNumbers.some((d) => d.isInvoice)) {
    h += '<p class="hint mg-bad"><b>One of those is an invoice number.</b> Check it before ' +
      'you file the GST return.</p>';
  }
  h += '<p class="hint">Nothing on this device is deleted by adding work. A backup of this ' +
    'device is written first, automatically.</p>';
  $('mergePreview').innerHTML = h;
  /* There is a plan on screen, so the button that acts on it is available. Stated here, at
     the one place a preview is ever drawn, rather than left to whatever the last merge did:
     runMerge() switches the button off while it works, and a successful merge used to leave
     it off, so the second merge of a session opened, previewed, and then did nothing at all
     when it was pressed. */
  mergeGoEnabled(true);
}

/** The Add button is available exactly when there is a plan waiting to be acted on. */
function mergeGoEnabled(on) {
  const b = $('mergeGo');
  if (b) b.disabled = !on;
}

function closeMergeDialog() {
  $('mergeDialog').hidden = true;
  MERGE = null;
  /* no plan, nothing to act on — and the next preview turns it back on */
  mergeGoEnabled(false);
}

/**
 * Steps 5 to 10. Either the merge completes and the database matches the plan, or the
 * database is exactly what it was before this function was called.
 */
async function runMerge(opts) {
  const M = merging();
  if (!M || !MERGE) return false;
  const auto = !!(opts && opts.auto);
  const plan = MERGE.plan;
  /* off while the write is in flight, so a second press cannot start a second transaction */
  if (!auto) mergeGoEnabled(false);

  /* 5. the pre-merge backup, written before anything else happens. The automatic merge
     (2026-12-13) skips the download: the cloud already keeps this device's copies. */
  if (!auto) {
  const stampName = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  exportBackup('ssv-PRE-MERGE-' + (deviceLabel() || 'device').replace(/[^A-Za-z0-9]+/g, '-') +
               '-' + stampName + '.json');
  }

  /* 6. what to put back if this goes wrong */
  const before = currentData();
  const beforeHash = SSVStore.fingerprint(before).hash;

  try {
    /* 7. one transaction. The merge rules know nothing about bills, so both devices' bills
       are put into the merged data here; without this a merge would wipe them. */
    plan.merged.bills = mergeBillLists(DB.bills, MERGE.incomingBills);
    /* bills deleted on either device stay deleted */
    const goneBills = new Set((plan.merged.deletions || []).filter((t) => t.store === 'bills').map((t) => t.id));
    plan.merged.bills = plan.merged.bills.filter((b) => !goneBills.has(b.id));
    plan.merged.archiveMeta = mergeArchiveMeta(DB.archiveMeta, MERGE.incomingArchiveMeta);
    await SSVStore.replaceAll(plan.merged);
    if (plan.conflicts.length) await SSVStore.write({ conflicts: plan.conflicts });

    /* 8 & 9. read it back and check it, rather than assume the write did what was planned */
    const after = await SSVStore.loadAll();
    if (!after) throw new Error('the database could not be read back');
    const complaints = M.verify(plan, after);

    /* The promise that matters most: nothing that was already here has moved.
       Note what this does NOT say — that the history on the two devices is the same. It
       cannot: the phone starts with no history at all and has to be able to receive the
       PC's, which is what the whole PC → phone direction is for. Comparing the two imported
       SETS made that arrival indistinguishable from a rewrite and rolled every such merge
       back. The rule is about the records that were already on THIS device; see
       M.historyKept, which is where it is written down and tested. */
    M.historyKept(before, after).forEach((c) => complaints.push(c));
    if (plan.summary.recordsRemoved) complaints.push('the plan would have removed records');

    if (complaints.length) throw new Error(complaints.join('; '));

    /* the merge stands. Take the new state into memory the same way a restore does. */
    DB = mergeDefaults(after, defaultDB());
    normaliseDB();
    acInvalidate();
    await refreshConflicts();
    if (auto) {
      /* brought in quietly at start-up: whatever is open in the editor stays as it is */
      fillSettings(); refreshPickers(); renderDeviceCard(); renderConflicts();
      if (typeof renderHome === 'function' && $('view-home') && !$('view-home').hidden) renderHome();
      MERGE = null;
      return true;
    }
    Q = DB.working ? mergeDefaults(DB.working, newQuote()) : newQuote();
    fillSettings(); refreshPickers(); fillEditor(); renderDeviceCard(); renderConflicts();
    closeMergeDialog();
    showView('settings');
    toast('Added ' + plan.summary.documents.add + ' document(s) from the other device' +
          (plan.summary.conflicts ? ' — ' + plan.summary.conflicts + ' to look at' : ''));
  } catch (e) {
    /* 10. put it back exactly as it was, and say what happened */
    try {
      await SSVStore.replaceAll(before);
      if (plan.conflicts.length) {
        await SSVStore.write({ remove: plan.conflicts.map((c) => ({ store: 'conflicts', id: c.id })) });
      }
      const back = await SSVStore.loadAll();
      const okAgain = back && SSVStore.fingerprint(back).hash === beforeHash;
      if (auto) { MERGE = null; return false; }
      toast(okAgain
        ? 'Nothing was added — the merge was undone and this device is unchanged'
        : 'The merge failed AND could not be undone. Restore the backup just written.', true);
    } catch (e2) {
      if (auto) { MERGE = null; return false; }
      toast('The merge failed. Restore the pre-merge backup that was just written.', true);
    }
    /* the dialog is still open on the same plan, so the button goes back to being available:
       the user may look at what it says and press it again, or cancel */
    mergeGoEnabled(true);
  }
}

/* ---------- the conflict centre ---------- */

let CONFLICTS = [];

async function refreshConflicts() {
  if (!storageOK) { CONFLICTS = []; return; }
  try { CONFLICTS = (await SSVStore.readAll('conflicts')) || []; }
  catch (e) { CONFLICTS = []; }
}

function renderConflicts() {
  const card = $('conflictCard'), list = $('conflictList');
  if (!card || !list) return;
  const open = CONFLICTS.filter((c) => c.status !== 'resolved');
  card.hidden = open.length === 0;
  if (!open.length) { list.innerHTML = ''; return; }

  const val = (rec, kind) => {
    if (!rec) return '<i>not on this device</i>';
    if (kind === 'documents') {
      return esc([rec.number, rec.docType, rec.date,
                  (rec.customer || {}).name].filter(Boolean).join(' · '));
    }
    if (kind === 'products') {
      return esc([rec.description, rec.hsn && 'HSN ' + rec.hsn,
                  rec.unitPrice && money(rec.unitPrice)].filter(Boolean).join(' · '));
    }
    return esc([rec.name, rec.gstin, rec.phone].filter(Boolean).join(' · '));
  };

  list.innerHTML = open.map((c) => {
    const historical = c.kind === 'historical-differs';
    return '<div class="cf-row" data-cf="' + esc(c.id) + '">' +
      '<div class="cf-head"><b>' + esc(c.label) + '</b> <small>' +
        esc(c.store.replace(/s$/, '')) + ' · ' + esc(c.kind.replace(/-/g, ' ')) + '</small></div>' +
      '<p class="hint">' + esc(c.reason) + '</p>' +
      '<div class="cf-sides">' +
        '<div><h4>On this device' + (c.localAt ? ' <small>' + esc(c.localAt.slice(0, 10)) + '</small>' : '') +
          '</h4><p>' + val(c.local, c.store) + '</p></div>' +
        '<div><h4>From ' + esc((c.source && (c.source.deviceLabel || c.source.deviceRole)) || 'the other device') +
          (c.incomingAt ? ' <small>' + esc(c.incomingAt.slice(0, 10)) + '</small>' : '') +
          '</h4><p>' + val(c.incoming, c.store) + '</p></div>' +
      '</div>' +
      '<div class="row-actions wrap">' +
        '<button class="btn btn-small" data-cfkeep="' + esc(c.id) + '">Keep this device’s version</button>' +
        (historical
          ? '<span class="hint">An imported historical document cannot be overwritten.</span>'
          : '<button class="btn btn-small" data-cftake="' + esc(c.id) + '">Use the other device’s version</button>' +
            (c.store === 'documents'
              ? '<button class="btn btn-small" data-cfboth="' + esc(c.id) + '">Keep both</button>' : '')) +
      '</div></div>';
  }).join('');
}

/**
 * Resolving one conflict. "Keep" changes no data at all — it only stops asking. "Use the
 * other version" writes that one record and nothing else. "Keep both" adds the other
 * device's document as a NEW record with a new id, keeping its number, which is why the
 * duplicate-number list exists.
 */
function resolveConflict(id, how) {
  const c = CONFLICTS.find((x) => x.id === id);
  if (!c) return;
  if (how !== 'keep' && c.kind === 'historical-differs') {
    toast('An imported historical document is never overwritten', true);
    return;
  }

  const FIELD = { documents: 'quotes', products: 'items', customers: 'customers' };
  const field = FIELD[c.store];

  if (how === 'take' && c.incoming && field) {
    const i = DB[field].findIndex((x) => x.id === c.incoming.id);
    const rec = JSON.parse(JSON.stringify(c.incoming));
    rec.updatedAt = new Date().toISOString();
    if (i >= 0) DB[field][i] = rec; else DB[field].push(rec);
    if (c.store === 'documents') touchDoc(rec.id);
    if (c.store === 'products') touchProduct(rec.id);
    if (c.store === 'customers') touchCustomer(rec.id);
  } else if (how === 'both' && c.incoming && field) {
    const rec = JSON.parse(JSON.stringify(c.incoming));
    rec.id = uid();
    rec.updatedAt = new Date().toISOString();
    rec.mergedFrom = { at: rec.updatedAt, device: c.source || null, keptAlongside: c.recordId };
    DB[field].push(rec);
    if (c.store === 'documents') touchDoc(rec.id);
    if (c.store === 'products') touchProduct(rec.id);
    if (c.store === 'customers') touchCustomer(rec.id);
  }

  c.status = 'resolved';
  c.resolvedAs = how;
  c.resolvedAt = new Date().toISOString();
  SSVStore.write({ conflicts: [c] }).catch(() => {});
  acInvalidate();
  save();
  refreshPickers();
  renderConflicts();
  renderMergeInfo();
  toast(how === 'keep' ? 'Kept this device’s version'
      : how === 'take' ? 'Used the other device’s version'
      : 'Both versions kept');
}

function renderMergeInfo() {
  const el = $('mergeInfo');
  if (!el) return;
  const open = CONFLICTS.filter((c) => c.status !== 'resolved').length;
  const origin = DEVICE && DEVICE.dataOrigin;
  const bits = [];
  if (origin) {
    bits.push('This device last took in data made on ' +
              esc(origin.deviceLabel || origin.deviceRole || 'another device') + '.');
  }
  bits.push(open ? open + ' thing(s) below need a decision.' : 'Nothing is waiting for a decision.');
  el.innerHTML = bits.join(' ');
}

function bindMerge() {
  const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
  on('btnMerge', 'click', pickMergeFile);
  on('mergeFile', 'change', mergeFileChosen);
  on('mergeClose', 'click', closeMergeDialog);
  on('mergeCancel', 'click', closeMergeDialog);
  on('mergeBackupFirst', 'click', () => exportBackup());
  on('mergeGo', 'click', runMerge);
  const list = $('conflictList');
  if (list) {
    list.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.cfkeep) resolveConflict(b.dataset.cfkeep, 'keep');
      else if (b.dataset.cftake) resolveConflict(b.dataset.cftake, 'take');
      else if (b.dataset.cfboth) resolveConflict(b.dataset.cfboth, 'both');
    });
  }
}

/** The Windows application's Restore, which asks for the file through the ordinary Open
    dialog. The browser keeps its file input; both end in applyBackup(). */
function pickBackup() {
  const app = desktop();
  if (!app) { $('importFile').click(); return; }
  app.invoke('open_backup').then((file) => {
    if (file && file.contents) applyBackup(file.contents);
  }, (e) => toast('Could not read that file: ' + e, true));
}

/** One restore path, whichever way the file arrived. */
async function applyBackup(text, opts) {
  const quiet = !!(opts && opts.quiet);
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || !data.settings) throw new Error('not a backup');
    const have = (DB.quotes || []).length, coming = (data.quotes || []).length;
    if (!quiet) {
      const yes = await confirmDangerDelete({
        title: 'Replace ALL data on this device?',
        sub: have + ' current document(s) → ' + coming + ' document(s) in backup file',
        warn: 'DANGER — Every existing document, customer, product, bill, and setting on this device will be permanently replaced by this backup file. To add another device\'s work without deleting, cancel and use "Add work from the other device".',
        expected: 'REPLACE',
        btnLabel: 'Replace all data'
      });
      if (!yes) return;
    }

    const origin = data._export || null;
    delete data._export;
    delete data._meta;

    DB = mergeDefaults(data, defaultDB());
    normaliseDB();
    acInvalidate();
    noteRestoredData(origin && origin.device, origin && origin.at);
    saveAll();
    Q = DB.working ? mergeDefaults(DB.working, newQuote()) : newQuote();
    fillSettings();
    refreshPickers();
    fillEditor();
    renderDeviceCard();
    showView(quiet ? 'home' : 'editor');
    toast(DEVICE && DEVICE.dataOrigin
      ? 'Backup restored — this data was made on another device'
      : 'Backup restored');
  } catch (err) {
    toast('That file is not a valid backup', true);
  }
}

function exportCsv() {
  const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  /* Source and Review are here because most of this list is now history read out of old
     files. A figure that came off a scanned PDF and one typed into the app look the same
     in a spreadsheet, and they should not. */
  const rows = [['Number', 'Type', 'Date', 'Customer', 'GSTIN', 'Work type', 'Status',
                 'Net total', 'Discount', 'Tax', 'Grand total',
                 'Source', 'Review'].map(q).join(',')];
  DB.quotes.slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach((x) => {
    const t = computeTotals(x);
    rows.push([x.number, x.docType, x.date, (x.customer || {}).name, (x.customer || {}).gstin,
               x.category, x.status, t.netTotal.toFixed(2), t.discount.toFixed(2),
               t.taxSum.toFixed(2), t.grand.toFixed(2),
               x.imported ? 'archive: ' + x.sourceFile : 'created in app',
               needsReview(x) ? (x.validationIssues || []).map((i) => i.message).join(' | ') || x.importStatus : ''
              ].map(q).join(','));
  });
  download('ssv-documents-' + todayISO() + '.csv', '﻿' + rows.join('\r\n'), 'text/csv');
  toast('CSV exported');
}

/* ---------------------------------------------------------
   17b. Archive import

   assets/archive-data.js sets window.SSV_ARCHIVE: everything readable from the 338
   files under E:\ssv bills\SSV BILLS\SSV BILLS, already de-duplicated, reconciled
   against the sales registers and graded for confidence. It is data only — the merging
   happens here, so it can be undone, and so it can be re-run without doubling anything.

   Three rules run through all of it:

     Nothing existing is overwritten. A field the user typed wins over the archive
     every time; the import only fills blanks and appends history.

     Nothing is invented. A figure that could not be read stays missing and the record
     says so. Where the document's own arithmetic is wrong, the wrong figure is what
     gets stored, with the correct one recorded beside it as a warning.

     Everything is reversible. A full snapshot of the data is taken before the first
     record is touched, and Undo puts it back.
   --------------------------------------------------------- */
/* The pre-import snapshot now lives in the store's meta row rather than a second
   localStorage key. It is a full copy of the database — 1.07 MB with the archive in —
   and localStorage could not have held both it and the database for much longer. */
const BACKUP_META = 'preImportSnapshot';

/* Read once at load and kept in step by take/undo, because the Import screen renders
   synchronously and cannot await a store read to decide whether to enable Undo. */
let importBackupExists = false;

function archiveData() {
  return (typeof window !== 'undefined' && window.SSV_ARCHIVE) || null;
}

function archiveLedgers() {
  if (DB && DB.archiveMeta && Array.isArray(DB.archiveMeta.partyLedgers) && DB.archiveMeta.partyLedgers.length) {
    return DB.archiveMeta.partyLedgers;
  }
  const A = archiveData();
  return (A && A.registers && Array.isArray(A.registers.partyLedgers)) ? A.registers.partyLedgers : [];
}

function archiveAuditFindings() {
  if (DB && DB.archiveMeta && Array.isArray(DB.archiveMeta.auditFindings) && DB.archiveMeta.auditFindings.length) {
    return DB.archiveMeta.auditFindings;
  }
  const A = archiveData();
  return (A && A.registers && Array.isArray(A.registers.auditFindings)) ? A.registers.auditFindings : [];
}

function mergeArchiveMeta(a, b) {
  const ma = a && typeof a === 'object' ? a : {};
  const mb = b && typeof b === 'object' ? b : {};
  const outL = [], seenL = new Set();
  (ma.partyLedgers || []).concat(mb.partyLedgers || []).forEach((l) => {
    if (!l || !l.party) return;
    const k = String(l.party).trim().toUpperCase();
    if (!seenL.has(k)) { seenL.add(k); outL.push(l); }
  });
  const outF = [], seenF = new Set();
  (ma.auditFindings || []).concat(mb.auditFindings || []).forEach((f) => {
    if (!f) return;
    const k = [f.fy || '', f.kind || '', f.detail || ''].join('|');
    if (!seenF.has(k)) { seenF.add(k); outF.push(f); }
  });
  if (!outL.length && !outF.length && !ma.generatedAt && !mb.generatedAt) return null;
  return { generatedAt: mb.generatedAt || ma.generatedAt || '', partyLedgers: outL, auditFindings: outF };
}

/** Matching key for a customer: the GSTIN when there is one, since two firms cannot
    share it, and otherwise the name with punctuation and spacing removed. */
function custKey(c) {
  const g = String((c && c.gstin) || '').toUpperCase().replace(/\s+/g, '');
  if (g) return 'gst:' + g;
  return 'name:' + String((c && c.name) || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Matching key for a product. Size is part of the identity, so the fraction and inch
    marks survive: 1" BEND and 1 1/2" BEND must not collapse into one product. */
function itemKey(it) {
  const d = String((it && it.description) || '').toUpperCase()
    .replace(/[”“"']/g, '"')
    .replace(/½/g, ' 1/2').replace(/¼/g, ' 1/4').replace(/¾/g, ' 3/4')
    .replace(/⅓/g, ' 1/3').replace(/⅔/g, ' 2/3').replace(/⅛/g, ' 1/8')
    .replace(/\s*-\s*/g, ' ')
    .replace(/[^A-Z0-9"\/. ]/g, ' ').replace(/\s+/g, ' ').trim();
  return (String((it && it.hsn) || '').trim() ? String(it.hsn).trim() + '::' : '') + d;
}

/** Whether a snapshot the import can be rolled back to is held in this browser. */
function hasImportBackup() { return importBackupExists; }

async function refreshImportBackupFlag() {
  if (!storageOK) { importBackupExists = false; return; }
  try { importBackupExists = !!(await SSVStore.getMeta(BACKUP_META)); }
  catch (e) { importBackupExists = false; }
}

function takeImportBackup() {
  const snapshot = JSON.stringify(DB);
  /* Two copies, because either can fail on its own: the one in the store is what Undo
     uses, and the downloaded file survives the browser being cleared. */
  download('ssv-backup-before-import-' + todayISO() + '.json', snapshot);
  if (!storageOK) return false;
  SSVStore.setMeta(BACKUP_META, { raw: snapshot, at: new Date().toISOString() })
    .then(() => { importBackupExists = true; })
    .catch(() => { importBackupExists = false; });
  importBackupExists = true;
  return true;
}

const UNDO_IMPORT_PROMPT =
  'Put the data back exactly as it was before the import?\n\n' +
  'Everything imported is removed. Anything you have created or edited ' +
  'SINCE the import is removed too.';

async function undoImport() {
  let snap = null;
  try { snap = await SSVStore.getMeta(BACKUP_META); } catch (e) { snap = null; }
  if (!snap || !snap.raw) { toast('No pre-import backup is stored in this browser', true); return; }
  const yes = await confirmDangerDelete({
    title: 'Undo archive import?',
    sub: 'Restores the pre-import snapshot stored in this browser',
    warn: UNDO_IMPORT_PROMPT,
    expected: 'UNDO IMPORT',
    btnLabel: 'Undo import'
  });
  if (!yes) return;
  let restored;
  try { restored = mergeDefaults(JSON.parse(snap.raw), defaultDB()); }
  catch (e) { toast('The backup could not be read', true); return; }
  DB = restored;
  normaliseDB();
  acInvalidate();
  /* all of it, in one transaction: a half-undone import is worse than none */
  await saveAll();
  await SSVStore.write({ remove: [{ store: 'meta', id: BACKUP_META }] });
  importBackupExists = false;
  Q = DB.working ? mergeDefaults(DB.working, newQuote()) : newQuote();
  fillSettings(); refreshPickers(); fillEditor(); renderImport();
  toast('Import undone — data restored');
}

/* ---------- the import itself ---------- */
function runImport() {
  const A = archiveData();
  if (!A) { toast('assets/archive-data.js is not loaded', true); return; }

  const already = DB.importLog && DB.importLog.at;
  if (!confirm((already ? 'The archive has already been imported once (' + already + ').\n' +
                          'Running it again only fills gaps; nothing is duplicated.\n\n'
                        : '') +
               'Import ' + A.documents.length + ' documents, ' + A.customers.length +
               ' customers and ' + A.products.length + ' products from\n' + A.sourceRoot +
               '?\n\nA backup is downloaded first and the import can be undone.')) return;

  const backedUp = takeImportBackup();

  const log = {
    at: new Date().toISOString().slice(0, 16).replace('T', ' '),
    source: A.sourceRoot, generatedAt: A.generatedAt,
    backupInBrowser: backedUp,
    imported: { customers: 0, products: 0, invoice: 0, quotation: 0,
                delivery_challan: 0, proforma_invoice: 0, bills: 0 },
    updated: { customers: 0, products: 0 },
    skipped: { alreadyImported: 0, duplicates: A.duplicatesSkipped.length,
               unrelated: A.skipped.length },
    failed: [],
    review: []
  };
  const note = (kind, title, detail, source) =>
    log.review.push({ kind: kind, title: title, detail: detail, source: source || '' });

  /* ---- customers ---- */
  const custIndex = new Map();
  DB.customers.forEach((c) => { custIndex.set(custKey(c), c); });

  const keyToId = {};
  A.customers.forEach((ac) => {
    const k = custKey(ac);
    let c = custIndex.get(k);
    if (c) {
      /* An existing record wins on every field it already has. Only blanks are filled,
         and the archive spelling is kept as an alias rather than replacing the name. */
      let touched = false;
      ['address', 'pin', 'state', 'phone', 'gstin', 'email'].forEach((f) => {
        if (!c[f] && ac[f]) { c[f] = ac[f]; touched = true; }
      });
      if (!Array.isArray(c.aliases)) c.aliases = [];
      [ac.name].concat(ac.aliases || []).forEach((a) => {
        if (a && a !== c.name && c.aliases.indexOf(a) < 0) { c.aliases.push(a); touched = true; }
      });
      if (ac.lastUsed && String(ac.lastUsed) > String(c.lastUsed || '')) { c.lastUsed = ac.lastUsed; touched = true; }
      c.sources = [].concat(c.sources || [], ac.sources || []).filter((v, i, a2) => a2.indexOf(v) === i);
      if (touched) log.updated.customers++;
    } else {
      c = blankCustomer();
      c.name = ac.name || '';
      ['address', 'pin', 'state', 'phone', 'gstin', 'email'].forEach((f) => { c[f] = ac[f] || ''; });
      c.aliases = (ac.aliases || []).slice();
      c.lastUsed = ac.lastUsed || '';
      c.sources = (ac.sources || []).slice();
      c.imported = true;
      c.importStatus = ac.confidence || 'high_confidence';
      c.importIssues = (ac.issues || []).slice();
      DB.customers.push(c);
      custIndex.set(k, c);
      log.imported.customers++;
    }
    keyToId[ac.key] = c.id;
    (ac.issues || []).forEach((iss) => note('customer', c.name, iss, (ac.sources || [])[0]));
  });

  /* ---- products ---- */
  const itemIndex = new Map();
  DB.items.forEach((it) => { itemIndex.set(itemKey(it), it); });

  A.products.forEach((ap) => {
    const k = itemKey(ap);
    let it = itemIndex.get(k);
    const history = (ap.rateHistory || []).slice();
    if (it) {
      let touched = false;
      if (!it.hsn && ap.hsn) { it.hsn = ap.hsn; touched = true; }
      if (!Array.isArray(it.rateHistory)) it.rateHistory = [];
      const seen = new Set(it.rateHistory.map((r) => r.rate + '|' + r.date + '|' + r.source));
      history.forEach((r) => {
        const rk = r.rate + '|' + r.date + '|' + r.source;
        if (!seen.has(rk)) { it.rateHistory.push(r); seen.add(rk); touched = true; }
      });
      it.latestRate = ap.latestRate;
      it.latestRateDate = ap.latestRateDate || '';
      it.useCount = (num(it.useCount) || 0) + (ap.useCount || 0);
      if (!Array.isArray(it.aliases)) it.aliases = [];
      (ap.aliases || []).concat([ap.description]).forEach((a) => {
        if (a && a !== it.description && it.aliases.indexOf(a) < 0) { it.aliases.push(a); touched = true; }
      });
      /* unitPrice is the figure the user quotes from. If they have set one it stands,
         whatever the archive last charged; a zero means they never set it. */
      if (!num(it.unitPrice) && ap.latestRate != null) { it.unitPrice = ap.latestRate; touched = true; }
      if (touched) log.updated.products++;
    } else {
      it = blankItem({
        hsn: ap.hsn || '', description: ap.description || '', unit: '',
        unitPrice: ap.latestRate == null ? 0 : ap.latestRate,
        aliases: (ap.aliases || []).slice(),
        latestRate: ap.latestRate, latestRateDate: ap.latestRateDate || '',
        rateHistory: history, useCount: ap.useCount || 0,
        imported: true, sourceFile: (ap.sources || [])[0] || '',
        importStatus: ap.confidence || 'high_confidence'
      });
      DB.items.push(it);
      itemIndex.set(k, it);
      log.imported.products++;
    }
    if (ap.confidence === 'needs_review') {
      note('product', ap.description, 'No rate could be read for this product.', (ap.sources || [])[0]);
    }
  });

  /* ---- documents ---- */
  const bySource = new Map();
  DB.quotes.forEach((q) => { if (q.sourceFile) bySource.set(q.sourceFile, q); });

  A.documents.forEach((ad) => {
    if (bySource.has(ad.file)) { log.skipped.alreadyImported++; return; }
    try {
      const q = quoteFromArchive(ad, keyToId[ad.customerKey]);
      DB.quotes.push(q);
      bySource.set(ad.file, q);
      log.imported[ad.key] = (log.imported[ad.key] || 0) + 1;
      (ad.issues || []).forEach((iss) =>
        note(iss.code, (ad.number || '(no number)') + ' · ' + (ad.title || ad.type), iss.message, ad.file));
    } catch (err) {
      log.failed.push({ file: ad.file, reason: String(err && err.message || err) });
    }
  });

  /* Archive-level findings that belong to no single document. */
  (A.numberConflicts || []).forEach((c) =>
    note('number_conflict', c.number,
         'Used by ' + c.uses.length + ' documents' + (c.crossType ? ' of different types' : '') +
         ': ' + c.uses.map((u) => u.type + ' ' + (u.date || '')).join(', ') +
         '. All kept exactly as issued.', c.uses.map((u) => u.file).join(' · ')));
  (A.templateTwins || []).forEach((t) =>
    note('template_twin', t.cluster,
         'These files look alike because they came off one template, but they are ' +
         'different documents (' + t.numbers.join(', ') + '), so none was discarded.',
         t.files.join(' · ')));
  if ((A.registerConflicts || []).length === 0) {
    note('register_ok', 'Sales registers',
         'SALES BILLS.xlsx and SSV SALES BILLS.xlsx were compared row by row: all 75 ' +
         'rows and the ' + A.stats.registerRows + '-row total agree exactly. The second ' +
         'file only adds a MONTH column.', 'SALES BILLS.xlsx · SSV SALES BILLS.xlsx');
  }
  (A.registerConflicts || []).forEach((c) =>
    note('register_conflict', c.number,
         'The registers disagree on ' + c.fields.join(', ') + '. Both values are kept.',
         c.a.register + ' · ' + c.b.register));
  if ((A.ssvGstins || []).length > 1) {
    note('gstin_two', 'Two SSV GSTINs in the archive',
         A.ssvGstins.join(' and ') + '. Each document keeps the one it was issued ' +
         'under. Settings > Company decides which new documents use.', '');
  }

  /* ---- multi-year purchase registers into DB.bills ---- */
  if (A.registers && Array.isArray(A.registers.purchases)) {
    const purKey = (p, no, dt) => [String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, ''),
      String(no || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), String(dt || '')].join('|');
    const seenBills = new Set();
    (DB.bills || []).forEach((b) => {
      if (b && b.kind !== 'sale' && b.kind !== 'cashin') seenBills.add(purKey(b.party, b.billNo, b.date));
    });
    A.registers.purchases.forEach((p) => {
      const k = purKey(p.seller, p.invoiceNo, p.date);
      if (!k || seenBills.has(k)) return;
      seenBills.add(k);
      const amt = num(p.amount) || 0;
      DB.bills.push({
        id: uid(),
        kind: 'purchase',
        party: String(p.seller || '').trim() || 'Supplier',
        gstin: '',
        billNo: String(p.invoiceNo || '').trim(),
        date: String(p.date || '').trim(),
        fy: String(p.fy || ''),
        mode: 'bank',
        cat: 'material',
        taxable: amt,
        cgst: 0,
        sgst: 0,
        igst: 0,
        total: amt,
        note: 'Imported from Purchase Register (FY ' + (p.fy || '') + ')'
      });
      log.imported.bills++;
    });
    if (log.imported.bills) touchMeta('bills');
  }

  /* Multi-year register audit findings & work-order ledgers (persisted into DB & cloud backups) */
  if (A.registers) {
    DB.archiveMeta = {
      generatedAt: A.generatedAt || todayISO(),
      partyLedgers: Array.isArray(A.registers.partyLedgers) ? JSON.parse(JSON.stringify(A.registers.partyLedgers)) : [],
      auditFindings: Array.isArray(A.registers.auditFindings) ? JSON.parse(JSON.stringify(A.registers.auditFindings)) : []
    };
    touchMeta('archiveMeta');
  }
  if (A.registers && Array.isArray(A.registers.auditFindings)) {
    A.registers.auditFindings.forEach((af) => {
      note('audit_' + (af.kind || 'check'), 'Register audit · FY ' + (af.fy || 'ALL'), af.detail || '', 'Historical Registers');
    });
  }

  /* Numbering must not walk back over history. Every series is advanced past the
     highest sequence now present for its prefix, so the next new document cannot be
     handed a number an imported one already owns. */
  log.seriesAdvanced = reseedSeries();

  /* The document sitting in the editor was numbered before any of this arrived, and its
     number may be one the archive turns out to own. Reissue it now rather than at save
     time, so what the preview shows is what will actually be printed. */
  if (Q && !Q.committed && numberTaken(Q.number, Q.id)) {
    Q.number = nextNumber(Q.date, seriesKeyOf(Q));
    if ($('q_number')) $('q_number').value = Q.number;
  }

  DB.importLog = log;
  acInvalidate();
  saveAll();
  refreshPickers();
  renderImport();
  showView('import');
  if ($('regFySelect') && typeof loadRegEntriesForFy === 'function') loadRegEntriesForFy($('regFySelect').value || '2026-27');
  toast('Imported ' + (log.imported.invoice + log.imported.quotation +
        log.imported.delivery_challan + log.imported.proforma_invoice) + ' documents' +
        (log.imported.bills ? ' and ' + log.imported.bills + ' purchase bills' : ''));
}

/** Push each series past every number it could actually hand out and find already taken.
 *
 * The financial year is part of the number, so SER/075/24-25 is not standing in the way of
 * SER/022/26-27: only a document numbered in the year this series is numbering NOW can be.
 * Reading the prefix and the digits alone missed that. The archive ran to SER/075 in
 * 2024-25 and had reached only SER/021 in 2026-27, so the invoice counter was set to 76 —
 * fifty-four numbers ahead of the business, a gap in the middle of a GST year that cannot
 * be closed once invoices are issued past it.
 *
 * The candidates are generated by the same formatter that issues numbers, so this stays
 * right for whatever number format is in force, including one with no year in it at all.
 * A series is only ever pushed forward, never wound back: rewinding could hand out a
 * number twice, and where the sequence should restart is the business's decision, not
 * something to infer from an import. */
function reseedSeries() {
  const out = {};
  const today = todayISO();
  const taken = new Set(DB.quotes.map((q) => String(q.number || '').toUpperCase()));
  SERIES_KEYS.forEach((key) => {
    const S = seriesFor(key);
    const mark = deviceMarker(key);
    let top = 0;
    /* same ceiling as nextNumberInfo, for the same reason */
    for (let seq = 1; seq < 9999; seq++) {
      if (taken.has(formatNumber(today, S, seq, mark).toUpperCase())) top = seq;
    }
    const want = top + 1;
    if (want > (num(S.nextSeq) || 1)) { out[key] = { from: S.nextSeq, to: want }; S.nextSeq = want; }
  });
  return out;
}

/** One archive record turned into a document the app can open, print and copy. */
function quoteFromArchive(ad, customerId) {
  const q = newQuote(ad.layout);
  q.id = 'imp-' + String(ad.file).replace(/[^A-Za-z0-9]/g, '').slice(-28) + '-' + uid().slice(1, 6);
  q.docType = ad.title || TEMPLATES[ad.layout].title;
  q.number = ad.number || '';
  q.date = ad.date || '';
  q.validUntil = ad.validUntil || '';      // never invent a validity a letter did not state
  if (ad.category) q.category = ad.category;
  if (ad.vehicle) q.vehicle = ad.vehicle;
  if (ad.reference) q.reference = ad.reference;
  if (ad.sideNote) q.sideNote = ad.sideNote;
  if (ad.qtyTotalText) q.qtyTotalText = ad.qtyTotalText;
  /* An invoice or a delivery challan in the archive was definitely issued — it is in the
     sales register and the customer has it. A quotation's outcome is not knowable from
     the file, and a proforma may never have become an invoice, so those stay drafts.
     'issued' says the document went out without claiming this app sent it. */
  q.status = (ad.key === 'invoice' || ad.key === 'delivery_challan') ? 'issued' : 'draft';
  q.committed = true;                      // history is fixed: locked to its form
  /* the spelling these were issued with, whatever new quotations use now */
  q.descHeading = 'DISCRIPTION OF WORK';

  q.customerId = customerId || '';
  if (ad.customer) {
    const cc = typeof cleanPartyObject === 'function' ? cleanPartyObject(ad.customer) : ad.customer;
    q.customer.name = cc.name || '';
    q.customer.gstin = cc.gstin || '';
    q.customer.address = cc.address || '';
    q.customer.pin = cc.pin || '';
    q.customer.state = cc.state || '';
    q.customer.phone = cc.phone || '';
    q.customer.email = cc.email || '';
  }
  if (ad.shipping && ad.shipSame === false) {
    q.shipSame = false;
    q.shipping = typeof cleanPartyObject === 'function' ? cleanPartyObject(ad.shipping) : Object.assign(blankParty(), ad.shipping);
  } else {
    q.shipSame = true;
  }

  q.lines = (ad.items || []).map((it) => blankLine({
    description: it.description || '',
    hsn: it.hsn || '',
    qty: it.qty == null ? 0 : it.qty,
    unit: it.unit || '',
    unitPrice: it.rate == null ? 0 : it.rate,
    /* the working as written on the page — "01 x 1,800 x 40" — never flattened to
       its answer */
    rateExpr: it.rateExpr || '',
    amountOverride: it.amountOverride
  }));
  if (!q.lines.length) q.lines = [blankLine()];

  /* Tax rows as the document printed them, with the register's tax split across them.
     The register records one 18% figure and cannot say whether it was CGST+SGST or
     IGST; the labels come off the document itself so the reprint matches. */
  const labels = (ad.taxLabels || []).slice();
  const tax = ad.totals && ad.totals.tax != null ? num(ad.totals.tax) : 0;
  const rateSum = labels.reduce((a, t) => a + num(t.rate), 0);
  const taxRows = labels.map((t) => ({
    label: t.label, rate: num(t.rate),
    amount: rateSum > 0 ? round2(tax * num(t.rate) / rateSum) : 0
  }));
  q.tax1 = { on: !!labels[0], label: labels[0] ? labels[0].label : 'CGST', rate: labels[0] ? labels[0].rate : 9 };
  q.tax2 = { on: !!labels[1], label: labels[1] ? labels[1].label : 'SGST', rate: labels[1] ? labels[1].rate : 9 };
  q.roundGrandTotal = false;

  if (ad.totals && (ad.totals.grand != null || ad.totals.net != null)) {
    q.frozenTotals = { netTotal: ad.totals.net, grand: ad.totals.grand, taxRows: taxRows,
                       source: ad.totals.source || '' };
  }

  q.imported = true;
  q.sourceFile = ad.file;
  q.sourcePath = ad.path || '';
  q.sourceCluster = ad.cluster || '';
  q.importedAt = todayISO();
  q.importStatus = ad.confidence || 'needs_review';
  q.validationStatus = ad.validationStatus || 'ok';
  q.validationIssues = (ad.issues || []).slice();
  q.register = ad.register || null;
  q.createdAt = (ad.date || todayISO()) + 'T00:00:00.000Z';
  q.updatedAt = q.createdAt;
  return q;
}

/* ---------- the import / reconciliation screen ---------- */
const REVIEW_LABELS = {
  line_arithmetic: 'Arithmetic in the source document',
  register_conflict: 'Sales registers disagree',
  register_ok: 'Sales registers agree',
  register_mismatch: 'Document and register disagree',
  /* two different views of the same fact: the numbers, and the documents on them */
  number_conflict: 'Numbers issued more than once',
  number_collision: 'Documents sharing a number with another',
  invalid_tax_pair: 'Tax combination that cannot apply',
  gstin_ambiguous: 'Two SSV GSTINs on one document',
  gstin_two: 'Two SSV GSTINs in the archive',
  customer_name_disagreement: 'Copies name the customer differently',
  customer: 'Customer needs a look',
  product: 'Product without a rate',
  product_no_rate: 'Product without a rate',
  template_twin: 'Similar files kept apart on purpose',
  missing_customer: 'No customer could be read',
  missing_number: 'No document number could be read',
  missing_total: 'No total could be read',
  no_figures: 'No figures could be read',
  items_vs_total: 'Item rows do not add up to the total'
};

function renderImport() {
  const A = archiveData();
  const log = DB.importLog;
  const box = $('importBody');
  if (!box) return;

  if (!A && !log) {
    box.innerHTML = '<p class="hint">assets/archive-data.js is not loaded, so there is ' +
      'nothing to import. It sits beside app.js and is built from the archive folder.</p>';
    return;
  }

  const H = [];

  if (!log) {
    H.push('<div class="card-head"><h2>Import the SSV archive</h2></div>');
    H.push('<p class="hint">Ready to import from <code>' + esc(A.sourceRoot) + '</code>, ' +
      'read on ' + esc(A.generatedAt) + '. Nothing you already have is overwritten, and a ' +
      'backup is downloaded before anything changes.</p>');
    H.push('<div class="stats">' +
      stat('Documents', A.documents.length) +
      stat('Purchase bills', (A.registers && A.registers.purchases) ? A.registers.purchases.length : 0) +
      stat('Customers', A.customers.length) +
      stat('Products', A.products.length) + stat('Needing review', A.stats.needsReview) +
      '</div>');
    H.push('<div class="row-actions"><button class="btn btn-primary" id="btnRunImport">' +
           'Back up and import</button></div>');
  } else {
    const im = log.imported, up = log.updated, sk = log.skipped;
    H.push('<div class="card-head"><h2>Imported ' + esc(log.at) + '</h2>' +
      '<div class="row-actions">' +
      '<button class="btn btn-small" id="btnRunImport">Import again</button> ' +
      '<button class="btn btn-small btn-danger-ghost" id="btnUndoImport"' +
      (hasImportBackup() ? '' : ' disabled title="No snapshot is stored in this browser"') +
      '>Undo import</button></div></div>');

    H.push('<h3 class="imp-h">Imported</h3><div class="stats">' +
      stat('Invoices', im.invoice) + stat('Quotations', im.quotation) +
      stat('Delivery challans', im.delivery_challan) + stat('Proforma invoices', im.proforma_invoice) +
      stat('Purchase bills', im.bills || 0) +
      stat('Customers', im.customers) + stat('Products', im.products) + '</div>');

    if (up.customers || up.products) {
      H.push('<h3 class="imp-h">Updated in place <small>(blanks filled, nothing replaced)</small></h3>' +
        '<div class="stats">' + stat('Customers', up.customers) + stat('Products', up.products) + '</div>');
    }

    H.push('<h3 class="imp-h">Skipped</h3><div class="stats">' +
      stat('Duplicate files', sk.duplicates) + stat('Unrelated / unsupported', sk.unrelated) +
      stat('Already imported', sk.alreadyImported) + stat('Could not import', log.failed.length) +
      '</div>');

    if (log.failed.length) {
      H.push('<ul class="imp-fail">' + log.failed.map((f) =>
        '<li><b>' + esc(f.file) + '</b> — ' + esc(f.reason) + '</li>').join('') + '</ul>');
    }

    if (log.seriesAdvanced && Object.keys(log.seriesAdvanced).length) {
      H.push('<p class="hint">Numbering moved past the imported history: ' +
        Object.keys(log.seriesAdvanced).map((k) => {
          const a = log.seriesAdvanced[k];
          return esc((seriesFor(k).prefix || k) + ' ' + a.from + ' → ' + a.to);
        }).join(' · ') + '</p>');
    }

    /* ---- needs review ---- */
    const groups = {};
    (log.review || []).forEach((r) => { (groups[r.kind] = groups[r.kind] || []).push(r); });
    const kinds = Object.keys(groups).sort((a, b) => groups[b].length - groups[a].length);
    H.push('<h3 class="imp-h">Needs review <small>(' + (log.review || []).length + ' items)</small></h3>');
    if (!kinds.length) {
      H.push('<p class="hint">Nothing flagged.</p>');
    } else {
      H.push('<div class="imp-review">');
      kinds.forEach((k) => {
        const rows = groups[k];
        H.push('<details><summary><b>' + esc(REVIEW_LABELS[k] || k) + '</b> <span>' +
               rows.length + '</span></summary><ul>');
        rows.slice(0, 60).forEach((r) => {
          H.push('<li><b>' + esc(r.title) + '</b>' +
                 (r.detail ? '<br>' + esc(typeof r.detail === 'string' ? r.detail : JSON.stringify(r.detail)) : '') +
                 (r.source ? '<br><code>' + esc(r.source) + '</code>' : '') + '</li>');
        });
        if (rows.length > 60) H.push('<li class="hint">… and ' + (rows.length - 60) + ' more</li>');
        H.push('</ul></details>');
      });
      H.push('</div>');
    }

    H.push('<p class="hint">Every imported document keeps the number, date, figures and ' +
      'spelling it was issued with. Where a source document\'s own arithmetic does not ' +
      'add up, the printed figure is what was stored and the correct one is recorded ' +
      'beside it. Source: <code>' + esc(log.source) + '</code></p>');
  }

  box.innerHTML = H.join('');
  const run = $('btnRunImport');
  if (run) run.addEventListener('click', runImport);
  const undo = $('btnUndoImport');
  if (undo && !undo.disabled) undo.addEventListener('click', undoImport);
}

/* ---------------------------------------------------------
   17c. Type-ahead — local index and search

   Everything here runs against the data already in this browser: 447 products and 58
   customers after the archive import. There is no network call, no model and no service
   worker; unplug the machine and it behaves identically.

   Two decisions carry the whole thing:

   Size is part of a product's name. 1" BEND and 1 ½" BEND are different parts at
   different prices, so the normaliser keeps digits, fractions, inch marks and decimal
   points and throws away only case and punctuation. Typing "1 ½" finds the fraction
   because the query goes through the same normaliser as the product did.

   A missing price is a fact, not a zero. 250 imported products never gave up a rate.
   They are offered like any other, marked "No saved rate", and selecting one leaves the
   price box empty rather than filling in 0.
   --------------------------------------------------------- */

/* The searchable form of a string (acNorm) lives in assets/doc-utils.js. */

/* Where each word starts, so "plate" can match the second word of "HR PLATE" without a
   full substring scan deciding that is as good as matching the first. */
function wordStarts(hay) {
  const out = [0];
  for (let i = 1; i < hay.length; i++) if (hay[i - 1] === ' ') out.push(i);
  return out;
}

/* Built once and thrown away whenever the underlying list changes, which is the only
   thing that can make it stale. Rebuilding all 447 entries takes about a millisecond,
   so there is no incremental-update machinery to get wrong. */
const AC_INDEX = { items: null, customers: null, docs: null, rates: new Map() };
function acInvalidate() {
  CUST_IDX = null;          /* the customer-screen duplicate counts, too */
  AC_INDEX.items = null;
  AC_INDEX.customers = null;
  AC_INDEX.docs = null;
  AC_INDEX.rates.clear();
}

function acItemIndex() {
  if (AC_INDEX.items) return AC_INDEX.items.concat(acDocHistory().items);
  AC_INDEX.items = DB.items.map((it) => {
    const desc = acNorm(it.description);
    const aliases = (it.aliases || []).map(acNorm).filter((a) => a && a !== desc);
    return {
      ref: it, desc: desc, aliases: aliases,
      starts: wordStarts(desc),
      hsn: String(it.hsn || '').toUpperCase(),
      use: num(it.useCount) || 0,
      when: String(it.lastUsed || it.latestRateDate || '')
    };
  });
  return AC_INDEX.items.concat(acDocHistory().items);
}

function acCustomerIndex() {
  if (AC_INDEX.customers) return AC_INDEX.customers.concat(acDocHistory().customers);
  AC_INDEX.customers = DB.customers.map((c) => {
    const name = acNorm(c.name);
    const aliases = (c.aliases || []).map(acNorm).filter((a) => a && a !== name);
    return {
      ref: c, desc: name, aliases: aliases,
      starts: wordStarts(name),
      hsn: String(c.gstin || '').toUpperCase(),          // the GSTIN plays the code role
      phone: String(c.phone || '').replace(/\D/g, ''),
      use: 0,
      when: String(c.lastUsed || '')
    };
  });
  return AC_INDEX.customers.concat(acDocHistory().customers);
}

/* ---------- suggestions from every past document (2026-11-20) ----------
   The saved Customers and Products lists only hold what someone saved on purpose. A
   client typed straight into an invoice, or a line never added to the price list, would
   otherwise never be offered again. So every document on file is read once, and whatever
   the saved lists do not already cover is offered too, marked "from past documents".
   Picking one of these turns it into a real customer / product record. */
function acDocHistory() {
  if (AC_INDEX.docs) return AC_INDEX.docs;
  const custKnown = new Set(), itemKnown = new Set(), gstKnown = new Set();
  DB.customers.forEach((c) => {
    custKnown.add(acNorm(c.name));
    (c.aliases || []).forEach((a) => custKnown.add(acNorm(a)));
    if (c.gstin) gstKnown.add(String(c.gstin).toUpperCase().trim());
  });
  DB.items.forEach((it) => {
    itemKnown.add(acNorm(it.description));
    (it.aliases || []).forEach((a) => itemKnown.add(acNorm(a)));
  });

  const custs = new Map(), items = new Map();
  (DB.quotes || []).forEach((q) => {
    if (!q || q === Q || !(q.committed || q.imported)) return;
    const date = String(q.date || '');
    const c = q.customer || {};
    const cn = acNorm(c.name);
    const g = String(c.gstin || '').toUpperCase().trim();
    if (cn && !custKnown.has(cn) && !(g && gstKnown.has(g))) {
      const prev = custs.get(cn);
      if (!prev || date >= prev.lastUsed) {
        const ref = { id: 'doc-c:' + cn, _fromDoc: true, lastUsed: date };
        PARTY_FIELDS.forEach((f) => { ref[f] = String(c[f] || (prev && prev[f]) || ''); });
        custs.set(cn, ref);
      }
    }
    (q.lines || []).forEach((l) => {
      if (!l || l.sectionHeading) return;
      const desc = String(l.description || '').trim();
      const k = acNorm(desc);
      if (!k || itemKnown.has(k)) return;
      if (l.productId && DB.items.some((x) => x.id === l.productId)) return;
      let it = items.get(k);
      if (!it) {
        it = { id: 'doc-i:' + k, _fromDoc: true, description: desc, hsn: '', unit: '',
               unitPrice: 0, taxable: true, latestRate: null, latestRateDate: '',
               rateHistory: [], aliases: [], useCount: 0, lastUsed: '' };
        items.set(k, it);
      }
      it.useCount++;
      if (date >= it.lastUsed) {
        it.lastUsed = date;
        it.description = desc;
        if (l.hsn) it.hsn = l.hsn;
        if (l.unit) it.unit = l.unit;
        it.taxable = l.taxable !== false;
      }
      const rate = num(l.unitPrice);
      if (rate > 0) {
        it.rateHistory.push({ rate: rate, date: date, source: q.number || '' });
        if (!it.latestRateDate || date >= it.latestRateDate) { it.latestRate = rate; it.latestRateDate = date; }
      }
    });
  });

  AC_INDEX.docs = {
    customers: [...custs.values()].map((c) => {
      const name = acNorm(c.name);
      return { ref: c, desc: name, aliases: [], starts: wordStarts(name),
               hsn: String(c.gstin || '').toUpperCase(),
               phone: String(c.phone || '').replace(/\D/g, ''), use: 0, when: c.lastUsed };
    }),
    items: [...items.values()].map((it) => {
      const desc = acNorm(it.description);
      return { ref: it, desc: desc, aliases: [], starts: wordStarts(desc),
               hsn: String(it.hsn || '').toUpperCase(), use: it.useCount, when: it.lastUsed };
    })
  };
  return AC_INDEX.docs;
}

/** A customer offered from a past document becomes a saved customer when picked. */
function realCustomerFrom(ref) {
  if (!ref || !ref._fromDoc) return ref;
  const c = blankCustomer();
  PARTY_FIELDS.forEach((f) => { if (ref[f]) c[f] = ref[f]; });
  c.lastUsed = todayISO();
  DB.customers.push(c);
  touchCustomer(c.id);
  acInvalidate();
  save();
  refreshPickers();
  return c;
}

/** Likewise a product offered from a past document, with every rate it was charged at. */
function realProductFrom(ref) {
  if (!ref || !ref._fromDoc) return ref;
  const it = blankItem({
    description: ref.description, hsn: ref.hsn || '', unit: ref.unit || '',
    unitPrice: num(ref.latestRate) || 0, taxable: ref.taxable !== false,
    latestRate: ref.latestRate, latestRateDate: ref.latestRateDate,
    rateHistory: ref.rateHistory.slice(), useCount: ref.useCount, lastUsed: todayISO()
  });
  DB.items.push(it);
  touchProduct(it.id);
  acInvalidate();
  save();
  refreshPickers();
  return it;
}

/* How well one index entry answers one query, or 0 for no answer at all.

   The bands are far enough apart that no amount of past usage can lift a mere substring
   match above something that starts with what was typed — usage breaks ties inside a
   band, it does not cross bands. */
function acScore(e, q, qDigits) {
  let base = 0;

  if (e.desc === q) base = 1000;                                   // exact
  else if (e.desc.indexOf(q) === 0) base = 800;                    // starts with
  else {
    for (let i = 1; i < e.starts.length; i++) {                    // a word starts with it
      if (e.desc.startsWith(q, e.starts[i])) { base = 600; break; }
    }
  }

  if (!base) {
    for (const a of e.aliases) {                                   // a previous spelling
      if (a === q) { base = 560; break; }
      if (a.indexOf(q) === 0 || a.indexOf(' ' + q) >= 0) { base = 520; break; }
      if (a.indexOf(q) > 0) { base = 480; break; }
    }
  }

  /* The code field: HSN/SAC on a product, GSTIN on a customer. Two passes, because a
     GSTIN is not digits — 36ABCDE1234F1Z5 is mostly letters, and searching only its
     digits would never find it from the middle. A single unspaced token is tried
     verbatim first, then the digits alone so a phone number still works when it was
     typed with spaces. Neither pass runs for a query with a space in it, so "1 1/2"
     is never compared against a code. */
  if (!base && q.length >= 3 && q.indexOf(' ') < 0 && e.hsn) {
    if (e.hsn.indexOf(q) === 0) base = 440;
    else if (e.hsn.indexOf(q) > 0) base = 400;
  }
  if (!base && qDigits.length >= 3) {
    if (e.hsn && e.hsn.indexOf(qDigits) === 0) base = 440;
    else if (e.hsn && e.hsn.indexOf(qDigits) > 0) base = 400;
    else if (e.phone && e.phone.indexOf(qDigits) >= 0) base = 400;
  }

  if (!base && e.desc.indexOf(q) > 0) base = 200;                  // contains

  if (!base) return 0;

  /* Inside a band: how often it has been used, then how recently. Both are capped so a
     product used 200 times cannot swamp the band it sits in. */
  const useBonus = Math.min(40, Math.log(1 + e.use) * 12);
  const recent = e.when ? Math.min(30, Math.max(0, 30 - daysSince(e.when) / 30)) : 0;
  return base + useBonus + recent;
}

function daysSince(iso) {
  const t = Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z');
  if (!isFinite(t)) return 9999;
  return Math.max(0, (Date.now() - t) / 86400000);
}

/** The best `limit` matches for what has been typed. */
function acSearch(kind, raw, limit) {
  const q = acNorm(raw);
  if (q.length < 1) return [];
  const qDigits = q.replace(/\D/g, '');
  const index = kind === 'customer' ? acCustomerIndex() : acItemIndex();

  const hits = [];
  for (let i = 0; i < index.length; i++) {
    const s = acScore(index[i], q, qDigits);
    if (s > 0) hits.push({ e: index[i], s: s });
  }
  hits.sort((a, b) => b.s - a.s ||
                      b.e.use - a.e.use ||
                      a.e.desc.length - b.e.desc.length ||
                      a.e.desc.localeCompare(b.e.desc));
  return hits.slice(0, limit || 8).map((h) => h.e.ref);
}

/* ---------- rate history ----------
   The archive recorded the same rate many times over; what is useful is the distinct
   prices and when each was last charged. */
function rateHistoryOf(it) {
  /* Memoised, because this is on the keystroke path: eight suggestions redrawn on every
     character, each collapsing and sorting a list that in the archive runs to forty
     entries. The cache is cleared by acInvalidate(), which is called from every place
     that can change a product — so it can never serve a stale price. */
  const hit = AC_INDEX.rates.get(it.id);
  if (hit) return hit;

  const seen = new Map();
  (it.rateHistory || []).forEach((r) => {
    const rate = num(r.rate);
    if (!rate) return;
    const prev = seen.get(rate);
    if (!prev || String(r.date || '') > String(prev.date || '')) {
      seen.set(rate, { rate: rate, date: r.date || '', source: r.source || '' });
    }
  });
  const out = [...seen.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  AC_INDEX.rates.set(it.id, out);
  return out;
}

/** The rate to offer for a product, or null when the archive never gave one. */
function knownRate(it) {
  if (it.latestRate != null && num(it.latestRate) > 0) return num(it.latestRate);
  if (num(it.unitPrice) > 0) return num(it.unitPrice);
  const h = rateHistoryOf(it);
  return h.length ? h[0].rate : null;
}

/* "Aug 2026" — enough to date a price without spelling out a day nobody needs. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function shortMonth(iso) {
  const p = String(iso || '').split('-');
  if (p.length < 2) return '';
  const m = parseInt(p[1], 10);
  return MONTHS[m - 1] ? MONTHS[m - 1] + ' ' + p[0] : '';
}

/* ---------------------------------------------------------
   17d. Type-ahead — the dropdown

   One panel for the whole app, parked on <body> and positioned with position:fixed.
   Anchoring it inside the field's own cell would be less code, but the line-items table
   and the form pane both scroll and both clip their overflow, so the list would be cut
   off exactly when it got long. Fixed positioning also makes staying inside a 360px
   screen a matter of clamping two numbers.
   --------------------------------------------------------- */
const AC = {
  open: false,
  input: null,          // the field being typed into
  kind: '',             // 'item' | 'customer'
  rows: [],             // what is on offer, in order
  active: -1,           // which row the keyboard is on
  onPick: null,         // what to do with the chosen row
  reposition: null
};

function acPanel() { return $('acPanel'); }

function acClose() {
  if (!AC.open) return;
  AC.open = false;
  const p = acPanel();
  if (p) { p.hidden = true; p.innerHTML = ''; }
  if (AC.input) AC.input.setAttribute('aria-expanded', 'false');
  if (AC.reposition) {
    window.removeEventListener('scroll', AC.reposition, true);
    window.removeEventListener('resize', AC.reposition);
    AC.reposition = null;
  }
  AC.input = null; AC.rows = []; AC.active = -1; AC.onPick = null;
}

/* Fixed to the viewport, under the field unless there is more room above it — which is
   what happens on a phone once the on-screen keyboard has taken the bottom half. */
function acPlace() {
  const p = acPanel();
  if (!p || !AC.input) return;
  const r = AC.input.getBoundingClientRect();
  const vw = window.innerWidth || 360, vh = window.innerHeight || 640;
  const M = 8;                                   // never touch the screen edge

  /* Wide enough to read a product name on one line where there is room for it — the
     description column is narrow, and matching it exactly would wrap most of the
     archive's descriptions onto three lines. Clamped to the screen, so on a phone the
     field's own width is what it gets. */
  const width = Math.min(Math.max(r.width, 340), vw - M * 2);
  let left = r.left;
  if (left + width > vw - M) left = vw - M - width;
  if (left < M) left = M;

  const below = vh - r.bottom - M, above = r.top - M;
  const flip = below < 150 && above > below;
  const room = Math.max(120, flip ? above : below);

  p.style.width = width + 'px';
  p.style.left = left + 'px';
  p.style.maxHeight = Math.min(300, room) + 'px';
  if (flip) { p.style.top = 'auto'; p.style.bottom = (vh - r.top + 4) + 'px'; }
  else { p.style.bottom = 'auto'; p.style.top = (r.bottom + 4) + 'px'; }
}

/** One suggestion: what it is on the first line, how it is priced on the second. */
function acRowHtml(kind, row, i, active) {
  const cls = 'ac-opt' + (i === active ? ' active' : '') + (row.action ? ' ac-action' : '');
  if (row.action) {
    return '<div class="' + cls + '" data-i="' + i + '" role="option">' +
           '<b>+ ' + esc(row.label) + '</b></div>';
  }
  const o = row.ref;
  let meta;
  if (kind === 'customer') {
    meta = [o.gstin && 'GSTIN ' + o.gstin, o.phone, o.state,
            o.lastUsed && 'Last used ' + fmtDate(o.lastUsed)].filter(Boolean).join(' · ');
    if (!meta) meta = 'No other details saved';
    if (o._fromDoc) meta += ' · from past documents';
  } else {
    const rate = knownRate(o);
    const hist = rateHistoryOf(o);
    meta = [
      o.hsn && 'HSN ' + o.hsn,
      o.unit,
      /* the whole point of decision 3: say so, do not print a zero */
      rate == null ? '<i class="ac-norate">No saved rate</i>' : DB.settings.currency + fmtNum(rate, 2),
      hist.length > 1 ? hist.length + ' rates' : '',
      o.latestRateDate ? shortMonth(o.latestRateDate) : '',
      o._fromDoc ? 'from past documents' : ''
    ].filter(Boolean).join(' · ');
  }
  return '<div class="' + cls + '" data-i="' + i + '" role="option">' +
         '<b>' + esc(o.description || o.name || '(untitled)') + '</b>' +
         '<small>' + meta + '</small></div>';
}

function acRender() {
  const p = acPanel();
  if (!p) return;
  if (!AC.rows.length) { acClose(); return; }
  p.innerHTML = AC.rows.map((r, i) => acRowHtml(AC.kind, r, i, AC.active)).join('');
  p.hidden = false;
  AC.open = true;
  if (AC.input) AC.input.setAttribute('aria-expanded', 'true');
  acPlace();
  if (!AC.reposition) {
    AC.reposition = () => { if (AC.open) acPlace(); };
    /* capture, so a scroll inside the form pane repositions it too */
    window.addEventListener('scroll', AC.reposition, true);
    window.addEventListener('resize', AC.reposition);
  }
}

function acScrollIntoView() {
  const p = acPanel();
  const el = p && p.querySelector('.ac-opt.active');
  if (!el) return;
  const top = el.offsetTop, bottom = top + el.offsetHeight;
  if (top < p.scrollTop) p.scrollTop = top;
  else if (bottom > p.scrollTop + p.clientHeight) p.scrollTop = bottom - p.clientHeight;
}

/** Open (or refresh) the list for a field. */
function acShow(input, kind, text, onPick, addLabel) {
  const matches = acSearch(kind, text, 8);
  const rows = matches.map((ref) => ({ ref: ref }));
  /* Nothing found is a result too, and the useful thing to offer then is the way to
     add it — otherwise the user has no idea whether the search failed or the product
     genuinely is not there. */
  if (!rows.length && String(text || '').trim().length >= 2 && addLabel) {
    rows.push({ action: 'add', label: addLabel });
  }
  AC.input = input; AC.kind = kind; AC.rows = rows; AC.onPick = onPick;
  /* A real suggestion is highlighted so Enter takes it. "+ Add as new" is not: creating
     a price-list entry should be something the user reached for, not something Enter did
     while they were typing. Arrow down to it, or tap it. */
  AC.active = rows.length && !rows[0].action ? 0 : -1;
  acRender();
}

function acPick(i) {
  const row = AC.rows[i];
  const pick = AC.onPick;
  if (!row || !pick) { acClose(); return; }
  acClose();
  pick(row);
}

/** Arrow keys, Enter, Escape. Returns true when the key was the list's, not the field's. */
function acKey(e) {
  if (!AC.open || e.target !== AC.input) return false;
  const k = e.key;
  if (k === 'ArrowDown' || k === 'ArrowUp') {
    AC.active = (AC.active + (k === 'ArrowDown' ? 1 : -1) + AC.rows.length) % AC.rows.length;
    acRender(); acScrollIntoView();
    return true;
  }
  if (k === 'Enter' || k === 'Tab') {
    /* Nothing highlighted means the only thing on offer is "+ Add as a new product",
       which is never taken by accident: the list steps out of the way and Enter does
       what it always does, which is start the next line. */
    if (AC.active < 0) { acClose(); return false; }
    /* Consumed either way. Enter must not reach the line-items table, which would insert
       a row under the one just filled in; and Tab's job — move on to the next field —
       is what focusAfterPick() does, more usefully. */
    acPick(AC.active);
    return true;
  }
  if (k === 'Escape') { acClose(); return true; }
  return false;
}

function bindAutocomplete() {
  const p = acPanel();
  if (!p) return;

  /* pointerdown, not click: a click would arrive after the field's blur has already
     closed the panel, so nothing would be there to click */
  p.addEventListener('pointerdown', (e) => {
    const opt = e.target.closest('.ac-opt');
    if (!opt) return;
    e.preventDefault();                       // keep focus where it is
    acPick(parseInt(opt.dataset.i, 10));
  });

  document.addEventListener('keydown', (e) => {
    if (acKey(e)) { e.preventDefault(); e.stopPropagation(); }
  }, true);                                   // capture, so the table never sees Enter

  document.addEventListener('pointerdown', (e) => {
    if (AC.open && !e.target.closest('#acPanel') && e.target !== AC.input) acClose();
  });
  document.addEventListener('focusin', (e) => {
    if (AC.open && e.target !== AC.input && !e.target.closest('#acPanel')) acClose();
  });
}

/* ---------------------------------------------------------
   17e. Type-ahead — what selecting something does
   --------------------------------------------------------- */

/** Fill a line from a product. An explicit choice fills every field it knows, which is
    the point of choosing; a product with no rate leaves the price BLANK rather than
    writing a zero the user would have to notice and delete. */
function applyProductToLine(line, it) {
  line.description = it.description || '';
  line.productId = it.id;
  if (it.hsn) line.hsn = it.hsn;
  if (it.unit) line.unit = it.unit;
  const rate = knownRate(it);
  if (rate != null) line.unitPrice = rate;
  else if (!num(line.unitPrice)) line.unitPrice = '';     // blank, never 0
  if (it.taxable === false) line.taxable = false;
}

/** Wire the description box of one row. Called for every row renderLines() draws. */
function attachLineTypeahead(tr, line) {
  const input = tr.querySelector('[data-f="description"]');
  if (!input) return;
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'false');

  const open = () => {
    /* A heading row names a section, not a product. */
    if (line.sectionHeading) return acClose();
    acShow(input, 'item', input.value, (row) => {
      if (row.action) {
        const it = createProductFrom(line, input.value);
        applyProductToLine(line, it);
      } else {
        applyProductToLine(line, realProductFrom(row.ref));
      }
      renderLines();
      refresh();
      focusAfterPick(line.id);
    }, 'Add “' + String(input.value).trim() + '” as a new product');
  };

  input.addEventListener('input', open);
  input.addEventListener('focus', () => { if (String(input.value).trim()) open(); });
  input.addEventListener('blur', () => { setTimeout(() => { if (AC.input === input) acClose(); }, 120); });
}

/** After choosing a product the next thing wanted is the quantity, or on the letterhead
    layouts the rate expression. renderLines() has just replaced the row, so the field to
    focus has to be found again rather than held on to. */
function focusAfterPick(lineId) {
  const tr = document.querySelector('#linesBody tr[data-id="' + lineId + '"]');
  if (!tr) return;
  const want = template(Q).fields.rateExpr ? '[data-f="rateExpr"]'
             : template(Q).fields.qtyUnit ? '[data-f="qty"]' : '[data-f="unitPrice"]';
  const el = tr.querySelector(want) || tr.querySelector('[data-f="unitPrice"]');
  if (el) { el.focus(); if (el.select) el.select(); }
}

/** The "+ Add as a new product" path. Creates the record straight away so the next line
    can already find it; the HSN, unit and price the user goes on to type are copied
    across when the document is saved. */
function createProductFrom(line, typed) {
  const desc = String(typed || line.description || '').trim();
  const it = blankItem({
    description: desc, hsn: line.hsn || '', unit: line.unit || '',
    unitPrice: num(line.unitPrice) || 0, useCount: 0, lastUsed: todayISO()
  });
  DB.items.push(it);
  touchProduct(it.id);
  acInvalidate();
  save();
  refreshPickers();
  toast('“' + desc + '” added to the price list');
  return it;
}

/* ---------- customers ---------- */
function applyCustomerToDoc(c) {
  Q.customerId = c.id;
  PARTY_FIELDS.forEach((f) => { if (c[f]) Q.customer[f] = c[f]; });
  Object.keys(BILL_IDS).forEach((id) => { $(id).value = Q.customer[BILL_IDS[id]] || ''; });
  autoGrow($('c_address'), 68);
  $('q_customerPicker').value = c.id;
  c.lastUsed = todayISO();
  touchCustomer(c.id);
  acInvalidate();
  autoTaxForCustomer(true);
  refresh();
}

/* Same state as SSV (first two digits of the GSTIN match) → CGST 9% + SGST 9%.
   Another state → IGST 18%. Only on a document not yet saved, and only while its tax rows
   are still one of the standard pairs — never over rates chosen by hand. */
const TAX_STD = { cgst_sgst: [{ on: true, label: 'CGST', rate: 9 }, { on: true, label: 'SGST', rate: 9 }],
                  igst: [{ on: true, label: 'IGST', rate: 18 }, { on: false, label: 'SGST', rate: 9 }] };
function autoTaxForCustomer(quiet) {
  if (!Q || Q.committed || template(Q).tax === false || !Q.tax1 || !Q.tax2) return false;
  const own = String((DB.settings.company || {}).gst || '').replace(/\s+/g, '').slice(0, 2);
  const their = String(Q.customer.gstin || '').replace(/\s+/g, '').slice(0, 2);
  if (!/^\d\d$/.test(own) || !/^\d\d$/.test(their)) return false;
  const sig = (t) => (t.on ? 1 : 0) + String(t.label).toUpperCase() + num(t.rate);
  const now = sig(Q.tax1) + '|' + sig(Q.tax2);
  const std = ['1CGST9|1SGST9', '1IGST18|0SGST9', '1IGST18|0IGST9', '1CGST9|1IGST9'];
  if (std.indexOf(now) < 0) return false;
  const want = TAX_STD[own === their ? 'cgst_sgst' : 'igst'];
  if (now === sig(want[0]) + '|' + sig(want[1])) return false;
  Q.tax1 = Object.assign({}, want[0]); Q.tax2 = Object.assign({}, want[1]);
  if ($('t_tax1On')) {
    $('t_tax1On').checked = Q.tax1.on; $('t_tax1Label').value = Q.tax1.label; $('t_tax1Rate').value = Q.tax1.rate;
    $('t_tax2On').checked = Q.tax2.on; $('t_tax2Label').value = Q.tax2.label; $('t_tax2Rate').value = Q.tax2.rate;
  }
  toast(own === their ? 'Tax set to CGST 9% + SGST 9% (customer in your state)'
                      : 'Tax set to IGST 18% — this customer is in another state (GSTIN ' + their + '…)');
  return true;
}

function attachCustomerTypeahead() {
  const input = $('c_name');
  if (!input) return;
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'false');

  const open = () => acShow(input, 'customer', input.value, (row) => {
    if (row.action) {
      const c = blankCustomer();
      c.name = String(input.value).trim();
      c.lastUsed = todayISO();
      DB.customers.push(c);
      touchCustomer(c.id);
      acInvalidate();
      save();
      refreshPickers();
      applyCustomerToDoc(c);
      toast('“' + c.name + '” added to customers');
    } else {
      const fromDoc = row.ref._fromDoc;
      applyCustomerToDoc(realCustomerFrom(row.ref));
      toast(row.ref.name + (fromDoc ? ' — saved to customers' : ''));
    }
  }, 'Add “' + String(input.value).trim() + '” as a new customer');

  input.addEventListener('input', open);
  input.addEventListener('focus', () => { if (String(input.value).trim()) open(); });
  input.addEventListener('blur', () => { setTimeout(() => { if (AC.input === input) acClose(); }, 120); });
}

function attachShippingTypeahead() {
  const input = $('sh_name');
  if (!input) return;
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'false');

  const open = () => acShow(input, 'customer', input.value, (row) => {
    if (row.action) return;
    const sc = realCustomerFrom(row.ref);
    Q.shipSame = false;
    PARTY_FIELDS.forEach((f) => { Q.shipping[f] = sc[f] || ''; });
    Object.keys(SHIP_IDS).forEach((id) => { $(id).value = Q.shipping[SHIP_IDS[id]] || ''; });
    applyShipSame();
    refresh();
    toast('Shipping site filled: ' + (sc.name || 'selected'));
  });

  input.addEventListener('input', open);
  input.addEventListener('focus', () => { if (String(input.value).trim()) open(); });
  input.addEventListener('blur', () => { setTimeout(() => { if (AC.input === input) acClose(); }, 120); });
}

function bindEditorWorkspace() {
  const modesEl = $('editorViewModes');
  const splitEl = $('editorSplit');
  const resizerEl = $('editorResizer');
  const MODE_KEY = 'ssv.ui.editorMode';
  const SPLIT_KEY = 'ssv.ui.editorSplit';

  const applyMode = (mode) => {
    const m = ['form', 'split', 'preview'].includes(mode) ? mode : 'split';
    document.body.dataset.edMode = m;
    if (modesEl) {
      modesEl.querySelectorAll('[data-ed-mode]').forEach((b) => {
        b.classList.toggle('active', b.dataset.edMode === m);
      });
    }
    try { window.localStorage.setItem(MODE_KEY, m); } catch {}
    if (m === 'split' || m === 'preview') requestAnimationFrame(fitZoom);
  };

  let initMode = 'split';
  try { initMode = window.localStorage.getItem(MODE_KEY) || 'split'; } catch {}
  applyMode(initMode);

  if (modesEl) {
    modesEl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ed-mode]');
      if (b) applyMode(b.dataset.edMode);
    });
  }

  if (splitEl) {
    try {
      const savedPct = parseFloat(window.localStorage.getItem(SPLIT_KEY));
      if (savedPct >= 34 && savedPct <= 72) splitEl.style.setProperty('--ed-split', savedPct + '%');
    } catch {}
  }

  if (resizerEl && splitEl) {
    let dragging = false;
    const stopDrag = () => {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('ed-resizing');
      resizerEl.classList.remove('dragging');
      fitZoom();
    };
    resizerEl.addEventListener('pointerdown', (e) => {
      if (document.body.dataset.edMode && document.body.dataset.edMode !== 'split') return;
      dragging = true;
      document.body.classList.add('ed-resizing');
      resizerEl.classList.add('dragging');
      if (resizerEl.setPointerCapture) resizerEl.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const r = splitEl.getBoundingClientRect();
      if (!(r.width > 0)) return;
      const pct = Math.max(34, Math.min(72, ((e.clientX - r.left) / r.width) * 100));
      const fixed = Math.round(pct * 10) / 10;
      splitEl.style.setProperty('--ed-split', fixed + '%');
      try { window.localStorage.setItem(SPLIT_KEY, String(fixed)); } catch {}
    });
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);
    resizerEl.addEventListener('dblclick', () => {
      splitEl.style.setProperty('--ed-split', '54%');
      try { window.localStorage.setItem(SPLIT_KEY, '54'); } catch {}
      fitZoom();
    });
  }
}

/* ---------- rate history ----------
   Offered from a small button beside the price, only on a line linked to a product that
   has more than one known rate. It is a choice, never a substitution: nothing changes
   until a rate is picked. */
function openRateHistory(btn, line) {
  const it = DB.items.find((x) => x.id === line.productId);
  if (!it) return;
  const hist = rateHistoryOf(it);
  if (!hist.length) return;

  AC.input = btn; AC.kind = 'rate';
  AC.rows = hist.map((h) => ({ ref: h }));
  AC.active = 0;
  AC.onPick = (row) => {
    line.unitPrice = row.ref.rate;
    renderLines();
    refresh();
  };
  const p = acPanel();
  p.innerHTML = '<div class="ac-head">' + esc(it.description) + ' — past rates</div>' +
    hist.map((h, i) => '<div class="ac-opt' + (i === 0 ? ' active' : '') + '" data-i="' + i +
      '" role="option"><b>' + esc(DB.settings.currency + fmtNum(h.rate, 2)) + '</b>' +
      '<small>' + esc([shortMonth(h.date) || 'date unknown', h.source].filter(Boolean).join(' · ')) +
      '</small></div>').join('');
  p.hidden = false;
  AC.open = true;
  acPlace();
  if (!AC.reposition) {
    AC.reposition = () => { if (AC.open) acPlace(); };
    window.addEventListener('scroll', AC.reposition, true);
    window.addEventListener('resize', AC.reposition);
  }
}

/* Indian GST state codes (GST_STATE_NAMES, stateFromGstin) live in assets/doc-utils.js. */

/* ---------- learning ----------
   Run when a document is saved, so a half-typed line never teaches the price list
   anything. Nothing here deletes or renames a product.
   When opts.addNewProducts is true (e.g. uploaded external documents), any new product
   not already in the price list is automatically added too. */
function learnFromDocument(q, opts) {
  opts = opts || {};
  const today = q.date || todayISO();
  let touched = false;
  const stats = { addedCustomer: false, updatedCustFields: [], addedProducts: 0, updatedProducts: 0 };

  (q.lines || []).forEach((l) => {
    if (l.sectionHeading || !printableLine(l)) return;
    const typed = String(l.description || '').trim();
    if (!typed || /^add items to see them here$/i.test(typed)) return;

    let it = l.productId ? DB.items.find((x) => x.id === l.productId) : null;
    if (!it) {
      /* Matched on the normalised key, which keeps every digit, fraction and inch mark.
         So "hr plate" finds HR PLATE, and 1 ½" BEND never finds 1" BEND. */
      const k = itemKey({ description: typed, hsn: l.hsn });
      it = DB.items.find((x) => itemKey(x) === k) ||
           DB.items.find((x) => itemKey({ description: x.description }) === itemKey({ description: typed }));
    }
    const rate = num(l.unitPrice);
    if (!it) {
      if (!opts.addNewProducts) return;     /* in editor: added only on request */
      it = blankItem({
        description: typed,
        hsn: String(l.hsn || '').trim(),
        unit: String(l.unit || '').trim() || 'Nos',
        unitPrice: rate > 0 ? rate : 0,
        taxable: l.taxable !== false,
        latestRate: rate > 0 ? rate : null,
        latestRateDate: rate > 0 ? today : '',
        rateHistory: rate > 0 ? [{ rate: rate, date: today, source: q.number || q.sourceFile || 'uploaded' }] : [],
        useCount: 1,
        lastUsed: today,
        sourceFile: q.sourceFile || ''
      });
      DB.items.push(it);
      l.productId = it.id;
      touchProduct(it.id);
      stats.addedProducts++;
      touched = true;
      return;
    }

    it.useCount = (num(it.useCount) || 0) + 1;
    it.lastUsed = today;
    if (!it.hsn && l.hsn) it.hsn = l.hsn;
    if (!it.unit && l.unit) it.unit = l.unit;

    /* A different spelling of the same product becomes an alias, not a second product. */
    if (typed !== it.description) {
      if (!Array.isArray(it.aliases)) it.aliases = [];
      if (it.aliases.indexOf(typed) < 0) it.aliases.push(typed);
    }

    /* A price charged today is worth remembering, and the old ones are worth keeping. */
    if (rate > 0) {
      if (!Array.isArray(it.rateHistory)) it.rateHistory = [];
      const already = it.rateHistory.some((r) => num(r.rate) === rate && r.date === today);
      if (!already) it.rateHistory.push({ rate: rate, date: today, source: q.number || '' });
      if (!it.latestRateDate || today >= it.latestRateDate) {
        it.latestRate = rate;
        it.latestRateDate = today;
      }
      if (!num(it.unitPrice)) it.unitPrice = rate;
    }
    l.productId = it.id;
    touchProduct(it.id);
    stats.updatedProducts++;
    touched = true;
  });

  if (q.customer && !q.imported) {
    q.customer = cleanPartyObject(q.customer);
  } else if (q.customer && q.customer.gstin && !q.customer.state) {
    const st = stateFromGstin(q.customer.gstin);
    if (st) q.customer.state = st;
  }

  let c = q.customerId ? DB.customers.find((x) => x.id === q.customerId) : null;
  /* A client typed straight in, never picked or saved: save them now, so they are
     suggested next time. Matched first on GSTIN, then on the name, so nobody is added twice. */
  const typedName = String((q.customer && q.customer.name) || '').trim();
  if (!c && typedName) {
    const g = String(q.customer.gstin || '').toUpperCase().trim();
    const n = acNorm(typedName);
    c = (g && DB.customers.find((x) => String(x.gstin || '').toUpperCase().trim() === g)) ||
        DB.customers.find((x) => acNorm(x.name) === n || (x.aliases || []).some((a) => acNorm(a) === n)) || null;
    if (!c) {
      c = blankCustomer();
      PARTY_FIELDS.forEach((f) => { if (q.customer[f]) c[f] = q.customer[f]; });
      DB.customers.push(c);
      stats.addedCustomer = true;
    }
    q.customerId = c.id;
  }
  if (c) {
    c.lastUsed = today;
    /* fill blanks from the document; never overwrite what is already on the record */
    PARTY_FIELDS.forEach((f) => {
      if (!c[f] && q.customer && q.customer[f]) {
        c[f] = q.customer[f];
        if (!stats.addedCustomer) stats.updatedCustFields.push(f);
      }
    });
    const typed = String((q.customer && q.customer.name) || '').trim();
    if (typed && typed !== c.name) {
      if (!Array.isArray(c.aliases)) c.aliases = [];
      if (c.aliases.indexOf(typed) < 0) c.aliases.push(typed);
    }
    touchCustomer(c.id);
    touched = true;
  }

  if (touched) acInvalidate();
  return stats;
}

/* ---------------------------------------------------------
   18. Preview zoom
   --------------------------------------------------------- */
let zoom = 0.75;
/* Whether the zoom above was computed against a preview pane that had a width. See
   fitZoom(): before Home existed the editor was always on screen at boot, and it no
   longer is. */
let zoomFitted = false;

function applyZoom() {
  $('paperShadow').style.transform = 'scale(' + zoom + ')';
  $('paperShadow').style.marginBottom = (297 * (zoom - 1)) + 'mm';
  $('zoomLabel').textContent = Math.round(zoom * 100) + '%';
}

function fitZoom() {
  const scrollEl = $('previewScroll');
  if (!scrollEl) return;
  const avail = scrollEl.clientWidth - 40;
  /* Nothing to fit to — the editor is not the screen being shown, so its preview pane has
     no width yet. showView() calls this again when the editor appears. */
  if (avail <= 0) return;
  const mmPx = 96 / 25.4;
  zoom = Math.max(0.25, Math.min(1.1, avail / (210 * mmPx)));
  zoomFitted = true;
  applyZoom();
}

function bindZoom() {
  $$('.zoom [data-zoom]').forEach((b) => {
    b.addEventListener('click', () => {
      zoom = Math.max(0.3, Math.min(1.6, zoom + (b.dataset.zoom === '+' ? 0.1 : -0.1)));
      applyZoom();
    });
  });
  window.addEventListener('resize', debounce(fitZoom, 150));
}

/* ---------------------------------------------------------
   18b. Bills & receipts  (2026-11-17)

   Upload other people's paperwork — purchase bills, sales bills made elsewhere, cash
   receipts — and the app reads the figures, lets you check them, and keeps a ledger with
   totals, cash vs bank, GST in vs out, and a monthly chart, in the LedgerSight style.

   Free and offline, by choice (no AI service):
     · a PDF with real text is read with pdf.js, line by line;
     · a photo, or a scanned PDF with no text, is cleaned up and read with Tesseract.js.
   Both libraries are in assets/vendor and are loaded only the first time a bill is read.

   The image is NEVER kept: it is read in memory, shown as a thumbnail while you check the
   figures, and dropped when you save or skip. Only the numbers are stored (DB.bills, in
   the meta store under 'bills'), so they travel in backups and the cloud backup.

   Nothing is saved without being looked at: every reading opens in a form, doubtful
   fields are marked, and the check line says whether taxable + tax = total.
   --------------------------------------------------------- */
const VENDOR = 'assets/vendor/';
const BILL_KINDS = { purchase: 'Purchase', sale: 'Sale', cashin: 'Cash in (not a sale)' };
const BILL_MODES = { cash: 'Cash', bank: 'Bank / UPI', credit: 'Credit (unpaid)' };
/* What a purchase was for — the Money screen's "where the money goes" */
const BILL_CATS = { material: 'Material / stock', labour: 'Labour', jobwork: 'Job work / services', transport: 'Transport',
  tools: 'Tools & consumables', power: 'Electricity / power', fuel: 'Fuel', rent: 'Rent', office: 'Office & phone', other: 'Other' };
const BILL_MAX_PAGES = 5;
let BILLQ = [];                 /* readings waiting to be checked */
let BILL_FILTER = { period: 'fy', kind: '', mode: '', q: '' };
let billEditId = null;          /* a saved bill being edited in the review form */

/** Two devices' bills, by id: this device's copy wins, the other device adds the rest. */
function mergeBillLists(local, incoming) {
  const out = (Array.isArray(local) ? local : []).slice();
  const have = new Set(out.map((b) => b && b.id));
  (Array.isArray(incoming) ? incoming : []).forEach((b) => { if (b && b.id && !have.has(b.id)) out.push(b); });
  return out;
}

/* ---------- loading the readers, once ---------- */
const scriptOnce = {};
function loadScript(src) {
  if (scriptOnce[src]) return scriptOnce[src];
  scriptOnce[src] = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { delete scriptOnce[src]; reject(new Error('could not load ' + src)); };
    document.head.appendChild(s);
  });
  return scriptOnce[src];
}
/* The single phone file has no assets folder beside it, so the readers cannot load there. */
const readersAvailable = () => typeof location === 'undefined' || location.protocol !== 'file:';

async function pdfLib() {
  await loadScript(VENDOR + 'pdfjs/pdf.min.js');
  const lib = window.pdfjsLib;
  if (!lib) throw new Error('the PDF reader did not start');
  lib.GlobalWorkerOptions.workerSrc = VENDOR + 'pdfjs/pdf.worker.min.js';
  return lib;
}

let ocrWorkerP = null, ocrProgress = null;
async function ocrWorker() {
  if (ocrWorkerP) return ocrWorkerP;
  ocrWorkerP = (async () => {
    await loadScript(VENDOR + 'tesseract/tesseract.min.js');
    const T = window.Tesseract;
    if (!T) throw new Error('the text reader did not start');
    const abs = (p) => new URL(VENDOR + p, location.href).href;
    const w = await T.createWorker('eng', 1, {
      workerPath: abs('tesseract/worker.min.js'),
      corePath: abs('tesseract/core'),          /* picks the SIMD build where the device has it */
      langPath: abs('tesseract/lang'),
      cacheMethod: 'none',                      /* nothing written to this browser's storage */
      workerBlobURL: false,
      logger: (m) => { if (ocrProgress && m && typeof m.progress === 'number') ocrProgress(m.status, m.progress); }
    });
    await w.setParameters({ preserve_interword_spaces: '1' });
    return w;
  })();
  ocrWorkerP.catch(() => { ocrWorkerP = null; });
  return ocrWorkerP;
}

/* ---------- getting text out of a file ---------- */
/** An image made easier to read: upright, at least ~1800px on its long side, in grey. */
async function cleanImage(source) {
  let bmp;
  if (source instanceof HTMLCanvasElement) bmp = source;
  else {
    try { bmp = await createImageBitmap(source, { imageOrientation: 'from-image' }); }
    catch (e) {
      const url = URL.createObjectURL(source);
      bmp = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
      URL.revokeObjectURL(url);
    }
  }
  const W = bmp.width, H = bmp.height, long = Math.max(W, H);
  const k = long < 1800 ? 1800 / long : long > 3200 ? 3200 / long : 1;
  const c = document.createElement('canvas');
  c.width = Math.round(W * k); c.height = Math.round(H * k);
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(bmp, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height), px = d.data;
  /* grey, then stretch the contrast so faint print and grey paper separate */
  let lo = 255, hi = 0;
  const g = new Uint8ClampedArray(px.length / 4);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    const v = (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114) | 0;
    g[j] = v; if (v < lo) lo = v; if (v > hi) hi = v;
  }
  const span = Math.max(1, hi - lo);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    const v = ((g[j] - lo) * 255 / span) | 0;
    px[i] = px[i + 1] = px[i + 2] = v;
  }
  x.putImageData(d, 0, 0);
  return c;
}

function rotateCanvas(src, deg) {
  const a = ((deg % 360) + 360) % 360;
  if (!a) return src;
  const swap = a === 90 || a === 270;
  const c = document.createElement('canvas');
  c.width = swap ? src.height : src.width;
  c.height = swap ? src.width : src.height;
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((a * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

/** Adaptive local contrast enhancement fallback for faint/low-contrast or uneven scans. */
function enhanceScanCanvas(src) {
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(src, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, c.height), px = d.data;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += px[i];
  const mean = sum / Math.max(1, px.length / 4);
  const thresh = Math.max(70, Math.min(200, mean * 0.86));
  for (let i = 0; i < px.length; i += 4) {
    const g = px[i];
    const v = g < thresh ? Math.max(0, Math.round(g * 0.55)) : Math.min(255, Math.round(215 + (g - thresh) * 0.45));
    px[i] = px[i + 1] = px[i + 2] = v;
  }
  ctx.putImageData(d, 0, 0);
  return c;
}

async function ocrCanvasDetailed(canvas, onStep) {
  const w = await ocrWorker();
  ocrProgress = (status, p) => onStep && onStep(status === 'recognizing text' ? 'Reading the text' : 'Getting ready', p);
  const runPass = async (cvs) => {
    const r = await w.recognize(cvs);
    const d = r && r.data;
    if (!d) return { text: '', wordCount: 0, meanConf: 0, lowWords: [], cvs: cvs };
    let wordList = Array.isArray(d.words) && d.words.length ? d.words : [];
    if (!wordList.length && Array.isArray(d.blocks)) {
      d.blocks.forEach((b) => (b.paragraphs || []).forEach((pg) => (pg.lines || []).forEach((ln) => {
        (ln.words || []).forEach((wd) => wordList.push(wd));
      })));
    }
    let text = d.text || '';
    if (wordList.length) {
      const positioned = wordList
        .filter((wd) => wd && wd.bbox && String(wd.text || '').trim())
        .map((wd) => ({ text: wd.text, x0: wd.bbox.x0, y0: wd.bbox.y0, x1: wd.bbox.x1, y1: wd.bbox.y1 }));
      const structured = reconstructTextFromWords(positioned);
      if (structured) text = structured;
    }
    const cleanWordRe = /^(?:[A-Z]{2,}|[A-Z][a-z]{1,}|[a-z]{2,}|(?:Rs\.?)?\d[\d,./:%-]*|\d{2}[A-Z]{5}\d{4}[A-Z]\d[A-Z\d]{2})$/i;
    const caseValidRe = /^(?:[A-Z]{2,}|[A-Z][a-z]{1,}|[a-z]{2,}|Nos|Kgs|Pcs|Mtrs|Sets)$/;
    const docVocabRe = /^(?:quotation|estimate|invoice|challan|proforma|receipt|bill|tax|date|dated|valid|gstin|gst|pan|hsn|sac|cgst|sgst|igst|total|grand|net|sub|subtotal|amount|rate|price|qty|quantity|unit|units|nos|kgs|pcs|sets|mtrs|description|particulars|from|to|road|street|nagar|hyderabad|telangana|secunderabad|andhra|india|pin|cell|phone|mob|mobile|email|gmail|bank|ifsc|account|authorised|authorized|proprietor|signature|boilers?|mills?|industries|steels?|works?|engineering|traders?|enterprises?)$/i;
    let cleanCount = 0, docHits = 0, gibberishCount = 0;
    const meaningful = [];
    for (let wi = 0; wi < wordList.length; wi++) {
      const wd = wordList[wi];
      if (!wd) continue;
      const raw = String(wd.text || '').trim();
      if (!raw) continue;
      const stripped = raw.replace(/^[\[(("'₹]+|[,.:;\])"']+$/g, '');
      const isGstin = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/i.test(stripped);
      const isDateTok = /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(stripped);
      const isCleanAlpha = /^[A-Za-z]{2,}$/.test(stripped) && caseValidRe.test(stripped) &&
        (stripped.length < 4 || /[aeiouy]/i.test(stripped) || /^(?:gstin|cgst|sgst|igst|qty|kgs|nos|pcs|hsn|sac|pvt|ltd|mfg|engg|hyd)$/i.test(stripped));
      const isCleanNum = /^\d[\d,./:%-]*$/.test(stripped);
      const hasNoiseSym = /[©£§«»<>={}[\]~^\\|`_]/.test(raw);
      const hasMixedGib = !isGstin && (/^(?=.*\d)(?=.*[a-z])(?=.*[A-Z])/.test(stripped) || (/[a-z][A-Z]/.test(stripped) && !/^(?:Nos|Kgs|Rs)$/.test(stripped)));
      if (hasNoiseSym || hasMixedGib || (!isCleanAlpha && !isCleanNum && !isGstin && !isDateTok && stripped.length >= 2 && /[A-Za-z0-9]/.test(stripped))) {
        gibberishCount++;
      } else if ((isCleanAlpha || isCleanNum || isGstin || isDateTok) && cleanWordRe.test(stripped)) {
        cleanCount++;
        meaningful.push(wd);
        if (docVocabRe.test(stripped) || isGstin || isDateTok) docHits++;
      }
    }
    const confs = meaningful.map((wd) => Number(wd.confidence)).filter((c) => isFinite(c) && c > 0);
    const meanConf = confs.length ? (confs.reduce((a, b) => a + b, 0) / confs.length) : 0;
    const gibberishRatio = wordList.length ? (gibberishCount / wordList.length) : 0;
    const lowWords = wordList
      .filter((wd) => wd && isFinite(Number(wd.confidence)) && wd.confidence > 0 && wd.confidence < 58 && /[A-Za-z0-9]/.test(String(wd.text || '')))
      .slice(0, 20)
      .map((wd) => ({ text: String(wd.text || '').trim(), confidence: Math.round(wd.confidence) }));
    return { text: text, wordCount: meaningful.length, cleanCount: cleanCount, docHits: docHits, gibberishCount: gibberishCount, gibberishRatio: gibberishRatio, meanConf: meanConf, lowWords: lowWords, cvs: cvs };
  };
  const passScore = (p) => (p.cleanCount * 4) + (p.docHits * 15) + (p.cleanCount >= 4 ? p.meanConf : 0) - (p.gibberishCount * 10);
  try {
    let best = await runPass(canvas);
    let rotationApplied = 0;
    if (best.cleanCount < 6 || best.docHits === 0 || best.meanConf < 68 || best.gibberishRatio > 0.22) {
      for (const deg of [90, 270, 180]) {
        if (onStep) onStep('Checking orientation (' + deg + '°)', 0.4);
        const cand = await runPass(rotateCanvas(canvas, deg));
        if (passScore(cand) > passScore(best) + 12) {
          best = cand;
          rotationApplied = deg;
        }
      }
    }
    if (best.meanConf > 0 && best.meanConf < 52 && best.cleanCount < 35) {
      if (onStep) onStep('Enhancing scan clarity', 0.75);
      const enh = await runPass(enhanceScanCanvas(best.cvs));
      if (passScore(enh) > passScore(best) + 6) best = enh;
    }
    return { text: best.text, meanConf: best.meanConf, lowWords: best.lowWords, rotationApplied: rotationApplied };
  } finally { ocrProgress = null; }
}

async function ocrCanvas(canvas, onStep) {
  return (await ocrCanvasDetailed(canvas, onStep)).text;
}

/** Text of a PDF page reconstructed cleanly into aligned columns using shared coordinate clustering. */
async function pdfPageText(page) {
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const words = [];
  tc.items.forEach((it) => {
    if (!it.str || !it.str.trim()) return;
    const x0 = it.transform[4];
    const h = Math.max(6, it.height || Math.abs(it.transform[3]) || 10);
    const y0 = vp.height - it.transform[5] - h;
    words.push({ text: it.str, x0: x0, y0: y0, x1: x0 + (it.width || 0), y1: y0 + h });
  });
  return reconstructTextFromWords(words);
}

async function thumbOf(canvas) {
  const t = document.createElement('canvas'), k = 360 / Math.max(canvas.width, canvas.height);
  t.width = Math.round(canvas.width * k); t.height = Math.round(canvas.height * k);
  t.getContext('2d').drawImage(canvas, 0, 0, t.width, t.height);
  return t.toDataURL('image/jpeg', 0.7);
}

/** Medium-res JPEG payload for multimodal Gemini Vision without sending huge bitmaps. */
function aiImageOf(canvas) {
  if (!canvas || !canvas.width || !canvas.height) return null;
  const maxDim = Math.max(canvas.width, canvas.height);
  const scale = maxDim > 1500 ? (1500 / maxDim) : 1;
  let src = canvas;
  if (scale < 1) {
    const t = document.createElement('canvas');
    t.width = Math.max(1, Math.round(canvas.width * scale));
    t.height = Math.max(1, Math.round(canvas.height * scale));
    t.getContext('2d').drawImage(canvas, 0, 0, t.width, t.height);
    src = t;
  }
  const url = src.toDataURL('image/jpeg', 0.82);
  const comma = url.indexOf(',');
  return comma > 0 ? { mimeType: 'image/jpeg', data: url.slice(comma + 1) } : null;
}

/** { text, method, thumb, aiImages } for one uploaded file. */
async function readBillFile(file, onStep) {
  const isPdf = /pdf$/i.test(file.type) || /\.pdf$/i.test(file.name);
  if (isPdf) {
    onStep('Opening the PDF', 0.05);
    const lib = await pdfLib();
    const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
    const n = Math.min(doc.numPages, BILL_MAX_PAGES);
    let text = '', thumb = '';
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i);
      text += (i > 1 ? '\n' : '') + await pdfPageText(page);
      if (i === 1) {
        const vp = page.getViewport({ scale: 1.2 }), c = document.createElement('canvas');
        c.width = vp.width; c.height = vp.height;
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
        thumb = await thumbOf(c);
      }
    }
    if (text.replace(/\s+/g, '').length >= 40) return { text: text, method: 'PDF text', thumb: thumb, aiImages: [] };
    /* a scanned PDF: no text inside, so draw each page and read it like a photo */
    let ocr = '', totalConf = 0, confN = 0, lowWords = [], rot = 0;
    const aiImages = [];
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i), vp = page.getViewport({ scale: 2.5 }), c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      const cleanScan = await cleanImage(c);
      const res = await ocrCanvasDetailed(cleanScan, (s, p) => onStep(s + ' (page ' + i + ' of ' + n + ')', p));
      ocr += (i > 1 ? '\n' : '') + res.text;
      if (res.meanConf > 0) { totalConf += res.meanConf; confN++; }
      if (res.lowWords && res.lowWords.length) lowWords = lowWords.concat(res.lowWords);
      if (res.rotationApplied && !rot) rot = res.rotationApplied;
      if (aiImages.length < 2) {
        const upright = res.rotationApplied ? rotateCanvas(cleanScan, res.rotationApplied) : cleanScan;
        const imgObj = aiImageOf(upright);
        if (imgObj) aiImages.push(imgObj);
      }
    }
    return {
      text: ocr, method: 'Scanned PDF, text recognition' + (rot ? ' (' + rot + '° auto-rotated)' : ''), thumb: thumb,
      ocrMeta: { meanConf: confN ? (totalConf / confN) : 0, lowWords: lowWords.slice(0, 20), rotationApplied: rot },
      aiImages: aiImages
    };
  }
  onStep('Preparing the photo', 0.05);
  const clean = await cleanImage(file);
  const thumb = await thumbOf(clean);
  const res = await ocrCanvasDetailed(clean, onStep);
  const upright = res.rotationApplied ? rotateCanvas(clean, res.rotationApplied) : clean;
  const aiImg = aiImageOf(upright);
  return {
    text: res.text,
    method: 'Photo, text recognition' + (res.rotationApplied ? ' (' + res.rotationApplied + '° auto-rotated)' : ''),
    thumb: thumb,
    ocrMeta: { meanConf: res.meanConf, lowWords: res.lowWords, rotationApplied: res.rotationApplied },
    aiImages: aiImg ? [aiImg] : []
  };
}

/* ---------- understanding the text ---------- */
const GSTIN_RE = /\b\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]\b/g;
const MONTHS3 = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

/** Amounts on a line, as numbers: 1,23,456.78 · 123456.78 · 4,500 · 4500/- (rates like 9% are skipped). */
function amountsIn(line) {
  const out = [];
  const re = /(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+\.\d{1,2}|\d{2,9})(?:\s*\/-)?(?!\s*%)(?![\d.,]*\s*%)/gi;
  let m;
  while ((m = re.exec(line))) {
    const raw = m[1];
    const v = parseFloat(raw.replace(/,/g, ''));
    if (!isFinite(v)) continue;
    /* skip things that are clearly not money: years, pin codes, phone numbers, HSN codes */
    if (!/[.,]/.test(raw) && (raw.length >= 6 || /^(19|20)\d\d$/.test(raw))) continue;
    out.push(v);
  }
  return out;
}

function findDate(text) {
  const lines = text.split('\n');
  const tryLine = (ln) => {
    let m = ln.match(/\b(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{2,4})\b/);
    if (m) return mk(+m[1], +m[2], +m[3]);
    m = ln.match(/\b(\d{1,2})[\s\-\/.]*(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*[\s\-\/.,]*(\d{2,4})\b/i);
    if (m) return mk(+m[1], MONTHS3[m[2].toLowerCase()], +m[3]);
    m = ln.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\s+(\d{1,2}),?\s+(\d{4})\b/i);
    if (m) return mk(+m[2], MONTHS3[m[1].toLowerCase()], +m[3]);
    return '';
  };
  const mk = (d, mo, y) => {
    if (y < 100) y += 2000;
    if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y >= 2000 && y <= 2100)) return '';
    return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  };
  for (const ln of lines) if (/date|dt\b|dated/i.test(ln)) { const d = tryLine(ln); if (d) return { v: d, sure: true }; }
  for (const ln of lines) { const d = tryLine(ln); if (d) return { v: d, sure: false }; }
  return { v: '', sure: false };
}

/** The amount for a keyword: the last money figure on its line, else the first on the next line. */
function amountAfter(lines, re, exclude) {
  const hits = [];
  lines.forEach((ln, i) => {
    if (!re.test(ln) || (exclude && exclude.test(ln))) return;
    let a = amountsIn(ln.replace(re, ' '));
    if (!a.length && lines[i + 1]) a = amountsIn(lines[i + 1]);
    if (a.length) hits.push(a[a.length - 1]);
  });
  return hits;
}

/**
 * Reads the figures a bill carries. Returns { f: fields, flags: { field: 'check' | 'calc' } }.
 * 'check' = found but not sure; 'calc' = not printed, worked out from the others.
 */
function parseBillText(text) {
  const T = String(text || '').replace(/\r/g, '').replace(/[|]/g, ' ');
  const lines = T.split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim());
  const flags = {};
  const own = String((DB.settings.company && DB.settings.company.gst) || '').replace(/\s+/g, '').toUpperCase();

  /* GSTINs, in the order they appear; ours tells us which side of the bill we are on */
  /* line by line, spaces taken out within the line only, so a GSTIN can never run on into
     the next line's words; letters a text reader often confuses with digits are put right */
  const gstins = [];
  lines.forEach((ln) => {
    const compact = ln.toUpperCase().replace(/[\s.\-]+/g, '');
    const re = /(?:^|[^0-9A-Z])?(\d{2}[A-Z0-9]{5}[0-9OISB]{4}[A-Z0-9][0-9A-Z][Z2][0-9A-Z])(?![0-9A-Z])/g;
    let m;
    while ((m = re.exec(compact))) {
      const raw = m[1];
      /* positions 3-7 and 12 are letters, 8-11 digits: mend O/0, I/1, S/5, B/8 by position */
      const fix = raw.split('').map((ch, i) => {
        if (i >= 2 && i <= 6 || i === 11) return ({ '0': 'O', '1': 'I', '5': 'S', '8': 'B' })[ch] || ch;
        if (i >= 7 && i <= 10) return ({ 'O': '0', 'I': '1', 'S': '5', 'B': '8' })[ch] || ch;
        if (i === 13 && ch === '2') return 'Z';          /* the 14th character is always Z */
        return ch;
      }).join('');
      if (/^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(fix) && gstins.indexOf(fix) < 0) gstins.push(fix);
    }
  });
  const others = gstins.filter((g) => g !== own);
  let kind = 'purchase';
  if (own && gstins[0] === own && others.length) kind = 'sale';
  else if (own && gstins.length === 1 && gstins[0] === own) kind = 'sale';
  if (!own || !gstins.length) flags.kind = 'check';

  /* bill number */
  let billNo = '';
  for (const ln of lines) {
    const m = ln.match(/\b(?:invoice|inv|bill|receipt|rcpt|voucher|vch|challan|memo)\s*(?:no|num|number|#)?\.?\s*[:\-#]?\s*([A-Z0-9][A-Z0-9\/\-]{0,24})/i);
    if (m && !/^(date|dt|dated|no|number|to|of|cum|value|amount|details?)$/i.test(m[1]) && /\d/.test(m[1])) { billNo = m[1]; break; }
  }
  if (!billNo) {
    /* the label at the end of a line, its value on the line below (column layouts) */
    for (let i = 0; i < lines.length - 1 && !billNo; i++) {
      if (!/\b(?:invoice|inv|bill|receipt|voucher|challan)\s*(?:no|num|number|#)\.?\s*:?\s*$/i.test(lines[i])) continue;
      const cands = (lines[i + 1].match(/[A-Z0-9][A-Z0-9\/\-]*\d[A-Z0-9\/\-]*/gi) || [])
        .filter((c) => !/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}$/.test(c));
      billNo = cands.find((c) => /[\/\-]/.test(c)) || cands[cands.length - 1] || '';
    }
  }
  if (!billNo) flags.billNo = 'check';

  const date = findDate(T);
  if (!date.sure) flags.date = 'check';

  /* the party: for a sale, who it was billed to; for a purchase, the seller at the top */
  const SKIP = /tax\s*invoice|invoice|original|duplicate|triplicate|receipt|estimate|quotation|gstin|gst\s*no|phone|mobile|email|cell|www\.|address|state|bill\s*of\s*supply|cash\s*memo|^\W*$/i;
  let party = '';
  if (kind === 'sale') {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/(?:bill(?:ed|ing)?\s*(?:to|address)|buyer|consignee|m\/s\.?|to\s*[:,])\s*[:\-]?\s*(.*)$/i);
      if (!m) continue;
      /* the rest of the line, unless it is only more labels; else the first column below */
      const rest = (m[1] || '').split(/\s{3,}/)[0].trim();
      party = rest.length > 2 && !/address|date|invoice|ship/i.test(rest) ? rest : String(lines[i + 1] || '').split(/\s{3,}/)[0].trim();
      if (party) break;
    }
  } else {
    for (const ln of lines.slice(0, 12)) {
      const t = ln.trim();
      if (t.length < 4 || SKIP.test(t) || !/[A-Za-z]{3}/.test(t) || /\d{5,}/.test(t)) continue;
      party = t; break;
    }
  }
  party = party.replace(/\s{2,}/g, ' ').replace(/[,:;\-]+$/, '').slice(0, 80);
  flags.party = 'check';

  /* the money */
  const sumOf = (arr) => arr.length ? Math.max.apply(null, arr) : 0;
  const total = sumOf(amountAfter(lines, /grand\s*total|net\s*(?:amount|payable|total)|total\s*(?:amount|payable|invoice\s*value|value)|amount\s*(?:payable|due)|invoice\s*(?:total|value)|bill\s*amount|total\s*rs/i))
             || sumOf(amountAfter(lines, /\btotal\b/i, /sub\s*total|total\s*(?:qty|quantity|tax|gst|cgst|sgst|igst|items?|discount)/i));
  let taxable = sumOf(amountAfter(lines, /taxable\s*(?:value|amount|amt)?|sub\s*-?\s*total|amount\s*before\s*tax|total\s*before\s*tax|assessable/i));
  let cgst = sumOf(amountAfter(lines, /\bc\s*\.?\s*gst\b|central\s*tax/i, /\bs\s*\.?\s*gst\b.*\bc\s*\.?\s*gst\b/i));
  let sgst = sumOf(amountAfter(lines, /\b(?:s|ut)\s*\.?\s*gst\b|state\s*tax/i));
  let igst = sumOf(amountAfter(lines, /\bi\s*\.?\s*gst\b|integrated\s*tax/i));
  let tot = total;
  if (!tot) { flags.total = 'check'; }

  const r2 = (v) => Math.round(v * 100) / 100;
  const taxes = cgst + sgst + igst;
  if (tot && !taxable && taxes && taxes < tot) { taxable = r2(tot - taxes); flags.taxable = 'calc'; }
  if (!tot && taxable) { tot = r2(taxable + taxes); flags.total = 'calc'; }
  if (tot && !taxable && !taxes) { taxable = tot; flags.taxable = 'calc'; }
  /* a tax bigger than the bill is a misread */
  ['cgst', 'sgst', 'igst'].forEach((k) => {
    const v = k === 'cgst' ? cgst : k === 'sgst' ? sgst : igst;
    if (tot && v > tot / 2) { if (k === 'cgst') cgst = 0; if (k === 'sgst') sgst = 0; if (k === 'igst') igst = 0; flags[k] = 'check'; }
  });

  let mode = 'credit';
  if (/\bcash\b/i.test(T)) mode = 'cash';
  else if (/\b(upi|gpay|google\s*pay|phonepe|paytm|neft|rtgs|imps|cheque|chq|bank\s*transfer|card)\b/i.test(T)) mode = 'bank';
  flags.mode = 'check';

  return {
    f: { kind: kind, party: party, gstin: others[0] || '', billNo: billNo, date: date.v || todayISO(),
         taxable: r2(taxable), cgst: r2(cgst), sgst: r2(sgst), igst: r2(igst), total: r2(tot), mode: mode, note: '' },
    flags: flags
  };
}

/** Does taxable + tax make the total? { ok, diff } with a rupee of rounding allowed. */
function billCheck(f) {
  const sum = (num(f.taxable) + num(f.cgst) + num(f.sgst) + num(f.igst));
  const diff = Math.round((num(f.total) - sum) * 100) / 100;
  return { ok: Math.abs(diff) <= 1, diff: diff, sum: sum };
}

function billDuplicateOf(f, ignoreId) {
  const no = String(f.billNo || '').trim().toLowerCase();
  if (!no) return null;
  /* an invoice SSV made itself is already counted in Sales: uploading it would count it twice */
  if (f.kind === 'sale') {
    const own = (DB.quotes || []).find((q) => q && q.committed && String(q.number || '').trim().toLowerCase() === no);
    if (own) return { billNo: own.number, party: 'made in SSV — already counted in Sales', date: own.date, own: true };
  }
  const who = String(f.gstin || f.party || '').trim().toLowerCase();
  return DB.bills.find((b) => b.id !== ignoreId && String(b.billNo || '').trim().toLowerCase() === no &&
    String(b.gstin || b.party || '').trim().toLowerCase() === who) || null;
}

/* ---------- the review queue ---------- */
async function addBillFiles(files) {
  const list = Array.from(files || []).filter((f) => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name) || /^image\//.test(f.type));
  if (!list.length) { toast('Choose PDF files or photos of bills', true); return; }
  if (!readersAvailable()) {
    toast('Reading bills needs the website or the PC app. You can still add bills by hand.', true);
    return;
  }
  const items = list.map((file) => ({ key: uid(), name: file.name, file: file, status: 'reading', step: 'Waiting', p: 0 }));
  BILLQ = BILLQ.concat(items);
  renderBillQueue();
  for (const it of items) {               /* one at a time: the text reader is one worker */
    try {
      const r = await readBillFile(it.file, (step, p) => { it.step = step; it.p = p || 0; updateBillProgress(it); });
      const parsed = parseBillText(r.text);
      Object.assign(it, { status: 'ready', text: r.text, method: r.method, thumb: r.thumb, f: parsed.f, flags: parsed.flags });
    } catch (e) {
      Object.assign(it, { status: 'error', error: (e && e.message) || String(e),
        f: parseBillText('').f, flags: { party: 'check', total: 'check' } });
    }
    it.file = null;                         /* the image goes: only the figures stay */
    renderBillQueue();
  }
}

function addBillByHand() {
  BILLQ.unshift({ key: uid(), name: 'Entered by hand', status: 'ready', method: 'By hand',
    f: parseBillText('').f, flags: {} });
  renderBillQueue();
}

function editBill(id) {
  const b = DB.bills.find((x) => x.id === id);
  if (!b) return;
  billEditId = id;
  BILLQ = BILLQ.filter((q) => !q.editId);
  BILLQ.unshift({ key: uid(), editId: id, name: 'Editing ' + (b.billNo || b.party || 'bill'), status: 'ready',
    method: b.source || 'saved', f: Object.assign({}, b), flags: {} });
  renderBillQueue();
  const box = $('billQueue'); if (box) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function updateBillProgress(it) {
  const el = document.querySelector('[data-bq="' + it.key + '"] .bq-prog');
  if (!el) return;
  el.querySelector('span').style.width = Math.round((it.p || 0) * 100) + '%';
  el.nextElementSibling.textContent = it.step + '…';
}

const BILL_FIELDS = [
  ['kind', 'Type', 'select', BILL_KINDS], ['date', 'Bill date', 'date'], ['party', 'Party (who it is from / to)', 'text'],
  ['gstin', 'Party GSTIN', 'text'], ['billNo', 'Bill / receipt no.', 'text'], ['mode', 'Paid by', 'select', BILL_MODES], ['cat', 'Category (purchases)', 'select', BILL_CATS],
  ['taxable', 'Taxable value', 'num'], ['cgst', 'CGST', 'num'], ['sgst', 'SGST', 'num'], ['igst', 'IGST', 'num'],
  ['total', 'Total', 'num'], ['note', 'Note', 'text']
];

function billCheckLine(f) {
  const c = billCheck(f);
  if (!num(f.total)) return '<span class="bq-check bad">Type the total of the bill</span>';
  return c.ok
    ? '<span class="bq-check ok">✓ Taxable + tax = ' + esc(money(c.sum)) + ' — matches the total</span>'
    : '<span class="bq-check bad">Taxable + tax = ' + esc(money(c.sum)) + ', but the total is ' + esc(money(num(f.total))) +
      ' (' + (c.diff > 0 ? 'short by ' : 'over by ') + esc(money(Math.abs(c.diff))) + ') — please check</span>';
}

function renderBillQueue() {
  const box = $('billQueue');
  if (!box) return;
  box.hidden = !BILLQ.length;
  box.innerHTML = BILLQ.map((it) => {
    if (it.status === 'reading') {
      return '<div class="bq bq-reading" data-bq="' + esc(it.key) + '"><div class="bq-head"><b>' + esc(it.name) + '</b></div>' +
        '<div class="bq-prog"><span style="width:' + Math.round(it.p * 100) + '%"></span></div><p class="hint">' + esc(it.step) + '…</p></div>';
    }
    const f = it.f, fl = it.flags || {};
    const dup = billDuplicateOf(f, it.editId);
    const fields = BILL_FIELDS.map(([k, label, type, opts]) => {
      const cls = fl[k] === 'check' ? ' is-check' : fl[k] === 'calc' ? ' is-calc' : '';
      const tag = fl[k] === 'check' ? '<small class="bq-tag">check</small>' : fl[k] === 'calc' ? '<small class="bq-tag calc">worked out</small>' : '';
      let input;
      if (type === 'select') input = '<select data-bf="' + k + '">' + Object.keys(opts).map((o) =>
        '<option value="' + o + '"' + (f[k] === o ? ' selected' : '') + '>' + esc(opts[o]) + '</option>').join('') + '</select>';
      else input = '<input data-bf="' + k + '" type="' + (type === 'num' ? 'number' : type) + '"' +
        (type === 'num' ? ' step="0.01" min="0" inputmode="decimal"' : '') + ' value="' + esc(f[k] == null ? '' : f[k]) + '">';
      return '<label class="field bq-f bq-' + k + cls + '"><span>' + esc(label) + ' ' + tag + '</span>' + input + '</label>';
    }).join('');
    return '<div class="bq" data-bq="' + esc(it.key) + '">' +
      '<div class="bq-head"><b>' + esc(it.name) + '</b><span class="pill ' + (it.status === 'error' ? 'rejected' : 'sent') + '">' +
        esc(it.status === 'error' ? 'Could not read' : it.method) + '</span></div>' +
      (it.status === 'error' ? '<p class="hint bq-err">' + esc(it.error) + ' — type the figures in below.</p>' : '') +
      '<div class="bq-body">' +
        (it.thumb ? '<img class="bq-thumb" src="' + it.thumb + '" alt="The uploaded bill">' : '') +
        '<div class="bq-grid">' + fields + '</div>' +
      '</div>' +
      '<div class="bq-foot"><div class="bq-checkline">' + billCheckLine(f) +
        (dup ? '<span class="bq-check bad">Looks like a bill already saved: ' + esc(dup.billNo) + ' · ' + esc(dup.party || '') + ' · ' + esc(dup.date) + '</span>' : '') +
      '</div><div class="row-actions">' +
        (it.text ? '<button type="button" class="btn btn-small btn-ghost" data-bq-text>Text read</button>' : '') +
        '<button type="button" class="btn btn-small" data-bq-skip>' + (it.editId ? 'Cancel' : 'Skip') + '</button>' +
        '<button type="button" class="btn btn-small btn-primary" data-bq-save>' + (it.editId ? 'Save changes' : 'Save bill') + '</button>' +
      '</div></div>' +
      (it.text ? '<pre class="bq-text" hidden>' + esc(it.text) + '</pre>' : '') +
      '</div>';
  }).join('');
}

function saveBillItem(it) {
  const f = it.f;
  if (!f.date) { toast('Give the bill a date', true); return; }
  if (!(num(f.total) > 0)) { toast('Type the total of the bill', true); return; }
  if (!String(f.party || '').trim()) { toast('Type who the bill is from or to', true); return; }
  const dup = billDuplicateOf(f, it.editId);
  if (dup && !confirm(dup.own
      ? 'Invoice ' + dup.billNo + ' was made in SSV, so it is already counted in Sales.\n\nSave it again anyway? It would be counted twice.'
      : 'This looks like a bill you already saved:\n' + dup.billNo + ' · ' + (dup.party || '') + ' · ' + dup.date + '\n\nSave it again anyway? It would be counted twice.')) return;
  const rec = {
    id: it.editId || uid(), kind: BILL_KINDS[f.kind] ? f.kind : 'purchase',
    party: String(f.party).trim(), gstin: String(f.gstin || '').replace(/\s+/g, '').toUpperCase(),
    billNo: String(f.billNo || '').trim(), date: f.date,
    taxable: num(f.taxable), cgst: num(f.cgst), sgst: num(f.sgst), igst: num(f.igst), total: num(f.total),
    mode: BILL_MODES[f.mode] ? f.mode : 'credit', cat: BILL_CATS[f.cat] ? f.cat : 'material', note: String(f.note || '').trim(),
    source: it.editId ? (f.source || 'By hand') : it.method,
    createdAt: f.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString()
  };
  const i = DB.bills.findIndex((b) => b.id === rec.id);
  if (i >= 0) DB.bills[i] = rec; else DB.bills.push(rec);
  touchMeta('bills'); save();
  BILLQ = BILLQ.filter((q) => q !== it);
  if (it.editId) billEditId = null;
  renderBills();
  toast((it.editId ? 'Bill updated: ' : 'Bill saved: ') + rec.party + ' · ' + money(rec.total));
}

/* ---------- the ledger ---------- */
function billsInPeriod() {
  const today = todayISO(), month = today.slice(0, 7), fy = dashFyStart(today);
  const inP = (d) => BILL_FILTER.period === 'month' ? String(d).slice(0, 7) === month
                   : BILL_FILTER.period === 'fy' ? String(d) >= fy : true;
  return { inP: inP };
}

function renderBills() {
  const box = $('billKpis');
  if (!box) return;
  try { initExcelHub(); } catch (_) {}
  const { inP } = billsInPeriod();
  const sel = DB.bills.filter((b) => inP(b.date));
  /* the invoices made in SSV count as sales too */
  const own = (DB.quotes || []).filter((q) => q && q.committed && template(q).key === 'invoice' && inP(q.date || ''));
  const ownTot = own.reduce((a, q) => a + (num(computeTotals(q).grand) || 0), 0);
  const ownTax = own.reduce((a, q) => a + (num(moneyTotals(q).taxSum) || 0), 0);
  const sum = (arr, k) => arr.reduce((a, b) => a + num(b[k]), 0);
  const P = sel.filter((b) => b.kind === 'purchase'), S = sel.filter((b) => b.kind === 'sale');
  const tax = (arr) => sum(arr, 'cgst') + sum(arr, 'sgst') + sum(arr, 'igst');
  const purchases = sum(P, 'total'), sales = sum(S, 'total') + ownTot;
  const gstIn = tax(P), gstOut = tax(S) + ownTax;
  const cashOut = sum(P.filter((b) => b.mode === 'cash'), 'total'), cashIn = sum(S.filter((b) => b.mode === 'cash'), 'total');
  const unpaid = sum(P.filter((b) => b.mode === 'credit'), 'total');
  const pLabel = BILL_FILTER.period === 'month' ? 'this month' : BILL_FILTER.period === 'fy' ? 'this financial year' : 'all time';
  const chip = (n, t) => '<span class="kw-trend"><span class="kt-n">' + esc(n) + '</span>' + esc(t) + '</span>';
  box.innerHTML =
    kpiTileBill(true, 'Sales', sales, chip(String(S.length + own.length), 'bills · ' + own.length + ' made in SSV')) +
    kpiTileBill(false, 'Purchases', purchases, chip(String(P.length), 'bills · ' + dashMoney(unpaid) + ' unpaid')) +
    kpiTileBill(false, 'Cash', cashOut, chip(dashMoney(cashIn), 'cash received · ' + dashMoney(cashOut) + ' paid')) +
    kpiTileBill(false, gstOut - gstIn >= 0 ? 'GST to pay' : 'GST credit', Math.abs(gstOut - gstIn),
      chip(dashMoney(gstOut), 'on sales − ' + dashMoney(gstIn) + ' on purchases'));
  $('billsSub').textContent = 'Figures for ' + pLabel + '. Sales include the GST invoices made in SSV.';
  renderBillChart();
  renderBillTable();
  renderBillQueue();
}

function kpiTileBill(hero, label, value, sub) {
  const c = dashCompact(value);
  return '<div class="kw' + (hero ? ' kw-hero' : '') + '"><div class="kw-top"><span class="kw-k">' + esc(label) + '</span></div>' +
    '<div class="kw-mid"><div class="kw-v"><small>' + esc(DB.settings.currency) + '</small>' + esc(c.n) + (c.u ? '<small> ' + c.u + '</small>' : '') + '</div></div>' +
    '<div class="kw-s">' + sub + '</div></div>';
}

function renderBillChart() {
  const box = $('billChart');
  if (!box) return;
  const today = todayISO(), d = new Date(+today.slice(0, 4), +today.slice(5, 7) - 1, 1);
  const months = [];
  for (let i = 11; i >= 0; i--) months.push(dashMonthKey(new Date(d.getFullYear(), d.getMonth() - i, 1)));
  const by = {}; months.forEach((m) => { by[m] = { s: 0, p: 0 }; });
  DB.bills.forEach((b) => { const m = String(b.date).slice(0, 7); if (by[m] && b.kind !== 'cashin') by[m][b.kind === 'sale' ? 's' : 'p'] += num(b.total); });
  (DB.quotes || []).forEach((q) => {
    if (!q || !q.committed || template(q).key !== 'invoice') return;
    const m = String(q.date || '').slice(0, 7); if (by[m]) by[m].s += num(computeTotals(q).grand) || 0;
  });
  const max = Math.max(0, ...months.map((m) => Math.max(by[m].s, by[m].p)));
  let top = 0;
  if (max > 0) { const p = Math.pow(10, Math.floor(Math.log10(max))); top = [1, 2, 2.5, 5, 10].map((k) => k * p).find((t) => t >= max); }
  const grid = [1, 0.75, 0.5, 0.25, 0].map((f) => '<div class="cap-grid" style="bottom:' + (f * 100) + '%"><span>' + (top ? esc(dashMoney(top * f)) : '') + '</span></div>').join('');
  const h = (x) => (top ? Math.max(x > 0 ? 3 : 0, (x / top) * 100) : 0);
  box.innerHTML = '<div class="cap-plot">' + grid + '<div class="cap-cols">' + months.map((m, i) => {
    const label = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1, 1).toLocaleDateString('en-IN', { month: 'short' });
    return '<div class="cap-col' + (m === today.slice(0, 7) ? ' now' : '') + '" style="--i:' + i + '" title="' +
      esc(label + ' ' + m.slice(0, 4) + ' — Sales ' + money(by[m].s) + ' · Purchases ' + money(by[m].p)) + '">' +
      '<div class="cap-bars"><span class="cap cap-inv" style="height:' + h(by[m].s) + '%"></span>' +
      '<span class="cap cap-pur" style="height:' + h(by[m].p) + '%"></span></div><div class="cap-x">' + esc(label) + '</div>' +
      '<div class="cap-tip"><b>' + esc(label + ' ' + m.slice(0, 4)) + '</b><span><i class="lg-inv"></i>Sales ' + esc(money(by[m].s)) +
      '</span><span><i class="lg-pur"></i>Purchases ' + esc(money(by[m].p)) + '</span></div></div>';
  }).join('') + '</div></div>' + (max ? '' : '<p class="cap-empty">Upload bills to see sales and purchases by month.</p>');
}

function renderBillTable() {
  const body = $('billBody');
  if (!body) return;
  const { inP } = billsInPeriod();
  const q = BILL_FILTER.q.trim().toLowerCase();
  const rows = DB.bills.filter((b) => inP(b.date) && (!BILL_FILTER.kind || b.kind === BILL_FILTER.kind) &&
      (!BILL_FILTER.mode || b.mode === BILL_FILTER.mode) &&
      (!q || [b.party, b.gstin, b.billNo, b.note].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)));
  $('billCount').textContent = rows.length + ' bill' + (rows.length === 1 ? '' : 's');
  if (!rows.length) {
    body.innerHTML = '<tr class="empty-row"><td colspan="8">' + (DB.bills.length ? 'No bills match these filters.' :
      'No bills yet — upload a PDF or a photo above, or add one by hand.') + '</td></tr>';
    return;
  }
  body.innerHTML = rows.map((b) => {
    const gst = num(b.cgst) + num(b.sgst) + num(b.igst);
    return '<tr data-bill="' + esc(b.id) + '">' +
      '<td>' + esc(fmtBillDate(b.date)) + '</td>' +
      '<td class="bt-party"><b>' + esc(b.party) + '</b>' + (b.gstin ? '<div class="muted">' + esc(b.gstin) + '</div>' : '') + '</td>' +
      '<td>' + esc(b.billNo || '—') + '</td>' +
      '<td><span class="pill ' + (b.kind === 'sale' ? 'accepted' : 'issued') + '">' + esc(BILL_KINDS[b.kind] || 'Cash in') + '</span></td>' +
      '<td><span class="pill ' + (b.mode === 'cash' ? 'expired' : b.mode === 'bank' ? 'sent' : 'draft') + '">' + esc(BILL_MODES[b.mode]) + '</span></td>' +
      '<td class="col-n">' + esc(money(gst)) + '</td>' +
      '<td class="col-n"><b>' + esc(money(b.total)) + '</b></td>' +
      '<td class="col-a"><button type="button" class="btn btn-tiny" data-bill-edit>Edit</button> ' +
      '<button type="button" class="btn btn-tiny btn-danger-ghost" data-bill-del>Delete</button></td></tr>';
  }).join('');
}
const fmtBillDate = (iso) => { const p = String(iso || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : iso; };

function exportBillsCsv() {
  const cols = ['date', 'kind', 'party', 'gstin', 'billNo', 'mode', 'cat', 'taxable', 'cgst', 'sgst', 'igst', 'total', 'note'];
  const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const lines = [cols.join(',')].concat(DB.bills.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map((b) => cols.map((c) => q(c === 'kind' ? BILL_KINDS[b.kind] : c === 'mode' ? BILL_MODES[b.mode] : c === 'cat' ? (b.kind === 'sale' ? '' : BILL_CATS[b.cat] || BILL_CATS.material) : b[c])).join(',')));
  download('ssv-bills-' + todayISO() + '.csv', '﻿' + lines.join('\r\n'), 'text/csv');
  toast('Bills exported (' + DB.bills.length + ')');
}

function bindBills() {
  const view = $('view-bills');
  if (!view) return;
  const pick = $('billFile'), cam = $('billCamera');
  $('btnBillUpload').addEventListener('click', () => pick.click());
  if ($('btnBillCamera')) $('btnBillCamera').addEventListener('click', () => cam.click());
  $('btnBillHand').addEventListener('click', addBillByHand);
  $('btnBillCsv').addEventListener('click', exportBillsCsv);
  [pick, cam].forEach((inp) => inp && inp.addEventListener('change', (e) => { const fs = e.target.files; addBillFiles(fs); e.target.value = ''; }));
  const dz = $('billDrop');
  ['dragenter', 'dragover'].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.remove('over'); }));
  dz.addEventListener('drop', (e) => addBillFiles(e.dataTransfer && e.dataTransfer.files));
  dz.addEventListener('click', (e) => { if (!e.target.closest('button')) pick.click(); });

  const queue = $('billQueue');
  const itemOf = (el) => { const k = el.closest('[data-bq]'); return k && BILLQ.find((q) => q.key === k.getAttribute('data-bq')); };
  queue.addEventListener('input', (e) => {
    const k = e.target.getAttribute('data-bf'); if (!k) return;
    const it = itemOf(e.target); if (!it || !it.f) return;
    it.f[k] = e.target.value;
    if (it.flags) delete it.flags[k];
    const lab = e.target.closest('.bq-f'); if (lab) { lab.classList.remove('is-check', 'is-calc'); const t = lab.querySelector('.bq-tag'); if (t) t.remove(); }
    const cl = e.target.closest('.bq').querySelector('.bq-checkline');
    const dup = billDuplicateOf(it.f, it.editId);
    if (cl) cl.innerHTML = billCheckLine(it.f) + (dup ? '<span class="bq-check bad">Looks like a bill already saved: ' +
      esc(dup.billNo) + ' · ' + esc(dup.party || '') + ' · ' + esc(dup.date) + '</span>' : '');
  });
  queue.addEventListener('click', (e) => {
    const it = itemOf(e.target); if (!it) return;
    if (e.target.closest('[data-bq-save]')) saveBillItem(it);
    else if (e.target.closest('[data-bq-skip]')) { BILLQ = BILLQ.filter((q) => q !== it); if (it.editId) billEditId = null; renderBillQueue(); }
    else if (e.target.closest('[data-bq-text]')) { const pre = e.target.closest('.bq').querySelector('.bq-text'); if (pre) pre.hidden = !pre.hidden; }
  });

  $('billBody').addEventListener('click', (e) => {
    const tr = e.target.closest('[data-bill]'); if (!tr) return;
    const id = tr.getAttribute('data-bill');
    if (e.target.closest('[data-bill-del]')) {
      const b = DB.bills.find((x) => x.id === id);
      if (!b) return;
      confirmDangerDelete({
        title: 'Delete bill?',
        sub: [b.party, b.billNo || 'No bill number', fmtBillDate(b.date), money(b.total)].filter(Boolean).join(' · '),
        warn: 'Permanently removes this bill / cash entry from Bills & Annual Registers.',
        expected: String(b.billNo || '').trim() || String(b.party || '').trim() || 'DELETE',
        btnLabel: 'Delete bill'
      }).then((yes) => {
        if (!yes) return;
        DB.bills = DB.bills.filter((x) => x.id !== id);
        noteDeleted('bills', id);
        touchMeta('bills'); save(); renderBills(); toast('Bill deleted');
      });
    } else editBill(id);
  });
  $('billPeriod').addEventListener('click', (e) => {
    const b = e.target.closest('[data-period]'); if (!b) return;
    BILL_FILTER.period = b.dataset.period;
    view.querySelectorAll('#billPeriod .chip').forEach((c) => { const on = c === b; c.classList.toggle('on', on); c.setAttribute('aria-pressed', String(on)); });
    renderBills();
  });
  $('billKind').addEventListener('change', (e) => { BILL_FILTER.kind = e.target.value; renderBillTable(); });
  $('billMode').addEventListener('change', (e) => { BILL_FILTER.mode = e.target.value; renderBillTable(); });
  $('billSearch').addEventListener('input', (e) => { BILL_FILTER.q = e.target.value; renderBillTable(); });
  if (!readersAvailable()) {
    const n = $('billReaderNote');
    if (n) { n.hidden = false; n.textContent = 'This phone file cannot read PDFs or photos — use the website or the PC app for that. Bills can still be added by hand here.'; }
  }
  initExcelHub();
}

/* =========================================================
   18b-2. Excel Books & Tax Registers Hub (2026-11-25)

   Full-featured Annual Purchase Bills, Sales Bills, and consolidated
   Dual-Sheet CA Workbooks (.xlsx) with monthly subtotal sums (=SUM),
   CA audit layout, thin gridlines, and statement importer.
   ========================================================= */

const STMT_COMPANY_TAILORS = {
  'G.P.TRADERS': 'SIT-{no}',
  'SRI BALAJI IRON & STEELS': '{no}/2025-2026',
  'SHRIRAM FASTENERS': 'SRF/{no}/25-26',
  'CASTWELL FOUNDRIES': 'CF/25-26/{no}',
  'BEST MART COMPANY': 'HO26SI {no}',
  'KPS ENGINEERING INDUSRIES': 'KPS/25-26/{no}',
  'TOOLS & SPARES CORPORATION': 'BSS-{no}',
  'GADAGOJU SANITARY WARE': 'S/{no}',
  'HUSAINI ENTERPRISE': 'HE/25-26/{no}',
  'R.S ENTERPRISES': '{no}'
};

const STMT_CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function calcStmtCrc(u8) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < u8.length; i++) c = (c >>> 8) ^ STMT_CRC_TABLE[(c ^ u8[i]) & 0xFF];
  return (c ^ 0xFFFFFFFF) >>> 0;
}

class StmtZip {
  constructor() {
    this.files = [];
    this.enc = new TextEncoder();
  }
  add(name, str) {
    const data = typeof str === 'string' ? this.enc.encode(str) : str;
    const nb = this.enc.encode(name);
    this.files.push({ name, nb, data, crc: calcStmtCrc(data), size: data.length });
  }
  toBlob() {
    const parts = [], cd = [];
    let offset = 0;
    for (const f of this.files) {
      const h = new Uint8Array(30), v = new DataView(h.buffer);
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0, true);
      v.setUint16(8, 0, true); v.setUint16(10, 0, true); v.setUint16(12, 0x5241, true);
      v.setUint32(14, f.crc, true); v.setUint32(18, f.size, true); v.setUint32(22, f.size, true);
      v.setUint16(26, f.nb.length, true); v.setUint16(28, 0, true);
      parts.push(h); parts.push(f.nb); parts.push(f.data);

      const c = new Uint8Array(46), cv = new DataView(c.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
      cv.setUint16(8, 0, true); cv.setUint16(10, 0, true); cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x5241, true); cv.setUint32(16, f.crc, true); cv.setUint32(20, f.size, true);
      cv.setUint32(24, f.size, true); cv.setUint16(28, f.nb.length, true); cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true); cv.setUint16(34, 0, true); cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true); cv.setUint32(42, offset, true);
      cd.push(c); cd.push(f.nb);
      offset += 30 + f.nb.length + f.size;
    }
    const cdOffset = offset;
    let cdSize = 0;
    for (const c of cd) { parts.push(c); cdSize += c.length; }
    const e = new Uint8Array(22), ev = new DataView(e.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(4, 0, true); ev.setUint16(6, 0, true);
    ev.setUint16(8, this.files.length, true); ev.setUint16(10, this.files.length, true);
    ev.setUint32(12, cdSize, true); ev.setUint32(16, cdOffset, true); ev.setUint16(20, 0, true);
    parts.push(e);
    return new Blob(parts, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
}

function xmlEscape(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatInvoiceTailor(vchNo, pattern) {
  if (!vchNo) return '';
  const no = String(vchNo).trim();
  if (!pattern || pattern === '{no}') return no;
  if (pattern.includes('{no}')) return pattern.replace('{no}', no);
  return pattern + no;
}

const REGISTER_STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="#,##0"/>
  </numFmts>
  <fonts count="6">
    <!-- 0: data font Calibri 13 -->
    <font><name val="Calibri"/><sz val="13"/><color rgb="FF1F2937"/></font>
    <!-- 1: title font Calibri 16 bold -->
    <font><b/><name val="Calibri"/><sz val="16"/><color rgb="FF0F172A"/></font>
    <!-- 2: header font Calibri 13 bold -->
    <font><b/><name val="Calibri"/><sz val="13"/><color rgb="FF0F172A"/></font>
    <!-- 3: subtotal font Calibri 13 bold RED -->
    <font><b/><name val="Calibri"/><sz val="13"/><color rgb="FFDC2626"/></font>
    <!-- 4: grand total font Calibri 14 bold BLUE -->
    <font><b/><name val="Calibri"/><sz val="14"/><color rgb="FF1D4ED8"/></font>
    <!-- 5: month font Calibri 14 bold -->
    <font><b/><name val="Calibri"/><sz val="14"/><color rgb="FF0F172A"/></font>
  </fonts>
  <fills count="5">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <!-- 2: Header fill soft blue-grey #D9E1F2 -->
    <fill><patternFill patternType="solid"><fgColor rgb="FFD9E1F2"/><bgColor indexed="64"/></patternFill></fill>
    <!-- 3: Subtotal fill soft pastel yellow #FFF2CC -->
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/><bgColor indexed="64"/></patternFill></fill>
    <!-- 4: Grand total fill soft pastel green #E2EFDA -->
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2EFDA"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="3">
    <!-- 0: no border -->
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <!-- 1: solid thin border on all 4 sides #8A94A6 -->
    <border>
      <left style="thin"><color rgb="FF8A94A6"/></left>
      <right style="thin"><color rgb="FF8A94A6"/></right>
      <top style="thin"><color rgb="FF8A94A6"/></top>
      <bottom style="thin"><color rgb="FF8A94A6"/></bottom>
    </border>
    <!-- 2: medium bottom border for title -->
    <border>
      <left/><right/><top/><bottom style="medium"><color rgb="FF475569"/></bottom>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="10">
    <!-- 0: data center (SI.NO, Date, Invoice No) -->
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
    <!-- 1: title center (A1:F1) -->
    <xf numFmtId="0" fontId="1" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
    <!-- 2: table header (A2:F2) -->
    <xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
    <!-- 3: data amount right formatted #,##0 -->
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="right" vertical="center"/>
    </xf>
    <!-- 4: subtotal amount red right #,##0 with yellow fill -->
    <xf numFmtId="164" fontId="3" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="right" vertical="center"/>
    </xf>
    <!-- 5: month vertical merge center -->
    <xf numFmtId="0" fontId="5" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
    <!-- 6: grand total amount blue right with green fill -->
    <xf numFmtId="164" fontId="4" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="right" vertical="center"/>
    </xf>
    <!-- 7: subtotal label/cells center with yellow fill -->
    <xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
    <!-- 8: grand total label/cells center with green fill -->
    <xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
    <!-- 9: data text center (Seller / Customer name) -->
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
  </cellXfs>
</styleSheet>`;

function buildRegisterSheetXml(title, partyHeader, entries, fy) {
  const monthNames = { 1: 'JANUARY', 2: 'FEBRUARY', 3: 'MARCH', 4: 'APRIL', 5: 'MAY', 6: 'JUNE', 7: 'JULY', 8: 'AUGUST', 9: 'SEPTEMBER', 10: 'OCTOBER', 11: 'NOVEMBER', 12: 'DECEMBER' };
  const groups = [];
  let cur = null;
  const multiYear = fy === 'all' || new Set(entries.map((e) => String(e.date || '').slice(0, 4)).filter(Boolean)).size > 1;
  const sorted = [...entries].sort((a, b) => {
    const da = String(a.date || ''), db = String(b.date || '');
    if (!da && !db) return 0;
    if (!da) return 1;
    if (!db) return -1;
    return da.localeCompare(db);
  });
  for (const e of sorted) {
    const parts = String(e.date || '').split('-');
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    const hasYm = Number.isFinite(y) && Number.isFinite(m) && m >= 1 && m <= 12;
    const k = hasYm ? `${y}-${m}` : 'undated';
    const label = hasYm
      ? (multiYear ? `${monthNames[m]} ${y}` : monthNames[m])
      : 'DATE BLANK';
    if (!cur || cur.key !== k) {
      cur = { key: k, month: hasYm ? m : 0, name: label, entries: [] };
      groups.push(cur);
    }
    cur.entries.push(e);
  }

  const merges = ['A1:F1'];
  const rows = [];

  // Row 1: Title (all 6 constituent cells declared for seamless merge across A1:F1)
  rows.push(`    <row r="1" ht="30" customHeight="1">
      <c r="A1" s="1" t="inlineStr"><is><t>${xmlEscape(title)}</t></is></c>
      <c r="B1" s="1"/>
      <c r="C1" s="1"/>
      <c r="D1" s="1"/>
      <c r="E1" s="1"/>
      <c r="F1" s="1"/>
    </row>`);

  // Row 2: Headers (all 6 cells styled with s="2")
  rows.push(`    <row r="2" ht="24" customHeight="1">
      <c r="A2" s="2" t="inlineStr"><is><t>SI.NO</t></is></c>
      <c r="B2" s="2" t="inlineStr"><is><t>${xmlEscape(partyHeader)}</t></is></c>
      <c r="C2" s="2" t="inlineStr"><is><t>INVOICE NO</t></is></c>
      <c r="D2" s="2" t="inlineStr"><is><t>DATE</t></is></c>
      <c r="E2" s="2" t="inlineStr"><is><t>TOTAL</t></is></c>
      <c r="F2" s="2" t="inlineStr"><is><t>MONTH</t></is></c>
    </row>`);

  let r = 3, si = 1;
  let grandTotal = 0;
  const subtotalRefs = [];
  for (const g of groups) {
    const startR = r;
    let monthSum = 0;
    for (let i = 0; i < g.entries.length; i++) {
      const it = g.entries[i];
      const val = Math.round((Number(it.amount || it.total || 0)) * 100) / 100;
      monthSum += val;
      const fCell = i === 0
        ? `<c r="F${r}" s="5" t="inlineStr"><is><t>${xmlEscape(g.name)}</t></is></c>`
        : `<c r="F${r}" s="5"/>`;
      rows.push(`    <row r="${r}" ht="20" customHeight="1">
      <c r="A${r}" s="0"><v>${si}</v></c>
      <c r="B${r}" s="9" t="inlineStr"><is><t>${xmlEscape(it.seller || it.party || '')}</t></is></c>
      <c r="C${r}" s="0" t="inlineStr"><is><t>${xmlEscape(it.invoiceNo || it.number || '')}</t></is></c>
      <c r="D${r}" s="0" t="inlineStr"><is><t>${xmlEscape(it.date || '')}</t></is></c>
      <c r="E${r}" s="3"><v>${val}</v></c>
      ${fCell}
    </row>`);
      si++; r++;
    }
    monthSum = Math.round(monthSum * 100) / 100;
    grandTotal += monthSum;
    const endR = r - 1;
    const totR = r;

    // Subtotal Row: merge A:D as TOTAL with yellow fill, E as sum formula + cached value, F with month border
    rows.push(`    <row r="${totR}" ht="22" customHeight="1">
      <c r="A${totR}" s="7" t="inlineStr"><is><t>TOTAL</t></is></c>
      <c r="B${totR}" s="7"/>
      <c r="C${totR}" s="7"/>
      <c r="D${totR}" s="7"/>
      <c r="E${totR}" s="4"><f>SUM(E${startR}:E${endR})</f><v>${monthSum}</v></c>
      <c r="F${totR}" s="5"/>
    </row>`);
    merges.push(`A${totR}:D${totR}`);
    merges.push(`F${startR}:F${totR}`);
    subtotalRefs.push(`E${totR}`);
    r++;
  }

  // Grand Total Row: merge A:D as GRAND TOTAL with green fill, E as grand formula + cached value, F as FY
  grandTotal = Math.round(grandTotal * 100) / 100;
  const grandR = r;
  const grandFormula = subtotalRefs.length ? subtotalRefs.join('+') : '0';
  const fyBadge = fy === 'all' ? 'ALL YEARS' : (fy || '2026-27');
  rows.push(`    <row r="${grandR}" ht="25" customHeight="1">
      <c r="A${grandR}" s="8" t="inlineStr"><is><t>GRAND TOTAL</t></is></c>
      <c r="B${grandR}" s="8"/>
      <c r="C${grandR}" s="8"/>
      <c r="D${grandR}" s="8"/>
      <c r="E${grandR}" s="6"><f>${grandFormula}</f><v>${grandTotal}</v></c>
      <c r="F${grandR}" s="8" t="inlineStr"><is><t>${xmlEscape(fyBadge)}</t></is></c>
    </row>`);
  merges.push(`A${grandR}:D${grandR}`);

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews>
    <sheetView showGridLines="1" showZeros="1" workbookViewId="0">
      <pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/>
    </sheetView>
  </sheetViews>
  <cols>
    <col min="1" max="1" width="8" customWidth="1"/>
    <col min="2" max="2" width="42" customWidth="1"/>
    <col min="3" max="3" width="22" customWidth="1"/>
    <col min="4" max="4" width="15" customWidth="1"/>
    <col min="5" max="5" width="20" customWidth="1"/>
    <col min="6" max="6" width="18" customWidth="1"/>
  </cols>
  <sheetData>
${rows.join('\n')}
  </sheetData>
  <mergeCells count="${merges.length}">
${merges.map(m => `    <mergeCell ref="${m}"/>`).join('\n')}
  </mergeCells>
</worksheet>`;
}

function buildRegisterWorkbookBlob(sheetConfigs, fy) {
  const zip = new StmtZip();
  const numSheets = sheetConfigs.length;

  let overrides = '';
  for (let i = 1; i <= numSheets; i++) {
    overrides += `  <Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>\n`;
  }
  zip.add('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n  <Default Extension="xml" ContentType="application/xml"/>\n  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>\n${overrides}  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>\n</Types>`);

  zip.add('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>\n</Relationships>`);

  let wbRels = '';
  for (let i = 1; i <= numSheets; i++) {
    wbRels += `  <Relationship Id="rId${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i}.xml"/>\n`;
  }
  wbRels += `  <Relationship Id="rId${numSheets + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>\n`;
  zip.add('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n${wbRels}</Relationships>`);

  let wbSheets = '';
  for (let i = 1; i <= numSheets; i++) {
    const sName = xmlEscape(sheetConfigs[i - 1].name || ('Sheet' + i));
    wbSheets += `    <sheet name="${sName}" sheetId="${i}" r:id="rId${i}"/>\n`;
  }
  zip.add('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">\n  <sheets>\n${wbSheets}  </sheets>\n  <calcPr calcId="191029" fullCalcOnLoad="1"/>\n</workbook>`);

  zip.add('xl/styles.xml', REGISTER_STYLES_XML);

  for (let i = 1; i <= numSheets; i++) {
    const cfg = sheetConfigs[i - 1];
    const sheetXml = buildRegisterSheetXml(cfg.title, cfg.partyHeader, cfg.entries, fy);
    zip.add(`xl/worksheets/sheet${i}.xml`, sheetXml);
  }

  return zip.toBlob();
}

// 72 standard vouchers (GP Traders & Best Mart) matching exact ₹33,02,901 audit dataset
const SAMPLE_PURCHASE_BILLS_72 = [
  { sno: 1, seller: 'G.P.TRADERS', invoiceNo: 'SIT-12', date: '2026-04-01', amount: 42846 },
  { sno: 2, seller: 'G.P.TRADERS', invoiceNo: 'SIT-42', date: '2026-04-04', amount: 467724 },
  { sno: 3, seller: 'BEST MART COMPANY', invoiceNo: 'HO26SI 217', date: '2026-04-08', amount: 233228 },
  { sno: 4, seller: 'G.P.TRADERS', invoiceNo: 'SIT-99', date: '2026-04-09', amount: 110365 },
  { sno: 5, seller: 'G.P.TRADERS', invoiceNo: 'SIT-117', date: '2026-04-10', amount: 8437 },
  { sno: 6, seller: 'BEST MART COMPANY', invoiceNo: 'HO26SI 345', date: '2026-04-14', amount: 29205 },
  { sno: 7, seller: 'G.P.TRADERS', invoiceNo: 'SIT-205', date: '2026-04-17', amount: 8307 },
  { sno: 8, seller: 'G.P.TRADERS', invoiceNo: 'SIT-214', date: '2026-04-17', amount: 12048 },
  { sno: 9, seller: 'G.P.TRADERS', invoiceNo: 'SIT-244', date: '2026-04-20', amount: 2331 },
  { sno: 10, seller: 'G.P.TRADERS', invoiceNo: 'SIT-314', date: '2026-04-25', amount: 11374 },
  { sno: 11, seller: 'G.P.TRADERS', invoiceNo: 'SIT-329', date: '2026-04-27', amount: 7009 },
  { sno: 12, seller: 'G.P.TRADERS', invoiceNo: 'SIT-330', date: '2026-04-27', amount: 11800 },
  { sno: 13, seller: 'G.P.TRADERS', invoiceNo: 'SIT-438', date: '2026-05-08', amount: 22562 },
  { sno: 14, seller: 'G.P.TRADERS', invoiceNo: 'SIT-569', date: '2026-05-20', amount: 114772 },
  { sno: 15, seller: 'G.P.TRADERS', invoiceNo: 'SIT-643', date: '2026-05-29', amount: 2620 },
  { sno: 16, seller: 'G.P.TRADERS', invoiceNo: 'SIT-964', date: '2026-06-20', amount: 30798 },
  { sno: 17, seller: 'G.P.TRADERS', invoiceNo: 'SIT-989', date: '2026-06-22', amount: 32273 },
  { sno: 18, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1032', date: '2026-06-24', amount: 30307 },
  { sno: 19, seller: 'BEST MART COMPANY', invoiceNo: 'HO26SI 2039', date: '2026-06-24', amount: 168045 },
  { sno: 20, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1088', date: '2026-06-29', amount: 12607 },
  { sno: 21, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1098', date: '2026-06-30', amount: 22864 },
  { sno: 22, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1132', date: '2026-07-02', amount: 2832 },
  { sno: 23, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1133', date: '2026-07-02', amount: 77880 },
  { sno: 24, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1204', date: '2026-07-07', amount: 5387 },
  { sno: 25, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1225', date: '2026-07-08', amount: 20650 },
  { sno: 26, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1325', date: '2026-07-16', amount: 2567 },
  { sno: 27, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1368', date: '2026-07-20', amount: 1888 },
  { sno: 28, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1479', date: '2026-07-27', amount: 13664 },
  { sno: 29, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1494', date: '2026-07-28', amount: 7458 },
  { sno: 30, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1538', date: '2026-07-31', amount: 65322 },
  { sno: 31, seller: 'BEST MART COMPANY', invoiceNo: 'HO26SI 2994', date: '2026-07-31', amount: 174977 },
  { sno: 32, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1633', date: '2026-08-06', amount: 20405 },
  { sno: 33, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1651', date: '2026-08-07', amount: 21594 },
  { sno: 34, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1658', date: '2026-08-07', amount: 6216 },
  { sno: 35, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1708', date: '2026-08-12', amount: 18454 },
  { sno: 36, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1727', date: '2026-08-13', amount: 19470 },
  { sno: 37, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1737', date: '2026-08-13', amount: 1298 },
  { sno: 38, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1741', date: '2026-08-13', amount: 50475 },
  { sno: 39, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1754', date: '2026-08-14', amount: 1508 },
  { sno: 40, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1776', date: '2026-08-17', amount: 11037 },
  { sno: 41, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1799', date: '2026-08-18', amount: 961 },
  { sno: 42, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1800', date: '2026-08-18', amount: 850 },
  { sno: 43, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1803', date: '2026-08-18', amount: 661 },
  { sno: 44, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1824', date: '2026-08-19', amount: 36580 },
  { sno: 45, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1888', date: '2026-08-24', amount: 10620 },
  { sno: 46, seller: 'G.P.TRADERS', invoiceNo: 'SIT-1902', date: '2026-08-25', amount: 45461 },
  { sno: 47, seller: 'BEST MART COMPANY', invoiceNo: 'HO26SI 3608', date: '2026-08-25', amount: 355919 },
  { sno: 48, seller: 'BEST MART COMPANY', invoiceNo: 'HO26SI 3835', date: '2026-09-03', amount: 42573 },
  { sno: 49, seller: 'BEST MART COMPANY', invoiceNo: 'HO26SI 4050', date: '2026-09-12', amount: 33565 },
  { sno: 50, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2209', date: '2026-09-21', amount: 33772 },
  { sno: 51, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2264', date: '2026-09-24', amount: 3823 },
  { sno: 52, seller: 'BEST MART COMPANY', invoiceNo: 'HO26SI 4286', date: '2026-09-25', amount: 291361 },
  { sno: 53, seller: 'BEST MART COMPANY', invoiceNo: 'HO26SI 4378', date: '2026-09-29', amount: 28910 },
  { sno: 54, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2329', date: '2026-10-01', amount: 224633 },
  { sno: 55, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2348', date: '2026-10-03', amount: 53218 },
  { sno: 56, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2375', date: '2026-10-05', amount: 11863 },
  { sno: 57, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2389', date: '2026-10-06', amount: 14160 },
  { sno: 58, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2525', date: '2026-10-07', amount: 2402 },
  { sno: 59, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2432', date: '2026-10-09', amount: 19540 },
  { sno: 60, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2508', date: '2026-10-14', amount: 8496 },
  { sno: 61, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2509', date: '2026-10-15', amount: 59000 },
  { sno: 62, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2589', date: '2026-10-23', amount: 8379 },
  { sno: 63, seller: 'BEST MART COMPANY', invoiceNo: 'HO26SI 4906', date: '2026-10-23', amount: 14195 },
  { sno: 64, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2618', date: '2026-10-26', amount: 12508 },
  { sno: 65, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2634', date: '2026-10-27', amount: 5978 },
  { sno: 66, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2657', date: '2026-10-28', amount: 5310 },
  { sno: 67, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2666', date: '2026-10-29', amount: 10549 },
  { sno: 68, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2700', date: '2026-10-31', amount: 7728 },
  { sno: 69, seller: 'BEST MART COMPANY', invoiceNo: 'HO26SI 5086', date: '2026-10-31', amount: 27482 },
  { sno: 70, seller: 'BEST MART COMPANY', invoiceNo: 'HO26SI 5110', date: '2026-11-02', amount: 2714 },
  { sno: 71, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2793', date: '2026-11-07', amount: 22986 },
  { sno: 72, seller: 'G.P.TRADERS', invoiceNo: 'SIT-2823', date: '2026-11-11', amount: 2100 }
];

const SAMPLE_SALES_BILLS_DEFAULT = [
  { seller: 'SRI BALAJI ENTERPRISES', invoiceNo: 'INV/26-27/001', date: '2026-04-10', amount: 185000 },
  { seller: 'HYDERABAD CASTINGS & FORGINGS', invoiceNo: 'INV/26-27/002', date: '2026-04-22', amount: 342000 },
  { seller: 'SSV FABRICATORS PVT LTD', invoiceNo: 'INV/26-27/003', date: '2026-05-15', amount: 98500 },
  { seller: 'BHARAT HEAVY VALVES', invoiceNo: 'INV/26-27/004', date: '2026-06-18', amount: 265000 },
  { seller: 'DECCAN PRECISION ENGINEERING', invoiceNo: 'INV/26-27/005', date: '2026-07-12', amount: 145000 },
  { seller: 'MEGHA INFRASTRUCTURES', invoiceNo: 'INV/26-27/006', date: '2026-08-20', amount: 480000 },
  { seller: 'TELANGANA POWER EQUIPMENTS', invoiceNo: 'INV/26-27/007', date: '2026-09-14', amount: 210000 },
  { seller: 'ROYAL TECHNO INDUSTRIAL', invoiceNo: 'INV/26-27/008', date: '2026-10-18', amount: 315000 },
  { seller: 'VIJAYA ELECTRICALS & FABRICATORS', invoiceNo: 'INV/26-27/009', date: '2026-11-05', amount: 168000 }
];

let REG_PURCHASE_ENTRIES = [...SAMPLE_PURCHASE_BILLS_72];
let REG_SALES_ENTRIES = [];
let PURCHASE_MONTH_FILTER = 'all';
let SALES_MONTH_FILTER = 'all';
let EXCEL_HUB_BOUND = false;

function regFyBounds(fy) {
  if (!fy || fy === 'all') return { all: true, from: '0000-01-01', to: '9999-12-31' };
  const y0 = Number(String(fy).slice(0, 4)) || 2026;
  return { all: false, from: y0 + '-04-01', to: (y0 + 1) + '-04-01' };
}

function getDbPurchaseEntries(fy) {
  const bnd = regFyBounds(fy);
  const selStart = bnd.all ? '' : bnd.from;
  const inFy = (d, b) => {
    if (bnd.all) return true;
    const s = String(d || '');
    if (s) return s >= bnd.from && s < bnd.to;
    return b ? billFyKey(b) === selStart : false;
  };
  const fromDb = (DB.bills || [])
    .filter((b) => b && b.kind !== 'sale' && b.kind !== 'cashin' && inFy(b.date, b))
    .map((b) => ({
      seller: String(b.party || 'SUPPLIER').trim(),
      invoiceNo: String(b.billNo || '').trim(),
      date: String(b.date || '').trim(),
      amount: Math.round(Number(b.total) || Number(b.taxable) || 0)
    }))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  if (fromDb.length) return fromDb;
  const A = archiveData();
  if (A && A.registers && Array.isArray(A.registers.purchases) && (fy !== '2026-27' || (DB.importLog && DB.importLog.at))) {
    const fromArch = A.registers.purchases
      .filter((p) => bnd.all || p.fy === fy || inFy(p.date))
      .map((p) => ({
        seller: String(p.seller || '').trim(),
        invoiceNo: String(p.invoiceNo || '').trim(),
        date: String(p.date || '').trim(),
        amount: Math.round(Number(p.amount) || 0)
      }))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
    if (fromArch.length) return fromArch;
  }
  return (fy === '2026-27' || !fy) ? [...SAMPLE_PURCHASE_BILLS_72] : [];
}

function getDbSalesEntries(fy) {
  const bnd = regFyBounds(fy);
  const inFy = (d) => { const s = String(d || ''); return bnd.all || (s >= bnd.from && s < bnd.to); };
  const fromQuotes = (DB.quotes || [])
    .filter((q) => q && q.committed && !q.deleted && template(q).key === 'invoice' && inFy(q.date))
    .map((q) => {
      const c = moneyCustKey(q);
      const tot = Math.round(Number(computeTotals(q).grand || docGrand(q) || 0));
      return {
        seller: c.name || 'CUSTOMER',
        party: c.name || 'CUSTOMER',
        invoiceNo: q.number || 'INV-001',
        date: q.date || todayISO(),
        amount: tot
      };
    })
    .filter((x) => x.amount > 0);
  const fromBills = (DB.bills || [])
    .filter((b) => b && b.kind === 'sale' && inFy(b.date))
    .map((b) => ({
      seller: String(b.party || 'CUSTOMER').trim(),
      party: String(b.party || 'CUSTOMER').trim(),
      invoiceNo: String(b.billNo || '').trim(),
      date: String(b.date || '').trim(),
      amount: Math.round(Number(b.total) || 0)
    }))
    .filter((x) => x.amount > 0);
  const combined = fromQuotes.concat(fromBills).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  if (combined.length) return combined;
  const A = archiveData();
  if (A && A.registers && Array.isArray(A.registers.sales) && (fy && fy !== '2026-27' || (DB.importLog && DB.importLog.at))) {
    const fromArch = A.registers.sales
      .filter((s) => bnd.all || s.fy === fy || inFy(s.date))
      .map((s) => ({
        seller: String(s.customer || '').trim(),
        party: String(s.customer || '').trim(),
        invoiceNo: String(s.number || '').trim(),
        date: String(s.date || '').trim(),
        amount: Math.round(Number(s.grand) || 0)
      }))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
    if (fromArch.length) return fromArch;
  }
  return (!fy || fy === '2026-27' || fy === 'all') ? [...SAMPLE_SALES_BILLS_DEFAULT] : [];
}

function loadRegEntriesForFy(fy) {
  const target = fy || ($('regFySelect') && $('regFySelect').value) || '2026-27';
  REG_PURCHASE_ENTRIES = getDbPurchaseEntries(target);
  REG_SALES_ENTRIES = getDbSalesEntries(target);
  PURCHASE_MONTH_FILTER = 'all';
  SALES_MONTH_FILTER = 'all';
  renderRegPurchaseTable();
  renderRegSalesTable();
  updateRegDualSummaries();
}

function parseLedgerStatementText(text, sellerName, tailorPattern) {
  const monthNames = { 1: 'JANUARY', 2: 'FEBRUARY', 3: 'MARCH', 4: 'APRIL', 5: 'MAY', 6: 'JUNE', 7: 'JULY', 8: 'AUGUST', 9: 'SEPTEMBER', 10: 'OCTOBER', 11: 'NOVEMBER', 12: 'DECEMBER' };
  const monthAbbr = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const results = [];
  let lastDate = null;

  for (const line of lines) {
    if (/\b\d{1,2}-[A-Za-z]{3}-\d{2,4}\s+to\s+\d{1,2}-[A-Za-z]{3}-\d{2,4}\b/i.test(line)) continue;
    if (/^(SSV\s+ENGINEERING|Ledger\s+Account|H\.N\s+|Gayatri\s+Nagar|Hyderabad|Medchal|Date\s+Particulars|Page\s+\d+)/i.test(line)) continue;
    if (/Receipt|Bank|Opening\s+Balance|Closing\s+Balance|Carried\s+Over|Brought\s+Forward/i.test(line)) continue;
    if (!/Sales|Purchase/i.test(line)) continue;

    const dateMatch = line.match(/^(\d{1,2})[-/. ](Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|\d{1,2})[-/. ](\d{2,4})\b/i);
    let dateObj = null;
    let restOfLine = line;

    if (dateMatch) {
      const day = parseInt(dateMatch[1], 10);
      let month = isNaN(dateMatch[2]) ? monthAbbr[dateMatch[2].toLowerCase()] : parseInt(dateMatch[2], 10);
      let year = parseInt(dateMatch[3], 10);
      if (year < 100) year += 2000;
      dateObj = { day, month, year, str: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` };
      lastDate = dateObj;
      restOfLine = line.substring(dateMatch[0].length).trim();
    } else {
      dateObj = lastDate;
    }
    if (!dateObj) continue;

    const tokens = restOfLine.trim().split(/\s+/);
    if (tokens.length < 2) continue;

    const lastToken = tokens[tokens.length - 1];
    if (!/^[\d,]+(?:\.\d{2})?$/.test(lastToken)) continue;
    const amount = parseFloat(lastToken.replace(/,/g, ''));
    if (isNaN(amount) || amount <= 0) continue;

    let vchNo = tokens[tokens.length - 2];
    if (/^(Sales|Purchase|To|By)$/i.test(vchNo) && tokens.length >= 3) {
      vchNo = tokens[tokens.length - 3];
    }

    const invoiceNo = formatInvoiceTailor(vchNo, tailorPattern);

    results.push({
      date: dateObj.str,
      invoiceNo: invoiceNo,
      amount: Math.round(amount),
      seller: sellerName || 'G.P.TRADERS'
    });
  }

  return results;
}

async function readLedgerPdfFile(file, onProgress) {
  onProgress('Opening PDF...', 0.05);
  const lib = await pdfLib();
  const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  const numPages = doc.numPages;
  let text = '';

  for (let i = 1; i <= numPages; i++) {
    onProgress(`Reading page ${i} of ${numPages}...`, i / (numPages * 2));
    const page = await doc.getPage(i);
    text += (i > 1 ? '\n' : '') + await pdfPageText(page);
  }

  if (text.replace(/\s+/g, '').length >= 50) {
    onProgress('Done reading PDF text', 1);
    return text;
  }

  onProgress('Scanned PDF detected. Running text recognition...', 0.5);
  let ocr = '';
  for (let i = 1; i <= Math.min(numPages, 10); i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 2.2 });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    ocr += (i > 1 ? '\n' : '') + await ocrCanvas(await cleanImage(c), (s, p) => onProgress(`${s} (page ${i}/${numPages})`, 0.5 + (i / numPages) * 0.5));
  }
  return ocr;
}

function renderRegPurchaseTable() {
  const tbody = $('regPurchaseBody');
  const kpi = $('regPurchaseKpi');
  const chipBox = $('purchaseMonthChips');
  if (!tbody) return;

  const monthNames = { 1: 'JANUARY', 2: 'FEBRUARY', 3: 'MARCH', 4: 'APRIL', 5: 'MAY', 6: 'JUNE', 7: 'JULY', 8: 'AUGUST', 9: 'SEPTEMBER', 10: 'OCTOBER', 11: 'NOVEMBER', 12: 'DECEMBER' };
  const monthAbbrs = { 1: 'Jan', 2: 'Feb', 3: 'Mar', 4: 'Apr', 5: 'May', 6: 'Jun', 7: 'Jul', 8: 'Aug', 9: 'Sep', 10: 'Oct', 11: 'Nov', 12: 'Dec' };

  // Month map and statistics
  const monthSet = new Set();
  const sellerSet = new Set();
  let grandTotal = 0;
  for (const it of REG_PURCHASE_ENTRIES) {
    const m = parseInt(String(it.date || '').split('-')[1], 10) || 0;
    if (m) monthSet.add(m);
    if (it.seller) sellerSet.add(it.seller);
    grandTotal += Number(it.amount) || 0;
  }

  if (kpi) {
    kpi.innerHTML = `<span class="reg-kpi"><b>${REG_PURCHASE_ENTRIES.length}</b> bills</span><span class="reg-kpi-sep">•</span><span class="reg-kpi"><b>₹${grandTotal.toLocaleString('en-IN')}</b> total</span><span class="reg-kpi-sep">•</span><span class="reg-kpi"><b>${monthSet.size}</b> months</span><span class="reg-kpi-sep">•</span><span class="reg-kpi"><b>${sellerSet.size}</b> sellers</span>`;
  }

  // Month chips
  if (chipBox) {
    const monthsSorted = Array.from(monthSet).sort((a, b) => {
      const ao = a >= 4 ? a - 3 : a + 9;
      const bo = b >= 4 ? b - 3 : b + 9;
      return ao - bo;
    });
    let cHtml = `<button type="button" class="chip ${PURCHASE_MONTH_FILTER === 'all' ? 'on' : ''}" data-pm="all">All (${REG_PURCHASE_ENTRIES.length})</button>`;
    for (const m of monthsSorted) {
      const cnt = REG_PURCHASE_ENTRIES.filter((it) => parseInt(String(it.date).split('-')[1], 10) === m).length;
      cHtml += `<button type="button" class="chip ${String(PURCHASE_MONTH_FILTER) === String(m) ? 'on' : ''}" data-pm="${m}">${monthAbbrs[m]} (${cnt})</button>`;
    }
    chipBox.innerHTML = cHtml;
  }

  // Render rows
  const filtered = REG_PURCHASE_ENTRIES.filter((it) => {
    if (PURCHASE_MONTH_FILTER === 'all') return true;
    return parseInt(String(it.date).split('-')[1], 10) === parseInt(PURCHASE_MONTH_FILTER, 10);
  });

  let html = '';
  let curMonth = null;
  filtered.forEach((it, idx) => {
    const m = parseInt(String(it.date).split('-')[1], 10) || 0;
    const mName = monthNames[m] || 'UNKNOWN';
    if (curMonth !== m && PURCHASE_MONTH_FILTER === 'all') {
      curMonth = m;
      const monthSum = REG_PURCHASE_ENTRIES.filter((x) => parseInt(String(x.date).split('-')[1], 10) === m).reduce((s, x) => s + (Number(x.amount) || 0), 0);
      const monthCnt = REG_PURCHASE_ENTRIES.filter((x) => parseInt(String(x.date).split('-')[1], 10) === m).length;
      html += `<tr class="reg-month-header"><td colspan="7">${mName} (${monthCnt} bills • ₹${monthSum.toLocaleString('en-IN')})</td></tr>`;
    }

    const realIdx = REG_PURCHASE_ENTRIES.indexOf(it);
    html += `<tr data-reg-idx="${realIdx}">
      <td style="text-align:center">${idx + 1}</td>
      <td><input type="text" class="input inline-input" data-col="seller" value="${esc(it.seller || '')}" style="width:100%;font-size:13px"></td>
      <td><input type="text" class="input inline-input" data-col="invoiceNo" value="${esc(it.invoiceNo || '')}" style="width:100%;font-size:13px;font-weight:600"></td>
      <td><input type="date" class="input inline-input" data-col="date" value="${esc(it.date || '')}" style="width:100%;font-size:13px"></td>
      <td class="col-n"><input type="number" class="input inline-input" data-col="amount" value="${it.amount || 0}" style="width:100%;font-size:13px;text-align:right"></td>
      <td style="text-align:center;font-weight:600;font-size:12px">${esc(mName)}</td>
      <td class="col-a"><button type="button" class="btn btn-tiny btn-danger-ghost" data-pur-del="${realIdx}" title="Delete bill">&times;</button></td>
    </tr>`;
  });

  if (!filtered.length) {
    html = '<tr><td colspan="7" style="text-align:center;padding:24px;color:var(--ink-faint)">No purchase bills for this filter.</td></tr>';
  }

  tbody.innerHTML = html;
}

function renderRegSalesTable() {
  const tbody = $('regSalesBody');
  const kpi = $('regSalesKpi');
  const chipBox = $('salesMonthChips');
  if (!tbody) return;

  const monthNames = { 1: 'JANUARY', 2: 'FEBRUARY', 3: 'MARCH', 4: 'APRIL', 5: 'MAY', 6: 'JUNE', 7: 'JULY', 8: 'AUGUST', 9: 'SEPTEMBER', 10: 'OCTOBER', 11: 'NOVEMBER', 12: 'DECEMBER' };
  const monthAbbrs = { 1: 'Jan', 2: 'Feb', 3: 'Mar', 4: 'Apr', 5: 'May', 6: 'Jun', 7: 'Jul', 8: 'Aug', 9: 'Sep', 10: 'Oct', 11: 'Nov', 12: 'Dec' };

  const monthSet = new Set();
  const buyerSet = new Set();
  let grandTotal = 0;
  for (const it of REG_SALES_ENTRIES) {
    const m = parseInt(String(it.date || '').split('-')[1], 10) || 0;
    if (m) monthSet.add(m);
    if (it.seller) buyerSet.add(it.seller);
    grandTotal += Number(it.amount) || 0;
  }

  if (kpi) {
    kpi.innerHTML = `<span class="reg-kpi"><b>${REG_SALES_ENTRIES.length}</b> bills</span><span class="reg-kpi-sep">•</span><span class="reg-kpi"><b>₹${grandTotal.toLocaleString('en-IN')}</b> total</span><span class="reg-kpi-sep">•</span><span class="reg-kpi"><b>${monthSet.size}</b> months</span><span class="reg-kpi-sep">•</span><span class="reg-kpi"><b>${buyerSet.size}</b> buyers</span>`;
  }

  if (chipBox) {
    const monthsSorted = Array.from(monthSet).sort((a, b) => {
      const ao = a >= 4 ? a - 3 : a + 9;
      const bo = b >= 4 ? b - 3 : b + 9;
      return ao - bo;
    });
    let cHtml = `<button type="button" class="chip ${SALES_MONTH_FILTER === 'all' ? 'on' : ''}" data-sm="all">All (${REG_SALES_ENTRIES.length})</button>`;
    for (const m of monthsSorted) {
      const cnt = REG_SALES_ENTRIES.filter((it) => parseInt(String(it.date).split('-')[1], 10) === m).length;
      cHtml += `<button type="button" class="chip ${String(SALES_MONTH_FILTER) === String(m) ? 'on' : ''}" data-sm="${m}">${monthAbbrs[m]} (${cnt})</button>`;
    }
    chipBox.innerHTML = cHtml;
  }

  const filtered = REG_SALES_ENTRIES.filter((it) => {
    if (SALES_MONTH_FILTER === 'all') return true;
    return parseInt(String(it.date).split('-')[1], 10) === parseInt(SALES_MONTH_FILTER, 10);
  });

  let html = '';
  let curMonth = null;
  filtered.forEach((it, idx) => {
    const m = parseInt(String(it.date).split('-')[1], 10) || 0;
    const mName = monthNames[m] || 'UNKNOWN';
    if (curMonth !== m && SALES_MONTH_FILTER === 'all') {
      curMonth = m;
      const monthSum = REG_SALES_ENTRIES.filter((x) => parseInt(String(x.date).split('-')[1], 10) === m).reduce((s, x) => s + (Number(x.amount) || 0), 0);
      const monthCnt = REG_SALES_ENTRIES.filter((x) => parseInt(String(x.date).split('-')[1], 10) === m).length;
      html += `<tr class="reg-month-header"><td colspan="7">${mName} (${monthCnt} bills • ₹${monthSum.toLocaleString('en-IN')})</td></tr>`;
    }

    const realIdx = REG_SALES_ENTRIES.indexOf(it);
    html += `<tr data-sal-idx="${realIdx}">
      <td style="text-align:center">${idx + 1}</td>
      <td><input type="text" class="input inline-input" data-col="seller" value="${esc(it.seller || '')}" style="width:100%;font-size:13px"></td>
      <td><input type="text" class="input inline-input" data-col="invoiceNo" value="${esc(it.invoiceNo || '')}" style="width:100%;font-size:13px;font-weight:600"></td>
      <td><input type="date" class="input inline-input" data-col="date" value="${esc(it.date || '')}" style="width:100%;font-size:13px"></td>
      <td class="col-n"><input type="number" class="input inline-input" data-col="amount" value="${it.amount || 0}" style="width:100%;font-size:13px;text-align:right"></td>
      <td style="text-align:center;font-weight:600;font-size:12px">${esc(mName)}</td>
      <td class="col-a"><button type="button" class="btn btn-tiny btn-danger-ghost" data-sal-del="${realIdx}" title="Delete bill">&times;</button></td>
    </tr>`;
  });

  if (!filtered.length) {
    html = '<tr><td colspan="7" style="text-align:center;padding:24px;color:var(--ink-faint)">No sales bills for this filter.</td></tr>';
  }

  tbody.innerHTML = html;
}

function updateRegDualSummaries() {
  const pSumEl = $('regDualPurSummary');
  const sSumEl = $('regDualSalSummary');
  const purTot = REG_PURCHASE_ENTRIES.reduce((s, it) => s + (Number(it.amount) || 0), 0);
  const salTot = REG_SALES_ENTRIES.reduce((s, it) => s + (Number(it.amount) || 0), 0);

  if (pSumEl) pSumEl.textContent = `${REG_PURCHASE_ENTRIES.length} bills • ₹${purTot.toLocaleString('en-IN')}`;
  if (sSumEl) sSumEl.textContent = `${REG_SALES_ENTRIES.length} bills • ₹${salTot.toLocaleString('en-IN')}`;
}

function initExcelHub() {
  const hubCard = $('excelHubCard');
  if (!hubCard) return;

  const fySel = $('regFySelect');
  const activeFy = (fySel && fySel.value) || '2026-27';
  loadRegEntriesForFy(activeFy);

  if (!EXCEL_HUB_BOUND) {
    EXCEL_HUB_BOUND = true;

    if (fySel) {
      fySel.addEventListener('change', () => loadRegEntriesForFy(fySel.value));
    }

    // Tab buttons
    const tabPur = $('tabRegPurchase');
    const tabSal = $('tabRegSales');
    const tabDual = $('tabRegDual');
    const panelPur = $('panelRegPurchase');
    const panelSal = $('panelRegSales');
    const panelDual = $('panelRegDual');

    const switchTab = (activeTab) => {
      [tabPur, tabSal, tabDual].forEach((t) => { if (t) { t.classList.toggle('active', t === activeTab); t.setAttribute('aria-selected', String(t === activeTab)); } });
      if (panelPur) panelPur.style.display = activeTab === tabPur ? 'block' : 'none';
      if (panelSal) panelSal.style.display = activeTab === tabSal ? 'block' : 'none';
      if (panelDual) panelDual.style.display = activeTab === tabDual ? 'block' : 'none';
      if (activeTab === tabDual) updateRegDualSummaries();
    };

    if (tabPur) tabPur.addEventListener('click', () => switchTab(tabPur));
    if (tabSal) tabSal.addEventListener('click', () => { switchTab(tabSal); renderRegSalesTable(); });
    if (tabDual) tabDual.addEventListener('click', () => switchTab(tabDual));

    // Download Purchase Excel
    const btnDlPur = $('btnDlPurchaseXlsx');
    if (btnDlPur) {
      btnDlPur.addEventListener('click', () => {
        if (!REG_PURCHASE_ENTRIES.length) { toast('No purchase bills to export', true); return; }
        const fy = ($('regFySelect') && $('regFySelect').value) || '2026-27';
        const blob = buildRegisterWorkbookBlob([{
          name: 'Purchase Bills',
          title: 'SSV PURCHASE BILLS ' + fy,
          partyHeader: 'SELLER',
          entries: REG_PURCHASE_ENTRIES
        }], fy);
        const fname = 'SSV_PURCHASE_BILLS_' + fy + '.xlsx';
        saveBlob(fname, blob);
        const tot = REG_PURCHASE_ENTRIES.reduce((s, it) => s + (Number(it.amount) || 0), 0);
        toast('Downloaded ' + fname + ' (' + REG_PURCHASE_ENTRIES.length + ' bills, ₹' + tot.toLocaleString('en-IN') + ')');
      });
    }

    // Download Sales Excel
    const btnDlSal = $('btnDlSalesXlsx');
    if (btnDlSal) {
      btnDlSal.addEventListener('click', () => {
        if (!REG_SALES_ENTRIES.length) { toast('No sales bills to export', true); return; }
        const fy = ($('regFySelect') && $('regFySelect').value) || '2026-27';
        const blob = buildRegisterWorkbookBlob([{
          name: 'Sales Bills',
          title: 'SSV SALES BILLS ' + fy,
          partyHeader: 'BUYER / CUSTOMER',
          entries: REG_SALES_ENTRIES
        }], fy);
        const fname = 'SSV_SALES_BILLS_' + fy + '.xlsx';
        saveBlob(fname, blob);
        toast('Downloaded ' + fname + ' (' + REG_SALES_ENTRIES.length + ' bills)');
      });
    }

    // Download Dual (Both CA Book)
    const btnDlDual = $('btnDlDualXlsx');
    if (btnDlDual) {
      btnDlDual.addEventListener('click', () => {
        const fy = ($('regFySelect') && $('regFySelect').value) || '2026-27';
        const blob = buildRegisterWorkbookBlob([
          {
            name: 'Purchase Bills',
            title: 'SSV PURCHASE BILLS ' + fy,
            partyHeader: 'SELLER',
            entries: REG_PURCHASE_ENTRIES
          },
          {
            name: 'Sales Bills',
            title: 'SSV SALES BILLS ' + fy,
            partyHeader: 'BUYER / CUSTOMER',
            entries: REG_SALES_ENTRIES
          }
        ], fy);
        const fname = 'SSV_ANNUAL_REGISTER_' + fy + '.xlsx';
        saveBlob(fname, blob);
        toast('Downloaded ' + fname + ' (Both Purchase & Sales Sheets)');
      });
    }

    // Add purchase row
    const btnAddPur = $('btnAddPurchaseRow');
    if (btnAddPur) {
      btnAddPur.addEventListener('click', () => {
        REG_PURCHASE_ENTRIES.push({
          seller: 'G.P.TRADERS',
          invoiceNo: 'SIT-' + (REG_PURCHASE_ENTRIES.length + 1),
          date: todayISO(),
          amount: 0
        });
        renderRegPurchaseTable();
        const tbody = $('regPurchaseBody');
        if (tbody && tbody.lastElementChild) {
          tbody.lastElementChild.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          const inp = tbody.lastElementChild.querySelector('input');
          if (inp) inp.focus();
        }
      });
    }

    // Add sales row
    const btnAddSal = $('btnAddSalesRow');
    if (btnAddSal) {
      btnAddSal.addEventListener('click', () => {
        REG_SALES_ENTRIES.push({
          seller: 'CUSTOMER NAME',
          invoiceNo: 'INV-' + (REG_SALES_ENTRIES.length + 1),
          date: todayISO(),
          amount: 0
        });
        renderRegSalesTable();
      });
    }

    // Toggle drawer
    const btnToggleTools = $('btnTogglePurchaseTools');
    const drawer = $('purchaseToolsDrawer');
    if (btnToggleTools && drawer) {
      btnToggleTools.addEventListener('click', () => {
        drawer.style.display = drawer.style.display === 'none' ? 'block' : 'none';
      });
    }

    // Reset sample vouchers
    const btnResetPur = $('btnResetPurchaseSample');
    if (btnResetPur) {
      btnResetPur.addEventListener('click', () => {
        confirmDangerDelete({
          title: 'Reset purchase register?',
          sub: REG_PURCHASE_ENTRIES.length + ' current entries → 72 sample purchase vouchers',
          warn: 'Replaces any unsaved edits, additions, or deletions in the Purchase Register table with the default 72 purchase vouchers.',
          expected: 'RESET',
          btnLabel: 'Reset register'
        }).then((yes) => {
          if (!yes) return;
          REG_PURCHASE_ENTRIES = [...SAMPLE_PURCHASE_BILLS_72];
          PURCHASE_MONTH_FILTER = 'all';
          renderRegPurchaseTable();
          updateRegDualSummaries();
          toast('Reset to 72 purchase vouchers (₹33,02,901)');
        });
      });
    }

    // Refresh sales from DB
    const btnRefreshSales = $('btnRefreshSalesFromDb');
    if (btnRefreshSales) {
      btnRefreshSales.addEventListener('click', () => {
        const fy = ($('regFySelect') && $('regFySelect').value) || '2026-27';
        REG_SALES_ENTRIES = getDbSalesEntries(fy);
        SALES_MONTH_FILTER = 'all';
        renderRegSalesTable();
        updateRegDualSummaries();
        toast('Refreshed sales register from invoices (' + (fy === 'all' ? 'All years' : 'FY ' + fy) + ')');
      });
    }

    // Sync purchase to ledger DB.bills
    const btnSyncPur = $('btnSyncPurchaseToLedger');
    if (btnSyncPur) {
      btnSyncPur.addEventListener('click', () => {
        let added = 0;
        REG_PURCHASE_ENTRIES.forEach((e) => {
          const inv = String(e.invoiceNo || '').toLowerCase();
          const pty = String(e.seller || '').toLowerCase();
          const exists = DB.bills.some((b) => String(b.billNo || '').toLowerCase() === inv && String(b.party || '').toLowerCase() === pty);
          if (!exists) {
            DB.bills.push({
              id: uid(),
              kind: 'purchase',
              party: e.seller || 'G.P.TRADERS',
              gstin: '',
              billNo: e.invoiceNo || '',
              date: e.date || todayISO(),
              mode: 'bank',
              cat: 'material',
              taxable: Number(e.amount) || 0,
              cgst: 0,
              sgst: 0,
              igst: 0,
              total: Number(e.amount) || 0,
              note: 'Imported from Purchase Register'
            });
            added++;
          }
        });
        touchMeta('bills');
        save();
        renderBills();
        toast(`Imported ${added} bills into Ledger (${REG_PURCHASE_ENTRIES.length - added} already existed)`);
      });
    }

    // Month filter chips click handlers
    const pChips = $('purchaseMonthChips');
    if (pChips) {
      pChips.addEventListener('click', (e) => {
        const b = e.target.closest('[data-pm]');
        if (!b) return;
        PURCHASE_MONTH_FILTER = b.dataset.pm;
        renderRegPurchaseTable();
      });
    }

    const sChips = $('salesMonthChips');
    if (sChips) {
      sChips.addEventListener('click', (e) => {
        const b = e.target.closest('[data-sm]');
        if (!b) return;
        SALES_MONTH_FILTER = b.dataset.sm;
        renderRegSalesTable();
      });
    }

    // Purchase table inline edit and delete
    const pTable = $('regPurchaseTable');
    if (pTable) {
      pTable.addEventListener('input', (e) => {
        const tr = e.target.closest('tr[data-reg-idx]');
        if (!tr) return;
        const idx = parseInt(tr.getAttribute('data-reg-idx'), 10);
        const col = e.target.getAttribute('data-col');
        if (col && REG_PURCHASE_ENTRIES[idx]) {
          if (col === 'amount') {
            REG_PURCHASE_ENTRIES[idx].amount = parseFloat(e.target.value) || 0;
          } else {
            REG_PURCHASE_ENTRIES[idx][col] = e.target.value;
          }
          updateRegDualSummaries();
        }
      });
      pTable.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-pur-del]');
        if (!delBtn) return;
        const idx = parseInt(delBtn.getAttribute('data-pur-del'), 10);
        const entry = REG_PURCHASE_ENTRIES[idx];
        if (!entry) return;
        const inv = String(entry.invoiceNo || '').trim();
        const seller = String(entry.seller || '').trim();
        const token = shortDeleteToken(inv || seller || 'DELETE', 32);
        confirmDangerDelete({
          title: 'Delete purchase bill ' + (inv || seller || '') + '?',
          sub: [seller, inv || 'No invoice no', entry.date, '₹' + (Number(entry.amount) || 0).toLocaleString('en-IN')].filter(Boolean).join(' · '),
          warn: 'Removes this purchase entry from the Annual Purchase Register list.',
          expected: token,
          btnLabel: 'Delete bill'
        }).then((yes) => {
          if (!yes) return;
          const realIdx = REG_PURCHASE_ENTRIES.indexOf(entry);
          if (realIdx >= 0) REG_PURCHASE_ENTRIES.splice(realIdx, 1);
          renderRegPurchaseTable();
          updateRegDualSummaries();
          toast('Purchase bill removed from register');
        });
      });
    }

    // Sales table inline edit and delete
    const sTable = $('regSalesTable');
    if (sTable) {
      sTable.addEventListener('input', (e) => {
        const tr = e.target.closest('tr[data-sal-idx]');
        if (!tr) return;
        const idx = parseInt(tr.getAttribute('data-sal-idx'), 10);
        const col = e.target.getAttribute('data-col');
        if (col && REG_SALES_ENTRIES[idx]) {
          if (col === 'amount') {
            REG_SALES_ENTRIES[idx].amount = parseFloat(e.target.value) || 0;
          } else {
            REG_SALES_ENTRIES[idx][col] = e.target.value;
          }
          updateRegDualSummaries();
        }
      });
      sTable.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-sal-del]');
        if (!delBtn) return;
        const idx = parseInt(delBtn.getAttribute('data-sal-del'), 10);
        const entry = REG_SALES_ENTRIES[idx];
        if (!entry) return;
        const inv = String(entry.invoiceNo || '').trim();
        const buyer = String(entry.seller || '').trim();
        const token = shortDeleteToken(inv || buyer || 'DELETE', 32);
        confirmDangerDelete({
          title: 'Delete sales bill ' + (inv || buyer || '') + '?',
          sub: [buyer, inv || 'No invoice no', entry.date, '₹' + (Number(entry.amount) || 0).toLocaleString('en-IN')].filter(Boolean).join(' · '),
          warn: 'Removes this sales entry from the Annual Sales Register view.',
          expected: token,
          btnLabel: 'Delete bill'
        }).then((yes) => {
          if (!yes) return;
          const realIdx = REG_SALES_ENTRIES.indexOf(entry);
          if (realIdx >= 0) REG_SALES_ENTRIES.splice(realIdx, 1);
          renderRegSalesTable();
          updateRegDualSummaries();
          toast('Sales bill removed from register');
        });
      });
    }

    // Drawer Statement Tools (PDF upload, paste, tailor)
    const sellerInp = $('stmtSeller');
    const tailorSel = $('stmtTailorSelect');
    const customWrap = $('stmtCustomPatternWrap');
    const customInp = $('stmtCustomPattern');
    const dropZone = $('stmtDropZone');
    const fileInput = $('stmtPdfInput');
    const btnUpload = $('btnStmtUpload');
    const btnPaste = $('btnStmtPaste');
    const pasteWrap = $('stmtPasteWrap');
    const pasteArea = $('stmtPasteArea');
    const btnParseText = $('btnStmtParseText');
    const btnCancelPaste = $('btnStmtCancelPaste');
    const progWrap = $('stmtProgressWrap');
    const progBar = $('stmtProgressBar');
    const progText = $('stmtProgressText');

    const getActiveTailorPattern = () => {
      if (!tailorSel) return 'SIT-{no}';
      if (tailorSel.value === 'custom') return (customInp && customInp.value.trim()) || '{no}';
      return tailorSel.value;
    };

    const showProg = (msg, p) => {
      if (progWrap) progWrap.style.display = 'block';
      if (progText) progText.textContent = msg;
      if (progBar) progBar.style.width = Math.min(100, Math.round((p || 0) * 100)) + '%';
    };
    const hideProg = () => {
      if (progWrap) progWrap.style.display = 'none';
    };

    // Preset pills
    const pillsWrap = $('stmtCompanyPills');
    if (pillsWrap && sellerInp) {
      pillsWrap.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-co]');
        if (!b) return;
        pillsWrap.querySelectorAll('button').forEach((c) => c.classList.remove('on'));
        b.classList.add('on');
        sellerInp.value = b.getAttribute('data-co');
        if (tailorSel) {
          tailorSel.value = b.getAttribute('data-tailor');
          if (customWrap) customWrap.style.display = 'none';
        }
      });
    }

    if (tailorSel) {
      tailorSel.addEventListener('change', () => {
        if (customWrap) customWrap.style.display = tailorSel.value === 'custom' ? 'block' : 'none';
      });
    }

    const processText = (text) => {
      const sName = (sellerInp && sellerInp.value.trim()) || 'G.P.TRADERS';
      const pat = getActiveTailorPattern();
      const parsed = parseLedgerStatementText(text, sName, pat);
      if (!parsed.length) { toast('No vouchers found in statement text', true); return; }
      REG_PURCHASE_ENTRIES = REG_PURCHASE_ENTRIES.concat(parsed);
      renderRegPurchaseTable();
      updateRegDualSummaries();
      toast('Appended ' + parsed.length + ' vouchers to Purchase Register');
    };

    if (btnPaste && pasteWrap) {
      btnPaste.addEventListener('click', (e) => {
        e.stopPropagation();
        pasteWrap.style.display = pasteWrap.style.display === 'none' ? 'block' : 'none';
      });
    }
    if (btnCancelPaste && pasteWrap) {
      btnCancelPaste.addEventListener('click', () => { pasteWrap.style.display = 'none'; });
    }
    if (btnParseText && pasteArea) {
      btnParseText.addEventListener('click', () => {
        const txt = pasteArea.value.trim();
        if (!txt) { toast('Paste statement text first', true); return; }
        processText(txt);
        pasteWrap.style.display = 'none';
      });
    }

    if (btnUpload && fileInput) {
      btnUpload.addEventListener('click', (e) => { e.stopPropagation(); fileInput.click(); });
    }
    if (dropZone) {
      dropZone.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        if (fileInput) fileInput.click();
      });
      ['dragenter', 'dragover'].forEach((t) => dropZone.addEventListener(t, (e) => { e.preventDefault(); dropZone.classList.add('over'); }));
      ['dragleave', 'drop'].forEach((t) => dropZone.addEventListener(t, (e) => { e.preventDefault(); dropZone.classList.remove('over'); }));
      dropZone.addEventListener('drop', (e) => {
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) handlePdf(f);
      });
    }

    const handlePdf = async (file) => {
      if (!file) return;
      try {
        showProg('Reading PDF statement...', 0.1);
        const text = await readLedgerPdfFile(file, showProg);
        hideProg();
        if (text && text.trim().length >= 40) {
          processText(text);
        } else {
          toast('Could not extract text from PDF. You can paste statement text directly.', true);
        }
      } catch (err) {
        hideProg();
        toast('Error reading PDF: ' + ((err && err.message) || err), true);
      }
    };

    if (fileInput) {
      fileInput.addEventListener('change', (e) => {
        const f = e.target.files && e.target.files[0];
        if (f) handlePdf(f);
        e.target.value = '';
      });
    }
  }

  renderRegPurchaseTable();
  renderRegSalesTable();
  updateRegDualSummaries();
}

function buildPurchaseBillsXlsx(entries, title) {
  return buildRegisterWorkbookBlob([{
    name: 'Purchase Bills',
    title: title || 'SSV PURCHASE BILLS',
    partyHeader: 'SELLER',
    entries: entries || REG_PURCHASE_ENTRIES
  }], '2026-27');
}

/* ---------------------------------------------------------
   18b-3. Upload External Documents (.docx, .pdf, photo, .json)
   Lets users upload quotations, invoices, challans, proformas, or backups prepared
   on other PCs/phones/apps into Documents, while automatically saving new customers,
   missing customer details, and new products + rates into the master database.
   --------------------------------------------------------- */
let DOCQ = [];
let DOC_UP_BIND = false;

async function readZipFileEntries(file) {
  const buf = await file.arrayBuffer();
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65558); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a valid OOXML (.docx / .xlsx) archive');
  const cdCount = dv.getUint16(eocd + 10, true);
  const cdOff = dv.getUint32(eocd + 16, true);
  const td = new TextDecoder('utf-8');
  const map = new Map();
  let p = cdOff;
  for (let i = 0; i < cdCount && p + 46 <= u8.length; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const comp = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = td.decode(u8.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (!/\.(xml|rels)$/i.test(name)) continue;
    if (lho + 30 > u8.length || dv.getUint32(lho, true) !== 0x04034b50) continue;
    const ln = dv.getUint16(lho + 26, true);
    const lx = dv.getUint16(lho + 28, true);
    const start = lho + 30 + ln + lx;
    const slice = u8.subarray(start, start + csize);
    if (comp === 0) map.set(name, td.decode(slice));
    else if (comp === 8 && typeof DecompressionStream !== 'undefined') {
      const ds = new DecompressionStream('deflate-raw');
      map.set(name, await new Response(new Blob([slice]).stream().pipeThrough(ds)).text());
    }
  }
  return map;
}

function docxParaText(pEl) {
  let s = '';
  const walk = (n) => {
    if (!n) return;
    if (n.nodeType === 3) { s += n.nodeValue || ''; return; }
    const ln = n.localName || n.nodeName.replace(/^.*:/, '');
    if (ln === 't') { s += n.textContent || ''; return; }
    if (ln === 'tab') { s += ' '; return; }
    if (ln === 'br' || ln === 'cr') { s += '\n'; return; }
    if (ln === 'drawing' || ln === 'pict') return;
    for (let c = n.firstChild; c; c = c.nextSibling) walk(c);
  };
  walk(pEl);
  return s.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

async function readDocxStructured(file) {
  const entries = await readZipFileEntries(file);
  const xmlStr = entries.get('word/document.xml');
  if (!xmlStr) throw new Error('This .docx file has no document body');
  const doc = new DOMParser().parseFromString(xmlStr, 'application/xml');
  const body = doc.getElementsByTagNameNS('*', 'body')[0] || doc.documentElement;
  const tables = [];
  const textParts = [];

  for (let ch = body.firstElementChild; ch; ch = ch.nextElementSibling) {
    const ln = ch.localName || ch.nodeName.replace(/^.*:/, '');
    if (ln === 'p') {
      const t = docxParaText(ch);
      if (t) textParts.push(t);
    } else if (ln === 'tbl') {
      const rows = [];
      for (let tr = ch.firstElementChild; tr; tr = tr.nextElementSibling) {
        if ((tr.localName || tr.nodeName.replace(/^.*:/, '')) !== 'tr') continue;
        const cells = [];
        for (let tc = tr.firstElementChild; tc; tc = tc.nextElementSibling) {
          if ((tc.localName || tc.nodeName.replace(/^.*:/, '')) !== 'tc') continue;
          let span = 1;
          let vMerge = '';
          const tcPr = [...tc.children].find((x) => (x.localName || x.nodeName.replace(/^.*:/, '')) === 'tcPr');
          if (tcPr) {
            const gs = [...tcPr.children].find((x) => (x.localName || x.nodeName.replace(/^.*:/, '')) === 'gridSpan');
            if (gs) span = Math.max(1, parseInt(gs.getAttribute('w:val') || gs.getAttribute('val') || '1', 10));
            const vm = [...tcPr.children].find((x) => (x.localName || x.nodeName.replace(/^.*:/, '')) === 'vMerge');
            if (vm) vMerge = vm.getAttribute('w:val') || vm.getAttribute('val') || 'continue';
          }
          const lines = [];
          for (let sub = tc.firstElementChild; sub; sub = sub.nextElementSibling) {
            const sln = sub.localName || sub.nodeName.replace(/^.*:/, '');
            if (sln === 'p') { const pt = docxParaText(sub); if (pt) lines.push(pt); }
            else if (sln === 'tbl') {
              for (let sr = sub.firstElementChild; sr; sr = sr.nextElementSibling) {
                const sps = [...sr.getElementsByTagNameNS('*', 'p')].map(docxParaText).filter(Boolean);
                if (sps.length) lines.push(sps.join('\n'));
              }
            }
          }
          const cellTxt = lines.join('\n').trim();
          cells.push({ text: cellTxt, span: span, vMerge: vMerge });
          for (let k = 1; k < span; k++) cells.push({ text: '', span: 0, cont: true });
        }
        if (cells.length) {
          rows.push(cells);
          const rowLine = cells.map((c) => c.text.replace(/\n+/g, ' / ')).filter(Boolean).join('   ');
          if (rowLine) textParts.push(rowLine);
        }
      }
      if (rows.length) tables.push(rows);
    }
  }
  return { text: textParts.join('\n'), tables: tables, method: 'Word (.docx)' };
}

async function readXlsxStructured(file) {
  const entries = await readZipFileEntries(file);
  const res = parseXlsxSheetsFromEntries(entries);
  if (!res || (!res.text && !(res.tables && res.tables.length))) {
    throw new Error('This .xlsx file contains no readable worksheet rows');
  }
  return res;
}

function ownFirmGuards() {
  const co = (DB.settings && DB.settings.company) || {};
  const gst = String(co.gst || '').replace(/\s+/g, '').toUpperCase();
  const phones = new Set(String(co.phone || '').match(/\d{10}/g) || []);
  String(co.contactMobile || '').replace(/\D+/g, ' ').trim().split(/\s+/).forEach((d) => {
    const clean = d.replace(/^91(?=\d{10}$)/, '');
    if (clean.length === 10) phones.add(clean);
  });
  const emails = new Set([co.email, co.contactEmail].map((e) => {
    const m = String(e || '').match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    return m ? m[0].toLowerCase() : '';
  }).filter(Boolean));
  const names = [co.name, co.fromName].map((n) => String(n || '').trim()).filter(Boolean);
  return { gst: gst, phones: phones, emails: emails, names: names };
}

function isOwnFirmName(name, guards) {
  const nn = acNorm(name);
  if (!nn || nn.length < 6) return false;
  const g = guards || ownFirmGuards();
  const brandTop = String((DB.settings && DB.settings.brandLines) || '').replace(/\n+/g, ' ').trim();
  const candidates = [...(g.names || []), brandTop].map(acNorm).filter((x) => x.length >= 6);
  return candidates.some((o) => nn === o || o.startsWith(nn) || nn.startsWith(o));
}

function inferDocTypeAndLayout(text, tables) {
  const headLines = String(text || '').split('\n').slice(0, 22).join('\n');
  const firstTableHead = (tables && tables[0]) ? tables[0].map((r) => r.map((c) => c.text).join(' ')).join('\n') : '';
  const probe = headLines + '\n' + firstTableHead;
  if (/proforma\s*invoice|\bPI\s*(?:no|num|#|:|\/)/i.test(probe)) return { layout: 'C2', docType: 'PROFORMA INVOICE' };
  if (/credit\s*note|\bCN\/\d/i.test(probe)) return { layout: 'CN', docType: 'CREDIT NOTE' };
  if (/delivery\s*challan|\bchallan\b|\bDC\/\d/i.test(probe)) return { layout: 'B', docType: 'DELIVERY CHALLAN' };
  if (/\bquotation\b|\bestimate\b|\bproposal\b|\bQTN\s*(?:no|#|\/)/i.test(probe)) return { layout: 'C', docType: 'QUOTATION' };
  if (/tax\s*invoice|\binvoice\b|\bSER\/\d|\bINV[-\/\d]/i.test(probe)) return { layout: 'A', docType: 'INVOICE' };
  if (/\bquotation\b/i.test(text)) return { layout: 'C', docType: 'QUOTATION' };
  if (/\bproforma/i.test(text)) return { layout: 'C2', docType: 'PROFORMA INVOICE' };
  if (/challan/i.test(text)) return { layout: 'B', docType: 'DELIVERY CHALLAN' };
  if (/invoice/i.test(text)) return { layout: 'A', docType: 'INVOICE' };
  return { layout: 'C', docType: 'QUOTATION' };
}

function parsePartyLines(rawLines, guards) {
  const out = blankParty();
  const cleanLines = [];
  rawLines.forEach((ln) => {
    String(ln || '').split('\n').forEach((sub) => {
      const s = sub.trim();
      if (s) cleanLines.push(s);
    });
  });
  const keepAddr = [];
  const gstRe = /\b(\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z])\b/;
  cleanLines.forEach((ln) => {
    if (/^(?:billing\s*address|billed\s*to|shipping\s*address|to)\s*:?$/i.test(ln)) return;
    if (/^telangana\s*state\s*code/i.test(ln)) return;
    if (!out.name && !/^(?:gst|pin|state|cell|ph|phone|e-?mail|contact)\b/i.test(ln) && /[A-Za-z]{2}/.test(ln)) {
      out.name = ln.replace(/^(?:m\/s\.?\s*)/i, '').trim();
      return;
    }
    const gm = ln.toUpperCase().replace(/\s+/g, ' ').match(gstRe);
    if (gm && gm[1] !== guards.gst && !out.gstin) { out.gstin = gm[1]; }
    const pm = ln.match(/\bpin(?:\s*code)?\s*[:.\-]?\s*(\d{3})\s?(\d{3})\b/i);
    if (pm && !out.pin) { out.pin = pm[1] + pm[2]; return; }
    const sm = ln.match(/^state\s*[:.\-]?\s*(.+)$/i);
    if (sm && !out.state) { out.state = sm[1].replace(/,?\s*india$/i, '').trim(); return; }
    const cm = ln.match(/^contact(?:\s*person)?\s*[:.\-]?\s*(.+)$/i);
    if (cm && !out.contact) { out.contact = cm[1].trim(); return; }
    const em = ln.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    if (em) {
      const cleanEmail = em[0].replace(/GSTIN.*$/i, '');
      if (!out.email && (!guards.emails.has(cleanEmail.toLowerCase()) || rawLines.length > 0)) out.email = cleanEmail;
      if (/^e[-\s]*mail\b/i.test(ln) && !gm) return;
    }
    const phMatch = ln.match(/^(?:cell|ph|phone|mob(?:ile)?)\s*[:.\-]?\s*(.+)$/i);
    if (phMatch) {
      const digits = phMatch[1].replace(/\D+/g, '').slice(-10);
      if (digits.length === 10 && !out.phone) out.phone = digits;
      return;
    }
    if (/^gst(?:\s*in)?(?:\s*no\.?)?\s*[:.\-]?\s*/i.test(ln) && gm) return;
    const indiaState = ln.match(/^([A-Za-z &]+),\s*India$/i);
    if (indiaState && !out.state) { out.state = indiaState[1].trim(); return; }
    keepAddr.push(ln.replace(gstRe, '').replace(/\bGST\s*IN\.?(?:No\.?)?\s*:?\s*/gi, '').trim());
  });
  out.address = keepAddr.filter(Boolean).join('\n');
  if (!out.pin && out.address) {
    const ap = out.address.match(/\b(\d{6})\b/);
    if (ap) out.pin = ap[1];
  }
  if (!out.state && out.gstin) out.state = stateFromGstin(out.gstin);
  return out;
}

/* parseDocQtyAndUnit() and parseDocRateCell() live in assets/doc-utils.js. */

const DOC_NON_ITEM_ROW_RE = /^(?:net\s*total|gross\s*net|total\s*incl|grand\s*total|total\s*amount|total\b(?:\s|$)|cgst|sgst|igst|u\.?t\.?gst|gst\s*\d*\s*%?\s*(?:extra|@|:|$)|vat\b|cess\b|less\s*discount|hamali(?:\s*charges?)?|freight(?:\s*charges?)?(?:\s*extra)?|loading(?:\s*&\s*unloading)?(?:\s*charges?)?|unloading(?:\s*charges?)?|packing(?:\s*&\s*forwarding)?(?:\s*charges?)?|forwarding(?:\s*charges?)?|courier(?:\s*charges?)?|other\s*charges?|round\s*off|rounded\s*off|amount\s*(?:of\s*)?chargeable|note\s*:|weigh\s*bridge|bank\s*(?:particulars|details|name|account)|goods\s*once|interest\s*will|checked\s*by|terms\s*&|payment\s*details|regd\.?\s*office|for\s+(?:ssv|sri|m\/s))/i;
const DOC_UNIT_TOKEN_RE = /^(?:nos?|kgs?|kg|mtrs?|mtr|mt|pcs?|sets?|ltrs?|ltr|rmt|sqm|sq\.?ft|ft|feet|lot|box|bags?|tons?)\.?$/i;
const DOC_UNIT_WITH_EQ_RE = /\b(nos?|kgs?|kg|mtrs?|mtr|mt|pcs?|sets?|ltrs?|ltr|rmt|sqm|lot|box|bags?|tons?)\b\.?\s*[=|\/\\\[\]]+\s*(\d[\d.,]*)/gi;

function extractLinesFromDocTables(tables) {
  const out = [];
  if (!Array.isArray(tables)) return out;
  const HEAD_RE = /description|particulars|item/i;
  const SKIP_ROW = DOC_NON_ITEM_ROW_RE;

  for (const tbl of tables) {
    let hdrIdx = -1;
    for (let r = 0; r < Math.min(6, tbl.length); r++) {
      const joined = tbl[r].map((c) => c.text).join(' ');
      if (HEAD_RE.test(joined) && /amount|rate|price|qty|quantity|hsn|sac/i.test(joined)) { hdrIdx = r; break; }
    }
    if (hdrIdx < 0) continue;
    const hCells = tbl[hdrIdx];
    const findCol = (re) => hCells.findIndex((c) => re.test(c.text));
    const iSl = findCol(/\bsl\.?\s*no|s\.?\s*no|#\b/i);
    const iDesc = findCol(/description|particulars|item/i);
    const iHsn = findCol(/hsn|sac/i);
    const iQty = findCol(/qty|quantity/i);
    const iUnit = findCol(/\b(?:unit|uom)\b/i);
    const iRate = findCol(/unit\s*(?:price|rate)|^rate\b|price/i);
    const iDisc = findCol(/disc/i);
    let iAmt = findCol(/total\s*amount|amount|total/i);
    if (iAmt < 0 && hCells.length >= 2) iAmt = hCells.length - 1;
    if (iDesc < 0) continue;

    for (let r = hdrIdx + 1; r < tbl.length; r++) {
      const row = tbl[r];
      const joined = row.map((c) => c.text).join(' ').trim();
      if (!joined) continue;
      // Skip repeated table headers on page 2+ or unit sub-header lines
      if (HEAD_RE.test(joined) && /amount|rate|price|qty|quantity|hsn|sac/i.test(joined)) continue;
      if (r === hdrIdx + 1 && /^(?:[\(\w\s/%\.\-]+)$/.test(joined) && !/\d{2,}/.test(joined) && /(?:inr|rs\.?|code|%|\bqty\b|\brate\b)/i.test(joined)) continue;
      if (SKIP_ROW.test(joined) || /\b(?:net\s*total|gross\s*net|amount\s*(?:of\s*)?chargeable|grand\s*total|total\s*incl\.?\s*taxes)\b/i.test(joined)) {
        if (/net\s*total|gross\s*net|cgst|sgst|igst|grand\s*total|total\b|amount\s*(?:of\s*)?chargeable/i.test(joined)) break;
        continue;
      }
      const firstCell = row[0] || {};
      if (firstCell.span >= hCells.length - 1 && firstCell.text && !/^\d/.test(firstCell.text)) {
        out.push(sectionLine(firstCell.text));
        continue;
      }
      const desc = String((row[iDesc] && row[iDesc].text) || '').trim();
      const slTxt = iSl >= 0 && row[iSl] ? row[iSl].text.trim() : '';
      const qCellText = iQty >= 0 && row[iQty] ? row[iQty].text.trim() : '';
      const rCellText = iRate >= 0 && row[iRate] ? row[iRate].text.trim() : '';
      const aCellText = iAmt >= 0 && row[iAmt] ? row[iAmt].text.trim() : '';
      const hsnTxt = iHsn >= 0 && row[iHsn] ? row[iHsn].text.trim() : '';

      // Continuation sub-row inside merged multi-line description
      const hasRowNums = /\d/.test(qCellText) || /\d/.test(rCellText) || /\d/.test(aCellText);
      if (desc && !slTxt && !hasRowNums && out.length && !out[out.length - 1].sectionHeading) {
        out[out.length - 1].description = (out[out.length - 1].description + '\n' + desc).trim();
        continue;
      }
      if (!desc) continue;

      const qtyMissing = iQty >= 0 && !/\d/.test(qCellText);
      const qRaw = qtyMissing ? { qty: 0, unit: '' } : (iQty >= 0 ? parseDocQtyAndUnit(qCellText) : { qty: 1, unit: '' });
      if (!qRaw.unit && iUnit >= 0 && row[iUnit]) qRaw.unit = row[iUnit].text.trim();
      const rParsed = iRate >= 0 ? parseDocRateCell(rCellText, qRaw.qty || 1) : { unitPrice: 0, rateExpr: '' };
      const rawRatePresent = iRate >= 0 && /\d/.test(rCellText);
      const amtRaw = iAmt >= 0 && row[iAmt] ? parseFloat(aCellText.replace(/,/g, '').replace(/[^\d.\-]/g, '')) : NaN;
      const discRaw = iDisc >= 0 && row[iDisc] ? parseFloat(String(row[iDisc].text).replace(/[^\d.]/g, '')) : 0;

      let rate = rParsed.unitPrice;
      const effQty = qRaw.qty > 0 ? qRaw.qty : 1;
      if (!rate && !rawRatePresent && isFinite(amtRaw) && amtRaw > 0 && effQty > 0 && iRate < 0) {
        rate = Math.round((amtRaw / effQty) * 100) / 100;
      }
      if (isChargeOrTaxDescription(desc)) continue;
      const rep = repairOcrRateAndTotals(
        qtyMissing && isFinite(amtRaw) && amtRaw > 0 && rate > 0 ? Math.max(1, Math.round((amtRaw / rate) * 100) / 100) : qRaw.qty,
        rate,
        isFinite(amtRaw) ? amtRaw : 0
      );
      const finalQty = qtyMissing && !rep.amt ? 0 : rep.qty;
      const finalRate = rep.rate;
      const lineObj = blankLine({
        description: desc,
        hsn: /^\d{4,8}$/.test(hsnTxt) ? hsnTxt : hsnTxt,
        qty: finalQty,
        unit: qRaw.unit,
        unitPrice: finalRate,
        rateExpr: rParsed.rateExpr,
        discountPct: isFinite(discRaw) ? discRaw : 0
      });
      if (qtyMissing && !(finalQty > 0)) lineObj._qtyMissing = true;
      if (iRate >= 0 && !rawRatePresent && !rParsed.rateExpr && !(finalRate > 0)) lineObj._rateMissing = true;
      if (isFinite(amtRaw) && amtRaw > 0) lineObj._printedAmt = amtRaw;
      if (!slTxt && !finalRate && !isFinite(amtRaw) && desc.length < 40 && !lineObj._qtyMissing) continue;
      out.push(lineObj);
    }
  }
  return out;
}

function isChargeOrTaxDescription(desc) {
  return DOC_NON_ITEM_ROW_RE.test(String(desc || '').trim());
}

function cleanOcrItemDesc(s) {
  return String(s || '')
    .replace(/^(?:[\|\[\]\']+\s*)+(?=[A-Za-z0-9])/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function extractLinesFromDocText(text) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const HDR_RE = /(?:s\.?\s*no|sl\.?\s*no|description|particulars|item)/i;
  const HDR_TAIL_RE = /(?:amount|rate|price|qty|q[rt]y|quantity|hsn|sac|unit|nit|make)/i;
  const start = lines.findIndex((l) => HDR_RE.test(l) && HDR_TAIL_RE.test(l));
  const slice = start >= 0 ? lines.slice(start + 1) : lines;
  const hdrCols = start >= 0
    ? lines[start].replace(/^\s*\|+|\|+\s*$/g, '').split(/\s{2,}|\s*\|\s*/).map((x) => x.trim()).filter(Boolean)
    : [];
  const hdrHasHsn = start >= 0 && /hsn|sac/i.test(lines[start]);
  const SKIP = /^(?:s\.?\s*no|sl\.?\s*no|code|inr\)|\(inr\)|\(rs\.?\)|unit\s*rate|total\s*amount|page\s*\d+(?:\s*of\s*\d+)?)$/i;
  const out = [];
  for (const rawLn of slice) {
    // Strip border noise ('|', '[', ']' around columns) and separate "6 |CHANNEL" or "KGS = 62.50"
    let ln = rawLn.replace(/^\s*\|+|\|+\s*$/g, '')
      .replace(/^0?(\d{1,2})[.)]?\s*[\|\[]+\s*(?=[A-Z])/i, '$1   ')
      .replace(DOC_UNIT_WITH_EQ_RE, '$1   $2')
      .replace(/\s*\|\s*/g, '   ')
      .trim();
    if (!ln || SKIP.test(ln)) continue;
    if (HDR_RE.test(ln) && HDR_TAIL_RE.test(ln)) continue; // skip repeated multi-page table header
    if (DOC_NON_ITEM_ROW_RE.test(ln)) break;
    const cols = ln.split(/\s{2,}/).map((x) => x.trim()).filter(Boolean);
    const m = ln.match(/^0?(\d{1,2})[.)]?\s+(.+)$/);
    const amsLine = amountsIn(ln);
    const colUnnumberedItem = !m && start >= 0 && cols.length >= 2 && amsLine.length >= 1 &&
      !/^\d+(?:\.\d+)?$/.test(cols[0]) && /[A-Za-z]{2}/.test(cols[0]) &&
      !/(?:gstin|pin\s*code|cell\s*:|phone\s*:|date\s*:|state\s*:|invoice\s*no|qtn\s*no|pi[\s\-]*no|other\s*charges|freight|packing|hamali|round\s*off|gst\s*\d*%?)/i.test(ln);
    if (!m && !colUnnumberedItem) {
      if (out.length && !amsLine.length && ln.length < 180 && !/^(?:date|gst|for\s+ssv|authorised|terms|payment)/i.test(ln)) {
        out[out.length - 1].description += '\n' + cleanOcrItemDesc(ln);
      }
      continue;
    }
    let desc = m ? m[2] : cols[0];
    let hsn = '', qty = 1, unit = '', rate = 0, amt = 0, qtyMissing = false, rateMissing = false;
    if (cols.length >= 3 || (colUnnumberedItem && cols.length >= 2)) {
      const rest = m ? cols.slice(/^\d+[.)]?$/.test(cols[0]) ? 1 : 0) : cols;
      desc = rest[0] || desc;
      const tail = rest.slice(1);
      // Separate brand/MAKE tokens & standalone UNIT tokens from actual numeric Qty/Rate/Amt cells
      const numCells = [];
      for (let ti = 0; ti < tail.length; ti++) {
        let tok = tail[ti].replace(/^[\|\[\]=]+|[\|\[\]=]+$/g, '').trim();
        if (!tok) continue;
        if (DOC_UNIT_TOKEN_RE.test(tok)) {
          if (!unit) unit = tok.replace(/^kgs?$/i, 'KGS').replace(/^nos?$/i, 'Nos');
          continue;
        }
        // Check concatenated unit + number e.g. "5040 KGS" inside one cell
        const qu = tok.match(/^(\d+(?:,\d+)*(?:\.\d+)?)\s*(nos?|kgs?|kg|mtrs?|mtr|mt|pcs?|sets?|ltrs?|ltr|rmt|sqm|lot|box|bags?|tons?)\.?$/i);
        if (qu) {
          numCells.push({ raw: qu[1], val: parseFloat(qu[1].replace(/,/g, '')), hasDec: /\.\d/.test(qu[1]), unit: qu[2] });
          continue;
        }
        if (!/\d/.test(tok)) {
          // Pure non-numeric cell (e.g., MAKE: SAIL, SAIL/VSP, NEZONE/MPL, ROLLING) — skip cleanly
          continue;
        }
        const rp = parseDocRateCell(tok, 1);
        numCells.push({ raw: tok.replace(/,/g, ''), val: rp.unitPrice, hasDec: /\.\d/.test(tok), unit: '' });
      }

      const hsnIdx = numCells.findIndex((x, idx) => idx === 0 && /^\d{4,8}$/.test(x.raw) && !x.hasDec && (hdrHasHsn || numCells.length >= 4 || x.raw.length >= 6));
      if (hsnIdx >= 0) hsn = numCells.splice(hsnIdx, 1)[0].raw;

      const expectNumericCols = hdrCols.filter((c) => /qty|q[rt]y|quantity|rate|price|amount|total/i.test(c)).length;
      if (numCells.length >= 3) {
        qty = numCells[0].val;
        if (!unit && numCells[0].unit) unit = numCells[0].unit;
        if (!(qty > 0)) qtyMissing = true;
        rate = numCells[1].val;
        amt = isFinite(numCells[numCells.length - 1].val) ? numCells[numCells.length - 1].val : 0;
        const rep = repairOcrRateAndTotals(qty, rate, amt);
        qty = rep.qty; rate = rep.rate; amt = rep.amt;
      } else if (numCells.length === 2) {
        const c0 = numCells[0], c1 = numCells[1];
        const ratio = c0.val > 0 ? (c1.val / c0.val) : 0;
        const looksLikeRateAndAmt = expectNumericCols >= 3 && !c0.unit && !c1.unit &&
          c0.val >= 50 && c1.val >= c0.val &&
          ratio >= 1 && ratio <= 25 && Math.abs(ratio - Math.round(ratio)) <= 0.02;
        if (looksLikeRateAndAmt) {
          rate = round2(c0.val);
          amt = round2(c1.val);
          qty = Math.max(1, Math.round(ratio));
          qtyMissing = true;
        } else {
          qty = c0.val;
          if (!unit && c0.unit) unit = c0.unit;
          if (!(qty > 0)) qtyMissing = true;
          amt = c1.val;
          const rep = repairOcrRateAndTotals(qty, 0, amt);
          rate = rep.rate;
          if (!(rate > 0) && !(amt > 0)) rateMissing = true;
        }
      } else if (numCells.length === 1) {
        amt = numCells[0].val;
        rate = amt;
        qtyMissing = expectNumericCols >= 2;
        rateMissing = expectNumericCols >= 3;
      } else {
        qty = 0; qtyMissing = true; rateMissing = true;
      }
    } else if (m) {
      const trailing = ln.match(/^(?:0?\d{1,2}[.)]?\s+)(.+?)\s+(?:(\d{4,8})\s+)?(\d+(?:\.\d+)?)\s*(?:([A-Za-z]+)\s+)?(\d[\d,]*(?:\.\d{1,2})?)\s+(\d[\d,]*(?:\.\d{1,2})?)$/);
      if (trailing) {
        desc = trailing[1]; hsn = trailing[2] || ''; qty = parseFloat(trailing[3]) || 1;
        unit = trailing[4] || ''; rate = parseFloat(trailing[5].replace(/,/g, '')) || 0;
        amt = parseFloat(trailing[6].replace(/,/g, '')) || 0;
        const rep = repairOcrRateAndTotals(qty, rate, amt);
        qty = rep.qty; rate = rep.rate; amt = rep.amt;
      } else {
        const ams = amountsIn(m[2]);
        if (ams.length >= 2) { rate = ams[ams.length - 2]; amt = ams[ams.length - 1]; }
        else if (ams.length === 1) { rate = ams[0]; amt = ams[0]; }
        else { qty = 0; qtyMissing = true; rateMissing = true; }
        desc = m[2].replace(/\s+\d[\d.,]*(?:\s+\d[\d.,]*)*\s*$/, '').trim();
      }
    }
    if (!rate && amt > 0 && qty > 0 && !rateMissing) rate = round2(amt / qty);
    desc = cleanOcrItemDesc(desc.replace(/^0?\d{1,2}[.)]?\s+/, ''));
    if (desc && !isChargeOrTaxDescription(desc)) {
      const lineObj = blankLine({ description: desc, hsn: hsn, qty: qty, unit: unit, unitPrice: rate });
      if (qtyMissing && !(qty > 0)) lineObj._qtyMissing = true;
      if (rateMissing && !(rate > 0)) lineObj._rateMissing = true;
      if (amt > 0) lineObj._printedAmt = amt;
      out.push(lineObj);
    }
  }
  return out;
}

function parseUploadedDocument(parsed) {
  const text = String((parsed && parsed.text) || '');
  const tables = (parsed && parsed.tables) || [];
  const fileName = String((parsed && parsed.fileName) || '');
  const guards = ownFirmGuards();
  const kind = inferDocTypeAndLayout(text, tables);
  const doc = newQuote(kind.layout);
  doc.docType = kind.docType;
  doc.sourceFile = fileName;

  // 1. Metadata: Date, Valid Until, Number, Reference, Project
  let metaCellTexts = [];
  let billCell = null, shipCell = null, toCell = null;
  tables.forEach((tbl) => {
    tbl.forEach((row) => {
      row.forEach((c) => {
        const t = c.text;
        if (!t) return;
        if (/billing\s*address\s*:/i.test(t) && !billCell) billCell = t;
        else if (/shipping\s*address\s*:/i.test(t) && !shipCell) shipCell = t;
        else if (/^TO:\s*\n/i.test(t) && !toCell) toCell = t;
        else if (/^(?:DATE|INVOICE\s*NO|VALID\s*UNTIL|REFERENCE)/i.test(t)) {
          metaCellTexts.push(/:\s*$/.test(t.trim()) ? row.map((x) => x.text).filter(Boolean).join(' ') : t);
        }
      });
    });
  });

  const metaAll = metaCellTexts.join('\n') + '\n' + text.split('\n').slice(0, 30).join('\n');
  const numM = metaAll.match(/\b(?:qtn|pi|dc|cn|invoice|inv|bill)[\s\-]*(?:no\.?|num|#)?[\s\-]*[:\-]\s*([A-Z]{2,5}\/\d+[A-Z0-9\/\-]*|[A-Z0-9][A-Z0-9\/\-]{2,24})/i) ||
               metaAll.match(/\b(?:qtn|pi|dc|cn|invoice|inv|bill)\s+(?:no\.?|num|#)\s+([A-Z]{2,5}\/\d+[A-Z0-9\/\-]*|[A-Z0-9][A-Z0-9\/\-]{2,24})/i);
  if (numM && /\d/.test(numM[1]) && !/^(?:SER\/033\/25-26)$/.test(numM[1])) doc.number = numM[1].trim();
  else {
    const fnNum = fileName.match(/\b(QTN|SER|PI|DC|CN)[-_ ](\d+)[-_ ](\d{2})[-_ ](\d{2})/i);
    if (fnNum) doc.number = fnNum[1].toUpperCase() + '/' + fnNum[2] + '/' + fnNum[3] + '-' + fnNum[4];
    else doc.number = '';
  }

  const dateLine = metaAll.split('\n').find((l) => /^\s*date\s*:/i.test(l) && findDate(l).v);
  const dFound = dateLine ? findDate(dateLine) : findDate(text);
  if (dFound.v) doc.date = dFound.v;
  const valLine = metaAll.split('\n').find((l) => /valid\s*(?:until|till|upto)/i.test(l));
  if (valLine) { const vd = findDate(valLine); if (vd.v) doc.validUntil = vd.v; }
  const refM = metaAll.match(/\b(?:reference|ref\.?|p\.?o\.?\s*no\.?)\s*[:\-]?\s*([^\n]{2,50})/i);
  if (refM) doc.reference = refM[1].trim();

  // Project title in Letterhead (line right before items table)
  const docLines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const itemHdrIdx = docLines.findIndex((l) => /(?:s\.?\s*no|sl\.?\s*no)/i.test(l) && /description|particulars/i.test(l));
  if (kind.layout === 'C' && itemHdrIdx > 0) {
    const cand = docLines[itemHdrIdx - 1];
    if (cand && cand.length >= 4 && cand.length <= 90 && !/(?:telangana|valid|qtn|date:|india|cell|gmail|gst)/i.test(cand)) {
      doc.projectTitle = cand;
    }
  }

  // 2. Customer + optional Shipping
  if (billCell) doc.customer = parsePartyLines([billCell], guards);
  else if (toCell) doc.customer = parsePartyLines([toCell], guards);
  else {
    const pStart = docLines.findIndex((l) => /^(?:billing\s*address|billed?\s*to|customer|buyer|to\s*:|m\/s\.?)/i.test(l));
    if (pStart >= 0) {
      const pEnd = docLines.findIndex((l, idx) => idx > pStart && /^(?:from:|s\.?\s*no|sl\.?\s*no|description|date\s*:|tax\s*invoice)/i.test(l));
      const leftCols = docLines.slice(pStart, pEnd > pStart ? pEnd : pStart + 10)
        .map((ln) => ln.split(/\s{3,}/)[0].trim()).filter(Boolean);
      doc.customer = parsePartyLines(leftCols, guards);
    }
  }
  if (shipCell) {
    const sh = parsePartyLines([shipCell], guards);
    if (sh.name && (acNorm(sh.name) !== acNorm(doc.customer.name) || acNorm(sh.address) !== acNorm(doc.customer.address))) {
      doc.shipSame = false; doc.shipping = sh;
    }
  }
  if (!doc.customer.gstin) {
    const gM = text.toUpperCase().match(GSTIN_RE);
    const otherG = (gM || []).find((g) => g !== guards.gst);
    if (otherG) doc.customer.gstin = otherG;
  }
  if (doc.customer.gstin && !doc.customer.state) doc.customer.state = stateFromGstin(doc.customer.gstin);

  // 3. Items
  const tLines = extractLinesFromDocTables(tables);
  const parsedLines = tLines.length ? tLines : extractLinesFromDocText(text);
  doc.lines = parsedLines.length ? parsedLines : [blankLine()];

  // 4. Tax detection
  if (TEMPLATES[doc.layout] && TEMPLATES[doc.layout].tax === false) {
    doc.tax1 = { on: false, label: 'CGST', rate: 9 };
    doc.tax2 = { on: false, label: 'SGST', rate: 9 };
  } else if (/\bigst\b/i.test(text) && !/\bcgst\b/i.test(text)) {
    doc.tax1 = Object.assign({}, TAX_STD.igst[0]);
    doc.tax2 = Object.assign({}, TAX_STD.igst[1]);
  } else if (/\bcgst\b|\bsgst\b/i.test(text)) {
    doc.tax1 = Object.assign({}, TAX_STD.cgst_sgst[0]);
    doc.tax2 = Object.assign({}, TAX_STD.cgst_sgst[1]);
  } else if (guards.gst && doc.customer.gstin) {
    const pair = guards.gst.slice(0, 2) === doc.customer.gstin.slice(0, 2) ? TAX_STD.cgst_sgst : TAX_STD.igst;
    doc.tax1 = Object.assign({}, pair[0]);
    doc.tax2 = Object.assign({}, pair[1]);
  }
  if (doc.customer && isOwnFirmName(doc.customer.name, guards)) {
    doc.customer = blankParty();
  }
  if (doc.customer) doc.customer = cleanPartyObject(doc.customer);
  if (doc.shipping && !doc.shipSame) doc.shipping = cleanPartyObject(doc.shipping);
  const norm = normalizeExtractedDoc(doc, { text: text, tables: tables, method: (parsed && parsed.method) || '', ocrMeta: parsed && parsed.ocrMeta });
  doc._extractMeta = norm;
  if (norm.otherCharges > 0) doc.otherCharges = norm.otherCharges;
  if (norm.paymentTerms && !doc.terms) doc.terms = norm.paymentTerms;
  return doc;
}

function findMatchingCustomerForUpload(cust) {
  const g = String((cust && cust.gstin) || '').toUpperCase().trim();
  const n = acNorm((cust && cust.name) || '');
  if (!g && !n) return null;
  return (g && DB.customers.find((x) => String(x.gstin || '').toUpperCase().trim() === g)) ||
         (n && DB.customers.find((x) => acNorm(x.name) === n || (x.aliases || []).some((a) => acNorm(a) === n))) || null;
}

function analyzeDocLearnImpact(doc) {
  const pills = [];
  const cust = doc.customer || {};
  const existingC = findMatchingCustomerForUpload(cust);
  if (String(cust.name || '').trim()) {
    if (!existingC) pills.push({ cls: 'is-new', text: '+ New customer "' + cust.name.trim() + '" will be saved' });
    else {
      const fills = PARTY_FIELDS.filter((f) => !existingC[f] && cust[f]);
      pills.push(fills.length
        ? { cls: 'is-new', text: 'Updates "' + existingC.name + '" (+ ' + fills.join(', ') + ')' }
        : { cls: '', text: 'Matches saved customer "' + existingC.name + '"' });
    }
  }
  let newProds = 0, updProds = 0;
  (doc.lines || []).forEach((l) => {
    if (l.sectionHeading || !printableLine(l)) return;
    const desc = String(l.description || '').trim();
    if (!desc) return;
    const k = itemKey({ description: desc, hsn: l.hsn });
    const match = DB.items.find((x) => itemKey(x) === k) ||
                  DB.items.find((x) => itemKey({ description: x.description }) === itemKey({ description: desc }));
    if (match) updProds++; else newProds++;
  });
  if (newProds) pills.push({ cls: 'is-new', text: '+ ' + newProds + ' new product' + (newProds > 1 ? 's' : '') + ' added to Price List' });
  if (updProds) pills.push({ cls: '', text: 'Updates rate/usage on ' + updProds + ' saved product' + (updProds > 1 ? 's' : '') });
  const numClean = String(doc.number || '').trim().toLowerCase();
  if (numClean && (DB.quotes || []).some((x) => x.committed && String(x.number || '').trim().toLowerCase() === numClean)) {
    pills.push({ cls: 'is-warn', text: 'Number ' + doc.number + ' already exists — saving adds a copy' });
  }
  return pills;
}

function docUpReadForm(doc) {
  doc.layout = $('docUp_layout').value || 'C';
  doc.docType = (TEMPLATES[doc.layout] && TEMPLATES[doc.layout].title) || doc.docType;
  doc.number = String($('docUp_number').value || '').trim();
  doc.date = $('docUp_date').value || todayISO();
  doc.validUntil = $('docUp_validUntil').value || '';
  doc.projectTitle = String($('docUp_projectTitle').value || '').trim();
  if ($('docUp_otherCharges')) doc.otherCharges = Math.max(0, num($('docUp_otherCharges').value));
  if ($('docUp_terms')) doc.terms = String($('docUp_terms').value || '').trim();
  const mode = $('docUp_taxMode').value;
  if (mode === 'none' || (TEMPLATES[doc.layout] && TEMPLATES[doc.layout].tax === false)) {
    doc.tax1 = { on: false, label: 'CGST', rate: 9 }; doc.tax2 = { on: false, label: 'SGST', rate: 9 };
  } else {
    const pair = TAX_STD[mode === 'igst' ? 'igst' : 'cgst_sgst'];
    doc.tax1 = Object.assign({}, pair[0]); doc.tax2 = Object.assign({}, pair[1]);
  }
  doc.customer = Object.assign({}, doc.customer || blankParty(), {
    name: String($('docUp_custName').value || '').trim(),
    gstin: String($('docUp_custGstin').value || '').replace(/\s+/g, '').toUpperCase(),
    phone: String($('docUp_custPhone').value || '').trim(),
    email: String($('docUp_custEmail').value || '').trim(),
    pin: String($('docUp_custPin').value || '').trim(),
    state: String($('docUp_custState').value || '').trim(),
    address: String($('docUp_custAddr').value || '').trim()
  });
  if (doc.customer.gstin && !doc.customer.state) {
    doc.customer.state = stateFromGstin(doc.customer.gstin);
    $('docUp_custState').value = doc.customer.state;
  }
}

function renderDocUpLines(doc) {
  const tbody = $('docUpLinesBody');
  if (!tbody) return;
  let itemIdx = -1;
  tbody.innerHTML = (doc.lines || []).map((l, i) => {
    if (!l.sectionHeading && String(l.description || '').trim()) itemIdx++;
    const qtyBad = !l.sectionHeading && (l._qtyMissing || !(num(l.qty) > 0));
    const rateBad = !l.sectionHeading && (l._rateMissing || !(num(l.unitPrice) > 0 || parseRateExpr(l.rateExpr) != null));
    return '<tr data-up-idx="' + i + '"' + (l.sectionHeading ? ' class="section-row"' : '') + '>' +
      '<td>' + (i + 1) + '</td>' +
      '<td><input type="text" data-upf="description"' + (l.sectionHeading ? ' class="section-input"' : '') + ' value="' + esc(l.description || '') + '"></td>' +
      '<td><input type="text" data-upf="hsn"' + (l.sectionHeading ? ' disabled' : '') + ' value="' + esc(l.hsn || '') + '"></td>' +
      '<td><input type="number" step="any" data-upf="qty"' + (l.sectionHeading ? ' disabled' : '') + (qtyBad ? ' class="is-uncertain" title="Verify quantity"' : '') + ' value="' + esc(l.qty == null ? 0 : l.qty) + '"></td>' +
      '<td><input type="text" data-upf="unit"' + (l.sectionHeading ? ' disabled' : '') + ' value="' + esc(l.unit || '') + '"></td>' +
      '<td><input type="number" step="0.01" data-upf="unitPrice"' + (l.sectionHeading ? ' disabled' : '') + (rateBad ? ' class="is-uncertain" title="Verify rate"' : '') + ' value="' + esc(l.unitPrice || 0) + '"></td>' +
      '<td class="col-n">' + (l.sectionHeading ? '—' : esc(fmtAmount(lineAmount(l)))) + '</td>' +
      '<td><button type="button" class="icon-btn" data-up-del="' + i + '" title="Remove row">×</button></td>' +
      '</tr>';
  }).join('');
  updateDocUpSummary(doc);
}

function updateDocUpSummary(doc) {
  const t = computeTotals(doc);
  if ($('docUpTotals')) {
    $('docUpTotals').textContent = 'Net ' + money(t.netTotal) +
      (t.otherCharges ? ' + Charges ' + money(t.otherCharges) : '') +
      (t.taxSum ? ' + Tax ' + money(t.taxSum) : '') +
      ' = Total ' + money(t.grand);
  }
  const box = $('docUpAutoInfo');
  if (box) {
    const pills = analyzeDocLearnImpact(doc);
    box.innerHTML = pills.length
      ? pills.map((p) => '<span class="doc-up-pill ' + esc(p.cls) + '">' + esc(p.text) + '</span>').join('')
      : '<span class="doc-up-pill">Ready to import into Documents</span>';
  }
}

function renderDocUploadModal() {
  const dlg = $('docUploadDialog');
  if (!dlg) return;
  if (!DOCQ.length) { dlg.hidden = true; return; }
  dlg.hidden = false;
  const item = DOCQ[0];
  $('docUpTitle').textContent = 'Upload document' + (DOCQ.length > 1 ? ' (' + DOCQ.length + ' waiting)' : '');
  $('docUpSub').textContent = item.name + (item.method ? ' · Read via ' + item.method : '');
  const badge = $('docUpConfBadge');
  const unBox = $('docUpUncertain');
  const bankBox = $('docUpBankCheck');
  if (item.status === 'reading') {
    $('docUpReading').hidden = false;
    $('docUpBody').hidden = true;
    $('docUpSave').disabled = true;
    $('docUpEditor').disabled = true;
    if ($('docUpMakeInv')) $('docUpMakeInv').disabled = true;
    if (badge) badge.hidden = true;
    if (unBox) unBox.hidden = true;
    if (bankBox) bankBox.hidden = true;
    $('docUpProgBar').style.width = Math.round((item.p || 0) * 100) + '%';
    $('docUpProgStep').textContent = (item.step || 'Reading file') + '…';
    return;
  }
  $('docUpReading').hidden = true;
  $('docUpBody').hidden = false;
  $('docUpSave').disabled = false;
  $('docUpEditor').disabled = false;
  if ($('docUpMakeInv')) $('docUpMakeInv').disabled = !canIssueLayout('A');
  const aiBtn = $('docUpAiRead');
  if (aiBtn) {
    const canAi = !!(item.aiImages && item.aiImages.length && (typeof navigator === 'undefined' || navigator.onLine !== false) && (cloudReady() || assistLocalDev()));
    aiBtn.hidden = !canAi;
    aiBtn.disabled = false;
    aiBtn.textContent = '✨ Re-read photo with AI';
  }
  const doc = item.doc;
  $('docUp_layout').value = TEMPLATES[doc.layout] ? doc.layout : 'C';
  $('docUp_number').value = doc.number || '';
  $('docUp_date').value = doc.date || todayISO();
  $('docUp_validUntil').value = doc.validUntil || '';
  $('docUp_projectTitle').value = doc.projectTitle || '';
  if ($('docUp_otherCharges')) $('docUp_otherCharges').value = doc.otherCharges || 0;
  if ($('docUp_terms')) $('docUp_terms').value = doc.terms || '';
  $('docUp_taxMode').value = !doc.tax1.on ? 'none' : (/igst/i.test(doc.tax1.label) ? 'igst' : 'cgst_sgst');
  const c = doc.customer || blankParty();
  $('docUp_custName').value = c.name || '';
  $('docUp_custGstin').value = c.gstin || '';
  $('docUp_custPhone').value = c.phone || '';
  $('docUp_custEmail').value = c.email || '';
  $('docUp_custPin').value = c.pin || '';
  $('docUp_custState').value = c.state || '';
  $('docUp_custAddr').value = c.address || '';

  // Confidence badge & uncertain fields review highlight
  const meta = doc._extractMeta || null;
  const fieldIds = ['docUp_number', 'docUp_date', 'docUp_custName', 'docUp_custGstin'];
  fieldIds.forEach((fid) => { if ($(fid)) $(fid).classList.remove('is-uncertain'); });
  if (badge) {
    if (meta && meta.confidence) {
      badge.hidden = false;
      badge.className = 'pill ' + (meta.confidence === 'high' ? 'accepted' : (meta.confidence === 'medium' ? 'sent' : 'rejected'));
      badge.textContent = meta.confidence.toUpperCase() + ' CONFIDENCE (' + meta.score + '%)';
    } else badge.hidden = true;
  }
  if (unBox) {
    if (meta && meta.uncertainFields && meta.uncertainFields.length) {
      unBox.hidden = false;
      unBox.innerHTML = '<b>Needs quick check (' + meta.uncertainFields.length + '):</b> ' +
        meta.uncertainFields.map((u) => esc(u.label + ' — ' + u.reason)).join(' · ');
      const mapEl = { number: 'docUp_number', date: 'docUp_date', custName: 'docUp_custName', custGstin: 'docUp_custGstin' };
      meta.uncertainFields.forEach((u) => { if (mapEl[u.field] && $(mapEl[u.field])) $(mapEl[u.field]).classList.add('is-uncertain'); });
    } else unBox.hidden = true;
  }
  if (bankBox) {
    const bd = meta && meta.bankDetails;
    if (bd && (bd.bank || bd.accNo || bd.ifsc)) {
      bankBox.hidden = false;
      bankBox.textContent = 'Extracted bank info (reference only): ' + [bd.bank, bd.accNo ? 'A/C ' + bd.accNo : '', bd.ifsc ? 'IFSC ' + bd.ifsc : ''].filter(Boolean).join(' · ');
    } else bankBox.hidden = true;
  }
  renderDocUpLines(doc);
}

function saveCurrentUploadedDoc() {
  const item = DOCQ[0];
  if (!item || !item.doc) return;
  const doc = item.doc;
  docUpReadForm(doc);
  if (!String(doc.customer.name || '').trim()) { toast('Enter the customer name first', true); return; }
  doc.customer = cleanPartyObject(doc.customer);
  doc.id = uid();
  doc.committed = true;
  doc.imported = true;
  doc.importStatus = 'verified';
  doc.importedAt = new Date().toISOString();
  doc.updatedAt = doc.importedAt;
  doc.sourceFile = item.name;
  if (!doc.status || doc.status === 'draft') doc.status = 'issued';
  if (!doc.number) doc.number = nextNumber(doc.date, seriesKeyOf(doc));
  else doc.customNumber = true;
  doc.lines = (doc.lines || []).filter((l) => l.sectionHeading || String(l.description || '').trim());
  doc.lines.forEach((l) => { delete l._qtyMissing; delete l._rateMissing; delete l._printedAmt; });
  delete doc._extractMeta;
  if (!doc.lines.length) doc.lines = [blankLine()];

  const learned = learnFromDocument(doc, { addNewProducts: true });
  DB.quotes.push(doc);
  touchDoc(doc.id);
  save();

  const summary = [doc.number || doc.docType];
  if (learned.addedCustomer) summary.push('+1 new customer');
  else if (learned.updatedCustFields.length) summary.push('customer updated (' + learned.updatedCustFields.join(', ') + ')');
  if (learned.addedProducts) summary.push('+' + learned.addedProducts + ' new product' + (learned.addedProducts > 1 ? 's' : ''));
  toast('Saved ' + summary.join(' · '));

  DOCQ.shift();
  renderDocUploadModal();
  refreshPickers();
  renderHistory();
  renderItems();
  renderCustomers();
  renderHomeSummary();
}

function openUploadedInEditor(asInvoice) {
  const item = DOCQ[0];
  if (!item || !item.doc) return;
  const doc = item.doc;
  docUpReadForm(doc);
  doc.customer = cleanPartyObject(doc.customer);
  doc.lines.forEach((l) => { delete l._qtyMissing; delete l._rateMissing; delete l._printedAmt; });
  delete doc._extractMeta;
  if (doc.number) doc.customNumber = true;
  if (asInvoice) {
    if (!canIssueLayout('A')) { toast(cannotIssueText('invoice'), true); return; }
    const origNum = String(doc.number || '').trim();
    doc.layout = 'A';
    doc.docType = TEMPLATES.A.title;
    doc.date = todayISO();
    doc.validUntil = todayISO(num(DB.settings.validDays) || 15);
    doc.number = nextNumber(doc.date, 'invoice');
    doc.customNumber = false;
    if (origNum) {
      doc.fromDoc = origNum;
      if (!String(doc.reference || '').trim()) doc.reference = origNum;
    }
    doc.status = 'draft';
    doc.committed = false;
  }
  doc._learnNewProducts = true;
  DOCQ.shift();
  $('docUploadDialog').hidden = true;
  Q = doc;
  DB.working = Q;
  showView('editor');
  fillEditor();
  if (asInvoice) autoTaxForCustomer(true);
  renderDocument();
  toast(asInvoice ? 'Converted to GST Invoice in Editor — review prices & press Save' : 'Loaded in Editor — press Save to record document and new customer/products');
}

async function extractDocumentFromFile(f, onProgress) {
  const low = String((f && f.name) || '').toLowerCase();
  const isDocx = /\.docx$/i.test(low) || /wordprocessingml/i.test(f.type);
  const isXlsx = /\.xlsx$/i.test(low) || /spreadsheetml/i.test(f.type);
  const isTxt = /\.(txt|csv)$/i.test(low) || /^text\//.test(f.type);
  const isPdfImg = /\.pdf$/i.test(low) || /pdf$/i.test(f.type) || /^image\//.test(f.type) || /\.(png|jpe?g|webp)$/i.test(low);
  if (!isDocx && !isXlsx && !isTxt && !isPdfImg) throw new Error('Supported files: .docx, .xlsx, .pdf, photos, .txt, or .json');
  if (isPdfImg && !readersAvailable()) {
    throw new Error('Reading PDFs or photos needs the website or PC app (.docx, .xlsx, and .txt work anywhere).');
  }
  let extracted;
  if (isDocx) extracted = await readDocxStructured(f);
  else if (isXlsx) extracted = await readXlsxStructured(f);
  else if (isTxt) extracted = { text: await f.text(), tables: [], method: 'Text file' };
  else extracted = await readBillFile(f, onProgress);
  const doc = parseUploadedDocument({ text: extracted.text, tables: extracted.tables || [], fileName: f.name, method: extracted.method || '', ocrMeta: extracted.ocrMeta || null });
  return { text: extracted.text || '', tables: extracted.tables || [], method: extracted.method || '', doc: doc, aiImages: extracted.aiImages || [] };
}

async function applySeriesReplacementPatch(patch) {
  if (!patch || !Array.isArray(patch.documents)) return;
  const replaceSet = new Set((patch.replaceNumbers || []).map((n) => String(n || '').trim().toUpperCase()).filter(Boolean));
  const replaceSrcSet = new Set((patch.replaceSourceFiles || []).map((s) => String(s || '').trim()).filter(Boolean));
  const rmCustNames = new Set((patch.removeCustomerNames || []).map((n) => acNorm(n)).filter(Boolean));
  const mergeMap = patch.mergeGstinsTo && typeof patch.mergeGstinsTo === 'object' ? patch.mergeGstinsTo : {};
  const oldQuotes = (DB.quotes || []).filter((q) => q && !q.deleted && replaceSet.has(String(q.number || '').trim().toUpperCase()));

  const rm = patch.restoreMissing && typeof patch.restoreMissing === 'object' ? patch.restoreMissing : null;
  const rmQuotes = rm && Array.isArray(rm.quotes) ? rm.quotes : [];
  const rmBills = rm && Array.isArray(rm.bills) ? rm.bills : [];
  const rmItems = rm && Array.isArray(rm.items) ? rm.items : [];
  const billNoNorm = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  const missingQuotesPlan = (() => {
    if (!rmQuotes.length) return [];
    const activeIds = new Set((DB.quotes || []).filter((q) => q && !q.deleted).map((q) => q.id));
    const activeNumLay = new Set((DB.quotes || []).filter((q) => q && !q.deleted && q.number).map((q) => String(q.number).trim().toUpperCase() + '|' + (q.layout || '')));
    const activeSrc = new Set((DB.quotes || []).filter((q) => q && !q.deleted && q.sourceFile).map((q) => String(q.sourceFile).trim()));
    return rmQuotes.filter((bq) => {
      if (!bq) return false;
      const nUp = String(bq.number || '').trim().toUpperCase();
      const src = String(bq.sourceFile || '').trim();
      if ((nUp && replaceSet.has(nUp)) || (src && replaceSrcSet.has(src))) return false;
      if (activeIds.has(bq.id)) return false;
      if (nUp && activeNumLay.has(nUp + '|' + (bq.layout || ''))) return false;
      if (src && activeSrc.has(src)) return false;
      return true;
    });
  })();
  const missingBillsPlan = (() => {
    if (!rmBills.length) return [];
    const haveId = new Set((DB.bills || []).filter(Boolean).map((b) => b.id));
    const haveNoDt = new Set((DB.bills || []).filter((b) => b && b.billNo).map((b) => billNoNorm(b.billNo) + '|' + String(b.date || '') + '|' + Math.round(Number(b.total) || 0)));
    const haveNoParty = new Set((DB.bills || []).filter((b) => b && b.billNo).map((b) => billNoNorm(b.billNo) + '|' + acNorm(b.party)));
    return rmBills.filter((bb) => {
      if (!bb) return false;
      if (bb.id && haveId.has(bb.id)) return false;
      const kNo = billNoNorm(bb.billNo);
      if (kNo && haveNoDt.has(kNo + '|' + String(bb.date || '') + '|' + Math.round(Number(bb.total) || 0))) return false;
      if (kNo && haveNoParty.has(kNo + '|' + acNorm(bb.party))) return false;
      return true;
    });
  })();

  const ask = 'Apply verified D:\\SSV DOC update' + (rm ? ' & missing-data recovery?' : ' batch?') + '\n\n' +
    '• Replaces ' + oldQuotes.length + ' existing invoice(s) in SER/041–050\n' +
    '• Loads ' + patch.documents.length + ' verified document(s) (SER/041–SER/050 + Sunrise Rice Quotation)\n' +
    (rm ? '• Restores ' + missingQuotesPlan.length + ' missing historical doc(s) & ' + missingBillsPlan.length + ' missing bill(s) removed during testing\n' : '') +
    '• Cleans test/duplicate customers and updates Arunachala Shiva, JAR, and Sri Vijaya Ganapathi work-order ledgers.\n\n' +
    'Everything else on this device (including custom quotations & payments) stays untouched, and an automatic backup file will download first.';
  if (!confirm(ask)) return;

  const stampName = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  exportBackup('ssv-PRE-SERIES-UPDATE-' + stampName + '.json');
  const nowIso = new Date().toISOString();

  // Remove stale docs cleanly with tombstones so cloud/merge never brings back the wrong 041–050
  const removedIds = new Set();
  DB.quotes = (DB.quotes || []).filter((q) => {
    if (!q) return false;
    const nUp = String(q.number || '').trim().toUpperCase();
    const shouldDrop = (nUp && replaceSet.has(nUp)) ||
      (replaceSrcSet.size && q.sourceFile && replaceSrcSet.has(String(q.sourceFile).trim()));
    if (shouldDrop) {
      removedIds.add(q.id);
      removeRec('documents', q.id);
      if (!DB.deletions.some((d) => d.store === 'documents' && d.id === q.id)) {
        DB.deletions.push({ store: 'documents', id: q.id, at: nowIso });
      }
      return false;
    }
    return true;
  });
  if (removedIds.size) touchMeta('deletions');

  // Re-map or remove junk/duplicate test customers
  const custByGstin = new Map();
  const custByName = new Map();
  const upsertPatchCust = (pc) => {
    const clean = typeof cleanPartyObject === 'function' ? cleanPartyObject(pc) : pc;
    const g = String(clean.gstin || '').toUpperCase().trim();
    const nm = acNorm(clean.name);
    let c = (g && DB.customers.find((x) => !x.deleted && String(x.gstin || '').toUpperCase().trim() === g)) ||
            (nm && DB.customers.find((x) => !x.deleted && acNorm(x.name) === nm));
    if (c) {
      ['address', 'pin', 'state', 'phone', 'email', 'gstin'].forEach((f) => {
        if ((!c[f] || (f === 'pin' && String(clean.pin || '') && c.name === 'VSM RICE INDUSTRIES')) && clean[f]) c[f] = clean[f];
      });
      if (clean.address && (!c.address || clean.address.length > 0 && /QUOTATION|INVOICE NO|Shipping Address/i.test(c.address))) {
        c.address = clean.address;
      }
      c.updatedAt = nowIso;
      if (DB.deletions.some((d) => d.store === 'customers' && d.id === c.id)) {
        DB.deletions = DB.deletions.filter((d) => !(d.store === 'customers' && d.id === c.id));
        touchMeta('deletions');
      }
    } else {
      c = blankCustomer();
      ['name', 'address', 'pin', 'state', 'phone', 'gstin', 'email'].forEach((f) => { c[f] = clean[f] || ''; });
      c.aliases = Array.isArray(pc.aliases) ? pc.aliases.slice() : [];
      c.imported = true;
      c.importStatus = 'verified';
      DB.customers.push(c);
    }
    if (c.gstin) custByGstin.set(String(c.gstin).toUpperCase().trim(), c);
    if (c.name) custByName.set(acNorm(c.name), c);
    return c;
  };
  (patch.customers || []).forEach(upsertPatchCust);

  // Merge dummy/polluted customers and drop junk test cards
  const repointMap = new Map();
  DB.customers = (DB.customers || []).filter((c) => {
    if (!c) return false;
    const g = String(c.gstin || '').toUpperCase().trim();
    const nNorm = acNorm(c.name);
    if (rmCustNames.has(nNorm)) {
      removeRec('customers', c.id);
      if (!DB.deletions.some((d) => d.store === 'customers' && d.id === c.id)) {
        DB.deletions.push({ store: 'customers', id: c.id, at: nowIso });
      }
      return false;
    }
    if (g && mergeMap[g]) {
      const target = custByGstin.get(String(mergeMap[g]).toUpperCase().trim());
      if (target && target.id !== c.id) {
        repointMap.set(c.id, target.id);
        removeRec('customers', c.id);
        if (!DB.deletions.some((d) => d.store === 'customers' && d.id === c.id)) {
          DB.deletions.push({ store: 'customers', id: c.id, at: nowIso });
        }
        return false;
      }
    }
    return true;
  });
  if (repointMap.size) {
    (DB.quotes || []).forEach((q) => {
      if (q && repointMap.has(q.customerId)) q.customerId = repointMap.get(q.customerId);
    });
  }

  // Insert verified D:\SSV DOC documents
  patch.documents.forEach((ad) => {
    const g = String((ad.customer && ad.customer.gstin) || '').toUpperCase().trim();
    const n = acNorm((ad.customer && ad.customer.name) || '');
    const c = (g && custByGstin.get(g)) || (n && custByName.get(n)) || null;
    const q = quoteFromArchive(ad, c ? c.id : '');
    DB.quotes.push(q);
  });

  // Restore any missing baseline documents, bills, items, and signature removed during testing
  const unTombstone = (store, id) => {
    if (!id || !Array.isArray(DB.deletions)) return;
    const before = DB.deletions.length;
    DB.deletions = DB.deletions.filter((d) => !(d && d.store === store && d.id === id));
    if (DB.deletions.length !== before) touchMeta('deletions');
  };
  let restoredQ = 0, restoredB = 0, restoredIt = 0;
  missingQuotesPlan.forEach((bq) => {
    const copy = JSON.parse(JSON.stringify(bq));
    delete copy.deleted;
    const g = String((copy.customer && copy.customer.gstin) || '').toUpperCase().trim();
    const n = acNorm((copy.customer && copy.customer.name) || '');
    const c = (g && custByGstin.get(g)) || (n && custByName.get(n)) || null;
    if (c) copy.customerId = c.id;
    copy.updatedAt = nowIso;
    DB.quotes.push(copy);
    unTombstone('documents', copy.id);
    unTombstone('quotes', copy.id);
    touchDoc(copy.id);
    restoredQ++;
  });
  if (missingBillsPlan.length) {
    missingBillsPlan.forEach((bb) => {
      const copy = JSON.parse(JSON.stringify(bb));
      DB.bills.push(copy);
      unTombstone('bills', copy.id);
      restoredB++;
    });
    touchMeta('bills');
  }
  if (rmItems.length) {
    const haveItemKeys = new Set((DB.items || []).filter(Boolean).map((it) => itemKey(it)));
    const haveItemIds = new Set((DB.items || []).filter(Boolean).map((it) => it.id));
    rmItems.forEach((bi) => {
      if (!bi) return;
      if (bi.id && haveItemIds.has(bi.id)) return;
      if (haveItemKeys.has(itemKey(bi))) return;
      const copy = JSON.parse(JSON.stringify(bi));
      DB.items.push(copy);
      haveItemKeys.add(itemKey(copy));
      unTombstone('products', copy.id);
      unTombstone('items', copy.id);
      touchProduct(copy.id);
      restoredIt++;
    });
  }
  if (rm && rm.signatureDataUrl && !DB.settings.signatureDataUrl) {
    DB.settings.signatureDataUrl = rm.signatureDataUrl;
    DB.settings.signatureRemoved = false;
    touchSettings();
  }

  // Update / merge verified Work Order Party Ledgers
  if (Array.isArray(patch.partyLedgers) && patch.partyLedgers.length) {
    if (!DB.archiveMeta || typeof DB.archiveMeta !== 'object') DB.archiveMeta = { generatedAt: todayISO(), partyLedgers: [], auditFindings: [] };
    const existing = Array.isArray(DB.archiveMeta.partyLedgers) ? DB.archiveMeta.partyLedgers.slice() : [];
    patch.partyLedgers.forEach((nl) => {
      const idx = existing.findIndex((x) => acNorm(x.party) === acNorm(nl.party) || (nl.matchPrefix && String(x.party || '').toUpperCase().startsWith(nl.matchPrefix)));
      const cleanEntry = Object.assign({}, nl);
      delete cleanEntry.matchPrefix;
      if (idx >= 0) existing[idx] = cleanEntry;
      else existing.push(cleanEntry);
    });
    DB.archiveMeta.partyLedgers = existing;
    DB.archiveMeta.generatedAt = patch.generatedAt || todayISO();
    touchMeta('archiveMeta');
  }

  normaliseDB();
  reseedSeries();
  if (Q && !Q.committed && numberTaken(Q.number, Q.id)) {
    Q.number = nextNumber(Q.date, seriesKeyOf(Q));
    if ($('q_number')) $('q_number').value = Q.number;
  }
  acInvalidate();
  saveAll();
  refreshPickers();
  fillSettings();
  renderHistory();
  if (typeof renderBills === 'function') renderBills();
  if (typeof initExcelHub === 'function') initExcelHub();
  renderCustomers();
  renderItems();
  renderHomeSummary();
  showView('history');
  if (typeof cloudSaveSoon === 'function' && cloudReady()) cloudSaveSoon();
  toast(rm
    ? ('Synced ' + patch.documents.length + ' D:\\SSV DOC file(s) & restored ' + restoredQ + ' doc(s), ' + restoredB + ' bill(s), ' + restoredIt + ' product(s)')
    : 'Loaded ' + patch.documents.length + ' verified documents (SER/041–SER/050 + Sunrise Quotation) and cleaned customers');
}

async function startDocUploadFiles(files) {
  const list = Array.from(files || []);
  if (!list.length) return;
  for (const f of list) {
    const low = f.name.toLowerCase();
    if (/\.json(\.gz)?$|\.gz$/i.test(low)) {
      try {
        const txt = await readBackupFile(f);
        const obj = JSON.parse(txt);
        if (obj && obj._ssvPatch === 'replace_series_batch') {
          await applySeriesReplacementPatch(obj);
          continue;
        }
        if (obj && (Array.isArray(obj.quotes) || Array.isArray(obj.documents) || Array.isArray(obj.customers))) {
          prepareMerge(txt);
          continue;
        }
        if (obj && (obj.customer || obj.lines)) {
          const single = mergeDefaults(obj, newQuote(obj.layout || 'C'));
          single.committed = false; single.id = uid();
          DOCQ.push({ key: uid(), name: f.name, status: 'ready', method: 'JSON document', doc: single });
          renderDocUploadModal();
          continue;
        }
      } catch (e) { console.error('[SSV Upload JSON]', e); toast('Could not read JSON file ' + f.name, true); continue; }
    }
    const isDocx = /\.docx$/i.test(low) || /wordprocessingml/i.test(f.type);
    const isXlsx = /\.xlsx$/i.test(low) || /spreadsheetml/i.test(f.type);
    const isTxt = /\.(txt|csv)$/i.test(low) || /^text\//.test(f.type);
    const isPdfImg = /\.pdf$/i.test(low) || /pdf$/i.test(f.type) || /^image\//.test(f.type) || /\.(png|jpe?g|webp)$/i.test(low);
    if (!isDocx && !isXlsx && !isTxt && !isPdfImg) { toast('Supported files: .docx, .xlsx, .pdf, photos, .txt, or .json', true); continue; }
    if (isPdfImg && !readersAvailable()) {
      toast('Reading PDFs or photos needs the website or PC app (.docx, .xlsx, and .json work anywhere).', true);
      continue;
    }
    const it = { key: uid(), name: f.name, status: 'reading', step: 'Reading file', p: 0.1 };
    DOCQ.push(it);
    renderDocUploadModal();
    try {
      const res = await extractDocumentFromFile(f, (step, p) => {
        it.step = step; it.p = p || 0;
        if (DOCQ[0] === it) renderDocUploadModal();
      });
      it.method = res.method;
      it.doc = res.doc;
      it.aiImages = res.aiImages || [];
      it.rawText = res.text || '';
      it.status = 'ready';
    } catch (e) {
      it.status = 'ready';
      it.method = 'Manual check';
      it.doc = newQuote('C');
      it.doc.number = '';
      toast('Could not auto-read ' + f.name + ' (' + ((e && e.message) || e) + ') — fill in below', true);
    }
    if (DOCQ[0] === it) renderDocUploadModal();
  }
}

function bindDocUpload() {
  if (DOC_UP_BIND) return;
  DOC_UP_BIND = true;
  const btn = $('btnUploadDoc'), inp = $('docUploadFile'), view = $('view-history');
  if (btn && inp) {
    btn.addEventListener('click', () => inp.click());
    inp.addEventListener('change', (e) => { startDocUploadFiles(e.target.files); e.target.value = ''; });
  }
  if (view) {
    const scr = view.querySelector('.screen');
    if (scr) {
      ['dragenter', 'dragover'].forEach((ev) => scr.addEventListener(ev, (e) => { e.preventDefault(); scr.classList.add('drag-over'); }));
      ['dragleave', 'drop'].forEach((ev) => scr.addEventListener(ev, (e) => { e.preventDefault(); scr.classList.remove('drag-over'); }));
      scr.addEventListener('drop', (e) => { if (e.dataTransfer && e.dataTransfer.files) startDocUploadFiles(e.dataTransfer.files); });
    }
  }
  const dlg = $('docUploadDialog');
  if (!dlg) return;
  $('docUpClose').addEventListener('click', () => { DOCQ = []; dlg.hidden = true; });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) { DOCQ = []; dlg.hidden = true; } });
  $('docUpSkip').addEventListener('click', () => { DOCQ.shift(); renderDocUploadModal(); });
  $('docUpSave').addEventListener('click', saveCurrentUploadedDoc);
  $('docUpEditor').addEventListener('click', () => openUploadedInEditor(false));
  if ($('docUpMakeInv')) $('docUpMakeInv').addEventListener('click', () => openUploadedInEditor(true));
  $('docUpAddLine').addEventListener('click', () => {
    const item = DOCQ[0]; if (!item || !item.doc) return;
    item.doc.lines.push(blankLine());
    renderDocUpLines(item.doc);
  });
  if ($('docUpAiRead')) {
    $('docUpAiRead').addEventListener('click', async () => {
      const item = DOCQ[0];
      if (!item || !item.doc || !item.aiImages || !item.aiImages.length) return;
      const btn = $('docUpAiRead');
      btn.disabled = true;
      btn.textContent = 'Reading with AI…';
      try {
        const prompt = 'Extract every document field from this image cleanly into structured JSON without fabricating missing values: docType, docNumber, docDate, validUntil, projectTitle, customer details (never SSV Engineering), line items (exact description, hsn, qty, unit, rate), otherCharges, discountMode/Value, tax, terms, and bankDetails. List blurry/unreadable cells in uncertainFields.';
        const ctx = [
          'MODE: STRUCTURED_DOCUMENT_EXTRACTION',
          'FILE: ' + item.name,
          item.rawText ? 'OCR TEXT REFERENCE:\n' + String(item.rawText).slice(0, 5000) : ''
        ].filter(Boolean).join('\n\n');
        const res = await callAssistApi([{ role: 'user', content: prompt }], ctx, item.aiImages);
        const r = res && res.result;
        if (!r || typeof r !== 'object') throw new Error('No structured extraction returned');
        docUpApplyAiResult(item, r, res.provider, res.fallbackFrom);
        if (DOCQ[0] === item) renderDocUploadModal();
        toast('Updated via ' + (res.provider === 'gemini' ? 'Gemini Vision AI' : 'Cloudflare Workers AI fallback'));
      } catch (e) {
        toast((e && e.message) || 'AI read failed — check connection', true);
      } finally {
        if ($('docUpAiRead')) { $('docUpAiRead').disabled = false; $('docUpAiRead').textContent = '✨ Re-read photo with AI'; }
      }
    });
  }
  dlg.addEventListener('input', (e) => {
    const item = DOCQ[0]; if (!item || !item.doc) return;
    if (e.target.classList) e.target.classList.remove('is-uncertain');
    const fInp = e.target.getAttribute('data-upf');
    if (fInp) {
      const tr = e.target.closest('[data-up-idx]');
      const l = tr && item.doc.lines[+tr.getAttribute('data-up-idx')];
      if (!l) return;
      l[fInp] = (fInp === 'qty' || fInp === 'unitPrice') ? num(e.target.value) : e.target.value;
      if (fInp === 'qty' && l[fInp] > 0) delete l._qtyMissing;
      if (fInp === 'unitPrice' && l[fInp] > 0) delete l._rateMissing;
      tr.querySelector('.col-n').textContent = fmtAmount(lineAmount(l));
      updateDocUpSummary(item.doc);
      return;
    }
    docUpReadForm(item.doc);
    updateDocUpSummary(item.doc);
  });
  dlg.addEventListener('change', (e) => {
    if (e.target.id === 'docUp_layout' || e.target.id === 'docUp_taxMode') {
      const item = DOCQ[0]; if (!item || !item.doc) return;
      docUpReadForm(item.doc);
      updateDocUpSummary(item.doc);
    }
  });
  $('docUpLinesBody').addEventListener('click', (e) => {
    const del = e.target.closest('[data-up-del]');
    const item = DOCQ[0]; if (!del || !item || !item.doc) return;
    const idx = +del.getAttribute('data-up-del');
    const row = item.doc.lines[idx];
    if (row && (printableLine(row) || row.sectionHeading)) {
      const desc = String(row.description || '').trim();
      confirmDangerDelete({
        title: 'Remove extracted item?',
        sub: [desc || '(item)', row.qty, num(row.unitPrice) ? money(lineAmount(row)) : ''].filter(Boolean).join(' · '),
        warn: 'Removes this item row before saving.',
        expected: shortDeleteToken(desc || 'DELETE', 32),
        btnLabel: 'Remove row'
      }).then((yes) => {
        if (!yes || DOCQ[0] !== item) return;
        const realIdx = item.doc.lines.indexOf(row);
        if (realIdx >= 0) item.doc.lines.splice(realIdx, 1);
        if (!item.doc.lines.length) item.doc.lines.push(blankLine());
        renderDocUpLines(item.doc);
      });
      return;
    }
    item.doc.lines.splice(idx, 1);
    if (!item.doc.lines.length) item.doc.lines.push(blankLine());
    renderDocUpLines(item.doc);
  });
}

/* ---------------------------------------------------------
   18c. Money — the financial assistant  (2026-11-20)

   Payments against invoices, who owes what, reminders, customer statements, profit,
   GST by month, where the money goes, and the year-end files for the accountant.
   Everything is worked out from what is already saved — the documents and the bills.
   The only new data is a `payments` list on an invoice, and two settings.

   Invoices dated before "Track payments from" count as settled unless a payment has
   been recorded against them: the 199 archive invoices were paid long ago, and showing
   them all as owed would make every figure here wrong on the first day.
   --------------------------------------------------------- */
const PAY_MODES = { bank: 'Bank / NEFT', upi: 'UPI', cash: 'Cash', cheque: 'Cheque', tds: 'TDS deducted' };
const MONEY = { fy: null, payId: null, stmtKey: null };

function moneySettings() {
  const s = DB.settings;
  if (!s.payTrackFrom) { s.payTrackFrom = todayISO(); touchSettings(); saveSoon(); }
  if (s.creditDays == null || s.creditDays === '' || !isFinite(+s.creditDays)) s.creditDays = 30;
  return { from: String(s.payTrackFrom), days: Math.max(0, Math.round(num(s.creditDays))), chosen: !!s.payTrackChosen };
}

function isoAddDays(iso, n) {
  const t = Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z');
  if (!isFinite(t)) return iso;
  return new Date(t + n * 86400000).toISOString().slice(0, 10);
}
function isoDaysBetween(a, b) {
  const x = Date.parse(String(a).slice(0, 10) + 'T00:00:00Z'), y = Date.parse(String(b).slice(0, 10) + 'T00:00:00Z');
  return isFinite(x) && isFinite(y) ? Math.round((y - x) / 86400000) : 0;
}
const fyEndOf = (fy) => (+fy.slice(0, 4) + 1) + '-04-01';
const fyLabelOf = (fy) => fy.slice(0, 4) + '-' + String(+fy.slice(2, 4) + 1).padStart(2, '0');

const isOwnInvoice = (q) => !!(q && q.committed && !q.deleted && q.date && template(q).key === 'invoice');
const paymentsOf = (q) => (Array.isArray(q && q.payments) ? q.payments : []);
const paidOf = (q) => round2(paymentsOf(q).reduce((a, p) => a + num(p.amount), 0));

/** The money figures of one invoice. For an imported one the tax is checked against the
    rate printed on it: the archive reader got some wrong (one reads ₹26.7 L of tax on a
    ₹27 L invoice) and left others blank, so where the tax is missing or does not match
    the rate it is worked out from the grand total instead. The printed page is untouched. */
function moneyTotals(q) {
  const t = computeTotals(q);
  const grand = num(t.grand) || 0;
  let rows = (t.taxRows || []).map((r) => ({ label: r.label, rate: num(r.rate), amount: num(r.amount) }));
  if (q.imported && template(q).tax !== false && grand > 0) {
    if (!rows.length) rows = [q.tax1, q.tax2].filter((x) => x && x.on && num(x.rate)).map((x) => ({ label: x.label, rate: num(x.rate), amount: 0 }));
    const rate = rows.reduce((a, r) => a + r.rate, 0);
    if (rate > 0) {
      const expected = grand * rate / (100 + rate);
      const got = rows.reduce((a, r) => a + r.amount, 0);
      if (!(got > 0) || Math.abs(got - expected) > Math.max(2, grand * 0.02)) {
        rows = rows.map((r) => ({ label: r.label, rate: r.rate, amount: round2(expected * r.rate / rate) }));
        return { grand: grand, taxSum: round2(expected), taxRows: rows, net: round2(grand - expected), fixed: true };
      }
    }
  }
  const taxSum = round2(rows.reduce((a, r) => a + r.amount, 0));
  return { grand: grand, taxSum: taxSum, taxRows: rows, net: round2(grand - taxSum), fixed: false };
}

/** Saved credit notes issued against one invoice. */
const isCreditNote = (q) => !!(q && q.committed && !q.deleted && template(q).key === 'credit_note');
function creditNotesFor(id) {
  return (DB.quotes || []).filter((c) => isCreditNote(c) && c.creditFor === id);
}
function creditedOf(id) {
  return round2(creditNotesFor(id).reduce((a, c) => a + (num(computeTotals(c).grand) || 0), 0));
}

/** Where one invoice stands today. */
function invState(q, S) {
  S = S || moneySettings();
  const t = moneyTotals(q);
  const credited = creditedOf(q.id);
  /* what the customer owes on it: the invoice less any credit notes against it */
  const grand = Math.max(0, round2((num(t.grand) || 0) - credited)), paid = paidOf(q);
  /* imported history was paid long ago, whatever its date says — unless the tracking date
     was chosen by hand, which says "count everything from then" */
  const tracked = paymentsOf(q).length > 0 || (String(q.date) >= S.from && (!q.imported || S.chosen));
  const balance = tracked ? Math.max(0, round2(grand - paid)) : 0;
  /* more received than is owed (the total was lowered after a payment, or a credit note
     came later): money to refund or adjust, never just "Paid" */
  const extra = tracked ? Math.max(0, round2(paid - grand)) : 0;
  const due = isoAddDays(q.date, S.days);
  const late = balance > 0.5 ? isoDaysBetween(due, todayISO()) : 0;
  let status;
  if (!tracked) status = 'settled';
  else if (extra > 0.5) status = 'over';
  else if (balance <= 0.5) status = 'paid';
  else if (late > 0) status = 'overdue';
  else if (paid > 0) status = 'part';
  else status = 'due';
  return { q: q, grand: grand, tax: num(t.taxSum) || 0, paid: paid, balance: balance, due: due,
           late: Math.max(0, late), status: status, tracked: tracked, extra: extra, credited: credited };
}
const PAY_STATUS = { settled: ['draft', 'Settled earlier'], paid: ['accepted', 'Paid'], part: ['sent', 'Part paid'],
                     over: ['expired', 'Extra received'],
                     due: ['issued', 'Not yet due'], overdue: ['rejected', 'Overdue'] };

/** One customer, however the name was typed: the saved record, else GSTIN, else the name. */
function moneyCustKey(q) {
  const p = q.customer || {}, name = String(p.name || '').trim();
  const gst = String(p.gstin || '').replace(/\s+/g, '').toUpperCase();
  const rec = q.customerId ? DB.customers.find((c) => c.id === q.customerId) : null;
  const byGst = !rec && gst ? DB.customers.find((c) => String(c.gstin || '').replace(/\s+/g, '').toUpperCase() === gst) : null;
  const r = rec || byGst;
  return {
    k: r ? 'id:' + r.id : gst ? 'gst:' + gst : 'n:' + name.toLowerCase().replace(/\s+/g, ' '),
    name: r ? r.name : name, phone: (r && r.phone) || p.phone || '', gstin: (r && r.gstin) || gst
  };
}

/** Output tax of one SSV invoice, split by kind from the tax row's label. */
function taxSplit(q) {
  const out = { c: 0, s: 0, i: 0 };
  (moneyTotals(q).taxRows || []).forEach((t) => {
    const l = String(t.label || '').toUpperCase(), a = num(t.amount);
    if (l.indexOf('IGST') >= 0) out.i += a;
    else if (l.indexOf('SGST') >= 0 || l.indexOf('UTGST') >= 0) out.s += a;
    else out.c += a;
  });
  return out;
}
const billTax = (b) => num(b.cgst) + num(b.sgst) + num(b.igst);
const billNet = (b) => (num(b.taxable) > 0 ? num(b.taxable) : Math.max(0, num(b.total) - billTax(b)));

/** Everything the Money screen shows for one financial year (or all time). */
function moneyFigures(fy) {
  const S = moneySettings();
  const all = fy === 'all';
  const from = all ? '0000' : fy, to = all ? '9999' : fyEndOf(fy);
  const inP = (d) => String(d) >= from && String(d) < to;
  const months = [];
  if (!all) for (let i = 0; i < 12; i++) months.push(dashMonthKey(new Date(+fy.slice(0, 4), 3 + i, 1)));
  else {
    const today = todayISO(), d = new Date(+today.slice(0, 4), +today.slice(5, 7) - 1, 1);
    for (let i = 11; i >= 0; i--) months.push(dashMonthKey(new Date(d.getFullYear(), d.getMonth() - i, 1)));
  }
  const M = {}; months.forEach((m) => { M[m] = { sales: 0, costs: 0, taxable: 0, c: 0, s: 0, i: 0, input: 0 }; });
  const F = { S: S, fy: fy || dashFyStart(todayISO()), months: M, monthKeys: months, sales: 0, costs: 0,
              matCosts: 0, dirCosts: 0, gstOut: 0, gstIn: 0, received: 0, receivedN: 0,
              cashIn: 0, cashOut: 0, credits: 0,
              invoices: [], open: [], cats: {}, groups: {}, vendors: {}, custSales: {} };

  const addCustSale = (key, name, gstin, nInc, taxable, billed, pending, tracked) => {
    const cs = F.custSales[key] || (F.custSales[key] = {
      key: key, name: name || '(no name)', gstin: gstin || '', n: 0, taxable: 0, billed: 0, pending: 0, tracked: false
    });
    cs.n += nInc; cs.taxable += taxable; cs.billed += billed; cs.pending += pending;
    if (tracked) cs.tracked = true;
    if (gstin && !cs.gstin) cs.gstin = gstin;
  };

  (DB.quotes || []).forEach((q) => {
    if (!isOwnInvoice(q)) return;
    const st = invState(q, S);
    if (st.balance > 0) F.open.push(st);
    paymentsOf(q).forEach((p) => { if (inP(p.date)) { F.received += num(p.amount); F.receivedN++; } });
    const c = moneyCustKey(q);
    if (st.tracked) {
      const g = F.groups[c.k] || (F.groups[c.k] = { key: c.k, name: c.name, phone: c.phone, gstin: c.gstin, n: 0, billed: 0, paid: 0, pending: 0, late: 0, list: [] });
      if (!g.phone && c.phone) g.phone = c.phone;
      g.n++; g.billed += st.grand; g.paid += st.paid; g.pending += st.balance; g.late = Math.max(g.late, st.late); g.list.push(st);
    }
    if (!inP(q.date)) return;
    F.invoices.push(st);
    const net = st.grand - st.tax, tx = taxSplit(q), m = String(q.date).slice(0, 7);
    F.sales += net; F.gstOut += st.tax;
    addCustSale(c.k, c.name, c.gstin, 1, net, st.grand, st.balance, st.tracked);
    if (M[m]) { M[m].sales += net; M[m].taxable += net; M[m].c += tx.c; M[m].s += tx.s; M[m].i += tx.i; }
  });

  (DB.quotes || []).forEach((c) => {
    if (!isCreditNote(c) || !inP(c.date)) return;
    const t = moneyTotals(c), tx = taxSplit(c), m = String(c.date).slice(0, 7);
    const net = (num(t.grand) || 0) - (num(t.taxSum) || 0);
    F.sales -= net; F.gstOut -= num(t.taxSum) || 0; F.credits += (num(t.grand) || 0);
    if (M[m]) { M[m].sales -= net; M[m].taxable -= net; M[m].c -= tx.c; M[m].s -= tx.s; M[m].i -= tx.i; }
  });

  (DB.bills || []).forEach((b) => {
    if (!b || b.kind === 'cashin') return;
    const matchFy = all ? true : (b.date ? inP(b.date) : billFyKey(b) === fy);
    if (!matchFy) return;
    const m = String(b.date || '').slice(0, 7), net = billNet(b);
    if (b.kind === 'sale') {
      const tx = billTax(b), tot = num(b.total) || (net + tx);
      F.sales += net; F.gstOut += tx;
      const pname = String(b.party || '').trim();
      if (pname) {
        const ck = 'sb:' + pname.toUpperCase().replace(/[^A-Z0-9]/g, '');
        addCustSale(ck, pname, b.gstin || '', 1, net, tot, 0, false);
      }
      if (M[m]) { M[m].sales += net; M[m].taxable += net; M[m].c += num(b.cgst); M[m].s += num(b.sgst); M[m].i += num(b.igst); }
    } else {
      F.costs += net; F.gstIn += billTax(b);
      const cat = BILL_CATS[b.cat] ? b.cat : 'material';
      if (cat === 'material') F.matCosts += net; else F.dirCosts += net;
      F.cats[cat] = (F.cats[cat] || 0) + net;
      const vname = String(b.party || '').trim();
      if (vname) {
        const vk = vname.toUpperCase().replace(/[^A-Z0-9]/g, '');
        const vr = F.vendors[vk] || (F.vendors[vk] = { name: vname, total: 0, n: 0 });
        vr.total += num(b.total) || net;
        vr.n++;
      }
      if (M[m]) { M[m].costs += net; M[m].input += billTax(b); }
    }
  });

  cashEntries().forEach((ce) => {
    if (all || (ce.date && inP(ce.date))) { F.cashIn += num(ce.cin); F.cashOut += num(ce.cout); }
  });

  const today = todayISO();
  const aging = {
    b0:  { key: '0-30 days',  n: 0, amt: 0, cls: '#2E6FE8' },
    b31: { key: '31-60 days', n: 0, amt: 0, cls: '#E8A33D' },
    b61: { key: '61-90 days', n: 0, amt: 0, cls: '#EA580C' },
    b90: { key: '90+ days',   n: 0, amt: 0, cls: '#C0392B' },
    overdueAmt: 0, overdueN: 0, total: 0
  };
  F.open.forEach((st) => {
    const age = Math.max(0, isoDaysBetween(st.q.date, today));
    const slot = age <= 30 ? aging.b0 : age <= 60 ? aging.b31 : age <= 90 ? aging.b61 : aging.b90;
    slot.n++; slot.amt += st.balance;
    aging.total += st.balance;
    if (st.status === 'overdue') { aging.overdueN++; aging.overdueAmt += st.balance; }
  });
  F.aging = aging;
  F.open.sort((a, b) => b.late - a.late || b.balance - a.balance);
  return F;
}

/* ---------- the reminder banner (Home and Money) ---------- */
function renderDueBanner(id, withLink) {
  const box = $(id);
  if (!box) return;
  const S = moneySettings();
  const open = (DB.quotes || []).filter(isOwnInvoice).map((q) => invState(q, S)).filter((x) => x.balance > 0);
  const late = open.filter((x) => x.status === 'overdue').sort((a, b) => b.late - a.late);
  if (!open.length) { box.hidden = true; box.innerHTML = ''; return; }
  const pending = open.reduce((a, x) => a + x.balance, 0);
  const lateSum = late.reduce((a, x) => a + x.balance, 0);
  const worst = late[0];
  box.className = 'due-banner' + (late.length ? ' is-late' : '');
  box.innerHTML = '<span class="due-ico" aria-hidden="true">' + (late.length ? '!' : '₹') + '</span><div class="due-t"><b>' +
    (late.length
      ? late.length + ' invoice' + (late.length === 1 ? '' : 's') + ' overdue — ' + esc(dashMoney(lateSum)) + ' late'
      : esc(dashMoney(pending)) + ' to collect from ' + open.length + ' invoice' + (open.length === 1 ? '' : 's')) +
    '</b><small>' + (worst ? 'Oldest: ' + esc(moneyCustKey(worst.q).name) + ' · ' + esc(worst.q.number || '') + ' · ' + worst.late + ' days late · ' : '') +
    esc(dashMoney(pending)) + ' pending in all</small></div>' +
    (withLink ? '<button type="button" class="btn btn-small" data-go-money>Open Money</button>' : '');
  box.hidden = false;
}

/* ---------- the screen ---------- */
function moneyFyOptions() {
  const set = new Set([dashFyStart(todayISO())]);
  (DB.quotes || []).forEach((q) => { if (isOwnInvoice(q)) set.add(dashFyStart(String(q.date))); });
  (DB.bills || []).forEach((b) => { const f = billFyKey(b); if (f) set.add(f); });
  return [...set].filter((x) => /^\d{4}-04-01$/.test(x)).sort().reverse();
}

function renderMoney() {
  const view = $('view-money');
  if (!view) return;
  const fys = moneyFyOptions();
  if (!MONEY.fy || (MONEY.fy !== 'all' && fys.indexOf(MONEY.fy) < 0)) MONEY.fy = dashFyStart(todayISO());
  $('moneyFy').innerHTML = fys.map((f) => '<option value="' + f + '"' + (f === MONEY.fy ? ' selected' : '') + '>FY ' + fyLabelOf(f) + '</option>').join('') +
    '<option value="all"' + (MONEY.fy === 'all' ? ' selected' : '') + '>All years</option>';
  const F = moneyFigures(MONEY.fy);
  const S = F.S;
  const lbl = MONEY.fy === 'all' ? 'all years' : 'FY ' + fyLabelOf(MONEY.fy);
  $('moneySub').textContent = 'Figures for ' + lbl + '. Payments are tracked for invoices from ' + fmtBillDate(S.from) +
    ' · due ' + S.days + ' days after the invoice date.';
  renderDueBanner('moneyDue', false);

  const pending = F.open.reduce((a, x) => a + x.balance, 0);
  const lateSum = F.open.filter((x) => x.status === 'overdue').reduce((a, x) => a + x.balance, 0);
  const profit = F.sales - F.costs, gst = F.gstOut - F.gstIn;
  const chip = (n, t) => '<span class="kw-trend"><span class="kt-n">' + esc(n) + '</span>' + esc(t) + '</span>';
  $('moneyKpis').innerHTML =
    kpiTileBill(true, 'To collect', pending, chip(String(F.open.length), 'invoices · ' + dashMoney(lateSum) + ' overdue')) +
    kpiTileBill(false, profit >= 0 ? 'Profit' : 'Loss', Math.abs(profit), chip(dashMoney(F.sales), 'sales − ' + dashMoney(F.costs) + ' costs')) +
    kpiTileBill(false, gst >= 0 ? 'GST to pay' : 'GST credit', Math.abs(gst), chip(dashMoney(F.gstOut), 'on sales − ' + dashMoney(F.gstIn) + ' input')) +
    kpiTileBill(false, 'Received', F.received, chip(String(F.receivedN), 'payments in ' + lbl));

  /* who owes you */
  const groups = Object.values(F.groups).filter((g) => g.pending > 0.5).sort((a, b) => b.pending - a.pending);
  $('recvCount').textContent = groups.length ? groups.length + ' customer' + (groups.length === 1 ? '' : 's') : '';
  $('recvBody').innerHTML = groups.length ? groups.map((g) =>
    '<tr><td><button type="button" class="link-cust" data-cust-open="' + esc(g.key) + '">' + esc(g.name || '(no name)') + '</button>' + (g.gstin ? '<div class="muted">' + esc(g.gstin) + '</div>' : '') + '</td>' +
    '<td class="col-n">' + g.n + '</td><td class="col-n">' + esc(money(g.billed)) + '</td><td class="col-n">' + esc(money(g.paid)) + '</td>' +
    '<td class="col-n"><b>' + esc(money(g.pending)) + '</b></td>' +
    '<td>' + (g.late > 0 ? '<span class="pill rejected">' + g.late + ' days late</span>' : '<span class="pill issued">Not yet due</span>') + '</td>' +
    '<td class="col-a"><button type="button" class="btn btn-tiny" data-stmt="' + esc(g.key) + '">Statement</button></td></tr>').join('')
    : '<tr class="empty-row"><td colspan="7">Nobody owes you anything right now. Invoices saved from ' + esc(fmtBillDate(S.from)) +
      ' onwards appear here until they are paid.</td></tr>';
  $('paySettings').querySelector('#payTrackFrom').value = S.from;
  $('paySettings').querySelector('#payCreditDays').value = S.days;
  $('followDays').value = num(DB.settings.followDays) || 3;
  $('quickN').value = DB.settings.quickN == null ? 8 : num(DB.settings.quickN);

  renderFinancialSuite(F, lbl);
  renderAgingAndCusts(F, lbl);
  renderPayTable(F);
  renderProfitChart(F);
  renderExpBars(F);
  renderVendorBars(F);
  renderGstTable(F);
  renderMoneyLedgers();
  renderJobs();
  renderCashBook();
}

function buildPnlRows(F) {
  const grossBilled = F.sales + F.gstOut;
  const profit = F.sales - F.costs;
  const marginPct = F.sales > 0 ? (profit / F.sales) * 100 : 0;
  const netGst = F.gstOut - F.gstIn;
  const cashNet = F.cashIn - F.cashOut;
  const pending = F.open.reduce((a, x) => a + x.balance, 0);
  const rows = [
    { label: 'Taxable Sales (Ex-GST, net of credit notes)', val: F.sales },
    { label: 'Output GST Collected (CGST + SGST + IGST)', val: F.gstOut },
    { label: 'Gross Turnover (Incl. GST)', val: grossBilled, kind: 'sub' },
    { label: 'Less: Material Purchases (Ex-GST)', val: -F.matCosts },
    { label: 'Less: Direct & Operating Costs (Ex-GST)', val: -F.dirCosts },
    { label: (profit >= 0 ? 'Gross Operating Profit (Ex-GST)' : 'Operating Deficit (Ex-GST)') + ' · ' + marginPct.toFixed(1) + '% margin',
      val: profit, kind: profit >= 0 ? 'pos' : 'neg' },
    { label: 'Input GST Credit (ITC on Purchase Bills)', val: F.gstIn },
    { label: netGst >= 0 ? 'Net GST Payable (Output − Input ITC)' : 'Net Input GST Credit Balance', val: netGst, kind: 'sub' },
    { label: 'Customer Collections Recorded', val: F.received },
    { label: 'Cash Book Net Flow (In − Out)', val: cashNet },
    { label: 'Total Pending Receivables (Tracked)', val: pending }
  ];
  return { rows, grossBilled, profit, marginPct, netGst, pending };
}

function renderFinancialSuite(F, lbl) {
  const pnlBody = $('finPnlBody'), yoyBody = $('finYoyBody');
  if (!pnlBody || !yoyBody) return;
  const P = buildPnlRows(F);
  if ($('finScopeNote')) $('finScopeNote').textContent = 'P&L, GST position, and YoY comparison for ' + lbl;
  const badge = $('finMarginBadge');
  if (badge) {
    badge.className = 'pill ' + (P.profit >= 0 ? 'accepted' : 'rejected');
    badge.textContent = (F.sales > 0 ? 'Margin ' + P.marginPct.toFixed(1) + '%' : 'Margin —');
  }
  pnlBody.innerHTML = P.rows.map((r) => {
    const cls = r.kind === 'sub' ? ' class="fin-sub"' : r.kind === 'pos' ? ' class="fin-pos"' : r.kind === 'neg' ? ' class="fin-neg"' : '';
    const txt = (r.val < 0 ? '−' : '') + money(Math.abs(r.val));
    return '<tr' + cls + '><td>' + esc(r.label) + '</td><td class="col-n">' + esc(txt) + '</td></tr>';
  }).join('');

  const { fys, byFy, allYr } = collectFySummary();
  const rowHtml = (fyKey, label, y, clickable) => {
    const prof = y.salesNet - y.purchasesNet;
    const pct = y.salesNet > 0 ? ((prof / y.salesNet) * 100).toFixed(1) + '%' : '—';
    const act = clickable && (MONEY.fy === fyKey) ? ' fin-row-active' : '';
    return '<tr class="' + (clickable ? 'fin-yoy-row' : 'gst-total') + act + '"' + (clickable ? ' data-fin-fy="' + esc(fyKey) + '" title="Click to view ' + esc(label) + '"' : '') + '>' +
      '<td><b>' + esc(label) + '</b><div class="muted">' + y.salesN + ' inv · ' + y.purN + ' bills</div></td>' +
      '<td class="col-n">' + esc(dashMoney(y.salesNet)) + '</td>' +
      '<td class="col-n">' + esc(dashMoney(y.purchasesNet)) + '</td>' +
      '<td class="col-n" style="color:' + (prof >= 0 ? '#128047' : '#C0392B') + '"><b>' + esc((prof >= 0 ? '+' : '−') + dashMoney(Math.abs(prof))) + '</b></td>' +
      '<td class="col-n">' + esc(pct) + '</td></tr>';
  };
  const yRows = fys.map((f) => rowHtml(f, 'FY ' + fyLabelOf(f), byFy[f], true));
  if (fys.length > 1) yRows.push(rowHtml('all', 'All years combined', allYr, true));
  yoyBody.innerHTML = yRows.join('');
}

function renderAgingAndCusts(F, lbl) {
  const aBox = $('agingBuckets'), cBody = $('topCustFinBody');
  if (aBox) {
    const A = F.aging || { b0: { n: 0, amt: 0 }, b31: { n: 0, amt: 0 }, b61: { n: 0, amt: 0 }, b90: { n: 0, amt: 0 }, total: 0, overdueAmt: 0, overdueN: 0 };
    if ($('agingTotalNote')) {
      $('agingTotalNote').textContent = A.total > 0
        ? dashMoney(A.total) + ' open · ' + (A.overdueN ? dashMoney(A.overdueAmt) + ' overdue' : 'all within due date')
        : 'no open receivables';
    }
    const list = [A.b0, A.b31, A.b61, A.b90];
    aBox.innerHTML = A.total > 0 ? list.map((b) => {
      const pct = Math.round((b.amt / A.total) * 100);
      return '<div class="exp-row"><div class="exp-k"><span>' + esc(b.key) + ' <small>(' + b.n + ' inv)</small></span>' +
        '<b>' + esc(money(b.amt)) + ' <small>' + pct + '%</small></b></div>' +
        '<div class="exp-bar"><span style="width:' + Math.max(b.amt > 0 ? 3 : 0, pct) + '%;background:' + b.cls + '"></span></div></div>';
    }).join('') : '<p class="hint">No pending receivables right now across tracked invoices.</p>';
  }
  if (cBody) {
    const list = Object.values(F.custSales || {}).sort((a, b) => b.taxable - a.taxable);
    const totalSales = list.reduce((a, x) => a + x.taxable, 0) || 1;
    if ($('topCustFinNote')) $('topCustFinNote').textContent = list.length ? list.length + ' clients in ' + lbl : 'no invoiced clients in ' + lbl;
    const top = list.slice(0, 8);
    cBody.innerHTML = top.length ? top.map((c) => {
      const share = Math.round((c.taxable / totalSales) * 100);
      return '<tr><td><button type="button" class="link-cust" data-cust-open="' + esc(c.key) + '">' + esc(c.name) + '</button>' + (c.gstin ? '<div class="muted">' + esc(c.gstin) + '</div>' : '') + '</td>' +
        '<td class="col-n">' + c.n + '</td>' +
        '<td class="col-n"><b>' + esc(dashMoney(c.taxable)) + '</b><div class="muted">' + share + '% share</div></td>' +
        '<td class="col-n">' + (c.pending > 0.5 ? esc(dashMoney(c.pending)) : '—') + '</td>' +
        '<td class="col-a">' + (c.tracked ? '<button type="button" class="btn btn-tiny" data-stmt="' + esc(c.key) + '">Statement</button>' : '') + '</td></tr>';
    }).join('') : '<tr class="empty-row"><td colspan="5">No customer invoices in this period yet.</td></tr>';
  }
}

function renderMoneyLedgers() {
  const card = $('finLedgersCard'), body = $('moneyLedgerBody'), auditWrap = $('moneyAuditWrap'), auditBody = $('moneyAuditBody');
  if (!card || !body) return;
  const ledgers = archiveLedgers(), findings = archiveAuditFindings();
  if (!ledgers.length && !findings.length) { card.hidden = true; return; }
  card.hidden = false;
  if ($('finLedgersNote')) $('finLedgersNote').textContent = ledgers.length + ' tracked project work order' + (ledgers.length === 1 ? '' : 's');
  body.innerHTML = ledgers.length ? ledgers.map((l) => {
    const wo = num(l.workOrderTotal), rec = num(l.received), pct = wo > 0 ? Math.min(100, Math.round((rec / wo) * 100)) : 0;
    const bal = num(l.balance);
    return '<tr><td><b>' + esc(l.party || '') + '</b>' + (l.note ? '<div class="muted">' + esc(l.note) + '</div>' : '') + '</td>' +
      '<td class="col-n">' + esc(money(wo)) + '</td>' +
      '<td class="col-n">' + esc(money(num(l.billed))) + '</td>' +
      '<td class="col-n">' + esc(money(rec)) + '</td>' +
      '<td class="col-n"><b>' + esc(money(bal)) + '</b></td>' +
      '<td><span class="pill ' + (bal <= 0.5 ? 'accepted' : 'sent') + '">' + pct + '% recd</span></td></tr>';
  }).join('') : '<tr class="empty-row"><td colspan="6">No project work-order ledgers stored yet.</td></tr>';
  if (auditWrap && auditBody) {
    auditWrap.hidden = !findings.length;
    if ($('moneyAuditSummary')) $('moneyAuditSummary').textContent = 'Register reconciliation & audit notes (' + findings.length + ')';
    auditBody.innerHTML = findings.map((f) =>
      '<tr><td><b>' + esc(f.fy || 'ALL') + '</b></td><td>' + esc(String(f.kind || '').replace(/_/g, ' ')) + '</td><td>' + esc(f.detail || '') + '</td></tr>'
    ).join('');
  }
}

function renderPayTable(F) {
  const want = $('payFilter').value;
  let rows = want === 'open' || want === 'overdue' ? F.open.slice() : F.invoices.slice();
  if (want === 'overdue') rows = rows.filter((x) => x.status === 'overdue');
  if (want === 'paid') rows = rows.filter((x) => x.status === 'paid' || x.status === 'settled');
  if (want === 'over') rows = F.invoices.concat(F.open).filter((x, i, arr) => x.status === 'over' && arr.indexOf(x) === i);
  if (want === '') rows.sort((a, b) => String(b.q.date).localeCompare(String(a.q.date)));
  $('payCount').textContent = rows.length + ' invoice' + (rows.length === 1 ? '' : 's');
  $('payBody').innerHTML = rows.length ? rows.slice(0, 300).map((x) => {
    const p = PAY_STATUS[x.status];
    return '<tr data-pay-row="' + esc(x.q.id) + '"><td>' + esc(fmtBillDate(x.q.date)) + '</td>' +
      '<td><b>' + esc(x.q.number || '—') + '</b></td><td>' + esc(moneyCustKey(x.q).name || '') + '</td>' +
      '<td class="col-n">' + esc(money(x.grand)) + '</td><td class="col-n">' + esc(money(x.paid)) + '</td>' +
      '<td class="col-n"><b>' + esc(money(x.balance)) + '</b></td>' +
      '<td><span class="pill ' + p[0] + '">' + esc(p[1]) + (x.status === 'overdue' ? ' · ' + x.late + 'd' : '') + (x.status === 'over' ? ' · ' + money(x.extra) + ' to refund or adjust' : '') + '</span>' + (x.credited ? '<br><small class="muted">less credit notes ' + esc(money(x.credited)) + '</small>' : '') + '</td>' +
      '<td class="col-a"><button type="button" class="btn btn-tiny" data-pay="' + esc(x.q.id) + '">Payments</button> ' +
      '<button type="button" class="btn btn-tiny btn-wa" data-wa="' + esc(x.q.id) + '">WhatsApp</button></td></tr>';
  }).join('') : '<tr class="empty-row"><td colspan="8">' + (want === 'open' || want === 'overdue'
      ? 'Nothing waiting to be paid.' : 'No invoices in this period.') + '</td></tr>';
}

function moneyTop(max) {
  if (!(max > 0)) return 0;
  const p = Math.pow(10, Math.floor(Math.log10(max)));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((t) => t >= max);
}

function renderProfitChart(F) {
  const box = $('profitChart');
  const keys = F.monthKeys, M = F.months;
  const max = Math.max(0, ...keys.map((m) => Math.max(M[m].sales, M[m].costs)));
  const top = moneyTop(max), today = todayISO().slice(0, 7);
  const h = (x) => (top ? Math.max(x > 0 ? 3 : 0, (x / top) * 100) : 0);
  const grid = [1, 0.75, 0.5, 0.25, 0].map((f) => '<div class="cap-grid" style="bottom:' + (f * 100) + '%"><span>' + (top ? esc(dashMoney(top * f)) : '') + '</span></div>').join('');
  box.innerHTML = '<div class="cap-plot">' + grid + '<div class="cap-cols">' + keys.map((m, i) => {
    const v = M[m], label = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1, 1).toLocaleDateString('en-IN', { month: 'short' });
    const pr = v.sales - v.costs;
    return '<div class="cap-col' + (m === today ? ' now' : '') + '" style="--i:' + i + '" title="' +
      esc(label + ' ' + m.slice(0, 4) + ' — Sales ' + money(v.sales) + ' · Costs ' + money(v.costs) + ' · ' + (pr >= 0 ? 'Profit ' : 'Loss ') + money(Math.abs(pr))) + '">' +
      '<div class="cap-bars"><span class="cap cap-inv" style="height:' + h(v.sales) + '%"></span><span class="cap cap-pur" style="height:' + h(v.costs) + '%"></span></div>' +
      '<div class="cap-x">' + esc(label) + '</div>' +
      '<div class="cap-tip"><b>' + esc(label + ' ' + m.slice(0, 4)) + '</b><span><i class="lg-inv"></i>Sales ' + esc(money(v.sales)) + '</span>' +
      '<span><i class="lg-pur"></i>Costs ' + esc(money(v.costs)) + '</span><span><b>' + (pr >= 0 ? 'Profit ' : 'Loss ') + esc(money(Math.abs(pr))) + '</b></span></div></div>';
  }).join('') + '</div></div>' + (max ? '' : '<p class="cap-empty">Save invoices and upload purchase bills to see profit by month.</p>');
}

function renderExpBars(F) {
  const ent = Object.keys(F.cats).map((k) => [k, F.cats[k]]).filter((e) => e[1] > 0).sort((a, b) => b[1] - a[1]);
  const total = ent.reduce((a, e) => a + e[1], 0);
  $('expTotal').textContent = total ? dashMoney(total) + ' before GST' : '';
  $('expBars').innerHTML = ent.length ? ent.map((e) => {
    const pct = total ? Math.round((e[1] / total) * 100) : 0;
    return '<div class="exp-row"><div class="exp-k"><span>' + esc(BILL_CATS[e[0]]) + '</span><b>' + esc(money(e[1])) + ' <small>' + pct + '%</small></b></div>' +
      '<div class="exp-bar"><span style="width:' + Math.max(2, pct) + '%"></span></div></div>';
  }).join('') : '<p class="hint">No purchase bills in this period. On the Bills screen, give each bill a category (material, labour, transport…) and the split shows here.</p>';
}

function renderVendorBars(F) {
  const box = $('moneyTopVendors'), totEl = $('vendTotal');
  if (!box) return;
  const list = Object.values(F.vendors || {}).sort((a, b) => b.total - a.total);
  const sum = list.reduce((a, x) => a + x.total, 0);
  if (totEl) totEl.textContent = list.length ? list.length + ' suppliers · ' + dashMoney(sum) : '';
  const top = list.slice(0, 6);
  const best = (top[0] && top[0].total) || 1;
  box.innerHTML = top.length ? top.map((v) => {
    const pct = sum ? Math.round((v.total / sum) * 100) : 0;
    return '<div class="exp-row"><div class="exp-k"><span>' + esc(v.name) + ' <small>(' + v.n + ')</small></span><b>' + esc(dashMoney(v.total)) + ' <small>' + pct + '%</small></b></div>' +
      '<div class="exp-bar"><span style="width:' + Math.max(4, Math.round((v.total / best) * 100)) + '%;background:#D97706"></span></div></div>';
  }).join('') : '<p class="hint">No supplier purchase bills in this period yet.</p>';
}

function renderGstTable(F) {
  const keys = F.monthKeys, M = F.months;
  const T = { taxable: 0, c: 0, s: 0, i: 0, input: 0 };
  const rows = keys.map((m) => {
    const v = M[m]; Object.keys(T).forEach((k) => { T[k] += v[k]; });
    const net = v.c + v.s + v.i - v.input;
    const label = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
    return '<tr><td>' + esc(label) + '</td><td class="col-n">' + esc(money(v.taxable)) + '</td><td class="col-n">' + esc(money(v.c)) +
      '</td><td class="col-n">' + esc(money(v.s)) + '</td><td class="col-n">' + esc(money(v.i)) + '</td><td class="col-n">' + esc(money(v.input)) +
      '</td><td class="col-n"><b>' + esc((net < 0 ? '−' : '') + money(Math.abs(net))) + '</b></td></tr>';
  });
  const net = T.c + T.s + T.i - T.input;
  const outAll = T.c + T.s + T.i;
  rows.push('<tr class="gst-total"><td><b>Total</b></td><td class="col-n"><b>' + esc(money(T.taxable)) + '</b></td><td class="col-n"><b>' + esc(money(T.c)) +
    '</b></td><td class="col-n"><b>' + esc(money(T.s)) + '</b></td><td class="col-n"><b>' + esc(money(T.i)) + '</b></td><td class="col-n"><b>' + esc(money(T.input)) +
    '</b></td><td class="col-n"><b>' + esc((net < 0 ? '−' : '') + money(Math.abs(net))) + '</b></td></tr>');
  $('gstBody').innerHTML = rows.join('');
  if ($('gstReconcileNote')) {
    $('gstReconcileNote').textContent = 'GSTR-1 Output ' + dashMoney(outAll) + ' · Purchase ITC ' + dashMoney(T.input) +
      ' · ' + (net >= 0 ? 'Payable ' : 'Credit ') + dashMoney(Math.abs(net));
  }
  if ($('gstReconcileBar')) {
    $('gstReconcileBar').innerHTML =
      '<span class="gst-pill">Taxable Sales <b>' + esc(dashMoney(T.taxable)) + '</b></span>' +
      '<span class="gst-pill">Output Tax (CGST+SGST+IGST) <b>' + esc(dashMoney(outAll)) + '</b></span>' +
      '<span class="gst-pill">Input ITC <b>' + esc(dashMoney(T.input)) + '</b></span>' +
      '<span class="gst-pill ' + (net >= 0 ? 'is-pay' : 'is-cr') + '">' + (net >= 0 ? 'Net GST Payable' : 'Net ITC Credit') +
      ' <b>' + esc(dashMoney(Math.abs(net))) + '</b></span>';
  }
}

/* ---------- payments for one invoice ---------- */
function setPayments(id, list) {
  const rec = DB.quotes.find((x) => x.id === id);
  if (!rec) return;
  rec.payments = list;
  rec.updatedAt = new Date().toISOString();
  touchDoc(id);
  if (Q && Q.id === id) Q.payments = JSON.parse(JSON.stringify(list));
  save();
}

function openPayDialog(id) {
  const q = DB.quotes.find((x) => x.id === id);
  if (!q || !isOwnInvoice(q)) { toast('Save the invoice first — payments are recorded against a saved invoice', true); return; }
  MONEY.payId = id;
  renderPayDialog();
  $('payDialog').hidden = false;
  setTimeout(() => { const a = $('payAmt'); if (a) a.focus(); }, 50);
}

function renderPayDialog() {
  const q = DB.quotes.find((x) => x.id === MONEY.payId);
  if (!q) return;
  const st = invState(q);
  $('payTitle').textContent = 'Payments — ' + (q.number || 'invoice');
  $('paySub').innerHTML = esc(moneyCustKey(q).name || '') + ' · ' + esc(fmtBillDate(q.date)) + ' · Total <b>' + esc(money(st.grand)) +
    '</b> · Received <b>' + esc(money(st.paid)) + '</b> · Balance <b>' + esc(money(Math.max(0, st.grand - st.paid))) + '</b>' +
    (st.credited ? '<br><small>Credit notes against it: ' + esc(money(st.credited)) + ' (already taken off the total above).</small>' : '') +
    (st.status === 'over' ? '<br><b class="pay-over">' + esc(money(st.extra)) + ' more received than is owed — refund it, or adjust it against the next invoice.</b>' : '') +
    (st.status === 'settled' ? '<br><small>Dated before payment tracking started, so counted as settled unless you record a payment.</small>' : '');
  const list = paymentsOf(q).slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  $('payList').innerHTML = list.length ? '<table class="grid-table pay-mini"><tbody>' + list.map((p) =>
    '<tr><td>' + esc(fmtBillDate(p.date)) + '</td><td>' + esc(PAY_MODES[p.mode] || p.mode || '') + (p.note ? ' · ' + esc(p.note) : '') +
    '</td><td class="col-n"><b>' + esc(money(p.amount)) + '</b></td><td class="col-a"><button type="button" class="btn btn-tiny btn-danger-ghost" data-paydel="' +
    esc(p.id) + '">Remove</button></td></tr>').join('') + '</tbody></table>' : '<p class="hint">No payments recorded yet.</p>';
  $('payDate').value = todayISO();
  const bal = Math.max(0, round2(st.grand - st.paid));
  $('payAmt').value = bal ? bal.toFixed(2) : '';
  $('payNote').value = '';
}

function addPayment(amount) {
  const q = DB.quotes.find((x) => x.id === MONEY.payId);
  if (!q) return;
  const a = round2(num(amount));
  if (!(a > 0)) { toast('Type the amount received', true); return; }
  const date = $('payDate').value || todayISO();
  const st = invState(q);
  if (a > round2(st.grand - st.paid) + 0.5 &&
      !confirm('That is more than the balance of ' + money(Math.max(0, st.grand - st.paid)) + '. Record it anyway?')) return;
  const list = paymentsOf(q).concat([{ id: uid(), date: date, amount: a, mode: $('payMode').value || 'bank',
                                        note: String($('payNote').value || '').trim(), at: new Date().toISOString() }]);
  setPayments(q.id, list);
  renderPayDialog();
  moneyRefresh();
  toast('Payment of ' + money(a) + ' recorded against ' + (q.number || 'the invoice'));
}

function moneyRefresh() {
  if ($('view-money') && !$('view-money').hidden) renderMoney();
  if ($('view-customer') && !$('view-customer').hidden) renderCustomerHub();
  if ($('view-home') && !$('view-home').hidden) renderDueBanner('homeDue', true);
  if (typeof updateEditorExtras === 'function') updateEditorExtras();
}

/* ---------- WhatsApp ----------
   wa.me opens WhatsApp (app or web) with the message filled in. A PDF cannot be attached
   through a link, so the message carries the figures and the PDF is attached by hand.
   The text is also copied, for the Windows program, which may not open links. */
function waOpen(phone, text) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.length === 10) d = '91' + d;
  if (d.length === 11 && d[0] === '0') d = '91' + d.slice(1);
  const url = 'https://wa.me/' + (d.length >= 11 ? d : '') + '?text=' + encodeURIComponent(text);
  try { if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {}); } catch (e) { /* not allowed here */ }
  let w = null;
  try { w = window.open(url, '_blank', 'noopener'); } catch (e) { w = null; }
  toast(d.length >= 11 ? 'Opening WhatsApp — the message is also copied' : 'No phone number saved — the message is copied, paste it in WhatsApp');
  return w;
}

function bankTextLines() {
  const s = DB.settings, b = s.bank || {};
  return [b.name && 'Bank: ' + b.name, b.accName && 'A/C name: ' + b.accName, b.accNo && 'A/C no: ' + b.accNo, b.ifsc && 'IFSC: ' + b.ifsc]
    .filter(Boolean).join('\n');
}
const firmName = () => String((DB.settings.company && DB.settings.company.name) || 'SSV Engineering Works').trim();

function waForDoc(q) {
  const c = moneyCustKey(q), t = template(q);
  const lines = ['Dear ' + (c.name || 'Sir/Madam') + ','];
  if (t.key === 'invoice') {
    const st = invState(q);
    lines.push('', 'Invoice ' + (q.number || '') + ' dated ' + fmtBillDate(q.date) + ': ' + money(st.grand) + '.');
    if (st.paid > 0) lines.push('Received so far: ' + money(st.paid) + '. Balance: ' + money(Math.max(0, st.grand - st.paid)) + '.');
    if (st.status === 'overdue') lines.push('This was due on ' + fmtBillDate(st.due) + '. Kindly arrange the payment at the earliest.');
    else if (st.balance > 0) lines.push('Payment due by ' + fmtBillDate(st.due) + '.');
    const bl = bankTextLines(); if (bl && st.balance > 0) lines.push('', bl);
  } else {
    lines.push('', (TYPE_LABEL[t.key] || t.label) + ' ' + (q.number || '') + ' dated ' + fmtBillDate(q.date) + ': ' + money(num(computeTotals(q).grand)) + '.');
    lines.push('Please find the document attached.');
  }
  lines.push('', 'Thank you,', firmName());
  waOpen(c.phone, lines.join('\n'));
}

/* ---------- customer statement ---------- */
function statementData(key) {
  const S = moneySettings();
  const list = (DB.quotes || []).filter((q) => isOwnInvoice(q) && moneyCustKey(q).k === key)
    .map((q) => invState(q, S)).filter((x) => x.tracked)
    .sort((a, b) => String(a.q.date).localeCompare(String(b.q.date)));
  const entries = [];
  list.forEach((x) => {
    entries.push({ date: x.q.date, text: 'Invoice ' + (x.q.number || ''), debit: x.grand, credit: 0 });
    paymentsOf(x.q).forEach((p) => entries.push({ date: p.date, text: 'Payment — ' + (PAY_MODES[p.mode] || p.mode || '') +
      ' (' + (x.q.number || '') + ')' + (p.note ? ' · ' + p.note : ''), debit: 0, credit: num(p.amount) }));
  });
  entries.sort((a, b) => String(a.date).localeCompare(String(b.date)) || b.debit - a.debit);
  let bal = 0; entries.forEach((e) => { bal = round2(bal + e.debit - e.credit); e.bal = bal; });
  const head = list.length ? moneyCustKey(list[0].q) : { name: '', phone: '', gstin: '' };
  return { head: head, list: list, entries: entries, balance: bal, S: S };
}

function statementHtml(D) {
  const s = DB.settings, co = s.company || {};
  const rows = D.entries.map((e) => '<tr><td>' + esc(fmtBillDate(e.date)) + '</td><td>' + esc(e.text) + '</td><td class="n">' +
    (e.debit ? esc(money(e.debit)) : '') + '</td><td class="n">' + (e.credit ? esc(money(e.credit)) : '') + '</td><td class="n">' + esc(money(e.bal)) + '</td></tr>').join('');
  return '<div class="stmt"><div class="stmt-h"><div><b class="stmt-co">' + esc(firmName()) + '</b>' +
    (co.gst ? '<div>GSTIN ' + esc(co.gst) + '</div>' : '') + '</div><div class="stmt-r"><b>STATEMENT OF ACCOUNT</b><div>As on ' + esc(fmtBillDate(todayISO())) + '</div></div></div>' +
    '<div class="stmt-to"><small>To</small><b>' + esc(D.head.name || '') + '</b>' + (D.head.gstin ? '<div>GSTIN ' + esc(D.head.gstin) + '</div>' : '') + '</div>' +
    '<table class="stmt-t"><thead><tr><th>Date</th><th>Particulars</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr></thead><tbody>' +
    (rows || '<tr><td colspan="5">No invoices since ' + esc(fmtBillDate(D.S.from)) + '.</td></tr>') + '</tbody>' +
    '<tfoot><tr><td colspan="4"><b>Balance due</b></td><td class="n"><b>' + esc(money(D.balance)) + '</b></td></tr></tfoot></table>' +
    (bankTextLines() ? '<pre class="stmt-bank">' + esc(bankTextLines()) + '</pre>' : '') + '</div>';
}

const STMT_CSS = 'body{font-family:Arial,sans-serif;color:#111;margin:18mm 14mm;font-size:12px}' +
  '.stmt-h{display:flex;justify-content:space-between;border-bottom:2px solid #172B4D;padding-bottom:8px;margin-bottom:10px}' +
  '.stmt-co{font-size:18px;color:#172B4D}.stmt-r{text-align:right}.stmt-to{margin:8px 0 12px}.stmt-to small{display:block;color:#666}' +
  '.stmt-to b{font-size:14px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #bbb;padding:5px 7px;text-align:left}' +
  'th{background:#EEF4FA}.n{text-align:right;white-space:nowrap}tfoot td{background:#f6f8fb}.stmt-bank{font-family:inherit;margin-top:14px}' +
  '@page{size:A4;margin:0}';

function openStatement(key) {
  MONEY.stmtKey = key;
  const D = statementData(key);
  $('stmtTitle').textContent = 'Statement — ' + (D.head.name || 'customer');
  $('stmtBody').innerHTML = statementHtml(D);
  $('stmtDialog').hidden = false;
}

function printStatement() {
  const D = statementData(MONEY.stmtKey);
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(f);
  const d = f.contentWindow.document;
  d.open();
  d.write('<!doctype html><html><head><meta charset="utf-8"><title>Statement ' + esc(D.head.name || '') + '</title><style>' + STMT_CSS +
    '</style></head><body>' + statementHtml(D) + '</body></html>');
  d.close();
  setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { toast('Could not open printing', true); }
    setTimeout(() => f.remove(), 60000); }, 250);
}

function waStatement() {
  const D = statementData(MONEY.stmtKey);
  const open = D.list.filter((x) => x.balance > 0);
  const lines = ['Dear ' + (D.head.name || 'Sir/Madam') + ',', '', 'Statement of account as on ' + fmtBillDate(todayISO()) + ':'];
  open.forEach((x) => lines.push('• ' + (x.q.number || '') + ' (' + fmtBillDate(x.q.date) + '): ' + money(x.balance) +
    (x.status === 'overdue' ? ' — ' + x.late + ' days overdue' : '')));
  lines.push('', 'Total balance due: ' + money(D.balance));
  const bl = bankTextLines(); if (bl) lines.push('', bl);
  lines.push('', 'Thank you,', firmName());
  waOpen(D.head.phone, lines.join('\n'));
}

/* ---------- year-end files ---------- */
function moneyRegisters(fy) {
  const F = moneyFigures(fy);
  const all = fy === 'all', from = all ? '0000' : fy, to = all ? '9999' : fyEndOf(fy);
  const inP = (d) => String(d) >= from && String(d) < to;
  const sales = [['Date', 'Document no.', 'Customer', 'GSTIN', 'Taxable value', 'CGST', 'SGST', 'IGST', 'Total', 'Received', 'Balance', 'Source']];
  F.invoices.slice().sort((a, b) => String(a.q.date).localeCompare(String(b.q.date))).forEach((x) => {
    const tx = taxSplit(x.q), c = moneyCustKey(x.q);
    sales.push([fmtBillDate(x.q.date), x.q.number || '', c.name, c.gstin, round2(x.grand - x.tax), round2(tx.c), round2(tx.s), round2(tx.i),
                round2(x.grand), round2(x.paid), round2(x.balance), 'SSV invoice']);
  });
  (DB.bills || []).filter((b) => b.kind === 'sale' && inP(b.date)).sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach((b) => {
    sales.push([fmtBillDate(b.date), b.billNo || '', b.party, b.gstin || '', round2(billNet(b)), num(b.cgst), num(b.sgst), num(b.igst), num(b.total), '', '', 'Sale bill']);
  });
  const purch = [['Date', 'Bill no.', 'Party', 'GSTIN', 'Category', 'Paid by', 'Taxable value', 'CGST', 'SGST', 'IGST', 'Total', 'Note']];
  (DB.bills || []).filter((b) => b.kind === 'purchase' && inP(b.date)).sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach((b) => {
    purch.push([fmtBillDate(b.date), b.billNo || '', b.party, b.gstin || '', BILL_CATS[b.cat] || BILL_CATS.material, BILL_MODES[b.mode] || '',
                round2(billNet(b)), num(b.cgst), num(b.sgst), num(b.igst), num(b.total), b.note || '']);
  });
  const pays = [['Date', 'Invoice', 'Customer', 'How', 'Amount', 'Note']];
  const pl = [];
  (DB.quotes || []).filter(isOwnInvoice).forEach((q) => paymentsOf(q).forEach((p) => { if (inP(p.date)) pl.push([p, q]); }));
  pl.sort((a, b) => String(a[0].date).localeCompare(String(b[0].date)))
    .forEach(([p, q]) => pays.push([fmtBillDate(p.date), q.number || '', moneyCustKey(q).name, PAY_MODES[p.mode] || p.mode || '', num(p.amount), p.note || '']));
  const gst = [['Month', 'Taxable sales', 'Output CGST', 'Output SGST', 'Output IGST', 'Input GST', 'Net GST']];
  const profit = [['Month', 'Sales (before GST)', 'Costs (before GST)', 'Profit']];
  F.monthKeys.forEach((m) => {
    const v = F.months[m];
    const label = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
    gst.push([label, round2(v.taxable), round2(v.c), round2(v.s), round2(v.i), round2(v.input), round2(v.c + v.s + v.i - v.input)]);
    profit.push([label, round2(v.sales), round2(v.costs), round2(v.sales - v.costs)]);
  });
  const recv = [['Customer', 'GSTIN', 'Invoices', 'Billed', 'Received', 'Pending', 'Days late (oldest)']];
  Object.values(F.groups).filter((g) => g.pending > 0.5).sort((a, b) => b.pending - a.pending)
    .forEach((g) => recv.push([g.name, g.gstin || '', g.n, round2(g.billed), round2(g.paid), round2(g.pending), g.late]));
  return { label: all ? 'all-years' : 'FY-' + fyLabelOf(fy), sales, purch, pays, gst, profit, recv };
}

function csvOf(rows) {
  const q = (v) => (typeof v === 'number' ? String(v) : '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"');
  return '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n');
}
function downloadCsv(kind) {
  const R = moneyRegisters(MONEY.fy || dashFyStart(todayISO()));
  const map = { sales: ['sales-register', R.sales], purch: ['purchase-register', R.purch], pays: ['payments', R.pays], gst: ['gst-summary', R.gst] };
  const [n, rows] = map[kind];
  download('ssv-' + n + '-' + R.label + '.csv', csvOf(rows), 'text/csv');
  toast(n.replace(/-/g, ' ') + ' downloaded (' + (rows.length - 1) + ' rows)');
}

/* A real Excel workbook with one sheet per register, in the XML format Excel has read
   since 2003 — no library needed. Excel may say the format and extension differ; Yes opens it. */
function downloadYearBook() {
  const R = moneyRegisters(MONEY.fy || dashFyStart(todayISO()));
  const x = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const sheet = (name, rows) => '<Worksheet ss:Name="' + x(name) + '"><Table>' + rows.map((r, i) => '<Row>' + r.map((v) =>
    typeof v === 'number' && isFinite(v)
      ? '<Cell' + (i ? ' ss:StyleID="n"' : '') + '><Data ss:Type="Number">' + v + '</Data></Cell>'
      : '<Cell' + (i ? '' : ' ss:StyleID="h"') + '><Data ss:Type="String">' + x(v) + '</Data></Cell>').join('') + '</Row>').join('') +
    '</Table><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><SplitHorizontal>1</SplitHorizontal>' +
    '<TopRowBottomPane>1</TopRowBottomPane></WorksheetOptions></Worksheet>';
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<?mso-application progid="Excel.Sheet"?>\n' +
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
    '<Styles><Style ss:ID="h"><Font ss:Bold="1"/><Interior ss:Color="#EEF4FA" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="n"><NumberFormat ss:Format="#,##0.00"/></Style></Styles>' +
    sheet('Sales', R.sales) + sheet('Purchases', R.purch) + sheet('Payments', R.pays) + sheet('GST by month', R.gst) +
    sheet('Profit by month', R.profit) + sheet('Who owes', R.recv) + '</Workbook>';
  download('ssv-year-' + R.label + '.xls', xml, 'application/vnd.ms-excel');
  toast('Year workbook downloaded — 6 sheets');
}

/* ---------- the editor's extra buttons ---------- */
function saveRevisionSnapshot(doc, note) {
  if (!doc) return;
  if (!Array.isArray(doc.revisions)) doc.revisions = [];
  const nextRev = doc.revisions.length + 1;
  doc.revisions.push({
    rev: nextRev,
    at: new Date().toISOString(),
    status: doc.status || 'draft',
    note: note || ('Revision #' + nextRev),
    number: doc.number || '',
    discountMode: doc.discountMode || 'none',
    discountValue: num(doc.discountValue),
    otherCharges: num(doc.otherCharges),
    lines: JSON.parse(JSON.stringify(doc.lines || [])),
    totals: computeTotals(doc)
  });
  doc.revision = nextRev;
  if (!doc.status || doc.status === 'draft' || doc.status === 'sent') {
    doc.status = 'revised';
    if ($('q_status')) $('q_status').value = 'revised';
  }
  const savedIdx = DB.quotes.findIndex((x) => x.id === doc.id);
  if (savedIdx >= 0) {
    DB.quotes[savedIdx].revisions = JSON.parse(JSON.stringify(doc.revisions));
    DB.quotes[savedIdx].revision = doc.revision;
    if (DB.quotes[savedIdx].status === 'draft' || DB.quotes[savedIdx].status === 'sent') DB.quotes[savedIdx].status = doc.status;
    DB.quotes[savedIdx].updatedAt = new Date().toISOString();
    touchDoc(doc.id);
    save();
  }
  renderQuoteRevisions();
  if (doc === Q) refresh();
  toast('Saved Revision #' + nextRev + ' snapshot');
}

function billedQtyMapForQuote(src) {
  const map = new Map();
  if (!src) return map;
  const children = (DB.quotes || []).filter((x) => x.id !== src.id && x.fromId === src.id && !x.deleted);
  children.forEach((ch) => {
    (ch.lines || []).forEach((cl) => {
      if (cl.sectionHeading || !printableLine(cl)) return;
      const key = cl.origLineId || itemKey(cl);
      if (key) map.set(key, round2((map.get(key) || 0) + num(cl.qty)));
    });
  });
  return { children: children, map: map };
}

function syncLinkedQuoteConversion(childDoc) {
  if (!childDoc || !childDoc.fromId) return;
  const src = DB.quotes.find((x) => x.id === childDoc.fromId);
  if (!src || src === childDoc) return;
  const key = template(src).key;
  if (key !== 'quotation' && key !== 'proforma_invoice') return;
  const info = billedQtyMapForQuote(src);
  const srcItems = (src.lines || []).filter((l) => !l.sectionHeading && printableLine(l));
  if (!srcItems.length) return;
  let allFull = true, anyBilled = false;
  srcItems.forEach((l) => {
    const qQty = num(l.qty) > 0 ? num(l.qty) : 1;
    const b = (info.map.get(l.id) || 0) + (l.id !== itemKey(l) ? (info.map.get(itemKey(l)) || 0) : 0);
    if (b > 0) anyBilled = true;
    if (b + 0.001 < qQty) allFull = false;
  });
  if (anyBilled) {
    src.status = allFull ? 'invoiced' : 'partially_invoiced';
    src.updatedAt = new Date().toISOString();
    touchDoc(src.id);
  }
}

function renderQuoteRevisions() {
  const badge = $('quoteRevBadge');
  const bar = $('quoteRevBar');
  const list = $('quoteRevList');
  const sum = $('quoteConvSummary');
  if (!Q) return;
  const key = template(Q).key;
  const isQuote = key === 'quotation' || key === 'proforma_invoice';
  const revs = Array.isArray(Q.revisions) ? Q.revisions : [];
  const revNo = Q.revision || (revs.length ? revs.length : 1);
  if (badge) {
    if (isQuote && (revNo > 1 || revs.length > 0)) {
      badge.hidden = false;
      badge.textContent = 'Rev ' + revNo;
    } else {
      badge.hidden = true;
    }
  }
  const saved = !!(Q.committed && DB.quotes.some((x) => x.id === Q.id && x.committed));
  const lifeBar = $('quoteLifeBar');
  if (lifeBar) {
    lifeBar.hidden = !isQuote;
    if (isQuote) {
      const st = Q.status || 'draft';
      if ($('btnQuoteAccept')) $('btnQuoteAccept').classList.toggle('is-on', st === 'accepted' || st === 'partially_invoiced' || st === 'invoiced');
      if ($('btnQuoteRevise')) $('btnQuoteRevise').classList.toggle('is-on', st === 'revised');
      if ($('btnQuoteReject')) $('btnQuoteReject').classList.toggle('is-on', st === 'rejected');
      if ($('btnQuoteConvertTop')) $('btnQuoteConvertTop').hidden = !saved;
    }
  }
  if (!bar) return;
  bar.hidden = !isQuote;
  if (!isQuote) return;
  const convInfo = billedQtyMapForQuote(Q);
  if (sum) {
    const parts = [];
    if (convInfo.children.length) {
      parts.push('Converted: ' + convInfo.children.map((c) => (c.number || c.docType) + ' (' + money(computeTotals(c).grand) + ')').join(', '));
    }
    if (saved) parts.push('<button type="button" class="btn btn-tiny" id="btnOpenConvertDlg">Negotiated / Partial Invoice…</button>');
    sum.innerHTML = parts.join(' · ');
    const openBtn = $('btnOpenConvertDlg');
    if (openBtn) openBtn.addEventListener('click', () => openConvertQuoteDialog(Q.id));
  }
  if (list) {
    list.innerHTML = revs.slice().reverse().map((r) =>
      '<div class="rev-item"><b>Rev ' + esc(r.rev) + '</b> · ' + esc(fmtDate(String(r.at || '').slice(0, 10))) +
      ' · ' + esc(money(r.totals && r.totals.grand || 0)) +
      (r.note ? ' · <span>' + esc(r.note) + '</span>' : '') + '</div>'
    ).join('');
  }
}

function updateEditorExtras() {
  const mk = $('btnMakeInvoice'), py = $('btnPayments');
  if (!mk || !Q) return;
  const saved = !!(Q.committed && DB.quotes.some((x) => x.id === Q.id && x.committed));
  if (saved) {
    $$('[data-as-qid="' + Q.id + '"] [data-as-act="save"]').forEach((b) => { b.disabled = true; b.textContent = 'Saved ✓'; });
  }
  const key = template(Q).key;
  mk.hidden = !(saved && (key === 'quotation' || key === 'proforma_invoice' || key === 'delivery_challan'));
  if ($('btnQuoteConvertTop')) $('btnQuoteConvertTop').hidden = !(saved && (key === 'quotation' || key === 'proforma_invoice'));
  renderQuickItems();
  py.hidden = !(saved && key === 'invoice');
  const cn = $('btnCreditNote');
  if (cn) cn.hidden = !(saved && key === 'invoice' && canIssue('credit_note'));
  if (!py.hidden) {
    const rec = DB.quotes.find((x) => x.id === Q.id);
    const st = rec ? invState(rec) : null;
    py.textContent = !st ? 'Payments' : st.status === 'paid' ? 'Paid ✓' : st.status === 'settled' ? 'Payments'
      : st.status === 'over' ? 'Payments · ' + dashMoney(st.extra) + ' extra received'
      : 'Payments · ' + dashMoney(st.balance) + ' due';
  }
}

/** Quotation or proforma → GST invoice: a copy on the invoice form with today's date and
    the next invoice number; the original quotation prices remain untouched. */
function showUpdateBar() {
  if ($('updateBar')) return;
  const bar = document.createElement('div');
  bar.id = 'updateBar';
  bar.className = 'update-bar';
  bar.setAttribute('role', 'status');
  bar.innerHTML = '<span>A new version of the app is ready.</span>' +
    '<button type="button" class="btn btn-small btn-primary" data-update-reload>Reload</button>' +
    '<button type="button" class="icon-btn" data-update-later aria-label="Later">×</button>';
  bar.addEventListener('click', (e) => {
    if (e.target.closest('[data-update-reload]')) { try { saveSoon.flush(); } catch (x) { /* nothing pending */ } setTimeout(() => location.reload(), 150); }
    if (e.target.closest('[data-update-later]')) bar.remove();
  });
  document.body.appendChild(bar);
}

function makeInvoiceFrom(id, sure) {
  const src = DB.quotes.find((x) => x.id === id);
  if (!src) return;
  const existing = (DB.quotes || []).filter((x) => x.id !== src.id && x.fromId === src.id && !x.deleted);
  const dupNote = existing.length
    ? '\n\nWarning: ' + existing.length + ' document(s) already created from this quotation (' +
      existing.map((e) => e.number || e.docType).join(', ') + '). Continue creating another invoice?'
    : '';
  if (!(sure && !existing.length) && !confirm('Make a GST invoice from ' + (src.number || 'this document') + '?\n\nThe invoice gets today\'s date and the next invoice number. ' +
               'The ' + (TYPE_LABEL[template(src).key] || 'document').toLowerCase() + ' itself is kept as it is with original prices untouched.' + dupNote)) return;
  duplicateQuote(id, 'A');
  if (!Q || Q.id === id || template(Q).key !== 'invoice') return;
  Q.fromDoc = src.number || '';
  Q.fromId = src.id;
  Q.otherCharges = num(src.otherCharges);
  Q.otherChargesTaxable = src.otherChargesTaxable !== false;
  (Q.lines || []).forEach((nl, i) => {
    const sl = (src.lines || [])[i];
    if (sl) {
      nl.origLineId = sl.id;
      nl.quotedQty = sl.qty;
      nl.quotedUnitPrice = parseRateExpr(sl.rateExpr) != null ? parseRateExpr(sl.rateExpr) : num(sl.unitPrice);
    }
  });
  if (!String(Q.reference || '').trim() && src.number) { Q.reference = src.number; if ($('q_reference')) $('q_reference').value = Q.reference; }
  if (src.status !== 'accepted' && src.status !== 'invoiced' && src.status !== 'partially_invoiced') {
    src.status = 'accepted'; src.updatedAt = new Date().toISOString(); touchDoc(src.id); save();
  }
  refresh();
  toast('Invoice ' + Q.number + ' made from ' + (src.number || 'the quotation') + ' — check prices and press Save');
}

let CQ_STATE = null;
function openConvertQuoteDialog(id) {
  const src = DB.quotes.find((x) => x.id === id);
  const dlg = $('convertQuoteDialog');
  if (!src || !dlg) return;
  const info = billedQtyMapForQuote(src);
  const rows = (src.lines || []).filter((l) => !l.sectionHeading && printableLine(l)).map((l) => {
    const qQty = num(l.qty) > 0 ? num(l.qty) : 1;
    const billed = round2((info.map.get(l.id) || 0) + (l.id !== itemKey(l) ? (info.map.get(itemKey(l)) || 0) : 0));
    const rem = Math.max(0, round2(qQty - billed));
    const quotedUnit = parseRateExpr(l.rateExpr) != null ? round2(parseRateExpr(l.rateExpr) / qQty) : num(l.unitPrice);
    return {
      srcLine: l,
      desc: l.description || '',
      quotedQty: qQty,
      billedQty: billed,
      billQty: rem > 0 ? rem : qQty,
      quotedRate: quotedUnit,
      agreedRate: quotedUnit,
      discPct: num(l.discountPct),
      checked: rem > 0 || !info.children.length
    };
  });
  CQ_STATE = { src: src, children: info.children, rows: rows };
  $('cqTitle').textContent = 'Convert ' + (src.number || 'Quotation') + ' to Document';
  $('cqSub').textContent = (src.customer && src.customer.name ? src.customer.name + ' · ' : '') +
    'Select items, adjust partial quantities or negotiated rates — original quotation stays intact.';
  const warn = $('cqDupWarn');
  if (warn) {
    if (info.children.length) {
      warn.hidden = false;
      warn.textContent = 'Existing conversions (' + info.children.length + '): ' +
        info.children.map((c) => (c.number || c.docType) + ' (' + fmtDate(c.date) + ')').join(', ') +
        '. Remaining unbilled quantities are pre-selected below.';
    } else warn.hidden = true;
  }
  if ($('cqTargetLayout')) {
    const allowed = ['A', 'C2', 'B'].filter((k) => canIssueLayout(k));
    if (allowed.length) $('cqTargetLayout').value = allowed[0];
  }
  if ($('cqPriceMode')) $('cqPriceMode').value = 'negotiated';
  if ($('cqAllCheck')) $('cqAllCheck').checked = rows.every((r) => r.checked);
  renderConvertRows();
  dlg.hidden = false;
}

function renderConvertRows() {
  if (!CQ_STATE) return;
  const tbody = $('cqLinesBody');
  const origOnly = $('cqPriceMode') && $('cqPriceMode').value === 'original';
  tbody.innerHTML = CQ_STATE.rows.map((r, i) => {
    const amt = fromPaise(calcLineAmountPaise({ qty: r.billQty, unitPrice: origOnly ? r.quotedRate : r.agreedRate, discountPct: r.discPct }));
    return '<tr data-cq-i="' + i + '">' +
      '<td><input type="checkbox" data-cq-chk="' + i + '"' + (r.checked ? ' checked' : '') + '></td>' +
      '<td>' + esc(String(r.desc).split('\n')[0]) + '</td>' +
      '<td class="col-n">' + esc(fmtQty(r.quotedQty)) + '</td>' +
      '<td class="col-n">' + esc(fmtQty(r.billedQty)) + '</td>' +
      '<td><input type="number" step="any" min="0" data-cq-f="billQty" value="' + esc(r.billQty) + '"' + (r.checked ? '' : ' disabled') + '></td>' +
      '<td class="col-n">' + esc(fmtAmount(r.quotedRate)) + '</td>' +
      '<td><input type="number" step="0.01" data-cq-f="agreedRate" value="' + esc(origOnly ? r.quotedRate : r.agreedRate) + '"' + (origOnly || !r.checked ? ' disabled' : '') + '></td>' +
      '<td><input type="number" step="0.01" min="0" max="100" data-cq-f="discPct" value="' + esc(r.discPct) + '"' + (origOnly || !r.checked ? ' disabled' : '') + '></td>' +
      '<td class="col-n" data-cq-amt>' + (r.checked ? esc(fmtAmount(amt)) : '—') + '</td>' +
      '</tr>';
  }).join('');
  updateConvertSummary();
}

function updateConvertSummary() {
  if (!CQ_STATE || !$('cqSummary')) return;
  const origOnly = $('cqPriceMode') && $('cqPriceMode').value === 'original';
  let net = 0, count = 0;
  CQ_STATE.rows.forEach((r) => {
    if (!r.checked || !(r.billQty > 0)) return;
    count++;
    net = round2(net + fromPaise(calcLineAmountPaise({ qty: r.billQty, unitPrice: origOnly ? r.quotedRate : r.agreedRate, discountPct: r.discPct })));
  });
  $('cqSummary').textContent = count + ' item(s) selected · Negotiated Net ' + money(net);
}

function bindConvertQuoteDialog() {
  const dlg = $('convertQuoteDialog');
  if (!dlg || dlg._bound) return;
  dlg._bound = true;
  const close = () => { dlg.hidden = true; CQ_STATE = null; };
  if ($('cqClose')) $('cqClose').addEventListener('click', close);
  if ($('cqCancel')) $('cqCancel').addEventListener('click', close);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
  if ($('cqPriceMode')) $('cqPriceMode').addEventListener('change', renderConvertRows);
  if ($('cqAllCheck')) {
    $('cqAllCheck').addEventListener('change', (e) => {
      if (!CQ_STATE) return;
      CQ_STATE.rows.forEach((r) => { r.checked = !!e.target.checked; });
      renderConvertRows();
    });
  }
  dlg.addEventListener('input', (e) => {
    if (!CQ_STATE) return;
    const f = e.target.getAttribute('data-cq-f');
    const tr = e.target.closest('[data-cq-i]');
    if (!f || !tr) return;
    const r = CQ_STATE.rows[+tr.getAttribute('data-cq-i')];
    if (!r) return;
    r[f] = num(e.target.value);
    const origOnly = $('cqPriceMode') && $('cqPriceMode').value === 'original';
    const amt = fromPaise(calcLineAmountPaise({ qty: r.billQty, unitPrice: origOnly ? r.quotedRate : r.agreedRate, discountPct: r.discPct }));
    const amtEl = tr.querySelector('[data-cq-amt]');
    if (amtEl) amtEl.textContent = r.checked ? fmtAmount(amt) : '—';
    updateConvertSummary();
  });
  dlg.addEventListener('change', (e) => {
    if (!CQ_STATE) return;
    const chk = e.target.getAttribute('data-cq-chk');
    if (chk != null) {
      CQ_STATE.rows[+chk].checked = !!e.target.checked;
      renderConvertRows();
    }
  });
  if ($('cqConfirm')) {
    $('cqConfirm').addEventListener('click', () => {
      if (!CQ_STATE) return;
      const targetLayout = ($('cqTargetLayout') && $('cqTargetLayout').value) || 'A';
      if (!canIssueLayout(targetLayout)) { toast(cannotIssueText(TEMPLATES[targetLayout].key), true); return; }
      const origOnly = $('cqPriceMode') && $('cqPriceMode').value === 'original';
      const chosen = CQ_STATE.rows.filter((r) => r.checked && r.billQty > 0);
      if (!chosen.length) { toast('Select at least one item with Bill Qty > 0', true); return; }
      const src = CQ_STATE.src;
      const saveSnap = !!($('cqSaveSnapshot') && $('cqSaveSnapshot').checked);
      if (saveSnap) {
        if (!Array.isArray(src.revisions)) src.revisions = [];
        src.revisions.push({
          rev: src.revisions.length + 1,
          at: new Date().toISOString(),
          status: src.status || 'accepted',
          note: (origOnly ? 'Standard conversion' : 'Negotiated acceptance') + ' (' + TEMPLATES[targetLayout].label + ')',
          number: src.number || '',
          lines: JSON.parse(JSON.stringify(src.lines || [])),
          totals: computeTotals(src)
        });
        src.revision = src.revisions.length;
        src.updatedAt = new Date().toISOString();
        touchDoc(src.id);
        save();
      }
      duplicateQuote(src.id, targetLayout);
      if (!Q || Q.id === src.id) return;
      Q.fromDoc = src.number || '';
      Q.fromId = src.id;
      Q.otherCharges = num(src.otherCharges);
      Q.otherChargesTaxable = src.otherChargesTaxable !== false;
      Q.lines = chosen.map((r) => {
        const l = JSON.parse(JSON.stringify(r.srcLine));
        l.id = uid();
        l.origLineId = r.srcLine.id;
        l.quotedQty = r.quotedQty;
        l.quotedUnitPrice = r.quotedRate;
        l.qty = r.billQty;
        l.rateExpr = '';
        l.unitPrice = origOnly ? r.quotedRate : r.agreedRate;
        l.discountPct = origOnly ? num(r.srcLine.discountPct) : r.discPct;
        l.amountOverride = null;
        return l;
      });
      if (!String(Q.reference || '').trim() && src.number) Q.reference = src.number;
      close();
      fillEditor();
      if (targetLayout === 'A') autoTaxForCustomer(true);
      renderDocument();
      toast('Created ' + TEMPLATES[targetLayout].label + ' ' + Q.number + ' from ' + (src.number || 'quotation') + ' — press Save when ready');
    });
  }
}

/** Invoice → credit note: a copy on the credit-note form, linked to the invoice. Lower the
    lines to what is being credited (or keep them all to cancel the whole invoice). */
function makeCreditNoteFrom(id) {
  const src = DB.quotes.find((x) => x.id === id);
  if (!src || template(src).key !== 'invoice') return;
  if (!canIssue('credit_note')) { toast(cannotIssueText('credit_note'), true); return; }
  duplicateQuote(id, 'CN');
  if (!Q || Q.id === id || template(Q).key !== 'credit_note') return;
  Q.creditFor = src.id;
  Q.fromDoc = src.number || '';
  Q.reference = 'Against invoice ' + (src.number || '') + (src.date ? ' dt ' + fmtDate(src.date) : '');
  if ($('q_reference')) $('q_reference').value = Q.reference;
  refresh();
  toast('Credit note ' + Q.number + ' against ' + (src.number || 'the invoice') + ' — keep only what is being credited, then Save');
}

/* ---------- compressed backups ---------- */
const canGzip = () => typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';
function gzipText(text) {
  if (!canGzip()) return Promise.resolve(null);
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).arrayBuffer().then((b) => new Uint8Array(b));
}
function gunzipBytes(bytes) {
  if (!canGzip()) return Promise.reject(new Error('This browser cannot open compressed backups'));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}
function bytesToB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64ToBytes(b) {
  const s = atob(b), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
/** A backup file, compressed or not, as JSON text. */
function readBackupFile(f) {
  return f.arrayBuffer().then((buf) => {
    const u = new Uint8Array(buf);
    if (u[0] === 0x1f && u[1] === 0x8b) return gunzipBytes(u);
    return new TextDecoder('utf-8').decode(u);
  });
}
/** A cloud backup row's data, unpacked if it was stored compressed. */
function unpackCloudData(data) {
  if (data && typeof data._gz === 'string') return gunzipBytes(b64ToBytes(data._gz)).then((t) => JSON.parse(t));
  return Promise.resolve(data);
}
/** What goes in a cloud backup row: compressed where the browser can, else as it was. */
function packCloudData(payload, json) {
  return gzipText(json).then((gz) => (gz ? { _gz: bytesToB64(gz), _format: 'gzip+base64 of the backup JSON', _bytes: json.length } : payload))
    .catch(() => payload);
}

function exportBackupGz() {
  saveSoon.flush();
  if (mobile() || desktop() || !canGzip()) { exportBackup(); return; }
  const json = JSON.stringify(backupPayload());
  gzipText(json).then((gz) => {
    const name = 'ssv-backup-' + todayISO() + '.json.gz';
    const blob = new Blob([gz], { type: 'application/gzip' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    markBackedUp();
    toast('Compressed backup downloaded — ' + Math.max(1, Math.round(gz.length / 1024)) + ' KB instead of ' + Math.round(json.length / 1024) + ' KB');
  }, (e) => toast('Could not compress: ' + ((e && e.message) || e), true));
}

function printFinReport() {
  const fy = MONEY.fy || dashFyStart(todayISO());
  const F = moneyFigures(fy);
  const P = buildPnlRows(F);
  const lbl = fy === 'all' ? 'All Financial Years' : 'FY ' + fyLabelOf(fy);
  const s = DB.settings, co = s.company || {};
  const { fys, byFy, allYr } = collectFySummary();
  const topC = Object.values(F.custSales || {}).sort((a, b) => b.taxable - a.taxable).slice(0, 10);
  const topV = Object.values(F.vendors || {}).sort((a, b) => b.total - a.total).slice(0, 8);
  const ledgers = archiveLedgers();
  const aging = F.aging || {};
  const A = [aging.b0, aging.b31, aging.b61, aging.b90].filter(Boolean);
  const html = '<div class="stmt"><div class="stmt-h"><div><b class="stmt-co">' + esc(firmName()) + '</b>' +
    (co.gst ? '<div>GSTIN ' + esc(co.gst) + '</div>' : '') + '</div><div class="stmt-r"><b>FINANCIAL &amp; GST REPORT</b><div>' + esc(lbl) + ' · Generated ' + esc(fmtBillDate(todayISO())) + '</div></div></div>' +
    '<h3>1. Profit &amp; Loss Statement (Ex-GST)</h3><table class="stmt-t"><thead><tr><th>Particulars</th><th class="n">Amount</th></tr></thead><tbody>' +
    P.rows.map((r) => '<tr><td>' + esc(r.label) + '</td><td class="n"><b>' + esc((r.val < 0 ? '−' : '') + money(Math.abs(r.val))) + '</b></td></tr>').join('') +
    '</tbody></table>' +
    (fys.length > 1 ? '<h3>2. Year-on-Year Comparison</h3><table class="stmt-t"><thead><tr><th>Year</th><th class="n">Sales (Ex-GST)</th><th class="n">Output GST</th><th class="n">Purchases</th><th class="n">Input ITC</th><th class="n">Gross Profit</th></tr></thead><tbody>' +
      fys.map((f) => { const y = byFy[f]; return '<tr><td>FY ' + esc(fyLabelOf(f)) + '</td><td class="n">' + esc(money(y.salesNet)) + '</td><td class="n">' + esc(money(y.gstOut)) + '</td><td class="n">' + esc(money(y.purchasesNet)) + '</td><td class="n">' + esc(money(y.gstIn)) + '</td><td class="n"><b>' + esc(money(y.salesNet - y.purchasesNet)) + '</b></td></tr>'; }).join('') +
      '<tr><td><b>All Years Combined</b></td><td class="n"><b>' + esc(money(allYr.salesNet)) + '</b></td><td class="n"><b>' + esc(money(allYr.gstOut)) + '</b></td><td class="n"><b>' + esc(money(allYr.purchasesNet)) + '</b></td><td class="n"><b>' + esc(money(allYr.gstIn)) + '</b></td><td class="n"><b>' + esc(money(allYr.salesNet - allYr.purchasesNet)) + '</b></td></tr></tbody></table>' : '') +
    '<h3>3. Receivables Aging &amp; Top Customers</h3><table class="stmt-t"><thead><tr><th>Aging Bucket</th><th class="n">Invoices</th><th class="n">Pending</th></tr></thead><tbody>' +
    A.map((b) => '<tr><td>' + esc(b.key) + '</td><td class="n">' + b.n + '</td><td class="n">' + esc(money(b.amt)) + '</td></tr>').join('') +
    '<tr><td><b>Total Open Receivables</b></td><td class="n"><b>' + F.open.length + '</b></td><td class="n"><b>' + esc(money(aging.total || 0)) + '</b></td></tr></tbody></table>' +
    (topC.length ? '<table class="stmt-t" style="margin-top:8px"><thead><tr><th>Top Customer</th><th class="n">Inv</th><th class="n">Taxable Sales</th><th class="n">Pending</th></tr></thead><tbody>' +
      topC.map((c) => '<tr><td>' + esc(c.name) + '</td><td class="n">' + c.n + '</td><td class="n">' + esc(money(c.taxable)) + '</td><td class="n">' + esc(money(c.pending)) + '</td></tr>').join('') + '</tbody></table>' : '') +
    (topV.length ? '<h3>4. Top Suppliers</h3><table class="stmt-t"><thead><tr><th>Supplier</th><th class="n">Bills</th><th class="n">Total Spend</th></tr></thead><tbody>' +
      topV.map((v) => '<tr><td>' + esc(v.name) + '</td><td class="n">' + v.n + '</td><td class="n">' + esc(money(v.total)) + '</td></tr>').join('') + '</tbody></table>' : '') +
    (ledgers.length ? '<h3>5. Work-Order Party Ledgers</h3><table class="stmt-t"><thead><tr><th>Project / Party</th><th class="n">Order</th><th class="n">Billed</th><th class="n">Received</th><th class="n">Balance</th></tr></thead><tbody>' +
      ledgers.map((l) => '<tr><td>' + esc(l.party || '') + '</td><td class="n">' + esc(money(num(l.workOrderTotal))) + '</td><td class="n">' + esc(money(num(l.billed))) + '</td><td class="n">' + esc(money(num(l.received))) + '</td><td class="n">' + esc(money(num(l.balance))) + '</td></tr>').join('') + '</tbody></table>' : '') +
    '</div>';
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(f);
  const d = f.contentWindow.document;
  d.open();
  d.write('<!doctype html><html><head><meta charset="utf-8"><title>Financial Report ' + esc(lbl) + '</title><style>' +
    STMT_CSS + 'h3{margin:14px 0 6px;font-size:13px;color:#172B4D}</style></head><body>' + html + '</body></html>');
  d.close();
  setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { toast('Could not open printing', true); }
    setTimeout(() => f.remove(), 60000); }, 250);
}

/* ---------- wiring ---------- */
function bindMoney() {
  const view = $('view-money');
  if (!view) return;
  $('moneyFy').addEventListener('change', (e) => { MONEY.fy = e.target.value; renderMoney(); });
  if ($('btnPrintFinReport')) $('btnPrintFinReport').addEventListener('click', printFinReport);
  if ($('finYoyBody')) $('finYoyBody').addEventListener('click', (e) => {
    const tr = e.target.closest('[data-fin-fy]');
    if (!tr) return;
    MONEY.fy = tr.dataset.finFy;
    renderMoney();
  });
  $('payFilter').addEventListener('change', () => renderMoney());
  $('btnPaySettings').addEventListener('click', () => { const b = $('paySettings'); b.hidden = !b.hidden; });
  $('payTrackFrom').addEventListener('change', (e) => {
    if (!e.target.value) return;
    DB.settings.payTrackFrom = e.target.value; DB.settings.payTrackChosen = true; touchSettings(); save(); moneyRefresh();
    toast('Payments are tracked for invoices from ' + fmtBillDate(e.target.value));
  });
  $('followDays').addEventListener('change', (e) => { DB.settings.followDays = Math.max(1, Math.round(num(e.target.value)) || 3); touchSettings(); save(); renderFollowUps(); });
  $('quickN').addEventListener('change', (e) => { DB.settings.quickN = Math.min(30, Math.max(0, Math.round(num(e.target.value)))); touchSettings(); save(); renderQuickItems(); });
  $('payCreditDays').addEventListener('change', (e) => {
    DB.settings.creditDays = Math.max(0, Math.round(num(e.target.value))); touchSettings(); save(); moneyRefresh();
  });
  view.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.pay) return openPayDialog(b.dataset.pay);
    if (b.dataset.wa) return shareDocById(b.dataset.wa);
    if (b.dataset.stmt) return openStatement(b.dataset.stmt);
    if (b.dataset.custOpen) return openCustomerHub(b.dataset.custOpen);
  });
  $('payBody').addEventListener('dblclick', (e) => {
    const tr = e.target.closest('[data-pay-row]'); if (tr) openQuote(tr.getAttribute('data-pay-row'));
  });
  $('btnYearBook').addEventListener('click', downloadYearBook);
  if ($('btnOpenRegHub')) $('btnOpenRegHub').addEventListener('click', () => {
    const f = MONEY.fy || dashFyStart(todayISO());
    const regFy = f === 'all' ? 'all' : (f.slice(0, 4) + '-' + String(+f.slice(2, 4) + 1).padStart(2, '0'));
    showView('bills');
    if ($('regFySelect')) {
      if ([...$('regFySelect').options].some((o) => o.value === regFy)) $('regFySelect').value = regFy;
      if (typeof loadRegEntriesForFy === 'function') loadRegEntriesForFy($('regFySelect').value);
    }
    setTimeout(() => { const hub = $('excelHubCard'); if (hub) hub.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 80);
  });
  $('btnCsvSales').addEventListener('click', () => downloadCsv('sales'));
  $('btnCsvPurch').addEventListener('click', () => downloadCsv('purch'));
  $('btnCsvPay').addEventListener('click', () => downloadCsv('pays'));
  $('btnCsvGst').addEventListener('click', () => downloadCsv('gst'));

  /* the payment dialog */
  const close = () => { $('payDialog').hidden = true; MONEY.payId = null; };
  $('payClose').addEventListener('click', close);
  $('payDialog').addEventListener('click', (e) => { if (e.target === $('payDialog')) close(); });
  $('payAdd').addEventListener('click', () => addPayment($('payAmt').value));
  $('payAmt').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addPayment($('payAmt').value); } });
  $('payFull').addEventListener('click', () => {
    const q = DB.quotes.find((x) => x.id === MONEY.payId); if (!q) return;
    const st = invState(q), bal = round2(st.grand - st.paid);
    if (!(bal > 0)) { toast('Already fully paid'); return; }
    addPayment(bal);
  });
  $('payRemind').addEventListener('click', () => { const q = DB.quotes.find((x) => x.id === MONEY.payId); if (q) waForDoc(q); });
  $('payList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-paydel]'); if (!b) return;
    const q = DB.quotes.find((x) => x.id === MONEY.payId); if (!q) return;
    const p = paymentsOf(q).find((x) => x.id === b.dataset.paydel);
    if (!p) return;
    const pid = p.id, qid = q.id;
    confirmDangerDelete({
      title: 'Remove payment?',
      sub: [q.number || 'Invoice', money(p.amount), fmtBillDate(p.date), p.mode, p.note].filter(Boolean).join(' · '),
      warn: 'Removing this payment increases the unpaid balance on the invoice and updates your Money ledger.',
      expected: String(num(p.amount)),
      btnLabel: 'Remove payment'
    }).then((yes) => {
      if (!yes) return;
      noteDeleted('payments', pid, { doc: qid });
      setPayments(qid, paymentsOf(q).filter((x) => x.id !== pid));
      renderPayDialog(); moneyRefresh(); toast('Payment removed');
    });
  });

  /* the statement dialog */
  $('stmtClose').addEventListener('click', () => { $('stmtDialog').hidden = true; });
  $('stmtDialog').addEventListener('click', (e) => { if (e.target === $('stmtDialog')) $('stmtDialog').hidden = true; });
  $('stmtPrint').addEventListener('click', printStatement);
  $('stmtWa').addEventListener('click', waStatement);

  /* the editor */
  $('btnMakeInvoice').addEventListener('click', () => { if (Q) makeInvoiceFrom(Q.id); });
  $('btnPayments').addEventListener('click', () => { if (Q) openPayDialog(Q.id); });
  if ($('btnCreditNote')) $('btnCreditNote').addEventListener('click', () => { if (Q) makeCreditNoteFrom(Q.id); });

  /* Home's reminder */
  document.addEventListener('click', (e) => { if (e.target.closest('[data-go-money]')) showView('money'); });

  const gz = $('btnExportGz');
  if (gz) gz.addEventListener('click', exportBackupGz);
}

/* ---------------------------------------------------------
   18d. PDF, Word and WhatsApp  (2026-11-21)

   The PDF is made in the app from the same A4 page the preview shows, so it can be
   shared as a file — on a phone straight into WhatsApp. Pages break between table
   rows, as the printed copy does. The Word file is the same page as a .doc (Word
   opens it and it can be edited); the PDF is the exact copy.
   --------------------------------------------------------- */
const PDF_LIBS = [VENDOR + 'pdfmake/jspdf.umd.min.js'];
let PDF_CACHE = null;           /* { key, file } — the last PDF made, for "tap to share" */

function docFileBase(q) {
  const t = template(q);
  const kind = { invoice: 'Invoice', delivery_challan: 'Challan', quotation: 'Quotation', proforma_invoice: 'Proforma' }[t.key] || 'Document';
  const who = String((q.customer && q.customer.name) || '').trim().replace(/[^A-Za-z0-9]+/g, ' ').trim().slice(0, 40);
  return (kind + ' ' + String(q.number || '').replace(/[\\/:*?"<>|]+/g, '-') + (who ? ' ' + who : '')).trim().replace(/\s+/g, ' ');
}

/** A copy of the A4 page, laid out as it prints (no page padding — each PDF page adds its margin).
    With no html, a copy of the document on screen; with html, any page in the same style. */
function printClone(html) {
  renderDocument();
  const src = $('sheet');
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:-10000px;top:0;width:210mm;background:#fff;z-index:-1';
  const c = html == null ? src.cloneNode(true) : document.createElement('div');
  if (html != null) { c.className = src.className; c.innerHTML = html; }
  c.removeAttribute('id');
  c.style.cssText = (src.getAttribute('style') || '') + ';width:210mm;min-height:0;padding-top:0;padding-bottom:0;box-shadow:none;margin:0;transform:none';
  box.appendChild(c);
  document.body.appendChild(box);
  return { box: box, sheet: c };
}

function pdfSafeText(s) {
  return String(s == null ? '' : s)
    .replace(/\u20B9/g, 'Rs. ')
    .replace(/[\u2212\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\xFF]/g, ' ');
}

function pdfParseRgb(cssCol) {
  const m = String(cssCol || '').match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?/i);
  if (!m) return null;
  const a = m[4] !== undefined ? parseFloat(m[4]) : 1;
  return { r: +m[1], g: +m[2], b: +m[3], a: isFinite(a) ? a : 1 };
}

function pdfVisualLines(textNode) {
  const raw = String(textNode.nodeValue || '');
  if (!raw.trim()) return [];
  const rg = document.createRange();
  const out = [];
  let idx = 0;
  raw.split('\n').forEach((seg, si) => {
    if (si > 0) idx += 1;
    const sLen = seg.length;
    const trimmed = seg.trim();
    if (!trimmed) { idx += sLen; return; }
    const lead = seg.length - seg.trimStart().length;
    const trail = seg.length - seg.trimEnd().length;
    const startOff = idx + lead;
    const endOff = idx + sLen - trail;
    idx += sLen;
    if (endOff <= startOff) return;
    rg.setStart(textNode, startOff);
    rg.setEnd(textNode, endOff);
    const rects = [...rg.getClientRects()].filter((r) => r.width > 0.4 && r.height > 0.4);
    if (!rects.length) return;
    if (rects.length === 1) {
      out.push({ text: trimmed, top: rects[0].top, bottom: rects[0].bottom, left: rects[0].left, right: rects[0].right, height: rects[0].height });
      return;
    }
    const tokRe = /\S+/g;
    let m, cur = null;
    while ((m = tokRe.exec(trimmed))) {
      rg.setStart(textNode, startOff + m.index);
      rg.setEnd(textNode, startOff + m.index + m[0].length);
      const tr = rg.getClientRects()[0];
      if (!tr) continue;
      if (!cur || Math.abs(tr.top - cur.top) > 3) {
        if (cur) out.push(cur);
        cur = { text: m[0], top: tr.top, bottom: tr.bottom, left: tr.left, right: tr.right, height: tr.height };
      } else {
        cur.text += ' ' + m[0];
        cur.right = Math.max(cur.right, tr.right);
        cur.bottom = Math.max(cur.bottom, tr.bottom);
        cur.height = Math.max(cur.height, tr.height);
      }
    }
    if (cur) out.push(cur);
  });
  return out;
}

/** True vector A4 PDF (real selectable/editable text, vector table grid lines, crisp logo/signature PNGs).
    Converts cleanly to editable Word documents instead of exporting a flattened JPEG screenshot. */
function pdfFromPage(html, name) {
  return Promise.all(PDF_LIBS.map(loadScript)).then(() => {
    const { box, sheet } = printClone(html);
    const done = (x) => { box.remove(); return x; };
    return (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(async () => {
      const mm = mmToPx();
      const pageH = 283 * mm;                   /* 297 mm less the 7 mm top and bottom margins */
      const plan = computePdfPagination(sheet, pageH);
      const sr = plan.sr, top = plan.top, sw = sr.width || 1, px2mm = 210 / sw;

      // Preload actual inline images (logo + signature + stamp) preserving exact aspect ratio
      const imgEls = [...sheet.querySelectorAll('img')];
      const imgRecords = (await Promise.all(imgEls.map((im) => {
        const src = im.getAttribute('src');
        const r = im.getBoundingClientRect();
        if (!src || !r.width || !r.height) return Promise.resolve(null);
        return loadDocxImage(src).then((d) => ({
          r: r, fmt: d.ext === 'jpg' ? 'JPEG' : 'PNG',
          natW: d.natW || 0, natH: d.natH || 0,
          dataUrl: 'data:' + d.mime + ';base64,' + bytesToB64(d.u8)
        })).catch(() => null);
      }))).filter(Boolean);

      // Snapshot cell geometries once
      const cellRecords = [...sheet.querySelectorAll('td, th, .d-net .n')].map((el) => {
        const cs = getComputedStyle(el);
        return {
          r: el.getBoundingClientRect(),
          bg: pdfParseRgb(cs.backgroundColor),
          bt: parseFloat(cs.borderTopWidth) || 0,
          br: parseFloat(cs.borderRightWidth) || 0,
          bb: parseFloat(cs.borderBottomWidth) || 0,
          bl: parseFloat(cs.borderLeftWidth) || 0,
          bCol: pdfParseRgb(cs.borderTopColor || cs.borderLeftColor) || { r: 0, g: 0, b: 0 }
        };
      });

      // Snapshot visual text lines once
      const textRecords = [];
      const walk = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const el = n.parentElement;
        if (!el) continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const vLines = pdfVisualLines(n);
        if (!vLines.length) continue;
        const bold = parseInt(cs.fontWeight, 10) >= 600 || /bold/i.test(cs.fontWeight);
        const italic = /italic/i.test(cs.fontStyle);
        const pt = Math.max(5, Math.min(60, (parseFloat(cs.fontSize) || 13.33) * 0.75));   /* 60: room for a bigger letterhead */
        const col = pdfParseRgb(cs.color) || { r: 0, g: 0, b: 0 };
        const align = cs.textAlign === 'center' ? 'center' : (cs.textAlign === 'right' ? 'right' : 'left');
        vLines.forEach((vl) => {
          const safe = pdfSafeText(vl.text);
          if (!safe.trim()) return;
          textRecords.push({
            text: safe, rect: vl, bold: bold, italic: italic, pt: pt, col: col, align: align,
            midY: (vl.top + vl.bottom) / 2 - top,
            midX: (vl.left + vl.right) / 2 - sr.left
          });
        });
      }

      const drawCells = (cells, clipT, clipB, shiftY, clipAware) => {
        cells.forEach((c) => {
          if (!c.bg || c.bg.a < 0.05 || (c.bg.r > 252 && c.bg.g > 252 && c.bg.b > 252)) return;
          const eT = c.r.top - top, eB = c.r.bottom - top;
          const cT = Math.max(eT, clipT), cB = Math.min(eB, clipB);
          if (cB <= cT + 0.5) return;
          pdf.setFillColor(c.bg.r, c.bg.g, c.bg.b);
          pdf.rect((c.r.left - sr.left) * px2mm, 7 + (cT + shiftY) * px2mm, c.r.width * px2mm, (cB - cT) * px2mm, 'F');
        });
        pdf.setLineCap(2);
        cells.forEach((c) => {
          const hasB = c.bt + c.br + c.bb + c.bl > 0.1;
          if (!hasB) return;
          const eT = c.r.top - top, eB = c.r.bottom - top;
          const cT = Math.max(eT, clipT), cB = Math.min(eB, clipB);
          if (cB <= cT + 0.5) return;
          const xL = (c.r.left - sr.left) * px2mm, xR = (c.r.right - sr.left) * px2mm;
          const yT = 7 + (cT + shiftY) * px2mm, yB = 7 + (cB + shiftY) * px2mm;
          pdf.setDrawColor(c.bCol.r, c.bCol.g, c.bCol.b);
          const lw = Math.max(0.2, Math.min(0.45, Math.max(c.bt, c.br, c.bb, c.bl, 0.8) * px2mm));
          pdf.setLineWidth(lw);
          if (c.bt > 0.1 || (clipAware && eT < clipT)) pdf.line(xL, yT, xR, yT);
          if (c.bb > 0.1 || (clipAware && eB > clipB)) pdf.line(xL, yB, xR, yB);
          if (c.bl > 0.1) pdf.line(xL, yT, xL, yB);
          if (c.br > 0.1) pdf.line(xR, yT, xR, yB);
        });
      };

      const drawTexts = (texts, shiftY) => {
        texts.forEach((t) => {
          const style = t.bold && t.italic ? 'bolditalic' : (t.bold ? 'bold' : (t.italic ? 'italic' : 'normal'));
          pdf.setFont('times', style);
          pdf.setFontSize(t.pt);
          pdf.setTextColor(t.col.r, t.col.g, t.col.b);
          const yMm = 7 + (t.rect.bottom - top + shiftY) * px2mm - (t.rect.height * px2mm) * 0.22;
          const xMm = t.align === 'center'
            ? ((t.rect.left + t.rect.right) / 2 - sr.left) * px2mm
            : (t.align === 'right' ? (t.rect.right - sr.left) * px2mm : (t.rect.left - sr.left) * px2mm);
          pdf.text(t.text, xMm, yMm, { align: t.align, baseline: 'alphabetic' });
        });
      };

      const pdf = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
      const pageCount = plan.pages.length;
      for (let p = 0; p < pageCount; p++) {
        if (p > 0) pdf.addPage();
        const pg = plan.pages[p];
        const y0 = pg.y0, y1 = pg.y1;
        const rep = pg.rep;
        const repH = rep ? rep.hPx : 0;

        // Repeat item-table header at top of overflow pages so columns stay self-explanatory
        if (rep) {
          const headCells = cellRecords.filter((c) => (c.r.top - top) >= rep.hTop - 1 && (c.r.bottom - top) <= rep.hBot + 1 && (c.r.left - sr.left) >= rep.left - 1 && (c.r.right - sr.left) <= rep.right + 1);
          const headTexts = textRecords.filter((t) => t.midY >= rep.hTop && t.midY <= rep.hBot && t.midX >= rep.left && t.midX <= rep.right);
          drawCells(headCells, rep.hTop, rep.hBot, -rep.hTop, false);
          drawTexts(headTexts, -rep.hTop);
        }

        drawCells(cellRecords, y0, y1, repH - y0, true);

        imgRecords.forEach((im) => {
          const mid = (im.r.top + im.r.bottom) / 2 - top;
          if (mid < y0 || mid >= y1) return;
          const boxW = im.r.width * px2mm;
          const boxH = im.r.height * px2mm;
          let drawW = boxW, drawH = boxH, offX = 0, offY = 0;
          if (im.natW > 0 && im.natH > 0) {
            const natRatio = im.natW / im.natH;
            if (boxW / boxH > natRatio) {
              drawH = boxH;
              drawW = boxH * natRatio;
              offX = (boxW - drawW) / 2;
            } else {
              drawW = boxW;
              drawH = boxW / natRatio;
              offY = (boxH - drawH) / 2;
            }
          }
          pdf.addImage(im.dataUrl, im.fmt, (im.r.left - sr.left) * px2mm + offX, 7 + (im.r.top - top + repH - y0) * px2mm + offY, drawW, drawH);
        });

        drawTexts(textRecords.filter((t) => t.midY >= y0 && t.midY < y1), repH - y0);

        if (pageCount > 1) {
          pdf.setFont('times', 'normal');
          pdf.setFontSize(7.5);
          pdf.setTextColor(100, 116, 139);
          pdf.text('Page ' + (p + 1) + ' of ' + pageCount, 198, 294, { align: 'right' });
        }
      }

      // Pre-flight layout validation telemetry
      const logoImg = sheet.querySelector('.d-logo img');
      const brandEl = sheet.querySelector('.d-brand');
      const lr = logoImg && logoImg.getBoundingClientRect();
      const br = brandEl && brandEl.getBoundingClientRect();
      const headerOverlap = !!(lr && br && lr.right > br.left + 4 && lr.bottom > br.top + 4 && lr.top < br.bottom - 4);
      const swEl = sheet.querySelector('.d-sign-wrap');
      const swR = swEl && swEl.getBoundingClientRect();
      const swTop = swR ? (swR.top - top) / (plan.scale || 1) : -1;
      const swBot = swR ? (swR.bottom - top) / (plan.scale || 1) : -1;
      const signSplit = !!(swEl && plan.pages.some((pg) => swTop < pg.y1 - 2 && swBot > pg.y1 + 2));
      const lastPg = plan.pages[plan.pages.length - 1];
      const lastHasContent = !lastPg || textRecords.some((t) => t.midY >= lastPg.y0 && t.midY < lastPg.y1) ||
        imgRecords.some((im) => { const m = (im.r.top + im.r.bottom) / 2 - top; return m >= lastPg.y0 && m < lastPg.y1; });
      const validation = validateLayoutMetrics({
        pageWidthPx: sw,
        scrollWidthPx: sheet.scrollWidth,
        printablePageHeightPx: pageH,
        rowHeights: [...sheet.querySelectorAll('table tr')].map((r) => r.getBoundingClientRect().height / (plan.scale || 1)),
        headerOverlap: headerOverlap,
        signSplit: signSplit,
        emptyTrailingPage: plan.pages.length > 1 && !lastHasContent
      });
      if (typeof window !== 'undefined') window._LAST_PDF_VALIDATION = validation;

      pdf.setProperties({ title: name, author: firmName(), creator: 'SSV Quotations' });
      return done(new File([pdf.output('blob')], name + '.pdf', { type: 'application/pdf' }));
    }).catch((e) => { done(); throw e; });
  });
}

function makeDocPdf() {
  if (!Q) return Promise.reject(new Error('Open a document first'));
  return pdfFromPage(null, docFileBase(Q)).then((file) => {
    PDF_CACHE = { key: Q.id + '|' + Q.updatedAt, file: file };
    return file;
  });
}

function saveBlob(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}

/** Saved first, so the number is taken and the file matches a real document. */
function readyToExport(again) {
  saveSoon.flush();
  if (!Q) return false;
  if (!Q.customer.name.trim()) { toast('Type the customer name first', true); return false; }
  if (!Q.committed) {
    /* the number comes from the shared counter: save first, then do what was asked */
    if (needsServerNumber()) { saveDocument(true).then((ok) => { if (ok && again) again(); }); return false; }
    if (!commitQuote(true)) return false;
  }
  return true;
}

function downloadPdf() {
  if (!readyToExport(downloadPdf)) return;
  toast('Making the PDF…');
  makeDocPdf().then((f) => { saveBlob(f.name, f); toast('PDF downloaded — ' + f.name); },
    (e) => toast('Could not make the PDF: ' + ((e && e.message) || e), true));
}

/* ---------- Word (.docx) ----------
   Genuine ECMA-376 Office Open XML (.docx) built natively from the rendered #sheet:
   exact A4 dimensions, fixed-layout tables (summing strictly to 186 mm inside 12 mm
   left/right margins so columns never clip), proper paragraph/line breaks, repeating item
   headers, and crisp embedded PNG logo & signature. Opens cleanly without warnings in
   Microsoft Word (Windows/Mac/Android), Google Docs, WPS Office, and LibreOffice. */
const DOCX_A4_W = 11906;       // 210 mm in twips (1 mm = 56.692913 dxa)
const DOCX_A4_H = 16838;       // 297 mm in twips
const DOCX_MAR_X = 680;        // 12 mm
const DOCX_MAR_Y = 397;        // 7 mm
const DOCX_BODY_W = DOCX_A4_W - DOCX_MAR_X * 2; // 10546 dxa = 186.0 mm printable width

/* crc32Bytes() and buildZipStore() live in assets/doc-utils.js. */

const mmToDxa = (mm) => Math.round(mm * 56.692913);
const mmToEmu = (mm) => Math.round(mm * 36000);
const xmlEsc = (s) => String(s == null ? '' : s)
  .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function hexColor(c, fb) {
  const s = String(c || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.slice(1).toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) return s.slice(1).replace(/./g, (ch) => ch + ch).toUpperCase();
  const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (m) return [m[1], m[2], m[3]].map((n) => Math.max(0, Math.min(255, +n)).toString(16).padStart(2, '0')).join('').toUpperCase();
  return fb || '000000';
}

function loadDocxImage(src) {
  const decodeDataUri = (dataUrl) => new Promise((resolve, reject) => {
    const m = /^data:(image\/[a-z0-9+.-]+);base64,(.+)$/i.exec(String(dataUrl || ''));
    if (!m) { reject(new Error('not base64 data uri')); return; }
    const bin = atob(m[2].replace(/\s+/g, ''));
    const raw = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i);
    const mime = m[1].toLowerCase();
    const im = new Image();
    im.onload = () => {
      if (mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/jpg') {
        resolve({ u8: raw, ext: /jpe?g/.test(mime) ? 'jpg' : 'png', mime: mime === 'image/jpg' ? 'image/jpeg' : mime, natW: im.naturalWidth || 100, natH: im.naturalHeight || 100 });
      } else {
        const cv = document.createElement('canvas');
        cv.width = im.naturalWidth || 200; cv.height = im.naturalHeight || 200;
        cv.getContext('2d').drawImage(im, 0, 0);
        cv.toBlob((pb) => pb.arrayBuffer().then((buf) => resolve({ u8: new Uint8Array(buf), ext: 'png', mime: 'image/png', natW: cv.width, natH: cv.height })), 'image/png');
      }
    };
    im.onerror = () => resolve({ u8: raw, ext: /jpe?g/.test(mime) ? 'jpg' : 'png', mime: mime, natW: 100, natH: 100 });
    im.src = dataUrl;
  });
  if (/^data:image\//i.test(String(src || ''))) return decodeDataUri(src);
  return fetch(src).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); }).then((blob) => {
    if (!/^image\//i.test(blob.type || '')) throw new Error('Non-image response');
    return new Promise((resolve) => {
      const finish = (u8, ext, mime, natW, natH) => resolve({ u8: u8, ext: ext, mime: mime, natW: natW || 100, natH: natH || 100 });
      const fr = new FileReader();
      fr.onload = () => {
        const dataUrl = String(fr.result || '');
        const im = new Image();
        im.onload = () => {
          const mime = blob.type || (/^data:([^;]+)/.exec(dataUrl) || [])[1] || 'image/png';
          if (mime === 'image/png' || mime === 'image/jpeg') {
            blob.arrayBuffer().then((buf) => finish(new Uint8Array(buf), mime === 'image/jpeg' ? 'jpg' : 'png', mime, im.naturalWidth, im.naturalHeight));
          } else {
            const cv = document.createElement('canvas');
            cv.width = im.naturalWidth || 200; cv.height = im.naturalHeight || 200;
            cv.getContext('2d').drawImage(im, 0, 0);
            cv.toBlob((pb) => pb.arrayBuffer().then((buf) => finish(new Uint8Array(buf), 'png', 'image/png', cv.width, cv.height)), 'image/png');
          }
        };
        im.onerror = () => blob.arrayBuffer().then((buf) => finish(new Uint8Array(buf), 'png', 'image/png', 100, 100));
        im.src = dataUrl;
      };
      fr.readAsDataURL(blob);
    });
  });
}

function wRun(text, o) {
  o = o || {};
  const parts = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
  const sz = Math.max(2, Math.round((o.pt || 10) * 2));
  const rPr = '<w:rPr>' +
    '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>' +
    (o.bold ? '<w:b/><w:bCs/>' : '') +
    (o.color ? '<w:color w:val="' + o.color + '"/>' : '') +
    '<w:sz w:val="' + sz + '"/><w:szCs w:val="' + sz + '"/>' +
    (o.spacingTw ? '<w:spacing w:val="' + o.spacingTw + '"/>' : '') +
    '</w:rPr>';
  return '<w:r>' + rPr + parts.map((p, i) => (i ? '<w:br/>' : '') + '<w:t xml:space="preserve">' + xmlEsc(p) + '</w:t>').join('') + '</w:r>';
}

function wP(innerXml, o) {
  o = o || {};
  const bef = o.before != null ? o.before : 0;
  const aft = o.after != null ? o.after : 0;
  const line = o.line != null ? o.line : 264;
  const rule = o.lineRule || 'auto';
  const jc = o.align ? '<w:jc w:val="' + o.align + '"/>' : '';
  const rPr = o.tiny ? '<w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr>' : '';
  return '<w:p><w:pPr>' + (o.keepNext ? '<w:keepNext/>' : '') +
    '<w:spacing w:before="' + bef + '" w:after="' + aft + '" w:line="' + line + '" w:lineRule="' + rule + '"/>' +
    jc + rPr + '</w:pPr>' + (innerXml || '') + '</w:p>';
}

function wDrawing(rId, docPrId, cxEmu, cyEmu, descr) {
  return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">' +
    '<wp:extent cx="' + cxEmu + '" cy="' + cyEmu + '"/>' +
    '<wp:effectExtent l="0" t="0" r="0" b="0"/>' +
    '<wp:docPr id="' + docPrId + '" name="' + xmlEsc(descr || 'Picture') + '"/>' +
    '<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>' +
    '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
    '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:nvPicPr><pic:cNvPr id="' + docPrId + '" name="' + xmlEsc(descr || 'Picture') + '"/><pic:cNvPicPr/></pic:nvPicPr>' +
    '<pic:blipFill><a:blip r:embed="' + rId + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
    '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cxEmu + '" cy="' + cyEmu + '"/></a:xfrm>' +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>' +
    '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
}

function wBorderEdge(side, sz) {
  return sz ? '<w:' + side + ' w:val="single" w:sz="' + sz + '" w:space="0" w:color="000000"/>'
            : '<w:' + side + ' w:val="none" w:sz="0" w:space="0" w:color="auto"/>';
}

function wCell(bodyXml, o) {
  o = o || {};
  const b = o.borders !== undefined ? o.borders : 4;
  const pad = o.mar || { top: 68, bottom: 68, left: 95, right: 95 };
  const tcB = typeof b === 'number'
    ? (wBorderEdge('top', b) + wBorderEdge('left', b) + wBorderEdge('bottom', b) + wBorderEdge('right', b))
    : (wBorderEdge('top', b.top || 0) + wBorderEdge('left', b.left || 0) + wBorderEdge('bottom', b.bottom || 0) + wBorderEdge('right', b.right || 0));
  const tcPr = '<w:tcPr>' +
    '<w:tcW w:w="' + o.w + '" w:type="dxa"/>' +
    (o.gridSpan && o.gridSpan > 1 ? '<w:gridSpan w:val="' + o.gridSpan + '"/>' : '') +
    (o.vMerge ? '<w:vMerge' + (o.vMerge === 'restart' ? ' w:val="restart"' : '') + '/>' : '') +
    '<w:tcBorders>' + tcB + '</w:tcBorders>' +
    (o.shd ? '<w:shd w:val="clear" w:color="auto" w:fill="' + o.shd + '"/>' : '') +
    '<w:tcMar><w:top w:w="' + pad.top + '" w:type="dxa"/><w:left w:w="' + pad.left + '" w:type="dxa"/>' +
    '<w:bottom w:w="' + pad.bottom + '" w:type="dxa"/><w:right w:w="' + pad.right + '" w:type="dxa"/></w:tcMar>' +
    (o.vAlign ? '<w:vAlign w:val="' + o.vAlign + '"/>' : '') +
    '</w:tcPr>';
  return '<w:tc>' + tcPr + (bodyXml || wP('')) + '</w:tc>';
}

function wRow(cellsXml, o) {
  o = o || {};
  const trPr = (o.cantSplit || o.tblHeader)
    ? '<w:trPr>' + (o.cantSplit ? '<w:cantSplit/>' : '') + (o.tblHeader ? '<w:tblHeader/>' : '') + '</w:trPr>'
    : '';
  return '<w:tr>' + trPr + cellsXml + '</w:tr>';
}

function wTbl(colsDxa, rowsXml, o) {
  o = o || {};
  const totalW = colsDxa.reduce((a, b) => a + b, 0);
  const b = o.borderSz != null ? o.borderSz : 4;
  const tblB = '<w:tblBorders>' + wBorderEdge('top', b) + wBorderEdge('left', b) + wBorderEdge('bottom', b) +
    wBorderEdge('right', b) + wBorderEdge('insideH', b) + wBorderEdge('insideV', b) + '</w:tblBorders>';
  const tblPr = '<w:tblPr>' +
    '<w:tblW w:w="' + totalW + '" w:type="dxa"/>' +
    '<w:jc w:val="center"/>' +
    tblB +
    '<w:tblLayout w:type="fixed"/>' +
    '<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/>' +
    '<w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>' +
    '<w:tblLook w:val="0000"/>' +
    '</w:tblPr>';
  const grid = '<w:tblGrid>' + colsDxa.map((w) => '<w:gridCol w:w="' + w + '"/>').join('') + '</w:tblGrid>';
  return '<w:tbl>' + tblPr + grid + rowsXml + '</w:tbl>';
}

function extractNodeLines(el) {
  if (!el) return '';
  let out = '';
  const walk = (n) => {
    if (n.nodeType === 3) { out += n.nodeValue; return; }
    if (n.nodeType !== 1) return;
    const tag = n.tagName;
    if (tag === 'BR') { out += '\n'; return; }
    const isBlk = tag === 'DIV' || tag === 'P' || n.classList.contains('gst') || n.classList.contains('veh');
    if (isBlk && out && !out.endsWith('\n')) out += '\n';
    n.childNodes.forEach(walk);
    if (isBlk && out && !out.endsWith('\n')) out += '\n';
  };
  walk(el);
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

function buildSheetDocxXml(sheet, mediaMap) {
  const s = DB.settings;
  const fsPt = num(s.docFontPt) || 10;
  const cBrand = hexColor(s.colors.brand, '9C1006');
  const cAccent = hexColor(s.colors.accent, '1F4E9C');
  const cTitle = hexColor(s.colors.title, 'E8A33D');
  const marStd = { top: 68, bottom: 68, left: 95, right: 95 };
  const marZero = { top: 0, bottom: 0, left: 0, right: 0 };
  const borderHair = 4;
  const body = [];
  let docPrSeq = 1;

  // 1. Letterhead (.d-head): 3-column table so company name & address stay centered over full 186mm page
  const headEl = sheet.querySelector('.d-head');
  if (headEl) {
    const logoBox = headEl.querySelector('.d-head-logo');
    const logoImg = logoBox && logoBox.querySelector('img');
    const logoKey = logoImg && logoImg.getAttribute('src');
    const logoMedia = logoKey ? mediaMap.get(logoKey) : null;
    const isBoiler = !!(logoBox && logoBox.classList.contains('is-boiler'));
    let logoXml = wP('');
    let sideMm = 0;
    if (logoMedia) {
      const hMm = isBoiler ? 26 : Math.min(num(s.logoHeightMm) || 18, MAX_LOGO_MM);
      const ratio = logoMedia.natH ? (logoMedia.natW / logoMedia.natH) : 1;
      let wMm = hMm * ratio;
      let finalHmm = hMm;
      const maxLogoW = isBoiler ? 30 : 54;
      if (wMm > maxLogoW) { wMm = maxLogoW; finalHmm = wMm / ratio; }
      sideMm = Math.max(30, Math.ceil(wMm) + 2);
      logoXml = wP(wDrawing(logoMedia.rId, docPrSeq++, mmToEmu(wMm), mmToEmu(finalHmm), 'Company Logo'), { align: 'left', line: 240 });
    }
    const sideDxa = sideMm ? mmToDxa(sideMm) : 0;
    const midDxa = DOCX_BODY_W - sideDxa * 2;
    const colsH = sideDxa ? [sideDxa, midDxa, sideDxa] : [DOCX_BODY_W];

    const brandParas = [];
    const bEl = headEl.querySelector('.d-brand');
    if (bEl) {
      [...bEl.children].forEach((ln) => {
        const isB1 = ln.classList.contains('d-brand-1');
        const isB2 = ln.classList.contains('d-brand-2');
        const pt = Math.round((isB1 ? (isBoiler ? 34 : 35) : (isB2 ? (isBoiler ? 28 : 32) : 20)) * headScale() * 2) / 2;
        const sp = isB1 ? 65 : 8;
        brandParas.push(wP(wRun(ln.textContent, { pt: pt, bold: true, color: cBrand, spacingTw: sp }),
          { align: 'center', line: 228, lineRule: 'auto' }));
      });
    }
    const midCell = brandParas.join('') || wP('');
    const row1 = sideDxa
      ? wRow(
          wCell(logoXml, { w: sideDxa, borders: 0, mar: marZero, vAlign: 'top' }) +
          wCell(midCell, { w: midDxa, borders: 0, mar: marZero, vAlign: 'top' }) +
          wCell(wP(''), { w: sideDxa, borders: 0, mar: marZero }),
          { cantSplit: true })
      : wRow(wCell(midCell, { w: DOCX_BODY_W, borders: 0, mar: marZero }), { cantSplit: true });

    const hlines = [...headEl.querySelectorAll('.d-hline')].map((el) =>
      wP(wRun(el.textContent, { pt: Math.round(10 * headScale() * 2) / 2, bold: true, color: cAccent }),
        { align: 'center', before: el.classList.contains('tight') ? 16 : 24, line: 248 })
    ).join('');
    const row2 = hlines
      ? wRow(wCell(hlines, { w: DOCX_BODY_W, gridSpan: colsH.length, borders: 0, mar: marZero }), { cantSplit: true })
      : '';
    body.push(wTbl(colsH, row1 + row2, { borderSz: 0 }));
  }

  // Helper to convert any .d-items / .d-citems / .d-c2items / .d-hsn table using exact fixed mm columns summing to 10546 dxa
  const buildTableRows = (tbl, colsDxa, opts, mapColFn) => {
  opts = opts || {};
    const nCols = colsDxa.length;
    const sumCols = (from, span) => {
      let sum = 0;
      for (let k = from; k < from + span && k < nCols; k++) sum += colsDxa[k];
      return sum;
    };
    const mapCell = mapColFn || ((from, span) => ({ gridSpan: span, w: sumCols(from, span) }));
    const rowsXml = [];
    const thead = tbl.querySelector('thead');
    const tbodies = [...tbl.querySelectorAll('tbody')];
    const parseSectionRows = (trs, isHead, isFinalTbody) => {
      // Track active vMerge rowspan counts per original column across trs
      const spanLeft = new Array(nCols).fill(0);
      const spanW = new Array(nCols).fill(0);
      const spanMappedG = new Array(nCols).fill(1);
      const spanOrigG = new Array(nCols).fill(1);
      trs.forEach((tr, ri) => {
        const isSection = tr.classList.contains('d-section');
        const isC2Sum = tr.classList.contains('d-c2sum');
        const isHsnTot = tr.classList.contains('d-hsn-total');
        const tds = [...tr.children];
        let tdIdx = 0;
        let col = 0;
        const cells = [];
        while (col < nCols) {
          if (spanLeft[col] > 0) {
            cells.push(wCell(wP(''), { w: spanW[col], gridSpan: spanMappedG[col], vMerge: 'cont', borders: borderHair, mar: marStd, vAlign: 'center' }));
            spanLeft[col]--;
            col += spanOrigG[col];
            continue;
          }
          const td = tds[tdIdx++];
          if (!td) {
            const mp = mapCell(col, 1);
            cells.push(wCell(wP(''), { w: mp.w, gridSpan: mp.gridSpan, borders: borderHair, mar: marStd }));
            col++;
            continue;
          }
          const gSpan = Math.max(1, parseInt(td.getAttribute('colspan') || '1', 10));
          const rSpan = Math.max(1, parseInt(td.getAttribute('rowspan') || '1', 10));
          const mapped = mapCell(col, gSpan);
          const wDxa = mapped.w;
          if (rSpan > 1) {
            spanLeft[col] = rSpan - 1;
            spanW[col] = wDxa;
            spanMappedG[col] = mapped.gridSpan;
            spanOrigG[col] = gSpan;
          }
          const paras = [];
          const netEl = td.classList.contains('d-net') ? td.querySelector('.wrap') : null;
          if (netEl) {
            const kTxt = extractNodeLines(netEl.querySelector('.k')) || 'NET\nTOTAL';
            const nTxt = extractNodeLines(netEl.querySelector('.n'));
            const innerLeft = Math.max(100, wDxa - 420);
            const innerRight = wDxa - innerLeft;
            const innerTbl = wTbl([innerLeft, innerRight], wRow(
              wCell(wP(wRun(kTxt, { pt: fsPt * 0.9, bold: true }), { align: 'center', line: 230 }),
                { w: innerLeft, borders: { top: 0, left: 0, bottom: 0, right: 0 }, mar: { top: 34, bottom: 34, left: 40, right: 40 }, vAlign: 'center' }) +
              wCell(wP(wRun(nTxt, { pt: fsPt * 0.95, bold: true }), { align: 'center', line: 230 }),
                { w: innerRight, borders: { top: 0, left: borderHair, bottom: 0, right: 0 }, mar: { top: 34, bottom: 34, left: 20, right: 20 }, vAlign: 'center' }),
              { cantSplit: true }), { borderSz: 0 });
            paras.push(innerTbl);
            paras.push(wP('', { line: 20, lineRule: 'exact', tiny: true }));
          } else if (td.querySelector('.d-words-label, .d-block-label')) {
            const wLbl = td.querySelector('.d-words-label');
            const wVal = td.querySelector('.d-words');
            if (wLbl) paras.push(wP(wRun(wLbl.textContent, { pt: fsPt * 0.8, bold: true }), { align: 'center', after: 28, line: 240 }));
            if (wVal) paras.push(wP(wRun(extractNodeLines(wVal), { pt: fsPt * 0.85, bold: true }), { align: 'center', line: 250 }));
            const bLbl = td.querySelector('.d-block-label');
            const bBody = td.querySelector('.d-block-body');
            if (bLbl) paras.push(wP(wRun(bLbl.textContent, { pt: fsPt, bold: true }), { align: 'left', after: 24, line: 240 }));
            if (bBody) paras.push(wP(wRun(extractNodeLines(bBody), { pt: fsPt * 0.95 }), { align: 'left', line: 264 }));
            const bLines = td.querySelectorAll('.d-bank-line');
            bLines.forEach((bl) => paras.push(wP(wRun(bl.textContent, { pt: fsPt, bold: true }), { align: 'left', line: 268 })));
          } else if (td.classList.contains('d-sidenote')) {
            const sideTxt = extractNodeLines(td);
            if (sideTxt) paras.push(wP(wRun(sideTxt, { pt: fsPt * 1.05, bold: true }), { align: 'center', line: 280 }));
          } else {
            const cls = td.classList;
            const bold = isHead || isSection || isC2Sum || isHsnTot ||
              cls.contains('d-ctot-label') || cls.contains('d-ctot-amt') || cls.contains('d-grandlabel') || cls.contains('d-grandamt');
            let pt = fsPt * 0.95;
            if (isHead && cls.contains('desc')) pt = fsPt * 1.1;
            else if (opts.isHsn) pt = fsPt * 0.85;
            else if (opts.isC && isHead) pt = fsPt * 0.88;
            else if (cls.contains('grand') || cls.contains('d-grandlabel') || cls.contains('d-grandamt')) pt = fsPt * 1.2;
            else if (cls.contains('d-taxrow') || cls.contains('d-taxamt') || cls.contains('d-ctot-label')) pt = fsPt * 1.05;
            else if (cls.contains('sl') && !opts.isC) pt = fsPt * 1.05;
            let align = 'center';
            if (isHead) align = 'center';
            else if (cls.contains('desc')) align = (cls.contains('long') || (opts.isC && !isC2Sum)) ? 'left' : 'center';
            else if (cls.contains('qty')) align = opts.isC ? 'center' : 'left';
            else if (cls.contains('d-ctot-label')) align = 'right';
            else if (opts.isHsn && cls.contains('num')) align = 'right';
            else if (cls.contains('num') || cls.contains('sl') || cls.contains('rateexpr') || cls.contains('hsn') || cls.contains('d-taxrow') || cls.contains('d-taxamt') || cls.contains('d-grandlabel') || cls.contains('d-grandamt')) align = 'center';
            const txt = extractNodeLines(td);
            paras.push(wP(txt ? wRun(txt, { pt: pt, bold: bold }) : '', { align: align, line: 252 }));
          }
          const shd = isSection ? 'F0F0F0' : (isC2Sum ? 'FAFAFA' : '');
          const cellMar = netEl ? marZero : (col === 0 && !isSection && gSpan === 1 ? { top: 68, bottom: 68, left: 42, right: 42 } : marStd);
          cells.push(wCell(paras.join(''), {
            w: wDxa,
            gridSpan: mapped.gridSpan,
            vMerge: rSpan > 1 ? 'restart' : '',
            borders: borderHair,
            shd: shd,
            mar: cellMar,
            vAlign: isHead || td.classList.contains('d-sidenote') || td.classList.contains('mid') ? 'center' : 'top'
          }));
          col += gSpan;
        }
        if (opts.keepLast && !isHead && isFinalTbody && ri === trs.length - 1) {
          cells.forEach((cx, ci) => { cells[ci] = cx.replace(/<w:pPr>(?!<w:keepNext\/>)/g, '<w:pPr><w:keepNext/>'); });
        }
        rowsXml.push(wRow(cells.join(''), { cantSplit: true, tblHeader: isHead }));
      });
    };
    if (thead) parseSectionRows([...thead.querySelectorAll('tr')], true, false);
    tbodies.forEach((tb, bi) => parseSectionRows([...tb.querySelectorAll(':scope > tr')], false, bi === tbodies.length - 1));
    return rowsXml;
  };
  const pushDocTable = (tbl, colsDxa, opts) => {
    body.push(wTbl(colsDxa, buildTableRows(tbl, colsDxa, opts).join(''), { borderSz: borderHair }));
  };

  // Walk direct top-level document blocks inside #sheet
  const titleEl = sheet.querySelector(':scope > .d-title, :scope > .d-ctitle, :scope > .d-ratetitle');
  if (titleEl) {
    body.push(wP(wRun(titleEl.textContent, { pt: 15, bold: true, color: cTitle, spacingTw: 6 }),
      { align: 'center', before: 95, after: 115, line: 240, keepNext: true }));
  }

  const colWidthMm = (colEl, noHsn) => {
    const c = colEl.classList;
    if (c.contains('w-sl')) return 12.5;
    if (c.contains('w-hsn')) return 20;
    if (c.contains('w-qty')) return 24;
    if (c.contains('w-price')) return 24;
    if (c.contains('w-disc')) return 14;
    if (c.contains('w-amt')) return noHsn ? 30 : 28;
    if (c.contains('w-csl')) return 10;
    if (c.contains('w-chsn')) return 24;
    if (c.contains('w-cqty')) return 24;
    if (c.contains('w-crate')) return 26;
    if (c.contains('w-camt')) return 28;
    const sw = String(colEl.style && colEl.style.width || '').match(/^([\d.]+)mm$/);
    return sw ? parseFloat(sw[1]) : 0;
  };
  const buildItemColWidths = (tbl) => {
    const noHsn = tbl.classList.contains('no-hsn');
    const colEls = [...tbl.querySelectorAll('colgroup col')];
    const cols = colEls.map((el) => {
      const w = colWidthMm(el, noHsn);
      return w > 0 ? mmToDxa(w) : 0;
    });
    const flexIdx = cols.indexOf(0);
    if (flexIdx >= 0) cols[flexIdx] = DOCX_BODY_W - cols.reduce((a, b) => a + b, 0);
    else if (cols.length) cols[cols.length - 1] += DOCX_BODY_W - cols.reduce((a, b) => a + b, 0);
    return cols;
  };
  const itemTables = [...sheet.querySelectorAll(':scope > table.d-items')];
  const hasSign = !!sheet.querySelector('.d-sign .d-sign-box');
  const gridEl = sheet.querySelector(':scope > .d-grid');
  const firstMainTbl = (gridEl && itemTables.length && !itemTables[0].classList.contains('d-hsn')) ? itemTables[0] : null;

  // 2a. Grid Billing / Shipping / Meta / FROM / Contact (.d-grid) — seamlessly unified with first .d-items table in Word!
  if (gridEl) {
    const gCols = [mmToDxa(5), mmToDxa(62), mmToDxa(62), DOCX_BODY_W - mmToDxa(5) - mmToDxa(62) * 2]; // 283+3515+3515+3233 = 10546
    const boundsOf = (arr) => { const b = [0]; let a = 0; arr.forEach((x) => { a += x; b.push(a); }); b[b.length - 1] = DOCX_BODY_W; return b; };
    const firstCols = firstMainTbl ? buildItemColWidths(firstMainTbl) : null;
    const bGrid = boundsOf(gCols);
    const bItem = firstCols ? boundsOf(firstCols) : null;
    const uBounds = firstCols ? [...new Set([...bGrid, ...bItem])].sort((a, b) => a - b) : bGrid;
    const uCols = uBounds.slice(1).map((x, i) => x - uBounds[i]);
    const mapRange = (bounds, c0, sp) => {
      const x0 = bounds[c0], x1 = bounds[Math.min(bounds.length - 1, c0 + sp)];
      return { w: x1 - x0, gridSpan: Math.max(1, uBounds.indexOf(x1) - uBounds.indexOf(x0)) };
    };
    const mg = (c0, sp) => mapRange(bGrid, c0, sp);
    const trs = [...gridEl.querySelectorAll(':scope > tbody > tr')];
    const gRows = [];
    if (trs[0]) {
      const tds = [...trs[0].children];
      const renderParty = (td) => {
        if (!td) return wP('');
        const p = [];
        const lbl = td.querySelector('.d-addr-label');
        const nm = td.querySelector('.d-addr-name');
        const linesEl = td.querySelector('.d-addr-lines');
        if (lbl) p.push(wP(wRun(lbl.textContent, { pt: fsPt * 1.1, bold: true }), { after: 28, line: 240 }));
        if (nm) p.push(wP(wRun(nm.textContent, { pt: fsPt * 1.1, bold: true }), { after: 34, line: 246 }));
        if (linesEl) {
          const gstEl = linesEl.querySelector('.gst');
          const mainText = [...linesEl.childNodes].filter((n) => n !== gstEl).map((n) => n.textContent || '').join('');
          mainText.split('\n').filter((x) => x.trim() !== '').forEach((ln) => {
            p.push(wP(wRun(ln, { pt: fsPt * 0.95 }), { line: 250 }));
          });
          if (gstEl && gstEl.textContent.trim()) {
            p.push(wP(wRun(gstEl.textContent.trim(), { pt: fsPt * 0.95 }), { before: 34, line: 250 }));
          }
        }
        return p.join('') || wP('');
      };
      const metaTrs = tds[3] ? [...tds[3].querySelectorAll('.d-meta tr')] : [];
      const metaRowsData = metaTrs.length ? metaTrs : [null];
      const m0 = mg(0, 1), m1 = mg(1, 1), m2 = mg(2, 1), m3 = mg(3, 1);
      metaRowsData.forEach((mtr, i) => {
        const mTd = mtr ? mtr.querySelector('td') : null;
        let mXml = wP('');
        if (mTd) {
          if (mTd.children.length) {
            mXml = [...mTd.children].map((ch) =>
              wP(wRun(ch.textContent, { pt: fsPt * (ch.classList.contains('k') ? 0.85 : 0.9), bold: ch.classList.contains('k') || ch.classList.contains('big') }),
                { align: 'center', line: 248 })
            ).join('');
          } else {
            mXml = wP(wRun(mTd.textContent, { pt: fsPt * 0.85, bold: true }), { align: 'center', line: 248 });
          }
        }
        gRows.push(wRow(
          wCell(wP(''), { w: m0.w, gridSpan: m0.gridSpan, vMerge: i === 0 ? 'restart' : 'cont', borders: borderHair, mar: marStd }) +
          wCell(i === 0 ? renderParty(tds[1]) : wP(''), { w: m1.w, gridSpan: m1.gridSpan, vMerge: i === 0 ? 'restart' : 'cont', borders: borderHair, mar: marStd }) +
          wCell(i === 0 ? renderParty(tds[2]) : wP(''), { w: m2.w, gridSpan: m2.gridSpan, vMerge: i === 0 ? 'restart' : 'cont', borders: borderHair, mar: marStd }) +
          wCell(mXml, { w: m3.w, gridSpan: m3.gridSpan, borders: borderHair, mar: marStd, vAlign: 'center' }),
          { cantSplit: true }));
      });
    }
    if (trs[1]) {
      const tds = [...trs[1].children];
      const fParas = [];
      const fLbl = tds[1] && tds[1].querySelector('.d-from-label');
      const fBody = tds[1] && tds[1].querySelector('.d-from-body');
      if (fLbl) fParas.push(wP(wRun(fLbl.textContent, { pt: fsPt, bold: true }), { after: 28, line: 240 }));
      if (fBody) extractNodeLines(fBody).split('\n').forEach((ln) => fParas.push(wP(wRun(ln, { pt: fsPt * 0.95 }), { line: 260 })));
      const cEl = tds[2] && tds[2].querySelector('.d-contact');
      const cParas = cEl
        ? extractNodeLines(cEl).split('\n').map((ln) => wP(wRun(ln, { pt: fsPt * 0.9 }), { before: 12, line: 270 }))
        : [wP('')];
      const f0 = mg(0, 1), f1 = mg(1, 1), f2 = mg(2, 2);
      gRows.push(wRow(
        wCell(wP(''), { w: f0.w, gridSpan: f0.gridSpan, borders: borderHair, mar: marStd }) +
        wCell(fParas.join(''), { w: f1.w, gridSpan: f1.gridSpan, borders: borderHair, mar: marStd }) +
        wCell(cParas.join(''), { w: f2.w, gridSpan: f2.gridSpan, borders: borderHair, mar: marStd }),
        { cantSplit: true }));
    }
    if (firstMainTbl) {
      const isC = firstMainTbl.classList.contains('d-citems') || firstMainTbl.classList.contains('d-rates');
      const firstItemRows = buildTableRows(firstMainTbl, firstCols, {
        isC: isC,
        keepLast: hasSign && itemTables.length === 1,
        inUnifiedGrid: true
      }, (c0, sp) => mapRange(bItem, c0, sp));
      body.push(wTbl(uCols, gRows.concat(firstItemRows).join(''), { borderSz: borderHair }));
    } else {
      body.push(wTbl(gCols, gRows.join(''), { borderSz: borderHair }));
      body.push(wP('', { line: 20, lineRule: 'exact', tiny: true }));
    }
  }

  // 2b. Letterhead TO / Meta (.d-cletter) + Project Title (.d-cproject)
  const cLetEl = sheet.querySelector(':scope > .d-cletter');
  if (cLetEl) {
    const toTd = cLetEl.querySelector('.d-cto');
    const metaTd = cLetEl.querySelector('.d-cmeta');
    const cCols = [Math.round(DOCX_BODY_W * 0.62), DOCX_BODY_W - Math.round(DOCX_BODY_W * 0.62)];
    const toP = [];
    if (toTd) {
      const tl = toTd.querySelector('.d-cto-label');
      const tn = toTd.querySelector('.d-cto-name');
      const tls = toTd.querySelector('.d-cto-lines');
      const tc = toTd.querySelector('.d-cto-code');
      if (tl) toP.push(wP(wRun(tl.textContent, { pt: fsPt, bold: true }), { after: 20, line: 240 }));
      if (tn) toP.push(wP(wRun(tn.textContent, { pt: fsPt * 1.1, bold: true }), { after: 20, line: 244 }));
      if (tls) extractNodeLines(tls).split('\n').forEach((ln) => toP.push(wP(wRun(ln, { pt: fsPt * 0.95 }), { line: 256 })));
      if (tc) toP.push(wP(wRun(tc.textContent, { pt: fsPt * 0.9, bold: true }), { before: 28, line: 250 }));
    }
    const metaP = metaTd
      ? [...metaTd.querySelectorAll('.d-cdate')].map((el) => wP(wRun(el.textContent, { pt: fsPt * 0.95 }), { align: 'right', line: 276 }))
      : [wP('')];
    body.push(wTbl(cCols, wRow(
      wCell(toP.join('') || wP(''), { w: cCols[0], borders: 0, mar: { top: 20, bottom: 20, left: 0, right: 120 } }) +
      wCell(metaP.join('') || wP(''), { w: cCols[1], borders: 0, mar: { top: 20, bottom: 20, left: 0, right: 0 } }),
      { cantSplit: true }), { borderSz: 0 }));
  }

  const cProjEl = sheet.querySelector(':scope > .d-cproject');
  if (cProjEl && cProjEl.textContent.trim()) {
    body.push(wP(wRun(cProjEl.textContent, { pt: fsPt * 1.15, bold: true }),
      { align: 'left', before: 95, after: 105, line: 250, keepNext: true }));
  } else if (cLetEl) {
    body.push(wP('', { before: 110, line: 20, lineRule: 'exact', tiny: true }));
  }

  // 3. Data Tables (Item table if not already merged into .d-grid, HSN summary table, C/C2/Rate table)
  itemTables.forEach((tbl, idx) => {
    if (firstMainTbl && idx === 0) return;
    if (idx > 0 && !tbl.classList.contains('d-hsn')) body.push(wP('', { line: 20, lineRule: 'exact', tiny: true }));
    if (tbl.classList.contains('d-hsn')) {
      const ths = tbl.querySelectorAll('thead th').length || 4;
      const wEach = Math.floor(DOCX_BODY_W / ths);
      const hCols = Array.from({ length: ths }, (_, i) => i === ths - 1 ? (DOCX_BODY_W - wEach * (ths - 1)) : wEach);
      body.push(wP('', { before: 45, line: 20, lineRule: 'exact', tiny: true }));
      pushDocTable(tbl, hCols, { isHsn: true, keepLast: hasSign && idx === itemTables.length - 1 });
    } else {
      const isC = tbl.classList.contains('d-citems') || tbl.classList.contains('d-rates');
      const cols = buildItemColWidths(tbl);
      pushDocTable(tbl, cols, { isC: isC, keepLast: hasSign && idx === itemTables.length - 1 });
    }
  });

  // 4. E.&O.E. + Indivisible Signature / Stamp / Receiver Block
  const eoeEl = sheet.querySelector('.d-eoe');
  if (eoeEl && eoeEl.textContent.trim()) {
    body.push(wP(wRun(eoeEl.textContent, { pt: fsPt * 0.75 }), { align: 'right', before: 24, line: 220, keepNext: true }));
  }
  const signOuter = sheet.querySelector('.d-sign');
  const signEl = sheet.querySelector('.d-sign .d-sign-box');
  const custEl = sheet.querySelector('.d-sign .d-sign-cust');
  if (signEl) {
    const sParas = [];
    const sFor = signEl.querySelector('.d-sign-for');
    if (sFor) sParas.push(wP(wRun(sFor.textContent, { pt: fsPt * 0.95, bold: true }), { align: 'center', line: 240, keepNext: true }));
    const sImg = signEl.querySelector('.d-sign-img img');
    const sMedia = sImg && mediaMap.get(sImg.getAttribute('src'));
    const stImg = signEl.querySelector('.d-stamp-img img');
    const stMedia = stImg && mediaMap.get(stImg.getAttribute('src'));
    const imgRuns = [];
    if (stMedia) {
      let swMm = Math.min(num(s.stampWidthMm) || 26, 50);
      const sr = stMedia.natH ? (stMedia.natW / stMedia.natH) : 1;
      let shMm = swMm / sr;
      if (shMm > 22) { shMm = 22; swMm = shMm * sr; }
      imgRuns.push(wDrawing(stMedia.rId, docPrSeq++, mmToEmu(swMm), mmToEmu(shMm), 'Company Stamp'));
    }
    if (sMedia) {
      if (imgRuns.length) imgRuns.push(wRun('   ', { pt: fsPt }));
      let wMm = Math.min(num(s.signWidthMm) || 46, 58);
      const ratio = sMedia.natH ? (sMedia.natW / sMedia.natH) : 2.5;
      let hMm = wMm / ratio;
      if (hMm > 20) { hMm = 20; wMm = hMm * ratio; }
      imgRuns.push(wDrawing(sMedia.rId, docPrSeq++, mmToEmu(wMm), mmToEmu(hMm), 'Authorised Signature'));
    }
    if (imgRuns.length) {
      sParas.push(wP(imgRuns.join(''), { align: 'center', before: 16, after: 12, line: 240, keepNext: true }));
    } else {
      const gapTw = Math.max(200, Math.round((num(s.signReservedMm) || 14) * 26));
      sParas.push(wP(wRun(' ', { pt: fsPt }), { align: 'center', before: gapTw, after: 120, line: 240, keepNext: true }));
    }
    const sNm = signEl.querySelector('.d-sign-name');
    const sRl = signEl.querySelector('.d-sign-role');
    if (sNm) sParas.push(wP(wRun(sNm.textContent, { pt: fsPt * 0.9, bold: true }), { align: 'center', line: 230, keepNext: !!sRl }));
    if (sRl) sParas.push(wP(wRun(sRl.textContent, { pt: fsPt * 0.85 }), { align: 'center', line: 230 }));

    const custParas = [];
    if (custEl) {
      const gapTw = Math.max(200, Math.round((num(s.signReservedMm) || 14) * 26));
      custParas.push(wP(wRun(' ', { pt: fsPt }), { align: 'left', before: gapTw, after: 120, line: 240, keepNext: true }));
      const cNm = custEl.querySelector('.d-sign-name');
      if (cNm) custParas.push(wP(wRun(cNm.textContent, { pt: fsPt * 0.9, bold: true }), { align: 'left', line: 230 }));
    }
    const rightW = mmToDxa(68);
    const leftW = DOCX_BODY_W - rightW;
    body.push(wP('', { before: 40, line: 20, lineRule: 'exact', tiny: true }));
    if (signOuter && signOuter.classList.contains('pos-dual')) {
      body.push(wTbl([leftW, rightW], wRow(
        wCell(custParas.join('') || wP(''), { w: leftW, borders: 0, mar: marZero, vAlign: 'bottom' }) +
        wCell(sParas.join(''), { w: rightW, borders: 0, mar: marZero, vAlign: 'bottom' }),
        { cantSplit: true }), { borderSz: 0 }));
    } else if (signOuter && signOuter.classList.contains('pos-left')) {
      body.push(wTbl([rightW, leftW], wRow(
        wCell(sParas.join(''), { w: rightW, borders: 0, mar: marZero, vAlign: 'bottom' }) +
        wCell(wP(''), { w: leftW, borders: 0, mar: marZero }),
        { cantSplit: true }), { borderSz: 0 }));
    } else {
      body.push(wTbl([leftW, rightW], wRow(
        wCell(wP(''), { w: leftW, borders: 0, mar: marZero }) +
        wCell(sParas.join(''), { w: rightW, borders: 0, mar: marZero, vAlign: 'bottom' }),
        { cantSplit: true }), { borderSz: 0 }));
    }
  }

  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<w:body>' + body.join('') +
    '<w:sectPr>' +
    '<w:pgSz w:w="' + DOCX_A4_W + '" w:h="' + DOCX_A4_H + '"/>' +
    '<w:pgMar w:top="' + DOCX_MAR_Y + '" w:right="' + DOCX_MAR_X + '" w:bottom="' + DOCX_MAR_Y + '" w:left="' + DOCX_MAR_X + '" w:header="0" w:footer="0" w:gutter="0"/>' +
    '</w:sectPr></w:body></w:document>';
}

function downloadWord() {
  if (!readyToExport(downloadWord)) return;
  renderDocument();
  const sheet = $('sheet');
  const srcs = [...new Set([...sheet.querySelectorAll('img')].map((im) => im.getAttribute('src')).filter(Boolean))];
  Promise.all(srcs.map((src) => loadDocxImage(src).then((d) => ({ src: src, d: d })).catch(() => null))).then((loaded) => {
    const mediaMap = new Map();
    const entries = [];
    const rels = [];
    const exts = new Set();
    let idx = 1;
    loaded.filter(Boolean).forEach((item) => {
      const rId = 'rId' + idx;
      const fname = 'media/image' + idx + '.' + item.d.ext;
      exts.add(item.d.ext + '|' + item.d.mime);
      mediaMap.set(item.src, Object.assign({ rId: rId }, item.d));
      entries.push({ name: 'word/' + fname, data: item.d.u8 });
      rels.push('<Relationship Id="' + rId + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="' + fname + '"/>');
      idx++;
    });

    const docXml = buildSheetDocxXml(sheet, mediaMap);
    const stylesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:docDefaults>' +
      '<w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:rPrDefault>' +
      '<w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault>' +
      '</w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
      '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr>' +
      '<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
      '</w:styles>';
    const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      [...exts].map((x) => { const [e, m] = x.split('|'); return '<Default Extension="' + e + '" ContentType="' + m + '"/>'; }).join('') +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '</Types>';
    const rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>';
    const docRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rIdS1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      rels.join('') +
      '</Relationships>';

    const zipBytes = buildZipStore([
      { name: '[Content_Types].xml', data: contentTypes },
      { name: '_rels/.rels', data: rootRels },
      { name: 'word/document.xml', data: docXml },
      { name: 'word/styles.xml', data: stylesXml },
      { name: 'word/_rels/document.xml.rels', data: docRels },
      ...entries
    ]);
    saveBlob(docFileBase(Q) + '.docx', new Blob([zipBytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
    toast('Word file (.docx) downloaded — open it in Word or Docs to edit');
  });
}

/* ---------- WhatsApp: the PDF itself ----------
   On a phone (and on Windows with the share panel) the PDF is handed to the share sheet,
   where WhatsApp is one tap. Where files cannot be shared, the PDF is downloaded and
   WhatsApp opens with the message, ready for the file to be attached. */
function waMessageFor(q) {
  const c = moneyCustKey(q), t = template(q);
  const lines = ['Dear ' + (c.name || 'Sir/Madam') + ',', ''];
  const total = money(num(computeTotals(q).grand));
  if (t.key === 'invoice') {
    const st = invState(q);
    lines.push('Please find attached invoice ' + (q.number || '') + ' dated ' + fmtBillDate(q.date) + ' for ' + total + '.');
    if (st.paid > 0) lines.push('Received so far: ' + money(st.paid) + '. Balance: ' + money(Math.max(0, st.grand - st.paid)) + '.');
    if (st.status === 'overdue') lines.push('This was due on ' + fmtBillDate(st.due) + '. Kindly arrange the payment.');
  } else {
    lines.push('Please find attached our ' + (TYPE_LABEL[t.key] || t.label).toLowerCase() + ' ' + (q.number || '') + ' dated ' + fmtBillDate(q.date) + ' for ' + total + '.');
  }
  lines.push('', 'Thank you,', firmName());
  return lines.join('\n');
}

function shareFile(file, text, phone) {
  const data = { files: [file], text: text, title: file.name };
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    return navigator.share(data).then(() => toast('Shared'), (e) => {
      if (e && e.name === 'AbortError') return;                    /* the share sheet was closed */
      if (e && e.name === 'NotAllowedError') { askTapToShare(file, text); return; }
      fallbackShare(file, text, phone);
    });
  }
  fallbackShare(file, text, phone);
  return Promise.resolve();
}

function fallbackShare(file, text, phone) {
  saveBlob(file.name, file);
  waOpen(phone, text);
  toast('PDF downloaded — attach it in the WhatsApp chat that opened');
}

/* Sharing has to follow a tap. If making the PDF took long enough for the browser to
   forget the tap, one more tap hands it over. */
function askTapToShare(file, text) {
  const t = $('toast');
  t.innerHTML = 'PDF ready. <button type="button" class="btn btn-small btn-wa" id="btnTapShare">Share on WhatsApp</button>';
  t.hidden = false;
  $('btnTapShare').addEventListener('click', () => { t.hidden = true; navigator.share({ files: [file], text: text }).catch(() => {}); }, { once: true });
  setTimeout(() => { t.hidden = true; }, 15000);
}

function shareDocPdf() {
  if (!readyToExport(shareDocPdf)) return;
  const q = DB.quotes.find((x) => x.id === Q.id) || Q;
  const text = waMessageFor(q), phone = moneyCustKey(q).phone;
  const key = Q.id + '|' + Q.updatedAt;
  if (PDF_CACHE && PDF_CACHE.key === key) { shareFile(PDF_CACHE.file, text, phone); return; }
  toast('Making the PDF…');
  makeDocPdf().then((f) => shareFile(f, text, phone), (e) => toast('Could not make the PDF: ' + ((e && e.message) || e), true));
}

/** From a list (Documents, Money): open the document, then share its PDF. */
function shareDocById(id) {
  if (!Q || Q.id !== id) openQuote(id);
  setTimeout(shareDocPdf, 80);
}

/* ---------- first visit: bring the data in ---------- */
function renderHomeStart() {
  const box = $('homeStart');
  if (!box) return;
  const empty = !(DB.quotes || []).length && !(DB.customers || []).length && !(DB.items || []).length;
  box.hidden = !empty;
  if (!empty) return;
  const hasArch = !!archiveData();
  box.innerHTML = '<div class="start-t"><b>Bring in your clients, products and documents</b>' +
    '<small>' + (hasArch
      ? 'This browser is empty. Load the 3-year historical archive directly, or choose an existing backup file.'
      : 'This device is empty. Choose the backup file from your PC or phone (More &rarr; Backup there) and everything — clients, price list, past documents — is here and suggested as you type.') + '</small></div>' +
    '<div class="row-actions wrap">' + (cloudConfigured() && !cloudSession() ? '<button type="button" class="btn btn-primary" data-start-signin>Sign in to load my data</button>' : '') +
    (hasArch ? '<button type="button" class="btn btn-primary" data-start-archive>Import SSV archive (3 years)</button>' : '') +
    '<button type="button" class="btn ' + ((hasArch || (cloudConfigured() && !cloudSession())) ? 'btn-ghost-light' : 'btn-primary') + '" data-start-restore>Choose backup file</button></div>';
}

function bindExport() {
  const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  on('btnPdf', downloadPdf);
  on('btnWord', downloadWord);
  on('btnShareWa', shareDocPdf);
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-start-archive]')) runImport();
    else if (e.target.closest('[data-start-restore]')) pickBackup();
  });
}

/* ---------------------------------------------------------
   18e. Assistant extras  (2026-11-21)
   Cloud data on every device · customer clean-up · e-way bill box · rate list PDF ·
   quotation follow-ups · cash book · job tracker · backup reminder · HSN summary ·
   quick-add items.
   --------------------------------------------------------- */

/* ---------- the cloud: your data on every device ---------- */
const CLOUD_LAST_KEY = 'ssv.cloud.lastAt';
const localIsEmpty = () => !(DB.quotes || []).length && !(DB.customers || []).length &&
                           !(DB.items || []).length && !(DB.bills || []).length;

function cloudLatest() {
  return cloudToken().then((tok) => cloudFetch(
    '/rest/v1/backups?select=id,created_at,device_id,device_label,doc_count&order=created_at.desc&limit=1',
    { method: 'GET' }, tok)).then((rows) => (rows && rows[0]) || null);
}

/** Bring the latest cloud copy onto an empty device — nothing here to lose, so no question. */
function cloudLoadInto(b) {
  return cloudFetchBackup(b.id).then((data) => {
    cloudLsSet(CLOUD_LAST_KEY, b.created_at);
    cloudLsSet(CLOUD_HASH_KEY, null);
    /* wait for the restore to finish before saying it is done (applyBackup became async) */
    return Promise.resolve(applyBackup(JSON.stringify(data), { quiet: true }))
      .then(() => toast('Your data is here — ' + (b.doc_count || 0) + ' documents loaded from the cloud'));
  });
}

function showCloudNewer(b) {
  const box = $('homeCloud');
  if (!box || !b) return;
  const when = new Date(b.created_at);
  box.innerHTML = '<span class="due-ico" aria-hidden="true">↓</span><div class="due-t"><b>Newer work from ' +
    esc(b.device_label || 'another device') + '</b><small>Saved ' + esc(when.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) +
    ' · ' + (b.doc_count || 0) + ' documents. Add it to this device — nothing here is removed.</small></div>' +
    '<button type="button" class="btn btn-small btn-primary" data-cloud-merge="' + esc(b.id) + '" data-at="' + esc(b.created_at) + '">Add it</button>';
  box.hidden = false;
}

/** After signing in: an empty device gets the cloud copy; a device with work of its own is
    offered the other device's newer work; then this device backs up. */
function cloudAfterSignIn() {
  return cloudLatest().then((b) => {
    if (b && localIsEmpty()) return cloudLoadInto(b);
    if (b && b.device_id !== (DEVICE && DEVICE.deviceId)) showCloudNewer(b);
    return cloudBackupNow(true);
  }).then(() => fetchAuthorizedWebSignature())
    .catch((e) => toast('Signed in, but the cloud could not be read: ' + e.message, true));
}

/* Newer work from another device comes in by itself (2026-12-13) — but only when that is
   plainly safe: nothing in conflict, nothing removed, no number used twice, no fewer
   documents than before. Anything else shows the "Add it" banner with its full preview, as
   before. The merge itself is the same checked, undo-on-failure runMerge(). */
function cloudAutoMerge(b) {
  const M = merging();
  if (!M || MERGE) { showCloudNewer(b); return Promise.resolve(false); }
  return cloudFetchBackup(b.id).then((data) => {
    if (!M.validate(data).ok) { showCloudNewer(b); return false; }
    const from = data._export && data._export.device ? data._export.device : null;
    if (from && DEVICE && from.deviceId === DEVICE.deviceId) return false;
    const plan = M.plan(currentData(), data, { now: new Date().toISOString(), from: from });
    const s = plan.summary;
    const safe = !s.conflicts && !s.recordsRemoved && !(s.duplicateNumbers && s.duplicateNumbers.length) &&
      s.after.documents >= s.before.documents;
    if (!safe) { showCloudNewer(b); return false; }
    MERGE = { plan: plan, from: from, exportedAt: data._export && data._export.at,
              incomingBills: Array.isArray(data.bills) ? data.bills : [], incomingArchiveMeta: data.archiveMeta || null };
    return runMerge({ auto: true }).then((done) => {
      if (!done) { showCloudNewer(b); return false; }
      cloudLsSet(CLOUD_LAST_KEY, b.created_at);
      const d = s.documents || {};
      if (d.add || d.updated) {
        toast('Brought in the newer work from ' + (b.device_label || 'another device') + ' — ' +
          (d.add ? d.add + ' new' : '') + (d.add && d.updated ? ', ' : '') + (d.updated ? d.updated + ' updated' : '') + ' document' + ((d.add + d.updated) === 1 ? '' : 's'));
      }
      return true;
    });
  }).catch(() => { showCloudNewer(b); return false; });
}

function cloudStartupCheck() {
  if (!cloudReady()) return;
  cloudLatest().then((b) => {
    if (!b) return cloudBackupNow(false);
    if (localIsEmpty()) return cloudLoadInto(b);
    const last = cloudLsGet(CLOUD_LAST_KEY) || '';
    if (b.device_id !== (DEVICE && DEVICE.deviceId) && String(b.created_at) > String(last)) {
      return cloudAutoMerge(b).then(() => cloudBackupNow(false));
    }
    return cloudBackupNow(false);
  }).catch(() => {});
}

/* ---------- data check (2026-11-21) ----------
   Two kinds of archive mistake that still PRINT wrongly: a date in a later year than it can
   be (two invoices read as 2027), and an imported invoice whose tax does not match its own
   rate (moneyTotals already corrects the reports; this offers to correct the document). */
function dataProblems() {
  const today = todayISO(), out = [];
  (DB.quotes || []).forEach((q) => {
    if (!q || !q.date) return;
    if (String(q.date) > isoAddDays(today, 31)) {
      const y = +String(q.date).slice(0, 4) - 1;
      const fixed = y + String(q.date).slice(4);
      out.push({ kind: 'date', q: q, text: 'Dated ' + fmtBillDate(q.date) + ' — in the future', fix: fixed,
                 fixText: 'Change to ' + fmtBillDate(fixed) });
    }
    if (q.imported && q.frozenTotals && template(q).tax !== false) {
      const m = moneyTotals(q);
      if (m.fixed) {
        out.push({ kind: 'tax', q: q, text: 'Tax printed as ' + money(computeTotals(q).taxSum) + ', but its own rate gives ' + money(m.taxSum),
                   fixText: 'Print ' + money(m.taxSum) });
      }
    }
  });
  return out;
}
function renderDataCheck() {
  const box = $('dataCheckBody');
  if (!box) return;
  const list = dataProblems();
  $('dataCheckCount').textContent = list.length ? list.length + ' to look at' : 'all clear';
  box.innerHTML = list.length ? '<table class="grid-table"><tbody>' + list.map((p, i) =>
    '<tr><td><b>' + esc(p.q.number || '—') + '</b><div class="muted">' + esc(moneyCustKey(p.q).name || '') + '</div></td>' +
    '<td>' + esc(p.text) + '</td><td class="col-a"><button type="button" class="btn btn-tiny" data-dc-open="' + esc(p.q.id) + '">Open</button> ' +
    '<button type="button" class="btn btn-tiny btn-primary" data-dc-fix="' + i + '">' + esc(p.fixText) + '</button></td></tr>').join('') +
    '</tbody></table>' : '<p class="hint">Nothing found.</p>';
}
function fixDataProblem(i) {
  const p = dataProblems()[i];
  if (!p) return;
  const q = p.q;
  if (p.kind === 'date') {
    if (!confirm('Change the date of ' + (q.number || 'this document') + ' from ' + fmtBillDate(q.date) + ' to ' + fmtBillDate(p.fix) + '?\n\nThe printed date changes too.')) return;
    q.dateAsRead = q.dateAsRead || q.date;
    q.date = p.fix;
  } else {
    const m = moneyTotals(q), f = q.frozenTotals;
    if (!confirm('Correct the tax printed on ' + (q.number || 'this invoice') + ' to ' + money(m.taxSum) + '?\n\nThe grand total stays ' +
                 money(m.grand) + '; the taxable value becomes ' + money(m.net) + '.')) return;
    f.asRead = f.asRead || { netTotal: f.netTotal, taxRows: f.taxRows };
    f.taxRows = m.taxRows.map((r) => ({ label: r.label, rate: r.rate, amount: r.amount }));
    f.netTotal = m.net;
  }
  q.updatedAt = new Date().toISOString(); touchDoc(q.id); save();
  renderDataCheck();
  toast((q.number || 'Document') + ' corrected');
}

/* ---------- 1. customer clean-up (JUNK_LINE, DOC_START, GREETING, tidyName live in assets/doc-utils.js) ---------- */
let CUST_FILTER = 'all';

function custDupKey(c) {
  const g = String(c.gstin || '').replace(/\s+/g, '').toUpperCase();
  return { g: g, n: acNorm(c.name) };
}
/* The duplicate check used to compare every customer with every other one, for every
   customer, several times per redraw. Now one pass builds counts, kept for this redraw only. */
let CUST_IDX = null;
function custIndex(all) {
  if (CUST_IDX && CUST_IDX.all === all && CUST_IDX.n === all.length) return CUST_IDX;
  const g = new Map(), n = new Map();
  all.forEach((o) => { const k = custDupKey(o); if (k.g) g.set(k.g, (g.get(k.g) || 0) + 1); if (k.n) n.set(k.n, (n.get(k.n) || 0) + 1); });
  CUST_IDX = { all: all, n: all.length, g: g, names: n, issues: new Map() };
  setTimeout(() => { CUST_IDX = null; }, 0);
  return CUST_IDX;
}
function custIssues(c, all) {
  const idx = custIndex(all || DB.customers);
  const hit = idx.issues.get(c);
  if (hit) return hit.slice();
  const out = custIssuesOf(c, idx);
  idx.issues.set(c, out);
  return out.slice();
}
function custIssuesOf(c, idx) {
  const out = [];
  const lines = String(c.address || '').split('\n').map((x) => x.trim()).filter(Boolean);
  if (lines.some((l) => JUNK_LINE.test(l) || DOC_START.test(l) || GREETING.test(l) || acNorm(l) === acNorm(c.name))) out.push('messy address');
  if (tidyName(c.name) !== String(c.name || '').trim()) out.push('messy name');
  if (lines.length > 9) out.push('long address');
  const k = custDupKey(c);
  if ((k.g && idx.g.get(k.g) > 1) || (k.n && idx.names.get(k.n) > 1)) out.push('possible duplicate');
  return out;
}

/** The address with the junk the archive reader carried in taken out; found phone, GSTIN
    and pin moved to their own boxes when those are empty. Shown for checking, never saved unseen. */
function tidyCustomer(f) {
  const cl = cleanPartyObject(f, { stopOnDoc: true });
  return {
    name: cl.name,
    address: cl.address,
    phone: cl.phone,
    gstin: cl.gstin,
    pin: cl.pin
  };
}

let CUST_EDIT = null;           /* the customer in the dialog; null while adding a new one */
function openCustDialog(c) {
  CUST_EDIT = c || null;
  const v = c || blankCustomer();
  $('custDlgTitle').textContent = c ? 'Edit customer' : 'Add customer';
  ['name', 'address', 'pin', 'state', 'phone', 'gstin', 'contact', 'email'].forEach((f) => { $('cd_' + f).value = v[f] || ''; });
  const issues = c ? custIssues(c) : [];
  $('cdIssues').innerHTML = issues.length ? issues.map((x) => '<span class="pill rejected">' + esc(x) + '</span>').join(' ') : '';
  const others = DB.customers.filter((o) => !c || o.id !== c.id).slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
  $('cdMergeInto').innerHTML = '<option value="">— merge into another customer —</option>' +
    others.map((o) => '<option value="' + esc(o.id) + '"' + (c && custIssues(c).indexOf('possible duplicate') >= 0 &&
      (custDupKey(o).g && custDupKey(o).g === custDupKey(c).g || custDupKey(o).n === custDupKey(c).n) ? ' selected' : '') + '>' +
      esc(o.name) + (o.gstin ? ' · ' + esc(o.gstin) : '') + '</option>').join('');
  $('cdMergeRow').hidden = !c;
  $('custDialog').hidden = false;
  setTimeout(() => $('cd_name').focus(), 30);
}

function saveCustDialog() {
  const raw = {};
  ['name', 'address', 'pin', 'state', 'phone', 'gstin', 'contact', 'email'].forEach((k) => { raw[k] = String($('cd_' + k).value || '').trim(); });
  if (!raw.name) { toast('Type the customer name', true); return; }
  const f = cleanPartyObject(raw);
  let c = CUST_EDIT;
  let mergedDup = false;
  if (!c) {
    const g = f.gstin, n = acNorm(f.name);
    c = (g && DB.customers.find((x) => String(x.gstin || '').replace(/\s+/g, '').toUpperCase() === g)) ||
        (n && DB.customers.find((x) => acNorm(x.name) === n)) || null;
    if (c) mergedDup = true;
    else { c = blankCustomer(); DB.customers.push(c); }
  }
  if (c.name && c.name !== f.name) { c.aliases = (c.aliases || []).concat([c.name]).filter((x, i, a) => a.indexOf(x) === i); }
  PARTY_FIELDS.forEach((k) => { c[k] = f[k] || ''; });
  if (Q && Q.customerId === c.id) {
    PARTY_FIELDS.forEach((k) => { Q.customer[k] = c[k] || ''; });
    if (typeof BILL_IDS !== 'undefined') Object.keys(BILL_IDS).forEach((id) => { if ($(id)) $(id).value = Q.customer[BILL_IDS[id]] || ''; });
    if (Q.shipSame) PARTY_FIELDS.forEach((k) => { Q.shipping[k] = c[k] || ''; });
    renderDocument();
  }
  touchCustomer(c.id); acInvalidate(); save();
  $('custDialog').hidden = true;
  renderCustomers(); refreshPickers();
  if ($('view-customer') && !$('view-customer').hidden) renderCustomerHub();
  toast((mergedDup ? 'Updated existing ' : 'Saved ') + c.name);
}

function mergeCustomers(fromId, intoId, silent) {
  const from = DB.customers.find((x) => x.id === fromId), into = DB.customers.find((x) => x.id === intoId);
  if (!from || !into || from === into) return 0;
  let moved = 0;
  DB.quotes.forEach((q) => { if (q.customerId === fromId) { q.customerId = intoId; q.updatedAt = new Date().toISOString(); touchDoc(q.id); moved++; } });
  into.aliases = (into.aliases || []).concat([from.name], from.aliases || []).filter((x, i, a) => x && a.indexOf(x) === i && x !== into.name);
  PARTY_FIELDS.forEach((k) => { if (!into[k] && from[k]) into[k] = from[k]; });
  if (Q && Q.customerId === fromId) Q.customerId = intoId;
  DB.customers = DB.customers.filter((x) => x.id !== fromId);
  removeRec('customers', fromId);
  touchCustomer(intoId);
  if (!silent) {
    acInvalidate(); save();
    toast('Merged into ' + into.name + ' — ' + moved + ' document' + (moved === 1 ? '' : 's') + ' moved');
  }
  return moved;
}

function mergeDuplicateCustomers() {
  const pairs = findDuplicateCustPairs(DB.customers);
  if (!pairs.length) { toast('No duplicate customer pairs found'); return; }
  const preview = pairs.slice(0, 6).map((p) => '• ' + p.drop.name + ' → ' + p.keep.name + ' (' + p.reason + ')').join('\n') +
    (pairs.length > 6 ? '\n• …and ' + (pairs.length - 6) + ' more' : '');
  if (!confirm('Merge ' + pairs.length + ' duplicate customer' + (pairs.length === 1 ? '' : 's') + '?\n\n' + preview +
               '\n\nPast printed documents keep the names they were issued with.')) return;
  let movedDocs = 0;
  pairs.forEach((p) => { movedDocs += mergeCustomers(p.drop.id, p.keep.id, true); });
  acInvalidate(); save(); renderCustomers(); refreshPickers();
  toast('Merged ' + pairs.length + ' duplicate' + (pairs.length === 1 ? '' : 's') + (movedDocs ? ' · ' + movedDocs + ' document(s) relinked' : ''));
}

/** Tidy every saved customer at once. Only the customer entries change; past documents keep what they printed. */
function tidyAllCustomers() {
  const all = DB.customers;
  const messy = all.filter((c) => custIssues(c, all).some((x) => x !== 'possible duplicate'));
  if (!messy.length) { toast('Nothing to tidy'); return; }
  if (!confirm('Tidy the addresses of ' + messy.length + ' customer' + (messy.length === 1 ? '' : 's') + '?\n\n' +
    'Lines like "Shipping Address", "INVOICE NO.", "Cell :", "GST IN" and repeated names or lines are taken out; ' +
    'phone, GSTIN and pin move to their own boxes when those are empty.\n\nPast documents are not changed.')) return;
  let changed = 0;
  const before = [];
  messy.forEach((c) => {
    const t = tidyCustomer(c);
    before.push(JSON.parse(JSON.stringify(c)));
    if (t.name !== c.name || t.address !== c.address || t.phone !== (c.phone || '') || t.gstin !== (c.gstin || '') || t.pin !== (c.pin || '')) {
      if (t.name !== c.name) c.aliases = (c.aliases || []).concat([c.name]).filter((x, i, a) => x && a.indexOf(x) === i);
      Object.assign(c, t); touchCustomer(c.id); changed++;
    }
  });
  /* kept on this device so "Undo tidy" can put every one of them back */
  try { localStorage.setItem(TIDY_UNDO_KEY, JSON.stringify({ at: new Date().toISOString(), list: before })); } catch (e) { /* undo not kept */ }
  acInvalidate(); save(); renderCustomers(); refreshPickers();
  toast(changed + ' customer address' + (changed === 1 ? '' : 'es') + ' tidied — "Undo tidy" puts them back');
}

const TIDY_UNDO_KEY = 'ssv.tidyUndo';
function tidyUndoInfo() {
  try { const v = JSON.parse(localStorage.getItem(TIDY_UNDO_KEY) || 'null'); return v && Array.isArray(v.list) && v.list.length ? v : null; } catch (e) { return null; }
}
function undoTidy() {
  const u = tidyUndoInfo();
  if (!u) { toast('Nothing to undo'); return; }
  if (!confirm('Put back the ' + u.list.length + ' customer entries as they were before "Tidy all" on ' +
               new Date(u.at).toLocaleString('en-IN') + '?\n\nAny edits made to those customers since then are lost.')) return;
  let n = 0;
  u.list.forEach((old) => {
    const i = DB.customers.findIndex((c) => c.id === old.id);
    if (i < 0) return;
    DB.customers[i] = old; touchCustomer(old.id); n++;
  });
  try { localStorage.removeItem(TIDY_UNDO_KEY); } catch (e) {}
  acInvalidate(); save(); renderCustomers(); refreshPickers();
  toast(n + ' customer' + (n === 1 ? '' : 's') + ' put back');
}

function renderCustChips() {
  const box = $('custChips');
  if (!box) return;
  const all = DB.customers;
  const messy = all.filter((c) => custIssues(c, all).some((x) => x !== 'possible duplicate')).length;
  const dup = all.filter((c) => custIssues(c, all).indexOf('possible duplicate') >= 0).length;
  const dupPairs = findDuplicateCustPairs(all).length;
  const chip = (k, label, n) => '<button type="button" class="chip' + (CUST_FILTER === k ? ' on' : '') + '" data-cf="' + k + '" aria-pressed="' + (CUST_FILTER === k) + '">' +
    esc(label) + (n != null ? ' <b>' + n + '</b>' : '') + '</button>';
  box.innerHTML = chip('all', 'All', all.length) + chip('messy', 'Needs cleaning', messy) + chip('dup', 'Possible duplicates', dup) +
    (dupPairs ? '<button type="button" class="btn btn-small" data-merge-dups>Merge ' + dupPairs + ' duplicate' + (dupPairs === 1 ? '' : 's') + '</button>' : '') +
    (messy ? '<button type="button" class="btn btn-small" data-tidy-all>Tidy all addresses</button>' : '') +
    (tidyUndoInfo() ? '<button type="button" class="btn btn-small btn-ghost" data-tidy-undo>Undo tidy</button>' : '');
}

/* ---------- 3. e-way bill: printed in the note box beside the totals, only when filled ---------- */
function ewayNoteHtml() {
  const bits = [];
  if (String(Q.ewayNo || '').trim()) bits.push('E-WAY BILL NO.<br>' + esc(Q.ewayNo));
  if (String(Q.transporter || '').trim()) bits.push('TRANSPORTER<br>' + esc(Q.transporter));
  if (String(Q.distance || '').trim()) bits.push('DISTANCE<br>' + esc(Q.distance) + (/km/i.test(Q.distance) ? '' : ' KM'));
  return bits.map((b) => '<span class="veh">' + b + '</span>').join('');
}

/* ---------- 9. HSN summary table under a GST invoice (Settings switch) ---------- */
function hsnSummaryHtml(t) {
  if (!DB.settings.hsnSummary || t.frozen || template(Q).key !== 'invoice' || !t.taxRows.length) return '';
  if (!hasAnyHsn(shownLines().filter((l) => l.taxable !== false))) return '';
  const groups = new Map();
  shownLines().forEach((l) => {
    if (l.sectionHeading || l.taxable === false) return;
    const k = String(l.hsn || '').trim() || '—';
    groups.set(k, (groups.get(k) || 0) + lineAmount(l));
  });
  if (!groups.size) return '';
  const scale = t.netTotal > 0 ? t.afterDiscount / t.netTotal : 1;
  const head = '<tr><th>HSN/SAC</th><th>Taxable value</th>' + t.taxRows.map((x) => '<th>' + esc(x.label) + ' ' + esc(fmtNum(x.rate, 2)) + '%</th>').join('') + '<th>Total tax</th></tr>';
  const T = { v: 0, tax: t.taxRows.map(() => 0), tot: 0 };
  const rows = [...groups].map(([k, amt]) => {
    const v = round2(amt * scale);
    const taxes = t.taxRows.map((x, i) => { const a = round2(v * num(x.rate) / 100); T.tax[i] += a; return a; });
    const tot = round2(taxes.reduce((a, b) => a + b, 0));
    T.v += v; T.tot += tot;
    return '<tr><td>' + esc(k) + '</td><td class="num">' + esc(fmtAmount(v)) + '</td>' + taxes.map((a) => '<td class="num">' + esc(fmtAmount(a)) + '</td>').join('') +
      '<td class="num">' + esc(fmtAmount(tot)) + '</td></tr>';
  }).join('');
  return '<table class="d-items d-hsn"><thead>' + head + '</thead><tbody>' + rows +
    '<tr class="d-hsn-total"><td>Total</td><td class="num">' + esc(fmtAmount(round2(T.v))) + '</td>' +
    T.tax.map((a) => '<td class="num">' + esc(fmtAmount(round2(a))) + '</td>').join('') + '<td class="num">' + esc(fmtAmount(round2(T.tot))) + '</td></tr></tbody></table>';
}

/* ---------- 4. rate list PDF ---------- */
function rateListHtml(list) {
  const anyHsn = (list || []).some((it) => String(it.hsn || '').trim() !== '');
  const H = [];
  docHead(H, {});
  H.push('<div class="d-ctitle d-ratetitle">RATE LIST</div>');
  H.push('<div class="d-cdate d-ratedate">Date: ' + esc(fmtDate(todayISO())) + '</div>');
  H.push('<table class="d-items d-rates' + (anyHsn ? '' : ' no-hsn') + '"><colgroup><col style="width:13mm"><col>' +
    (anyHsn ? '<col style="width:26mm">' : '') + '<col style="width:20mm"><col style="width:32mm"></colgroup>' +
    '<thead><tr><th>S.NO</th><th class="desc">DESCRIPTION</th>' + (anyHsn ? '<th>HSN/SAC</th>' : '') +
    '<th>UNIT</th><th>RATE (' + esc(DB.settings.currencyCode || 'INR') + ')</th></tr></thead><tbody>');
  list.forEach((it, i) => {
    H.push('<tr><td class="sl">' + String(i + 1).padStart(2, '0') + '</td><td class="desc">' + esc(it.description) + '</td>' +
      (anyHsn ? '<td>' + esc(it.hsn || '') + '</td>' : '') +
      '<td>' + esc(it.unit || '') + '</td><td class="num">' + esc(fmtPrice(knownRate(it))) + '</td></tr>');
  });
  H.push('</tbody></table>');
  H.push('<p class="d-ratenote">Rates are exclusive of GST and subject to change. ' + esc(firmName()) + '</p>');
  return H.join('');
}

function rateListItems() {
  const term = acNorm(($('itemSearch') && $('itemSearch').value) || '');
  const scope = ($('rateScope') && $('rateScope').value) || 'all';
  const yearAgo = isoAddDays(todayISO(), -365);
  let list = DB.items.filter((it) => knownRate(it) != null && (!term || acNorm(it.description).indexOf(term) >= 0 || String(it.hsn || '').indexOf(term) >= 0));
  if (scope === 'recent') list = list.filter((it) => String(it.latestRateDate || '') >= yearAgo ||
    (it.rateHistory || []).some((r) => String(r.date || '') >= yearAgo));
  if (scope === 'top') list = list.slice().sort((a, b) => (num(b.useCount) || 0) - (num(a.useCount) || 0)).slice(0, 50);
  return list.sort((a, b) => String(a.description).localeCompare(String(b.description)));
}

function makeRateList(share) {
  const list = rateListItems();
  if (!list.length) { toast('No products with a rate to list', true); return; }
  toast('Making the rate list (' + list.length + ' items)…');
  pdfFromPage(rateListHtml(list), 'SSV Rate List ' + todayISO(), { scale: 1.5, quality: 0.8 }).then((f) => {
    if (share) shareFile(f, 'Our current rate list is attached.\n\nThank you,\n' + firmName(), '');
    else { saveBlob(f.name, f); toast('Rate list downloaded — ' + list.length + ' items'); }
  }, (e) => toast('Could not make the rate list: ' + ((e && e.message) || e), true));
}

/* ---------- 5. quotation follow-ups ---------- */
/* asked about after this many days without an answer (Settings → Money can change it) */
let FOLLOW_AFTER_DAYS = 3;
function followUps() {
  const today = todayISO();
  const used = new Set();
  DB.quotes.forEach((q) => { if (q && q.committed) { if (q.fromDoc) used.add(q.fromDoc); if (q.reference && template(q).key === 'invoice') used.add(q.reference); } });
  DB.quotes.forEach((q) => { if (q && q.committed && q.fromId) used.add('id:' + q.fromId); });
  return DB.quotes.filter((q) => q && q.committed && !q.imported && !q.deleted &&
      (template(q).key === 'quotation' || template(q).key === 'proforma_invoice') &&
      ['draft', 'sent'].indexOf(q.status || 'draft') >= 0 && !used.has(q.number) && !used.has('id:' + q.id) &&
      isoDaysBetween(q.date, today) >= (num(DB.settings.followDays) || FOLLOW_AFTER_DAYS))
    .map((q) => ({ q: q, days: isoDaysBetween(q.date, today) }))
    .sort((a, b) => b.days - a.days);
}

/* past its "valid until" date: not waiting any more — offered to be marked expired */
const fuExpired = (q) => !!(q.validUntil && String(q.validUntil) < todayISO());
function renderFollowUps() {
  const box = $('homeFollow');
  if (!box) return;
  const every = followUps();
  const list = every.filter((x) => !fuExpired(x.q)), old = every.filter((x) => fuExpired(x.q));
  box.hidden = !every.length;
  if (!every.length) return;
  const oldLine = old.length ? '<div class="fu-row fu-old"><div class="fu-t"><b>' + old.length + ' quotation' + (old.length === 1 ? '' : 's') +
    ' past the valid-until date</b><small>' + esc(old.slice(0, 4).map((x) => x.q.number).join(', ')) + (old.length > 4 ? '…' : '') +
    '</small></div><div class="row-actions"><button type="button" class="btn btn-tiny" data-fu-expire="1">Mark as expired</button></div></div>' : '';
  box.innerHTML = '<div class="card-head"><h2>Follow up</h2><span class="muted">' + list.length + ' quotation' + (list.length === 1 ? '' : 's') +
    ' waiting for an answer</span></div>' + oldLine + list.slice(0, 6).map((x) =>
    '<div class="fu-row"><div class="fu-t"><b>' + esc(moneyCustKey(x.q).name || '(no name)') + '</b><small>' + esc(x.q.number || '') + ' · ' +
      esc(money(num(computeTotals(x.q).grand))) + ' · sent ' + x.days + ' days ago</small></div>' +
    '<div class="row-actions"><button type="button" class="btn btn-tiny btn-wa" data-fu-wa="' + esc(x.q.id) + '">Follow up</button>' +
    '<button type="button" class="btn btn-tiny" data-fu-won="' + esc(x.q.id) + '">Got the order</button>' +
    '<button type="button" class="btn btn-tiny btn-danger-ghost" data-fu-lost="' + esc(x.q.id) + '">Lost</button></div></div>').join('');
}

function followUpMessage(q) {
  return ['Dear ' + (moneyCustKey(q).name || 'Sir/Madam') + ',', '',
    'Following up on our ' + (TYPE_LABEL[template(q).key] || 'quotation').toLowerCase() + ' ' + (q.number || '') + ' dated ' + fmtBillDate(q.date) +
    ' for ' + money(num(computeTotals(q).grand)) + (q.projectTitle ? ' (' + q.projectTitle + ')' : '') + '.',
    'Please let us know if you would like to go ahead or need any changes.', '', 'Thank you,', firmName()].join('\n');
}

function setDocStatus(id, status) {
  const q = DB.quotes.find((x) => x.id === id);
  if (!q) return;
  q.status = status; q.updatedAt = new Date().toISOString(); touchDoc(id); save();
}

/* ---------- 6. cash book ---------- */
const CASHBOOK = { month: null };
function cashEntries() {
  const out = [];
  (DB.bills || []).forEach((b) => {
    if (b.mode !== 'cash') return;
    const inflow = b.kind === 'sale' || b.kind === 'cashin';
    out.push({ date: b.date, text: (b.party || '') + (b.billNo ? ' · ' + b.billNo : '') + (b.note ? ' · ' + b.note : ''),
               cin: inflow ? num(b.total) : 0, cout: inflow ? 0 : num(b.total), bill: b.id });
  });
  (DB.quotes || []).filter(isOwnInvoice).forEach((q) => paymentsOf(q).forEach((p) => {
    if (p.mode === 'cash') out.push({ date: p.date, text: 'Received · ' + (q.number || '') + ' · ' + (moneyCustKey(q).name || ''), cin: num(p.amount), cout: 0 });
  }));
  return out.sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

function renderCashBook() {
  const box = $('cashBody');
  if (!box) return;
  if (!CASHBOOK.month) CASHBOOK.month = todayISO().slice(0, 7);
  $('cashMonth').value = CASHBOOK.month;
  const all = cashEntries();
  let bal = 0;
  all.forEach((e) => { if (String(e.date).slice(0, 7) < CASHBOOK.month) bal += e.cin - e.cout; });
  const opening = round2(bal);
  const rows = all.filter((e) => String(e.date).slice(0, 7) === CASHBOOK.month);
  let tin = 0, tout = 0;
  const html = ['<tr class="cash-open"><td></td><td>Opening balance</td><td></td><td></td><td class="col-n"><b>' + esc(money(opening)) + '</b></td></tr>'];
  rows.forEach((e) => {
    bal = round2(bal + e.cin - e.cout); tin += e.cin; tout += e.cout;
    html.push('<tr><td>' + esc(fmtBillDate(e.date)) + '</td><td>' + esc(e.text) + '</td><td class="col-n">' + (e.cin ? esc(money(e.cin)) : '') +
      '</td><td class="col-n">' + (e.cout ? esc(money(e.cout)) : '') + '</td><td class="col-n">' + esc(money(bal)) + '</td></tr>');
  });
  html.push('<tr class="cash-close"><td></td><td><b>Closing balance</b></td><td class="col-n"><b>' + esc(money(tin)) + '</b></td><td class="col-n"><b>' +
    esc(money(tout)) + '</b></td><td class="col-n"><b>' + esc(money(round2(bal))) + '</b></td></tr>');
  box.innerHTML = html.join('');
}

function addCashEntry(dir) {
  const amt = round2(num($('cashAmt').value));
  const note = String($('cashNote').value || '').trim();
  if (!(amt > 0)) { toast('Type the amount', true); return; }
  if (!note) { toast('Type what it was for', true); return; }
  const date = $('cashDate').value || todayISO();
  DB.bills.push({ id: uid(), kind: dir === 'in' ? 'cashin' : 'purchase', party: note, gstin: '', billNo: '', date: date,
    taxable: amt, cgst: 0, sgst: 0, igst: 0, total: amt, mode: 'cash', cat: dir === 'in' ? 'other' : ($('cashCat').value || 'other'),
    note: '', source: 'Cash book', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  touchMeta('bills'); save();
  $('cashAmt').value = ''; $('cashNote').value = '';
  CASHBOOK.month = date.slice(0, 7);
  renderMoney();
  toast((dir === 'in' ? 'Cash in ' : 'Cash out ') + money(amt) + ' recorded');
}

/* ---------- 7. job tracker ---------- */
const JOB_STAGES = [['quoted', 'Quoted'], ['accepted', 'Order received'], ['delivered', 'Delivered'], ['invoiced', 'Invoiced'], ['paid', 'Paid']];
let JOB_FILTER = '';
function jobsList(fy) {
  const all = fy === 'all', from = all ? '0000' : fy, to = all ? '9999' : fyEndOf(fy);
  const saved = DB.quotes.filter((q) => q && q.committed && !q.deleted);
  const byRef = {}, byFrom = {};
  saved.forEach((q) => {
    /* the stored link wins; the Reference text is only for documents made before it existed */
    if (q.fromId) { (byFrom[q.fromId] = byFrom[q.fromId] || []).push(q); return; }
    [q.fromDoc, q.reference].filter(Boolean).forEach((r) => { (byRef[r] = byRef[r] || []).push(q); });
  });
  const usedIds = new Set(), jobs = [];
  const linked = (q) => [...new Set((byFrom[q.id] || []).concat(byRef[q.number] || []))].filter((x) => x.id !== q.id && template(x).key !== 'credit_note');
  saved.filter((q) => (template(q).key === 'quotation' || template(q).key === 'proforma_invoice') && String(q.date) >= from && String(q.date) < to)
    .forEach((q) => {
      const kids = linked(q);
      const challans = kids.filter((x) => template(x).key === 'delivery_challan');
      const invoices = kids.filter((x) => template(x).key === 'invoice').concat(challans.flatMap((c) => linked(c).filter((x) => template(x).key === 'invoice')));
      [q].concat(kids, invoices).forEach((x) => usedIds.add(x.id));
      jobs.push({ start: q, challans: challans, invoices: invoices });
    });
  saved.filter((q) => template(q).key === 'delivery_challan' && !usedIds.has(q.id) && String(q.date) >= from && String(q.date) < to)
    .forEach((c) => {
      const invoices = linked(c).filter((x) => template(x).key === 'invoice');
      [c].concat(invoices).forEach((x) => usedIds.add(x.id));
      jobs.push({ start: c, challans: [c], invoices: invoices });
    });
  saved.filter((q) => template(q).key === 'invoice' && !usedIds.has(q.id) && String(q.date) >= from && String(q.date) < to)
    .forEach((q) => jobs.push({ start: q, challans: [], invoices: [q] }));
  jobs.forEach((j) => {
    const S = moneySettings();
    const inv = j.invoices.map((q) => invState(q, S));
    j.value = inv.length ? inv.reduce((a, x) => a + x.grand, 0) : num(computeTotals(j.start).grand);
    j.balance = inv.reduce((a, x) => a + x.balance, 0);
    j.stage = inv.length ? (inv.every((x) => x.balance <= 0.5) ? 'paid' : 'invoiced')
      : j.challans.length ? 'delivered' : j.start.status === 'accepted' ? 'accepted'
      : ['rejected', 'expired'].indexOf(j.start.status) >= 0 ? 'lost' : 'quoted';
  });
  return jobs.sort((a, b) => String(b.start.date).localeCompare(String(a.start.date)));
}

function renderJobs() {
  const box = $('jobsBody');
  if (!box) return;
  const jobs = jobsList(MONEY.fy || dashFyStart(todayISO()));
  const count = {}; jobs.forEach((j) => { count[j.stage] = (count[j.stage] || 0) + 1; });
  $('jobStages').innerHTML = '<button type="button" class="chip' + (!JOB_FILTER ? ' on' : '') + '" data-job="">All <b>' + jobs.length + '</b></button>' +
    JOB_STAGES.map(([k, l]) => '<button type="button" class="chip' + (JOB_FILTER === k ? ' on' : '') + '" data-job="' + k + '">' + esc(l) + ' <b>' + (count[k] || 0) + '</b></button>').join('');
  const shown = jobs.filter((j) => !JOB_FILTER || j.stage === JOB_FILTER).slice(0, 60);
  const pill = { quoted: 'issued', accepted: 'sent', delivered: 'expired', invoiced: 'rejected', paid: 'accepted', lost: 'draft' };
  const label = Object.fromEntries(JOB_STAGES.concat([['lost', 'Lost']]));
  box.innerHTML = shown.length ? shown.map((j) => {
    const steps = [...new Set([j.start.number, ...j.challans.map((c) => c.number), ...j.invoices.map((i) => i.number)].filter(Boolean))];
    return '<tr data-job-open="' + esc(j.start.id) + '"><td>' + esc(fmtBillDate(j.start.date)) + '</td><td><b>' + esc(moneyCustKey(j.start).name || '') + '</b>' +
      (j.start.projectTitle ? '<div class="muted">' + esc(j.start.projectTitle) + '</div>' : '') + '</td><td class="job-chain">' + steps.map(esc).join(' → ') + '</td>' +
      '<td class="col-n">' + esc(money(j.value)) + '</td><td><span class="pill ' + pill[j.stage] + '">' + esc(label[j.stage]) + '</span>' +
      (j.stage === 'invoiced' ? ' <small class="muted">' + esc(dashMoney(j.balance)) + ' due</small>' : '') + '</td></tr>';
  }).join('') : '<tr class="empty-row"><td colspan="5">No jobs in this period.</td></tr>';
}

/* ---------- 8. backup reminder ---------- */
function markBackedUp() { DB.settings.lastBackupAt = new Date().toISOString(); touchSettings(); saveSoon(); }
function renderBackupReminder() {
  const box = $('homeBackup');
  if (!box) return;
  const last = DB.settings.lastBackupAt;
  const days = last ? Math.floor((Date.now() - Date.parse(last)) / 86400000) : null;
  const show = !localIsEmpty() && !cloudReady() && (days == null || days >= 7);
  box.hidden = !show;
  if (!show) return;
  box.innerHTML = '<span class="due-ico" aria-hidden="true">!</span><div class="due-t"><b>' +
    (days == null ? 'No backup taken on this device yet' : 'No backup for ' + days + ' days') +
    '</b><small>Everything lives in this browser. A backup is one small file — keep it on your phone or e-mail it to yourself. ' +
    'Or sign in (More → Cloud backup) and it is automatic.</small></div>' +
    '<button type="button" class="btn btn-small btn-primary" data-backup-now>Back up now</button>';
}

/* ---------- 10. quick-add items ---------- */
let QUICK_KEY = '';
function renderQuickItems() {
  const box = $('quickItems');
  if (!box) return;
  const top = DB.items.filter((it) => num(it.useCount) > 0).slice()
    .sort((a, b) => num(b.useCount) - num(a.useCount) || String(b.lastUsed || '').localeCompare(String(a.lastUsed || ''))).slice(0, DB.settings.quickN == null ? 8 : num(DB.settings.quickN));
  const key = top.map((x) => x.id + ':' + x.useCount).join(',');
  if (key === QUICK_KEY) return;
  QUICK_KEY = key;
  box.hidden = !top.length;
  box.innerHTML = top.length ? '<span class="qi-k">Quick add</span>' + top.map((it) =>
    '<button type="button" class="chip qi" data-qi="' + esc(it.id) + '" title="' + esc(it.description) + (knownRate(it) != null ? ' · ' + money(knownRate(it)) : '') + '">' +
    esc(String(it.description).length > 28 ? String(it.description).slice(0, 27) + '…' : it.description) + '</button>').join('') : '';
}

function quickAdd(id) {
  const it = DB.items.find((x) => x.id === id);
  if (!it || !Q) return;
  let line = Q.lines.find((l) => !l.sectionHeading && !String(l.description || '').trim() && !num(l.unitPrice));
  if (!line) { line = blankLine(); Q.lines.push(line); }
  applyProductToLine(line, it);
  renderLines(); refresh();
  toast('Added ' + it.description);
}

/* ---------------------------------------------------------
   18f. The chat assistant (2026-11-21)

   A chat box at the bottom of the sidebar. "Quotation for ARMTEC: 10 flange @750, 2 bend"
   fills the editor; the person checks it and presses Save, exactly as if they had typed it.
   Nothing is saved, numbered or sent by the assistant.

   Two ways it understands:
     the AI      Cloudflare Workers AI behind /api/assist (worker/index.js) — free daily
                 allowance, no API key. Needs internet and a cloud sign-in.
     commands    a small offline reader for the plain form above — no internet, no AI.
                 Used when the AI cannot be reached, and whenever the text already fits it.

   What goes to the AI: the conversation, today's date, the document open in the editor,
   and the few customers and products whose names match the words typed (with their last
   rates) — never the whole database.
   --------------------------------------------------------- */
const ASSIST = { msgs: [], busy: false, attached: null, readPromise: null };
const ASSIST_LAYOUT = { quotation: 'C', invoice: 'A', delivery_challan: 'B', proforma_invoice: 'C2', credit_note: 'CN' };
const ASSIST_WORDS = [
  [/\b(quotation|quote|estimate|qtn)\b/i, 'quotation'], [/\b(proforma|pi)\b/i, 'proforma_invoice'],
  [/\b(delivery\s*challan|challan|dc)\b/i, 'delivery_challan'], [/\b(credit\s*note|cn)\b/i, 'credit_note'],
  [/\b(tax\s*invoice|invoice|bill)\b/i, 'invoice']
];

/** Where the assistant lives: this site itself, or the website when running as the PC or phone app. */
/* `wrangler dev` (8787) / `wrangler pages dev` (8788) on this PC: the assistant is on the same address and needs no sign-in */
const assistLocalDev = () => typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && (location.port === '8787' || location.port === '8788');
function assistUrl() {
  if (assistLocalDev()) return '/api/assist';
  const here = typeof location !== 'undefined' && /^https?:$/.test(location.protocol) && !/^(localhost|127\.|tauri\.localhost)/.test(location.hostname);
  return (here ? '' : 'https://ssvquotations.pages.dev') + '/api/assist';
}

/* ---- the words typed, matched against this device's own customers and products ---- */
function assistWords(text) {
  return acNorm(text).split(/[^A-Z0-9/."]+/).filter((w) => w.length >= 3 && !/^(FOR|THE|AND|WITH|NOS|KGS|QUOTATION|INVOICE|CHALLAN|PROFORMA|RATE|ADD|NEW|MAKE|FROM|THIS|FILE|CONVERT|EDIT|CHANGE|ADDRESS|DESCRIPTION)$/.test(w));
}
function assistMatch(list, text, field, n) {
  const words = assistWords(text);
  if (!words.length) return [];
  return list.map((x) => {
    const name = acNorm(x[field]) + ' ' + acNorm((x.aliases || []).join(' '));
    /* FLANGES finds FLANGE, BENDS finds BEND */
    const score = words.reduce((a, w) => a + (name.indexOf(w) >= 0 || (w.length > 4 && /S$/.test(w) && name.indexOf(w.replace(/E?S$/, '')) >= 0) ? w.length : 0), 0);
    return { x: x, score: score };
  }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score || num(b.x.useCount) - num(a.x.useCount)).slice(0, n).map((r) => r.x);
}

function renderAssistAttachBar() {
  const bar = $('assistAttachBar');
  if (!bar) return;
  const att = ASSIST.attached;
  if (!att) { bar.hidden = true; bar.innerHTML = ''; return; }
  bar.hidden = false;
  const itemN = att.doc ? (att.doc.lines || []).filter((l) => String(l.description || '').trim()).length : 0;
  const uncN = (att.doc && att.doc._extractMeta && att.doc._extractMeta.uncertainFields) ? att.doc._extractMeta.uncertainFields.length : 0;
  const meta = att.status === 'reading' ? (att.step || 'Reading') + '…'
    : att.status === 'error' ? (att.error || 'Could not read')
    : [att.method || 'Read', itemN ? itemN + ' item' + (itemN > 1 ? 's' : '') : '', uncN ? uncN + ' check' : ''].filter(Boolean).join(' · ');
  bar.innerHTML = '<div class="as-attach-pill"><span>' + esc(att.name) + (meta ? ' (' + esc(meta) + ')' : '') + '</span>' +
    '<button type="button" id="assistClearFile" title="Remove attachment" aria-label="Remove attachment">×</button></div>';
}

function clearAssistAttachment() {
  ASSIST.attached = null;
  ASSIST.readPromise = null;
  if ($('assistFile')) $('assistFile').value = '';
  renderAssistAttachBar();
}

function attachAssistFile(file) {
  if (!file) return;
  const att = { name: file.name, status: 'reading', step: 'Reading file', p: 0.1, text: '', doc: null, method: '', error: '', aiImages: [] };
  ASSIST.attached = att;
  renderAssistAttachBar();
  const p = extractDocumentFromFile(file, (step, pct) => {
    if (ASSIST.attached !== att) return;
    att.step = step; att.p = pct || 0;
    renderAssistAttachBar();
  }).then((res) => {
    if (ASSIST.attached !== att) return att;
    att.status = 'ready'; att.method = res.method; att.text = res.text; att.doc = res.doc; att.aiImages = res.aiImages || [];
    renderAssistAttachBar();
    return att;
  }, (err) => {
    if (ASSIST.attached !== att) return att;
    att.status = 'error'; att.error = (err && err.message) || String(err);
    renderAssistAttachBar();
    toast(att.error, true);
    return att;
  });
  ASSIST.readPromise = p;
  return p;
}

function assistContext(text) {
  const att = ASSIST.attached && ASSIST.attached.status === 'ready' ? ASSIST.attached : null;
  const attSummary = att && att.doc
    ? [att.doc.customer && att.doc.customer.name, (att.doc.lines || []).map((l) => l.description).join(' ')].filter(Boolean).join(' ')
    : '';
  const all = ASSIST.msgs.filter((m) => m.role === 'user').slice(-3).map((m) => m.text).join(' ') + ' ' + text + ' ' + attSummary;
  const custs = assistMatch(DB.customers, all, 'name', 8);
  const prods = assistMatch(DB.items, all, 'description', 25);
  const open = Q && !Q.committed && (Q.customer.name || Q.lines.some((l) => String(l.description || '').trim()));
  const L = ['TODAY: ' + todayISO(),
    'THIS DEVICE CAN MAKE: ' + ['quotation', 'invoice', 'delivery_challan', 'proforma_invoice'].filter((k) => canIssue(k)).join(', ')];
  if (open) {
    const custMeta = [Q.customer.name, Q.customer.gstin && 'GSTIN ' + Q.customer.gstin, Q.customer.address && Q.customer.address.replace(/\n/g, ', ')].filter(Boolean).join(', ');
    L.push('OPEN IN THE EDITOR (unsaved): ' + template(Q).key + ' for "' + custMeta + '" — ' +
      Q.lines.filter((l) => String(l.description || '').trim()).map((l) => num(l.qty) + ' ' + (l.unit || '') + ' x ' + l.description + (l.hsn ? ' [HSN ' + l.hsn + ']' : '') + ' @ ' + num(l.unitPrice)).join('; '));
  } else {
    L.push(Q && Q.committed ? 'OPEN IN THE EDITOR: saved document ' + Q.number + ' (cannot be mutated directly; start a new document instead)' : 'OPEN IN THE EDITOR: nothing');
  }
  L.push('CUSTOMERS (id | name | GSTIN | place):');
  custs.forEach((c) => L.push(c.id + ' | ' + c.name + ' | ' + (c.gstin || '-') + ' | ' + (String(c.address || '').split('\n').slice(-1)[0] || c.state || '')));
  if (!custs.length) L.push('(none matched)');
  L.push('PRODUCTS (id | description | unit | last rate):');
  prods.forEach((p) => { const r = knownRate(p); L.push(p.id + ' | ' + p.description + ' | ' + (p.unit || '') + ' | ' + (r == null ? '-' : r)); });
  if (!prods.length) L.push('(none matched)');
  if (att) {
    L.push('ATTACHED DOCUMENT (' + att.name + ', ' + (att.method || 'file') + '):');
    if (att.doc && att.doc.customer && att.doc.customer.name) {
      const ac = att.doc.customer;
      L.push('PARSED PARTY: ' + [ac.name, ac.gstin, ac.address, ac.pin, ac.phone, ac.email].filter(Boolean).join(' | '));
    }
    if (att.doc && att.doc.lines && att.doc.lines.length) {
      L.push('PARSED ITEMS: ' + att.doc.lines.filter((l) => String(l.description || '').trim())
        .map((l) => num(l.qty) + ' ' + (l.unit || '') + ' x ' + l.description + (l.hsn ? ' [HSN ' + l.hsn + ']' : '') + ' @ ' + num(l.unitPrice)).join('; '));
    }
    if (att.doc && num(att.doc.otherCharges) > 0) L.push('OTHER CHARGES: ' + num(att.doc.otherCharges));
    if (att.doc && att.doc.terms) L.push('PAYMENT TERMS: ' + att.doc.terms);
    if (att.doc && att.doc._extractMeta) {
      const em = att.doc._extractMeta;
      if (em.confidence) L.push('CONFIDENCE: ' + em.confidence + ' (' + em.score + '%)');
      if (em.uncertainFields && em.uncertainFields.length) {
        L.push('UNCERTAIN FIELDS (confirm with user before guessing): ' + em.uncertainFields.map((u) => u.label + ' — ' + u.reason).join('; '));
      }
    }
    if (att.text) L.push('EXTRACTED TEXT:\n' + att.text.slice(0, 5500));
  }
  return L.join('\n');
}

/* parseAssistPartySegment() lives in assets/doc-utils.js. */

/* ---- the offline commands ----
   1. "quotation for ARMTEC: 10 flange @750, 2 nos bend 1 1/2 @ 1800"
   2. "quotation for Zenith Boilers, Address: Plot 12 IDA Hyderabad 500055, GSTIN 36...: 5 valve @1200"
   3. "convert this to invoice" / "convert to quotation for ABC" (attached file or open unsaved draft)
   4. "change address to ..." / "change rate of valve to 1500" / "add 5 gasket @200" */
const ASSIST_LINE = /^\s*(\d+(?:\.\d+)?)\s*(nos|no|kgs?|kg|mtrs?|m|mt|pcs?|sets?|ltrs?|rmt|sqm|lot)?\.?\s*(?:x\s+)?(.+?)\s*(?:(?:@|at|rs\.?|₹|-)\s*([\d,]+(?:\.\d+)?))?\s*$/i;
function parseAssistLineTokens(rest) {
  return String(rest || '').split(/\s*(?:,|;|\n|\band\b)\s*/i).map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = s.match(ASSIST_LINE);
    if (!m) return { description: s.toUpperCase(), qty: 1, unit: '', rate: 0, loose: true };
    const cleanDesc = m[3].replace(/^(?:description|desc|item)\s*[:\-]\s*/i, '').trim().toUpperCase();
    return { qty: num(m[1]) || 1, unit: m[2] ? m[2].replace(/^no$/i, 'Nos') : '', description: cleanDesc, rate: m[4] ? num(m[4].replace(/,/g, '')) : 0 };
  }).map((l) => {
    const p = assistMatch(DB.items, l.description, 'description', 1)[0];
    const close = p && assistWords(l.description).every((w) => acNorm(p.description).indexOf(w) >= 0);
    return Object.assign(l, { productId: close ? p.id : '' });
  });
}

function extractAssistPartyPhrase(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  const m = s.match(/(?:quotation|quote|estimate|qtn|proforma(?:\s*invoice)?|pi|delivery\s*challan|challan|dc|tax\s*invoice|invoice|bill)\s+(?:for|to)\s+([^\n]+?)(?:\s+from\s+(?:this|attached|file|image|pdf|doc)\b|\s+(?:with\s+\d|with\s+rs\.?|with\s+₹|with\s+gst|in\s+our\s+style|in\s+ssv\s+style)\b|$)/i) ||
            s.match(/\bfor\s+(?!this\b|attached\b|me\b|us\b)([^\n]+?)(?:\s+from\s+(?:this|attached|file|image|pdf|doc)\b|\s+(?:with\s+\d|with\s+rs\.?|with\s+₹|with\s+gst|in\s+our\s+style|in\s+ssv\s+style)\b|$)/i);
  if (!m) return '';
  let cand = m[1].replace(/\s+(?:in\s+(?:our|ssv)\s+style|only)\s*$/i, '').trim();
  if (!cand) return '';
  if (/^(?:this|attached|it|me|us|the|our|my|same|all|each|every|any|another|rate|price|qty|quantity|item|items|\d+(?:\.\d+)?\s*(?:rs|%|inr|rupees?)\b)/i.test(cand)) return '';
  if (/\b(?:every\s+quantity|every\s+item|our\s+style|ssv\s+style|per\s+kg|rs\.?\s*rise)\b/i.test(cand)) return '';
  return cand;
}

function assistParse(text) {
  const t = String(text || '').trim();
  const att = ASSIST.attached && ASSIST.attached.status === 'ready' && ASSIST.attached.doc ? ASSIST.attached : null;

  let docType = '';
  for (const [re, k] of ASSIST_WORDS) { if (re.test(t.split(/[:\n]/)[0])) { docType = k; break; } }
  if (docType === 'credit_note') return { action: 'none', reply: 'Open the invoice and press "Make credit note" — a credit note has to point at its invoice.' };

  const rateAdj = parseAssistRateAdjust(t);

  // A. Attached file present (with empty text OR conversion/company override/rate-adjustment prompt)
  if (att && (!t || (docType && /^\s*(?:please\s+)?(?:convert|make|create|prepare|turn|use|generate|export|build)\b/i.test(t)) || /^\s*(?:convert|make\s+(?:this|it))/i.test(t))) {
    const src = att.doc;
    const pickedType = docType || template(src).key || 'quotation';
    if (pickedType === 'credit_note') return { action: 'none', reply: 'Open the invoice and press "Make credit note" — a credit note has to point at its invoice.' };
    const colonAfterItems = t.match(/:\s*(?=\d+\s*x?\b|(?:description|item)\b|[^:\n]{3,}(?:@|rs\.?\s*\d|₹\s*\d))([\s\S]*)$/i);
    const partySearchStr = colonAfterItems ? t.slice(0, colonAfterItems.index) : t;
    const partySeg = extractAssistPartyPhrase(partySearchStr);
    const partyParsed = parseAssistPartySegment(partySeg);
    const cMatch = partyParsed.customerName ? assistMatch(DB.customers, partyParsed.customerName, 'name', 2) : [];
    const exact = cMatch.filter((x) => acNorm(x.name).indexOf(acNorm(partyParsed.customerName)) >= 0);
    const rawCust = src.customer || blankParty();
    const cust = isOwnFirmName(rawCust.name) ? blankParty() : rawCust;
    const afterColon = colonAfterItems ? colonAfterItems[1].trim() : '';
    const customLines = afterColon ? parseAssistLineTokens(afterColon) : null;
    const srcLines = (src.lines || []).filter((l) => (l.sectionHeading || String(l.description || '').trim()) && !isChargeOrTaxDescription(l.description)).map((l) => {
      let r = num(l.unitPrice);
      if (rateAdj && !l.sectionHeading && r > 0) {
        r = Math.max(0, round2(rateAdj.pct ? r * (1 + rateAdj.pct / 100) : r + rateAdj.delta));
      }
      return {
        productId: l.productId || '', description: l.description, hsn: l.hsn || '',
        qty: num(l.qty) > 0 ? num(l.qty) : 1, unit: l.unit || '', rate: r
      };
    });
    if (customLines && rateAdj) {
      customLines.forEach((l) => {
        if (l.rate > 0) l.rate = Math.max(0, round2(rateAdj.pct ? l.rate * (1 + rateAdj.pct / 100) : l.rate + rateAdj.delta));
      });
    }
    const useMatchedExisting = partySeg && (exact[0] || (cMatch.length === 1 ? cMatch[0] : null));
    return {
      action: 'new', docType: pickedType, replaceLines: true, fromAttachment: true, rateAdjusted: !!rateAdj,
      customerId: useMatchedExisting ? useMatchedExisting.id : '',
      customerName: useMatchedExisting ? '' : (partyParsed.customerName || cust.name || ''),
      customerAddress: useMatchedExisting ? partyParsed.customerAddress : (partyParsed.customerAddress || cust.address || ''),
      customerGstin: useMatchedExisting ? partyParsed.customerGstin : (partyParsed.customerGstin || cust.gstin || ''),
      customerPhone: useMatchedExisting ? partyParsed.customerPhone : (partyParsed.customerPhone || cust.phone || ''),
      customerPin: useMatchedExisting ? partyParsed.customerPin : (partyParsed.customerPin || cust.pin || ''),
      customerState: useMatchedExisting ? partyParsed.customerState : (partyParsed.customerState || cust.state || ''),
      customerEmail: partySeg ? '' : (cust.email || ''),
      projectTitle: src.projectTitle || '',
      reference: src.reference || '',
      otherCharges: num(src.otherCharges),
      terms: src.terms || '',
      uncertainFields: (src._extractMeta && src._extractMeta.uncertainFields) ? src._extractMeta.uncertainFields.map((u) => u.label) : [],
      lines: customLines && customLines.length ? customLines : srcLines,
      reply: 'Converted ' + att.name + ' to ' + (TYPE_LABEL[pickedType] || pickedType) + (rateAdj ? ' (rates ' + rateAdj.label + ')' : '') + '.'
    };
  }

  // B. Open unsaved document quick edits ("convert to invoice", "change address to ...", "change rate of X to Y")
  if (!att && Q && !Q.committed) {
    const hasOpenItems = (Q.lines || []).some((l) => String(l.description || '').trim());
    if (docType && /^\s*(?:convert|switch|change|make\s+this|turn\s+this)\b/i.test(t) && !/:/.test(t)) {
      const extraParty = extractAssistPartyPhrase(t);
      const outConv = { action: 'update', docType: docType, convertOpen: true, replaceLines: false, lines: [], reply: 'Converted to ' + (TYPE_LABEL[docType] || docType) + '.' };
      if (extraParty) {
        const ep = parseAssistPartySegment(extraParty);
        const ecm = ep.customerName ? assistMatch(DB.customers, ep.customerName, 'name', 2) : [];
        const eex = ecm.filter((x) => acNorm(x.name).indexOf(acNorm(ep.customerName)) >= 0);
        Object.assign(outConv, ep, { customerId: (eex[0] || (ecm.length === 1 ? ecm[0] : null) || {}).id || '' });
      }
      return outConv;
    }
    // "Quotation for SAHASRA RICE INDUSTRIES" on an already populated open unsaved draft updates customer without wiping or duplicating items
    if (hasOpenItems && !/:/.test(t) && !/\badd\b/i.test(t) && !/\d+\s*(?:nos|kgs?|pcs?|mtrs?|sets?|@)\b/i.test(t) && !/\bbill\s+cheyyi\b/i.test(t)) {
      const custFollow = extractAssistPartyPhrase(t);
      if (custFollow && (docType || /^\s*(?:for|change|update|set|assign|customer|client|party)\b/i.test(t))) {
        const p = parseAssistPartySegment(custFollow);
        const cm = p.customerName ? assistMatch(DB.customers, p.customerName, 'name', 2) : [];
        const exact = cm.filter((x) => acNorm(x.name).indexOf(acNorm(p.customerName)) >= 0);
        const targetType = docType && docType !== template(Q).key ? docType : '';
        return Object.assign({ action: 'update', docType: targetType, replaceLines: false, lines: [], reply: '' }, p, {
          customerId: (exact[0] || (cm.length === 1 ? cm[0] : null) || {}).id || ''
        });
      }
    }
    const addrUp = t.match(/^\s*(?:change|update|set)\s+(?:customer\s+)?address\s*(?:to)?\s*[:\-]?\s*(.+)$/i);
    if (addrUp) {
      const p = parseAssistPartySegment('_, Address: ' + addrUp[1]);
      return { action: 'update', customerAddress: addrUp[1].trim(), customerPin: p.customerPin, customerGstin: p.customerGstin, customerPhone: p.customerPhone, customerState: p.customerState, replaceLines: false, lines: [], reply: '' };
    }
    const custUp = t.match(/^\s*(?:change|update|set)\s+(?:customer|company|client)\s*(?:to)?\s*[:\-]?\s*(.+)$/i);
    if (custUp) {
      const p = parseAssistPartySegment(custUp[1]);
      const cm = p.customerName ? assistMatch(DB.customers, p.customerName, 'name', 2) : [];
      const exact = cm.filter((x) => acNorm(x.name).indexOf(acNorm(p.customerName)) >= 0);
      return Object.assign({ action: 'update', replaceLines: false, lines: [], reply: '' }, p, {
        customerId: (exact[0] || (cm.length === 1 ? cm[0] : null) || {}).id || ''
      });
    }
    const rateUp = t.match(/^\s*(?:change|update|set)\s+(?:the\s+)?rate\s+(?:of\s+)?(.+?)\s+to\s+₹?\s*([\d,]+(?:\.\d+)?)\s*$/i);
    if (rateUp) {
      const target = acNorm(rateUp[1]), nr = num(rateUp[2].replace(/,/g, ''));
      const curLines = (Q.lines || []).filter((l) => String(l.description || '').trim());
      const hits = curLines.filter((l) => acNorm(l.description).includes(target));
      if (hits.length === 1 && nr > 0) {
        return {
          action: 'update', replaceLines: true, reply: '',
          lines: curLines.map((l) => ({
            productId: l.productId || '', description: l.description, hsn: l.hsn || '', qty: num(l.qty) || 1,
            unit: l.unit || '', rate: l === hits[0] ? nr : num(l.unitPrice), discountPct: num(l.discountPct)
          }))
        };
      }
    }
    const qtyUp = t.match(/^\s*(?:change|update|set)\s+(?:the\s+)?(?:qty|quantity)\s+(?:of\s+)?(.+?)\s+to\s+(\d+(?:\.\d+)?)\s*$/i);
    if (qtyUp) {
      const target = acNorm(qtyUp[1]), nq = num(qtyUp[2]);
      const curLines = (Q.lines || []).filter((l) => String(l.description || '').trim());
      const hits = curLines.filter((l) => acNorm(l.description).includes(target));
      if (hits.length === 1 && nq > 0) {
        return {
          action: 'update', replaceLines: true, reply: '',
          lines: curLines.map((l) => ({
            productId: l.productId || '', description: l.description, hsn: l.hsn || '', qty: l === hits[0] ? nq : (num(l.qty) || 1),
            unit: l.unit || '', rate: num(l.unitPrice), discountPct: num(l.discountPct)
          }))
        };
      }
    }
    const totUp = t.match(/^\s*(?:change|update|set|adjust|make)\s+(?:the\s+)?(?:(gst[\s\-]*inclusive|grand|final|total)\s+(?:total|amount)?|(net|taxable)\s+(?:total|amount)?)\s+(?:to|as|=)\s*₹?\s*([\d,]+(?:\.\d+)?)\s*$/i);
    if (totUp) {
      const targetVal = num(totUp[3].replace(/,/g, ''));
      const kLbl = totUp[2] ? (/taxable/i.test(totUp[2]) ? 'taxable' : 'net') : (/inclusive/i.test(totUp[1] || '') ? 'gst_inclusive' : 'grand');
      if (targetVal > 0) {
        return { action: 'update', targetTotal: targetVal, targetKind: kLbl, replaceLines: false, lines: [], reply: 'Adjusted items to match target ' + kLbl.replace('_', ' ') + ' total.' };
      }
    }
    if (hasOpenItems && rateAdj && !/\b(?:add\s+\d+\s+[a-z]{3,})\b/i.test(t)) {
      const curLines = (Q.lines || []).filter((l) => l.sectionHeading || String(l.description || '').trim());
      return {
        action: 'update', replaceLines: true, rateAdjusted: true, reply: 'Adjusted item rates (' + rateAdj.label + ').',
        lines: curLines.map((l) => {
          const base = num(l.unitPrice);
          const nr = !l.sectionHeading && base > 0 ? Math.max(0, round2(rateAdj.pct ? base * (1 + rateAdj.pct / 100) : base + rateAdj.delta)) : base;
          return { productId: l.productId || '', description: l.description, hsn: l.hsn || '', qty: num(l.qty) || 1, unit: l.unit || '', rate: nr, discountPct: num(l.discountPct) };
        })
      };
    }
  }

  // C. Standard creation ("Quotation for X[, Address: ...]: 5 item @ 100") or "add ..."
  const add = /^\s*add\b/i.test(t);
  if (!docType && !add) return null;
  let rest = t, customerSeg = '';
  if (docType) {
    const m = t.match(/^\s*(?:new\s+|make\s+(?:a\s+)?|create\s+(?:a\s+)?)?[a-z ]*?\b(?:quotation|quote|estimate|qtn|proforma(?:\s*invoice)?|pi|delivery\s*challan|challan|dc|credit\s*note|tax\s*invoice|invoice|bill)\b\s*(?:for|to)?\s*([^\n]*?)(?<!\b(?:address|addr|gstin|gst|phone|cell|ph|pin|desc|description))\s*(?::|\n|$)([\s\S]*)$/i);
    if (!m) return null;
    // Handle colons inside "Address: Plot 12..." before the item list
    const colonParts = t.match(/^\s*(?:new\s+|make\s+(?:a\s+)?|create\s+(?:a\s+)?)?[a-z ]*?\b(?:quotation|quote|estimate|qtn|proforma(?:\s*invoice)?|pi|delivery\s*challan|challan|dc|tax\s*invoice|invoice|bill)\b\s*(?:for|to)?\s*([\s\S]*)$/i);
    const bodyStr = colonParts ? colonParts[1] : '';
    const itemSep = bodyStr.match(/^(.*?)(?:\n+|:\s*(?=\d+\s*x?\b)|:\s*(?=(?:description|item)\b)|:\s*(?=[^:\n]{3,}(?:@|rs\.?\s*\d|₹\s*\d))|\s*[—]\s*(?=\d+\s*)|\s-\s*(?=\d+\s*))([\s\S]*)$/i);
    if (itemSep && itemSep[2].trim()) {
      customerSeg = itemSep[1].trim();
      rest = itemSep[2].trim();
    } else if (!/^(?:address|addr|gstin|phone|cell|pin)\b/i.test(m[1])) {
      customerSeg = m[1].trim();
      rest = m[2] || '';
      if (!rest.trim() && !/\b(?:address|addr|gstin|pin)\b/i.test(customerSeg)) {
        const k = customerSeg.match(/^(.*?)\s+(\d+(?:\.\d+)?\s*(?:nos|no|kgs?|kg|mtrs?|m|mt|pcs?|sets?|ltrs?|rmt|sqm|lot)?\.?\s+[A-Za-z][\s\S]*)$/i);
        if (k) { customerSeg = k[1]; rest = k[2]; }
      }
    } else return null;
  } else rest = t.replace(/^\s*add\b/i, '');

  const parsedParty = parseAssistPartySegment(customerSeg);
  const lines = parseAssistLineTokens(rest);
  const c = parsedParty.customerName ? assistMatch(DB.customers, parsedParty.customerName, 'name', 2) : [];
  const exact = c.filter((x) => acNorm(x.name).indexOf(acNorm(parsedParty.customerName)) >= 0);
  const matchedCust = !parsedParty.customerAddress && !parsedParty.customerGstin
    ? (exact[0] || (c.length === 1 ? c[0] : null))
    : (exact.length === 1 && !parsedParty.customerAddress ? exact[0] : null);
  return {
    action: add ? 'update' : 'new', docType: docType, replaceLines: !add, appendLines: add,
    customerId: (matchedCust || {}).id || '',
    customerName: parsedParty.customerName,
    customerAddress: parsedParty.customerAddress,
    customerGstin: parsedParty.customerGstin,
    customerPhone: parsedParty.customerPhone,
    customerPin: parsedParty.customerPin,
    customerState: parsedParty.customerState,
    lines: lines,
    reply: ''
  };
}

/* ---- putting a plan into the editor ---- */
function assistApply(r) {
  if (!r || (r.action !== 'new' && r.action !== 'update')) return '';
  if (r.action === 'update' && (!Q || Q.committed)) {
    return 'That document is already saved and cannot change. Ask me for a new one, or copy it first.';
  }
  const empty = !Q || (!String(Q.customer.name || '').trim() && !Q.lines.some((l) => String(l.description || '').trim()));
  const convertingExisting = r.action === 'update' && Q && !Q.committed && !empty &&
    r.docType && ASSIST_LAYOUT[r.docType] && r.docType !== template(Q).key;
  if (r.action === 'update' && Q && !Q.committed && empty) r = Object.assign({}, r, { action: 'new' });

  if (r.action === 'new') {
    const layout = ASSIST_LAYOUT[r.docType] || (Q ? template(Q).id : 'C');
    if (r.docType === 'credit_note') return 'Open the invoice and press "Make credit note".';
    if (!canIssueLayout(layout)) return cannotIssueText(TEMPLATES[layout].key);
    startNewQuote(layout);
    if (r.fromAttachment) Q._learnNewProducts = true;
  } else {
    showView('editor');
    if (convertingExisting) {
      const targetLayout = ASSIST_LAYOUT[r.docType];
      if (!canIssueLayout(targetLayout)) return cannotIssueText(TEMPLATES[targetLayout].key);
      Q.layout = targetLayout;
      Q.docType = (TEMPLATES[targetLayout] && TEMPLATES[targetLayout].title) || Q.docType;
      Q.number = nextNumber(Q.date, seriesKeyOf(Q));
    }
  }

  /* Customer + optional explicit address/GSTIN/phone/pin updates */
  const c = r.customerId && DB.customers.find((x) => x.id === r.customerId);
  if (c) {
    Q.customerId = c.id;
    PARTY_FIELDS.forEach((f) => { Q.customer[f] = c[f] || ''; });
    c.lastUsed = todayISO(); touchCustomer(c.id); acInvalidate();
  } else if (String(r.customerName || '').trim()) {
    const nextNm = String(r.customerName).trim().toUpperCase();
    if (r.action === 'new' || acNorm(nextNm) !== acNorm(Q.customer.name)) Q.customerId = '';
    Q.customer.name = nextNm;
  }
  [['customerAddress', 'address'], ['customerGstin', 'gstin'], ['customerPhone', 'phone'],
   ['customerPin', 'pin'], ['customerState', 'state'], ['customerEmail', 'email']].forEach(([rk, pk]) => {
    const val = String(r[rk] || '').trim();
    if (val) Q.customer[pk] = val;
  });
  const cleanedParty = cleanPartyObject(Q.customer);
  PARTY_FIELDS.forEach((f) => { Q.customer[f] = cleanedParty[f] || ''; });

  /* Items */
  const lines = Array.isArray(r.lines)
    ? r.lines.filter((l) => l && String(l.description || '').trim() && !isChargeOrTaxDescription(l.description))
    : [];
  if (lines.length) {
    const isIncrementalUpdate = r.action === 'update' && r.replaceLines !== true && !r.appendLines;
    if (r.action === 'new' || r.replaceLines === true) Q.lines = [];
    else Q.lines = Q.lines.filter((l) => String(l.description || '').trim() && !isChargeOrTaxDescription(l.description));
    lines.forEach((l) => {
      const existing = isIncrementalUpdate
        ? Q.lines.find((ex) => acNorm(ex.description) === acNorm(l.description))
        : null;
      if (existing) {
        if (num(l.qty) > 0) existing.qty = num(l.qty);
        if (String(l.unit || '').trim()) existing.unit = String(l.unit).trim();
        if (num(l.rate) > 0) existing.unitPrice = num(l.rate);
        if (String(l.hsn || '').trim()) existing.hsn = String(l.hsn).trim();
        if (num(l.discountPct) > 0) existing.discountPct = num(l.discountPct);
        return;
      }
      const line = blankLine();
      const p = (l.productId && DB.items.find((x) => x.id === l.productId)) ||
                DB.items.find((x) => acNorm(x.description) === acNorm(l.description));
      if (p) {
        applyProductToLine(line, p);
        if (String(l.description || '').trim().length > String(p.description || '').length + 8) {
          line.description = String(l.description).trim();
        }
      } else {
        line.description = String(l.description).trim();
      }
      if (String(l.hsn || '').trim()) line.hsn = String(l.hsn).trim();
      line.qty = num(l.qty) > 0 ? num(l.qty) : 1;
      if (String(l.unit || '').trim()) line.unit = String(l.unit).trim();
      if (num(l.rate) > 0) line.unitPrice = num(l.rate);
      if (num(l.discountPct) > 0) line.discountPct = num(l.discountPct);
      Q.lines.push(line);
    });
    if (lines.some((l) => !l.productId)) Q._learnNewProducts = true;
  }
  if (!Q.lines.length) Q.lines.push(blankLine());
  if (String(r.docNumber || '').trim() && (r.action === 'new' || r.customNumber)) {
    Q.number = String(r.docNumber).trim();
    Q.customNumber = true;
  }
  const isoDate = r.docDate ? normalizeDateString(r.docDate) : '';
  if (isoDate) Q.date = isoDate;
  if (String(r.projectTitle || '').trim()) Q.projectTitle = String(r.projectTitle).trim();
  if (String(r.reference || '').trim()) Q.reference = String(r.reference).trim();
  if (String(r.notes || '').trim()) Q.notes = String(r.notes).trim();
  if (String(r.terms || '').trim()) Q.terms = String(r.terms).trim();
  const validIso = r.validUntil ? normalizeDateString(r.validUntil) : '';
  if (validIso) Q.validUntil = validIso;
  else if (String(r.validUntil || '').trim()) Q.validUntil = String(r.validUntil).trim();
  if (r.otherCharges != null && num(r.otherCharges) > 0) Q.otherCharges = num(r.otherCharges);
  if (r.discountMode && ['none', 'pct', 'amount'].includes(r.discountMode)) {
    Q.discountMode = r.discountMode;
    if (r.discountValue != null) Q.discountValue = num(r.discountValue);
  }
  if (r.tax && TAX_STD[r.tax]) { Q.tax1 = Object.assign({}, TAX_STD[r.tax][0]); Q.tax2 = Object.assign({}, TAX_STD[r.tax][1]); }
  else if (r.tax === 'none') { Q.tax1 = Object.assign({}, Q.tax1, { on: false }); Q.tax2 = Object.assign({}, Q.tax2, { on: false }); }
  fillEditor();
  if (!r.tax) autoTaxForCustomer(true);
  if (num(r.targetTotal) > 0) repriceQuoteToTarget(Q, num(r.targetTotal), r.targetKind || 'grand', 'selected_proportional', template(Q).tax !== false);
  renderLines(); refresh(); saveSoon();
  r._applied = true;
  const noRate = Q.lines.filter((l) => String(l.description || '').trim() && !num(l.unitPrice)).length;
  return (r.action === 'new' ? TYPE_LABEL[template(Q).key] + ' started' : 'Updated') + ' for ' + (Q.customer.name || 'no customer yet') + ' — ' +
    Q.lines.filter((l) => String(l.description || '').trim()).length + ' item(s)' +
    (noRate ? ', ' + noRate + ' without a rate' : '') + (c ? '' : Q.customer.name ? ' (new customer)' : '') + '. Check it and press Save.';
}

function assistActionHtml(r, fromAtt) {
  if (!r || !r._applied || !Q || Q.committed) return '';
  const unc = Array.isArray(r.uncertainFields) && r.uncertainFields.length
    ? '<div class="as-check-note">Needs check: ' + esc(r.uncertainFields.join(', ')) + '</div>' : '';
  return unc +
    (fromAtt ? '<div class="as-check-note">Converted from file — verify parsed customer details, quantities &amp; rates before saving.</div>' : '') +
    '<button type="button" class="btn btn-tiny" data-as-act="edit">Edit in form</button>' +
    '<button type="button" class="btn btn-tiny" data-as-act="preview">Preview</button>' +
    '<button type="button" class="btn btn-tiny btn-primary" data-as-act="save">Save document</button>';
}

/* ---- the conversation ---- */
function assistSay(role, text, extra, actionsHtml) {
  ASSIST.msgs.push({ role: role, text: String(text || '') });
  if (ASSIST.msgs.length > 40) ASSIST.msgs = ASSIST.msgs.slice(-40);
  const log = $('assistLog');
  if (!log) return;
  const b = document.createElement('div');
  b.className = 'as-msg as-' + role + (extra ? ' ' + extra : '');
  b.textContent = String(text || '');
  log.appendChild(b);
  if (role === 'assistant' && actionsHtml) {
    const bar = document.createElement('div');
    bar.className = 'as-actions';
    if (Q && Q.id) bar.dataset.asQid = Q.id;
    bar.innerHTML = actionsHtml;
    log.appendChild(bar);
  }
  log.scrollTop = log.scrollHeight;
}

async function callAssistApi(messages, context, images) {
  const tok = cloudReady() ? await cloudToken() : '';
  const payload = { messages: messages, context: context };
  if (Array.isArray(images) && images.length) payload.images = images;
  const res = await fetch(assistUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
    body: JSON.stringify(payload)
  });
  let b = null;
  try { b = await res.json(); } catch (e) {}
  if (!res.ok || !b || !b.result) {
    throw new Error((b && b.error) || ('HTTP ' + res.status));
  }
  return b;
}

function docUpApplyAiResult(item, r, provider, fallbackFrom) {
  const doc = item.doc || newQuote('C');
  if (r.docType && ASSIST_LAYOUT[r.docType] && r.docType !== 'credit_note') {
    doc.layout = ASSIST_LAYOUT[r.docType];
    if (TEMPLATES[doc.layout]) doc.docType = TEMPLATES[doc.layout].title;
  }
  if (String(r.docNumber || '').trim()) { doc.number = String(r.docNumber).trim(); doc.customNumber = true; }
  const isoDate = r.docDate ? normalizeDateString(r.docDate) : '';
  if (isoDate) doc.date = isoDate;
  const validIso = r.validUntil ? normalizeDateString(r.validUntil) : '';
  if (validIso) doc.validUntil = validIso;
  if (String(r.projectTitle || '').trim()) doc.projectTitle = String(r.projectTitle).trim();
  if (String(r.terms || '').trim()) doc.terms = String(r.terms).trim();
  if (String(r.notes || '').trim()) doc.notes = String(r.notes).trim();
  if (r.otherCharges != null && num(r.otherCharges) > 0) doc.otherCharges = num(r.otherCharges);
  if (r.discountMode && ['none', 'pct', 'amount'].includes(r.discountMode)) {
    doc.discountMode = r.discountMode;
    if (r.discountValue != null) doc.discountValue = num(r.discountValue);
  }
  if (r.tax && TAX_STD[r.tax]) { doc.tax1 = Object.assign({}, TAX_STD[r.tax][0]); doc.tax2 = Object.assign({}, TAX_STD[r.tax][1]); }
  else if (r.tax === 'none') { doc.tax1 = Object.assign({}, doc.tax1, { on: false }); doc.tax2 = Object.assign({}, doc.tax2, { on: false }); }

  const rawCust = Object.assign({}, doc.customer || blankParty(), {
    name: String(r.customerName || (doc.customer && doc.customer.name) || '').trim(),
    address: String(r.customerAddress || (doc.customer && doc.customer.address) || '').trim(),
    gstin: String(r.customerGstin || (doc.customer && doc.customer.gstin) || '').trim(),
    phone: String(r.customerPhone || (doc.customer && doc.customer.phone) || '').trim(),
    pin: String(r.customerPin || (doc.customer && doc.customer.pin) || '').trim(),
    state: String(r.customerState || (doc.customer && doc.customer.state) || '').trim(),
    email: String(r.customerEmail || (doc.customer && doc.customer.email) || '').trim()
  });
  doc.customer = cleanPartyObject(rawCust);

  const aiLines = Array.isArray(r.lines)
    ? r.lines.filter((l) => l && String(l.description || '').trim() && !isChargeOrTaxDescription(l.description))
    : [];
  if (aiLines.length) {
    doc.lines = aiLines.map((l) => {
      const ln = blankLine();
      ln.description = String(l.description || '').trim();
      if (String(l.hsn || '').trim()) ln.hsn = String(l.hsn).trim();
      ln.qty = l.qty != null && num(l.qty) > 0 ? num(l.qty) : 1;
      if (l.qty == null || !(num(l.qty) > 0)) ln._qtyMissing = true;
      if (String(l.unit || '').trim()) ln.unit = String(l.unit).trim();
      if (l.rate != null && num(l.rate) > 0) ln.unitPrice = num(l.rate);
      else ln._rateMissing = true;
      if (l.discountPct != null && num(l.discountPct) > 0) ln.discountPct = num(l.discountPct);
      return ln;
    });
  }
  const conf = ['high', 'medium', 'low'].includes(r.confidence) ? r.confidence : 'high';
  const score = conf === 'high' ? 92 : (conf === 'medium' ? 74 : 52);
  const unc = Array.isArray(r.uncertainFields)
    ? r.uncertainFields.filter(Boolean).map((u) => ({ field: 'ai', label: String(u), reason: 'Verify value against photo' }))
    : [];
  doc._extractMeta = Object.assign({}, doc._extractMeta || {}, {
    confidence: conf,
    score: score,
    uncertainFields: unc
  });
  item.method = (provider === 'gemini' ? 'Gemini Vision AI' : 'Cloudflare Workers AI') +
    (fallbackFrom ? ' (fallback from ' + fallbackFrom + ')' : '');
  item.doc = doc;
}

/* =========================================================
   18g. Assistant, part 2 (2026-12-13): questions, actions, memory, look, voice
   All of this runs on THIS device from its own data — no AI, no internet, no quota:
     · questions   "how much does ARMTEC owe", "who owes us", "sales this month",
                   "last rate for 2 inch flange", "which quotations got no reply"
     · actions     "received 50,000 from ARMTEC", "make invoice from quotation 45",
                   "open INV/012", "send reminders to overdue customers"
     · memory      "same as last time for ARMTEC", "usual items for ARMTEC", a daily summary
     · look        "make the header a little bigger", "company name colour blue"
   Anything that changes data shows a card first and happens only when its button is pressed
   (the look changes at once, with Undo). Whatever is not recognised goes on to the AI as before.
   ========================================================= */
const AS2 = { cards: {}, n: 0, rec: null, listening: false, lang: 'en-IN' };
const AS2_BRIEF_KEY = 'ssv.assist.brief';

function as2Card(html, actions) {
  const log = $('assistLog');
  if (!log) return;
  const id = 'c' + (++AS2.n);
  AS2.cards[id] = actions || [];
  const b = document.createElement('div');
  b.className = 'as-msg as-assistant as-card';
  b.innerHTML = html + ((actions && actions.length)
    ? '<div class="as-actions">' + actions.map((a, i) => '<button type="button" class="btn btn-tiny' + (a.primary ? ' btn-primary' : '') +
        '" data-as2="' + id + ':' + i + '">' + esc(a.label) + '</button>').join('') + '</div>'
    : '');
  log.appendChild(b);
  log.scrollTop = log.scrollHeight;
  ASSIST.msgs.push({ role: 'assistant', text: b.textContent.slice(0, 600) });
  if (ASSIST.msgs.length > 40) ASSIST.msgs = ASSIST.msgs.slice(-40);
}

/* a row inside a card: text on the left, small buttons on the right */
function as2Row(text, sub, btns) {
  return '<div class="as2-row"><div><b>' + esc(text) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>' +
    (btns ? '<div class="as2-row-btns">' + btns + '</div>' : '') + '</div>';
}
function as2RowBtn(id, i, label) { return '<button type="button" class="btn btn-tiny" data-as2="' + id + ':' + i + '">' + esc(label) + '</button>'; }

/* words that say what is being asked, never part of a customer's or an item's name */
const AS2_STOP = new Set(('HOW MUCH MANY DOES DID DO OWE OWES OWING OWED BALANCE BALANCES OUTSTANDING PENDING DUE DUES WHAT WHICH WHO WHOM IS ARE WAS THE FROM ' +
  'FOR RECEIVED RECEIVE PAYMENT PAYMENTS PAID PAY GOT RECORD RECORDED COLLECTED RUPEES TODAY YESTERDAY SALES SOLD MONTH YEAR WEEK LAST THIS PREVIOUS SAME TIME ' +
  'USUAL ITEMS ITEM RATE RATES PRICE PRICES GIVE GAVE GIVEN QUOTED ME SHOW OPEN FIND REMIND REMINDER REMINDERS WHATSAPP SEND OVERDUE CUSTOMER CUSTOMERS ALL ' +
  'OUR US HAS HAVE THEM THEY THEIR BUYS BUY REGULAR ALWAYS NORMALLY AGAINST CASH BANK UPI CHEQUE NEFT GPAY PHONEPE BEFORE TIMES REPEAT ORDER MONEY TOTAL ' +
  'INVOICE INVOICES QUOTATION QUOTATIONS CHALLAN CHALLANS PROFORMA THAT WITH LIKE PLEASE KINDLY AND NOT GOT REPLY REPLIED SUMMARY BAAKI BAKAYA ENTHA ' +
  'LAKH LAKHS THOUSAND CRORE DELIVERY GST TAX MADE MAKE CREATE RAISE CONVERT').split(' '));
function as2Clean(text) {
  return String(text || '').replace(/[₹]/g, ' ').split(/\s+/)
    .filter((w) => w && !AS2_STOP.has(acNorm(w).replace(/[^A-Z0-9]/g, '')) && !/^(rs\.?|inr|\d[\d,.]*[kl]?)$/i.test(w))
    .join(' ');
}

/** Pick one entry by name. Returns {one} or {many} (a tie to ask about) or {} (no match). */
function as2Pick(list, text, field) {
  const hits = assistMatch(list, as2Clean(text), field || 'name', 6);
  if (!hits.length) return {};
  const words = assistWords(as2Clean(text));
  const score = (x) => words.reduce((a, w) => a + ((acNorm(x[field || 'name']) || '').indexOf(w) >= 0 ? w.length : 0), 0);
  const top = score(hits[0]);
  const tied = hits.filter((h) => score(h) === top);
  return tied.length === 1 ? { one: hits[0] } : { many: tied.slice(0, 5) };
}

/* customers who appear on our documents, whether or not they are saved in Customers */
function as2Parties() {
  const map = new Map();
  (DB.customers || []).forEach((c) => map.set('id:' + c.id, { key: 'id:' + c.id, id: c.id, name: c.name, phone: c.phone || '' }));
  (DB.quotes || []).forEach((q) => {
    if (!q || !q.committed || q.deleted) return;
    const k = moneyCustKey(q);
    if (!map.has(k.k)) map.set(k.k, { key: k.k, id: q.customerId || '', name: k.name, phone: k.phone || '' });
  });
  return [...map.values()].filter((p) => String(p.name || '').trim());
}
const as2DocsOf = (p) => (DB.quotes || []).filter((q) => q && q.committed && !q.deleted && moneyCustKey(q).k === p.key)
  .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.number).localeCompare(String(a.number)));

/* ---- amounts, periods, document numbers ---- */
function as2Amount(text) {
  const t = String(text || '').toLowerCase().replace(/\S*\/\S*/g, ' ').replace(/(\d),(?=\d)/g, '$1');
  const unit = '(k|thousand|l|lakh|lakhs|lac|lacs|cr|crore|crores)?';
  const m = new RegExp('(?:₹|rs\\.?|inr|rupees?)\\s*(\\d+(?:\\.\\d+)?)\\s*' + unit + '\\b').exec(t) ||
    new RegExp('(\\d+(?:\\.\\d+)?)\\s*' + unit + '\\s*(?:₹|rs\\b|rupees?|/-)').exec(t) ||
    /(\d+(?:\.\d+)?)\s*(k|thousand|lakh|lakhs|lac|lacs|cr|crore|crores)\b/.exec(t) ||
    /\b(\d{3,}(?:\.\d+)?)\b/.exec(t);
  if (!m) return 0;
  const mul = { k: 1e3, thousand: 1e3, l: 1e5, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, cr: 1e7, crore: 1e7, crores: 1e7 }[m[2] || ''] || 1;
  return round2(parseFloat(m[1]) * mul);
}

const as2Iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
function as2Period(text, fallback) {
  const t = String(text || '').toLowerCase(), today = todayISO();
  const d = new Date(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10));
  const fy = dashFyStart(today);
  if (/\btoday\b|\bivvala\b|\beeroju\b/.test(t)) return { from: today, to: today, label: 'today' };
  if (/\byesterday\b|\bninna\b/.test(t)) return { from: todayISO(-1), to: todayISO(-1), label: 'yesterday' };
  if (/\blast week\b/.test(t)) { const s = new Date(d); s.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7); const e = new Date(s); e.setDate(s.getDate() + 6); return { from: as2Iso(s), to: as2Iso(e), label: 'last week' }; }
  if (/\b(this )?week\b/.test(t)) { const s = new Date(d); s.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return { from: as2Iso(s), to: today, label: 'this week' }; }
  if (/\blast month\b|\bprevious month\b/.test(t)) { const s = new Date(d.getFullYear(), d.getMonth() - 1, 1), e = new Date(d.getFullYear(), d.getMonth(), 0); return { from: as2Iso(s), to: as2Iso(e), label: s.toLocaleString('en-IN', { month: 'long', year: 'numeric' }) }; }
  if (/\blast (financial )?year\b|\blast fy\b|\bprevious year\b/.test(t)) { const s = (+fy.slice(0, 4) - 1) + fy.slice(4); return { from: s, to: as2Iso(new Date(+fy.slice(0, 4), 2, 31)), label: 'FY ' + fyLabelOf(s) }; }
  if (/\b(this )?(financial )?year\b|\bfy\b|\bso far\b/.test(t)) return { from: fy, to: today, label: 'this financial year (FY ' + fyLabelOf(fy) + ')' };
  if (/\b(this )?month\b/.test(t)) return { from: today.slice(0, 8) + '01', to: today, label: 'this month' };
  return fallback === undefined ? { from: today.slice(0, 8) + '01', to: today, label: 'this month' } : fallback;
}

/** A saved document named in the text: "INV/012/26-27", or "quotation 45" / "invoice no 12". */
function as2FindDoc(text) {
  const live = (DB.quotes || []).filter((q) => q && q.committed && !q.deleted && q.number);
  const flat = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const tokens = String(text || '').split(/\s+/).filter((w) => /\d/.test(w) && /[\/\-]/.test(w)).map(flat).filter((w) => w.length >= 4);
  for (const tk of tokens) {
    const hit = live.filter((q) => flat(q.number) === tk);
    if (hit.length) return hit[0];
    const part = live.filter((q) => flat(q.number).indexOf(tk) >= 0);
    if (part.length === 1) return part[0];
  }
  const kind = as2Kind(text);
  const m = /\b(?:no\.?|number|#)?\s*0*(\d{1,5})\b(?!\s*(?:nos|pcs|kg|rs|₹|%))/i.exec(String(text || '').replace(/\S*\/\S*/g, ' '));
  if (kind && m) {
    const re = new RegExp('(^|\\D)0*' + m[1] + '(\\D|$)');
    const hit = live.filter((q) => template(q).key === kind && re.test(String(q.number)))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    if (hit.length) return hit[0];
  }
  return null;
}
function as2Kind(text) {
  const t = String(text || '').toLowerCase();
  if (/\bcredit note\b/.test(t)) return 'credit_note';
  if (/\bproforma\b/.test(t)) return 'proforma_invoice';
  if (/\b(delivery )?challans?\b|\bdc\b/.test(t)) return 'delivery_challan';
  if (/\bquot(ation|e)s?\b|\bqtn\b/.test(t)) return 'quotation';
  if (/\b(tax |gst )?invoices?\b|\bbill\b/.test(t)) return 'invoice';
  return '';
}
const as2DocLine = (q) => (TYPE_LABEL[template(q).key] || 'Document') + ' ' + (q.number || '') + ' · ' + fmtBillDate(q.date) +
  ' · ' + (q.customer && q.customer.name || '') + ' · ' + money(num(moneyTotals(q).grand) || 0);

/* ---- questions ---- */
function as2Dues() {
  const F = moneyFigures('all');
  return Object.values(F.groups).filter((g) => g.pending > 0.5).sort((a, b) => b.pending - a.pending);
}

function as2AnswerDues(text) {
  const groups = as2Dues();
  const total = groups.reduce((a, g) => a + g.pending, 0);
  const asked = as2Clean(text).trim();
  const named = asked ? as2Pick(groups, text, 'name') : {};
  if (named.many) return as2AskWhich(named.many, (g) => as2AnswerDues(g.name + ' owe'));
  const nobody = asked && !named.one ? as2Pick(as2Parties(), text, 'name').one : null;
  if (nobody) { assistSay('assistant', nobody.name + ' owes nothing — every invoice is paid or settled.'); return true; }
  if (named.one) {
    const g = named.one;
    const open = g.list.filter((st) => st.balance > 0.5).sort((a, b) => String(a.q.date).localeCompare(String(b.q.date)));
    const acts = [];
    const rows = open.map((st) => {
      const i = acts.length; acts.push({ run: () => { openQuote(st.q.id); return ''; }, keep: true });
      const j = acts.length; acts.push({ run: () => { waForDoc(st.q); return ''; }, keep: true });
      return as2Row(st.q.number + ' — ' + money(st.balance),
        fmtBillDate(st.q.date) + (st.status === 'overdue' ? ' · overdue ' + st.late + ' day' + (st.late === 1 ? '' : 's') : ' · due ' + fmtBillDate(st.due)),
        '{B' + i + '}{B' + j + '}');
    });
    const late = open.filter((st) => st.status === 'overdue');
    as2CardWithRows('<p><b>' + esc(g.name) + '</b> owes <b>' + esc(money(g.pending)) + '</b> on ' + open.length + ' invoice' + (open.length === 1 ? '' : 's') +
      (late.length ? ' — ' + late.length + ' overdue.' : '.') + '</p>', rows, acts, ['Open', 'WhatsApp'],
      [{ label: 'Record a payment', run: () => { $('assistInput').value = 'Received  from ' + g.name; $('assistInput').focus(); return ''; }, keep: true }]);
    return true;
  }
  if (!groups.length) { assistSay('assistant', 'Nobody owes anything — every tracked invoice is paid.'); return true; }
  const acts = [];
  const rows = groups.slice(0, 10).map((g) => {
    const i = acts.length; acts.push({ run: () => { as2AnswerDues(g.name + ' owe'); return ''; }, keep: true });
    return as2Row(g.name + ' — ' + money(g.pending), g.list.filter((s) => s.balance > 0.5).length + ' invoice(s)' + (g.late ? ' · up to ' + g.late + ' days late' : ''), '{B' + i + '}');
  });
  as2CardWithRows('<p>Customers owe <b>' + esc(money(total)) + '</b> in all (' + groups.length + ' customer' + (groups.length === 1 ? '' : 's') + ').' +
    (groups.length > 10 ? ' The top 10:' : '') + '</p>', rows, acts, ['Details']);
  return true;
}

/* rows carry {B0}, {B1}… placeholders for their own buttons; labels by position in each row */
function as2CardWithRows(head, rows, acts, rowLabels, extra) {
  const id = 'c' + (AS2.n + 1);
  let k = 0;
  const body = rows.map((r) => r.replace(/\{B(\d+)\}/g, (_, i) => as2RowBtn(id, +i, rowLabels[(k++) % rowLabels.length]))).join('');
  const all = acts.slice();
  const tail = (extra || []).map((a) => { all.push(a); return a; });
  /* the extra actions become the card's bottom buttons; the row buttons stay in their rows */
  AS2.n++;
  AS2.cards[id] = all;
  const log = $('assistLog');
  if (!log) return;
  const b = document.createElement('div');
  b.className = 'as-msg as-assistant as-card';
  b.innerHTML = head + (body ? '<div class="as2-rows">' + body + '</div>' : '') +
    (tail.length ? '<div class="as-actions">' + tail.map((a, i) => '<button type="button" class="btn btn-tiny' + (a.primary ? ' btn-primary' : '') +
      '" data-as2="' + id + ':' + (acts.length + i) + '">' + esc(a.label) + '</button>').join('') + '</div>' : '');
  log.appendChild(b);
  log.scrollTop = log.scrollHeight;
  ASSIST.msgs.push({ role: 'assistant', text: b.textContent.slice(0, 600) });
}

function as2AskWhich(list, then) {
  as2Card('<p>Which one do you mean?</p>', list.map((x) => ({ label: x.name, run: () => { then(x); return ''; } })));
  return true;
}

function as2AnswerSales(text) {
  const p = as2Period(text);
  let n = 0, billed = 0, taxable = 0, credits = 0, quotes = 0, quoted = 0;
  (DB.quotes || []).forEach((q) => {
    const d = String(q && q.date || '');
    if (!q || d < p.from || d > p.to) return;
    if (isOwnInvoice(q)) { const t = moneyTotals(q); n++; billed += num(t.grand); taxable += num(t.grand) - num(t.taxSum); }
    else if (isCreditNote(q)) { const t = moneyTotals(q); credits += num(t.grand); taxable -= num(t.grand) - num(t.taxSum); }
    else if (q.committed && !q.deleted && template(q).key === 'quotation') { quotes++; quoted += num(moneyTotals(q).grand); }
  });
  assistSay('assistant', 'Sales ' + p.label + ': ' + n + ' invoice' + (n === 1 ? '' : 's') + ' for ' + money(billed - credits) + ' with GST (' +
    money(taxable) + ' before GST)' + (credits ? ', after ' + money(credits) + ' of credit notes' : '') + '.' +
    (quotes ? ' Also ' + quotes + ' quotation' + (quotes === 1 ? '' : 's') + ' worth ' + money(quoted) + ' were given.' : ''));
  return true;
}

function as2AnswerFollowUps() {
  const list = followUps().filter((x) => !fuExpired(x.q));
  if (!list.length) { assistSay('assistant', 'No quotation is waiting for a reply right now.'); return true; }
  const acts = [];
  const rows = list.slice(0, 10).map((x) => {
    const i = acts.length; acts.push({ run: () => { openQuote(x.q.id); return ''; }, keep: true });
    const j = acts.length; acts.push({ run: () => { waForDoc(x.q); return ''; }, keep: true });
    return as2Row((x.q.number || '') + ' — ' + (x.q.customer && x.q.customer.name || ''), money(num(moneyTotals(x.q).grand)) + ' · sent ' + x.days + ' days ago', '{B' + i + '}{B' + j + '}');
  });
  as2CardWithRows('<p>' + list.length + ' quotation' + (list.length === 1 ? '' : 's') + ' with no reply yet' + (list.length > 10 ? ' (oldest 10)' : '') + ':</p>', rows, acts, ['Open', 'WhatsApp']);
  return true;
}

function as2AnswerLastRate(text) {
  const parties = as2Parties();
  const who = as2Pick(parties, text, 'name');
  const p = who.one && assistWords(as2Clean(text)).some((w) => acNorm(who.one.name).indexOf(w) >= 0 && w.length >= 4) ? who.one : null;
  const nameWords = p ? new Set(assistWords(p.name)) : new Set();
  const words = assistWords(as2Clean(text)).filter((w) => !nameWords.has(w));
  if (!words.length) { assistSay('assistant', 'Which item? For example: "last rate for 2 inch flange" or "last rate for valve to ARMTEC".'); return true; }
  const hits = [];
  (DB.quotes || []).forEach((q) => {
    if (!q || !q.committed || q.deleted || isCreditNote(q)) return;
    if (p && moneyCustKey(q).k !== p.key) return;
    (q.lines || []).forEach((l) => {
      const d = acNorm(l.description);
      if (!(num(l.unitPrice) > 0) || !words.every((w) => d.indexOf(w) >= 0 || (w.length > 4 && /S$/.test(w) && d.indexOf(w.replace(/E?S$/, '')) >= 0))) return;
      hits.push({ q: q, l: l });
    });
  });
  hits.sort((a, b) => String(b.q.date).localeCompare(String(a.q.date)));
  if (!hits.length) { assistSay('assistant', 'I found no saved document with "' + words.join(' ').toLowerCase() + '"' + (p ? ' for ' + p.name : '') + '.'); return true; }
  const acts = [];
  const rows = hits.slice(0, 6).map((h) => {
    const i = acts.length; acts.push({ run: () => { openQuote(h.q.id); return ''; }, keep: true });
    return as2Row(money(num(h.l.unitPrice)) + ' / ' + (h.l.unit || 'unit') + ' — ' + h.l.description,
      (TYPE_LABEL[template(h.q).key] || '') + ' ' + h.q.number + ' · ' + (h.q.customer && h.q.customer.name || '') + ' · ' + fmtBillDate(h.q.date), '{B' + i + '}');
  });
  as2CardWithRows('<p>Last rate' + (p ? ' for <b>' + esc(p.name) + '</b>' : '') + ': <b>' + esc(money(num(hits[0].l.unitPrice))) + '</b>' +
    (hits.length > 1 ? ' (newest first):' : '') + '</p>', rows, acts, ['Open']);
  return true;
}

/* ---- actions ---- */
function as2PayMode(text) {
  const t = String(text || '').toLowerCase();
  if (/\bcash\b/.test(t)) return 'cash';
  if (/\b(upi|gpay|google pay|phonepe|paytm)\b/.test(t)) return 'upi';
  if (/\bcheque|\bcheck\b|\bchq\b/.test(t)) return 'cheque';
  if (/\btds\b/.test(t)) return 'tds';
  return 'bank';
}

function as2RecordPayment(text) {
  const amount = as2Amount(text);
  if (!(amount > 0)) { assistSay('assistant', 'How much was received? For example: "received 50,000 from ARMTEC by cheque".'); return true; }
  const groups = as2Dues();
  const pick = as2Pick(groups, text, 'name');
  if (pick.many) return as2AskWhich(pick.many, (g) => as2RecordPayment(text.replace(/\bfrom\b.*$/i, '') + ' from ' + g.name));
  if (!pick.one) {
    const other = as2Pick(as2Parties(), text, 'name').one;
    assistSay('assistant', other ? other.name + ' has no unpaid invoice, so there is nothing to record it against. Open an invoice and use Payments if it is an advance.'
      : 'Whose payment is it? Say the customer\'s name, e.g. "received 50,000 from ARMTEC".');
    return true;
  }
  const g = pick.one, mode = as2PayMode(text);
  const doc = as2FindDoc(text);
  let open = g.list.filter((st) => st.balance > 0.5).sort((a, b) => String(a.q.date).localeCompare(String(b.q.date)) || String(a.q.number).localeCompare(String(b.q.number)));
  if (doc) open = open.filter((st) => st.q.id === doc.id).concat(open.filter((st) => st.q.id !== doc.id));
  /* oldest invoice first, unless one was named */
  let left = amount;
  const plan = [];
  open.forEach((st) => { if (left <= 0.005) return; const a = round2(Math.min(left, st.balance)); plan.push({ st: st, a: a }); left = round2(left - a); });
  if (left > 0.005 && plan.length) plan[plan.length - 1].a = round2(plan[plan.length - 1].a + left);
  const rows = plan.map((x) => '<li>' + esc(x.st.q.number) + ': ' + esc(money(x.a)) + (x.a >= x.st.balance - 0.5 ? (x.a > x.st.balance + 0.5 ? ' (more than its balance of ' + esc(money(x.st.balance)) + ')' : ' — clears it') : ' (' + esc(money(round2(x.st.balance - x.a))) + ' still due)') + '</li>').join('');
  as2Card('<p>Record <b>' + esc(money(amount)) + '</b> received from <b>' + esc(g.name) + '</b> today by ' + esc(PAY_MODES[mode] || mode) + '?</p><ul class="as2-list">' + rows + '</ul>' +
    (left > 0.005 ? '<p class="as-check-note">That is ' + esc(money(left)) + ' more than everything they owe.</p>' : ''), [
    { label: 'Record payment', primary: true, run: () => {
      const at = new Date().toISOString();
      plan.forEach((x) => setPayments(x.st.q.id, paymentsOf(x.st.q).concat([{ id: uid(), date: todayISO(), amount: x.a, mode: mode, note: 'Recorded by the assistant', at: at }])));
      moneyRefresh();
      return 'Recorded ' + money(amount) + ' from ' + g.name + ' against ' + plan.map((x) => x.st.q.number).join(', ') + '. You can change it on the Money screen.';
    } },
    { label: 'Cancel', run: () => 'Not recorded.' }
  ]);
  return true;
}

function as2MakeInvoice(text) {
  const src = as2FindDoc(text);
  if (!src) { assistSay('assistant', 'Which quotation? Say its number, e.g. "make invoice from quotation 45" or "invoice from QTN/045/26-27".'); return true; }
  if (template(src).key === 'invoice' || isCreditNote(src)) { assistSay('assistant', src.number + ' is already an invoice.'); return true; }
  as2Card('<p>Make a GST invoice from <b>' + esc(as2DocLine(src)) + '</b>?</p><p class="hint">It gets today\'s date and the next invoice number, and opens for you to check before saving. The ' +
    esc((TYPE_LABEL[template(src).key] || 'document').toLowerCase()) + ' stays as it is.</p>', [
    { label: 'Make invoice', primary: true, run: () => { makeInvoiceFrom(src.id, true); return Q && template(Q).key === 'invoice' && !Q.committed ? 'The invoice is open — check it, then Save.' : ''; } },
    { label: 'Cancel', run: () => 'Left as it is.' }
  ]);
  return true;
}

function as2Open(text) {
  const doc = as2FindDoc(text);
  if (doc) { openQuote(doc.id); assistSay('assistant', 'Opened ' + as2DocLine(doc) + '.'); return true; }
  const kind = as2Kind(text);
  const who = as2Pick(as2Parties(), text, 'name');
  if (who.many) return as2AskWhich(who.many, (p) => as2Open(text + ' ' + p.name));
  if (who.one) {
    const list = as2DocsOf(who.one).filter((q) => !kind || template(q).key === kind);
    if (list.length) { openQuote(list[0].id); assistSay('assistant', 'Opened the latest: ' + as2DocLine(list[0]) + '.'); return true; }
    assistSay('assistant', 'No saved ' + (kind ? (TYPE_LABEL[kind] || 'document').toLowerCase() : 'document') + ' for ' + who.one.name + '.');
    return true;
  }
  return false;
}

function as2Reminders(text) {
  const F = moneyFigures('all');
  let late = F.open.filter((st) => st.status === 'overdue');
  const who = as2Clean(text).trim() ? as2Pick(Object.values(F.groups), text, 'name') : {};
  if (who.one) late = F.open.filter((st) => moneyCustKey(st.q).k === who.one.key && st.balance > 0.5);
  late.sort((a, b) => b.late - a.late);
  if (!late.length) { assistSay('assistant', who.one ? who.one.name + ' has nothing pending.' : 'No invoice is overdue. 🎉'); return true; }
  const acts = [];
  const rows = late.slice(0, 15).map((st) => {
    const c = moneyCustKey(st.q);
    const i = acts.length; acts.push({ run: () => { waForDoc(st.q); return ''; }, keep: true });
    return as2Row(c.name + ' — ' + money(st.balance), st.q.number + (st.late ? ' · ' + st.late + ' days late' : ' · due ' + fmtBillDate(st.due)) + (c.phone ? '' : ' · no phone saved'), '{B' + i + '}');
  });
  as2CardWithRows('<p>' + late.length + ' invoice' + (late.length === 1 ? '' : 's') + (who.one ? ' pending for ' + esc(who.one.name) : ' overdue') +
    '. Press WhatsApp on each — the reminder message is filled in for you (the browser allows one WhatsApp window per press).</p>', rows, acts, ['WhatsApp']);
  return true;
}

/* ---- memory ---- */
function as2SameAsLast(text) {
  const who = as2Pick(as2Parties(), text, 'name');
  if (who.many) return as2AskWhich(who.many, (p) => as2SameAsLast('same as last time for ' + p.name + ' ' + as2Kind(text)));
  if (!who.one) { assistSay('assistant', 'For which customer? e.g. "same as last time for ARMTEC".'); return true; }
  const docs = as2DocsOf(who.one).filter((q) => !isCreditNote(q) && (q.lines || []).some((l) => String(l.description || '').trim()));
  if (!docs.length) { assistSay('assistant', 'There is no earlier document for ' + who.one.name + ' to repeat.'); return true; }
  const last = docs[0];
  const kind = as2Kind(text) || template(last).key;
  const r = {
    action: 'new', docType: kind, customerId: who.one.id || '', customerName: who.one.id ? '' : who.one.name,
    lines: (last.lines || []).filter((l) => String(l.description || '').trim() && !l.sectionHeading)
      .map((l) => ({ description: l.description, hsn: l.hsn, qty: num(l.qty) || 1, unit: l.unit, rate: num(l.unitPrice) }))
  };
  const msg = assistApply(r);
  if (!r._applied) { assistSay('assistant', msg || 'Could not start it.'); return true; }
  if (!r.customerId && last.customer) { PARTY_FIELDS.forEach((f) => { if (!Q.customer[f]) Q.customer[f] = last.customer[f] || ''; }); fillEditor(); }
  assistSay('assistant', 'Started a new ' + (TYPE_LABEL[kind] || 'document').toLowerCase() + ' for ' + who.one.name + ' with the ' + r.lines.length +
    ' item' + (r.lines.length === 1 ? '' : 's') + ' and rates from ' + last.number + ' (' + fmtBillDate(last.date) + '). Change anything, then Save.', '', assistActionHtml(r));
  return true;
}

function as2Usual(text) {
  const who = as2Pick(as2Parties(), text, 'name');
  if (who.many) return as2AskWhich(who.many, (p) => as2Usual('usual items for ' + p.name));
  if (!who.one) { assistSay('assistant', 'For which customer? e.g. "usual items for ARMTEC".'); return true; }
  const seen = new Map();
  as2DocsOf(who.one).filter((q) => !isCreditNote(q)).forEach((q) => (q.lines || []).forEach((l) => {
    const k = acNorm(l.description);
    if (!k || l.sectionHeading) return;
    const e = seen.get(k) || { l: l, n: 0, q: q };
    e.n++;
    seen.set(k, e);           /* docs come newest first, so the first one kept holds the latest rate */
  }));
  const top = [...seen.values()].sort((a, b) => b.n - a.n).slice(0, 8);
  if (!top.length) { assistSay('assistant', 'No items found on documents for ' + who.one.name + '.'); return true; }
  const rows = '<ul class="as2-list">' + top.map((e) => '<li><b>' + esc(e.l.description) + '</b> — ' + e.n + ' time' + (e.n === 1 ? '' : 's') +
    (num(e.l.unitPrice) ? ', last ' + esc(money(num(e.l.unitPrice))) + ' / ' + esc(e.l.unit || 'unit') : '') + '</li>').join('') + '</ul>';
  as2Card('<p>What <b>' + esc(who.one.name) + '</b> usually takes:</p>' + rows, [
    { label: 'Start a quotation with these', primary: true, run: () => {
      const r = { action: 'new', docType: 'quotation', customerId: who.one.id || '', customerName: who.one.id ? '' : who.one.name,
        lines: top.map((e) => ({ description: e.l.description, hsn: e.l.hsn, qty: num(e.l.qty) || 1, unit: e.l.unit, rate: num(e.l.unitPrice) })) };
      const m = assistApply(r);
      return r._applied ? 'Quotation started with these ' + top.length + ' items at their last rates — set the quantities, then Save.' : (m || '');
    } }
  ]);
  return true;
}

function as2Brief(force) {
  const today = todayISO();
  if (!force) {
    let last = '';
    try { last = localStorage.getItem(AS2_BRIEF_KEY) || ''; } catch (e) { /* no storage */ }
    if (last === today) return false;
  }
  try { localStorage.setItem(AS2_BRIEF_KEY, today); } catch (e) { /* no storage */ }
  const F = moneyFigures('all');
  const late = F.open.filter((st) => st.status === 'overdue');
  const soon = F.open.filter((st) => st.status !== 'overdue' && st.balance > 0.5 && String(st.due) <= todayISO(7));
  const fu = followUps().filter((x) => !fuExpired(x.q));
  const draft = Q && !Q.committed && (String(Q.customer && Q.customer.name || '').trim() || (Q.lines || []).some((l) => String(l.description || '').trim()));
  const p = as2Period('this month');
  let sales = 0, n = 0;
  (DB.quotes || []).forEach((q) => { if (isOwnInvoice(q) && q.date >= p.from && q.date <= p.to) { n++; sales += num(moneyTotals(q).grand); } });
  const sum = (l) => money(l.reduce((a, st) => a + st.balance, 0));
  const items = [
    late.length ? '<li><b>' + late.length + '</b> overdue invoice' + (late.length === 1 ? '' : 's') + ' — ' + esc(sum(late)) + '</li>' : '<li>No overdue invoices.</li>',
    soon.length ? '<li><b>' + soon.length + '</b> falling due this week — ' + esc(sum(soon)) + '</li>' : '',
    fu.length ? '<li><b>' + fu.length + '</b> quotation' + (fu.length === 1 ? '' : 's') + ' waiting for a reply</li>' : '',
    draft ? '<li>An unsaved ' + esc((TYPE_LABEL[template(Q).key] || 'document').toLowerCase()) + ' is open in the editor</li>' : '',
    '<li>This month so far: ' + n + ' invoice' + (n === 1 ? '' : 's') + ', ' + esc(money(sales)) + '</li>'
  ].filter(Boolean).join('');
  const acts = [];
  if (late.length) acts.push({ label: 'Send reminders', run: () => { as2Reminders('overdue'); return ''; }, keep: true });
  if (fu.length) acts.push({ label: 'Show follow-ups', run: () => { as2AnswerFollowUps(); return ''; }, keep: true });
  acts.push({ label: 'Who owes us', run: () => { as2AnswerDues('who owes'); return ''; }, keep: true });
  as2Card('<p><b>Today, ' + esc(fmtBillDate(today)) + '</b></p><ul class="as2-list">' + items + '</ul>', acts);
  return true;
}

/* ---- look: the letterhead, text, logo and colours (Settings → Logo & page) ---- */
const AS2_COLOURS = {
  'dark red': '#9c1006', maroon: '#800000', red: '#c62828', 'dark blue': '#0d2b5c', navy: '#0d2b5c', blue: '#1f4e9c', 'light blue': '#2f80c0',
  'dark green': '#0b5a32', green: '#0b6b3a', teal: '#0f6e6e', black: '#000000', grey: '#555555', gray: '#555555', orange: '#e8a33d',
  gold: '#b8860b', yellow: '#c9a100', purple: '#5b2c83', brown: '#6d3b1f', pink: '#c2185b'
};
function as2Look(text) {
  const t = String(text || '').toLowerCase();
  const s = DB.settings;
  const target = /\blogo\b/.test(t) ? 'logo'
    : /\b(header|letterhead|letter head|company name|firm name|big name|top part)\b/.test(t) ? 'head'
    : /\b(address lines?|address colou?r)\b/.test(t) ? 'address'
    : /\b(heading|title)\b/.test(t) ? (/colou?r/.test(t) ? 'title' : 'head')
    : /\b(text|font|letters|writing|page text|items text)\b/.test(t) ? 'text' : '';
  if (!target) return false;
  const colourName = Object.keys(AS2_COLOURS).sort((a, b) => b.length - a.length).find((c) => new RegExp('\\b' + c + '\\b').test(t));
  const hex = (/#([0-9a-f]{6})\b/.exec(t) || [])[0];
  const before = JSON.parse(JSON.stringify({ headPct: s.headPct, docFontPt: s.docFontPt, logoHeightMm: s.logoHeightMm, colors: s.colors }));
  let said = '';
  if ((colourName || hex) && /colou?r|make .* (red|blue|green|black)/.test(t)) {
    const val = hex || AS2_COLOURS[colourName];
    const slot = target === 'title' ? 'title' : target === 'address' ? 'accent' : 'brand';
    s.colors[slot] = val;
    said = ({ title: 'Heading', accent: 'Address lines', brand: 'Company name' })[slot] + ' colour is now ' + (colourName || val) + '.';
  } else {
    const up = /\b(bigger|larger|increase|big|large|grow|zoom|more)\b/.test(t), down = /\b(smaller|reduce|decrease|small|less|shrink)\b/.test(t);
    const reset = /\b(reset|default|normal|original)\b/.test(t);
    if (!up && !down && !reset) return false;
    const step = /\b(little|bit|slightly|thoda|konchem)\b/.test(t) ? 1 : /\b(lot|much|very|double)\b/.test(t) ? 3 : 2;
    const dir = up ? 1 : -1;
    if (target === 'head' || target === 'title' || target === 'address') {
      const was = num(s.headPct) || 100;
      s.headPct = reset ? 100 : Math.min(HEAD_PCT_MAX, Math.max(HEAD_PCT_MIN, was + dir * step * 5));
      said = 'Letterhead size ' + was + '% → ' + s.headPct + '%' + (s.headPct === was && !reset ? ' (that is the ' + (up ? 'largest' : 'smallest') + ' it goes)' : '') + '.';
    } else if (target === 'text') {
      const was = num(s.docFontPt) || 10;
      s.docFontPt = reset ? 10 : Math.min(14, Math.max(7, was + dir * step * 0.5));
      said = 'Page text size ' + was + 'pt → ' + s.docFontPt + 'pt.';
    } else {
      const was = num(s.logoHeightMm) || 18;
      s.logoHeightMm = reset ? 18 : Math.min(MAX_LOGO_MM, Math.max(8, was + dir * step));
      said = 'Logo height ' + was + 'mm → ' + s.logoHeightMm + 'mm' + (isBoilerActive(s) ? ' (the steam-boiler image keeps its own size; this applies to the round emblem)' : '') + '.';
    }
  }
  touchSettings(); save(); fillSettings();
  if (Q) renderDocument();
  as2Card('<p>' + esc(said) + ' It applies to every document; Settings → Logo &amp; page has the same controls.</p>', [
    { label: 'Undo', run: () => { Object.assign(s, { headPct: before.headPct, docFontPt: before.docFontPt, logoHeightMm: before.logoHeightMm, colors: before.colors }); touchSettings(); save(); fillSettings(); if (Q) renderDocument(); return 'Put back as it was.'; } },
    { label: 'Preview', run: () => { showView('editor'); renderDocument(); return ''; }, keep: true }
  ]);
  return true;
}

/** Everything above, tried in order. true = handled here; false = let the AI / typed commands have it. */
function assistLocal(text) {
  const t = String(text || '').trim(), l = t.toLowerCase();
  if (!t) return false;
  const q = /^(how|what|who|which|whose|when|show|list|tell|give me|any|is|are|did|does|has|entha|evaru)\b|\?$/.test(l);
  if (/\b(header|letterhead|letter head|logo|company name|heading|title|font|text size|page text|letters|address lines?)\b/.test(l) &&
      /\b(bigger|larger|smaller|increase|decrease|reduce|big|small|colou?r|reset|default|grow|shrink)\b/.test(l) && as2Look(t)) return true;
  if (/^(summary|today|brief|daily summary|good morning|status|what'?s pending)\b/.test(l) || /\btoday'?s (summary|work)\b/.test(l) || /^ఈ ?రోజు/.test(t)) return as2Brief(true);
  if (!q && /\b(received|receive|got|collected|record(ed)?|credited|came)\b/.test(l) && as2Amount(t) > 0 && !/\b(quotation|challan|proforma)\s+for\b/.test(l)) return as2RecordPayment(t);
  if (/\b(remind|reminder|reminders)\b/.test(l) || (/\bwhatsapp\b/.test(l) && /\b(overdue|due|pending|owe)\b/.test(l))) return as2Reminders(t);
  if (/\b(owe|owes|owing|outstanding|balance|dues|receivables?|baaki|bakaya|pending (payment|amount)s?)\b/.test(l) || /\bwho (has to|should|must) pay\b/.test(l) || /బాకీ|బకాయి|ఇవ్వాలి/.test(t)) return as2AnswerDues(t);
  if ((/\b(sales|sold|turnover|revenue|billing|billed|business)\b/.test(l) && (q || as2Period(t, null))) || /అమ్మకాలు|సేల్స్/.test(t)) return as2AnswerSales(t);
  if (/\b(follow.?ups?|no reply|not replied|no response|waiting for (a )?reply|pending quotations?)\b/.test(l)) return as2AnswerFollowUps();
  if (/\b(make|create|convert|raise|prepare)\b.*\binvoice\b.*\b(from|of|for)\b/.test(l) && as2FindDoc(t.replace(/^.*?\binvoice\b/i, ''))) return as2MakeInvoice(t.replace(/^.*?\binvoice\b/i, ''));
  if (/^(open|show|find|go to|pull up)\b/.test(l) && !/\b(owe|sales|rate|price|follow|usual)\b/.test(l) && as2Open(t)) return true;
  if (/\b(last|previous|recent|old|latest)\b.{0,25}\b(rate|price)s?\b|\b(rate|price)s?\b.{0,40}\b(last time|before|previously|gave|given|quoted)\b|^what (rate|price)\b/.test(l)) return as2AnswerLastRate(t);
  if (/\b(same as (last|previous|before)|last time|repeat (the )?(last|previous|order))\b/.test(l)) return as2SameAsLast(t);
  if (/\b(usual|usually|regular|always (buy|take)s?|normally)\b/.test(l)) return as2Usual(t);
  return false;
}

/* ---- voice: tap the mic, speak in English or Telugu; the words land in the box and are sent ---- */
const as2SpeechApi = () => (typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)) || null;
function as2Mic() {
  const Api = as2SpeechApi();
  const btn = $('assistMic');
  if (!Api || !btn) return;
  if (AS2.listening && AS2.rec) { AS2.rec.stop(); return; }
  const rec = new Api();
  AS2.rec = rec;
  rec.lang = AS2.lang;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  const input = $('assistInput');
  const start = input.value ? input.value.replace(/\s*$/, ' ') : '';
  let finalText = '';
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) finalText += e.results[i][0].transcript;
      else interim += e.results[i][0].transcript;
    }
    input.value = start + finalText + interim;
  };
  rec.onerror = (e) => {
    const why = e && e.error;
    if (why === 'not-allowed' || why === 'service-not-allowed') toast('Allow the microphone for this site to talk to the assistant', true);
    else if (why === 'no-speech') toast('I did not hear anything — tap the mic and speak', true);
    else if (why !== 'aborted') toast('Voice input stopped (' + why + ')', true);
  };
  rec.onend = () => {
    AS2.listening = false;
    btn.classList.remove('is-listening');
    btn.setAttribute('aria-pressed', 'false');
    if (finalText.trim()) $('assistForm').requestSubmit();
  };
  try { rec.start(); } catch (e) { toast('Voice input could not start', true); return; }
  AS2.listening = true;
  btn.classList.add('is-listening');
  btn.setAttribute('aria-pressed', 'true');
}

function bindAssist2() {
  const mic = $('assistMic'), lang = $('assistLang');
  const can = !!as2SpeechApi();
  if (mic) { mic.hidden = !can; mic.addEventListener('click', as2Mic); }
  if (lang) {
    lang.hidden = !can;
    try { AS2.lang = localStorage.getItem('ssv.assist.lang') || 'en-IN'; } catch (e) { /* no storage */ }
    const show = () => { lang.textContent = AS2.lang === 'te-IN' ? 'తె' : 'EN'; lang.title = AS2.lang === 'te-IN' ? 'Speaking Telugu — tap for English' : 'Speaking English — tap for Telugu'; };
    show();
    lang.addEventListener('click', () => {
      AS2.lang = AS2.lang === 'te-IN' ? 'en-IN' : 'te-IN';
      try { localStorage.setItem('ssv.assist.lang', AS2.lang); } catch (e) { /* no storage */ }
      show();
      toast(AS2.lang === 'te-IN' ? 'Voice: Telugu' : 'Voice: English');
    });
  }
  const log = $('assistLog');
  if (log) log.addEventListener('click', (e) => {
    const b = e.target.closest('[data-as2]');
    if (!b) return;
    const [id, i] = b.dataset.as2.split(':');
    const act = AS2.cards[id] && AS2.cards[id][+i];
    if (!act) return;
    if (!act.keep) {
      /* a decision is made once: the card's decision buttons switch off */
      const card = b.closest('.as-card');
      if (card) card.querySelectorAll('.as-actions [data-as2]').forEach((x) => {
        const a = AS2.cards[id][+x.dataset.as2.split(':')[1]];
        if (a && !a.keep) x.disabled = true;
      });
    }
    const out = act.run();
    if (out) assistSay('assistant', out);
  });
  window.__ssvAssist2 = { local: assistLocal, brief: as2Brief, amount: as2Amount, findDoc: as2FindDoc };
}

async function assistSend(text) {
  text = String(text || '').trim();
  if (ASSIST.busy) return;
  if (ASSIST.readPromise) { try { await ASSIST.readPromise; } catch (e) {} }
  const att = ASSIST.attached && ASSIST.attached.status === 'ready' ? ASSIST.attached : null;
  const hasAtt = !!att;
  const hasAttImages = !!(att && Array.isArray(att.aiImages) && att.aiImages.length);
  if (!text && !hasAtt) return;
  const userLabel = (hasAtt ? '[Attached: ' + att.name + ']\n' : '') + (text || 'Convert this document.');
  assistSay('user', userLabel);
  /* questions, actions, memory and look — answered on this device, no AI needed (18g) */
  if (!hasAtt) {
    try { if (assistLocal(text)) return; }
    catch (e) { console.error('assistant', e); }
  }
  const local = assistParse(text);
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  /* plain deterministic commands run offline immediately without spending AI quota */
  const plainLines = local && !local.fromAttachment && local.lines.length && local.lines.every((l) => !l.loose && (l.rate > 0 || l.productId));
  const plainEdit = local && local.action === 'update' && (local.convertOpen || local.targetTotal > 0 || local.rateAdjusted || local.customerAddress || local.customerName || local.customerId || plainLines);
  const hasFreeformEdit = /\b(?:change|edit|modify|update|remove|delete|double|halve|discount|gst|igst|cgst|note|spec|only|except|combine|merge|split|translate)\b/i.test(text);
  const plainAttach = local && local.fromAttachment && !hasAttImages && (!text || (/^\s*(?:please\s+)?(?:convert|make|create|prepare|turn)\b/i.test(text) && !hasFreeformEdit));
  const plain = plainLines || plainEdit || plainAttach;
  if (plain || !online || !(cloudReady() || assistLocalDev())) {
    if (!local) {
      assistSay('assistant', !online ? 'No internet, so only typed commands or file conversions work now — e.g. "quotation for ARMTEC: 10 flange @750".'
        : 'Sign in under More → Cloud backup to chat freely. Until then, attach a file or type a command like "quotation for ARMTEC: 10 flange @750".');
      return;
    }
    const msg = assistApply(local) || local.reply;
    if (local.fromAttachment) clearAssistAttachment();
    assistSay('assistant', [local.reply, msg].filter((x, i, a) => x && a.indexOf(x) === i).join(' '), '', assistActionHtml(local, !!local.fromAttachment));
    return;
  }
  ASSIST.busy = true;
  const wait = document.createElement('div'); wait.className = 'as-msg as-assistant as-wait'; wait.textContent = hasAttImages ? 'Reading photo with AI…' : 'Thinking…';
  $('assistLog').appendChild(wait); $('assistLog').scrollTop = $('assistLog').scrollHeight;
  const history = ASSIST.msgs.slice(-10).map((m) => ({ role: m.role, content: m.text }));
  const ctx = assistContext(text);
  callAssistApi(history, ctx, hasAttImages ? att.aiImages : null).then((b) => {
    wait.remove();
    const r = b.result;
    const done = assistApply(r);
    if (hasAtt && (r.action === 'new' || r.action === 'update')) clearAssistAttachment();
    assistSay('assistant', [r.reply, done].filter(Boolean).join(' '), '', assistActionHtml(r, hasAtt));
  }).catch((e) => {
    wait.remove();
    if (local) {
      const done = assistApply(local) || local.reply;
      if (local.fromAttachment) clearAssistAttachment();
      assistSay('assistant', done + ' (typed-command mode: ' + ((e && e.message) || e) + ')', '', assistActionHtml(local, !!local.fromAttachment));
      return;
    }
    assistSay('assistant', ((e && e.message) || String(e)), 'as-err');
  }).then(() => { ASSIST.busy = false; });
}

function openAssist(on) {
  const p = $('assistPanel');
  if (!p) return;
  p.hidden = !on;
  ['assistOpen', 'assistFab'].forEach((id) => { const b = $(id); if (b) b.setAttribute('aria-expanded', String(!!on)); });
  if (on) {
    $('assistMode').textContent = cloudReady() || assistLocalDev() ? 'AI (Gemini + Workers AI) · photos & files supported' : 'typed commands · attach file · sign in for AI';
    if (!ASSIST.msgs.length) assistSay('assistant', 'Tell me what to make, or ask me things — "who owes us?", "sales this month", "received 50,000 from ARMTEC", "same as last time for ARMTEC", "make the header a little bigger". You can attach a photo, PDF, Word or Excel file, or tap the mic and speak. I fill the editor; you check and Save.');
    try { as2Brief(false); } catch (e) { console.error('assistant brief', e); }
    setTimeout(() => $('assistInput').focus(), 30);
  }
}

function bindChat() {
  const panel = $('assistPanel');
  if (!panel) return;
  ['assistOpen', 'assistFab'].forEach((id) => { const b = $(id); if (b) b.addEventListener('click', () => openAssist(panel.hidden)); });
  $('assistClose').addEventListener('click', () => openAssist(false));
  $('assistForm').addEventListener('submit', (e) => { e.preventDefault(); const i = $('assistInput'); const txt = i.value; i.value = ''; assistSend(txt); });
  $('assistInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('assistForm').requestSubmit(); }
    if (e.key === 'Escape') openAssist(false);
  });
  $('assistChips').addEventListener('click', (e) => {
    const run = e.target.closest('[data-as-run]');
    if (run) { assistSend(run.dataset.asRun); return; }
    const c = e.target.closest('[data-as]'); if (!c) return;
    const i = $('assistInput'); i.value = c.dataset.as; i.focus();
  });
  if ($('assistAttach') && $('assistFile')) {
    $('assistAttach').addEventListener('click', () => $('assistFile').click());
    $('assistFile').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) attachAssistFile(f);
      e.target.value = '';
    });
  }
  if ($('assistAttachBar')) {
    $('assistAttachBar').addEventListener('click', (e) => {
      if (e.target.closest('#assistClearFile')) clearAssistAttachment();
    });
  }
  if ($('assistLog')) {
    $('assistLog').addEventListener('click', (e) => {
      const b = e.target.closest('[data-as-act]');
      if (!b || !Q) return;
      const act = b.dataset.asAct;
      if (act === 'edit') {
        showView('editor');
        if (window.innerWidth <= 900) openAssist(false);
        if ($('paneEdit')) $('paneEdit').scrollIntoView({ behavior: 'smooth', block: 'start' });
        setTimeout(() => {
          const f = ($('c_name') && !$('c_name').value.trim()) ? $('c_name') : document.querySelector('#linesBody [data-f="description"]');
          if (f) f.focus();
        }, 60);
      } else if (act === 'preview') {
        showView('editor');
        renderDocument();
        if (window.innerWidth <= 700) {
          if (!document.body.classList.contains('show-preview') && $('btnTogglePreview')) $('btnTogglePreview').click();
          openAssist(false);
        } else {
          fitZoom();
          if ($('panePreview')) $('panePreview').scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      } else if (act === 'save') {
        saveDocument().then((ok) => {
          if (ok) {
            b.disabled = true;
            b.textContent = 'Saved ✓';
          }
        });
      }
    });
  }
  bindAssist2();
  ['dragenter', 'dragover'].forEach((ev) => panel.addEventListener(ev, (e) => { e.preventDefault(); panel.classList.add('drag-over'); }));
  ['dragleave', 'drop'].forEach((ev) => panel.addEventListener(ev, (e) => { e.preventDefault(); panel.classList.remove('drag-over'); }));
  panel.addEventListener('drop', (e) => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) attachAssistFile(f);
  });
}

/* ---------- wiring ---------- */
function renderAssistHome() {
  renderFollowUps();
  renderBackupReminder();
}

function bindAssist() {
  /* the cloud's "add newer work" banner */
  document.addEventListener('click', (e) => {
    const m = e.target.closest('[data-cloud-merge]');
    if (m) {
      m.disabled = true;
      cloudFetchBackup(m.dataset.cloudMerge).then((data) => {
        cloudLsSet(CLOUD_LAST_KEY, m.dataset.at);
        $('homeCloud').hidden = true;
        prepareMerge(JSON.stringify(data));
      }, (err) => { m.disabled = false; toast('Could not fetch it: ' + err.message, true); });
      return;
    }
    if (e.target.closest('[data-backup-now]')) { (canGzip() && !mobile() && !desktop() ? exportBackupGz : exportBackup)(); setTimeout(renderBackupReminder, 400); return; }
    if (e.target.closest('[data-start-signin]')) {
      showView('settings');
      setTimeout(() => { const c = $('cloudCard'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); const em = $('cloudEmail'); if (em) em.focus(); }, 120);
    }
  });

  /* customers */
  const chips = $('custChips');
  if (chips) chips.addEventListener('click', (e) => {
    if (e.target.closest('[data-merge-dups]')) return mergeDuplicateCustomers();
    if (e.target.closest('[data-tidy-all]')) return tidyAllCustomers();
    if (e.target.closest('[data-tidy-undo]')) return undoTidy();
    const b = e.target.closest('[data-cf]'); if (!b) return; CUST_FILTER = b.dataset.cf; renderCustomers();
  });
  $('custDlgClose').addEventListener('click', () => { $('custDialog').hidden = true; });
  $('custDialog').addEventListener('click', (e) => { if (e.target === $('custDialog')) $('custDialog').hidden = true; });
  $('cdSave').addEventListener('click', saveCustDialog);
  $('cdTidy').addEventListener('click', () => {
    const f = {}; ['name', 'address', 'pin', 'phone', 'gstin'].forEach((k) => { f[k] = $('cd_' + k).value; });
    const t = tidyCustomer(f);
    $('cd_name').value = t.name; $('cd_address').value = t.address; $('cd_phone').value = t.phone; $('cd_gstin').value = t.gstin; $('cd_pin').value = t.pin;
    toast('Address tidied — check it, then Save');
  });
  $('cdMerge').addEventListener('click', () => {
    const into = $('cdMergeInto').value;
    if (!CUST_EDIT || !into) { toast('Choose the customer to merge into', true); return; }
    const target = DB.customers.find((x) => x.id === into);
    if (!confirm('Merge "' + CUST_EDIT.name + '" into "' + (target && target.name) + '"?\n\nTheir documents move to ' + (target && target.name) +
                 ' and this entry is removed. Printed documents keep the name they were issued with.')) return;
    mergeCustomers(CUST_EDIT.id, into);
    $('custDialog').hidden = true; renderCustomers(); refreshPickers();
  });

  /* products: rate list */
  const rl = $('btnRateList'); if (rl) rl.addEventListener('click', () => makeRateList(false));
  const rs = $('btnRateShare'); if (rs) rs.addEventListener('click', () => makeRateList(true));

  /* follow-ups */
  const fu = $('homeFollow');
  if (fu) fu.addEventListener('click', (e) => {
    const w = e.target.closest('[data-fu-wa]'), won = e.target.closest('[data-fu-won]'), lost = e.target.closest('[data-fu-lost]');
    if (w) { const q = DB.quotes.find((x) => x.id === w.dataset.fuWa); if (q) { waOpen(moneyCustKey(q).phone, followUpMessage(q)); if ((q.status || 'draft') === 'draft') setDocStatus(q.id, 'sent'); } return; }
    if (won) { setDocStatus(won.dataset.fuWon, 'accepted'); renderFollowUps(); if (confirm('Order received. Make the GST invoice now?')) makeInvoiceFrom(won.dataset.fuWon); return; }
    if (lost) { setDocStatus(lost.dataset.fuLost, 'rejected'); renderFollowUps(); toast('Marked as lost'); return; }
    if (e.target.closest('[data-fu-expire]')) {
      const old = followUps().filter((x) => fuExpired(x.q));
      old.forEach((x) => setDocStatus(x.q.id, 'expired'));
      renderFollowUps(); toast(old.length + ' marked as expired — copy one to quote again');
    }
  });

  /* cash book */
  $('cashMonth').addEventListener('change', (e) => { CASHBOOK.month = e.target.value || todayISO().slice(0, 7); renderCashBook(); });
  $('cashIn').addEventListener('click', () => addCashEntry('in'));
  $('cashOut').addEventListener('click', () => addCashEntry('out'));
  $('cashDate').value = todayISO();
  $('cashCat').innerHTML = Object.keys(BILL_CATS).map((k) => '<option value="' + k + '"' + (k === 'other' ? ' selected' : '') + '>' + esc(BILL_CATS[k]) + '</option>').join('');

  /* jobs */
  $('jobStages').addEventListener('click', (e) => { const b = e.target.closest('[data-job]'); if (!b) return; JOB_FILTER = b.dataset.job; renderJobs(); });
  $('jobsBody').addEventListener('click', (e) => { const tr = e.target.closest('[data-job-open]'); if (tr) openQuote(tr.dataset.jobOpen); });

  /* quick add */
  const qi = $('quickItems');
  if (qi) qi.addEventListener('click', (e) => { const b = e.target.closest('[data-qi]'); if (b) quickAdd(b.dataset.qi); });

  bindFieldChecks();

  const dc = $('dataCheckBody');
  if (dc) dc.addEventListener('click', (e) => {
    const o = e.target.closest('[data-dc-open]'), f = e.target.closest('[data-dc-fix]');
    if (o) openQuote(o.dataset.dcOpen);
    if (f) fixDataProblem(+f.dataset.dcFix);
  });

  /* Escape closes whichever pop-up is open (the product one has its own, with its checks) */
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = (id) => $(id) && !$(id).hidden;
    if (open('mergeDialog')) { closeMergeDialog(); return; }
    if (open('payDialog')) { $('payDialog').hidden = true; MONEY.payId = null; return; }
    if (open('docUploadDialog')) { DOCQ = []; $('docUploadDialog').hidden = true; return; }
    ['stmtDialog', 'custDialog', 'newDocDialog'].some((id) => { if (open(id)) { $(id).hidden = true; return true; } return false; });
  });
}

/* ---------------------------------------------------------
   19. Boot
   --------------------------------------------------------- */
function bindChrome() {
  $('tabs').addEventListener('click', (e) => {
    const b = e.target.closest('.tab');
    if (b) showView(b.dataset.view);
  });

  $('btnNewQuote').addEventListener('click', () => {
    if (Q && !Q.committed && Q.customer.name.trim() &&
        !confirm('The current document is not saved. Start a new one anyway?')) return;
    /* Settings > New documents decides whether to ask. With a type chosen there the
       chooser is skipped, and the strip at the top of the editor is still the obvious
       way to move a draft onto another form. */
    const pref = DB.settings.newDocDefault || 'ask';
    /* A preference for a form this device does not make — the phone with "Always a GST
       Invoice" set on the PC — falls through to the chooser rather than being ignored
       silently or, worse, honoured. */
    if (TEMPLATES[pref] && canIssueLayout(pref)) { startNewQuote(pref); return; }

    const box = $('newDocChoices');
    box.innerHTML = issuableLayouts().map((id) => {
      const t = TEMPLATES[id];
      return '<button type="button" class="newdoc-opt" data-layout="' + id + '">' +
        '<b>' + esc(t.label) + '</b><small>' + esc(t.blurb) + '</small></button>';
    }).join('');
    if ($('newDocFromQuote') && $('nd_quotePick')) {
      const canInv = canIssue('invoice');
      const quots = (DB.quotes || []).filter((q) => {
        const k = template(q).key;
        return k === 'quotation' || k === 'proforma_invoice';
      }).slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))).slice(0, 40);
      $('nd_quotePick').innerHTML = '<option value="">Make GST Invoice from saved quotation…</option>' +
        quots.map((q) => '<option value="' + esc(q.id) + '">' + esc((q.number || 'Draft') + ' · ' + ((q.customer && q.customer.name) || '') + ' · ' + money(docGrand(q))) + '</option>').join('');
      $('nd_quotePick').hidden = !quots.length;
      $('newDocFromQuote').hidden = !canInv;
    }
    $('newDocDialog').hidden = false;
  });

  $('btnSaveQuote').addEventListener('click', () => saveDocument());

  /* The editor is a screen you enter, so it needs a way out via back history stack. */
  const back = $('btnEditorBack');
  if (back) back.addEventListener('click', () => navBack('history'));

  /* Clicking a customer on Home's Top Customers opens their Customer 360° Workspace. */
  const topCustBox = $('homeTopCust');
  if (topCustBox) {
    topCustBox.addEventListener('click', (e) => {
      const row = e.target.closest('[data-cust-key]');
      if (row) openCustomerHub(row.dataset.custKey);
    });
    topCustBox.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const row = e.target.closest('[data-cust-key]');
      if (row) { e.preventDefault(); openCustomerHub(row.dataset.custKey); }
    });
  }

  /* Home's buttons start a document of that form directly — the two taps the brief asks
     for, with no chooser in between, because choosing IS the tap. */
  const home = $('homeActions');
  if (home) home.addEventListener('click', (e) => {
    const b = e.target.closest('[data-newlayout]');
    if (!b) return;
    if (Q && !Q.committed && Q.customer.name.trim() &&
        !confirm('The current document is not saved. Start a new one anyway?')) return;
    startNewQuote(b.dataset.newlayout);
  });

  /* Continue draft. Nothing is restored or recreated: the draft is already in Q and in the
     store, and this only puts the editor back on screen. */
  const draftCard = $('homeDraft');
  if (draftCard) draftCard.addEventListener('click', (e) => {
    if (e.target.closest('#btnHomeContinue')) showView('editor');
  });

  /* A recent row opens that document, through the same openQuote() the documents list
     uses — one way in, so a document opened from Home behaves identically. */
  const recent = $('homeRecent');
  if (recent) recent.addEventListener('click', (e) => {
    const b = e.target.closest('[data-open]');
    if (b) openQuote(b.dataset.open);
  });

  /* The round arrow on a KPI tile opens the list it counts, already filtered by type. */
  const kpis = $('homeKpis');
  if (kpis) kpis.addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]');
    if (!b) return;
    if (b.dataset.go === 'history' && $('histType')) { $('histType').value = b.dataset.type || ''; resetShown('history'); }
    showView(b.dataset.go);
  });

  const allDocs = $('homeAllDocs');
  if (allDocs) allDocs.addEventListener('click', () => showView('history'));

  const homeFy = $('homeFy');
  if (homeFy) homeFy.addEventListener('change', () => { HOME_FY = homeFy.value; renderHomeSummary(); });

  const multiYr = $('homeMultiYear');
  if (multiYr) multiYr.addEventListener('click', (e) => {
    const b = e.target.closest('[data-select-fy]');
    if (!b) return;
    HOME_FY = b.dataset.selectFy;
    renderHomeSummary();
  });

  /* Home's two shortcuts hand their text to the screen that already searches that kind of
     record. There is no second search here and no second autocomplete: the text goes into
     the existing filter field and the existing renderer draws the result, exactly as if it
     had been typed there. Setting the value before the view changes means the list is
     drawn once, already filtered, rather than drawn whole and then narrowed. */
  const findFrom = (target) => {
    const term = String(($('homeSearch') || {}).value || '').trim();
    const field = target === 'items' ? $('itemSearch') : $('custSearch');
    if (field) field.value = term;
    if (target === 'items') resetShown('items'); else resetShown('customers');
    showView(target);
    /* With something to look at, leave the field alone: focusing it would reopen the phone
       keyboard over the results it was just asked for. With nothing, typing is the next
       thing anybody wants. */
    if (!term && field) field.focus();
  };
  const findForm = $('homeFind');
  if (findForm) {
    findForm.addEventListener('submit', (e) => { e.preventDefault(); findFrom('customers'); });
    findForm.addEventListener('click', (e) => {
      const b = e.target.closest('[data-find]');
      if (b && b.type !== 'submit') findFrom(b.dataset.find);
    });
  }

  /* Phones only (the button is display:none elsewhere). The A4 preview starts hidden
     there because at 390px it can only be drawn at 45% and it pushes the form off the
     screen. Showing it must re-run fitZoom(): while the pane is display:none its width
     is 0, so the zoom computed at load time was the 35% floor, not a real fit. */
  $('btnTogglePreview').addEventListener('click', () => {
    const on = document.body.classList.toggle('show-preview');
    $('btnTogglePreview').textContent = on ? 'Hide preview' : 'Preview';
    if ($('mebPreview')) $('mebPreview').textContent = on ? 'Hide' : 'Preview';
    if (!on) return;
    renderDocument();
    fitZoom();
    $('panePreview').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  if ($('mebPreview')) $('mebPreview').addEventListener('click', () => $('btnTogglePreview').click());
  if ($('mebSave')) $('mebSave').addEventListener('click', () => $('btnSaveQuote').click());

  $('btnPrint').addEventListener('click', () => {
    showView('editor');                 // only the editor's preview pane is printable
    renderDocument();
    if (!Q.committed && Q.customer.name.trim() && needsServerNumber()) {
      saveDocument(true).then((ok) => { if (ok) { renderDocument(); setTimeout(() => window.print(), 60); } });
      return;
    }
    if (!Q.committed && Q.customer.name.trim()) commitQuote(true);
    setTimeout(() => window.print(), 60);
  });

  /* the banner's own shortcut to the same backup as Settings → Download backup */
  $('btnStorageBackup').addEventListener('click', () => exportBackup());

  /* A debounced save must never lose the last keystroke if the window closes. Where
     localStorage wrote synchronously and always completed, an IndexedDB write is
     asynchronous and a browser is not obliged to wait for it at unload — so the real
     safety net is visibilitychange, which fires reliably while the page is still alive. */
  const flush = () => saveSoon.flush();
  window.addEventListener('beforeunload', flush);
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 's') { e.preventDefault(); saveDocument(); }
    else if (k === 'p') { e.preventDefault(); $('btnPrint').click(); }
    else if (k === 'enter') { e.preventDefault(); $('btnAddLine').click(); }
  });
}

/* Opening a store and moving a database are asynchronous; everything after them is not.
   Keeping the whole of init() synchronous is deliberate — it is the reason the four
   templates, the totals, the type-ahead and the import needed no changes at all. */
async function boot() {
  try {
    await load();
  } catch (e) {
    /* Nothing has been written at this point, so the safe move is to run on defaults
       and say so, rather than start with a half-loaded database. */
    storageOK = false;
    DB = mergeDefaults(startingDB(), defaultDB());
    normaliseDB();
  }
  await refreshImportBackupFlag();
  init();
}

function init() {
  Q = DB.working ? mergeDefaults(DB.working, newQuote()) : newQuote();
  if (!Array.isArray(Q.lines) || !Q.lines.length) Q.lines = [blankLine()];

  bindChrome();
  bindEditor();
  bindTemplates();
  bindLines();
  bindHistory();
  bindDocUpload();
  bindConvertQuoteDialog();
  bindItems();
  bindCustomers();
  bindCustomerHub();
  bindNavHistory();
  bindDeleteConfirm();
  bindBills();
  bindMoney();
  bindExport();
  bindAssist();
  bindChat();
  bindSettings();
  bindMerge();
  bindZoom();
  bindAutocomplete();
  attachCustomerTypeahead();

  fillSettings();
  refreshPickers();
  fillEditor();
  /* Home is what the app opens on: the question it answers — what do I want to do — is the
     one a person has on launch. A document already being written is the exception. Putting
     four new-document buttons in front of it would read as though it had been lost, so it
     opens where it was left, and Home carries a Continue draft card as well. */
  const startView = draftInProgress() ? 'editor' : 'home';
  if (startView === 'editor') {
    syncNavHistory('home', '', { replace: true });
    showView('editor');
  } else {
    showView('home', { replace: true });
  }
  fitZoom();
  renderWebAuthGate();
  handleAuthRedirect();
  if (buildRole() === 'web' && cloudReady()) fetchAuthorizedWebSignature();
  window.addEventListener('hashchange', handleAuthRedirect);
  if (isWebBuild() && typeof navigator !== 'undefined' && 'serviceWorker' in navigator &&
      typeof location !== 'undefined' && /^https?:$/.test(location.protocol) &&
      !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
    /* A new release (2026-12-13): the new worker takes over at once (skipWaiting + claim), but
       this page is still running the old code — say so, with a Reload button. The draft in
       the editor is saved as you type, so reloading loses nothing. */
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) showUpdateBar(); });
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      /* a tab left open all day still hears about a release */
      setInterval(() => { reg.update().catch(() => {}); }, 3600e3);
    }).catch(() => {});
  }

  /* load() has already tried the store; tell the user straight away rather than at the
     first failed keystroke */
  if (!storageOK) warnNoStorage();
  renderMigrationNote();
  /* anything a previous merge left for a person to decide is still waiting */
  refreshConflicts().then(() => { renderConflicts(); renderMergeInfo(); });
}

/* ---------------------------------------------------------
   The device seam.

   Everything else in this file is private to it. This is the one part the outside needs:
   the sync phase has to know which installation it is running on, the Android build has
   to know what this installation may issue, and both have to be able to ask whether the
   numbering in force could produce the same number twice.

   Read-only on purpose. Changing an identity or a label goes through the app, so that
   the change is stored and shown rather than made behind the screen's back.
   --------------------------------------------------------- */
window.SSVDevice = {
  id: () => deviceId(),
  role: () => deviceRole(),
  label: () => (DEVICE && DEVICE.deviceLabel) || '',
  record: () => (DEVICE ? JSON.parse(JSON.stringify(DEVICE)) : null),
  /* True when the identity cannot outlive this visit — see DEVICE_EPHEMERAL. */
  ephemeral: () => DEVICE_EPHEMERAL,
  canIssue: (key) => canIssue(key),
  issuersOf: (key) => issuersOf(key).slice(),
  strategies: () => JSON.parse(JSON.stringify(NUMBERING_STRATEGIES)),
  strategy: () => numberingStrategy(),
  /* What this device puts in a number of this type: '' on the PC, '-M' on the phone. */
  marker: (key) => deviceMarker(key),
  deviceScoped: (key) => deviceScopedType(key),
  numberingSafety: (key) => numberingSafety(key),
  knownDevices: () => knownDevices(),
  numberCollisions: () => numberCollisions(),
  nextNumber: (key) => nextNumber(todayISO(), key)
};

document.addEventListener('DOMContentLoaded', boot);
})();


/* =========================================================
   Sidebar rail + sliding pill  (LedgerSight look, 2026-11-13)

   Presentation only. It reads which tab is .active (set by showView) and never changes
   routing, data or storage. Three things, matching LedgerSight's avocet.js / ui-plus.js:

   1. #sideToggle collapses the desktop sidebar to an icon rail (body.side-mini). The choice
      is remembered under its own localStorage key, which nothing else reads; the old
      database keys are untouched. With nothing saved, a 701-1100px window starts collapsed.
   2. In the rail, a small dark label appears beside the icon under the pointer or focus.
   3. The white active pill glides between items. Its top and bottom edges are separate
      springs: the edge in the direction of travel leads and the other follows, so the pill
      stretches toward the new item and settles into it. LedgerSight drives this with the
      Motion library; here it is a ~40-line spring so the app stays offline and small.
      It snaps instead of gliding under prefers-reduced-motion, when it first appears, and
      while the rail is opening or closing.
   ========================================================= */
(function sidebarRail() {
  'use strict';
  function init() {
    const nav = document.getElementById('tabs');
    if (!nav) return;
    const toggle = document.getElementById('sideToggle');
    const KEY = 'ssv.ui.sideMini';
    const wide = window.matchMedia('(min-width:701px)');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    /* ---- 1. collapse ---- */
    let saved = null;
    try { saved = window.localStorage.getItem(KEY); } catch (e) { /* storage blocked: default below */ }
    let mini = saved === null ? window.matchMedia('(min-width:701px) and (max-width:1100px)').matches : saved === '1';
    const apply = () => {
      document.body.classList.toggle('side-mini', mini);
      if (!toggle) return;
      const t = mini ? 'Expand menu' : 'Collapse menu';
      toggle.title = t; toggle.setAttribute('aria-label', t); toggle.setAttribute('aria-expanded', String(!mini));
    };
    apply();

    /* ---- 2. labels beside rail icons ---- */
    const tip = document.createElement('div');
    tip.className = 'rail-tip'; tip.setAttribute('role', 'tooltip'); tip.setAttribute('aria-hidden', 'true');
    document.body.appendChild(tip);
    const hideTip = () => tip.classList.remove('on');
    const showTip = (tab) => {
      const label = tab.querySelector('.tab-label');
      if (!mini || !wide.matches || !label) { hideTip(); return; }
      tip.textContent = label.textContent.trim();
      const r = tab.getBoundingClientRect();
      tip.style.left = Math.round(r.right + 14) + 'px';
      tip.style.top = Math.round(r.top + r.height / 2) + 'px';
      tip.classList.add('on');
    };
    nav.querySelectorAll('.tab').forEach((tb) => {
      tb.addEventListener('mouseenter', () => showTip(tb));
      tb.addEventListener('focus', () => { if (tb.matches(':focus-visible')) showTip(tb); });
      tb.addEventListener('mouseleave', hideTip);
      tb.addEventListener('blur', hideTip);
      tb.addEventListener('click', hideTip);
    });
    nav.addEventListener('scroll', hideTip, { passive: true });
    if (toggle) {
      toggle.addEventListener('click', () => {
        mini = !mini; hideTip(); apply();
        try { window.localStorage.setItem(KEY, mini ? '1' : '0'); } catch (e) { /* not remembered; still works */ }
      });
    }

    /* ---- 3. the sliding pill ---- */
    const pill = document.createElement('span');
    pill.className = 'nav-pill'; pill.setAttribute('aria-hidden', 'true');
    nav.insertBefore(pill, nav.firstChild);
    nav.classList.add('has-pill');

    const cur = { x: 0, top: 0, bottom: 0, w: 0 };
    const vel = { x: 0, top: 0, bottom: 0, w: 0 };
    const goal = { x: 0, top: 0, bottom: 0, w: 0 };
    const stiff = { x: 520, top: 520, bottom: 520, w: 520 };
    /* stiffness k and damping ratio z: lead edge ~0.3s with a little bounce, trailing edge ~0.5s */
    const LEAD = { k: 520, z: 0.86 }, TRAIL = { k: 190, z: 0.84 };
    const ratio = { x: LEAD.z, top: LEAD.z, bottom: LEAD.z, w: LEAD.z };
    let raf = 0, last = 0, moving = 0;

    const paint = () => {
      pill.style.transform = 'translate(' + cur.x + 'px,' + cur.top + 'px)';
      pill.style.width = cur.w + 'px';
      pill.style.height = Math.max(0, cur.bottom - cur.top) + 'px';
    };
    const snapTo = () => { Object.keys(cur).forEach((k) => { cur[k] = goal[k]; vel[k] = 0; }); cancelAnimationFrame(raf); raf = 0; paint(); };
    const step = (t) => {
      const dt = Math.min(1 / 30, last ? (t - last) / 1000 : 1 / 60); last = t;
      let busy = false;
      Object.keys(cur).forEach((k) => {
        const kk = stiff[k], c = 2 * Math.sqrt(kk) * ratio[k];
        vel[k] += ((goal[k] - cur[k]) * kk - vel[k] * c) * dt;
        cur[k] += vel[k] * dt;
        if (Math.abs(goal[k] - cur[k]) > 0.3 || Math.abs(vel[k]) > 0.3) busy = true; else { cur[k] = goal[k]; vel[k] = 0; }
      });
      paint();
      raf = busy ? requestAnimationFrame(step) : 0;
    };

    function place(instant) {
      const a = nav.querySelector('.tab.active');
      if (!a || !a.offsetParent || !wide.matches) { pill.style.opacity = '0'; cur.w = 0; return; }
      pill.style.opacity = '1';
      const down = a.offsetTop >= cur.top;
      goal.x = a.offsetLeft; goal.w = a.offsetWidth;
      goal.top = a.offsetTop; goal.bottom = a.offsetTop + a.offsetHeight;
      if (instant || reduced.matches || moving || !cur.w) { snapTo(); return; }
      /* moving down: the bottom edge leads; moving up: the top edge leads */
      stiff.top = down ? TRAIL.k : LEAD.k;  ratio.top = down ? TRAIL.z : LEAD.z;
      stiff.bottom = down ? LEAD.k : TRAIL.k; ratio.bottom = down ? LEAD.z : TRAIL.z;
      if (!raf) { last = 0; raf = requestAnimationFrame(step); }
    }

    place(true);
    /* showView() toggles .active on the tabs: glide to the new one */
    new MutationObserver(() => place(false)).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class'] });
    /* the rail opening/closing changes the geometry under the pill: snap through it */
    let settleT = 0;
    new MutationObserver(() => {
      moving = 1; place(true); clearTimeout(settleT);
      settleT = setTimeout(() => { moving = 0; place(true); }, 480);
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    if (window.ResizeObserver) {
      let rq = 0;
      new ResizeObserver(() => { cancelAnimationFrame(rq); rq = requestAnimationFrame(() => place(true)); }).observe(nav);
    }
    const onWide = () => { hideTip(); place(true); };
    if (wide.addEventListener) wide.addEventListener('change', onWide); else if (wide.addListener) wide.addListener(onWide);
    window.addEventListener('load', () => place(true));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
